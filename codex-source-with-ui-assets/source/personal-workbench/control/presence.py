"""Presence: is the owner actually looking at the workbench right now?

Deliberately in-memory and best-effort — presence is a hint, not an audit
record. A restart simply means "we don't know yet", which callers must treat
the same as "away" instead of blocking on it.

The browser sends a heartbeat on navigation, on visibility changes and every
half minute or so. Everything here is bounded: unknown clients, absurd values
and clock skew never raise, they just look like "not present".
"""
from __future__ import annotations

import threading
import time

# A heartbeat older than this no longer proves anyone is there.
TTL_SECONDS = 120
# Reported idle time above this counts as "sitting here but not touching it".
IDLE_ACTIVE_SECONDS = 300
_MAX_SESSIONS = 32
_MAX_VIEW = 48

_lock = threading.Lock()
_sessions: dict[str, dict] = {}


def _clean_str(value, limit: int) -> str:
    if not isinstance(value, str):
        return ""
    return value.strip()[:limit]


def _clean_int(value, low: int, high: int):
    if type(value) is not int:
        return None
    return max(low, min(high, value))


def _entry(user_key: str, record: dict, now: float) -> dict:
    age = max(0.0, now - record["updated_at"])
    idle = record.get("idle_seconds")
    return {
        "user": user_key,
        "view": record.get("view") or "",
        "identity_id": record.get("identity_id"),
        "visible": bool(record.get("visible", True)),
        "idle_seconds": idle,
        "client": record.get("client") or "web",
        "age_seconds": int(age),
        "active": age <= TTL_SECONDS
        and bool(record.get("visible", True))
        and (idle is None or idle < IDLE_ACTIVE_SECONDS),
    }


def touch(user_key: str, payload: dict | None = None, now: float | None = None) -> dict:
    """Record a heartbeat. Never raises: bad input degrades to a blank view."""
    payload = payload if isinstance(payload, dict) else {}
    now = time.time() if now is None else now
    record = {
        "view": _clean_str(payload.get("view"), _MAX_VIEW),
        "identity_id": _clean_int(payload.get("identity_id"), 1, 10**9),
        "visible": bool(payload.get("visible", True)),
        "idle_seconds": _clean_int(payload.get("idle_seconds"), 0, 86400),
        "client": _clean_str(payload.get("client"), 12) or "web",
        "updated_at": now,
    }
    with _lock:
        _sessions[str(user_key)] = record
        if len(_sessions) > _MAX_SESSIONS:
            for key in sorted(_sessions, key=lambda k: _sessions[k]["updated_at"])[
                : len(_sessions) - _MAX_SESSIONS
            ]:
                _sessions.pop(key, None)
    return _entry(str(user_key), record, now)


def snapshot(user_key: str | None = None, now: float | None = None):
    """All live sessions, or just one. Stale entries are dropped as we read."""
    now = time.time() if now is None else now
    with _lock:
        for key in [k for k, v in _sessions.items() if now - v["updated_at"] > TTL_SECONDS * 4]:
            _sessions.pop(key, None)
        if user_key is not None:
            record = _sessions.get(str(user_key))
            return _entry(str(user_key), record, now) if record else None
        records = dict(_sessions)
    return [_entry(key, record, now) for key, record in sorted(records.items())]


def is_present(user_key: str | None = None, now: float | None = None) -> bool:
    items = snapshot(user_key, now)
    if items is None:
        return False
    if isinstance(items, dict):
        return bool(items.get("active"))
    return any(item.get("active") for item in items)


def clear() -> None:
    with _lock:
        _sessions.clear()