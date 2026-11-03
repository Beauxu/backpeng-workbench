from __future__ import annotations

import re
import secrets
import sqlite3
import urllib.parse
from datetime import datetime, timedelta, timezone


_DEVICE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{20,80}$")
_ITEM_ID_RE = re.compile(r"^[a-f0-9]{32}$")


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _stamp(value: datetime | None = None) -> str:
    return (value or _now()).isoformat().replace("+00:00", "Z")


class ToolboxRoutesMixin:
    """Authenticated, same-workbench device inbox routes.

    The host handler supplies JSON response helpers and class attributes for its
    SQLite connector, private file directory, and the product limits.
    """

    def toolbox_cleanup_expired(self) -> None:
        expired_files = []
        with self.toolbox_db_connect() as conn:
            expired_files = [row[0] for row in conn.execute(
                "SELECT item_id FROM toolbox_items WHERE expires_at<=? AND kind='file'", (_stamp(),)
            )]
            conn.execute("DELETE FROM toolbox_items WHERE expires_at<=?", (_stamp(),))
        for item_id in expired_files:
            try:
                (self.toolbox_files_dir / f"{item_id}.bin").unlink(missing_ok=True)
            except OSError:
                pass

    def toolbox_device_id(self) -> str:
        return str(self.headers.get("X-Workbench-Device", "")).strip()

    def require_toolbox_device(self, device_id: str | None = None) -> str | None:
        device_id = device_id or self.toolbox_device_id()
        if not _DEVICE_ID_RE.fullmatch(device_id):
            self.send_error_json(403, "Register this signed-in device before using Device collaboration.")
            return None
        with self.toolbox_db_connect() as conn:
            exists = conn.execute("SELECT 1 FROM toolbox_devices WHERE device_id=?", (device_id,)).fetchone()
        if not exists:
            self.send_error_json(403, "This device is not registered. Refresh the workbench and try again.")
            return None
        return device_id

    def toolbox_targets(self) -> list[str] | None:
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query, keep_blank_values=True)
        raw_targets = query.get("to", [""])[0]
        targets = list(dict.fromkeys(part for part in raw_targets.split(",") if part))
        if not targets or len(targets) > self.toolbox_device_limit or any(not _DEVICE_ID_RE.fullmatch(item) for item in targets):
            self.send_error_json(400, "Choose one or more registered recipient devices.")
            return None
        with self.toolbox_db_connect() as conn:
            known = {row[0] for row in conn.execute(
                f"SELECT device_id FROM toolbox_devices WHERE device_id IN ({','.join('?' for _ in targets)})", targets
            )}
        if known != set(targets):
            self.send_error_json(400, "One or more recipient devices are no longer registered.")
            return None
        return targets

    def register_toolbox_device(self, data: dict):
        device_id = str(data.get("device_id", "")).strip()
        name = str(data.get("name", "")).strip()
        if not _DEVICE_ID_RE.fullmatch(device_id):
            self.send_error_json(400, "Invalid device identifier.")
            return
        if not name or len(name) > 64 or any(ord(char) < 32 for char in name):
            self.send_error_json(400, "Device name must be 1–64 printable characters.")
            return
        now = _stamp()
        with self.toolbox_db_connect() as conn:
            known = conn.execute("SELECT 1 FROM toolbox_devices WHERE device_id=?", (device_id,)).fetchone()
            if not known and conn.execute("SELECT COUNT(*) FROM toolbox_devices").fetchone()[0] >= self.toolbox_device_limit:
                self.send_error_json(400, "The workbench has reached the device limit.")
                return
            conn.execute(
                "INSERT INTO toolbox_devices(device_id,name,created_at,last_seen) VALUES(?,?,?,?) "
                "ON CONFLICT(device_id) DO UPDATE SET last_seen=excluded.last_seen",
                (device_id, name, now, now),
            )
        self.send_json(201, {"ok": True, "device_id": device_id, "name": name})

    def rename_toolbox_device(self, data: dict):
        device_id = self.require_toolbox_device()
        if not device_id:
            return
        name = str(data.get("name", "")).strip()
        if not name or len(name) > 64 or any(ord(char) < 32 for char in name):
            self.send_error_json(400, "Device name must be 1–64 printable characters.")
            return
        with self.toolbox_db_connect() as conn:
            cursor = conn.execute(
                "UPDATE toolbox_devices SET name=?,last_seen=? WHERE device_id=?",
                (name, _stamp(), device_id),
            )
        self.send_json(200 if cursor.rowcount else 404, {"ok": bool(cursor.rowcount), "name": name})

    def get_toolbox_devices(self):
        device_id = self.require_toolbox_device()
        if not device_id:
            return
        self.toolbox_cleanup_expired()
        now = _stamp()
        cutoff = _stamp(_now() - timedelta(seconds=120))
        with self.toolbox_db_connect() as conn:
            conn.execute("UPDATE toolbox_devices SET last_seen=? WHERE device_id=?", (now, device_id))
            rows = [dict(row) for row in conn.execute(
                "SELECT device_id,name,created_at,last_seen FROM toolbox_devices ORDER BY created_at,device_id"
            )]
        self.send_json(200, {"devices": [
            {**row, "online": row["last_seen"] >= cutoff, "current": row["device_id"] == device_id}
            for row in rows
        ]})

    def list_toolbox_inbox(self):
        device_id = self.require_toolbox_device()
        if not device_id:
            return
        self.toolbox_cleanup_expired()
        with self.toolbox_db_connect() as conn:
            conn.execute("UPDATE toolbox_devices SET last_seen=? WHERE device_id=?", (_stamp(), device_id))
            rows = [dict(row) for row in conn.execute(
                "SELECT i.item_id,i.kind,i.file_name,i.file_size,i.text_content,i.created_at,i.expires_at, "
                "r.seen_at,d.device_id AS sender_device_id,d.name AS sender_device_name "
                "FROM toolbox_recipients r JOIN toolbox_items i ON i.item_id=r.item_id "
                "JOIN toolbox_devices d ON d.device_id=i.sender_device_id "
                "WHERE r.device_id=? ORDER BY i.created_at DESC,i.item_id DESC LIMIT 200", (device_id,)
            )]
        items = [{key: value for key, value in row.items() if key != "text_content"} | {
            "text_preview": (row.get("text_content") or "")[:180] if row["kind"] == "text" else ""
        } for row in rows]
        self.send_json(200, {"items": items})

    def list_toolbox_sent(self):
        device_id = self.require_toolbox_device()
        if not device_id:
            return
        self.toolbox_cleanup_expired()
        cutoff = _stamp(_now() - timedelta(seconds=120))
        with self.toolbox_db_connect() as conn:
            rows = [dict(row) for row in conn.execute(
                "SELECT i.item_id,i.kind,i.file_name,i.file_size,i.created_at,i.expires_at, "
                "r.seen_at,d.device_id AS recipient_device_id,d.name AS recipient_device_name,d.last_seen "
                "FROM toolbox_items i JOIN toolbox_recipients r ON r.item_id=i.item_id "
                "JOIN toolbox_devices d ON d.device_id=r.device_id "
                "WHERE i.sender_device_id=? ORDER BY i.created_at DESC,i.item_id DESC LIMIT 400", (device_id,)
            )]
        grouped = {}
        for row in rows:
            item = grouped.setdefault(row["item_id"], {key: row[key] for key in (
                "item_id", "kind", "file_name", "file_size", "created_at", "expires_at"
            )} | {"recipients": []})
            item["recipients"].append({
                "device_id": row["recipient_device_id"], "device_name": row["recipient_device_name"],
                "online": row["last_seen"] >= cutoff, "seen_at": row["seen_at"],
            })
        self.send_json(200, {"items": list(grouped.values())})

    def create_toolbox_text(self):
        sender_id = self.require_toolbox_device()
        if not sender_id:
            return
        targets = self.toolbox_targets()
        if targets is None:
            return
        try:
            length = int(self.headers.get("Content-Length", "-1"))
        except ValueError:
            length = -1
        if length <= 0:
            self.send_error_json(400, "Enter text before sending it.")
            return
        if length > self.toolbox_text_limit:
            self.send_error_json(413, "Text is limited to 1 MB.")
            return
        raw = self.rfile.read(length)
        if len(raw) != length:
            self.send_error_json(400, "The text upload was incomplete.")
            return
        try:
            text = raw.decode("utf-8")
        except UnicodeDecodeError:
            self.send_error_json(400, "Text must use UTF-8 encoding.")
            return
        if not text.strip():
            self.send_error_json(400, "Enter text before sending it.")
            return
        self.create_toolbox_item(sender_id, targets, "text", text_content=text)

    def create_toolbox_item(self, sender_id: str, targets: list[str], kind: str, *, text_content: str | None = None,
                            file_name: str | None = None, file_size: int = 0, item_id: str | None = None):
        item_id = item_id or secrets.token_hex(16)
        created = _now()
        created_at = _stamp(created)
        expires_at = _stamp(created + timedelta(seconds=self.toolbox_ttl_seconds))
        try:
            with self.toolbox_db_connect() as conn:
                if not conn.execute("SELECT 1 FROM toolbox_devices WHERE device_id=?", (sender_id,)).fetchone():
                    self.send_error_json(403, "Register this device before sending items.")
                    return False
                conn.execute(
                    "INSERT INTO toolbox_items(item_id,kind,sender_device_id,text_content,file_name,file_size,created_at,expires_at) "
                    "VALUES(?,?,?,?,?,?,?,?)",
                    (item_id, kind, sender_id, text_content, file_name, file_size, created_at, expires_at),
                )
                conn.executemany(
                    "INSERT INTO toolbox_recipients(item_id,device_id) VALUES(?,?)",
                    [(item_id, target) for target in targets],
                )
        except sqlite3.Error:
            if kind == "file":
                (self.toolbox_files_dir / f"{item_id}.bin").unlink(missing_ok=True)
            self.send_error_json(500, "The item could not be saved. Please try again.")
            return False
        self.send_json(201, {"ok": True, "item_id": item_id, "expires_at": expires_at, "recipients": len(targets)})
        return True

    def upload_toolbox_file(self):
        sender_id = self.require_toolbox_device()
        if not sender_id:
            return
        targets = self.toolbox_targets()
        if targets is None:
            return
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query, keep_blank_values=True)
        supplied_name = query.get("name", [""])[0]
        if not supplied_name:
            self.send_error_json(400, "Choose a file before sending it.")
            return
        raw_name = supplied_name.replace("\\", "/").rsplit("/", 1)[-1]
        file_name = "".join(char for char in raw_name if ord(char) >= 32 and ord(char) != 127).strip()[:240] or "attachment"
        try:
            length = int(self.headers.get("Content-Length", "-1"))
        except ValueError:
            length = -1
        if length < 0:
            self.send_error_json(400, "Choose a file before sending it.")
            return
        if length > self.toolbox_file_limit:
            self.send_error_json(413, "Files are limited to 100 MB.")
            return
        item_id = secrets.token_hex(16)
        target_path = self.toolbox_files_dir / f"{item_id}.bin"
        remaining = length
        try:
            with target_path.open("xb") as output:
                while remaining:
                    chunk = self.rfile.read(min(64 * 1024, remaining))
                    if not chunk:
                        raise OSError("incomplete file upload")
                    output.write(chunk)
                    remaining -= len(chunk)
            target_path.chmod(0o600)
        except OSError:
            target_path.unlink(missing_ok=True)
            self.send_error_json(400, "The file upload was incomplete.")
            return
        if not self.create_toolbox_item(sender_id, targets, "file", file_name=file_name, file_size=length, item_id=item_id):
            return

    def get_toolbox_item_content(self, item_id: str, download: bool):
        device_id = self.require_toolbox_device()
        if not device_id:
            return
        if not _ITEM_ID_RE.fullmatch(item_id):
            self.send_error_json(404, "Item not found.")
            return
        with self.toolbox_db_connect() as conn:
            row = conn.execute(
                "SELECT i.* FROM toolbox_items i JOIN toolbox_recipients r ON r.item_id=i.item_id "
                "WHERE i.item_id=? AND r.device_id=? AND i.expires_at>?",
                (item_id, device_id, _stamp()),
            ).fetchone()
        if not row:
            self.send_error_json(404, "Item not found or no longer available.")
            return
        if row["kind"] == "text" and not download:
            body = row["text_content"].encode("utf-8")
            self.send_response(200)
            self.send_header("Content-Type", "text/plain; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if row["kind"] != "file" or not download:
            self.send_error_json(400, "This item cannot be downloaded as a file.")
            return
        path = self.toolbox_files_dir / f"{item_id}.bin"
        try:
            size = path.stat().st_size
            self.send_response(200)
            self.send_header("Content-Type", "application/octet-stream")
            self.send_header("Content-Disposition", "attachment; filename*=UTF-8''" + urllib.parse.quote(row["file_name"], safe=""))
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", str(size))
            self.end_headers()
            with path.open("rb") as source:
                while chunk := source.read(64 * 1024):
                    self.wfile.write(chunk)
        except OSError:
            try:
                self.send_error_json(404, "File is no longer available.")
            except OSError:
                pass

    def mark_toolbox_item_seen(self, item_id: str, data: dict):
        device_id = self.require_toolbox_device()
        if not device_id:
            return
        if data.get("seen") is not True or not _ITEM_ID_RE.fullmatch(item_id):
            self.send_error_json(400, "Invalid read status.")
            return
        with self.toolbox_db_connect() as conn:
            cursor = conn.execute(
                "UPDATE toolbox_recipients SET seen_at=? WHERE item_id=? AND device_id=?",
                (_stamp(), item_id, device_id),
            )
        self.send_json(200 if cursor.rowcount else 404, {"ok": bool(cursor.rowcount)})

    def delete_toolbox_item(self, item_id: str):
        device_id = self.require_toolbox_device()
        if not device_id:
            return
        if not _ITEM_ID_RE.fullmatch(item_id):
            self.send_error_json(404, "Item not found.")
            return
        file_to_remove = False
        with self.toolbox_db_connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM toolbox_recipients WHERE item_id=? AND device_id=?", (item_id, device_id)
            ).fetchone()
            if exists:
                conn.execute("DELETE FROM toolbox_recipients WHERE item_id=? AND device_id=?", (item_id, device_id))
                remaining = conn.execute("SELECT COUNT(*) FROM toolbox_recipients WHERE item_id=?", (item_id,)).fetchone()[0]
                if not remaining:
                    row = conn.execute("SELECT kind FROM toolbox_items WHERE item_id=?", (item_id,)).fetchone()
                    file_to_remove = bool(row and row["kind"] == "file")
                    conn.execute("DELETE FROM toolbox_items WHERE item_id=?", (item_id,))
        if file_to_remove:
            (self.toolbox_files_dir / f"{item_id}.bin").unlink(missing_ok=True)
        self.send_json(200 if exists else 404, {"ok": bool(exists)})
