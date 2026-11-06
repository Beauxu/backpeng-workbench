"""Body model: the stable facts about this workbench, in one small object.

Everything here is durable shape (modules, identities, scale, rhythm, taboos)
rather than live state (which task is open right now — that is get_context).
The point is for an agent to *internalise* the body once, instead of
rediscovering it every session.

Kept under ~500 tokens on purpose: it is meant to fit in a prompt, not to be a
database dump. `digest` changes only when the body actually changed, so a caller
can skip rewriting memory that is still accurate.
"""
from __future__ import annotations

import hashlib
import json
import os

# Files the agent must never touch, on top of whatever the settings add.
_DEFAULT_TABOO_PATHS = ["/data", "/.preview", "/.git"]

# Hours are reported in the owner's local clock, not UTC: "when do I work"
# is meaningless in a timezone the owner does not live in.
_TZ_OFFSET_HOURS = int(os.environ.get("WORKBENCH_USER_TZ_OFFSET", "8"))

_MAX_MODULES = 12
_MAX_IDENTITIES = 20
_MAX_HOURS = 6
_MAX_KINDS = 4


def _discover_modules() -> tuple[list[dict], int]:
    """Installed modules plus the true count, so truncation stays visible."""
    try:
        from server import discover_modules  # deferred: avoids an import cycle

        modules = discover_modules()
    except Exception:  # a broken plugin must not break the body model
        return [], 0
    result = []
    for item in modules[:_MAX_MODULES]:
        if not isinstance(item, dict):
            continue
        result.append(
            {
                "id": str(item.get("id", ""))[:40],
                "name": str(item.get("name", ""))[:40],
                "version": str(item.get("version", ""))[:20],
            }
        )
    return result, len(modules)


def _rhythm(conn) -> dict:
    """When this workbench actually gets used, from the event journal's clock."""
    hours: dict[int, int] = {}
    kinds: dict[str, int] = {}
    rows = conn.execute(
        "SELECT ts, kind FROM control_events WHERE ts >= datetime('now', '-30 days') "
        "ORDER BY id DESC LIMIT 2000"
    ).fetchall()
    for row in rows:
        ts = str(row["ts"] or "")
        if len(ts) >= 13 and ts[11:13].isdigit():
            hours[int(ts[11:13])] = hours.get(int(ts[11:13]), 0) + 1
        kind = str(row["kind"] or "")
        if kind:
            kinds[kind] = kinds.get(kind, 0) + 1
    top_hours = [hour for hour, _ in sorted(hours.items(), key=lambda kv: (-kv[1], kv[0]))[:_MAX_HOURS]]
    local_hours = sorted((hour + _TZ_OFFSET_HOURS) % 24 for hour in top_hours)
    top_kinds = [kind for kind, _ in sorted(kinds.items(), key=lambda kv: (-kv[1], kv[0]))[:_MAX_KINDS]]
    return {
        "active_hours_local": local_hours,
        "utc_offset_hours": _TZ_OFFSET_HOURS,
        "busiest_events": top_kinds,
        "sample_events": len(rows),
    }


def _taboos(conn) -> list[str]:
    paths = list(_DEFAULT_TABOO_PATHS)
    try:
        row = conn.execute("SELECT value FROM app_settings WHERE key='body.taboo_paths'").fetchone()
    except Exception:
        row = None
    if row is not None:
        for chunk in str(row["value"] or "").split(","):
            chunk = chunk.strip()
            if chunk and chunk not in paths:
                paths.append(chunk[:120])
    return paths


def snapshot(conn) -> dict:
    identities = [
        {"id": int(row["id"]), "name": str(row["name"])[:40], "module_id": str(row["module_id"] or "")[:40]}
        for row in conn.execute(
            "SELECT id,name,module_id FROM identities ORDER BY id LIMIT ?", (_MAX_IDENTITIES,)
        ).fetchall()
    ]
    counts = dict(conn.execute("SELECT done, COUNT(*) FROM tasks GROUP BY done").fetchall())
    overdue = conn.execute(
        "SELECT COUNT(*) FROM tasks WHERE done=0 AND due_at != '' AND due_at < datetime('now')"
    ).fetchone()[0]

    modules, module_total = _discover_modules()

    body = {
        "body": {
            "modules": modules,
            "modules_total": module_total,
            "identities": identities,
            "identities_total": len(identities),
            "scale": {
                "identities": len(identities),
                "open_tasks": int(counts.get(0, 0)),
                "done_tasks": int(counts.get(1, 0)),
                "overdue_tasks": int(overdue or 0),
            },
        },
        "rhythm": _rhythm(conn),
        "taboos": _taboos(conn),
    }
    canonical = json.dumps(body, ensure_ascii=False, sort_keys=True, separators=(",", ":"))
    body["digest"] = hashlib.sha256(canonical.encode("utf-8")).hexdigest()[:16]
    return body


def summary(body: dict) -> str:
    """One line, for prompt injection where the full object is too much."""
    inner = body.get("body", {})
    scale = inner.get("scale", {})
    modules = ",".join(item["name"] for item in inner.get("modules", [])[:4])
    identities = ",".join(item["name"] for item in inner.get("identities", [])[:5])
    module_total = inner.get("modules_total", len(inner.get("modules", [])))
    identity_total = inner.get("identities_total", len(inner.get("identities", [])))
    return (
        f"{scale.get('open_tasks', 0)} 个待办 / {scale.get('done_tasks', 0)} 已完成"
        f"（逾期 {scale.get('overdue_tasks', 0)}）；模块 {module_total} 个（{modules or '无'}）"
        f"；身份 {identity_total} 个（{identities or '无'}）"
    )