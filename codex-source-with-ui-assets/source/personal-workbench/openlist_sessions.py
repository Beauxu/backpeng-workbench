"""Opaque browser handles for user-established OpenList sessions.

No passwords, administrator API keys, JWT signing keys, or persistent credentials
are read. Every token originates in an explicit upstream login or /api/me check.
The existing HttpOnly workbench session is mandatory in addition to each handle.
"""
from __future__ import annotations

import hmac
import secrets
import threading
import time
import urllib.parse
from dataclasses import dataclass, field
from http.cookies import CookieError, SimpleCookie

ALIAS_PREFIX = "wb-openlist-v1."
SESSION_TTL = 8 * 60 * 60
MAX_SESSIONS = 512


@dataclass(slots=True)
class Binding:
    token: str = field(repr=False)
    alias: str
    expires: float


class SessionStore:
    def __init__(self):
        self._lock = threading.RLock()
        self._bindings: dict[str, Binding] = {}

    def _prune(self):
        now = time.monotonic()
        for key in [key for key, value in self._bindings.items() if value.expires <= now]:
            del self._bindings[key]

    def get(self, key: str) -> Binding | None:
        with self._lock:
            self._prune()
            binding = self._bindings.get(key)
            if binding:
                binding.expires = time.monotonic() + SESSION_TTL
            return binding

    def bind(self, key: str, token: str) -> Binding:
        if not key or not valid_credential(token) or token.startswith(ALIAS_PREFIX):
            raise ValueError("Invalid OpenList session credential")
        with self._lock:
            self._prune()
            existing = self._bindings.get(key)
            if existing and hmac.compare_digest(existing.token, token):
                existing.expires = time.monotonic() + SESSION_TTL
                return existing
            if len(self._bindings) >= MAX_SESSIONS:
                oldest = min(self._bindings, key=lambda item: self._bindings[item].expires)
                self._bindings.pop(oldest, None)
            binding = Binding(token, ALIAS_PREFIX + secrets.token_urlsafe(32), time.monotonic() + SESSION_TTL)
            self._bindings[key] = binding
            return binding

    def remove(self, key: str, binding: Binding | None = None):
        with self._lock:
            if binding is None or self._bindings.get(key) is binding:
                self._bindings.pop(key, None)


SESSIONS = SessionStore()


def session_key(headers) -> str:
    cookies = SimpleCookie()
    try:
        cookies.load(headers.get("Cookie", ""))
    except CookieError:
        return ""
    value = cookies.get("wb_session")
    return value.value if value and len(value.value) <= 1024 else ""


def clear_openlist_session(headers):
    SESSIONS.remove(session_key(headers))


def valid_credential(value) -> bool:
    return isinstance(value, str) and 0 < len(value) <= 16384 and all(32 < ord(c) < 127 for c in value)


def resolve_alias(key: str, alias: str) -> Binding | None:
    binding = SESSIONS.get(key)
    return binding if binding and hmac.compare_digest(binding.alias, alias) else None


def is_course_path(value) -> bool:
    if not isinstance(value, str) or not value or len(value) > 4096:
        return False
    decoded = value
    for _ in range(8):
        next_value = urllib.parse.unquote(decoded)
        if next_value == decoded:
            break
        decoded = next_value
    else:
        return False
    return ((decoded == "/baidu" or decoded.startswith("/baidu/"))
            and "\\" not in decoded
            and not any(ord(c) < 32 or ord(c) == 127 for c in decoded)
            and not any(part in (".", "..") for part in decoded.split("/")))
