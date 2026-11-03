"""Privacy-preserving structured diagnostics for the Workbench/Hermes bridge.

Only bounded operational metadata is accepted. Never pass prompts, answers,
credentials, cookies, raw provider errors, tool results, or personal data here.
"""
from __future__ import annotations

import json
import logging
import logging.handlers
import os
import re
import threading
import time
import uuid
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

_ROOT = Path(__file__).resolve().parent
_DATA_DIR = Path(os.environ.get("WORKBENCH_DATA_DIR", _ROOT / "data")).expanduser().resolve()
_LOG_DIR = _DATA_DIR / "logs"
_LOG_PATH = _LOG_DIR / "hermes-lifecycle.jsonl"
_LOGGER_NAME = "workbench.hermes.diagnostics"
_LOCK = threading.Lock()
_LOGGER: logging.Logger | None = None
_REQUEST_ID_RE = re.compile(r"^[a-f0-9]{16,32}$")
_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_ATTEMPT_TTL_SECONDS = 900.0
_MAX_ATTEMPTS = 256
_MAX_ATTEMPT_EVENTS = 24
_MAX_SESSION_LINKS = 512
_ATTEMPT_LOCK = threading.Lock()
_CLIENT_ATTEMPTS: dict[str, tuple[float, int]] = {}
_SESSION_ATTEMPTS: dict[str, tuple[str, float]] = {}
_TOOL_NAMES = frozenset({
    "mcp__workbench__read_pilot_fixture",
    "mcp__workbench__read_pilot_activity",
    "mcp__workbench__propose_workbench_change",
})
_STAGES = frozenset({
    "workbench_request", "request_validation", "runtime_resolution",
    "gateway_startup", "gateway_call", "provider_stream", "tool_start",
    "tool_complete", "tool_fail", "tool_ledger", "grounding_validation",
    "session_provision", "context_lookup", "hermes_proxy_upstream",
    "hermes_proxy_stream", "response", "ui_open", "ui_context_request",
    "ui_iframe_src", "ui_iframe_load", "ui_iframe_error",
    "ui_iframe_mismatch", "ui_iframe_timeout", "ui_retry", "ui_cancel",
})
_COMPONENTS = frozenset({"workbench", "hermes_pilot", "hermes_adapter", "hermes_proxy", "hermes_ui"})
_OUTCOMES = frozenset({"started", "success", "failed", "complete", "pending", "cancelled"})
_FAILURE_CODES = frozenset({
    "invalid_question", "invalid_model", "invalid_provider", "runtime_unavailable",
    "toolset_unverified", "gateway_start_failed", "gateway_unavailable", "gateway_response_invalid",
    "model_request_failed", "model_incomplete", "grounding_unverified",
    "tool_execution_failed", "tool_result_missing", "tool_result_ambiguous",
    "tool_name_mismatch", "tool_receipt_mismatch", "tool_start_missing_or_mismatched",
    "tool_completion_missing", "direct_answer_with_tool_activity",
    "direct_answer_not_numeric", "model_output_shape_invalid", "grounding_type_invalid",
    "identity_not_found", "context_unavailable", "hermes_unavailable",
    "hermes_rejected", "invalid_session_response", "internal_error",
    "proxy_upstream_unavailable", "proxy_stream_failed", "proxy_upstream_http_error",
    "ui_context_timeout", "ui_context_client_error", "ui_iframe_error",
    "ui_iframe_mismatch", "ui_iframe_timeout", "ui_cancelled",
})


class _PrivateRotatingHandler(logging.handlers.RotatingFileHandler):
    """Create every active log file as owner-only, including after rotation."""

    def _open(self):
        flags = os.O_WRONLY | os.O_CREAT | os.O_APPEND
        fd = os.open(self.baseFilename, flags, 0o600)
        try:
            os.chmod(self.baseFilename, 0o600)
        except OSError:
            pass
        return os.fdopen(fd, self.mode, encoding=self.encoding, errors=self.errors)


def _configure() -> logging.Logger:
    global _LOGGER
    with _LOCK:
        if _LOGGER is not None:
            return _LOGGER
        _LOG_DIR.mkdir(parents=True, exist_ok=True, mode=0o700)
        try:
            _LOG_DIR.chmod(0o700)
        except OSError:
            pass
        # A prior run may have left rotated files with broader permissions.
        for candidate in _LOG_DIR.glob("hermes-lifecycle.jsonl*"):
            try:
                candidate.chmod(0o600)
            except OSError:
                pass
        logger = logging.getLogger(_LOGGER_NAME)
        logger.setLevel(logging.INFO)
        logger.propagate = False
        if not any(getattr(handler, "baseFilename", None) == str(_LOG_PATH) for handler in logger.handlers):
            handler = _PrivateRotatingHandler(
                _LOG_PATH,
                maxBytes=1_048_576,
                backupCount=5,
                encoding="utf-8",
                delay=True,
            )
            handler.setFormatter(logging.Formatter("%(message)s"))
            logger.addHandler(handler)
        _LOGGER = logger
        return logger


def new_request_id() -> str:
    """Return a server-generated correlation ID; client input is never trusted."""
    return uuid.uuid4().hex[:16]


def valid_request_id(value: Any) -> str | None:
    return value if isinstance(value, str) and _REQUEST_ID_RE.fullmatch(value) else None


def _prune_attempts_locked(now: float) -> None:
    for attempt_id, (expires_at, _) in list(_CLIENT_ATTEMPTS.items()):
        if expires_at <= now:
            _CLIENT_ATTEMPTS.pop(attempt_id, None)
    for session_id, (attempt_id, expires_at) in list(_SESSION_ATTEMPTS.items()):
        if expires_at <= now or attempt_id not in _CLIENT_ATTEMPTS:
            _SESSION_ATTEMPTS.pop(session_id, None)


def register_client_attempt(attempt_id: Any) -> bool:
    rid = valid_request_id(attempt_id)
    if not rid:
        return False
    now = time.monotonic()
    with _ATTEMPT_LOCK:
        _prune_attempts_locked(now)
        _CLIENT_ATTEMPTS[rid] = (now + _ATTEMPT_TTL_SECONDS, 0)
        while len(_CLIENT_ATTEMPTS) > _MAX_ATTEMPTS:
            _CLIENT_ATTEMPTS.pop(next(iter(_CLIENT_ATTEMPTS)))
        return True


def valid_client_attempt(value: Any) -> str | None:
    rid = valid_request_id(value)
    if not rid:
        return None
    now = time.monotonic()
    with _ATTEMPT_LOCK:
        _prune_attempts_locked(now)
        entry = _CLIENT_ATTEMPTS.get(rid)
        if not entry:
            return None
        _CLIENT_ATTEMPTS[rid] = (now + _ATTEMPT_TTL_SECONDS, entry[1])
        return rid


def accept_client_attempt_event(attempt_id: Any) -> str | None:
    rid = valid_request_id(attempt_id)
    if not rid:
        return None
    now = time.monotonic()
    with _ATTEMPT_LOCK:
        _prune_attempts_locked(now)
        entry = _CLIENT_ATTEMPTS.get(rid)
        if not entry or entry[1] >= _MAX_ATTEMPT_EVENTS:
            return None
        _CLIENT_ATTEMPTS[rid] = (now + _ATTEMPT_TTL_SECONDS, entry[1] + 1)
        return rid


def associate_hermes_session(session_id: Any, attempt_id: Any) -> None:
    if not isinstance(session_id, str) or not _SESSION_ID_RE.fullmatch(session_id):
        return
    rid = valid_client_attempt(attempt_id)
    if not rid:
        return
    now = time.monotonic()
    with _ATTEMPT_LOCK:
        _prune_attempts_locked(now)
        if rid not in _CLIENT_ATTEMPTS:
            return
        _SESSION_ATTEMPTS[session_id] = (rid, now + _ATTEMPT_TTL_SECONDS)
        while len(_SESSION_ATTEMPTS) > _MAX_SESSION_LINKS:
            _SESSION_ATTEMPTS.pop(next(iter(_SESSION_ATTEMPTS)))


def attempt_for_hermes_session(session_id: Any) -> str | None:
    if not isinstance(session_id, str) or not _SESSION_ID_RE.fullmatch(session_id):
        return None
    now = time.monotonic()
    with _ATTEMPT_LOCK:
        _prune_attempts_locked(now)
        link = _SESSION_ATTEMPTS.get(session_id)
        if not link:
            return None
        attempt_id, _ = link
        entry = _CLIENT_ATTEMPTS.get(attempt_id)
        if not entry:
            _SESSION_ATTEMPTS.pop(session_id, None)
            return None
        expires_at = now + _ATTEMPT_TTL_SECONDS
        _CLIENT_ATTEMPTS[attempt_id] = (expires_at, entry[1])
        _SESSION_ATTEMPTS[session_id] = (attempt_id, expires_at)
        return attempt_id


def clear_hermes_sessions_for_attempt(attempt_id: Any) -> None:
    rid = valid_request_id(attempt_id)
    if not rid:
        return
    with _ATTEMPT_LOCK:
        for session_id, (linked_id, _) in list(_SESSION_ATTEMPTS.items()):
            if linked_id == rid:
                _SESSION_ATTEMPTS.pop(session_id, None)


def emit_event(
    request_id: str,
    *,
    component: str,
    stage: str,
    outcome: str,
    duration_ms: int | float | None = None,
    http_status: int | None = None,
    failure_code: str | None = None,
    tool_name: str | None = None,
    attempt_id: str | None = None,
) -> None:
    """Write one allowlisted JSON record; logging failures never break requests."""
    rid = valid_request_id(request_id)
    if not rid:
        return
    if component not in _COMPONENTS or stage not in _STAGES or outcome not in _OUTCOMES:
        return
    record: dict[str, Any] = {
        "ts": datetime.now(timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z"),
        "event": "hermes_lifecycle",
        "request_id": rid,
        "component": component,
        "stage": stage,
        "outcome": outcome,
    }
    linked_attempt = valid_client_attempt(attempt_id) if attempt_id is not None else valid_client_attempt(rid)
    if linked_attempt:
        record["attempt_id"] = linked_attempt
    if isinstance(duration_ms, (int, float)) and not isinstance(duration_ms, bool):
        record["duration_ms"] = max(0, min(86_400_000, round(duration_ms)))
    if type(http_status) is int and 100 <= http_status <= 599:
        record["http_status"] = http_status
    if failure_code:
        record["failure_code"] = failure_code if failure_code in _FAILURE_CODES else "internal_error"
    if tool_name:
        if tool_name not in _TOOL_NAMES:
            return
        record["tool_name"] = tool_name
    try:
        _configure().info(json.dumps(record, ensure_ascii=True, separators=(",", ":")))
    except (OSError, ValueError, TypeError):
        # Diagnostics must be best-effort and must not alter the application path.
        return


def elapsed_ms(started_at: float) -> int:
    return max(0, min(86_400_000, round((time.perf_counter() - started_at) * 1000)))
