"""Token, argument validation and rate limiting for the capability gateway.

The model never sees a credential: a long-lived process (the MCP bridge, a cron
job, the workbench itself) holds the token file, and only capability names plus
arguments travel through the model context.
"""
from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
import threading
import time

RATE_LIMIT_PER_MINUTE = 60
SERVICE_TOKEN_TTL_SECONDS = 30 * 24 * 3600
# A session token is what the MCP bridge actually calls with: it expires every
# ten minutes and carries the caller's session id into every audit row, so a
# leaked token stops working quickly and the timeline can say who did what.
SESSION_TOKEN_TTL_SECONDS = 10 * 60
MAX_SESSION_ID_LENGTH = 64
SERVICE_SUBJECT = "ekko-service"
SECRET_FILE = "control-secret"
TOKEN_FILE = "control.token"
SYSTEM_SCOPES = ["workbench:read", "workbench:write"]

_SECRET_LOCK = threading.Lock()
_SECRET_CACHE: dict[str, bytes] = {}
_CALLS: dict[str, list[float]] = {}
_CALLS_LOCK = threading.Lock()


class PolicyError(Exception):
    """Raised for anything the caller must fix (bad token, bad args, rate limit)."""

    def __init__(self, message: str, status: int = 400) -> None:
        super().__init__(message)
        self.status = status


def _workspace():
    from server import workspace_dir  # deferred: avoids an import cycle

    return workspace_dir()


def _secret() -> bytes:
    path = _workspace() / SECRET_FILE
    key = str(path)
    with _SECRET_LOCK:
        cached = _SECRET_CACHE.get(key)
        if cached is not None:
            return cached
        if path.is_file():
            data = path.read_bytes()
        else:
            data = secrets.token_hex(32).encode("ascii")
            fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
            try:
                os.write(fd, data)
            finally:
                os.close(fd)
        _SECRET_CACHE[key] = data
        return data


def _b64e(raw: bytes) -> str:
    return base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")


def _b64d(raw: str) -> bytes:
    padding = "=" * (-len(raw) % 4)
    return base64.urlsafe_b64decode(raw + padding)


def sign(payload: dict) -> str:
    body = _b64e(json.dumps(payload, ensure_ascii=False, sort_keys=True).encode("utf-8"))
    mac = hmac.new(_secret(), body.encode("ascii"), hashlib.sha256).digest()
    return f"{body}.{_b64e(mac)}"


def verify(token: str) -> dict:
    try:
        body, mac = token.strip().split(".", 1)
    except ValueError:
        raise PolicyError("control token malformed", 401) from None
    expected = _b64e(hmac.new(_secret(), body.encode("ascii"), hashlib.sha256).digest())
    if not hmac.compare_digest(mac, expected):
        raise PolicyError("control token signature mismatch", 401)
    try:
        payload = json.loads(_b64d(body))
    except (ValueError, TypeError):
        raise PolicyError("control token payload unreadable", 401) from None
    if int(payload.get("exp", 0)) < int(time.time()):
        raise PolicyError("control token expired", 401)
    return payload


def issue(subject: str, scopes: list[str], session_id: str | None = None,
          ttl_seconds: int = SERVICE_TOKEN_TTL_SECONDS) -> dict:
    payload = {
        "sub": subject,
        "sid": session_id,
        "scopes": sorted(set(scopes)),
        "iat": int(time.time()),
        "exp": int(time.time()) + int(ttl_seconds),
    }
    return {"token": sign(payload), "payload": payload, "expires_in": ttl_seconds}


def service_token_path():
    return _workspace() / TOKEN_FILE


def clean_session_id(value) -> str:
    session_id = str(value or "").strip()
    if not session_id:
        raise PolicyError("session_id is required", 400)
    if len(session_id) > MAX_SESSION_ID_LENGTH:
        raise PolicyError(f"session_id must be at most {MAX_SESSION_ID_LENGTH} characters", 400)
    if not all(ch.isalnum() or ch in "-_.:" for ch in session_id):
        raise PolicyError("session_id may only contain letters, digits, '-', '_', '.' and ':'", 400)
    return session_id


def issue_session(session_id: str, scopes: list[str] | None = None,
                  subject: str = SERVICE_SUBJECT,
                  ttl_seconds: int = SESSION_TOKEN_TTL_SECONDS) -> dict:
    """Short-lived token bound to one caller session."""
    session_id = clean_session_id(session_id)
    return issue(subject, scopes or SYSTEM_SCOPES, session_id=session_id, ttl_seconds=ttl_seconds)


def is_service_token(payload: dict) -> bool:
    """Only the long-lived service token may mint session tokens."""
    return payload.get("sub") == SERVICE_SUBJECT and not payload.get("sid")


def ensure_service_token() -> str:
    """Rotate the local service token on every start; only processes on this host read it."""
    issued = issue("ekko-service", SYSTEM_SCOPES)
    path = service_token_path()
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
    try:
        os.write(fd, issued["token"].encode("ascii"))
    finally:
        os.close(fd)
    try:
        path.chmod(0o600)
    except OSError:
        pass
    return str(path)


def require_scope(payload: dict, scope: str) -> None:
    if scope not in payload.get("scopes", []):
        raise PolicyError(f"missing scope {scope}", 403)


def check_rate_limit(payload: dict) -> None:
    key = f"{payload.get('sub')}:{payload.get('sid') or '-'}"
    now = time.time()
    with _CALLS_LOCK:
        stamps = [value for value in _CALLS.get(key, []) if now - value < 60]
        if len(stamps) >= RATE_LIMIT_PER_MINUTE:
            _CALLS[key] = stamps
            raise PolicyError("rate limit exceeded (60 calls/minute)", 429)
        stamps.append(now)
        _CALLS[key] = stamps


# --------------------------------------------------------------------- args
def _type_ok(value, expected: str) -> bool:
    if expected == "string":
        return isinstance(value, str)
    if expected == "integer":
        return isinstance(value, int) and not isinstance(value, bool)
    if expected == "number":
        return isinstance(value, (int, float)) and not isinstance(value, bool)
    if expected == "boolean":
        return isinstance(value, bool)
    if expected == "object":
        return isinstance(value, dict)
    if expected == "array":
        return isinstance(value, list)
    return True


def validate_args(schema: dict, args: dict) -> dict:
    if not isinstance(args, dict):
        raise PolicyError("args must be an object")
    props = schema.get("properties", {})
    required = schema.get("required", [])
    unknown = sorted(set(args) - set(props))
    if unknown and not schema.get("additionalProperties", False):
        raise PolicyError(f"unknown argument(s): {', '.join(unknown)}")
    cleaned: dict = {}
    for name in required:
        if name not in args:
            raise PolicyError(f"missing required argument: {name}")
    for name, value in args.items():
        spec = props[name]
        if value is None:
            continue
        if not _type_ok(value, spec.get("type", "string")):
            raise PolicyError(f"argument {name} must be {spec.get('type')}")
        if isinstance(value, str):
            if len(value) < int(spec.get("minLength", 0)):
                raise PolicyError(f"argument {name} is too short")
            if "maxLength" in spec and len(value) > int(spec["maxLength"]):
                raise PolicyError(f"argument {name} is too long")
        if isinstance(value, int) and not isinstance(value, bool):
            if "minimum" in spec and value < int(spec["minimum"]):
                raise PolicyError(f"argument {name} is below minimum")
            if "maximum" in spec and value > int(spec["maximum"]):
                raise PolicyError(f"argument {name} is above maximum")
    cleaned.update(args)
    return cleaned