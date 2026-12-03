from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from werkzeug.datastructures import FileStorage
from werkzeug.utils import secure_filename

from .preprocessing import ImageValidationError, validate_image_bytes


ALLOWED_EXTENSIONS = {".jpg", ".jpeg", ".png", ".webp"}


class UploadValidationError(ValueError):
    pass


@dataclass(frozen=True)
class StoredImage:
    image_id: str
    filename: str
    original_filename: str
    path: str
    width: int
    height: int
    size_bytes: int

    def to_document(self) -> dict[str, object]:
        return {
            "image_id": self.image_id,
            "filename": self.filename,
            "original_filename": self.original_filename,
            "path": self.path,
            "width": self.width,
            "height": self.height,
            "size_bytes": self.size_bytes,
            "status": "uploaded",
            "detections": [],
            "segmentation": None,
            "error": None,
        }


def save_uploaded_images(
    files: list[FileStorage],
    inspection_id: str,
    upload_root: Path,
    max_image_bytes: int,
    max_image_pixels: int,
    max_images: int,
) -> list[StoredImage]:
    if not files:
        raise UploadValidationError("At least one image is required")
    if len(files) > max_images:
        raise UploadValidationError(f"No more than {max_images} images may be uploaded")

    validated: list[tuple[str, bytes, int, int]] = []
    for uploaded_file in files:
        if not uploaded_file.filename:
            raise UploadValidationError("Every uploaded image must have a filename")
        extension = Path(uploaded_file.filename).suffix.lower()
        if extension not in ALLOWED_EXTENSIONS:
            raise UploadValidationError("Supported image formats are JPG, PNG, and WebP")

        image_bytes = uploaded_file.read()
        try:
            width, height = validate_image_bytes(
                image_bytes,
                max_image_bytes=max_image_bytes,
                max_image_pixels=max_image_pixels,
            )
        except ImageValidationError as error:
            raise UploadValidationError(f"{uploaded_file.filename}: {error}") from error
        validated.append((uploaded_file.filename, image_bytes, width, height))

    inspection_folder = upload_root / inspection_id
    inspection_folder.mkdir(parents=True, exist_ok=False)
    stored_images: list[StoredImage] = []
    try:
        for original_filename, image_bytes, width, height in validated:
            image_id = str(uuid4())
            filename = f"{image_id}{Path(original_filename).suffix.lower()}"
            image_path = inspection_folder / filename
            image_path.write_bytes(image_bytes)
            safe_original_name = secure_filename(original_filename) or "uploaded-image"
            stored_images.append(
                StoredImage(
                    image_id=image_id,
                    filename=filename,
                    original_filename=safe_original_name,
                    path=str(image_path.resolve()),
                    width=width,
                    height=height,
                    size_bytes=len(image_bytes),
                )
            )
    except OSError:
        for image_path in inspection_folder.iterdir():
            if image_path.is_file():
                image_path.unlink()
        inspection_folder.rmdir()
        raise

    return stored_images


def remove_inspection_uploads(upload_root: Path, inspection_id: str) -> None:
    inspection_folder = upload_root / inspection_id
    if not inspection_folder.exists():
        return
    for image_path in inspection_folder.iterdir():
        if image_path.is_file():
            image_path.unlink()
    inspection_folder.rmdir()
