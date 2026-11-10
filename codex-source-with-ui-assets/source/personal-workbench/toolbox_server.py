from __future__ import annotations

import base64
import hashlib
import hmac
import json
import re
import secrets
import sqlite3
import time
import urllib.parse
from datetime import datetime, timedelta, timezone

from services import storage_to

CLOUD_TOKEN_TTL = 30 * 60


_DEVICE_ID_RE = re.compile(r"^[A-Za-z0-9_-]{20,80}$")
_ITEM_ID_RE = re.compile(r"^[a-f0-9]{32}$")


def _now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def _stamp(value: datetime | None = None) -> str:
    return (value or _now()).isoformat().replace("+00:00", "Z")


def _clean_file_name(raw: str) -> str:
    name = str(raw or "").replace("\\", "/").rsplit("/", 1)[-1]
    return "".join(char for char in name if ord(char) >= 32 and ord(char) != 127).strip()[:240]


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
                "SELECT i.item_id,i.kind,i.file_name,i.file_size,i.text_content,i.created_at,i.expires_at,"
                "i.external_url, "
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
                "SELECT i.item_id,i.kind,i.file_name,i.file_size,i.created_at,i.expires_at,i.external_url, "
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
                            file_name: str | None = None, file_size: int = 0, item_id: str | None = None,
                            external_url: str | None = None, external_id: str | None = None,
                            external_owner: str | None = None, ttl_seconds: int | None = None,
                            respond: bool = True):
        item_id = item_id or secrets.token_hex(16)
        created = _now()
        created_at = _stamp(created)
        expires_at = _stamp(created + timedelta(seconds=ttl_seconds or self.toolbox_ttl_seconds))
        try:
            with self.toolbox_db_connect() as conn:
                if not conn.execute("SELECT 1 FROM toolbox_devices WHERE device_id=?", (sender_id,)).fetchone():
                    self.send_error_json(403, "Register this device before sending items.")
                    return False
                conn.execute(
                    "INSERT INTO toolbox_items(item_id,kind,sender_device_id,text_content,file_name,file_size,"
                    "created_at,expires_at,external_url,external_id,external_owner) VALUES(?,?,?,?,?,?,?,?,?,?,?)",
                    (item_id, kind, sender_id, text_content, file_name, file_size, created_at, expires_at,
                     external_url, external_id, external_owner),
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
        if respond:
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
        file_name = _clean_file_name(supplied_name) or "attachment"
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

    # --- storage.to cloud links -------------------------------------------------
    # The API token stays on the server. The browser gets a short-lived presigned
    # URL and PUTs the bytes straight to the storage edge, then redeems a signed
    # ticket here so the item is only recorded once the bytes really landed.

    def _toolbox_sign_key(self) -> bytes:
        return self.toolbox_signing_key()

    def _cloud_ticket(self, payload: dict) -> str:
        raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
        body = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
        signature = hmac.new(self._toolbox_sign_key(), body.encode("ascii"), hashlib.sha256).hexdigest()
        return f"{body}.{signature}"

    def _cloud_ticket_payload(self, ticket: str) -> dict | None:
        if not isinstance(ticket, str) or "." not in ticket:
            return None
        body, _, signature = ticket.partition(".")
        expected = hmac.new(self._toolbox_sign_key(), body.encode("ascii"), hashlib.sha256).hexdigest()
        if not hmac.compare_digest(signature, expected):
            return None
        try:
            padded = body + "=" * (-len(body) % 4)
            payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")))
        except (ValueError, UnicodeEncodeError):
            return None
        if not isinstance(payload, dict) or float(payload.get("exp") or 0) <= time.time():
            return None
        return payload

    def get_toolbox_cloud_status(self):
        if not self.require_toolbox_device():
            return
        info = storage_to.account()
        info["single_limit"] = storage_to.SINGLE_UPLOAD_LIMIT
        info["max_limit"] = storage_to.MULTIPART_LIMIT
        info["part_size"] = storage_to.PART_SIZE
        self.send_json(200, info)

    def init_toolbox_cloud_upload(self):
        sender_id = self.require_toolbox_device()
        if not sender_id:
            return
        targets = self.toolbox_targets()
        if targets is None:
            return
        query = urllib.parse.parse_qs(urllib.parse.urlsplit(self.path).query, keep_blank_values=True)
        file_name = _clean_file_name(query.get("name", [""])[0])
        if not file_name:
            self.send_error_json(400, "Choose a file before sending it.")
            return
        try:
            size = int(query.get("size", ["0"])[0])
        except ValueError:
            size = 0
        if size <= 0:
            self.send_error_json(400, "Choose a file before sending it.")
            return
        if size > storage_to.MULTIPART_LIMIT:
            self.send_error_json(413, "This file is too large for a cloud link.")
            return
        content_type = (query.get("type", [""])[0] or "application/octet-stream").strip()[:120]
        if not storage_to.configured():
            self.send_error_json(503, "Cloud links are not configured on this workbench.")
            return
        try:
            info = storage_to.init_upload(file_name, size, content_type)
        except storage_to.StorageToError as exc:
            self.send_error_json(502, str(exc))
            return
        expires = int(time.time()) + CLOUD_TOKEN_TTL
        if info.get("type") == "multipart":
            upload_id = str(info.get("upload_id") or "")
            part_size = int(info.get("part_size") or 0)
            total_parts = int(info.get("total_parts") or 0)
            if not upload_id or part_size <= 0 or total_parts <= 0:
                self.send_error_json(502, "storage.to did not return an upload plan.")
                return
            ticket = self._cloud_ticket({
                "d": sender_id, "t": targets, "n": file_name, "s": size, "c": content_type,
                "k": info["r2_key"], "u": upload_id, "ps": part_size, "np": total_parts,
                "m": "multipart", "exp": expires,
            })
            initial = info.get("initial_urls")
            self.send_json(200, {
                "ok": True, "mode": "multipart", "ticket": ticket,
                "part_size": part_size, "total_parts": total_parts,
                "part_urls": initial if isinstance(initial, dict) else {},
                "part_batch": storage_to.PART_BATCH,
                "concurrency": storage_to.PART_CONCURRENCY,
                "expires_in": CLOUD_TOKEN_TTL,
            })
            return
        if info.get("type") != "single" or not info.get("upload_url") or not info.get("r2_key"):
            self.send_error_json(413, "This file is too large for a cloud link.")
            return
        ticket = self._cloud_ticket({
            "d": sender_id, "t": targets, "n": file_name, "s": size, "c": content_type,
            "k": info["r2_key"], "exp": expires,
        })
        self.send_json(200, {
            "ok": True, "mode": "single", "ticket": ticket, "upload_url": info["upload_url"],
            "headers": {"Content-Type": content_type}, "expires_in": CLOUD_TOKEN_TTL,
        })

    def toolbox_cloud_parts(self, data: dict):
        """Fresh presigned URLs for the next batch of multipart parts."""
        sender_id = self.require_toolbox_device()
        if not sender_id:
            return
        payload = self._cloud_ticket_payload(data.get("ticket"))
        if not payload or payload.get("d") != sender_id or payload.get("m") != "multipart":
            self.send_error_json(400, "The upload ticket expired. Send the file again.")
            return
        total = int(payload.get("np") or 0)
        numbers: list[int] = []
        for item in data.get("part_numbers") or []:
            try:
                number = int(item)
            except (TypeError, ValueError):
                continue
            if 1 <= number <= total and number not in numbers:
                numbers.append(number)
        if not numbers or len(numbers) > storage_to.PART_BATCH:
            self.send_error_json(400, "No upload parts requested.")
            return
        try:
            urls = storage_to.part_urls(str(payload.get("u") or ""), numbers)
        except storage_to.StorageToError as exc:
            self.send_error_json(502, str(exc))
            return
        self.send_json(200, {"ok": True, "part_urls": urls})

    def complete_toolbox_cloud_upload(self, data: dict):
        sender_id = self.require_toolbox_device()
        if not sender_id:
            return
        payload = self._cloud_ticket_payload(data.get("ticket"))
        if not payload or payload.get("d") != sender_id:
            self.send_error_json(400, "The upload ticket expired. Send the file again.")
            return
        targets = [item for item in payload.get("t") or [] if isinstance(item, str)]
        if not targets:
            self.send_error_json(400, "Choose one or more registered recipient devices.")
            return
        file_name = _clean_file_name(str(payload.get("n") or "")) or "attachment"
        try:
            size = int(payload.get("s") or 0)
        except (TypeError, ValueError):
            size = 0
        content_type = str(payload.get("c") or "application/octet-stream")
        r2_key = str(payload.get("k") or "")
        if payload.get("m") == "multipart":
            total_parts = int(payload.get("np") or 0)
            received: dict[int, str] = {}
            for item in data.get("parts") or []:
                if not isinstance(item, dict):
                    continue
                try:
                    number = int(item.get("partNumber") or item.get("part_number") or 0)
                except (TypeError, ValueError):
                    continue
                etag = str(item.get("etag") or "").strip()
                if 1 <= number <= total_parts and re.fullmatch(r'"?[0-9a-fA-F]{8,64}"?', etag):
                    received[number] = etag
            if total_parts <= 0 or len(received) != total_parts:
                self.send_error_json(400, "Some file parts did not finish uploading. Send the file again.")
                return
            try:
                r2_key = storage_to.complete_multipart(
                    str(payload.get("u") or ""), r2_key,
                    [{"partNumber": number, "etag": received[number]} for number in sorted(received)],
                )
            except storage_to.StorageToError as exc:
                self.send_error_json(502, str(exc))
                return
        try:
            result = storage_to.confirm_upload(file_name, size, content_type, r2_key)
        except storage_to.StorageToError as exc:
            self.send_error_json(502, str(exc))
            return
        file_info = result["file"]
        ttl = None
        try:
            expires = datetime.fromisoformat(str(file_info.get("expires_at") or "").replace("Z", "+00:00"))
            ttl = max(60, int((expires - _now()).total_seconds()))
        except ValueError:
            ttl = None
        item_id = secrets.token_hex(16)
        if not self.create_toolbox_item(
            sender_id, targets, "file", file_name=file_name, file_size=size, item_id=item_id,
            external_url=str(file_info.get("url") or ""), external_id=str(file_info.get("id") or ""),
            external_owner=str(result.get("owner_token") or ""), ttl_seconds=ttl, respond=False,
        ):
            storage_to.delete_file(str(file_info.get("id") or ""), str(result.get("owner_token") or ""))
            return
        with self.toolbox_db_connect() as conn:
            row = conn.execute("SELECT expires_at FROM toolbox_items WHERE item_id=?", (item_id,)).fetchone()
        self.send_json(201, {
            "ok": True, "item_id": item_id, "url": file_info.get("url"),
            "expires_at": row["expires_at"] if row else "", "recipients": len(targets),
        })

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
        external_url = row["external_url"] if "external_url" in row.keys() else ""
        if external_url:
            # Cloud-linked files live on storage.to; hand the browser straight to
            # the share page instead of proxying bytes through this server.
            self.send_response(302)
            self.send_header("Location", external_url)
            self.send_header("Cache-Control", "no-store")
            self.send_header("Content-Length", "0")
            self.end_headers()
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
        remote_file: tuple[str, str] | None = None
        with self.toolbox_db_connect() as conn:
            exists = conn.execute(
                "SELECT 1 FROM toolbox_recipients WHERE item_id=? AND device_id=?", (item_id, device_id)
            ).fetchone()
            if exists:
                conn.execute("DELETE FROM toolbox_recipients WHERE item_id=? AND device_id=?", (item_id, device_id))
                remaining = conn.execute("SELECT COUNT(*) FROM toolbox_recipients WHERE item_id=?", (item_id,)).fetchone()[0]
                if not remaining:
                    row = conn.execute(
                        "SELECT kind,external_id,external_owner FROM toolbox_items WHERE item_id=?", (item_id,)
                    ).fetchone()
                    file_to_remove = bool(row and row["kind"] == "file")
                    if row and row["external_id"] and row["external_owner"]:
                        remote_file = (row["external_id"], row["external_owner"])
                    conn.execute("DELETE FROM toolbox_items WHERE item_id=?", (item_id,))
        if file_to_remove:
            (self.toolbox_files_dir / f"{item_id}.bin").unlink(missing_ok=True)
        if remote_file:
            # Best effort: a failed remote delete just leaves the link up until
            # storage.to expires it on its own.
            storage_to.delete_file(*remote_file)
        self.send_json(200 if exists else 404, {"ok": bool(exists)})
