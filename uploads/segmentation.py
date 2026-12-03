from pathlib import Path
from threading import Lock
from typing import Any

import cv2
import numpy as np
from ultralytics import YOLO

from .detection import ModelUnavailableError


class SegmentationService:
    def __init__(
        self,
        model_path: Path | None,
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
        if self.model_path is None:
            return {"available": False, "reason": "Segmentation weights are not configured"}
        if not self.model_path.is_file():
            return {
                "available": False,
                "reason": f"Segmentation weights are missing: {self.model_path}",
            }
        try:
            model = self._get_model()
            self._validate_model(model)
        except ModelUnavailableError as error:
            return {"available": False, "reason": str(error)}
        return {
            "available": True,
            "task": model.task,
            "classes": sorted(
                {str(name) for name in (model.names.values() if isinstance(model.names, dict) else model.names)}
            ),
        }

    def segment(self, image: np.ndarray) -> dict[str, object]:
        if self.model_path is None:
            return self._unavailable("Segmentation weights are not configured")
        model = self._get_model()
        self._validate_model(model)
        with self._model_lock:
            results = model.predict(
                source=image,
                conf=self.confidence_threshold,
                imgsz=self.image_size,
                verbose=False,
            )

        height, width = image.shape[:2]
        vegetable_mask = np.zeros((height, width), dtype=bool)
        defect_mask = np.zeros((height, width), dtype=bool)
        masks_found = False

        for result in results:
            if result.masks is None or result.boxes is None:
                continue
            masks = result.masks.data.detach().cpu().numpy()
            for index, box in enumerate(result.boxes):
                if index >= len(masks):
                    continue
                class_id = int(box.cls[0].item())
                class_name = str(model.names[class_id])
                class_type = self.class_map.get(class_name)
                if class_type not in {"vegetable", "defect"}:
                    continue
                mask = cv2.resize(
                    masks[index].astype(np.float32),
                    (width, height),
                    interpolation=cv2.INTER_NEAREST,
                ) > 0.5
                masks_found = True
                if class_type == "vegetable":
                    vegetable_mask |= mask
                else:
                    defect_mask |= mask

        if not masks_found:
            return self._unavailable("The segmentation model returned no usable masks")

        vegetable_pixels = int(np.count_nonzero(vegetable_mask))
        defect_pixels = int(np.count_nonzero(defect_mask & vegetable_mask))
        if vegetable_pixels == 0:
            return self._unavailable("No vegetable segmentation mask was detected")

        return {
            "available": True,
            "vegetable_pixels": vegetable_pixels,
            "defect_pixels": defect_pixels,
            "defect_area_percentage": round(defect_pixels / vegetable_pixels * 100, 6),
        }

    def _get_model(self) -> Any:
        if self._model is not None:
            return self._model
        if self.model_path is None or not self.model_path.is_file():
            raise ModelUnavailableError("Segmentation weights are not available")
        try:
            model = YOLO(str(self.model_path))
        except Exception as error:
            raise ModelUnavailableError(
                f"Could not load segmentation weights at {self.model_path}"
            ) from error
        self._model = model
        return model

    def _validate_model(self, model: Any) -> None:
        if model.task != "segment":
            raise ModelUnavailableError(
                f"Segmentation checkpoint must have task 'segment'; found '{model.task}'"
            )
        names = model.names.values() if isinstance(model.names, dict) else model.names
        names = {str(name) for name in names}
        unknown_labels = set(self.class_map) - names
        if unknown_labels:
            raise ModelUnavailableError(
                f"Segmentation class map contains labels absent from the model: "
                f"{', '.join(sorted(unknown_labels))}"
            )
        mapped_types = set(self.class_map.values())
        if not {"vegetable", "defect"}.issubset(mapped_types):
            raise ModelUnavailableError(
                "Segmentation class map must identify vegetable and defect classes"
            )

    @staticmethod
    def _unavailable(reason: str) -> dict[str, object]:
        return {
            "available": False,
            "reason": reason,
            "vegetable_pixels": None,
            "defect_pixels": None,
            "defect_area_percentage": None,
        }
