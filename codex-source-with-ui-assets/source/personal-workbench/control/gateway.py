"""HTTP surface of the capability gateway.

Two exits share one implementation:
  * ``POST /api/control/invoke`` — what the MCP bridge and any local process use
  * ``GET  /api/control/manifest`` / ``/api/control/audit`` — discovery + timeline

Authentication is deliberately separate from the browser cookie flow: callers
present an HMAC token (see ``control/policy.py``). An authenticated admin
browser session may also call the read endpoints directly.

Everything here is a plain function taking the request handler, mirroring the
``route_ekko_proxy(handler, ...)`` style already used in this project — a mixin
would be swallowed by the MagicMock-based tests that drive ``do_GET``.
"""
from __future__ import annotations

import ipaddress
import json
import time
import urllib.parse

from control import audit, breaker, handlers, manifest, policy


# --------------------------------------------------------------------- helpers
def _token(handler) -> str:
    auth = handler.headers.get("Authorization", "") or ""
    if auth.lower().startswith("bearer "):
        return auth[7:].strip()
    return (handler.headers.get("X-Control-Token", "") or "").strip()


def _principal(handler, require_scope: str | None = None, allow_human_write: bool = False) -> dict:
    token = _token(handler)
    if token:
        payload = policy.verify(token)
        if require_scope:
            policy.require_scope(payload, require_scope)
        return {
            "actor": f"agent:{payload.get('sub')}",
            "session_id": payload.get("sid"),
            "scopes": payload.get("scopes", []),
            "source": "token",
        }
    user = getattr(handler, "_auth_user", {}) or {}
    if handler.authenticated() and user.get("role") == "admin":
        # The owner's browser reads the timeline, and confirms/undoes what the
        # agent prepared. Anything else still needs a control token.
        if require_scope and require_scope != "workbench:read" and not allow_human_write:
            raise policy.PolicyError("this endpoint requires a control token", 403)
        return {
            "actor": f"user:{user.get('username', 'owner')}",
            "session_id": None,
            "scopes": policy.SYSTEM_SCOPES,
            "source": "session",
        }
    raise policy.PolicyError("control token required", 401)


# --------------------------------------------------------------------- routes
def route_control(handler) -> bool:
    path = urllib.parse.urlsplit(getattr(handler, "path", "") or "").path
    if not path.startswith("/api/control/"):
        return False
    method = getattr(handler, "command", "")
    if method == "GET" and path == "/api/control/manifest":
        _manifest(handler)
        return True
    if method == "GET" and path == "/api/control/audit":
        _audit(handler)
        return True
    if method == "GET" and path == "/api/control/pending":
        _pending(handler)
        return True
    if method == "POST" and path == "/api/control/confirm":
        # The owner's browser applies what an agent prepared (same code path).
        _apply(handler)
        return True
    if method == "POST" and path == "/api/control/reject":
        _reject(handler)
        return True
    if method == "POST" and path == "/api/control/session-token":
        _session_token(handler)
        return True
    if method == "GET" and path == "/api/control/hand-scope":
        _hand_scope_get(handler)
        return True
    if method == "POST" and path == "/api/control/hand-scope":
        _hand_scope_set(handler)
        return True
    if method == "POST" and path == "/api/control/invoke":
        _invoke(handler)
        return True
    if method == "POST" and path == "/api/control/apply":
        _apply(handler)
        return True
    if method == "POST" and path == "/api/control/undo":
        _undo(handler)
        return True
    handler.send_error_json(404, "Unknown control endpoint.")
    return True


# ------------------------------------------------------------------ endpoints
def _session_token(handler) -> None:
    """Exchange the long-lived service token for a ten-minute session token.

    Only the service token may mint one, only from this host, and a session
    token can never mint another — otherwise a stolen short-lived token could
    be refreshed forever.
    """
    from server import resolve_client_ip  # deferred: avoids an import cycle

    token = _token(handler)
    if not token:
        handler.send_error_json(401, "control token required")
        return
    try:
        payload = policy.verify(token)
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    if not policy.is_service_token(payload):
        handler.send_error_json(403, "session tokens cannot mint session tokens")
        return
    try:
        peer = resolve_client_ip(
            handler.client_address[0], handler.headers.get("X-Forwarded-For", "")
        )
        local = ipaddress.ip_address(peer).is_loopback
    except (ValueError, IndexError, AttributeError):
        local = False
    if not local:
        handler.send_error_json(403, "session tokens are only issued to this host")
        return
    try:
        body = handler.body_json(max_bytes=2048) or {}
    except Exception:
        body = {}
    if not isinstance(body, dict):
        body = {}
    try:
        issued = policy.issue_session(body.get("session_id") or f"bridge-{int(time.time())}")
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    handler.send_json(
        200,
        {
            "token": issued["token"],
            "session_id": issued["payload"]["sid"],
            "scopes": issued["payload"]["scopes"],
            "expires_in": issued["expires_in"],
            "expires_at": issued["payload"]["exp"],
        },
    )


# ------------------------------------------------------- hand scope (terminal)
# 会话「执行目标」→ hand.* 是否暴露。
#
# ekko-agent 会话由 Ekko 在 run 时注入 WORKBENCH_HAND_SCOPE=off（进程级，干净）。
# Hermes 会话的 workbench-control MCP 是常驻共享进程，注入不了 per-run env，
# 只能退一步用这里的「网关瞬时开关」：Ekko 在 run 前把当前目标写进来，
# mcp_server 每次 tools/list 读一次；带 TTL，Ekko 崩了 hand 也不会永久消失。
_HAND_SCOPE_TTL_DEFAULT = 600.0
_hand_scope_state = {"scope": "on", "terminal": None, "expires_at": 0.0}


def _hand_scope_payload() -> dict:
    state = _hand_scope_state
    if state["scope"] != "on" and time.time() > state["expires_at"]:
        state.update({"scope": "on", "terminal": None, "expires_at": 0.0})
    remaining = 0
    if state["scope"] != "on":
        remaining = max(0, int(state["expires_at"] - time.time()))
    return {"scope": state["scope"], "terminal": state["terminal"], "expires_in": remaining}


def _hand_scope_get(handler) -> None:
    try:
        _principal(handler, "workbench:read")
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    handler.send_json(200, _hand_scope_payload())


def _hand_scope_set(handler) -> None:
    try:
        _principal(handler, "workbench:write")
        body = handler.body_json(max_bytes=8 * 1024)
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    except Exception as exc:  # malformed JSON body
        handler.send_error_json(400, f"invalid request body: {exc}")
        return

    scope = str(body.get("scope", "on")).strip().lower()
    if scope not in {"on", "off"}:
        handler.send_error_json(400, "scope must be 'on' or 'off'")
        return
    try:
        ttl = float(body.get("ttl_seconds", _HAND_SCOPE_TTL_DEFAULT))
    except (TypeError, ValueError):
        ttl = _HAND_SCOPE_TTL_DEFAULT
    ttl = min(max(ttl, 30.0), 3600.0)
    terminal = str(body.get("terminal") or "").strip()[:16] or None
    _hand_scope_state.update({
        "scope": scope,
        "terminal": terminal,
        "expires_at": (time.time() + ttl) if scope != "on" else 0.0,
    })
    handler.send_json(200, _hand_scope_payload())


def _manifest(handler) -> None:
    try:
        _principal(handler, "workbench:read")
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    handler.send_json(200, manifest.manifest_payload())


def _audit(handler) -> None:
    from server import db_connect, utc_now  # deferred: avoids an import cycle

    try:
        principal = _principal(handler, "workbench:read")
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    query = urllib.parse.parse_qs(urllib.parse.urlsplit(handler.path).query)
    try:
        limit = int((query.get("limit") or ["20"])[0])
    except ValueError:
        limit = 20
    with db_connect() as conn:
        audit.ensure_table(conn)
        entries = audit.recent(conn, limit)
        pending = audit.undoable_before(conn, principal.get("session_id"), limit)
    handler.send_json(200, {"entries": entries, "undoable": pending, "now": utc_now()})


def _pending(handler) -> None:
    """T2 dry runs waiting for the owner to say yes (or no)."""
    from server import db_connect, utc_now  # deferred: avoids an import cycle

    try:
        _principal(handler, "workbench:read", allow_human_write=True)
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    with db_connect() as conn:
        audit.ensure_table(conn)
        entries = audit.list_pending(conn)
        conn.commit()
    for item in entries:
        spec = manifest.get(item["capability"]) or {}
        item["tier"] = spec.get("tier")
        item["summary"] = spec.get("summary")
    handler.send_json(200, {"pending": entries, "ttl_seconds": audit.PENDING_TTL_SECONDS,
                            "now": utc_now()})


def _reject(handler) -> None:
    """Drop a prepared action without running it; the timeline keeps the record."""
    from server import db_connect, utc_now  # deferred: avoids an import cycle

    try:
        principal = _principal(handler, "workbench:write", allow_human_write=True)
        body = handler.body_json(max_bytes=16 * 1024)
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    except Exception as exc:
        handler.send_error_json(400, f"invalid request body: {exc}")
        return

    receipt = str(body.get("receipt", "")).strip()
    if not receipt:
        handler.send_error_json(400, "receipt is required")
        return
    owner_override = principal.get("source") == "session"
    now = utc_now()
    with db_connect() as conn:
        audit.ensure_table(conn)
        pending = audit.pop_pending(conn, receipt, None if owner_override else principal["actor"])
        if pending is None:
            conn.commit()
            handler.send_error_json(409, "receipt expired, already used, or issued to another actor")
            return
        audit.mark_rejected(conn, receipt, now)
        audit.record(
            conn,
            receipt=audit.new_receipt(),
            ts=now,
            actor=principal["actor"],
            session_id=principal.get("session_id"),
            capability=pending["capability"],
            tier="T2",
            args=pending["args"],
            result={"rejected": True},
            diff=pending.get("diff"),
            undo=None,
            ok=True,
            manifest_version=manifest.MANIFEST_VERSION,
        )
        conn.commit()
    handler.send_json(200, {"ok": True, "rejected": True, "receipt": receipt,
                            "capability": pending["capability"]})


def _invoke(handler) -> None:
    from server import db_connect, utc_now  # deferred: avoids an import cycle

    try:
        principal = _principal(handler, "workbench:read")
        body = handler.body_json(max_bytes=64 * 1024)
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    except Exception as exc:  # malformed JSON body
        handler.send_error_json(400, f"invalid request body: {exc}")
        return

    name = str(body.get("capability", "")).strip()
    spec = manifest.get(name)
    if spec is None:
        handler.send_error_json(404, f"unknown capability: {name or '(empty)'}")
        return
    impl = handlers.HANDLERS.get(name)
    if impl is None:
        handler.send_error_json(501, f"capability not implemented yet: {name}")
        return

    confirm_receipt = str(body.get("confirm_receipt") or "").strip()
    if spec["tier"] == "T2":
        # Destructive calls default to a dry run unless a receipt is handed back.
        dry_run = bool(body.get("dry_run", not confirm_receipt))
    else:
        dry_run = bool(body.get("dry_run", False))

    breaker_key = breaker.key_for(principal.get("actor"), principal.get("session_id"))
    try:
        policy.require_scope(principal, spec["scopes"][0])
        policy.check_rate_limit(principal)
        breaker.check(breaker_key)
        args = policy.validate_args(spec["params"], body.get("args") or {})
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return

    wants_commit = spec["tier"] == "T2" and not dry_run
    if wants_commit:
        if not confirm_receipt:
            handler.send_error_json(
                428,
                "T2 capabilities need a receipt: call with dry_run=true first, "
                "then resend with confirm_receipt.",
            )
            return
        with db_connect() as conn:
            audit.ensure_table(conn)
            pending = audit.pop_pending(conn, confirm_receipt, principal["actor"])
            conn.commit()
        if pending is None:
            handler.send_error_json(409, "receipt expired, already used, or issued to another actor")
            return
        if pending["capability"] != name or pending["args"] != args:
            handler.send_error_json(409, "receipt does not match this capability/arguments")
            return

    ctx = {"conn": None, "actor": principal["actor"], "session_id": principal.get("session_id")}
    receipt = confirm_receipt if wants_commit else audit.new_receipt()
    now = utc_now()
    try:
        with db_connect() as conn:
            audit.ensure_table(conn)
            ctx["conn"] = conn
            outcome = impl(ctx, args, dry_run)
            conn.commit()
            if wants_commit:
                audit.complete(
                    conn, receipt=receipt, ts=now,
                    result=outcome.get("result"), undo=outcome.get("undo"),
                )
            else:
                audit.record(
                    conn,
                    receipt=receipt,
                    ts=now,
                    actor=principal["actor"],
                    session_id=principal.get("session_id"),
                    capability=name,
                    tier=spec["tier"],
                    args=args,
                    result=outcome.get("result"),
                    diff=outcome.get("diff"),
                    undo=outcome.get("undo"),
                    ok=True,
                    manifest_version=manifest.MANIFEST_VERSION,
                )
            if spec["tier"] == "T2" and dry_run:
                audit.stash_pending(
                    conn,
                    receipt,
                    {"actor": principal["actor"], "capability": name, "args": args,
                     "diff": outcome.get("diff")},
                )
            conn.commit()
        breaker.record_success(breaker_key)
    except policy.PolicyError as exc:
        breaker.record_failure(breaker_key)
        handler.send_error_json(exc.status, str(exc))
        return
    except LookupError as exc:
        breaker.record_failure(breaker_key)
        handler.send_error_json(404, str(exc))
        return
    except (ValueError, TypeError) as exc:
        breaker.record_failure(breaker_key)
        handler.send_error_json(400, str(exc))
        return
    except Exception as exc:  # pragma: no cover - last resort
        breaker.record_failure(breaker_key)
        handler.send_error_json(500, f"capability failed: {exc}")
        return

    if spec["tier"] == "T2" and dry_run:
        handler.send_json(
            200,
            {
                "ok": True,
                "dry_run": True,
                "receipt": receipt,
                "capability": name,
                "diff": outcome.get("diff"),
                "result": outcome.get("result"),
                "next": "resend the same call with confirm_receipt to apply",
            },
        )
        return

    handler.send_json(
        200,
        {
            "ok": True,
            "dry_run": False,
            "receipt": receipt,
            "capability": name,
            "result": outcome.get("result"),
            "diff": outcome.get("diff"),
            "undoable": outcome.get("undo") is not None,
            "manifest_version": manifest.MANIFEST_VERSION,
        },
    )


def _apply(handler) -> None:
    """Execute a stashed dry-run: the receipt alone carries capability + args.

    Reachable as ``/api/control/apply`` (agent) and ``/api/control/confirm``
    (owner's browser). A browser confirmation takes over the receipt an agent
    prepared, which is the whole point of the T2 two-step.
    """
    from server import db_connect, utc_now  # deferred: avoids an import cycle

    try:
        principal = _principal(handler, "workbench:write", allow_human_write=True)
        body = handler.body_json(max_bytes=16 * 1024)
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    except Exception as exc:
        handler.send_error_json(400, f"invalid request body: {exc}")
        return

    receipt = str(body.get("receipt", "")).strip()
    if not receipt:
        handler.send_error_json(400, "receipt is required")
        return
    owner_override = principal.get("source") == "session"
    with db_connect() as conn:
        audit.ensure_table(conn)
        pending = audit.pop_pending(
            conn, receipt, None if owner_override else principal["actor"]
        )
        conn.commit()
    if pending is None:
        handler.send_error_json(409, "receipt expired, already used, or issued to another actor")
        return
    spec = manifest.get(pending["capability"])
    impl = handlers.HANDLERS.get(pending["capability"])
    if spec is None or impl is None:
        handler.send_error_json(410, "capability no longer available")
        return

    now = utc_now()
    ctx = {"conn": None, "actor": principal["actor"], "session_id": principal.get("session_id")}
    try:
        with db_connect() as conn:
            audit.ensure_table(conn)
            ctx["conn"] = conn
            outcome = impl(ctx, pending["args"], False)
            audit.complete(
                conn, receipt=receipt, ts=now,
                result=outcome.get("result"), undo=outcome.get("undo"),
            )
            conn.commit()
    except LookupError as exc:
        handler.send_error_json(404, str(exc))
        return
    except (ValueError, TypeError) as exc:
        handler.send_error_json(400, str(exc))
        return
    except Exception as exc:  # pragma: no cover
        handler.send_error_json(500, f"apply failed: {exc}")
        return

    handler.send_json(
        200,
        {
            "ok": True,
            "applied": True,
            "receipt": receipt,
            "capability": pending["capability"],
            "result": outcome.get("result"),
            "undoable": outcome.get("undo") is not None,
        },
    )


def _undo(handler) -> None:
    from server import db_connect, utc_now  # deferred: avoids an import cycle

    try:
        principal = _principal(handler, "workbench:read", allow_human_write=True)
        body = handler.body_json(max_bytes=16 * 1024)
    except policy.PolicyError as exc:
        handler.send_error_json(exc.status, str(exc))
        return
    except Exception as exc:
        handler.send_error_json(400, f"invalid request body: {exc}")
        return

    receipt = str(body.get("receipt", "")).strip()
    if not receipt:
        handler.send_error_json(400, "receipt is required")
        return
    now = utc_now()
    try:
        with db_connect() as conn:
            audit.ensure_table(conn)
            row = audit.fetch(conn, receipt)
            if row is None:
                handler.send_error_json(404, "receipt not found")
                return
            if row.get("undone_at"):
                handler.send_error_json(409, "already undone")
                return
            payload = handlers.load_undo(row)
            if not payload:
                handler.send_error_json(409, "this call is not undoable")
                return
            result = handlers.apply_undo(conn, payload)
            audit.mark_undone(conn, receipt, now)
            audit.record(
                conn,
                receipt=audit.new_receipt(),
                ts=now,
                actor=principal["actor"],
                session_id=principal.get("session_id"),
                capability="workbench.undo",
                tier="T1",
                args={"receipt": receipt},
                result=result,
                diff=payload,
                undo=None,
                ok=True,
                manifest_version=manifest.MANIFEST_VERSION,
            )
            conn.commit()
    except LookupError as exc:
        handler.send_error_json(404, str(exc))
        return
    except (ValueError, TypeError, json.JSONDecodeError) as exc:
        handler.send_error_json(400, str(exc))
        return
    except Exception as exc:  # pragma: no cover
        handler.send_error_json(500, f"undo failed: {exc}")
        return
    handler.send_json(200, {"ok": True, "undone": receipt, "result": result})