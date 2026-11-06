"""Circuit breaker for capability calls.

A model that has gone wrong does not stop asking — it retries the same broken
call forever. The rate limit caps the volume; this caps the *pattern*: after a
run of failures the actor is locked out briefly instead of burning a whole turn.

In-process on purpose: the workbench runs one server process, and a breaker is
worthless if it survives a restart with stale state.
"""
from __future__ import annotations

import threading
import time

FAILURE_THRESHOLD = 8
COOLDOWN_SECONDS = 60

_LOCK = threading.Lock()
_STATE: dict[str, dict] = {}


def key_for(actor: str | None, session_id: str | None = None) -> str:
    return f"{actor or 'anonymous'}:{session_id or '-'}"


def check(key: str, now: float | None = None) -> None:
    """Raise if this actor is currently broken open."""
    from control.policy import PolicyError  # deferred: policy imports us back

    now = time.time() if now is None else now
    with _LOCK:
        entry = _STATE.get(key)
        if not entry:
            return
        until = entry.get("open_until") or 0
        if until and now < until:
            raise PolicyError(
                f"circuit open after {entry['failures']} consecutive failures; "
                f"retry in {int(until - now) + 1}s",
                429,
            )
        if until and now >= until:
            # Half-open: drop the count, let exactly the next call through.
            _STATE.pop(key, None)


def record_failure(key: str, now: float | None = None) -> None:
    now = time.time() if now is None else now
    with _LOCK:
        entry = _STATE.setdefault(key, {"failures": 0, "open_until": 0})
        entry["failures"] = int(entry.get("failures", 0)) + 1
        if entry["failures"] >= FAILURE_THRESHOLD:
            entry["open_until"] = now + COOLDOWN_SECONDS


def record_success(key: str) -> None:
    with _LOCK:
        _STATE.pop(key, None)


def state() -> dict:
    """Snapshot for tests and the status endpoint."""
    with _LOCK:
        return {key: dict(value) for key, value in _STATE.items()}


def reset() -> None:
    with _LOCK:
        _STATE.clear()