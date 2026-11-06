"""Audit trail, undo payloads and dry-run receipts for capability calls.

Every mutation leaves a row here, including the inverse operation needed to undo
it. The same table is what the workbench UI renders as the "AI 动作时间线".
"""
from __future__ import annotations

import json
import secrets
import time

PENDING_TTL_SECONDS = 600

SCHEMA = """
CREATE TABLE IF NOT EXISTS control_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt TEXT NOT NULL UNIQUE,
    ts TEXT NOT NULL,
    actor TEXT NOT NULL,
    session_id TEXT,
    capability TEXT NOT NULL,
    tier TEXT NOT NULL,
    args_json TEXT NOT NULL,
    result_json TEXT,
    diff_json TEXT,
    undo_json TEXT,
    undone_at TEXT,
    ok INTEGER NOT NULL DEFAULT 1,
    error TEXT,
    manifest_version TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_control_audit_ts ON control_audit(ts DESC);
CREATE INDEX IF NOT EXISTS idx_control_audit_actor ON control_audit(actor, ts DESC);
CREATE TABLE IF NOT EXISTS control_pending (
    receipt TEXT PRIMARY KEY,
    actor TEXT NOT NULL,
    capability TEXT NOT NULL,
    args_json TEXT NOT NULL,
    diff_json TEXT,
    expires_at REAL NOT NULL
);
"""


def ensure_table(conn) -> None:
    conn.executescript(SCHEMA)


def new_receipt() -> str:
    return "rcpt_" + secrets.token_hex(8)


def record(conn, *, receipt: str, ts: str, actor: str, session_id: str | None,
           capability: str, tier: str, args: dict, result: dict | None = None,
           diff: dict | None = None, undo: dict | None = None, ok: bool = True,
           error: str | None = None, manifest_version: str) -> None:
    conn.execute(
        "INSERT INTO control_audit(receipt,ts,actor,session_id,capability,tier,args_json,"
        "result_json,diff_json,undo_json,ok,error,manifest_version) "
        "VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (
            receipt,
            ts,
            actor,
            session_id,
            capability,
            tier,
            json.dumps(args, ensure_ascii=False),
            json.dumps(result, ensure_ascii=False) if result is not None else None,
            json.dumps(diff, ensure_ascii=False) if diff is not None else None,
            json.dumps(undo, ensure_ascii=False) if undo is not None else None,
            1 if ok else 0,
            error,
            manifest_version,
        ),
    )


def complete(conn, *, receipt: str, ts: str, result: dict | None, undo: dict | None) -> None:
    """Turn a dry-run row into the executed one (keeping a single timeline entry)."""
    conn.execute(
        "UPDATE control_audit SET ts=?, result_json=?, undo_json=?, ok=1 "
        "WHERE receipt=?",
        (
            ts,
            json.dumps(result, ensure_ascii=False) if result is not None else None,
            json.dumps(undo, ensure_ascii=False) if undo is not None else None,
            receipt,
        ),
    )


def recent(conn, limit: int = 20) -> list[dict]:
    rows = conn.execute(
        "SELECT receipt,ts,actor,session_id,capability,tier,args_json,result_json,diff_json,"
        "undo_json,undone_at,ok,error FROM control_audit ORDER BY id DESC LIMIT ?",
        (max(1, min(200, limit)),),
    ).fetchall()
    out = []
    for row in rows:
        item = dict(row)
        inventory = item.pop("undo_json", None)
        for key in ("args_json", "result_json", "diff_json"):
            raw = item.pop(key, None)
            item[key[:-5]] = json.loads(raw) if raw else None
        # A receipt you can still reverse: it wrote something and nobody undid it yet.
        item["undoable"] = inventory is not None and not item["undone_at"]
        out.append(item)
    return out


def undoable_before(conn, session_id: str | None, limit: int = 20) -> list[dict]:
    clause = "undone_at IS NULL AND undo_json IS NOT NULL"
    params: list = []
    if session_id:
        clause += " AND (session_id = ? OR session_id IS NULL)"
        params.append(session_id)
    rows = conn.execute(
        f"SELECT receipt,ts,capability,tier,args_json,undo_json FROM control_audit "
        f"WHERE {clause} ORDER BY id DESC LIMIT ?",
        (*params, max(1, min(100, limit))),
    ).fetchall()
    return [dict(row) for row in rows]


def fetch(conn, receipt: str) -> dict | None:
    row = conn.execute(
        "SELECT * FROM control_audit WHERE receipt = ?", (receipt,)
    ).fetchone()
    return dict(row) if row else None


def mark_rejected(conn, receipt: str, ts: str) -> bool:
    """Close a dry-run row as rejected: nothing ran, nothing can be undone."""
    cur = conn.execute(
        "UPDATE control_audit SET result_json = ?, undo_json = NULL, ts = ? WHERE receipt = ?",
        (json.dumps({"rejected": True}, ensure_ascii=False), ts, receipt),
    )
    return bool(cur.rowcount)


def mark_undone(conn, receipt: str, ts: str) -> bool:
    cur = conn.execute(
        "UPDATE control_audit SET undone_at = ? WHERE receipt = ? AND undone_at IS NULL",
        (ts, receipt),
    )
    return bool(cur.rowcount)


# --------------------------------------------------------------- dry-run store
def stash_pending(conn, receipt: str, payload: dict) -> None:
    """Persist a dry-run so a T2 confirmation survives a server restart."""
    now = time.time()
    conn.execute("DELETE FROM control_pending WHERE expires_at < ?", (now,))
    conn.execute(
        "INSERT OR REPLACE INTO control_pending(receipt,actor,capability,args_json,diff_json,expires_at) "
        "VALUES(?,?,?,?,?,?)",
        (
            receipt,
            payload["actor"],
            payload["capability"],
            json.dumps(payload["args"], ensure_ascii=False),
            json.dumps(payload.get("diff"), ensure_ascii=False) if payload.get("diff") is not None else None,
            now + PENDING_TTL_SECONDS,
        ),
    )


def list_pending(conn, now: float | None = None) -> list[dict]:
    """Receipts waiting for a human decision (T2 dry runs), newest expiry last."""
    now = time.time() if now is None else now
    conn.execute("DELETE FROM control_pending WHERE expires_at < ?", (now,))
    rows = conn.execute(
        "SELECT receipt,actor,capability,args_json,diff_json,expires_at "
        "FROM control_pending ORDER BY expires_at"
    ).fetchall()
    out = []
    for row in rows:
        item = dict(row)
        item["args"] = json.loads(item.pop("args_json"))
        raw_diff = item.pop("diff_json")
        item["diff"] = json.loads(raw_diff) if raw_diff else None
        item["expires_in"] = max(0, int(item["expires_at"] - now))
        out.append(item)
    return out


def pop_pending(conn, receipt: str, actor: str | None = None) -> dict | None:
    """Consume a receipt exactly once; expired or foreign receipts are rejected.

    ``actor=None`` means "whoever holds the receipt may consume it", which is
    how the owner's browser confirms an action an agent prepared.
    """
    row = conn.execute(
        "SELECT receipt,actor,capability,args_json,diff_json,expires_at FROM control_pending WHERE receipt = ?",
        (receipt,),
    ).fetchone()
    if row is None:
        return None
    entry = dict(row)
    if entry["expires_at"] < time.time():
        conn.execute("DELETE FROM control_pending WHERE receipt = ?", (receipt,))
        return None
    # Keep foreign receipts alive: a rejected caller must not burn the receipt.
    if actor is not None and entry["actor"] != actor:
        return None
    conn.execute("DELETE FROM control_pending WHERE receipt = ?", (receipt,))
    return {
        "actor": entry["actor"],
        "capability": entry["capability"],
        "args": json.loads(entry["args_json"]),
        "diff": json.loads(entry["diff_json"]) if entry["diff_json"] else None,
    }
