from pathlib import Path
from threading import Lock
from typing import Any

from ultralytics import YOLO


class ModelUnavailableError(RuntimeError):
    pass


class DetectionService:
    def __init__(
        self,
        model_path: Path,
        class_map: dict[str, str],
        confidence_threshold: float,
        image_size: int,
    ) -> None:
        self.model_path = model_path
        self.class_map = class_map
        self.confidence_threshold = confidence_threshold
        self.image_size = image_size
        self._model: Any | None = None
        self._model_lock = Lock()

    def readiness(self) -> dict[str, object]:
        if not self.model_path.is_file():
            return {
                "available": False,
                "reason": f"Detection weights are missing: {self.model_path}",
            }
        try:
            model = self._get_model()
            self._validate_model(model)
        except ModelUnavailableError as error:
            return {"available": False, "reason": str(error)}
        return {
            "available": True,
            "task": model.task,
            "classes": sorted(_model_names(model)),
        }

    def detect(self, image: Any) -> list[dict[str, object]]:
        model = self._get_model()
        self._validate_model(model)
        with self._model_lock:
            results = model.predict(
                source=image,
                conf=self.confidence_threshold,
                imgsz=self.image_size,
                verbose=False,
            )

        detections: list[dict[str, object]] = []
        for result in results:
            if result.boxes is None:
                continue
            for box in result.boxes:
                class_id = int(box.cls[0].item())
                class_name = str(model.names[class_id])
                coordinates = [float(value) for value in box.xyxy[0].tolist()]
                detections.append(
                    {
                        "class_id": class_id,
                        "class_name": class_name,
                        "class_type": self.class_map.get(class_name, "unmapped"),
                        "confidence": round(float(box.conf[0].item()), 6),
                        "bounding_box_xyxy": coordinates,
                    }
                )
        return detections

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model
        if not self.model_path.is_file():
            raise ModelUnavailableError(f"Detection weights are missing: {self.model_path}")
        try:
            model = YOLO(str(self.model_path))
        except Exception as error:
            raise ModelUnavailableError(
                f"Could not load detection weights at {self.model_path}"
            ) from error
        self._model = model
        return model

    def _validate_model(self, model: Any) -> None:
        if model.task != "detect":
            raise ModelUnavailableError(
                f"Detection checkpoint must have task 'detect'; found '{model.task}'"
            )
        names = _model_names(model)
        unknown_labels = set(self.class_map) - names
        if unknown_labels:
            raise ModelUnavailableError(
                f"Detection class map contains labels absent from the model: "
                f"{', '.join(sorted(unknown_labels))}"
            )
        mapped_types = set(self.class_map.values())
        if not {"vegetable", "defect"}.issubset(mapped_types):
            raise ModelUnavailableError(
                "Detection class map must identify at least one vegetable class and one defect class"
            )


def _model_names(model: Any) -> set[str]:
    names = model.names.values() if isinstance(model.names, dict) else model.names
    return {str(name) for name in names}
