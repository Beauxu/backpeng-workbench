"""Task read/write logic shared by the UI routes and the capability handlers.

Before this module existed the two callers each had their own copy: the UI
rejected titles longer than 120 chars, the agent did not; the UI never wrote a
`task.deleted` event, the agent did. Everything user-visible about a task now
lives here.
"""
from __future__ import annotations

from datetime import datetime, timezone

from control import events

TITLE_MAX = 120
DEFAULT_LIMIT = 50
LIMIT_MAX = 200
COLUMNS = "id,identity_id,title,due_at,done,created_at,updated_at"
EDITABLE = ("title", "due_at", "done", "identity_id")


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def clean_title(value) -> str:
    title = str(value if value is not None else "").strip()
    if not title:
        raise ValueError("Task title is required.")
    if len(title) > TITLE_MAX:
        raise ValueError(f"Task title must be 1–{TITLE_MAX} characters.")
    return title


def clean_due_at(value) -> str:
    due_at = str(value if value is not None else "").strip()
    if due_at:
        try:
            datetime.fromisoformat(due_at)
        except ValueError:
            raise ValueError("Enter a valid date and time.") from None
    return due_at


def resolve_identity(conn, identity_id) -> int:
    """Validate that the identity exists; raises LookupError when it does not."""
    try:
        identity_id = int(identity_id)
    except (TypeError, ValueError):
        raise ValueError("Choose an identity.") from None
    if not conn.execute("SELECT 1 FROM identities WHERE id=?", (identity_id,)).fetchone():
        raise LookupError("Identity not found.")
    return identity_id


def default_identity(conn) -> int:
    """The identity the user most recently filed a task under, else the first one.

    Picking "first identity" alone dumped AI-created tasks into 学习者 while the
    human was working in 工作者.
    """
    row = conn.execute(
        "SELECT identity_id FROM tasks ORDER BY created_at DESC, id DESC LIMIT 1"
    ).fetchone()
    if row is None:
        row = conn.execute("SELECT id AS identity_id FROM identities ORDER BY id LIMIT 1").fetchone()
    if row is None:
        raise LookupError("No identity exists yet.")
    return int(row["identity_id"])


def get(conn, task_id: int) -> dict | None:
    row = conn.execute(f"SELECT {COLUMNS} FROM tasks WHERE id=?", (int(task_id),)).fetchone()
    return dict(row) if row else None


def list_tasks(conn, *, identity_id=None, done=None, limit=DEFAULT_LIMIT):
    """Filtered listing for agents: newest-first inside a due-date bucket."""
    clauses, params = [], []
    if identity_id:
        clauses.append("identity_id = ?")
        params.append(int(identity_id))
    if done is not None:
        clauses.append("done = ?")
        params.append(1 if done else 0)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    limit = max(1, min(int(limit or DEFAULT_LIMIT), LIMIT_MAX))
    rows = conn.execute(
        f"SELECT {COLUMNS} FROM tasks{where} "
        # A freshly created task with no due date used to sort last and fall
        # outside the LIMIT window.
        "ORDER BY done, (due_at = ''), due_at, id DESC LIMIT ?",
        (*params, limit),
    ).fetchall()
    total = conn.execute(f"SELECT COUNT(*) FROM tasks{where}", tuple(params)).fetchone()[0]
    return [dict(row) for row in rows], int(total)


def create(conn, *, identity_id, title, due_at="", source="ui", actor="owner", ts=None) -> dict:
    identity_id = resolve_identity(conn, identity_id)
    title = clean_title(title)
    due_at = clean_due_at(due_at)
    now = ts or utc_now()
    cur = conn.execute(
        "INSERT INTO tasks(identity_id,title,due_at,done,created_at,updated_at) VALUES(?,?,?,0,?,?)",
        (identity_id, title, due_at, now, now),
    )
    task = get(conn, cur.lastrowid)
    events.record(
        conn,
        events.KIND_TASK_CREATED,
        ts=now,
        entity="task",
        entity_id=task["id"],
        source=source,
        actor=actor,
        payload={"title": task["title"], "identity_id": task["identity_id"], "due_at": task["due_at"]},
    )
    return task


def update(conn, task_id: int, changes: dict, *, source="ui", actor="owner", ts=None) -> dict:
    """Apply an edit. Returns {"task", "before", "changed"}.

    `before` carries only the fields that changed, which is exactly what the
    undo path needs to restore them.
    """
    before = get(conn, task_id)
    if before is None:
        raise LookupError("Task not found.")

    clean: dict = {}
    if changes.get("title") is not None:
        clean["title"] = clean_title(changes["title"])
    if changes.get("due_at") is not None:
        clean["due_at"] = clean_due_at(changes["due_at"])
    if changes.get("done") is not None:
        clean["done"] = 1 if changes["done"] else 0
    # Moving a task between identities. Validated here so the UI can offer a
    # one-click "move to identity" action from the task row.
    if changes.get("identity_id") is not None:
        clean["identity_id"] = resolve_identity(conn, changes["identity_id"])
    if not clean:
        raise ValueError("No editable fields supplied.")

    now = ts or utc_now()
    assignments = ",".join(f"{key}=?" for key in clean)
    conn.execute(
        f"UPDATE tasks SET {assignments}, updated_at=? WHERE id=?",
        (*clean.values(), now, task_id),
    )
    changed = sorted(clean)
    events.record(
        conn,
        events.KIND_TASK_UPDATED,
        ts=now,
        entity="task",
        entity_id=int(task_id),
        source=source,
        actor=actor,
        payload={"changed": changed, "after": dict(clean)},
    )
    return {
        "task": get(conn, task_id),
        "changed": changed,
        "before": {key: before[key] for key in changed},
    }


def delete(conn, task_id: int, *, source="ui", actor="owner", ts=None) -> dict:
    task = get(conn, task_id)
    if task is None:
        raise LookupError("Task not found.")
    conn.execute("DELETE FROM tasks WHERE id=?", (int(task_id),))
    events.record(
        conn,
        events.KIND_TASK_DELETED,
        ts=ts or utc_now(),
        entity="task",
        entity_id=int(task_id),
        source=source,
        actor=actor,
        payload={"title": task.get("title")},
    )
    return task