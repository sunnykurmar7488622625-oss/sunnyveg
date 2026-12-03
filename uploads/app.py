import mimetypes
import json
import os
import queue
import shutil
import sys
import threading
import time
from datetime import datetime, timezone
from io import BytesIO
from math import isfinite
from pathlib import Path
from typing import Any
from urllib.parse import urlsplit
from uuid import UUID, uuid4

import qrcode
from dotenv import load_dotenv
from flask import Flask, jsonify, make_response, render_template, request, send_file, url_for
from flask_cors import CORS
from flask_sock import Sock
from werkzeug.utils import secure_filename

if __package__ in {None, ""}:                    
    sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from uploads.calculation import calculate_observation_metrics
from uploads.config import BASE_DIR, Settings
from uploads.detection import DetectionService
from uploads.detection import ModelUnavailableError
from uploads.grading import assign_grade
from uploads.inspection import InspectionService
from uploads.preprocessing import ImageValidationError
from uploads.preprocessing import validate_image_bytes
from uploads.pairing import CameraPairingStore
from uploads.sqlite import (
    DatabaseUnavailableError,
    InspectionRepository,
    SQLiteInspectionRepository,
    to_json_compatible,
)
from uploads.segmentation import SegmentationService
from uploads.vlm import (
    GeminiVisionService,
    VisionModelUnavailableError,
    VisionProviderError,
    VisionService,
)
from uploads.upload import (
    ALLOWED_EXTENSIONS,
    UploadValidationError,
    remove_inspection_uploads,
    save_uploaded_images,
)


load_dotenv(BASE_DIR / ".env")


class PairingEventHub:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._subscribers: dict[str, set[queue.Queue[dict[str, Any]]]] = {}

    def subscribe(self, pairing_id: str) -> queue.Queue[dict[str, Any]]:
        event_queue: queue.Queue[dict[str, Any]] = queue.Queue()
        with self._lock:
            self._subscribers.setdefault(pairing_id, set()).add(event_queue)
        return event_queue

    def unsubscribe(self, pairing_id: str, event_queue: queue.Queue[dict[str, Any]]) -> None:
        with self._lock:
            subscribers = self._subscribers.get(pairing_id)
            if subscribers is None:
                return
            subscribers.discard(event_queue)
            if not subscribers:
                self._subscribers.pop(pairing_id, None)

    def publish(self, pairing_id: str, event: dict[str, Any]) -> None:
        with self._lock:
            subscribers = tuple(self._subscribers.get(pairing_id, ()))
        for event_queue in subscribers:
            event_queue.put(event)


def create_app(
    settings: Settings | None = None,
    repository: InspectionRepository | None = None,
    vision_service: VisionService | None = None,
) -> Flask:
    settings = settings or Settings.from_env()
    app = Flask(
        __name__,
        template_folder=str(BASE_DIR / "sunnyveg" / "templates"),
        static_folder=str(BASE_DIR / "sunnyveg" / "static"),
    )
    CORS(app)
    app.config["MAX_CONTENT_LENGTH"] = settings.max_request_bytes

    repository = repository or SQLiteInspectionRepository(settings.sqlite_database_path)
    pairing_store = CameraPairingStore(settings.sqlite_database_path)
    pairing_events = PairingEventHub()
    detector = DetectionService(
        model_path=settings.detection_model_path,
        class_map=settings.detection_class_map,
        confidence_threshold=settings.confidence_threshold,
        image_size=settings.image_max_side,
    )
    segmenter = SegmentationService(
        model_path=settings.segmentation_model_path,
        class_map=settings.segmentation_class_map,
        confidence_threshold=settings.confidence_threshold,
        image_size=settings.image_max_side,
    )
    vision_service = vision_service or GeminiVisionService(
        api_key=settings.gemini_api_key,
        model=settings.gemini_model,
    )
    inspection_service = InspectionService(
        repository=repository,  
        vision_service=vision_service,
        max_image_bytes=settings.max_image_bytes,
        max_image_pixels=settings.max_image_pixels,
        image_max_side=settings.image_max_side,
        grade_a_min_score=settings.grade_a_min_score,
        grade_b_min_score=settings.grade_b_min_score,
    )
    app.extensions["vegai_repository"] = repository
    app.extensions["vegai_pairing_store"] = pairing_store
    app.extensions["vegai_detector"] = detector
    app.extensions["vegai_segmenter"] = segmenter
    app.extensions["vegai_vision_service"] = vision_service
    app.extensions["vegai_inspection_service"] = inspection_service

    active_jobs: set[str] = set()
    jobs_lock = threading.Lock()
    pairing_creation_times: dict[str, list[float]] = {}
    pairing_creation_lock = threading.Lock()
    pairing_cleanup_lock = threading.Lock()
    last_pairing_cleanup = 0.0

    @app.before_request
    def cleanup_expired_mobile_pairings():
        nonlocal last_pairing_cleanup
        if not request.path.startswith("/api/mobile-pairings"):
            return None
        now = time.monotonic()
        with pairing_cleanup_lock:
            if now - last_pairing_cleanup < 60:
                return None
            last_pairing_cleanup = now
        try:
            for expired_id in pairing_store.expire_old_sessions():
                _remove_pairing_files(settings.upload_folder, expired_id)
        except (DatabaseUnavailableError, OSError):
            app.logger.exception("Could not clean expired mobile camera pairings")
        return None

    @app.get("/")
    def home():
        return render_template("index.html")

    @app.get("/mobile-camera")
    def mobile_camera_page():
        response = make_response(render_template("mobile_camera.html"))
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.get("/api/health")
    def health():
        database_state: dict[str, object]
        try:
            repository.ping()
            database_state = {"available": True}
        except DatabaseUnavailableError as error:
            database_state = {"available": False, "reason": str(error)}

        model_state = detector.readiness()
        segmentation_state = segmenter.readiness()
        vision_state = vision_service.readiness()
        service_ready = database_state["available"] and vision_state["available"]
        return jsonify(
            {
                "status": "ready" if service_ready else "degraded",
                "service": "AI Inspection Backend",
                "database_type": "SQLite",
                "database": database_state,
                "vision_model": vision_state,
                "detection_model": model_state,
                "segmentation_model": segmentation_state,
                "quality_scoring": {
                    "available": (
                        vision_state["available"]
                        or settings.quality_score_area_weight is not None
                    ),
                    "observation_score_available": vision_state["available"],
                    "area_weight_configured": settings.quality_score_area_weight is not None,
                    "grade_thresholds_configured": (
                        settings.grade_a_min_score is not None
                        and settings.grade_b_min_score is not None
                    ),
                },
            }
        )

    @app.post("/api/mobile-pairings")
    def create_mobile_pairing():
        if not _pairing_origin_allowed(settings):
            return _error_response("Pairing requests must come from this VegAI site", "origin_not_allowed", 403)
        client_key = request.remote_addr or "unknown"
        now = time.monotonic()
        with pairing_creation_lock:
            recent_requests = [
                timestamp
                for timestamp in pairing_creation_times.get(client_key, [])
                if now - timestamp < 60
            ]
            if len(recent_requests) >= 5:
                return _error_response("Too many pairing requests; wait one minute and retry", "pairing_rate_limited", 429)
            recent_requests.append(now)
            pairing_creation_times[client_key] = recent_requests
        public_base_url = settings.mobile_camera_public_url or request.host_url.rstrip("/")
        if urlsplit(public_base_url).scheme.lower() != "https":
            return _error_response(
                "Set MOBILE_CAMERA_PUBLIC_URL to an HTTPS address reachable by the phone",
                "https_required",
                400,
            )
        try:
            session, pairing_token, desktop_token = pairing_store.create()
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)

        pair_url = f"{public_base_url}/mobile-camera#token={pairing_token}"
        response = jsonify(
            {
                "success": True,
                "data": {
                    **session,
                    "pair_url": pair_url,
                    "desktop_token": desktop_token,
                    "max_images": settings.max_images_per_inspection,
                },
            }
        )
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response, 201

    @app.post("/api/mobile-pairings/<pairing_id>/qr.png")
    def mobile_pairing_qr(pairing_id: str):
        if not _is_inspection_id(pairing_id):
            return _error_response("Invalid pairing ID", "invalid_pairing_id", 400)
        if not _pairing_origin_allowed(settings):
            return _error_response("Pairing requests must come from this VegAI site", "origin_not_allowed", 403)
        desktop_token = _bearer_token()
        payload = request.get_json(silent=True)
        pairing_token = payload.get("token") if isinstance(payload, dict) else None
        try:
            valid_code = (
                isinstance(desktop_token, str)
                and isinstance(pairing_token, str)
                and pairing_store.verify_pairing_code(pairing_id, desktop_token, pairing_token)
            )
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if not valid_code:
            return _error_response("Pairing code is invalid or expired", "pairing_code_unavailable", 401)
        public_base_url = settings.mobile_camera_public_url or request.host_url.rstrip("/")
        qr_image = qrcode.make(f"{public_base_url}/mobile-camera#token={pairing_token}")
        image_buffer = BytesIO()
        qr_image.save(image_buffer, format="PNG")
        image_buffer.seek(0)
        response = send_file(
            image_buffer,
            mimetype="image/png",
            as_attachment=False,
            download_name=f"mobile-pairing-{pairing_id}.png",
            max_age=0,
        )
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.post("/api/mobile-pairings/consume")
    def consume_mobile_pairing():
        if not _pairing_origin_allowed(settings):
            return _error_response("Pairing requests must come from this VegAI site", "origin_not_allowed", 403)
        payload = request.get_json(silent=True)
        payload = payload if isinstance(payload, dict) else {}
        pairing_token = payload.get("token")
        if not isinstance(pairing_token, str) or not 1 <= len(pairing_token) <= 128:
            return _error_response("A pairing code is required", "pairing_code_required", 400)
        try:
            pairing = pairing_store.consume_pairing_token(pairing_token)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if pairing is None:
            return _error_response("Pairing code is invalid, expired, or already used", "pairing_code_unavailable", 401)
        session, mobile_token = pairing
        pairing_events.publish(
            session["pairing_id"],
            {"type": "mobile_connected", "status": session["status"]},
        )
        response = jsonify(
            {
                "success": True,
                "data": {
                    "pairing_id": session["pairing_id"],
                    "mobile_token": mobile_token,
                    "expires_at": session["expires_at"],
                    "max_images": settings.max_images_per_inspection,
                },
            }
        )
        response.headers["Cache-Control"] = "private, no-store"
        response.headers["Referrer-Policy"] = "no-referrer"
        return response

    @app.get("/api/mobile-pairings/<pairing_id>")
    def mobile_pairing_status(pairing_id: str):
        if not _is_inspection_id(pairing_id):
            return _error_response("Invalid pairing ID", "invalid_pairing_id", 400)
        if not _pairing_origin_allowed(settings):
            return _error_response("Pairing requests must come from this VegAI site", "origin_not_allowed", 403)
        desktop_token = _bearer_token()
        try:
            session = pairing_store.authenticate_desktop(pairing_id, desktop_token or "")
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if session is None:
            return _error_response("Pairing session is invalid or expired", "pairing_unavailable", 401)
        for image in session["images"]:
            image["preview_url"] = url_for(
                "mobile_pairing_image",
                pairing_id=pairing_id,
                image_id=image["image_id"],
            )
        session["max_images"] = settings.max_images_per_inspection
        response = jsonify({"success": True, "data": session})
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @app.post("/api/mobile-pairings/<pairing_id>/images")
    def upload_mobile_pairing_image(pairing_id: str):
        if not _is_inspection_id(pairing_id):
            return _error_response("Invalid pairing ID", "invalid_pairing_id", 400)
        if not _pairing_origin_allowed(settings):
            return _error_response("Pairing requests must come from this VegAI site", "origin_not_allowed", 403)
        mobile_token = _bearer_token()
        if not mobile_token:
            return _error_response("Mobile pairing authorization is required", "pairing_unauthorized", 401)
        try:
            session = pairing_store.authenticate_mobile(pairing_id, mobile_token)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if session is None:
            return _error_response("Pairing session is invalid or expired", "pairing_unavailable", 401)
        uploaded_file = request.files.get("image")
        if uploaded_file is None or not uploaded_file.filename:
            return _error_response("Choose a photo to upload", "image_required", 400)
        extension = Path(uploaded_file.filename).suffix.lower()
        if extension not in ALLOWED_EXTENSIONS:
            return _error_response("Supported image formats are JPG, PNG, and WebP", "invalid_upload", 400)
        image_bytes = uploaded_file.read()
        try:
            width, height = validate_image_bytes(
                image_bytes,
                max_image_bytes=settings.max_image_bytes,
                max_image_pixels=settings.max_image_pixels,
            )
        except ImageValidationError as error:
            return _error_response(str(error), "invalid_upload", 400)
        image_id = str(uuid4())
        filename = f"{image_id}{extension}"
        pairing_folder = settings.upload_folder / ".mobile_pairings" / pairing_id
        image_path = pairing_folder / filename
        try:
            pairing_folder.mkdir(parents=True, exist_ok=True)
            with image_path.open("xb") as image_file:
                image_file.write(image_bytes)
            image = {
                "image_id": image_id,
                "filename": filename,
                "original_filename": secure_filename(uploaded_file.filename) or "mobile-photo",
                "width": width,
                "height": height,
                "size_bytes": len(image_bytes),
            }
            updated_session = pairing_store.add_image(
                pairing_id,
                mobile_token,
                image,
                settings.max_images_per_inspection,
            )
        except ValueError as error:
            image_path.unlink(missing_ok=True)
            return _error_response(str(error), "image_limit_reached", 400)
        except DatabaseUnavailableError as error:
            image_path.unlink(missing_ok=True)
            return _error_response(str(error), "database_unavailable", 503)
        except OSError:
            image_path.unlink(missing_ok=True)
            app.logger.exception("Could not store a mobile pairing image")
            return _error_response("Could not store the mobile image", "image_storage_failed", 500)
        if updated_session is None:
            image_path.unlink(missing_ok=True)
            return _error_response("Pairing session is invalid or expired", "pairing_unavailable", 401)
        pairing_events.publish(
            pairing_id,
            {
                "type": "image_added",
                "image_count": len(updated_session["images"]),
                "image_id": image_id,
            },
        )
        return jsonify(
            {
                "success": True,
                "data": {
                    "image_id": image_id,
                    "image_count": len(updated_session["images"]),
                    "max_images": settings.max_images_per_inspection,
                },
            }
        ), 201

    @app.get("/api/mobile-pairings/<pairing_id>/images/<image_id>")
    def mobile_pairing_image(pairing_id: str, image_id: str):
        if not _is_inspection_id(pairing_id) or not _is_inspection_id(image_id):
            return _error_response("Invalid pairing or image ID", "invalid_image_id", 400)
        if not _pairing_origin_allowed(settings):
            return _error_response("Pairing requests must come from this VegAI site", "origin_not_allowed", 403)
        desktop_token = _bearer_token()
        try:
            image_record = pairing_store.get_desktop_image(
                pairing_id,
                desktop_token or "",
                image_id,
            )
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if image_record is None:
            return _error_response("Paired image is unavailable", "image_not_found", 404)
        _, image = image_record
        image_path = _pairing_image_path(settings.upload_folder, pairing_id, image["filename"])
        if image_path is None or not image_path.is_file():
            return _error_response("Paired image is unavailable", "image_not_found", 404)
        response = send_file(
            image_path,
            mimetype=mimetypes.guess_type(image_path.name)[0] or "application/octet-stream",
            conditional=True,
            max_age=0,
        )
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @app.post("/api/mobile-pairings/<pairing_id>/promote")
    def promote_mobile_pairing(pairing_id: str):
        if not _is_inspection_id(pairing_id):
            return _error_response("Invalid pairing ID", "invalid_pairing_id", 400)
        if not _pairing_origin_allowed(settings):
            return _error_response("Pairing requests must come from this VegAI site", "origin_not_allowed", 403)
        desktop_token = _bearer_token()
        if not desktop_token:
            return _error_response("Desktop pairing authorization is required", "pairing_unauthorized", 401)
        payload = request.get_json(silent=True)
        payload = payload if isinstance(payload, dict) else {}
        selected_image_ids = payload.get("image_ids")
        if not isinstance(selected_image_ids, list) or not all(
            isinstance(image_id, str) for image_id in selected_image_ids
        ):
            return _error_response("Select valid paired images", "invalid_images", 400)
        try:
            promotion = pairing_store.begin_promotion(
                pairing_id,
                desktop_token,
                selected_image_ids,
                settings.max_images_per_inspection,
            )
        except ValueError as error:
            return _error_response(str(error), "invalid_images", 400)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if promotion is None:
            return _error_response("Pairing session is invalid, expired, or already used", "pairing_unavailable", 401)
        _, selected_images = promotion
        inspection_id = str(uuid4())
        inspection_folder = settings.upload_folder / inspection_id
        stored_images: list[dict[str, Any]] = []
        form_data = payload.get("metadata") or {}
        if not isinstance(form_data, dict):
            pairing_store.reset_promotion(pairing_id)
            return _error_response("Inspection metadata must be an object", "invalid_metadata", 400)
        text_metadata_fields = (
            "batchId",
            "batch_id",
            "location",
            "inspector",
            "inspectorRole",
            "inspector_role",
            "inspectionMode",
            "inspection_mode",
        )
        if any(
            field in form_data and form_data[field] is not None
            and not isinstance(form_data[field], str)
            for field in text_metadata_fields
        ):
            pairing_store.reset_promotion(pairing_id)
            return _error_response("Inspection metadata contains an invalid value", "invalid_metadata", 400)
        raw_quantity = form_data.get("quantity")
        if raw_quantity is not None and (
            isinstance(raw_quantity, bool)
            or not isinstance(raw_quantity, (str, int, float))
        ):
            pairing_store.reset_promotion(pairing_id)
            return _error_response("Inspection quantity is invalid", "invalid_metadata", 400)
        quantity = _parse_optional_quantity(str(raw_quantity or ""))
        if raw_quantity and quantity is None:
            pairing_store.reset_promotion(pairing_id)
            return _error_response("Quantity must be a positive number", "invalid_metadata", 400)
        try:
            inspection_folder.mkdir(parents=True, exist_ok=False)
            for staged_image in selected_images:
                source_path = _pairing_image_path(
                    settings.upload_folder,
                    pairing_id,
                    staged_image["filename"],
                )
                if source_path is None or not source_path.is_file():
                    raise OSError("A staged mobile image is missing")
                filename = f"{uuid4()}{Path(staged_image['filename']).suffix.lower()}"
                destination = inspection_folder / filename
                shutil.copyfile(source_path, destination)
                stored_images.append(
                    {
                        **staged_image,
                        "filename": filename,
                        "path": str(destination.resolve()),
                        "status": "uploaded",
                        "detections": [],
                        "segmentation": None,
                        "error": None,
                    }
                )
            document = {
                "inspection_id": inspection_id,
                "status": "uploaded",
                "created_at": _utc_now(),
                "vegetable_type": None,
                "metadata": {
                    "batch_id": form_data.get("batchId") or form_data.get("batch_id"),
                    "quantity": quantity,
                    "location": form_data.get("location"),
                    "inspector": form_data.get("inspector"),
                    "inspector_role": form_data.get("inspectorRole")
                    or form_data.get("inspector_role"),
                    "inspection_mode": form_data.get("inspectionMode")
                    or form_data.get("inspection_mode"),
                },
                "images": stored_images,
                "progress": {"total": len(stored_images), "processed": 0},
                "metrics": None,
                "quality_grade": None,
                "grading_status": "unavailable_thresholds_not_configured",
                "error": None,
            }
            repository.create_inspection(document)
        except DatabaseUnavailableError as error:
            _remove_upload_folder(inspection_folder)
            pairing_store.reset_promotion(pairing_id)
            return _error_response(str(error), "database_unavailable", 503)
        except OSError:
            _remove_upload_folder(inspection_folder)
            pairing_store.reset_promotion(pairing_id)
            app.logger.exception("Could not promote mobile camera images")
            return _error_response("Could not promote mobile camera images", "image_storage_failed", 500)

        try:
            pairing_store.finish_promotion(pairing_id)
            _remove_pairing_files(settings.upload_folder, pairing_id)
        except (DatabaseUnavailableError, OSError):
            app.logger.exception("Inspection was created but mobile pairing cleanup failed")
            return _error_response(
                "Inspection was created, but temporary mobile images could not be fully cleaned up",
                "pairing_cleanup_failed",
                500,
            )
        return (
            jsonify(
                {
                    "success": True,
                    "message": "Mobile images added to an inspection",
                    "data": {
                        "inspection_id": inspection_id,
                        "status": "uploaded",
                        "image_count": len(stored_images),
                    },
                }
            ),
            201,
        )

    @app.delete("/api/mobile-pairings/<pairing_id>")
    def cancel_mobile_pairing(pairing_id: str):
        if not _is_inspection_id(pairing_id):
            return _error_response("Invalid pairing ID", "invalid_pairing_id", 400)
        if not _pairing_origin_allowed(settings):
            return _error_response("Pairing requests must come from this VegAI site", "origin_not_allowed", 403)
        desktop_token = _bearer_token()
        try:
            cancelled = bool(desktop_token and pairing_store.cancel(pairing_id, desktop_token))
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if not cancelled:
            return _error_response("Pairing session is invalid or expired", "pairing_unavailable", 401)
        try:
            _remove_pairing_files(settings.upload_folder, pairing_id)
        except OSError:
            app.logger.exception("Could not remove cancelled mobile pairing images")
            return _error_response("Pairing was cancelled, but temporary images could not be removed", "cleanup_failed", 500)
        return jsonify({"success": True, "message": "Mobile pairing cancelled"})

    sock = Sock(app)

    @sock.route("/ws/mobile-pairings/<pairing_id>")
    def mobile_pairing_socket(ws, pairing_id: str):
        if not _is_inspection_id(pairing_id) or not _pairing_origin_allowed(settings):
            ws.close(reason=1008, message="Pairing origin not allowed")
            return
        try:
            auth_message = ws.receive(timeout=5)
            auth = json.loads(auth_message) if isinstance(auth_message, str) else {}
        except json.JSONDecodeError:
            ws.close(reason=1008, message="Invalid authorization")
            return
        desktop_token = auth.get("desktop_token") if isinstance(auth, dict) else None
        if (
            not isinstance(auth, dict)
            or auth.get("type") != "authenticate"
            or not isinstance(desktop_token, str)
            or pairing_store.authenticate_desktop(pairing_id, desktop_token, include_images=False) is None
        ):
            ws.close(reason=1008, message="Pairing session is invalid or expired")
            return
        event_queue = pairing_events.subscribe(pairing_id)
        try:
            ws.send(json.dumps({"type": "connected"}))
            while ws.connected:
                try:
                    event = event_queue.get(timeout=15)
                except queue.Empty:
                    event = {"type": "heartbeat"}
                ws.send(json.dumps(event))
        finally:
            pairing_events.unsubscribe(pairing_id, event_queue)

    @app.post("/api/inspection/upload")
    def upload_images():
        files = (
            request.files.getlist("images")
            or request.files.getlist("images[]")
            or request.files.getlist("image")
        )
        inspection_id = str(uuid4())
        try:
            stored_images = save_uploaded_images(
                files=files,
                inspection_id=inspection_id,
                upload_root=settings.upload_folder,
                max_image_bytes=settings.max_image_bytes,
                max_image_pixels=settings.max_image_pixels,
                max_images=settings.max_images_per_inspection,
            )
        except UploadValidationError as error:
            return _error_response(str(error), "invalid_upload", 400)
        except OSError:
            app.logger.exception("Could not store uploaded inspection images")
            return _error_response(
                "Could not store uploaded images",
                "image_storage_failed",
                500,
            )

        form_data = request.form
        quantity = _parse_optional_quantity(form_data.get("quantity"))
        if form_data.get("quantity") and quantity is None:
            remove_inspection_uploads(settings.upload_folder, inspection_id)
            return _error_response("Quantity must be a positive number", "invalid_metadata", 400)

        document = {
            "inspection_id": inspection_id,
            "status": "uploaded",
            "created_at": datetime.now(timezone.utc),
            "vegetable_type": None,
            "metadata": {
                "batch_id": form_data.get("batchId") or form_data.get("batch_id"),
                "quantity": quantity,
                "location": form_data.get("location"),
                "inspector": form_data.get("inspector"),
                "inspector_role": form_data.get("inspectorRole")
                or form_data.get("inspector_role"),
                "inspection_mode": form_data.get("inspectionMode")
                or form_data.get("inspection_mode"),
            },
            "images": [image.to_document() for image in stored_images],
            "progress": {"total": len(stored_images), "processed": 0},
            "metrics": None,
            "quality_grade": None,
            "grading_status": "unavailable_thresholds_not_configured",
            "error": None,
        }
        try:
            repository.create_inspection(document)
        except DatabaseUnavailableError as error:
            remove_inspection_uploads(settings.upload_folder, inspection_id)
            return _error_response(str(error), "database_unavailable", 503)

        return (
            jsonify(
                {
                    "success": True,
                    "message": "Images uploaded and inspection record saved",
                    "data": {
                        "inspection_id": inspection_id,
                        "status": "uploaded",
                        "image_count": len(stored_images),
                        "images": [
                            {
                                "image_id": image.image_id,
                                "filename": image.filename,
                                "width": image.width,
                                "height": image.height,
                                "size_bytes": image.size_bytes,
                            }
                            for image in stored_images
                        ],
                    },
                }
            ),
            201,
        )

    @app.post("/api/inspection/<inspection_id>/start")
    @app.post("/api/inspection/analyze/<inspection_id>")
    def start_inspection(inspection_id: str):
        if not _is_inspection_id(inspection_id):
            return _error_response("Invalid inspection ID", "invalid_inspection_id", 400)
        try:
            record = repository.get_inspection(inspection_id)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if record is None:
            return _error_response("Inspection not found", "inspection_not_found", 404)
        if record.get("status") == "processing":
            return _error_response("Inspection is already processing", "already_processing", 409)
        if record.get("status") == "completed":
            return _error_response("Inspection is already complete", "already_completed", 409)

        model_state = vision_service.readiness()
        if not model_state["available"]:
            error = {
                "code": "vision_model_unavailable",
                "message": str(model_state["reason"]),
            }
            try:
                repository.update_inspection(
                    inspection_id,
                    {"status": "unavailable", "error": error, "completed_at": _utc_now()},
                )
            except DatabaseUnavailableError as database_error:
                return _error_response(str(database_error), "database_unavailable", 503)
            return jsonify({"success": False, "status": "unavailable", "error": error}), 503

        with jobs_lock:
            if inspection_id in active_jobs:
                return _error_response("Inspection is already processing", "already_processing", 409)
            active_jobs.add(inspection_id)

        worker = threading.Thread(
            target=_run_inspection_job,
            args=(app, inspection_service, repository, inspection_id, active_jobs, jobs_lock),
            name=f"inspection-{inspection_id}",
            daemon=True,
        )
        worker.start()
        return (
            jsonify(
                {
                    "success": True,
                    "inspection_id": inspection_id,
                    "status": "processing",
                    "status_url": f"/api/inspection/{inspection_id}/status",
                    "result_url": f"/api/inspection/{inspection_id}/result",
                }
            ),
            202,
        )

    @app.get("/api/inspection/<inspection_id>/status")
    def inspection_status(inspection_id: str):
        return _get_inspection(
            repository,
            inspection_id,
            "status",
            settings.grade_a_min_score,
            settings.grade_b_min_score,
        )

    @app.get("/api/inspection/<inspection_id>/result")
    def inspection_result(inspection_id: str):
        response = _get_inspection(
            repository,
            inspection_id,
            "result",
            settings.grade_a_min_score,
            settings.grade_b_min_score,
        )
        if isinstance(response, tuple):
            return response
        if response.json and response.json.get("data", {}).get("status") not in {
            "completed",
            "unavailable",
            "failed",
        }:
            return jsonify(response.json), 202
        return response

    @app.get("/api/inspection/history")
    def inspection_history():
        try:
            limit = int(request.args.get("limit", "100"))
        except ValueError:
            return _error_response("History limit must be an integer", "invalid_limit", 400)
        if not 1 <= limit <= 500:
            return _error_response("History limit must be between 1 and 500", "invalid_limit", 400)
        try:
            records = repository.list_inspections(limit=limit)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        records = [
            _with_observation_metrics(
                record,
                settings.grade_a_min_score,
                settings.grade_b_min_score,
            )
            for record in records
        ]
        return jsonify(
            {
                "success": True,
                "count": len(records),
                "data": to_json_compatible(records),
                "data_source": "sqlite_inspection_records",
            }
        )

    @app.get("/api/dashboard/metrics")
    def dashboard_metrics():
        try:
            metrics = repository.dashboard_metrics()
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        return jsonify({"success": True, "data": metrics})

    @app.get("/api/inspection/<inspection_id>")
    def inspection_details(inspection_id: str):
        response = _get_inspection(
            repository,
            inspection_id,
            "result",
            settings.grade_a_min_score,
            settings.grade_b_min_score,
        )
        return response

    @app.get("/api/inspection/<inspection_id>/qr.png")
    def inspection_qr(inspection_id: str):
        if not _is_inspection_id(inspection_id):
            return _error_response("Invalid inspection ID", "invalid_inspection_id", 400)
        try:
            record = repository.get_inspection(inspection_id)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if record is None:
            return _error_response("Inspection not found", "inspection_not_found", 404)
        if record.get("status") != "completed":
            return _error_response(
                "A QR code is available after the inspection is completed",
                "inspection_not_completed",
                409,
            )

        payload = url_for("home", _external=True, inspection_id=inspection_id)
        qr_image = qrcode.make(payload)
        image_buffer = BytesIO()
        qr_image.save(image_buffer, format="PNG")
        image_buffer.seek(0)
        response = send_file(
            image_buffer,
            mimetype="image/png",
            as_attachment=False,
            download_name=f"inspection-{inspection_id}-qr.png",
            max_age=0,
        )
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @app.get("/api/inspection/<inspection_id>/images/<image_id>")
    def inspection_image(inspection_id: str, image_id: str):
        if not _is_inspection_id(inspection_id) or not _is_inspection_id(image_id):
            return _error_response("Invalid inspection or image ID", "invalid_image_id", 400)
        try:
            record = repository.get_inspection(inspection_id, include_private_paths=True)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if record is None:
            return _error_response("Inspection not found", "inspection_not_found", 404)

        image = next(
            (item for item in record.get("images", []) if item.get("image_id") == image_id),
            None,
        )
        if image is None:
            return _error_response("Inspection image not found", "image_not_found", 404)

        inspection_folder = (settings.upload_folder / inspection_id).resolve()
        image_path = Path(str(image.get("path") or "")).resolve()
        if image_path.parent != inspection_folder or not image_path.is_file():
            image_path = (inspection_folder / str(image.get("filename") or "")).resolve()
        if image_path.parent != inspection_folder or not image_path.is_file():
            return _error_response("Inspection image not found", "image_not_found", 404)

        response = send_file(
            image_path,
            mimetype=mimetypes.guess_type(image_path.name)[0] or "application/octet-stream",
            conditional=True,
            max_age=0,
        )
        response.headers["Cache-Control"] = "private, no-store"
        return response

    @app.post("/api/inspection/<inspection_id>/review")
    def mark_inspection_reviewed(inspection_id: str):
        if not _is_inspection_id(inspection_id):
            return _error_response("Invalid inspection ID", "invalid_inspection_id", 400)
        try:
            record = repository.get_inspection(inspection_id)
            if record is None:
                return _error_response("Inspection not found", "inspection_not_found", 404)
            report = record.get("inspection_report")
            if (
                record.get("status") != "completed"
                or not isinstance(report, dict)
                or not report.get("human_review_required")
            ):
                return _error_response(
                    "This completed inspection does not require human review",
                    "review_not_required",
                    409,
                )
            if report.get("review_status") != "reviewed":
                repository.update_inspection(
                    inspection_id,
                    {
                        "inspection_report": {
                            **report,
                            "review_status": "reviewed",
                            "reviewed_at": _utc_now(),
                        }
                    },
                )
            updated_record = repository.get_inspection(inspection_id)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)

        return jsonify(
            {
                "success": True,
                "message": "Inspection marked as reviewed",
                "data": to_json_compatible(updated_record),
            }
        )

    @app.delete("/api/inspection/<inspection_id>")
    def delete_inspection(inspection_id: str):
        if not _is_inspection_id(inspection_id):
            return _error_response("Invalid inspection ID", "invalid_inspection_id", 400)
        try:
            record = repository.delete_inspection(inspection_id)
        except DatabaseUnavailableError as error:
            return _error_response(str(error), "database_unavailable", 503)
        if record is None:
            return _error_response("Inspection not found", "inspection_not_found", 404)
        try:
            remove_inspection_uploads(settings.upload_folder, inspection_id)
        except OSError:
            app.logger.exception("Inspection record deleted but image cleanup failed")
            return _error_response(
                "Inspection record was deleted but uploaded images could not be removed",
                "image_cleanup_failed",
                500,
            )
        return jsonify({"success": True, "message": "Inspection deleted successfully"})

    @app.errorhandler(413)
    def request_too_large(_):
        return _error_response(
            f"Request exceeds the {settings.max_request_bytes}-byte limit",
            "request_too_large",
            413,
        )

    return app


def _get_inspection(
    repository,
    inspection_id: str,
    purpose: str,
    grade_a_min_score: float,
    grade_b_min_score: float,
):
    if not _is_inspection_id(inspection_id):
        return _error_response("Invalid inspection ID", "invalid_inspection_id", 400)
    try:
        record = repository.get_inspection(inspection_id)
    except DatabaseUnavailableError as error:
        return _error_response(str(error), "database_unavailable", 503)
    if record is None:
        return _error_response("Inspection not found", "inspection_not_found", 404)
    if purpose == "status":
        data = {
            key: record.get(key)
            for key in ("inspection_id", "status", "progress", "error", "created_at", "started_at", "completed_at")
        }
        return jsonify({"success": True, "data": to_json_compatible(data)})
    record = _with_observation_metrics(record, grade_a_min_score, grade_b_min_score)
    return jsonify({"success": True, "data": to_json_compatible(record)})


def _with_observation_metrics(
    record: dict[str, Any],
    grade_a_min_score: float,
    grade_b_min_score: float,
) -> dict[str, Any]:
    if record.get("status") != "completed":
        return record
    report = record.get("inspection_report")
    image_reports = report.get("image_reports") if isinstance(report, dict) else None
    if not isinstance(image_reports, list):
        return record
    existing_metrics = record.get("metrics")
    metrics = dict(existing_metrics) if isinstance(existing_metrics, dict) else {}
    metrics.update(calculate_observation_metrics(image_reports))
    metrics["grade_thresholds"] = {
        "grade_a_min_score": grade_a_min_score,
        "grade_b_min_score": grade_b_min_score,
    }
    grade = assign_grade(
        metrics["quality_score"],
        grade_a_min_score,
        grade_b_min_score,
    )
    return {**record, "metrics": metrics, **grade}


def _run_inspection_job(app, service, repository, inspection_id, active_jobs, jobs_lock):
    try:
        service.process(inspection_id)
    except (
        ImageValidationError,
        ModelUnavailableError,
        VisionModelUnavailableError,
        VisionProviderError,
        OSError,
    ) as error:
        if isinstance(error, VisionProviderError):
            app.logger.exception("Gemini inspection failed for %s", inspection_id)
        else:
            app.logger.warning("Inspection %s could not be completed: %s", inspection_id, error)
    except Exception as error:
        app.logger.exception("Inspection processing failed for %s", inspection_id)
        try:
            repository.update_inspection(
                inspection_id,
                {
                    "status": "failed",
                    "error": {"code": "inspection_processing_failed", "message": str(error)},
                    "completed_at": _utc_now(),
                },
            )
        except DatabaseUnavailableError:
            app.logger.exception("Could not persist failed inspection state")
    finally:
        with jobs_lock:
            active_jobs.discard(inspection_id)


def _is_inspection_id(value: str) -> bool:
    try:
        UUID(value)
    except (ValueError, AttributeError):
        return False
    return True


def _parse_optional_quantity(value: str | None) -> float | None:
    if value is None or not value.strip():
        return None
    try:
        quantity = float(value)
    except ValueError:
        return None
    if not isfinite(quantity) or quantity <= 0:
        return None
    return quantity


def _bearer_token() -> str | None:
    authorization = request.headers.get("Authorization", "")
    scheme, separator, token = authorization.partition(" ")
    if not separator or scheme.lower() != "bearer" or not token.strip():
        return None
    return token.strip()


def _pairing_origin_allowed(settings: Settings) -> bool:
    origin = request.headers.get("Origin")
    if not origin:
        return True
    parsed_origin = urlsplit(origin)
    request_origin = urlsplit(request.host_url)
    allowed_origins = {
        (request_origin.scheme.lower(), request_origin.netloc.lower()),
    }
    if settings.mobile_camera_public_url:
        public_origin = urlsplit(settings.mobile_camera_public_url)
        allowed_origins.add((public_origin.scheme.lower(), public_origin.netloc.lower()))
    return (parsed_origin.scheme.lower(), parsed_origin.netloc.lower()) in allowed_origins


def _pairing_image_path(upload_root: Path, pairing_id: str, filename: str) -> Path | None:
    if not _is_inspection_id(pairing_id) or Path(filename).name != filename:
        return None
    pairing_root = (upload_root / ".mobile_pairings").resolve()
    pairing_folder = (pairing_root / pairing_id).resolve()
    image_path = (pairing_folder / filename).resolve()
    if pairing_folder.parent != pairing_root or image_path.parent != pairing_folder:
        return None
    return image_path


def _remove_pairing_files(upload_root: Path, pairing_id: str) -> None:
    if not _is_inspection_id(pairing_id):
        raise ValueError("Invalid pairing ID")
    pairing_root = (upload_root / ".mobile_pairings").resolve()
    pairing_folder = (pairing_root / pairing_id).resolve()
    if pairing_folder.parent != pairing_root or not pairing_folder.exists():
        return
    for path in pairing_folder.iterdir():
        if path.is_file():
            path.unlink()
    pairing_folder.rmdir()


def _remove_upload_folder(folder: Path) -> None:
    if not folder.exists():
        return
    for path in folder.iterdir():
        if path.is_file():
            path.unlink()
    folder.rmdir()


def _error_response(message: str, code: str, status_code: int):
    return jsonify({"success": False, "error": {"code": code, "message": message}}), status_code


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


app = create_app()


if __name__ == "__main__":
    app.run(
        host="127.0.0.1",
        port=int(os.getenv("PORT", "5000")),
        debug=os.getenv("FLASK_DEBUG", "false").strip().lower() == "true",
    )
