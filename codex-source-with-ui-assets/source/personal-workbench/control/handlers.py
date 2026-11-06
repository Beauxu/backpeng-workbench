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

from control import audit, body, events, manifest
from services import tasks as tasks_service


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
    rows, total = tasks_service.list_tasks(
        ctx["conn"],
        identity_id=args.get("identity_id"),
        done=args.get("done"),
        limit=args.get("limit", tasks_service.DEFAULT_LIMIT),
    )
    return {
        "result": {"tasks": rows, "total": total},
        "diff": None,
        "undo": None,
    }


# ----------------------------------------------------------------- write side
def create_task(ctx, args, dry_run):
    conn = ctx["conn"]
    title = tasks_service.clean_title(args["title"])
    due_at = tasks_service.clean_due_at(args.get("due_at") or "")
    identity_id = args.get("identity_id")
    if identity_id:
        identity_id = tasks_service.resolve_identity(conn, identity_id)
    else:
        identity_id = tasks_service.default_identity(conn)

    if dry_run:
        return {
            "result": {"would_create": {"identity_id": identity_id, "title": title, "due_at": due_at}},
            "diff": {"create": {"table": "tasks", "identity_id": identity_id, "title": title, "due_at": due_at}},
            "undo": None,
        }

    task = tasks_service.create(
        conn,
        identity_id=identity_id,
        title=title,
        due_at=due_at,
        source="agent",
        actor=ctx.get("session_id") or ctx.get("actor"),
    )
    return {
        "result": {"task": task},
        "diff": {"create": {"table": "tasks", "row": task}},
        "undo": {"op": "delete_task_row", "id": task["id"]},
    }


def update_task(ctx, args, dry_run):
    conn = ctx["conn"]
    task_id = int(args["task_id"])
    before = tasks_service.get(conn, task_id)
    if before is None:
        raise LookupError("task not found")

    changes: dict = {}
    if args.get("title") is not None:
        changes["title"] = tasks_service.clean_title(args["title"])
    if args.get("due_at") is not None:
        changes["due_at"] = tasks_service.clean_due_at(args["due_at"])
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

    result = tasks_service.update(
        conn,
        task_id,
        changes,
        source="agent",
        actor=ctx.get("session_id") or ctx.get("actor"),
    )
    return {
        "result": {"task": result["task"], "changed": result["changed"]},
        "diff": diff,
        "undo": {"op": "restore_task_fields", "id": task_id, "fields": result["before"]},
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
    task = tasks_service.get(conn, task_id)
    if task is None:
        raise LookupError("task not found")
    diff = {"delete": {"table": "tasks", "row": task}}
    if dry_run:
        return {"result": {"would_delete": task}, "diff": diff, "undo": None}
    tasks_service.delete(
        conn,
        task_id,
        source="agent",
        actor=ctx.get("session_id") or ctx.get("actor"),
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