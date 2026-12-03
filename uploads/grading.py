def assign_grade(
    quality_score: float | None,
    grade_a_min_score: float | None,
    grade_b_min_score: float | None,
) -> dict[str, str | None]:
    if quality_score is None:
        return {"quality_grade": None, "grading_status": "unavailable_score_not_calculated"}
    if grade_a_min_score is None or grade_b_min_score is None:
        return {"quality_grade": None, "grading_status": "unavailable_thresholds_not_configured"}
    if grade_a_min_score < grade_b_min_score:
        raise ValueError("Grade A threshold must be at least the Grade B threshold")

    if quality_score >= grade_a_min_score:
        grade = "Grade A"
    elif quality_score >= grade_b_min_score:
        grade = "Grade B"
    else:
        grade = "Grade C"
    return {"quality_grade": grade, "grading_status": "graded_with_configured_thresholds"}
