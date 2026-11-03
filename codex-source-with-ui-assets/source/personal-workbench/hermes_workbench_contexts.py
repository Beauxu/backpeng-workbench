"""Workbench bindings to a single native Hermes WebUI backend.

This adapter creates only empty Hermes sessions. It never sends a chat prompt,
reads or writes Workbench/OpenList content, or logs identity/session identifiers.
"""
from __future__ import annotations

import json
import ipaddress
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from typing import Callable

from hermes_diagnostics import elapsed_ms, emit_event

DEFAULT_HERMES_URL = "http://127.0.0.1:8787"
_SESSION_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,80}$")
_PROFILE_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}$")
_MODULE_REF_RE = re.compile(r"^[a-z0-9][a-z0-9_-]{0,63}(?::[a-z0-9][a-z0-9_-]{0,63}){0,2}$")
_PROVISION_LOCK = threading.Lock()


class HermesContextError(RuntimeError):
    def __init__(self, code: str, http_status: int | None = None):
        self.code = code
        self.http_status = http_status
        super().__init__(code)


def _base_url(env_name: str) -> str:
    raw = os.environ.get(env_name, DEFAULT_HERMES_URL).strip()
    try:
        parsed = urllib.parse.urlsplit(raw)
        hostname = (parsed.hostname or "").lower()
        port = parsed.port
    except ValueError:
        raise HermesContextError("context_unavailable") from None
    if port == 0:
        raise HermesContextError("context_unavailable")
    if (parsed.scheme not in {"http", "https"} or not hostname
            or parsed.username or parsed.password or parsed.query or parsed.fragment
            or parsed.path not in {"", "/"} or "\\" in raw or "%" in hostname):
        raise HermesContextError("context_unavailable")
    try:
        address = ipaddress.ip_address(hostname)
    except ValueError:
        raise HermesContextError("context_unavailable") from None
    if not address.is_loopback:
        raise HermesContextError("context_unavailable")
    return raw.rstrip("/")


def context_key(context_kind: str, identity_id: int | None, module_ref: str | None = None) -> str:
    if context_kind == "overview" and identity_id is None:
        return "overview"
    if context_kind == "identity" and isinstance(identity_id, int) and identity_id > 0:
        return f"identity:{identity_id}"
    if context_kind == "module" and identity_id is None and isinstance(module_ref, str) and _MODULE_REF_RE.fullmatch(module_ref):
        return f"module:{module_ref}"
    raise HermesContextError("identity_not_found")


def _profile_slug() -> str:
    profile = os.environ.get("WORKBENCH_HERMES_PROFILE", "default").strip()
    if not _PROFILE_RE.fullmatch(profile):
        raise HermesContextError("context_unavailable")
    return profile


def _create_empty_session(context_kind: str, identity_id: int | None, request_id: str, module_ref: str | None = None, attempt_id: str | None = None) -> str:
    started_at = time.perf_counter()
    api_base = _base_url("WORKBENCH_HERMES_API_URL")
    if context_kind == "overview":
        title = "Workbench · Overview"
    elif context_kind == "identity":
        title = f"Workbench · Identity {identity_id}"
    else:
        title = f"Workbench · Module {module_ref}"
    payload = json.dumps(
        {"worktree": False, "persist_empty_session": True, "title": title, "profile": _profile_slug()},
        ensure_ascii=False,
        separators=(",", ":"),
    ).encode("utf-8")
    request = urllib.request.Request(
        api_base + "/api/session/new",
        data=payload,
        headers={"Accept": "application/json", "Content-Type": "application/json"},
        method="POST",
    )
    emit_event(request_id, component="hermes_adapter", stage="session_provision", outcome="started", attempt_id=attempt_id)
    try:
        opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
        with opener.open(request, timeout=8.0) as response:
            status = getattr(response, "status", None)
            raw = response.read(128_000)
    except urllib.error.HTTPError as exc:
        emit_event(
            request_id,
            component="hermes_adapter",
            stage="session_provision",
            outcome="failed",
            duration_ms=elapsed_ms(started_at),
            http_status=exc.code,
            failure_code="hermes_rejected",
            attempt_id=attempt_id,
        )
        raise HermesContextError("hermes_rejected", exc.code) from None
    except (urllib.error.URLError, TimeoutError, OSError):
        emit_event(
            request_id,
            component="hermes_adapter",
            stage="session_provision",
            outcome="failed",
            duration_ms=elapsed_ms(started_at),
            failure_code="hermes_unavailable",
            attempt_id=attempt_id,
        )
        raise HermesContextError("hermes_unavailable") from None
    try:
        data = json.loads(raw.decode("utf-8"))
        session = data.get("session") if isinstance(data, dict) else None
        session_id = session.get("session_id") if isinstance(session, dict) else None
    except (UnicodeDecodeError, json.JSONDecodeError, AttributeError, TypeError):
        session_id = None
    if not isinstance(session_id, str) or not _SESSION_ID_RE.fullmatch(session_id):
        emit_event(
            request_id,
            component="hermes_adapter",
            stage="session_provision",
            outcome="failed",
            duration_ms=elapsed_ms(started_at),
            http_status=status if type(status) is int else None,
            failure_code="invalid_session_response",
            attempt_id=attempt_id,
        )
        raise HermesContextError("invalid_session_response", status if type(status) is int else None)
    emit_event(
        request_id,
        component="hermes_adapter",
        stage="session_provision",
        outcome="success",
        duration_ms=elapsed_ms(started_at),
        http_status=status if type(status) is int else None,
        attempt_id=attempt_id,
    )
    return session_id


def ensure_context(
    db_connect: Callable,
    now: Callable[[], str],
    context_kind: str,
    identity_id: int | None,
    request_id: str,
    module_ref: str | None = None,
    attempt_id: str | None = None,
) -> dict:
    """Return a ready binding, provisioning a missing/pending session once."""
    key = context_key(context_kind, identity_id, module_ref)
    with _PROVISION_LOCK:
        with db_connect() as conn:
            if context_kind == "identity" and not conn.execute(
                "SELECT 1 FROM identities WHERE id=?", (identity_id,)
            ).fetchone():
                emit_event(
                    request_id,
                    component="hermes_adapter",
                    stage="context_lookup",
                    outcome="failed",
                    failure_code="identity_not_found",
                    attempt_id=attempt_id,
                )
                raise HermesContextError("identity_not_found")
            row = conn.execute(
                "SELECT hermes_session_id,status FROM hermes_contexts WHERE context_key=?",
                (key,),
            ).fetchone()
            if row and row["status"] == "ready" and row["hermes_session_id"]:
                emit_event(request_id, component="hermes_adapter", stage="context_lookup", outcome="success", attempt_id=attempt_id)
                return {"session_id": row["hermes_session_id"], "status": "ready"}
            conn.execute(
                "INSERT INTO hermes_contexts(context_key,context_kind,identity_id,status,created_at,updated_at) "
                "VALUES(?,?,?,'pending',?,?) ON CONFLICT(context_key) DO UPDATE SET status='pending',updated_at=excluded.updated_at",
                (key, context_kind, identity_id, now(), now()),
            )
        try:
            session_id = _create_empty_session(context_kind, identity_id, request_id, module_ref, attempt_id)
        except HermesContextError as exc:
            with db_connect() as conn:
                conn.execute(
                    "UPDATE hermes_contexts SET status='pending',last_error_code=?,updated_at=? WHERE context_key=?",
                    (exc.code, now(), key),
                )
            raise
        with db_connect() as conn:
            conn.execute(
                "UPDATE hermes_contexts SET hermes_session_id=?,status='ready',last_error_code=NULL,updated_at=? WHERE context_key=?",
                (session_id, now(), key),
            )
        emit_event(request_id, component="hermes_adapter", stage="context_lookup", outcome="success", attempt_id=attempt_id)
        return {"session_id": session_id, "status": "ready"}


def session_url(session_id: str) -> str:
    if not isinstance(session_id, str) or not _SESSION_ID_RE.fullmatch(session_id):
        raise HermesContextError("invalid_session_response")
    query = urllib.parse.urlencode({"profile": _profile_slug(), "session_id": session_id})
    return "/hermes/?" + query
