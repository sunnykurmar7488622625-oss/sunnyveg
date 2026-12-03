from pathlib import Path
from typing import Any

import cv2

from .calculation import calculate_observation_metrics
from .grading import assign_grade
from .preprocessing import ImageValidationError, preprocess_image
from .sqlite import InspectionNotFoundError, InspectionRepository
from .vlm import VisionModelUnavailableError, VisionProviderError, VisionService


class InspectionService:
    def __init__(
        self,
        repository: InspectionRepository,
        vision_service: VisionService,
        max_image_bytes: int,
        max_image_pixels: int,
        image_max_side: int,
        grade_a_min_score: float,
        grade_b_min_score: float,
    ) -> None:
        self.repository = repository
        self.vision_service = vision_service
        self.max_image_bytes = max_image_bytes
        self.max_image_pixels = max_image_pixels
        self.image_max_side = image_max_side
        self.grade_a_min_score = grade_a_min_score
        self.grade_b_min_score = grade_b_min_score

    def process(self, inspection_id: str) -> None:
        inspection = self.repository.get_inspection(inspection_id, include_private_paths=True)
        if inspection is None:
            raise InspectionNotFoundError(f"Inspection '{inspection_id}' was not found")

        images = inspection.get("images", [])
        self.repository.update_inspection(
            inspection_id,
            {
                "status": "processing",
                "started_at": _utc_now(),
                "progress": {"total": len(images), "processed": 0},
                "error": None,
            },
        )
        image_results: list[dict[str, Any]] = []
        try:
            for index, image_record in enumerate(images):
                image_result = self._process_image(image_record)
                image_results.append(image_result)
                self.repository.update_inspection(
                    inspection_id,
                    {
                        "images": image_results + images[index + 1 :],
                        "progress": {"total": len(images), "processed": index + 1},
                    },
                )
        except (
            ImageValidationError,
            VisionModelUnavailableError,
            VisionProviderError,
            OSError,
        ) as error:
            self.repository.update_inspection(
                inspection_id,
                {
                    "status": (
                        "unavailable"
                        if isinstance(error, VisionModelUnavailableError)
                        else "failed"
                    ),
                    "error": {"code": _error_code(error), "message": str(error)},
                    "completed_at": _utc_now(),
                },
            )
            raise

        vegetable_types = sorted(
            {
                str(image["vision_report"]["vegetable_type"])
                for image in image_results
                if image["vision_report"]["vegetable_type"] != "Unknown"
            }
        )
        report_images = [
            {
                "image_id": image["image_id"],
                "filename": image.get("original_filename") or image.get("filename"),
                **image["vision_report"],
            }
            for image in image_results
        ]
        observation_metrics = calculate_observation_metrics(report_images)
        grade = assign_grade(
            observation_metrics["quality_score"],
            self.grade_a_min_score,
            self.grade_b_min_score,
        )
        self.repository.update_inspection(
            inspection_id,
            {
                "status": "completed",
                "images": image_results,
                "vegetable_type": ", ".join(vegetable_types) or None,
                "metrics": {
                    "total_images": len(image_results),
                    "total_images_processed": len(image_results),
                    **observation_metrics,
                    "grade_thresholds": {
                        "grade_a_min_score": self.grade_a_min_score,
                        "grade_b_min_score": self.grade_b_min_score,
                    },
                },
                **grade,
                "inspection_report": {
                    "provider": self.vision_service.provider,
                    "model": self.vision_service.model,
                    "image_reports": report_images,
                    "human_review_required": True,
                    "review_status": "pending",
                    "limitations": (
                        "The quality score is calculated from the percentage of "
                        "assessed images with at least one observed note marked as a "
                        "concern. Uncertain notes and positive or neutral traits are "
                        "excluded from the score. Healthy and concern percentages are "
                        "image coverage, not pixel area or produce quantity. Freshness, "
                        "size, and uniformity metrics use only explicit visual "
                        "assessments. Grade thresholds are A >= "
                        f"{self.grade_a_min_score}% and B >= {self.grade_b_min_score}%. "
                        "This is not a food-safety assessment or certified agricultural "
                        "grade."
                    ),
                },
                "completed_at": _utc_now(),
                "error": None,
            },
        )

    def _process_image(self, image_record: dict[str, Any]) -> dict[str, Any]:
        image_path = Path(str(image_record["path"]))
        preprocessed = preprocess_image(
            image_path.read_bytes(),
            max_image_bytes=self.max_image_bytes,
            max_image_pixels=self.max_image_pixels,
            max_side=self.image_max_side,
        )
        encoded, jpeg_buffer = cv2.imencode(".jpg", preprocessed.image)
        if not encoded:
            raise OSError("Could not encode the preprocessed image for Gemini")
        report = self.vision_service.analyze_image(jpeg_buffer.tobytes(), "image/jpeg")

        result = dict(image_record)
        result.update(
            {
                "status": "completed",
                "original_width": preprocessed.original_width,
                "original_height": preprocessed.original_height,
                "processed_width": preprocessed.processed_width,
                "processed_height": preprocessed.processed_height,
                "detections": [],
                "vegetable_type": (
                    None if report["vegetable_type"] == "Unknown" else report["vegetable_type"]
                ),
                "vision_report": {
                    "provider": self.vision_service.provider,
                    "model": self.vision_service.model,
                    **report,
                    "human_review_required": True,
                },
                "segmentation": {
                    "available": False,
                    "reason": "Gemini visual reports do not provide segmentation masks",
                    "vegetable_pixels": None,
                    "defect_pixels": None,
                    "defect_area_percentage": None,
                },
                "error": None,
            }
        )
        return result


def _utc_now():
    from datetime import datetime, timezone

    return datetime.now(timezone.utc)


def _error_code(error: Exception) -> str:
    if isinstance(error, VisionModelUnavailableError):
        return "vision_model_unavailable"
    if isinstance(error, VisionProviderError):
        return "vision_provider_error"
    if isinstance(error, ImageValidationError):
        return "invalid_image"
    return "image_processing_failed"
