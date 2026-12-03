import json
import math
import os
from dataclasses import dataclass
from pathlib import Path


BASE_DIR = Path(__file__).resolve().parent.parent
DEFAULT_GRADE_A_MIN_SCORE = 90.0
DEFAULT_GRADE_B_MIN_SCORE = 70.0


def _positive_int(name: str, default: int) -> int:
    value = int(os.getenv(name, str(default)))
    if value <= 0:
        raise ValueError(f"{name} must be a positive integer")
    return value


def _optional_float(name: str, default: float | None = None) -> float | None:
    raw_value = os.getenv(name)
    if raw_value is None or not raw_value.strip():
        return default
    value = float(raw_value)
    if not 0 <= value <= 100:
        raise ValueError(f"{name} must be between 0 and 100")
    return value


@dataclass(frozen=True)
class Settings:
    sqlite_database_path: Path
    upload_folder: Path
    max_image_bytes: int
    max_request_bytes: int
    max_image_pixels: int
    max_images_per_inspection: int
    image_max_side: int

    gemini_api_key: str | None
    gemini_model: str
    detection_model_path: Path
    segmentation_model_path: Path | None
    detection_class_map: dict[str, str]
    segmentation_class_map: dict[str, str]
    confidence_threshold: float
    quality_score_area_weight: float | None
    grade_a_min_score: float
    grade_b_min_score: float
    mobile_camera_public_url: str | None = None

    @classmethod
    def from_env(cls) -> "Settings":
        detection_map = _class_map("DETECTION_CLASS_MAP_JSON")
        segmentation_map = _class_map("SEGMENTATION_CLASS_MAP_JSON")
        confidence = float(os.getenv("CONFIDENCE_THRESHOLD", "0.25"))
        if not 0 < confidence <= 1:
            raise ValueError("CONFIDENCE_THRESHOLD must be greater than 0 and at most 1")
        gemini_model = os.getenv("GEMINI_MODEL", "gemini-3.5-flash-lite").strip()
        if not gemini_model:
            raise ValueError("GEMINI_MODEL must not be empty")

        model_path = Path(os.getenv("DETECTION_MODEL_PATH", str(BASE_DIR / "trained_models" / "best.pt")))
        segmentation_path_value = os.getenv("SEGMENTATION_MODEL_PATH", "").strip()
        segmentation_path = Path(segmentation_path_value) if segmentation_path_value else None
        score_weight_value = os.getenv("QUALITY_SCORE_AREA_WEIGHT", "").strip()
        score_weight = float(score_weight_value) if score_weight_value else None
        if score_weight is not None and (not math.isfinite(score_weight) or score_weight < 0):
            raise ValueError("QUALITY_SCORE_AREA_WEIGHT must be a finite non-negative number")

        grade_a = _optional_float("GRADE_A_MIN_SCORE", DEFAULT_GRADE_A_MIN_SCORE)
        grade_b = _optional_float("GRADE_B_MIN_SCORE", DEFAULT_GRADE_B_MIN_SCORE)
        if grade_a is not None and grade_b is not None and grade_a < grade_b:
            raise ValueError("GRADE_A_MIN_SCORE must be at least GRADE_B_MIN_SCORE")

        mobile_camera_public_url = os.getenv("MOBILE_CAMERA_PUBLIC_URL", "").strip().rstrip("/")
        if mobile_camera_public_url:
            from urllib.parse import urlsplit

            parsed_mobile_url = urlsplit(mobile_camera_public_url)
            if (
                parsed_mobile_url.scheme != "https"
                or not parsed_mobile_url.netloc
                or parsed_mobile_url.path not in {"", "/"}
                or parsed_mobile_url.username
                or parsed_mobile_url.password
                or parsed_mobile_url.query
                or parsed_mobile_url.fragment
            ):
                raise ValueError("MOBILE_CAMERA_PUBLIC_URL must be an HTTPS origin without a path")

        max_image_bytes = _positive_int("MAX_IMAGE_BYTES", 10 * 1024 * 1024)
        max_request_bytes = _positive_int("MAX_REQUEST_BYTES", 52 * 1024 * 1024)
        if max_request_bytes < max_image_bytes:
            raise ValueError("MAX_REQUEST_BYTES must be at least MAX_IMAGE_BYTES")

        database_path = Path(
            os.getenv(
                "SQLITE_DATABASE_PATH",
                str(BASE_DIR / "uploads" / "inspection_history.sqlite3"),
            )
        )

        return cls(
            sqlite_database_path=(
                database_path if database_path.is_absolute() else BASE_DIR / database_path
            ),
            upload_folder=Path(os.getenv("UPLOAD_FOLDER", str(BASE_DIR / "uploads" / "inspection_images"))),
            max_image_bytes=max_image_bytes,
            max_request_bytes=max_request_bytes,
            max_image_pixels=_positive_int("MAX_IMAGE_PIXELS", 25_000_000),
            max_images_per_inspection=_positive_int("MAX_IMAGES_PER_INSPECTION", 5),
            image_max_side=_positive_int("IMAGE_MAX_SIDE", 1280),
            gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip() or None,
            gemini_model=gemini_model,
            detection_model_path=model_path if model_path.is_absolute() else BASE_DIR / model_path,
            segmentation_model_path=(
                segmentation_path
                if segmentation_path is None or segmentation_path.is_absolute()
                else BASE_DIR / segmentation_path
            ),
            detection_class_map=detection_map,
            segmentation_class_map=segmentation_map,
            confidence_threshold=confidence,
            quality_score_area_weight=score_weight,
            grade_a_min_score=grade_a,
            grade_b_min_score=grade_b,
            mobile_camera_public_url=mobile_camera_public_url or None,
        )


def _class_map(environment_name: str) -> dict[str, str]:
    raw_value = os.getenv(environment_name, "").strip()
    if not raw_value:
        return {}
    try:
        parsed = json.loads(raw_value)
    except json.JSONDecodeError as error:
        raise ValueError(f"{environment_name} must contain a JSON object") from error
    if not isinstance(parsed, dict) or not all(
        isinstance(name, str)
        and name.strip()
        and isinstance(category, str)
        and category in {"vegetable", "defect", "healthy", "defective"}
        for name, category in parsed.items()
    ):
        raise ValueError(
            f"{environment_name} values must be vegetable, defect, healthy, or defective"
        )
    return parsed
