import base64
import sqlite3
import time
from dataclasses import replace
from io import BytesIO
from pathlib import Path
from typing import Any

import pytest
from PIL import Image

from uploads.app import create_app
from uploads.calculation import (
    calculate_characteristic_metrics,
    calculate_inspection_metrics,
)
from uploads.config import Settings
from uploads.grading import assign_grade
from uploads.preprocessing import ImageValidationError, preprocess_image
from uploads.sqlite import SQLiteInspectionRepository
from uploads.vlm import GeminiInspectionReport, GeminiVisionService


def _png_bytes(width: int = 160, height: int = 80) -> bytes:
    stream = BytesIO()
    Image.new("RGB", (width, height), color=(200, 80, 40)).save(stream, format="PNG")
    return stream.getvalue()


class InMemoryRepository:
    def __init__(self) -> None:
        self.records: dict[str, dict[str, Any]] = {}

    def ping(self) -> None:
        return None

    def create_inspection(self, document: dict[str, Any]) -> None:
        self.records[document["inspection_id"]] = document

    def get_inspection(self, inspection_id: str, include_private_paths: bool = False):
        record = self.records.get(inspection_id)
        if record is None:
            return None
        copied = {
            **record,
            "images": [dict(image) for image in record.get("images", [])],
        }
        if not include_private_paths:
            for image in copied["images"]:
                image.pop("path", None)
        return copied

    def update_inspection(self, inspection_id: str, updates: dict[str, Any]) -> None:
        self.records[inspection_id].update(updates)

    def delete_inspection(self, inspection_id: str):
        return self.records.pop(inspection_id, None)

    def list_inspections(self, limit: int = 100):
        return list(self.records.values())[:limit]

    def dashboard_metrics(self):
        return {
            "total_inspections": len(self.records),
            "completed_inspections": 0,
            "total_images": sum(len(item["images"]) for item in self.records.values()),
            "total_detected_defects": 0,
            "average_quality_score": None,
            "grade_counts": {},
            "data_source": "test_repository",
        }


class FakeVisionService:
    provider = "Google Gemini"
    model = "gemini-test"

    def __init__(self, observation_statuses: list[str] | None = None) -> None:
        self.observation_statuses = iter(observation_statuses or ["uncertain"])

    def readiness(self):
        return {"available": True, "provider": self.provider, "model": self.model}

    def analyze_image(self, image_bytes: bytes, mime_type: str) -> dict[str, Any]:
        assert image_bytes
        assert mime_type == "image/jpeg"
        return {
            "vegetable_type": "Tomato",
            "summary": "A tomato surface is visible; only the shown surface was assessed.",
            "observations": [
                {
                    "label": "Discoloration",
                    "status": next(self.observation_statuses),
                    "is_concern": True,
                    "description": "A small area may be discolored.",
                    "visual_evidence": "A muted patch is visible near the lower edge.",
                }
            ],
        }


class FakeGeminiModels:
    def __init__(self) -> None:
        self.request: dict[str, Any] | None = None

    def generate_content(self, **kwargs):
        self.request = kwargs
        response_type = type(
            "Response",
            (),
            {
                "parsed": {
                    "vegetable_type": "Green Chilli",
                    "summary": "Only the visible outer surface was assessed.",
                    "observations": [
                        {
                            "label": "Surface mark",
                            "status": "observed",
                            "is_concern": True,
                            "description": "A small mark is visible.",
                            "visual_evidence": "A dark mark appears near the tip.",
                        }
                    ],
                },
                "text": None,
            },
        )
        return response_type()


class FakeGeminiClient:
    def __init__(self) -> None:
        self.models = FakeGeminiModels()


@pytest.fixture
def backend(tmp_path: Path):
    settings = replace(
        Settings.from_env(),
        upload_folder=tmp_path / "inspection_images",
        detection_model_path=tmp_path / "missing-detection.pt",
        segmentation_model_path=None,
        detection_class_map={},
        segmentation_class_map={},
        gemini_api_key=None,
    )
    repository = InMemoryRepository()
    app = create_app(settings=settings, repository=repository)
    app.config.update(TESTING=True)
    return app.test_client(), repository


@pytest.fixture
def mobile_pairing_backend(tmp_path: Path):
    settings = replace(
        Settings.from_env(),
        sqlite_database_path=tmp_path / "pairing_history.sqlite3",
        upload_folder=tmp_path / "pairing_images",
        detection_model_path=tmp_path / "missing-detection.pt",
        segmentation_model_path=None,
        detection_class_map={},
        segmentation_class_map={},
        gemini_api_key=None,
        mobile_camera_public_url="https://vegai.test",
    )
    repository = InMemoryRepository()
    app = create_app(
        settings=settings,
        repository=repository,
        vision_service=FakeVisionService(),
    )
    app.config.update(TESTING=True)
    return app.test_client(), repository, settings


def test_mobile_pairing_promotes_phone_images_into_existing_inspection_flow(
    mobile_pairing_backend,
):
    client, repository, settings = mobile_pairing_backend
    pairing_response = client.post("/api/mobile-pairings")

    assert pairing_response.status_code == 201
    assert pairing_response.headers["Cache-Control"] == "private, no-store"
    pairing = pairing_response.json["data"]
    assert pairing["pair_url"].startswith("https://vegai.test/mobile-camera#token=")
    assert "token=" not in pairing["pair_url"].split("#", 1)[0]
    assert pairing["status"] == "waiting"
    pairing_token = pairing["pair_url"].split("token=", 1)[1]
    with sqlite3.connect(settings.sqlite_database_path) as connection:
        token_hashes = connection.execute(
            """
            SELECT pairing_token_hash, desktop_token_hash
            FROM mobile_camera_pairings WHERE pairing_id = ?
            """,
            (pairing["pairing_id"],),
        ).fetchone()
    assert pairing_token not in token_hashes
    assert pairing["desktop_token"] not in token_hashes
    mobile_page = client.get("/mobile-camera")
    assert mobile_page.status_code == 200
    assert mobile_page.headers["Cache-Control"] == "private, no-store"
    assert mobile_page.headers["Referrer-Policy"] == "no-referrer"

    qr_response = client.post(
        f"/api/mobile-pairings/{pairing['pairing_id']}/qr.png",
        headers={"Authorization": f"Bearer {pairing['desktop_token']}"},
        json={"token": pairing_token},
    )
    assert qr_response.status_code == 200
    assert Image.open(BytesIO(qr_response.data)).format == "PNG"
    assert qr_response.headers["Cache-Control"] == "private, no-store"

    consumed = client.post(
        "/api/mobile-pairings/consume",
        headers={"Origin": "https://vegai.test"},
        json={"token": pairing_token},
    )
    assert consumed.status_code == 200
    mobile_token = consumed.json["data"]["mobile_token"]
    replayed = client.post(
        "/api/mobile-pairings/consume",
        headers={"Origin": "https://vegai.test"},
        json={"token": pairing_token},
    )
    assert replayed.status_code == 401

    invalid_upload = client.post(
        f"/api/mobile-pairings/{pairing['pairing_id']}/images",
        headers={
            "Authorization": f"Bearer {mobile_token}",
            "Origin": "https://vegai.test",
        },
        data={"image": (BytesIO(b"not an image"), "produce.jpg")},
        content_type="multipart/form-data",
    )
    assert invalid_upload.status_code == 400
    assert invalid_upload.json["error"]["code"] == "invalid_upload"

    upload = client.post(
        f"/api/mobile-pairings/{pairing['pairing_id']}/images",
        headers={
            "Authorization": f"Bearer {mobile_token}",
            "Origin": "https://vegai.test",
        },
        data={"image": (BytesIO(_png_bytes()), "produce.png")},
        content_type="multipart/form-data",
    )
    assert upload.status_code == 201
    image_id = upload.json["data"]["image_id"]

    status = client.get(
        f"/api/mobile-pairings/{pairing['pairing_id']}",
        headers={"Authorization": f"Bearer {pairing['desktop_token']}"},
    )
    assert status.status_code == 200
    assert status.json["data"]["status"] == "paired"
    assert len(status.json["data"]["images"]) == 1

    unauthorized_preview = client.get(
        f"/api/mobile-pairings/{pairing['pairing_id']}/images/{image_id}"
    )
    assert unauthorized_preview.status_code == 404
    preview = client.get(
        f"/api/mobile-pairings/{pairing['pairing_id']}/images/{image_id}",
        headers={"Authorization": f"Bearer {pairing['desktop_token']}"},
    )
    assert preview.status_code == 200
    assert preview.data.startswith(b"\x89PNG")
    preview.close()

    promoted = client.post(
        f"/api/mobile-pairings/{pairing['pairing_id']}/promote",
        headers={"Authorization": f"Bearer {pairing['desktop_token']}"},
        json={
            "image_ids": [image_id],
            "metadata": {
                "batchId": "PHONE-001",
                "quantity": "12",
                "location": "Farm",
                "inspector": "Inspector",
                "inspectorRole": "farmer",
                "inspectionMode": "centre",
            },
        },
    )
    assert promoted.status_code == 201
    inspection_id = promoted.json["data"]["inspection_id"]
    record = repository.records[inspection_id]
    assert record["metadata"]["batch_id"] == "PHONE-001"
    assert len(record["images"]) == 1
    assert Path(record["images"][0]["path"]).is_file()
    assert not (settings.upload_folder / ".mobile_pairings" / pairing["pairing_id"]).exists()

    start = client.post(f"/api/inspection/{inspection_id}/start")
    assert start.status_code == 202
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        result = client.get(f"/api/inspection/{inspection_id}/result")
        if result.status_code == 200:
            break
        time.sleep(0.01)
    assert result.status_code == 200
    assert result.json["data"]["status"] == "completed"
    assert result.json["data"]["inspection_id"] == inspection_id


def test_mobile_pairing_rejects_cross_origin_and_expired_codes(mobile_pairing_backend):
    client, _, settings = mobile_pairing_backend
    cross_origin = client.post(
        "/api/mobile-pairings",
        headers={"Origin": "https://attacker.example"},
    )
    assert cross_origin.status_code == 403

    pairing = client.post("/api/mobile-pairings").json["data"]
    pairing_token = pairing["pair_url"].split("token=", 1)[1]
    with sqlite3.connect(settings.sqlite_database_path) as connection:
        connection.execute(
            "UPDATE mobile_camera_pairings SET pairing_expires_at = ? WHERE pairing_id = ?",
            ("2000-01-01T00:00:00+00:00", pairing["pairing_id"]),
        )

    expired = client.post(
        "/api/mobile-pairings/consume",
        headers={"Origin": "https://vegai.test"},
        json={"token": pairing_token},
    )
    assert expired.status_code == 401
    assert expired.json["error"]["code"] == "pairing_code_unavailable"


def test_preprocessing_resizes_without_upscaling():
    result = preprocess_image(
        _png_bytes(),
        max_image_bytes=1024 * 1024,
        max_image_pixels=1_000_000,
        max_side=80,
    )

    assert (result.original_width, result.original_height) == (160, 80)
    assert (result.processed_width, result.processed_height) == (80, 40)


def test_preprocessing_rejects_non_image_bytes():
    with pytest.raises(ImageValidationError, match="not a valid image"):
        preprocess_image(
            b"not an image",
            max_image_bytes=1024,
            max_image_pixels=1_000,
            max_side=100,
        )


def test_multi_image_upload_creates_one_inspection_with_unique_image_ids(backend):
    client, repository = backend
    response = client.post(
        "/api/inspection/upload",
        data={
            "images": [
                (BytesIO(_png_bytes()), "../first.png"),
                (BytesIO(_png_bytes(100, 100)), "second.png"),
            ],
            "batchId": "B-100",
        },
        content_type="multipart/form-data",
    )

    assert response.status_code == 201
    inspection_id = response.json["data"]["inspection_id"]
    record = repository.records[inspection_id]
    assert record["metadata"]["batch_id"] == "B-100"
    assert len(record["images"]) == 2
    assert len({image["image_id"] for image in record["images"]}) == 2
    assert all(Path(image["path"]).is_file() for image in record["images"])


def test_inspection_image_route_serves_only_images_saved_for_that_inspection(backend):
    client, repository = backend
    upload_response = client.post(
        "/api/inspection/upload",
        data={"image": (BytesIO(_png_bytes()), "produce.png")},
        content_type="multipart/form-data",
    )
    inspection_id = upload_response.json["data"]["inspection_id"]
    image_id = repository.records[inspection_id]["images"][0]["image_id"]

    image_response = client.get(
        f"/api/inspection/{inspection_id}/images/{image_id}"
    )
    unknown_image_response = client.get(
        f"/api/inspection/{inspection_id}/images/77b27b51-b747-4477-9503-2b64aa01f8b1"
    )
    invalid_id_response = client.get(
        f"/api/inspection/{inspection_id}/images/not-a-uuid"
    )

    assert image_response.status_code == 200
    assert image_response.mimetype == "image/png"
    assert image_response.data == _png_bytes()
    assert image_response.headers["Cache-Control"] == "private, no-store"
    repository.records[inspection_id]["images"][0].pop("path")
    legacy_image_response = client.get(
        f"/api/inspection/{inspection_id}/images/{image_id}"
    )
    assert legacy_image_response.status_code == 200
    assert legacy_image_response.data == _png_bytes()
    assert unknown_image_response.status_code == 404
    assert invalid_id_response.status_code == 400


def test_upload_rejects_invalid_image_without_creating_inspection(backend):
    client, repository = backend
    response = client.post(
        "/api/inspection/upload",
        data={"images": (BytesIO(b"not an image"), "invalid.png")},
        content_type="multipart/form-data",
    )

    assert response.status_code == 400
    assert response.json["error"]["code"] == "invalid_upload"
    assert repository.records == {}


def test_upload_treats_malformed_png_as_invalid_input(backend):
    client, repository = backend
    malformed_png = base64.b64decode(
        "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/rqsAAAAASUVORK5CYII="
    )
    response = client.post(
        "/api/inspection/upload",
        data={"image": (BytesIO(malformed_png), "broken.png")},
        content_type="multipart/form-data",
    )

    assert response.status_code == 400
    assert response.json["error"]["code"] == "invalid_upload"
    assert repository.records == {}


def test_upload_rejects_non_finite_quantity_and_removes_stored_images(backend, tmp_path):
    client, repository = backend
    response = client.post(
        "/api/inspection/upload",
        data={
            "image": (BytesIO(_png_bytes()), "produce.png"),
            "quantity": "nan",
        },
        content_type="multipart/form-data",
    )

    assert response.status_code == 400
    assert response.json["error"]["code"] == "invalid_metadata"
    assert repository.records == {}
    upload_root = tmp_path / "inspection_images"
    assert not upload_root.exists() or not any(upload_root.iterdir())


def test_start_reports_missing_gemini_key_instead_of_fake_results(backend):
    client, repository = backend
    upload_response = client.post(
        "/api/inspection/upload",
        data={"image": (BytesIO(_png_bytes()), "produce.png")},
        content_type="multipart/form-data",
    )
    inspection_id = upload_response.json["data"]["inspection_id"]

    response = client.post(f"/api/inspection/{inspection_id}/start")

    assert response.status_code == 503
    assert response.json["status"] == "unavailable"
    assert response.json["error"]["code"] == "vision_model_unavailable"
    assert repository.records[inspection_id]["status"] == "unavailable"
    assert repository.records[inspection_id]["images"][0]["detections"] == []


def test_completed_inspection_qr_returns_png(backend):
    client, repository = backend
    inspection_id = "a22d7fa8-4387-49fd-bf4b-1b9c66198c31"
    repository.create_inspection(
        {
            "inspection_id": inspection_id,
            "status": "completed",
            "metadata": {"batch_id": "B-42"},
            "images": [],
        }
    )

    response = client.get(f"/api/inspection/{inspection_id}/qr.png")

    assert response.status_code == 200
    assert response.mimetype == "image/png"
    assert response.headers["Cache-Control"] == "private, no-store"
    qr_image = Image.open(BytesIO(response.data))
    assert qr_image.format == "PNG"
    assert qr_image.width == qr_image.height
    grayscale_image = qr_image.convert("L")
    assert grayscale_image.getextrema()[0] < grayscale_image.getextrema()[1]


def test_inspection_qr_rejects_missing_or_incomplete_inspections(backend):
    client, repository = backend
    inspection_id = "a22d7fa8-4387-49fd-bf4b-1b9c66198c32"
    repository.create_inspection(
        {"inspection_id": inspection_id, "status": "processing", "images": []}
    )

    missing_response = client.get(
        "/api/inspection/a22d7fa8-4387-49fd-bf4b-1b9c66198c33/qr.png"
    )
    incomplete_response = client.get(f"/api/inspection/{inspection_id}/qr.png")

    assert missing_response.status_code == 404
    assert missing_response.json["error"]["code"] == "inspection_not_found"
    assert incomplete_response.status_code == 409
    assert incomplete_response.json["error"]["code"] == "inspection_not_completed"


def test_gemini_inspection_returns_unavailable_for_unsupported_tomato_profile(tmp_path: Path):
    settings = replace(
        Settings.from_env(),
        upload_folder=tmp_path / "inspection_images",
        sqlite_database_path=tmp_path / "inspection_history.sqlite3",
        gemini_api_key=None,
    )
    repository = InMemoryRepository()
    app = create_app(
        settings=settings,
        repository=repository,
        vision_service=FakeVisionService(["observed", "uncertain"]),
    )
    app.config.update(TESTING=True)
    client = app.test_client()

    health_response = client.get("/api/health")
    assert health_response.status_code == 200
    assert health_response.json["status"] == "ready"
    assert health_response.json["vision_model"]["available"] is True
    assert health_response.json["detection_model"]["available"] is False
    assert health_response.json["quality_scoring"]["available"] is True
    assert health_response.json["quality_scoring"]["system"] == "characteristic_weighted_score"

    upload_response = client.post(
        "/api/inspection/upload",
        data={
            "images": [
                (BytesIO(_png_bytes()), "tomato.png"),
                (BytesIO(_png_bytes(100, 80)), "tomato-2.png"),
            ]
        },
        content_type="multipart/form-data",
    )
    inspection_id = upload_response.json["data"]["inspection_id"]

    start_response = client.post(f"/api/inspection/{inspection_id}/start")
    assert start_response.status_code == 202

    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        result_response = client.get(f"/api/inspection/{inspection_id}/result")
        if result_response.status_code == 200:
            break
        time.sleep(0.01)

    assert result_response.status_code == 200
    result = result_response.json["data"]
    assert result["status"] == "completed"
    assert result["vegetable_type"] == "Tomato"
    assert result["metrics"]["quality_score"] is None
    assert result["metrics"]["quality_score_status"] == "unavailable_profile_not_configured"
    assert result["metrics"]["total_images"] == 2
    assert result["metrics"]["total_images_processed"] == 2
    assert result["metrics"]["total_classified_items"] == 0
    assert result["metrics"]["characteristic_counts"] == {}
    assert result["quality_grade"] is None
    assert result["grading_status"] == "unavailable_score_not_calculated"
    assert result["images"][0]["detections"] == []
    assert result["images"][0]["vision_report"]["observations"][0]["status"] == "observed"
    assert result["inspection_report"]["human_review_required"] is True
    image_id = result["images"][0]["image_id"]
    assert "path" not in result["images"][0]
    saved_image = repository.get_inspection(
        inspection_id,
        include_private_paths=True,
    )["images"][0]
    assert Path(saved_image["path"]).is_file()
    image_response = client.get(
        f"/api/inspection/{inspection_id}/images/{image_id}"
    )
    assert image_response.status_code == 200
    assert image_response.mimetype == "image/png"
    repository.records[inspection_id]["metrics"] = {
        "quality_score": 88,
        "quality_score_status": "ai_visual_estimate_surface_only",
    }
    legacy_result = client.get(f"/api/inspection/{inspection_id}/result")
    assert legacy_result.json["data"]["metrics"]["quality_score"] is None
    history = client.get("/api/inspection/history").json["data"]
    legacy_history_record = next(item for item in history if item["inspection_id"] == inspection_id)
    assert legacy_history_record["metrics"]["quality_score"] is None


def test_gemini_client_requires_key_before_image_analysis():
    service = GeminiVisionService(api_key=None, model="gemini-test")

    assert service.readiness()["available"] is False
    with pytest.raises(RuntimeError, match="GEMINI_API_KEY is not configured"):
        service.analyze_image(_png_bytes(), "image/png")


def test_gemini_client_sends_image_with_structured_report_schema():
    client = FakeGeminiClient()
    service = GeminiVisionService(api_key=None, model="gemini-test", client=client)

    report = service.analyze_image(_png_bytes(), "image/png")

    assert report["vegetable_type"] == "Green Chilli"
    assert report["observations"][0]["status"] == "observed"
    assert client.models.request is not None
    assert client.models.request["model"] == "gemini-test"
    assert client.models.request["config"].response_schema is GeminiInspectionReport
    image_part = client.models.request["contents"][1]
    assert image_part.inline_data.mime_type == "image/png"
    assert image_part.inline_data.data == _png_bytes()


def test_quality_calculation_and_grade_stay_unavailable_without_configuration():
    metrics = calculate_inspection_metrics(
        [
            {
                "status": "completed",
                "detections": [{"class_type": "defect"}],
                "segmentation": {"available": False},
            }
        ],
        detection_class_map={"Rot": "defect"},
        quality_score_area_weight=None,
    )

    assert metrics["total_images_processed"] == 1
    assert metrics["total_detected_defects"] is None
    assert metrics["defect_area_percentage"] is None
    assert metrics["quality_score"] is None
    assert assign_grade(None) == {
        "quality_grade": None,
        "grading_status": "unavailable_score_not_calculated",
    }


def test_onion_characteristic_counts_are_aggregated():
    metrics = calculate_characteristic_metrics(
        [
            {
                "image_id": "image-1",
                "vegetable_type": "Onion",
                "total_classified_items": 85,
                "healthy_count": 85,
                "sprouted_count": 0,
                "damaged_count": 0,
                "rotten_count": 0,
                "count_basis": "verified_detection",
            },
            {
                "image_id": "image-2",
                "vegetable_type": "Onion",
                "total_classified_items": 15,
                "healthy_count": 0,
                "sprouted_count": 5,
                "damaged_count": 7,
                "rotten_count": 3,
                "count_basis": "verified_detection",
            },
        ]
    )

    assert metrics["total_classified_items"] == 100
    assert metrics["characteristic_counts"] == {"healthy": 85, "sprouted": 5, "damaged": 7, "rotten": 3}
    assert metrics["characteristic_percentages"] == {"healthy": 85.0, "sprouted": 5.0, "damaged": 7.0, "rotten": 3.0}
    assert metrics["weighted_defect_score"] == 7.5
    assert metrics["quality_score"] == 92.5
    unavailable = calculate_characteristic_metrics(
        [{"image_id": "unknown", "vegetable_type": "Unknown", "observations": []}]
    )
    assert unavailable["quality_score"] is None


@pytest.mark.parametrize(
    ("score", "grade"),
    [
        (100, "Grade A"),
        (90.5, "Grade A"),
        (90, "Grade B"),
        (80, "Grade B"),
        (79.99, "Grade C"),
        (70, "Grade C"),
        (69.99, "Grade D"),
        (50, "Grade D"),
    ],
)
def test_characteristic_grade_boundaries(score, grade):
    assert assign_grade(score)["quality_grade"] == grade


def test_weighted_characteristic_score_cases():
    cases = [
        ({"healthy": 100, "sprouted": 0, "damaged": 0, "rotten": 0}, 100),
        ({"healthy": 85, "sprouted": 5, "damaged": 7, "rotten": 3}, 92.5),
        ({"healthy": 70, "sprouted": 10, "damaged": 10, "rotten": 10}, 83),
        ({"healthy": 40, "sprouted": 20, "damaged": 20, "rotten": 20}, 66),
    ]
    for counts, expected_score in cases:
        total = sum(counts.values())
        metrics = calculate_characteristic_metrics(
            [{
                "vegetable_type": "Onion",
                "total_classified_items": total,
                "healthy_count": counts["healthy"],
                "sprouted_count": counts["sprouted"],
                "damaged_count": counts["damaged"],
                "rotten_count": counts["rotten"],
                "count_basis": "verified_detection",
            }]
        )
        assert metrics["quality_score"] == expected_score

    empty = calculate_characteristic_metrics(
        [{
            "vegetable_type": "Onion",
            "total_classified_items": 0,
            "healthy_count": 0,
            "sprouted_count": 0,
            "damaged_count": 0,
            "rotten_count": 0,
            "count_basis": "unavailable",
        }]
    )
    assert empty["quality_score"] is None


def test_legacy_observation_records_have_no_characteristic_score():
    metrics = calculate_characteristic_metrics(
        [
            {
                "image_id": "image-1",
                "vegetable_type": "Onion",
                "observations": [
                    {"label": "Freshness", "status": "observed", "is_concern": False},
                    {"label": "Size: Small", "status": "observed", "is_concern": False},
                    {"label": "Uniformity", "status": "observed", "is_concern": False},
                ],
            },
            {
                "image_id": "image-2",
                "vegetable_type": "Onion",
                "observations": [
                    {"label": "Freshness", "status": "observed", "is_concern": True},
                    {"label": "Size: Large", "status": "observed", "is_concern": True},
                    {"label": "Uniformity", "status": "observed", "is_concern": True},
                ],
            },
        ]
    )

    assert metrics["quality_score"] is None
    assert metrics["quality_score_status"] == "unavailable_no_classified_items"


def test_sqlite_persists_inspection_images_and_detection_results(tmp_path: Path):
    database_path = tmp_path / "inspection_history.sqlite3"
    repository = SQLiteInspectionRepository(database_path)
    record = {
        "inspection_id": "inspection-1",
        "status": "completed",
        "created_at": "2026-12-02T10:00:00+00:00",
        "completed_at": "2026-12-02T10:01:00+00:00",
        "vegetable_type": "Tomato",
        "metadata": {"batch_id": "B-100"},
        "images": [
            {
                "image_id": "image-1",
                "path": str(tmp_path / "uploads" / "image-1.jpg"),
                "vegetable_type": "Tomato",
                "detections": [
                    {
                        "class_id": 0,
                        "class_name": "Tomato",
                        "class_type": "vegetable",
                        "confidence": 0.96,
                    },
                    {
                        "class_id": 1,
                        "class_name": "Rot",
                        "class_type": "defect",
                        "confidence": 0.82,
                    },
                ],
            }
        ],
        "metrics": {"quality_score": 90, "total_detected_defects": 1},
        "quality_grade": "Grade A",
    }

    repository.create_inspection(record)
    reopened_repository = SQLiteInspectionRepository(database_path)
    restored = reopened_repository.get_inspection("inspection-1", include_private_paths=True)

    assert restored is not None
    assert restored["vegetable_type"] == "Tomato"
    assert restored["created_at"] == record["created_at"]
    assert restored["images"][0]["path"] == record["images"][0]["path"]
    assert restored["images"][0]["detections"][1]["class_name"] == "Rot"
    assert restored["images"][0]["detections"][1]["confidence"] == 0.82

    with sqlite3.connect(database_path) as connection:
        image_path = connection.execute(
            "SELECT image_path FROM inspection_images WHERE image_id = ?",
            ("image-1",),
        ).fetchone()[0]
        detection = connection.execute(
            "SELECT class_name, confidence FROM detections WHERE image_id = ? ORDER BY position",
            ("image-1",),
        ).fetchall()
    assert image_path == record["images"][0]["path"]
    assert detection == [("Tomato", 0.96), ("Rot", 0.82)]

    metrics = reopened_repository.dashboard_metrics()
    assert metrics["total_inspections"] == 1
    assert metrics["total_images"] == 1
    assert metrics["total_images_analyzed"] == 1
    assert metrics["total_detected_defects"] == 1
    assert metrics["average_quality_score"] == 90
    assert metrics["data_source"] == "sqlite_inspection_records"


def test_sqlite_history_and_dashboard_routes_survive_app_recreation(tmp_path: Path):
    settings = replace(
        Settings.from_env(),
        sqlite_database_path=tmp_path / "inspection_history.sqlite3",
        upload_folder=tmp_path / "inspection_images",
        detection_model_path=tmp_path / "missing-detection.pt",
        segmentation_model_path=None,
        detection_class_map={},
        segmentation_class_map={},
        gemini_api_key=None,
    )
    first_client = create_app(settings=settings).test_client()
    upload_response = first_client.post(
        "/api/inspection/upload",
        data={
            "images": (BytesIO(_png_bytes()), "tomato.png"),
            "batchId": "B-100",
        },
        content_type="multipart/form-data",
    )
    assert upload_response.status_code == 201
    inspection_id = upload_response.json["data"]["inspection_id"]

    second_client = create_app(settings=settings).test_client()
    history_response = second_client.get("/api/inspection/history")
    metrics_response = second_client.get("/api/dashboard/metrics")

    assert history_response.status_code == 200
    assert history_response.json["data_source"] == "sqlite_inspection_records"
    assert history_response.json["data"][0]["inspection_id"] == inspection_id
    assert "path" not in history_response.json["data"][0]["images"][0]
    assert history_response.json["data"][0]["vegetable_type"] is None
    assert metrics_response.status_code == 200
    assert metrics_response.json["data"]["total_inspections"] == 1
    assert metrics_response.json["data"]["total_images"] == 1

    start_response = second_client.post(f"/api/inspection/{inspection_id}/start")
    result_response = second_client.get(f"/api/inspection/{inspection_id}/result")

    assert start_response.status_code == 503
    assert start_response.json["error"]["code"] == "vision_model_unavailable"
    assert result_response.status_code == 200
    assert result_response.json["data"]["status"] == "unavailable"
    assert result_response.json["data"]["images"][0]["detections"] == []


def test_sqlite_persists_gemini_reports_without_claiming_defect_counts(tmp_path: Path):
    repository = SQLiteInspectionRepository(tmp_path / "vision_history.sqlite3")
    record = {
        "inspection_id": "inspection-vision",
        "status": "completed",
        "created_at": "2026-12-02T10:00:00+00:00",
        "vegetable_type": "Tomato",
        "metrics": None,
        "images": [
            {
                "image_id": "image-vision",
                "path": str(tmp_path / "tomato.jpg"),
                "status": "completed",
                "detections": [],
                "vision_report": {
                    "vegetable_type": "Tomato",
                    "observations": [
                        {
                            "label": "Discoloration",
                            "status": "uncertain",
                            "description": "A patch may be discolored.",
                            "visual_evidence": "A muted area is visible.",
                        }
                    ],
                },
            }
        ],
        "inspection_report": {
            "provider": "Google Gemini",
            "model": "gemini-test",
            "human_review_required": True,
            "review_status": "pending",
            "image_reports": [
                {
                    "image_id": "image-vision",
                    "vegetable_type": "Tomato",
                    "summary": "Surface view only.",
                    "observations": [
                        {
                            "label": "Discoloration",
                            "status": "uncertain",
                            "description": "A patch may be discolored.",
                            "visual_evidence": "A muted area is visible.",
                        }
                    ],
                }
            ],
        },
    }

    repository.create_inspection(record)
    reopened = SQLiteInspectionRepository(tmp_path / "vision_history.sqlite3")
    restored = reopened.get_inspection("inspection-vision")
    metrics = reopened.dashboard_metrics()

    assert restored is not None
    assert restored["inspection_report"]["image_reports"][0]["observations"][0]["status"] == "uncertain"
    assert restored["images"][0]["vision_report"]["observations"][0]["label"] == "Discoloration"
    assert metrics["total_detected_defects"] is None
    assert metrics["visual_inspections"] == 1
    assert metrics["total_visual_observations"] == 1
    assert metrics["uncertain_visual_observations"] == 1
    assert metrics["total_images_analyzed"] == 1
    assert metrics["pending_human_reviews"] == 1
    assert metrics["reviewed_human_reviews"] == 0
    assert metrics["vegetable_summary"] == [
        {
            "vegetable_type": "Tomato",
            "inspection_count": 1,
            "images_analyzed": 1,
            "visual_observations": 1,
        }
    ]


def test_review_status_is_persisted_and_updates_dashboard_metrics(tmp_path: Path):
    settings = replace(
        Settings.from_env(),
        sqlite_database_path=tmp_path / "inspection_history.sqlite3",
        upload_folder=tmp_path / "inspection_images",
        detection_model_path=tmp_path / "missing-detection.pt",
        segmentation_model_path=None,
        detection_class_map={},
        segmentation_class_map={},
        gemini_api_key=None,
    )
    repository = SQLiteInspectionRepository(settings.sqlite_database_path)
    inspection_id = "77b27b51-b747-4477-9503-2b64aa01f8b1"
    repository.create_inspection(
        {
            "inspection_id": inspection_id,
            "status": "completed",
            "created_at": "2026-12-02T10:00:00+00:00",
            "vegetable_type": "Green Chilli",
            "images": [
                {
                    "image_id": "image-review",
                    "status": "completed",
                    "detections": [],
                }
            ],
            "inspection_report": {
                "human_review_required": True,
                "review_status": "pending",
                "image_reports": [
                    {
                        "image_id": "image-review",
                        "vegetable_type": "Green Chilli",
                        "observations": [],
                    }
                ],
            },
        }
    )
    client = create_app(settings=settings, repository=repository).test_client()

    response = client.post(f"/api/inspection/{inspection_id}/review")

    assert response.status_code == 200
    assert response.json["data"]["inspection_report"]["review_status"] == "reviewed"
    assert response.json["data"]["inspection_report"]["reviewed_at"]
    reopened = SQLiteInspectionRepository(settings.sqlite_database_path)
    restored = reopened.get_inspection(inspection_id)
    metrics = reopened.dashboard_metrics()
    assert restored["inspection_report"]["review_status"] == "reviewed"
    assert metrics["pending_human_reviews"] == 0
    assert metrics["reviewed_human_reviews"] == 1


def test_review_status_cannot_be_set_for_uncompleted_inspection(backend):
    client, repository = backend
    inspection_id = "77b27b51-b747-4477-9503-2b64aa01f8b1"
    repository.create_inspection(
        {
            "inspection_id": inspection_id,
            "status": "uploaded",
            "images": [],
            "inspection_report": {"human_review_required": True},
        }
    )

    response = client.post(f"/api/inspection/{inspection_id}/review")

    assert response.status_code == 409
    assert response.json["error"]["code"] == "review_not_required"


def test_dashboard_metrics_count_distinct_saved_batches(tmp_path: Path):
    repository = SQLiteInspectionRepository(tmp_path / "dashboard.sqlite3")
    records = [
        {
            "inspection_id": "inspection-1",
            "status": "completed",
            "created_at": "2026-12-02T10:00:00+00:00",
            "metadata": {"batch_id": "B-100"},
            "images": [{"image_id": "image-1", "path": "image-1.png", "detections": []}],
            "metrics": {"quality_score": 90, "total_detected_defects": 2},
            "quality_grade": "Grade A",
        },
        {
            "inspection_id": "inspection-2",
            "status": "uploaded",
            "created_at": "2026-12-02T10:01:00+00:00",
            "metadata": {"batch_id": " B-100 "},
            "images": [
                {"image_id": "image-2", "path": "image-2.png", "detections": []},
                {"image_id": "image-3", "path": "image-3.png", "detections": []},
            ],
            "metrics": {},
        },
        {
            "inspection_id": "inspection-3",
            "status": "unavailable",
            "created_at": "2026-12-02T10:02:00+00:00",
            "metadata": {"batch_id": "B-200"},
            "images": [{"image_id": "image-4", "path": "image-4.png", "detections": []}],
            "metrics": {},
        },
    ]
    for record in records:
        repository.create_inspection(record)

    metrics = repository.dashboard_metrics()

    assert metrics["total_inspections"] == 3
    assert metrics["completed_inspections"] == 1
    assert metrics["total_batches"] == 2
    assert metrics["total_images"] == 4
    assert metrics["total_images_analyzed"] == 1
    assert metrics["total_detected_defects"] == 2
    assert metrics["average_quality_score"] == 90


def test_dashboard_metrics_recalculates_legacy_visual_scores_from_observations(
    tmp_path: Path,
):
    repository = SQLiteInspectionRepository(tmp_path / "dashboard.sqlite3")
    repository.create_inspection(
        {
            "inspection_id": "visual-score-inspection",
            "status": "completed",
            "created_at": "2026-12-02T10:00:00+00:00",
            "images": [],
            "metrics": {
                "quality_score": 88,
                "quality_score_status": "ai_visual_estimate_surface_only",
            },
            "inspection_report": {
                "image_reports": [
                    {
                        "image_id": "image-1",
                        "vegetable_type": "Tomato",
                        "observations": [
                            {
                                "label": "Rotten",
                                "status": "observed",
                                "is_concern": True,
                            }
                        ],
                    },
                    {
                        "image_id": "image-2",
                        "vegetable_type": "Tomato",
                        "observations": [
                            {
                                "label": "Rotten",
                                "status": "uncertain",
                                "is_concern": True,
                            }
                        ],
                    },
                ]
            },
        }
    )

    metrics = repository.dashboard_metrics()

    assert metrics["average_quality_score"] is None


def test_green_chilli_characteristic_profile():
    metrics = calculate_characteristic_metrics(
        [{
            "vegetable_type": "Green Chilli",
            "total_classified_items": 100,
            "healthy_count": 70,
            "spotted_count": 10,
            "wrinkled_count": 10,
            "rotten_count": 10,
            "count_basis": "observation_estimate",
        }]
    )

    assert metrics["quality_score"] == 82
    assert metrics["weighted_defect_score"] == 18
    assert metrics["characteristic_percentages"] == {
        "healthy": 70.0,
        "spotted": 10.0,
        "wrinkled": 10.0,
        "rotten": 10.0,
    }
    assert metrics["count_basis"] == "observation_estimate"


@pytest.mark.parametrize(
    "field",
    ["healthy_count", "sprouted_count", "damaged_count", "rotten_count"],
)
def test_negative_or_missing_characteristic_counts_are_unavailable(field):
    report = {
        "vegetable_type": "Onion",
        "total_classified_items": 10,
        "healthy_count": 5,
        "sprouted_count": 2,
        "damaged_count": 2,
        "rotten_count": 1,
        "count_basis": "verified_detection",
    }
    report[field] = -1
    metrics = calculate_characteristic_metrics([report])
    assert metrics["quality_score"] is None
    assert metrics["quality_score_status"] == "unavailable_no_classified_items"


def test_invalid_characteristic_count_sum_is_unavailable():
    metrics = calculate_characteristic_metrics(
        [{
            "vegetable_type": "Onion",
            "total_classified_items": 10,
            "healthy_count": 10,
            "sprouted_count": 1,
            "damaged_count": 0,
            "rotten_count": 0,
            "count_basis": "verified_detection",
        }]
    )
    assert metrics["quality_score"] is None
