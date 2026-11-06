"""Event journal: what changed in the workbench, in order.

The audit table answers "what did the AI do"; this one answers "what happened",
including the changes the owner made by hand in the UI. Agents read it to catch
up instead of re-reading the whole workspace every turn.

Rows are append-only and cheap; nothing here blocks a request.
"""
from __future__ import annotations

import json

SESSION_TABLE = "control_events"
KIND_TASK_CREATED = "task.created"
KIND_TASK_UPDATED = "task.updated"
KIND_TASK_DELETED = "task.deleted"
KIND_NOTIFICATION = "notification.sent"
KIND_IDENTITY_CREATED = "identity.created"

_KEEP_ROWS = 5000


def ensure_table(conn) -> None:
    conn.execute(
        f"CREATE TABLE IF NOT EXISTS {SESSION_TABLE} ("
        "id INTEGER PRIMARY KEY AUTOINCREMENT,"
        "ts TEXT NOT NULL,"
        "kind TEXT NOT NULL,"
        "entity TEXT,"
        "entity_id TEXT,"
        "source TEXT NOT NULL,"
        "actor TEXT,"
        "payload_json TEXT)"
    )
    conn.execute(
        f"CREATE INDEX IF NOT EXISTS idx_control_events_kind ON {SESSION_TABLE}(kind, id)"
    )


def record(conn, kind, *, ts, entity=None, entity_id=None, source="ui", actor=None, payload=None) -> int:
    """Append one event. Trims the tail so the journal cannot grow forever."""
    ensure_table(conn)
    payload_json = None
    if payload is not None:
        try:
            payload_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
        except (TypeError, ValueError):
            payload_json = json.dumps({"note": "unserialisable payload"}, ensure_ascii=False)
    cursor = conn.execute(
        f"INSERT INTO {SESSION_TABLE}(ts,kind,entity,entity_id,source,actor,payload_json) "
        "VALUES(?,?,?,?,?,?,?)",
        (ts, str(kind)[:60], entity, None if entity_id is None else str(entity_id), source, actor, payload_json),
    )
    if cursor.lastrowid % 200 == 0:
        conn.execute(
            f"DELETE FROM {SESSION_TABLE} WHERE id <= (SELECT MAX(id) - ? FROM {SESSION_TABLE})",
            (_KEEP_ROWS,),
        )
    return cursor.lastrowid


def list_since(conn, since_id: int = 0, limit: int = 50, kinds=None) -> dict:
    """Events after `since_id`, oldest first. `next_since` is the new cursor."""
    ensure_table(conn)
    limit = max(1, min(200, int(limit)))
    sql = f"SELECT id,ts,kind,entity,entity_id,source,actor,payload_json FROM {SESSION_TABLE} WHERE id > ?"
    params: list = [max(0, int(since_id))]
    if kinds:
        prefixes = [str(kind)[:60] for kind in kinds if isinstance(kind, str) and kind]
        if prefixes:
            sql += " AND (" + " OR ".join("kind LIKE ?" for _ in prefixes) + ")"
            params.extend(f"{prefix}%" for prefix in prefixes)
    sql += " ORDER BY id LIMIT ?"
    params.append(limit + 1)
    rows = conn.execute(sql, params).fetchall()

    has_more = len(rows) > limit
    rows = rows[:limit]
    events = []
    for row in rows:
        item = dict(row)
        raw = item.pop("payload_json", None)
        try:
            item["payload"] = json.loads(raw) if raw else None
        except ValueError:
            item["payload"] = None
        events.append(item)
    next_since = events[-1]["id"] if events else max(0, int(since_id))
    return {"events": events, "next_since": next_since, "has_more": has_more}


def latest_id(conn) -> int:
    ensure_table(conn)
    row = conn.execute(f"SELECT MAX(id) AS id FROM {SESSION_TABLE}").fetchone()
    return int(row["id"] or 0)