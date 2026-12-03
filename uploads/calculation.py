from collections.abc import Iterable
from typing import Any


SIZE_CATEGORIES = ("small", "medium", "large")


def calculate_observation_metrics(
    image_reports: Iterable[dict[str, Any]],
) -> dict[str, Any]:
    assessed_images: dict[str, dict[str, Any]] = {}
    for index, report in enumerate(image_reports):
        vegetable_type = report.get("vegetable_type")
        if not isinstance(vegetable_type, str) or not vegetable_type.strip() or vegetable_type == "Unknown":
            continue
        image_id = str(report.get("image_id") or f"report-{index}")
        assessed_images.setdefault(image_id, report)

    label_names: dict[str, str] = {}
    label_image_ids: dict[str, set[str]] = {}
    observed_concern_image_ids: set[str] = set()
    freshness_by_image: dict[str, str] = {}
    size_by_image: dict[str, str] = {}
    uniformity_by_image: dict[str, str] = {}
    scoring_complete = True
    for image_id, report in assessed_images.items():
        observations = report.get("observations")
        if not isinstance(observations, list):
            scoring_complete = False
            observations = []

        freshness = _report_signal(report, "freshness_status", {"fresh", "concerning"})
        size = _report_signal(report, "size_category", set(SIZE_CATEGORIES))
        uniformity = _report_signal(
            report,
            "uniformity_status",
            {"uniform", "non_uniform"},
        )
        freshness = freshness or _observation_freshness(observations)
        size = size or _observation_size(observations)
        uniformity = uniformity or _observation_uniformity(observations)
        if freshness is not None:
            freshness_by_image[image_id] = freshness
        if size is not None:
            size_by_image[image_id] = size
        if uniformity is not None:
            uniformity_by_image[image_id] = uniformity

        for observation in observations:
            if not isinstance(observation, dict):
                scoring_complete = False
                continue
            label = observation.get("label")
            status = observation.get("status")
            is_concern = observation.get("is_concern")
            if (
                not isinstance(label, str)
                or not label.strip()
                or status not in {"observed", "uncertain"}
                or not isinstance(is_concern, bool)
            ):
                scoring_complete = False
                continue
            normalized_label = label.strip()
            label_key = normalized_label.casefold()
            label_names.setdefault(label_key, normalized_label)
            label_image_ids.setdefault(label_key, set()).add(image_id)
            if is_concern and status == "observed":
                observed_concern_image_ids.add(image_id)

    assessed_image_count = len(assessed_images)
    label_percentages = [
        {
            "label": label_names[label_key],
            "image_count": len(image_ids),
            "percentage": round(len(image_ids) / assessed_image_count * 100, 1),
        }
        for label_key, image_ids in sorted(
            label_image_ids.items(),
            key=lambda item: label_names[item[0]].casefold(),
        )
    ] if assessed_image_count else []
    quality_score = (
        round(
            100
            - len(observed_concern_image_ids) / assessed_image_count * 100,
            1,
        )
        if assessed_image_count and scoring_complete
        else None
    )

    return {
        "assessed_image_count": assessed_image_count,
        "observed_concern_image_count": (
            len(observed_concern_image_ids) if scoring_complete else None
        ),
        "observation_label_percentages": label_percentages,
        "quality_score": quality_score,
        "quality_score_status": (
            "observation_coverage_score"
            if quality_score is not None
            else (
                "unavailable_no_assessed_images"
                if not assessed_image_count
                else "unavailable_concern_classification_missing"
            )
        ),
        "healthy_image_coverage_percentage": quality_score,
        "observed_concern_image_percentage": (
            round(100 - quality_score, 1) if quality_score is not None else None
        ),
        "freshness_percentage": _percentage(
            sum(value == "fresh" for value in freshness_by_image.values()),
            len(freshness_by_image),
        ),
        "freshness_assessed_image_count": len(freshness_by_image),
        "size_category_distribution": [
            {
                "category": category.title(),
                "image_count": sum(value == category for value in size_by_image.values()),
                "percentage": _percentage(
                    sum(value == category for value in size_by_image.values()),
                    len(size_by_image),
                ),
            }
            for category in SIZE_CATEGORIES
        ] if size_by_image else [],
        "size_assessed_image_count": len(size_by_image),
        "uniformity_rating_score": _percentage(
            sum(value == "uniform" for value in uniformity_by_image.values()),
            len(uniformity_by_image),
        ),
        "uniformity_assessed_image_count": len(uniformity_by_image),
        "marketability_index_percentage": quality_score,
    }


def _percentage(numerator: int, denominator: int) -> float | None:
    return round(numerator / denominator * 100, 1) if denominator else None


def _report_signal(
    report: dict[str, Any],
    key: str,
    allowed_values: set[str],
) -> str | None:
    value = report.get(key)
    if isinstance(value, str) and value in allowed_values:
        return value
    return None


def _observed_notes(observations: list[Any]) -> list[dict[str, Any]]:
    return [
        observation
        for observation in observations
        if isinstance(observation, dict) and observation.get("status") == "observed"
    ]


def _observation_freshness(observations: list[Any]) -> str | None:
    signals = {
        observation.get("is_concern")
        for observation in _observed_notes(observations)
        if str(observation.get("label", "")).strip().casefold()
        in {"fresh", "freshness", "fresh condition"}
        and isinstance(observation.get("is_concern"), bool)
    }
    if len(signals) != 1:
        return None
    return "concerning" if True in signals else "fresh"


def _observation_size(observations: list[Any]) -> str | None:
    categories: set[str] = set()
    for observation in _observed_notes(observations):
        label = observation.get("label")
        if not isinstance(label, str):
            continue
        words = label.strip().casefold().replace(":", " ").replace("-", " ").split()
        category = None
        if len(words) == 1 and words[0] in SIZE_CATEGORIES:
            category = words[0]
        elif "size" in words:
            size_index = words.index("size")
            if size_index + 1 < len(words) and words[size_index + 1] in SIZE_CATEGORIES:
                category = words[size_index + 1]
        if category is not None:
            categories.add(category)
    return next(iter(categories)) if len(categories) == 1 else None


def _observation_uniformity(observations: list[Any]) -> str | None:
    signals = set()
    for observation in _observed_notes(observations):
        label = observation.get("label")
        concern = observation.get("is_concern")
        if (
            not isinstance(label, str)
            or not isinstance(concern, bool)
            or "uniform" not in label.casefold()
        ):
            continue
        normalized_label = label.casefold().replace("-", " ")
        signals.add(
            "non_uniform"
            if concern or "non uniform" in normalized_label
            else "uniform"
        )
    return next(iter(signals)) if len(signals) == 1 else None


def calculate_inspection_metrics(
    image_results: Iterable[dict[str, Any]],
    detection_class_map: dict[str, str],
    quality_score_area_weight: float | None,
) -> dict[str, Any]:
    results = list(image_results)
    detections = [
        detection
        for image_result in results
        for detection in image_result.get("detections", [])
    ]
    segmentation_results = [result.get("segmentation") for result in results]
    all_masks_available = bool(segmentation_results) and all(
        segmentation is not None and segmentation.get("available") is True
        for segmentation in segmentation_results
    )

    vegetable_pixels: int | None = None
    defect_pixels: int | None = None
    defect_area_percentage: float | None = None
    if all_masks_available:
        vegetable_pixels = sum(int(item["vegetable_pixels"]) for item in segmentation_results)
        defect_pixels = sum(int(item["defect_pixels"]) for item in segmentation_results)
        if vegetable_pixels > 0:
            defect_area_percentage = round(defect_pixels / vegetable_pixels * 100, 6)

    healthy_count: int | None = None
    if "healthy" in detection_class_map.values():
        healthy_count = sum(item.get("class_type") == "healthy" for item in detections)

    defective_count: int | None = None
    if "defective" in detection_class_map.values():
        defective_count = sum(item.get("class_type") == "defective" for item in detections)

    quality_score: float | None = None
    score_status = "unavailable"
    if defect_area_percentage is not None and quality_score_area_weight is not None:
        quality_score = round(
            max(0.0, min(100.0, 100.0 - defect_area_percentage * quality_score_area_weight)),
            2,
        )
        score_status = "calculated_from_configured_area_formula"

    return {
        "total_images": len(results),
        "total_images_processed": sum(result.get("status") == "completed" for result in results),
        "total_vegetable_detections": sum(item.get("class_type") == "vegetable" for item in detections),
        "total_detected_defects": sum(item.get("class_type") == "defect" for item in detections),
        "healthy_count": healthy_count,
        "defective_count": defective_count,
        "vegetable_mask_pixels": vegetable_pixels,
        "defect_mask_pixels": defect_pixels,
        "defect_area_percentage": defect_area_percentage,
        "quality_score": quality_score,
        "quality_score_status": score_status,
    }
