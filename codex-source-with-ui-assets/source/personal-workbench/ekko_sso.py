"""Short-lived, Workbench-session-gated JWT broker for the isolated Ekko instance.

This module is intentionally read-only against Ekko's SQLite DB. On first use it
bootstraps the pinned Ekko default account through its loopback API, immediately
rotates the initial password to an unrecoverable random value, then records only
the internal account id. No Workbench or pre-existing Hermes data is read.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import http.client
import json
import os
import re
import secrets
import sqlite3
import stat
import threading
import time
from pathlib import Path
from typing import Any

UPSTREAM_HOST = "127.0.0.1"
UPSTREAM_PORT = 18782
TOKEN_LIFETIME_SECONDS = 600
SSO_USERNAME_MARKER = ".workbench-sso-user-id"
_BOOTSTRAP_LOCK = threading.RLock()


def _data_dir() -> Path:
    return Path(os.environ.get("WORKBENCH_EKKO_DATA_DIR", "/workspace/ekko-studio-isolated-data")).expanduser().resolve()


def _source_dir() -> Path:
    return Path(os.environ.get("WORKBENCH_EKKO_DIR", "/workspace/ekko-studio-isolated")).expanduser().resolve()


def _app_home() -> Path:
    return _data_dir() / "studio"


def _db_path() -> Path:
    return _app_home() / "hermes-web-ui.db"


def _marker_path() -> Path:
    return _app_home() / SSO_USERNAME_MARKER


def _default_credentials() -> tuple[str, str]:
    source = _source_dir() / "packages/server/src/modules/studio/repositories/users-store.ts"
    try:
        text = source.read_text(encoding="utf-8")
    except OSError as exc:
        raise RuntimeError("Ekko bootstrap source unavailable") from exc
    values: dict[str, str] = {}
    for name in ("DEFAULT_USERNAME", "DEFAULT_PASSWORD"):
        match = re.search(rf"export const {name} = '([^'\r\n]+)'", text)
        if not match:
            raise RuntimeError("Ekko bootstrap credentials unavailable")
        values[name] = match.group(1)
    return values["DEFAULT_USERNAME"], values["DEFAULT_PASSWORD"]


def _http_json(method: str, path: str, payload: dict[str, Any] | None = None, token: str | None = None) -> dict[str, Any]:
    body = json.dumps(payload or {}, separators=(",", ":")).encode("utf-8") if payload is not None else None
    headers = {"Accept": "application/json"}
    if body is not None:
        headers["Content-Type"] = "application/json"
        headers["Content-Length"] = str(len(body))
    if token:
        headers["Authorization"] = f"Bearer {token}"
    conn = http.client.HTTPConnection(UPSTREAM_HOST, UPSTREAM_PORT, timeout=5)
    try:
        conn.request(method, path, body=body, headers=headers)
        response = conn.getresponse()
        raw = response.read(256 * 1024)
        if response.status < 200 or response.status >= 300:
            raise RuntimeError("Ekko internal authentication request failed")
        try:
            value = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise RuntimeError("Ekko returned invalid authentication data") from exc
        if not isinstance(value, dict):
            raise RuntimeError("Ekko returned invalid authentication data")
        return value
    except OSError as exc:
        raise RuntimeError("Ekko is not ready") from exc
    finally:
        conn.close()


def _read_user(user_id: int | None = None) -> dict[str, Any] | None:
    db_path = _db_path()
    if not db_path.is_file():
        return None
    uri = db_path.as_uri() + "?mode=ro"
    try:
        with sqlite3.connect(uri, uri=True, timeout=2) as conn:
            conn.row_factory = sqlite3.Row
            conn.execute("PRAGMA query_only=ON")
            if user_id is None:
                rows = conn.execute(
                    "SELECT id, username, password_hash, role, status FROM users "
                    "WHERE role='super_admin' AND status='active' ORDER BY id"
                ).fetchall()
                if len(rows) != 1:
                    return None
                row = rows[0]
            else:
                row = conn.execute(
                    "SELECT id, username, password_hash, role, status FROM users WHERE id=?",
                    (user_id,),
                ).fetchone()
            return dict(row) if row else None
    except sqlite3.Error as exc:
        raise RuntimeError("Ekko account database unavailable") from exc


def _verify_password(password: str, stored_hash: str) -> bool:
    try:
        scheme, salt_hex, expected_hex = stored_hash.split(":", 2)
        if scheme != "scrypt":
            return False
        expected = bytes.fromhex(expected_hex)
        actual = hashlib.scrypt(
            password.encode("utf-8"),
            salt=bytes.fromhex(salt_hex),
            n=2**14,
            r=8,
            p=1,
            dklen=len(expected),
            maxmem=64 * 1024 * 1024,
        )
        return hmac.compare_digest(actual, expected)
    except (ValueError, TypeError):
        return False


def _write_marker(user_id: int) -> None:
    marker = _marker_path()
    marker.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    temp = marker.with_name(marker.name + ".tmp")
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        with os.fdopen(fd, "w", encoding="ascii") as stream:
            stream.write(f"{user_id}\n")
            stream.flush()
            os.fsync(stream.fileno())
        os.replace(temp, marker)
        os.chmod(marker, 0o600)
    finally:
        try:
            temp.unlink()
        except FileNotFoundError:
            pass


def _read_marker() -> int | None:
    try:
        raw = _marker_path().read_text(encoding="ascii").strip()
        user_id = int(raw)
        return user_id if user_id > 0 else None
    except (OSError, ValueError):
        return None


def _rotate_default_password(username: str, password: str) -> int:
    login = _http_json("POST", "/api/auth/login", {"username": username, "password": password})
    token = login.get("token")
    user_id = login.get("userId")
    if not isinstance(token, str) or not token or not isinstance(user_id, int) or user_id < 1:
        raise RuntimeError("Ekko initial account bootstrap failed")
    replacement = secrets.token_urlsafe(48)
    _http_json(
        "POST",
        "/api/auth/change-password",
        {"currentPassword": password, "newPassword": replacement},
        token,
    )
    # The replacement is deliberately never persisted, returned, or logged.
    del replacement
    return user_id


def _ensure_sso_user() -> dict[str, Any]:
    with _BOOTSTRAP_LOCK:
        user_id = _read_marker()
        if user_id is not None:
            user = _read_user(user_id)
            if user and user["role"] == "super_admin" and user["status"] == "active":
                return user
            raise RuntimeError("Ekko SSO account is unavailable")

        username, default_password = _default_credentials()
        user = _read_user()
        if user is None:
            status = _http_json("GET", "/api/auth/status")
            if status.get("hasUsers") is not False:
                raise RuntimeError("Ekko account setup state is ambiguous")
            user_id = _rotate_default_password(username, default_password)
        else:
            # Recover safely if the process stopped during the one-time bootstrap.
            if user.get("username") != username:
                raise RuntimeError("Ekko account setup state is ambiguous")
            if _verify_password(default_password, str(user.get("password_hash", ""))):
                user_id = _rotate_default_password(username, default_password)
            else:
                user_id = int(user["id"])

        user = _read_user(user_id)
        if not user or user["role"] != "super_admin" or user["status"] != "active":
            raise RuntimeError("Ekko SSO account is unavailable")
        _write_marker(user_id)
        return user


def _token_secret() -> str:
    secret_path = _app_home() / ".token"
    try:
        info = secret_path.stat()
        if not stat.S_ISREG(info.st_mode) or info.st_uid != os.getuid() or info.st_mode & 0o077:
            raise RuntimeError("Ekko signing key permissions are unsafe")
        secret = secret_path.read_text(encoding="utf-8").strip()
    except OSError as exc:
        raise RuntimeError("Ekko signing key unavailable") from exc
    if len(secret) < 32 or "\n" in secret or "\r" in secret:
        raise RuntimeError("Ekko signing key unavailable")
    return secret


def _b64url_json(value: dict[str, Any]) -> str:
    return base64.urlsafe_b64encode(json.dumps(value, separators=(",", ":")).encode("utf-8")).rstrip(b"=").decode("ascii")


def issue_workbench_token() -> dict[str, Any]:
    """Issue a 10-minute Studio JWT; caller must first enforce Workbench auth/Origin."""
    with _BOOTSTRAP_LOCK:
        user = _ensure_sso_user()
        secret = _token_secret()
        now = int(time.time())
        header = _b64url_json({"alg": "HS256", "typ": "JWT"})
        payload = _b64url_json({
            "sub": str(user["id"]),
            "username": user["username"],
            "role": user["role"],
            "type": "access",
            "aud": "hermes-studio",
            "iat": now,
            "exp": now + TOKEN_LIFETIME_SECONDS,
        })
        unsigned = f"{header}.{payload}"
        signature = base64.urlsafe_b64encode(
            hmac.new(secret.encode("utf-8"), unsigned.encode("ascii"), hashlib.sha256).digest()
        ).rstrip(b"=").decode("ascii")
        return {"token": f"{unsigned}.{signature}", "token_type": "Bearer", "expires_in": TOKEN_LIFETIME_SECONDS}
