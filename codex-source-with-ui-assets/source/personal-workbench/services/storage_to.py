"""Minimal storage.to client for the toolbox device-collaboration links.

The bearer token never leaves the server: the browser only ever receives a
short-lived presigned upload URL, so file bytes go straight from the browser to
the storage edge and never pass through (or touch the disk of) this server.

Configuration: STORAGE_TO_TOKEN env var, or ``storage_to.token`` /
``storage_to.json`` ({ "token": "..." }) in the workbench data directory. Files
must be chmod 600; the token is a bearer credential for the whole account.
"""

from __future__ import annotations

import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path

API_BASE = "https://storage.to/api"
ROOT = Path(__file__).resolve().parent.parent
DATA_DIR = Path(os.environ.get("WORKBENCH_DATA_DIR", ROOT / "data")).expanduser().resolve()
TOKEN_FILE = DATA_DIR / "storage_to.token"
TOKEN_JSON = DATA_DIR / "storage_to.json"
# storage.to answers with a multipart plan above this size. The browser then
# uploads fixed-size parts straight to the storage edge; nothing is buffered on
# this server and the account token never leaves it.
SINGLE_UPLOAD_LIMIT = 50 * 1024 * 1024
# Advertised ceiling for the UI only; storage.to remains the authority (it
# rejects larger sizes in /upload/init).
MULTIPART_LIMIT = 25 * 1024 * 1024 * 1024
# How many presigned part URLs we hand the browser in one round trip.
PART_BATCH = 8
# storage.to currently plans 32 MiB parts; the value it returns in /upload/init
# wins, this is only a display default before the first upload.
PART_SIZE = 32 * 1024 * 1024
PART_CONCURRENCY = 3
_TIMEOUT = 45
_cached_token: str | None = None
_account_cache: tuple[float, dict] | None = None


class StorageToError(RuntimeError):
    def __init__(self, message: str, status: int = 0):
        super().__init__(message)
        self.status = status


def token() -> str:
    global _cached_token
    if _cached_token is not None:
        return _cached_token
    value = (os.environ.get("STORAGE_TO_TOKEN") or "").strip()
    if not value and TOKEN_FILE.exists():
        value = TOKEN_FILE.read_text(encoding="utf-8").strip()
    if not value and TOKEN_JSON.exists():
        try:
            value = str(json.loads(TOKEN_JSON.read_text(encoding="utf-8")).get("token") or "").strip()
        except (ValueError, OSError):
            value = ""
    _cached_token = value
    return value


def configured() -> bool:
    return bool(token())


def _call(method: str, path: str, payload: dict | None = None, extra_headers: dict | None = None, timeout: float | None = None) -> dict:
    secret = token()
    if not secret:
        raise StorageToError("storage.to is not configured", 503)
    headers = {"Authorization": f"Bearer {secret}", "Accept": "application/json"}
    body = None
    if payload is not None:
        body = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    headers.update(extra_headers or {})
    request = urllib.request.Request(API_BASE + path, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=timeout or _TIMEOUT) as response:
            raw = response.read()
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = str((json.loads(exc.read() or b"{}") or {}).get("error") or "")
        except (ValueError, OSError):
            detail = ""
        raise StorageToError(detail or f"storage.to returned HTTP {exc.code}", exc.code) from exc
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise StorageToError(f"storage.to is unreachable: {exc}") from exc
    try:
        data = json.loads(raw or b"{}")
    except ValueError as exc:
        raise StorageToError("storage.to returned an unexpected response") from exc
    if not isinstance(data, dict):
        raise StorageToError("storage.to returned an unexpected response")
    return data


def account() -> dict:
    """Account summary used by the toolbox status endpoint (cached briefly).

    The toolbox polls its status on every load, so don't hit storage.to each
    time; a stale plan flag for a few minutes is harmless.
    """
    global _account_cache
    cached = _account_cache
    if cached and time.monotonic() - cached[0] < 600:
        return dict(cached[1])
    try:
        # The workbench serves requests on a single thread, so never let a
        # slow storage.to probe stall the whole UI: fail fast and let the page
        # show "cloud links unavailable" instead.
        user = _call("GET", "/user", timeout=6)
    except StorageToError as exc:
        data = {"configured": True, "ok": False, "error": str(exc)}
    else:
        data = {
            "configured": True,
            "ok": True,
            "name": str(user.get("name") or ""),
            "premium": bool(user.get("is_premium")),
        }
    _account_cache = (time.monotonic(), data)
    return dict(data)


def init_upload(filename: str, size: int, content_type: str) -> dict:
    return _call("POST", "/upload/init", {
        "filename": filename,
        "size": int(size),
        "content_type": content_type or "application/octet-stream",
    })


def part_urls(upload_id: str, part_numbers: list[int]) -> dict:
    """Fresh presigned URLs for already-planned multipart parts."""
    numbers = sorted({int(number) for number in part_numbers})
    if not upload_id or not numbers:
        raise StorageToError("No upload parts requested", 400)
    data = _call("POST", "/upload/parts", {
        "upload_id": upload_id,
        "part_numbers": numbers,
    })
    urls = data.get("urls")
    if not isinstance(urls, dict) or not urls:
        raise StorageToError("storage.to did not return part URLs")
    return {str(key): str(value) for key, value in urls.items() if value}


def complete_multipart(upload_id: str, r2_key: str, parts: list[dict]) -> str:
    """Assemble the upload; returns the r2_key that /upload/confirm needs."""
    data = _call("POST", "/upload/complete-multipart", {
        "upload_id": upload_id,
        "r2_key": r2_key,
        "parts": parts,
    })
    if not data.get("success"):
        raise StorageToError(str(data.get("error") or "storage.to could not assemble the upload"))
    return str(data.get("r2_key") or r2_key)


def confirm_upload(filename: str, size: int, content_type: str, r2_key: str) -> dict:
    data = _call("POST", "/upload/confirm", {
        "filename": filename,
        "size": int(size),
        "content_type": content_type or "application/octet-stream",
        "r2_key": r2_key,
    })
    if not isinstance(data.get("file"), dict):
        raise StorageToError("storage.to did not confirm the upload")
    return data


def delete_file(file_id: str, owner_token: str) -> bool:
    if not file_id or not owner_token:
        return False
    try:
        _call("DELETE", f"/file/{urllib.parse.quote(file_id, safe='')}", None,
              {"X-Owner-Token": owner_token})
        return True
    except StorageToError:
        return False