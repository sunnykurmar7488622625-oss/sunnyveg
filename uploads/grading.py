def assign_grade(quality_score: float | None) -> dict[str, str | None]:
    if quality_score is None:
        return {"quality_grade": None, "grading_status": "unavailable_score_not_calculated"}
    if quality_score > 90:
        grade = "Grade A"
    elif quality_score >= 80:
        grade = "Grade B"
    elif quality_score >= 70:
        grade = "Grade C"
    else:
        grade = "Grade D"
    return {"quality_grade": grade, "grading_status": "graded_characteristic_weighted_score"}
