import hashlib
import hmac
import json
import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path
from threading import Lock
from typing import Any, Generator
from uuid import uuid4

from .sqlite import DatabaseUnavailableError


PAIRING_CODE_TTL = timedelta(minutes=5)
PAIRING_SESSION_TTL = timedelta(minutes=20)


class CameraPairingStore:
    def __init__(self, database_path: Path) -> None:
        self.database_path = Path(database_path)
        self._initialize_lock = Lock()
        self._initialized = False

    def create(self) -> tuple[dict[str, Any], str, str]:
        now = _utc_now()
        pairing_id = str(uuid4())
        pairing_token = secrets.token_urlsafe(32)
        desktop_token = secrets.token_urlsafe(32)
        session = {
            "pairing_id": pairing_id,
            "status": "waiting",
            "created_at": now.isoformat(),
            "pairing_expires_at": (now + PAIRING_CODE_TTL).isoformat(),
            "expires_at": (now + PAIRING_SESSION_TTL).isoformat(),
            "images": [],
        }
        with self._connection() as connection:
            connection.execute(
                """
                INSERT INTO mobile_camera_pairings (
                    pairing_id, status, pairing_token_hash, desktop_token_hash,
                    mobile_token_hash, created_at, pairing_expires_at, expires_at,
                    images_json
                ) VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)
                """,
                (
                    pairing_id,
                    "waiting",
                    _token_hash(pairing_token),
                    _token_hash(desktop_token),
                    session["created_at"],
                    session["pairing_expires_at"],
                    session["expires_at"],
                    "[]",
                ),
            )
        return session, pairing_token, desktop_token

    def consume_pairing_token(self, pairing_token: str) -> tuple[dict[str, Any], str] | None:
        mobile_token = secrets.token_urlsafe(32)
        with self._connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT * FROM mobile_camera_pairings WHERE pairing_token_hash = ?",
                (_token_hash(pairing_token),),
            ).fetchone()
            if row is None or row["status"] != "waiting":
                return None
            now = _utc_now()
            if _is_expired(row["pairing_expires_at"], now) or _is_expired(row["expires_at"], now):
                connection.execute(
                    """
                    UPDATE mobile_camera_pairings
                    SET status = 'expired', pairing_token_hash = NULL
                    WHERE pairing_id = ?
                    """,
                    (row["pairing_id"],),
                )
                return None
            connection.execute(
                """
                UPDATE mobile_camera_pairings
                SET status = 'paired', pairing_token_hash = NULL, mobile_token_hash = ?
                WHERE pairing_id = ? AND status = 'waiting'
                """,
                (_token_hash(mobile_token), row["pairing_id"]),
            )
            updated = connection.execute(
                "SELECT * FROM mobile_camera_pairings WHERE pairing_id = ?",
                (row["pairing_id"],),
            ).fetchone()
        return _session_document(updated), mobile_token

    def authenticate_desktop(
        self,
        pairing_id: str,
        desktop_token: str,
        include_images: bool = True,
    ) -> dict[str, Any] | None:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT * FROM mobile_camera_pairings WHERE pairing_id = ?",
                (pairing_id,),
            ).fetchone()
        if row is None or not _token_matches(desktop_token, row["desktop_token_hash"]):
            return None
        now = _utc_now()
        if (
            row["status"] == "waiting"
            and _is_expired(row["pairing_expires_at"], now)
        ) or (
            _is_expired(row["expires_at"], now)
            and row["status"] not in {
                "promoted",
                "cancelled",
                "expired",
            }
        ):
            self.expire(pairing_id)
            return None
        session = _session_document(row)
        if not include_images:
            session.pop("images", None)
        return session

    def verify_pairing_code(
        self,
        pairing_id: str,
        desktop_token: str,
        pairing_token: str,
    ) -> bool:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT * FROM mobile_camera_pairings WHERE pairing_id = ?",
                (pairing_id,),
            ).fetchone()
        return bool(
            row is not None
            and row["status"] == "waiting"
            and _token_matches(desktop_token, row["desktop_token_hash"])
            and _token_matches(pairing_token, row["pairing_token_hash"])
            and not _is_expired(row["pairing_expires_at"], _utc_now())
            and not _is_expired(row["expires_at"], _utc_now())
        )

    def authenticate_mobile(self, pairing_id: str, mobile_token: str) -> dict[str, Any] | None:
        with self._connection() as connection:
            row = connection.execute(
                "SELECT * FROM mobile_camera_pairings WHERE pairing_id = ?",
                (pairing_id,),
            ).fetchone()
        if (
            row is None
            or row["status"] != "paired"
            or not _token_matches(mobile_token, row["mobile_token_hash"])
        ):
            return None
        if _is_expired(row["expires_at"], _utc_now()):
            self.expire(pairing_id)
            return None
        return _session_document(row)

    def add_image(
        self,
        pairing_id: str,
        mobile_token: str,
        image: dict[str, Any],
        max_images: int,
    ) -> dict[str, Any] | None:
        with self._connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT * FROM mobile_camera_pairings WHERE pairing_id = ?",
                (pairing_id,),
            ).fetchone()
            if (
                row is None
                or row["status"] != "paired"
                or not _token_matches(mobile_token, row["mobile_token_hash"])
                or _is_expired(row["expires_at"], _utc_now())
            ):
                return None
            images = json.loads(row["images_json"])
            if len(images) >= max_images:
                raise ValueError(f"No more than {max_images} images may be paired")
            images.append(image)
            connection.execute(
                "UPDATE mobile_camera_pairings SET images_json = ? WHERE pairing_id = ?",
                (json.dumps(images), pairing_id),
            )
            return _session_document(
                {
                    **dict(row),
                    "images_json": json.dumps(images),
                }
            )

    def get_desktop_image(
        self,
        pairing_id: str,
        desktop_token: str,
        image_id: str,
    ) -> tuple[dict[str, Any], dict[str, Any]] | None:
        session = self.authenticate_desktop(pairing_id, desktop_token)
        if session is None:
            return None
        image = next(
            (item for item in session["images"] if item.get("image_id") == image_id),
            None,
        )
        return (session, image) if image is not None else None

    def begin_promotion(
        self,
        pairing_id: str,
        desktop_token: str,
        selected_image_ids: list[str],
        max_images: int,
    ) -> tuple[dict[str, Any], list[dict[str, Any]]] | None:
        with self._connection() as connection:
            connection.execute("BEGIN IMMEDIATE")
            row = connection.execute(
                "SELECT * FROM mobile_camera_pairings WHERE pairing_id = ?",
                (pairing_id,),
            ).fetchone()
            if (
                row is None
                or row["status"] != "paired"
                or not _token_matches(desktop_token, row["desktop_token_hash"])
                or _is_expired(row["expires_at"], _utc_now())
            ):
                return None
            images = json.loads(row["images_json"])
            selected = [
                image for image in images if image.get("image_id") in selected_image_ids
            ]
            if (
                not selected
                or len(selected) != len(selected_image_ids)
                or len(selected) > max_images
                or len(set(selected_image_ids)) != len(selected_image_ids)
            ):
                raise ValueError("Select one or more valid paired images")
            connection.execute(
                """
                UPDATE mobile_camera_pairings
                SET status = 'promoting'
                WHERE pairing_id = ? AND status = 'paired'
                """,
                (pairing_id,),
            )
        return _session_document(row), selected

    def finish_promotion(self, pairing_id: str) -> None:
        with self._connection() as connection:
            connection.execute(
                """
                UPDATE mobile_camera_pairings
                SET status = 'promoted', pairing_token_hash = NULL,
                    desktop_token_hash = NULL, mobile_token_hash = NULL
                WHERE pairing_id = ? AND status = 'promoting'
                """,
                (pairing_id,),
            )

    def reset_promotion(self, pairing_id: str) -> None:
        with self._connection() as connection:
            connection.execute(
                """
                UPDATE mobile_camera_pairings SET status = 'paired'
                WHERE pairing_id = ? AND status = 'promoting'
                """,
                (pairing_id,),
            )

    def cancel(self, pairing_id: str, desktop_token: str) -> bool:
        session = self.authenticate_desktop(pairing_id, desktop_token)
        if session is None:
            return False
        with self._connection() as connection:
            connection.execute(
                """
                UPDATE mobile_camera_pairings
                SET status = 'cancelled', pairing_token_hash = NULL,
                    desktop_token_hash = NULL, mobile_token_hash = NULL
                WHERE pairing_id = ?
                """,
                (pairing_id,),
            )
        return True

    def expire(self, pairing_id: str) -> None:
        with self._connection() as connection:
            connection.execute(
                """
                UPDATE mobile_camera_pairings
                SET status = 'expired', pairing_token_hash = NULL,
                    desktop_token_hash = NULL, mobile_token_hash = NULL
                WHERE pairing_id = ? AND status IN ('waiting', 'paired', 'promoting')
                """,
                (pairing_id,),
            )

    def expire_old_sessions(self) -> list[str]:
        now = _utc_now().isoformat()
        retention_cutoff = (_utc_now() - timedelta(days=1)).isoformat()
        with self._connection() as connection:
            rows = connection.execute(
                """
                SELECT pairing_id FROM mobile_camera_pairings
                WHERE (status = 'waiting' AND pairing_expires_at <= ?)
                    OR (status IN ('paired', 'promoting') AND expires_at <= ?)
                """,
                (now, now),
            ).fetchall()
            expired_ids = [row["pairing_id"] for row in rows]
            connection.execute(
                """
                UPDATE mobile_camera_pairings
                SET status = 'expired', pairing_token_hash = NULL,
                    desktop_token_hash = NULL, mobile_token_hash = NULL
                WHERE (status = 'waiting' AND pairing_expires_at <= ?)
                    OR (status IN ('paired', 'promoting') AND expires_at <= ?)
                """,
                (now, now),
            )
            terminal_rows = connection.execute(
                """
                SELECT pairing_id FROM mobile_camera_pairings
                WHERE status IN ('expired', 'cancelled', 'promoted') AND expires_at <= ?
                """,
                (retention_cutoff,),
            ).fetchall()
            expired_ids.extend(row["pairing_id"] for row in terminal_rows)
            connection.execute(
                """
                DELETE FROM mobile_camera_pairings
                WHERE status IN ('expired', 'cancelled', 'promoted') AND expires_at <= ?
                """,
                (retention_cutoff,),
            )
        return expired_ids

    @contextmanager
    def _connection(self) -> Generator[sqlite3.Connection, None, None]:
        self.database_path.parent.mkdir(parents=True, exist_ok=True)
        connection = sqlite3.connect(str(self.database_path), timeout=5)
        try:
            connection.row_factory = sqlite3.Row
            connection.execute("PRAGMA foreign_keys = ON")
            self._initialize(connection)
            yield connection
            connection.commit()
        except sqlite3.Error as error:
            connection.rollback()
            raise DatabaseUnavailableError(str(error)) from error
        except BaseException:
            connection.rollback()
            raise
        finally:
            connection.close()

    def _initialize(self, connection: sqlite3.Connection) -> None:
        if self._initialized:
            return
        with self._initialize_lock:
            if self._initialized:
                return
            connection.execute(
                """
                CREATE TABLE IF NOT EXISTS mobile_camera_pairings (
                    pairing_id TEXT PRIMARY KEY,
                    status TEXT NOT NULL,
                    pairing_token_hash TEXT,
                    desktop_token_hash TEXT,
                    mobile_token_hash TEXT,
                    created_at TEXT NOT NULL,
                    pairing_expires_at TEXT NOT NULL,
                    expires_at TEXT NOT NULL,
                    images_json TEXT NOT NULL DEFAULT '[]'
                )
                """
            )
            connection.commit()
            self._initialized = True

def _session_document(row: sqlite3.Row | dict[str, Any]) -> dict[str, Any]:
    return {
        "pairing_id": row["pairing_id"],
        "status": row["status"],
        "created_at": row["created_at"],
        "pairing_expires_at": row["pairing_expires_at"],
        "expires_at": row["expires_at"],
        "images": json.loads(row["images_json"]),
    }


def _token_hash(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _token_matches(token: str, stored_hash: str | None) -> bool:
    return bool(stored_hash) and hmac.compare_digest(_token_hash(token), stored_hash)


def _utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _is_expired(timestamp: str, now: datetime) -> bool:
    return datetime.fromisoformat(timestamp) <= now
