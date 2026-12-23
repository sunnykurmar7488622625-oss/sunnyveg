from collections.abc import Iterable
from typing import Any


VEGETABLE_PROFILES: dict[str, dict[str, object]] = {
    "Onion": {
        "characteristics": ("healthy", "sprouted", "damaged", "rotten"),
        "count_fields": {
            "healthy": "healthy_count",
            "sprouted": "sprouted_count",
            "damaged": "damaged_count",
            "rotten": "rotten_count",
        },
        "penalties": {"healthy": 0, "sprouted": 20, "damaged": 50, "rotten": 100},
    },
    "Green Chilli": {
        "characteristics": ("healthy", "spotted", "wrinkled", "rotten"),
        "count_fields": {
            "healthy": "healthy_count",
            "spotted": "spotted_count",
            "wrinkled": "wrinkled_count",
            "rotten": "rotten_count",
        },
        "penalties": {"healthy": 0, "spotted": 30, "wrinkled": 50, "rotten": 100},
    },
}


def calculate_characteristic_metrics(
    image_reports: Iterable[dict[str, Any]],
) -> dict[str, Any]:
    reports = [report for report in image_reports if isinstance(report, dict)]
    vegetables = sorted({
        report.get("vegetable_type")
        for report in reports
        if report.get("vegetable_type") in VEGETABLE_PROFILES
    })

    if len(vegetables) != 1:
        return {
            "profile": "unavailable",
            "characteristic_counts": {},
            "characteristic_percentages": {},
            "total_classified_items": 0,
            "count_basis": "unavailable",
            "weighted_defect_score": None,
            "quality_score": None,
            "quality_score_status": (
                "unavailable_mixed_or_unknown_vegetables"
                if vegetables
                else "unavailable_profile_not_configured"
            ),
        }

    vegetable = vegetables[0]
    profile = VEGETABLE_PROFILES[vegetable]
    characteristics = tuple(profile["characteristics"])
    count_fields = dict(profile["count_fields"])
    counts = {characteristic: 0 for characteristic in characteristics}
    count_bases: set[str] = set()
    classified_any = False

    for report in reports:
        if report.get("vegetable_type") != vegetable:
            continue
        total = report.get("total_classified_items")
        basis = report.get("count_basis", "unavailable")
        if basis not in {"verified_detection", "observation_estimate"}:
            continue
        if not isinstance(total, int) or isinstance(total, bool) or total < 0:
            continue

        image_counts: dict[str, int] = {}
        valid = True
        for characteristic in characteristics:
            value = report.get(count_fields[characteristic])
            if not isinstance(value, int) or isinstance(value, bool) or value < 0:
                valid = False
                break
            image_counts[characteristic] = value
        if not valid or sum(image_counts.values()) != total:
            continue

        count_bases.add(basis)
        classified_any = True
        for characteristic, value in image_counts.items():
            counts[characteristic] += value

    total = sum(counts.values())
    if not classified_any or total == 0:
        return {
            "profile": vegetable,
            "characteristic_counts": counts,
            "characteristic_percentages": {},
            "total_classified_items": 0,
            "count_basis": "unavailable",
            "weighted_defect_score": None,
            "quality_score": None,
            "quality_score_status": "unavailable_no_classified_items",
        }

    percentages = {
        characteristic: round(count / total * 100, 1)
        for characteristic, count in counts.items()
    }
    penalties = dict(profile["penalties"])
    weighted_defect_score = round(
        sum(counts[name] * penalties[name] for name in characteristics) / total,
        2,
    )
    quality_score = round(max(0.0, min(100.0, 100.0 - weighted_defect_score)), 2)
    basis = (
        "verified_detection"
        if count_bases == {"verified_detection"}
        else "observation_estimate"
    )

    return {
        "profile": vegetable,
        "characteristic_counts": counts,
        "characteristic_percentages": percentages,
        "total_classified_items": total,
        "count_basis": basis,
        "weighted_defect_score": weighted_defect_score,
        "quality_score": quality_score,
        "quality_score_status": "calculated_characteristic_weighted_score",
        "penalty_weights": penalties,
    }


def calculate_inspection_metrics(
    image_results: Iterable[dict[str, Any]],
    detection_class_map: dict[str, str] | None = None,
    quality_score_area_weight: float | None = None,
) -> dict[str, Any]:
    results = list(image_results)
    report_images = [
        {
            "image_id": image.get("image_id"),
            **(image.get("vision_report") or {}),
        }
        for image in results
        if isinstance(image, dict)
    ]
    characteristic_metrics = calculate_characteristic_metrics(report_images)
    return {
        "total_images": len(results),
        "total_images_processed": sum(image.get("status") == "completed" for image in results),
        "total_detected_defects": None,
        "defect_area_percentage": None,
        **characteristic_metrics,
    }
