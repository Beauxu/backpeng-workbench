"""Capability implementations.

Each handler is intent-shaped and talks to the same tables the UI uses. The
contract for every handler:

    handler(ctx, args, dry_run) -> {"result": dict, "diff": dict | None,
                                    "undo": dict | None}

``dry_run`` must never mutate. Any handler that can mutate has to return an
``undo`` payload so the call is reversible and shows up in the timeline.
"""
from __future__ import annotations

import json
from datetime import datetime

from control import audit, body, events, manifest


def _row_to_dict(row) -> dict:
    return dict(row) if row is not None else {}


def _iso_now() -> str:
    from server import utc_now  # deferred import

    return utc_now()


# ------------------------------------------------------------------ read side
def search_capabilities(ctx, args, dry_run):
    matches = manifest.search(args.get("query") or "")
    return {"result": {"capabilities": matches, "manifest_version": manifest.MANIFEST_VERSION}, "diff": None, "undo": None}


def get_context(ctx, args, dry_run):
    from server import discover_modules  # deferred import

    conn = ctx["conn"]
    limit = int(args.get("task_limit", 10))
    identities = [
        _row_to_dict(row)
        for row in conn.execute(
            "SELECT id,name,description,color,weekly_goal,module_id FROM identities ORDER BY id"
        ).fetchall()
    ]
    open_tasks = [
        _row_to_dict(row)
        for row in conn.execute(
            "SELECT id,identity_id,title,due_at,done FROM tasks WHERE done=0 "
            "ORDER BY (due_at = '') , due_at, id LIMIT ?",
            (limit,),
        ).fetchall()
    ]
    counts = dict(
        conn.execute(
            "SELECT done, COUNT(*) FROM tasks GROUP BY done"
        ).fetchall()
    )
    settings = {
        row["key"]: row["value"]
        for row in conn.execute("SELECT key,value FROM app_settings ORDER BY key").fetchall()
    }
    from control import presence  # in-process hint; never blocks

    sessions = presence.snapshot()
    return {
        "result": {
            "now": _iso_now(),
            "presence": {
                "present": any(item.get("active") for item in sessions),
                "sessions": sessions,
            },
            "identities": identities,
            "open_tasks": open_tasks,
            "task_counts": {"open": int(counts.get(0, 0)), "done": int(counts.get(1, 0))},
            "modules": discover_modules(),
            "settings": settings,
            # Cursor for get_events: pass it back as since_id to see what changed
            # after this snapshot.
            "latest_event_id": events.latest_id(conn),
            "body_summary": body.summary(body.snapshot(conn)),
        },
        "diff": None,
        "undo": None,
    }


def get_presence(ctx, args, dry_run):
    from control import presence

    sessions = presence.snapshot()
    return {
        "result": {
            "present": any(item.get("active") for item in sessions),
            "sessions": sessions,
            "ttl_seconds": presence.TTL_SECONDS,
            "idle_active_seconds": presence.IDLE_ACTIVE_SECONDS,
        },
        "diff": None,
        "undo": None,
    }


def get_body(ctx, args, dry_run):
    """The durable shape of this workbench: what it is, not what it is doing."""
    snapshot = body.snapshot(ctx["conn"])
    return {
        "result": {**snapshot, "summary": body.summary(snapshot)},
        "diff": None,
        "undo": None,
    }


def get_events(ctx, args, dry_run):
    """What changed since the caller last looked — including the owner's own edits."""
    conn = ctx["conn"]
    since_id = int(args.get("since_id") or 0)
    limit = int(args.get("limit") or 50)
    kinds = args.get("kinds")
    if isinstance(kinds, str):
        kinds = [item.strip() for item in kinds.split(",") if item.strip()]
    page = events.list_since(conn, since_id=since_id, limit=limit, kinds=kinds)
    return {
        "result": {
            **page,
            "latest_id": events.latest_id(conn),
            "since_id": since_id,
        },
        "diff": None,
        "undo": None,
    }


def list_modules(ctx, args, dry_run):
    from server import discover_modules  # deferred import

    return {"result": {"modules": discover_modules()}, "diff": None, "undo": None}


def list_identities(ctx, args, dry_run):
    rows = ctx["conn"].execute(
        "SELECT id,name,description,color,weekly_goal,module_id FROM identities ORDER BY id"
    ).fetchall()
    return {"result": {"identities": [_row_to_dict(row) for row in rows]}, "diff": None, "undo": None}


def list_tasks(ctx, args, dry_run):
    conn = ctx["conn"]
    clauses, params = [], []
    if args.get("identity_id"):
        clauses.append("identity_id = ?")
        params.append(int(args["identity_id"]))
    if args.get("done") is not None:
        clauses.append("done = ?")
        params.append(1 if args["done"] else 0)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    limit = int(args.get("limit", 50))
    rows = conn.execute(
        f"SELECT id,identity_id,title,due_at,done,created_at,updated_at FROM tasks{where} "
        # Newest first inside a due-date bucket: a freshly created task with no
        # due date used to sort last and fall outside the LIMIT window.
        f"ORDER BY done, (due_at = ''), due_at, id DESC LIMIT ?",
        (*params, limit),
    ).fetchall()
    total = conn.execute(f"SELECT COUNT(*) FROM tasks{where}", tuple(params)).fetchone()[0]
    return {
        "result": {"tasks": [_row_to_dict(row) for row in rows], "total": int(total)},
        "diff": None,
        "undo": None,
    }


# ----------------------------------------------------------------- write side
def create_task(ctx, args, dry_run):
    conn = ctx["conn"]
    title = args["title"].strip()
    if not title:
        raise ValueError("title must not be empty")
    due_at = str(args.get("due_at") or "").strip()
    if due_at:
        datetime.fromisoformat(due_at)  # ValueError bubbles up as 400
    identity_id = args.get("identity_id")
    if identity_id:
        if not conn.execute("SELECT 1 FROM identities WHERE id=?", (int(identity_id),)).fetchone():
            raise LookupError("identity not found")
        identity_id = int(identity_id)
    else:
        # Prefer the identity the user last filed a task under; falling back to
        # "first identity" dumped AI-created tasks into 学习者 while the human
        # was working in 工作者.
        row = conn.execute(
            "SELECT identity_id FROM tasks ORDER BY created_at DESC, id DESC LIMIT 1"
        ).fetchone()
        if row is None:
            row = conn.execute("SELECT id AS identity_id FROM identities ORDER BY id LIMIT 1").fetchone()
        if row is None:
            raise LookupError("no identity exists yet")
        identity_id = int(row["identity_id"])

    if dry_run:
        return {
            "result": {"would_create": {"identity_id": identity_id, "title": title, "due_at": due_at}},
            "diff": {"create": {"table": "tasks", "identity_id": identity_id, "title": title, "due_at": due_at}},
            "undo": None,
        }

    now = _iso_now()
    cur = conn.execute(
        "INSERT INTO tasks(identity_id,title,due_at,done,created_at,updated_at) VALUES(?,?,?,0,?,?)",
        (identity_id, title, due_at, now, now),
    )
    row = conn.execute(
        "SELECT id,identity_id,title,due_at,done FROM tasks WHERE id=?", (cur.lastrowid,)
    ).fetchone()
    task = _row_to_dict(row)
    events.record(
        conn,
        events.KIND_TASK_CREATED,
        ts=now,
        entity="task",
        entity_id=task["id"],
        source="agent",
        actor=ctx.get("session_id") or ctx.get("actor"),
        payload={"title": task["title"], "identity_id": task["identity_id"], "due_at": task["due_at"]},
    )
    return {
        "result": {"task": task},
        "diff": {"create": {"table": "tasks", "row": task}},
        "undo": {"op": "delete_task_row", "id": task["id"]},
    }


def update_task(ctx, args, dry_run):
    conn = ctx["conn"]
    task_id = int(args["task_id"])
    before = conn.execute(
        "SELECT id,identity_id,title,due_at,done FROM tasks WHERE id=?", (task_id,)
    ).fetchone()
    if before is None:
        raise LookupError("task not found")
    before = dict(before)

    changes: dict = {}
    if args.get("title") is not None:
        title = args["title"].strip()
        if not title:
            raise ValueError("title must not be empty")
        changes["title"] = title
    if args.get("due_at") is not None:
        due = str(args["due_at"]).strip()
        if due:
            datetime.fromisoformat(due)
        changes["due_at"] = due
    if args.get("done") is not None:
        changes["done"] = 1 if args["done"] else 0
    if not changes:
        raise ValueError("nothing to update")

    diff = {
        "before": {key: before[key] for key in changes},
        "after": changes,
    }
    if dry_run:
        return {"result": {"would_update": {"id": task_id, **changes}}, "diff": diff, "undo": None}

    assignments = ",".join(f"{key}=?" for key in changes)
    conn.execute(
        f"UPDATE tasks SET {assignments}, updated_at=? WHERE id=?",
        (*changes.values(), _iso_now(), task_id),
    )
    after = conn.execute(
        "SELECT id,identity_id,title,due_at,done FROM tasks WHERE id=?", (task_id,)
    ).fetchone()
    events.record(
        conn,
        events.KIND_TASK_UPDATED,
        ts=_iso_now(),
        entity="task",
        entity_id=task_id,
        source="agent",
        actor=ctx.get("session_id") or ctx.get("actor"),
        payload={"changed": sorted(changes), "after": changes},
    )
    return {
        "result": {"task": _row_to_dict(after), "changed": sorted(changes)},
        "diff": diff,
        "undo": {
            "op": "restore_task_fields",
            "id": task_id,
            "fields": {key: before[key] for key in changes},
        },
    }


def notify_user(ctx, args, dry_run):
    from server import publish_notification  # deferred import
    from control import presence

    present = presence.is_present()
    title = args["title"].strip()
    body = str(args.get("body") or "").strip()
    url = str(args.get("url") or "/")
    if dry_run:
        return {
            "result": {"would_notify": {"title": title, "body": body}, "user_present": present},
            "diff": {"create": {"table": "notifications", "title": title, "body": body}},
            "undo": None,
        }
    notification = publish_notification(
        title=title,
        body=body,
        event_type="agent",
        url=url,
        payload={"source": "control-plane", "session": ctx.get("session_id")},
        event_key=None,
    )
    notification_id = (notification or {}).get("id")
    return {
        "result": {"notification": notification, "user_present": present},
        "diff": {"create": {"table": "notifications", "id": notification_id, "title": title}},
        "undo": {"op": "delete_notification", "id": notification_id} if notification_id else None,
    }


def delete_task(ctx, args, dry_run):
    conn = ctx["conn"]
    task_id = int(args["task_id"])
    row = conn.execute(
        "SELECT id,identity_id,title,due_at,done,created_at,updated_at FROM tasks WHERE id=?",
        (task_id,),
    ).fetchone()
    if row is None:
        raise LookupError("task not found")
    task = _row_to_dict(row)
    diff = {"delete": {"table": "tasks", "row": task}}
    if dry_run:
        return {"result": {"would_delete": task}, "diff": diff, "undo": None}
    conn.execute("DELETE FROM tasks WHERE id=?", (task_id,))
    events.record(
        conn,
        events.KIND_TASK_DELETED,
        ts=_iso_now(),
        entity="task",
        entity_id=task_id,
        source="agent",
        actor=ctx.get("session_id") or ctx.get("actor"),
        payload={"title": task.get("title")},
    )
    return {
        "result": {"deleted": task},
        "diff": diff,
        "undo": {"op": "restore_task", "row": task},
    }


HANDLERS = {
    "workbench.search_capabilities": search_capabilities,
    "workbench.get_context": get_context,
    "workbench.get_presence": get_presence,
    "workbench.get_body": get_body,
    "workbench.get_events": get_events,
    "workbench.list_modules": list_modules,
    "workbench.list_identities": list_identities,
    "workbench.list_tasks": list_tasks,
    "workbench.create_task": create_task,
    "workbench.update_task": update_task,
    "workbench.notify_user": notify_user,
    "workbench.delete_task": delete_task,
}


def apply_undo(conn, payload: dict) -> dict:
    op = payload.get("op")

    def _note(kind, entity_id, extra=None):
        events.record(
            conn,
            kind,
            ts=_iso_now(),
            entity="task" if kind.startswith("task.") else "notification",
            entity_id=entity_id,
            source="undo",
            payload={"undo_op": op, **(extra or {})},
        )

    if op == "delete_task_row":
        _note(events.KIND_TASK_DELETED, int(payload["id"]))
        conn.execute("DELETE FROM tasks WHERE id=?", (int(payload["id"]),))
        return {"op": op, "affected": 1}
    if op == "restore_task_fields":
        fields = payload["fields"]
        assignments = ",".join(f"{key}=?" for key in fields)
        conn.execute(
            f"UPDATE tasks SET {assignments}, updated_at=? WHERE id=?",
            (*fields.values(), _iso_now(), int(payload["id"])),
        )
        _note(events.KIND_TASK_UPDATED, int(payload["id"]), {"changed": sorted(fields)})
        return {"op": op, "affected": 1}
    if op == "restore_task":
        row = payload["row"]
        _note(events.KIND_TASK_CREATED, int(row["id"]), {"title": row.get("title")})
        conn.execute(
            "INSERT INTO tasks(id,identity_id,title,due_at,done,created_at,updated_at) "
            "VALUES(?,?,?,?,?,?,?)",
            (
                int(row["id"]),
                int(row["identity_id"]),
                row["title"],
                row.get("due_at") or "",
                int(row.get("done") or 0),
                row.get("created_at") or _iso_now(),
                row.get("updated_at") or _iso_now(),
            ),
        )
        return {"op": op, "restored_id": int(row["id"])}
    if op == "delete_notification":
        conn.execute("DELETE FROM notifications WHERE id=?", (int(payload["id"]),))
        return {"op": op, "affected": 1}
    raise ValueError(f"unknown undo op: {op}")


def load_undo(row: dict) -> dict:
    raw = row.get("undo_json")
    return json.loads(raw) if raw else {}