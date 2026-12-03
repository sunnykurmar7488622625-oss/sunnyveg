from dataclasses import dataclass
from io import BytesIO

import cv2
import numpy as np
from PIL import Image, UnidentifiedImageError


class ImageValidationError(ValueError):
    pass


@dataclass(frozen=True)
class PreprocessedImage:
    image: np.ndarray
    original_width: int
    original_height: int
    processed_width: int
    processed_height: int


def validate_image_bytes(
    image_bytes: bytes,
    max_image_bytes: int,
    max_image_pixels: int,
) -> tuple[int, int]:
    if not image_bytes:
        raise ImageValidationError("Image file is empty")
    if len(image_bytes) > max_image_bytes:
        raise ImageValidationError(f"Image exceeds the {max_image_bytes}-byte limit")

    try:
        with Image.open(BytesIO(image_bytes)) as image:
            image.verify()
        with Image.open(BytesIO(image_bytes)) as image:
            width, height = image.size
    except (UnidentifiedImageError, OSError, SyntaxError) as error:
        raise ImageValidationError("Uploaded file is not a valid image") from error

    if width < 64 or height < 64:
        raise ImageValidationError("Image dimensions must be at least 64 by 64 pixels")
    if width * height > max_image_pixels:
        raise ImageValidationError("Image resolution exceeds the configured pixel limit")
    return width, height


def preprocess_image(
    image_bytes: bytes,
    max_image_bytes: int,
    max_image_pixels: int,
    max_side: int,
) -> PreprocessedImage:
    width, height = validate_image_bytes(image_bytes, max_image_bytes, max_image_pixels)
    encoded = np.frombuffer(image_bytes, dtype=np.uint8)
    image = cv2.imdecode(encoded, cv2.IMREAD_COLOR)
    if image is None:
        raise ImageValidationError("OpenCV could not decode the uploaded image")

    scale = min(1.0, max_side / max(width, height))
    if scale < 1:
        processed_width = max(1, round(width * scale))
        processed_height = max(1, round(height * scale))
        image = cv2.resize(
            image,
            (processed_width, processed_height),
            interpolation=cv2.INTER_AREA,
        )
    else:
        processed_height, processed_width = image.shape[:2]

    return PreprocessedImage(
        image=image,
        original_width=width,
        original_height=height,
        processed_width=processed_width,
        processed_height=processed_height,
    )
