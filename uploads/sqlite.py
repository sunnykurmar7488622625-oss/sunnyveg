import json
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock
from typing import Any, Generator, Protocol

from .calculation import calculate_characteristic_metrics


class DatabaseUnavailableError(ConnectionError):
    pass


class InspectionNotFoundError(LookupError):
    pass


class InspectionRepository(Protocol):
    def ping(self) -> None: ...

    def create_inspection(self, document: dict[str, Any]) -> None: ...

    def get_inspection(
        self,
        inspection_id: str,
        include_private_paths: bool = False,
    ) -> dict[str, Any] | None: ...

    def update_inspection(self, inspection_id: str, updates: dict[str, Any]) -> None: ...

    def delete_inspection(self, inspection_id: str) -> dict[str, Any] | None: ...

    def list_inspections(self, limit: int = 100) -> list[dict[str, Any]]: ...

    def dashboard_metrics(self) -> dict[str, Any]: ...


class SQLiteInspectionRepository:
    def __init__(self, database_path: Path) -> None:
        self.database_path = Path(database_path)
        self._initialization_lock = Lock()
        self._initialized = False

    def ping(self) -> None:
        with self._connection() as connection:
            connection.execute("SELECT 1").fetchone()

    def create_inspection(self, document: dict[str, Any]) -> None:
        record = to_json_compatible(document)
        with self._connection() as connection:
            connection.execute(
                """
                INSERT INTO inspections (
                    inspection_id, created_at, updated_at, status, vegetable_type, record_json
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    record["inspection_id"],
                    _timestamp(record.get("created_at")),
                    _timestamp(record.get("updated_at") or record.get("created_at")),
                    record.get("status", "uploaded"),
                    record.get("vegetable_type"),
                    _encode(record),
                ),
            )
            self._replace_images(connection, record)

    def get_inspection(
        self,
        inspection_id: str,
        include_private_paths: bool = False,
    ) -> dict[str, Any] | None:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT record_json FROM inspections WHERE inspection_id = ?",
                (inspection_id,),
            ).fetchone()
        if row is None:
            return None
        record = json.loads(row["record_json"])
        if not include_private_paths:
            _remove_private_paths(record)
        return record

    def update_inspection(self, inspection_id: str, updates: dict[str, Any]) -> None:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT record_json FROM inspections WHERE inspection_id = ?",
                (inspection_id,),
            ).fetchone()
            if row is None:
                raise InspectionNotFoundError(f"Inspection '{inspection_id}' was not found")

            record = json.loads(row["record_json"])
            record.update(to_json_compatible(updates))
            record["updated_at"] = datetime.now(timezone.utc).isoformat()
            connection.execute(
                """
                UPDATE inspections
                SET created_at = ?, updated_at = ?, status = ?, vegetable_type = ?, record_json = ?
                WHERE inspection_id = ?
                """,
                (
                    _timestamp(record.get("created_at")),
                    record["updated_at"],
                    record.get("status", "uploaded"),
                    record.get("vegetable_type"),
                    _encode(record),
                    inspection_id,
                ),
            )
            self._replace_images(connection, record)

    def delete_inspection(self, inspection_id: str) -> dict[str, Any] | None:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT record_json FROM inspections WHERE inspection_id = ?",
                (inspection_id,),
            ).fetchone()
            if row is None:
                return None
            connection.execute(
                "DELETE FROM inspections WHERE inspection_id = ?",
                (inspection_id,),
            )
        record = json.loads(row["record_json"])
        _remove_private_paths(record)
        return record

    def list_inspections(self, limit: int = 100) -> list[dict[str, Any]]:
        with self._connection() as connection:
            rows = connection.execute(
                """
                SELECT record_json
                FROM inspections
                ORDER BY created_at DESC, inspection_id DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
        records = [json.loads(row["record_json"]) for row in rows]
        for record in records:
            _remove_private_paths(record)
        return records

    def dashboard_metrics(self) -> dict[str, Any]:
        with self._connection() as connection:
            rows = connection.execute(
                "SELECT record_json FROM inspections"
            ).fetchall()
        records = [json.loads(row["record_json"]) for row in rows]
        completed = [record for record in records if record.get("status") == "completed"]
        metrics = [
            record["metrics"]
            for record in completed
            if isinstance(record.get("metrics"), dict)
        ]
        scores: list[int | float] = []
        for record in completed:
            report = record.get("inspection_report")
            image_reports = report.get("image_reports") if isinstance(report, dict) else None
            if isinstance(image_reports, list):
                score = calculate_characteristic_metrics(image_reports)["quality_score"]
            else:
                record_metrics = record.get("metrics")
                score = (
                    record_metrics.get("quality_score")
                    if isinstance(record_metrics, dict)
                    else None
                )
            if isinstance(score, (int, float)) and not isinstance(score, bool):
                scores.append(score)
        visual_records = [
            record
            for record in completed
            if isinstance(record.get("inspection_report"), dict)
        ]
        visual_observations = [
            observation
            for record in visual_records
            for image_report in record["inspection_report"].get("image_reports", [])
            if isinstance(image_report, dict)
            for observation in image_report.get("observations", [])
            if isinstance(observation, dict)
        ]
        grade_counts: dict[str, int] = {}
        for record in completed:
            grade = record.get("quality_grade")
            if isinstance(grade, str):
                grade_counts[grade] = grade_counts.get(grade, 0) + 1

        vegetable_totals: dict[str, dict[str, Any]] = {}
        for record in completed:
            report = record.get("inspection_report")
            image_reports = report.get("image_reports") if isinstance(report, dict) else None
            if isinstance(image_reports, list):
                for image_report in image_reports:
                    if not isinstance(image_report, dict):
                        continue
                    vegetable = image_report.get("vegetable_type")
                    if not isinstance(vegetable, str) or not vegetable.strip() or vegetable == "Unknown":
                        continue
                    total = vegetable_totals.setdefault(
                        vegetable,
                        {
                            "inspection_ids": set(),
                            "images_analyzed": 0,
                            "visual_observations": 0,
                        },
                    )
                    total["inspection_ids"].add(record["inspection_id"])
                    total["images_analyzed"] += 1
                    total["visual_observations"] += sum(
                        isinstance(observation, dict)
                        for observation in image_report.get("observations", [])
                    )
                continue

            vegetable = record.get("vegetable_type")
            if not isinstance(vegetable, str):
                continue
            analyzed_images = _analyzed_image_count(record)
            for name in (item.strip() for item in vegetable.split(",")):
                if not name or name == "Unknown":
                    continue
                total = vegetable_totals.setdefault(
                    name,
                    {
                        "inspection_ids": set(),
                        "images_analyzed": 0,
                        "visual_observations": 0,
                    },
                )
                total["inspection_ids"].add(record["inspection_id"])
                total["images_analyzed"] += analyzed_images

        pending_human_reviews = sum(
            _review_status(record) == "pending" for record in visual_records
        )
        reviewed_human_reviews = sum(
            _review_status(record) == "reviewed" for record in visual_records
        )
        batch_ids = {
            batch_id.strip()
            for record in records
            if isinstance((batch_id := (record.get("metadata") or {}).get("batch_id")), str)
            and batch_id.strip()
        }
        return {
            "total_inspections": len(records),
            "completed_inspections": len(completed),
            "total_batches": len(batch_ids),
            "total_images": sum(len(record.get("images", [])) for record in records),
            "total_images_analyzed": sum(_analyzed_image_count(record) for record in completed),
            "total_detected_defects": (
                sum(int(item.get("total_detected_defects", 0)) for item in metrics)
                if metrics
                else None
            ),
            "visual_inspections": len(visual_records),
            "total_visual_observations": (
                len(visual_observations) if visual_records else None
            ),
            "uncertain_visual_observations": (
                sum(
                    observation.get("status") == "uncertain"
                    for observation in visual_observations
                )
                if visual_records
                else None
            ),
            "pending_human_reviews": pending_human_reviews,
            "reviewed_human_reviews": reviewed_human_reviews,
            "vegetable_summary": [
                {
                    "vegetable_type": vegetable,
                    "inspection_count": len(total["inspection_ids"]),
                    "images_analyzed": total["images_analyzed"],
                    "visual_observations": total["visual_observations"],
                }
                for vegetable, total in sorted(vegetable_totals.items())
            ],
            "average_quality_score": round(sum(scores) / len(scores), 2) if scores else None,
            "grade_counts": grade_counts,
            "data_source": "sqlite_inspection_records",
        }

    def _replace_images(
        self,
        connection: sqlite3.Connection,
        record: dict[str, Any],
    ) -> None:
        inspection_id = record["inspection_id"]
        connection.execute(
            "DELETE FROM inspection_images WHERE inspection_id = ?",
            (inspection_id,),
        )
        for position, image in enumerate(record.get("images", [])):
            image_record = to_json_compatible(image)
            image_id = image_record["image_id"]
            connection.execute(
                """
                INSERT INTO inspection_images (
                    image_id, inspection_id, position, image_path, vegetable_type, record_json
                ) VALUES (?, ?, ?, ?, ?, ?)
                """,
                (
                    image_id,
                    inspection_id,
                    position,
                    image_record.get("path") or image_record.get("image_path") or "",
                    image_record.get("vegetable_type"),
                    _encode(image_record),
                ),
            )
            for detection_position, detection in enumerate(image_record.get("detections", [])):
                connection.execute(
                    """
                    INSERT INTO detections (
                        image_id, position, class_id, class_name, class_type, confidence, record_json
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        image_id,
                        detection_position,
                        detection.get("class_id"),
                        detection.get("class_name", ""),
                        detection.get("class_type"),
                        detection.get("confidence"),
                        _encode(detection),
                    ),
                )

    @contextmanager
    def _connection(self) -> Generator[sqlite3.Connection, None, None]:
        self._initialize()
        connection: sqlite3.Connection | None = None
        try:
            connection = sqlite3.connect(str(self.database_path), timeout=5)
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            yield connection
            connection.commit()
        except (OSError, sqlite3.Error) as error:
            if connection is not None:
                connection.rollback()
            raise DatabaseUnavailableError("Could not read or write SQLite inspection storage") from error
        finally:
            if connection is not None:
                connection.close()

    def _initialize(self) -> None:
        if self._initialized:
            return
        with self._initialization_lock:
            if self._initialized:
                return
            connection: sqlite3.Connection | None = None
            try:
                self.database_path.parent.mkdir(parents=True, exist_ok=True)
                connection = sqlite3.connect(str(self.database_path), timeout=5)
                connection.executescript(
                    """
                    PRAGMA foreign_keys = ON;
                    CREATE TABLE IF NOT EXISTS inspections (
                        inspection_id TEXT PRIMARY KEY,
                        created_at TEXT NOT NULL,
                        updated_at TEXT NOT NULL,
                        status TEXT NOT NULL,
                        vegetable_type TEXT,
                        record_json TEXT NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS inspections_created_at_idx
                        ON inspections(created_at DESC);
                    CREATE INDEX IF NOT EXISTS inspections_status_idx
                        ON inspections(status);
                    CREATE TABLE IF NOT EXISTS inspection_images (
                        image_id TEXT PRIMARY KEY,
                        inspection_id TEXT NOT NULL REFERENCES inspections(inspection_id)
                            ON DELETE CASCADE,
                        position INTEGER NOT NULL,
                        image_path TEXT NOT NULL,
                        vegetable_type TEXT,
                        record_json TEXT NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS inspection_images_inspection_idx
                        ON inspection_images(inspection_id, position);
                    CREATE TABLE IF NOT EXISTS detections (
                        detection_id INTEGER PRIMARY KEY,
                        image_id TEXT NOT NULL REFERENCES inspection_images(image_id)
                            ON DELETE CASCADE,
                        position INTEGER NOT NULL,
                        class_id INTEGER,
                        class_name TEXT NOT NULL,
                        class_type TEXT,
                        confidence REAL,
                        record_json TEXT NOT NULL
                    );
                    CREATE INDEX IF NOT EXISTS detections_image_idx
                        ON detections(image_id, position);
                    """
                )
                connection.commit()
                self._initialized = True
            except (OSError, sqlite3.Error) as error:
                raise DatabaseUnavailableError("Could not initialize SQLite inspection storage") from error
            finally:
                if connection is not None:
                    connection.close()


def _encode(value: Any) -> str:
    return json.dumps(to_json_compatible(value), ensure_ascii=False, allow_nan=False)


def _timestamp(value: Any) -> str:
    if isinstance(value, str):
        return value
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).isoformat()
    return datetime.now(timezone.utc).isoformat()


def _analyzed_image_count(record: dict[str, Any]) -> int:
    images = record.get("images", [])
    if any(isinstance(image, dict) and "status" in image for image in images):
        return sum(
            isinstance(image, dict) and image.get("status") == "completed"
            for image in images
        )
    metrics = record.get("metrics")
    if isinstance(metrics, dict):
        count = metrics.get("total_images_processed")
        if isinstance(count, int) and not isinstance(count, bool) and count >= 0:
            return count
    return len(images)


def _review_status(record: dict[str, Any]) -> str:
    report = record.get("inspection_report")
    if not isinstance(report, dict) or not report.get("human_review_required"):
        return "not_required"
    status = report.get("review_status")
    return status if status in {"pending", "reviewed"} else "pending"


def _remove_private_paths(value: Any) -> None:
    if isinstance(value, dict):
        value.pop("path", None)
        value.pop("image_path", None)
        for nested_value in value.values():
            _remove_private_paths(nested_value)
    elif isinstance(value, list):
        for nested_value in value:
            _remove_private_paths(nested_value)


def to_json_compatible(value: Any) -> Any:
    if isinstance(value, datetime):
        return value.isoformat()
    if isinstance(value, dict):
        return {key: to_json_compatible(item) for key, item in value.items()}
    if isinstance(value, list):
        return [to_json_compatible(item) for item in value]
    return value
