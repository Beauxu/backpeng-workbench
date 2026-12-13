"""事项程序指引：分类、版本化流程、图片附件与办理记录。

数据是全局共享的事项库（toolbox 模块没有身份维度）。每次保存都会生成一份
完整版本快照，办理记录固定引用当时的 version_id，因此流程后续怎么改，历史
记录都能回看原样。
"""
from __future__ import annotations

import json
import re
import secrets
import sqlite3
import urllib.parse
from datetime import datetime, timezone
from typing import Any

DEFAULT_CATEGORY = "未分类"
MAX_STEPS = 60
MAX_ATTACHMENTS = 120
MAX_BRANCHES = 20
STEP_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,48}$")

SCHEMA = """
CREATE TABLE IF NOT EXISTS procedure_categories (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL COLLATE NOCASE UNIQUE,
    sort INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS procedure_guides (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category_id INTEGER NOT NULL REFERENCES procedure_categories(id),
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
    current_version_no INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    archived_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_procedure_guides_category
    ON procedure_guides(status, category_id, updated_at DESC);
CREATE TABLE IF NOT EXISTS procedure_versions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guide_id INTEGER NOT NULL REFERENCES procedure_guides(id) ON DELETE CASCADE,
    version_no INTEGER NOT NULL,
    title TEXT NOT NULL,
    summary TEXT NOT NULL DEFAULT '',
    source_url TEXT NOT NULL DEFAULT '',
    steps_json TEXT NOT NULL DEFAULT '[]',
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL,
    UNIQUE(guide_id, version_no)
);
CREATE INDEX IF NOT EXISTS idx_procedure_versions_guide
    ON procedure_versions(guide_id, version_no DESC);
CREATE TABLE IF NOT EXISTS procedure_attachments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    version_id INTEGER NOT NULL REFERENCES procedure_versions(id) ON DELETE CASCADE,
    step_id TEXT NOT NULL DEFAULT '',
    url TEXT NOT NULL,
    caption TEXT NOT NULL DEFAULT '',
    sort INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS idx_procedure_attachments_version
    ON procedure_attachments(version_id, step_id, sort, id);
CREATE TABLE IF NOT EXISTS procedure_runs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    guide_id INTEGER NOT NULL REFERENCES procedure_guides(id) ON DELETE CASCADE,
    version_id INTEGER NOT NULL REFERENCES procedure_versions(id),
    version_no INTEGER NOT NULL,
    title TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'completed', 'cancelled')),
    note TEXT NOT NULL DEFAULT '',
    path_json TEXT NOT NULL DEFAULT '[]',
    started_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    completed_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_procedure_runs_guide
    ON procedure_runs(guide_id, started_at DESC);
CREATE INDEX IF NOT EXISTS idx_procedure_runs_status
    ON procedure_runs(status, updated_at DESC);
CREATE TABLE IF NOT EXISTS procedure_run_steps (
    run_id INTEGER NOT NULL REFERENCES procedure_runs(id) ON DELETE CASCADE,
    step_id TEXT NOT NULL,
    done INTEGER NOT NULL DEFAULT 0 CHECK (done IN (0, 1)),
    note TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL,
    PRIMARY KEY (run_id, step_id)
);
"""


class ProcedureNotFound(Exception):
    pass


class ProcedureConflict(Exception):
    pass


class ProcedureValidationError(ValueError):
    pass


def _now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def ensure_schema(conn: sqlite3.Connection) -> None:
    conn.executescript(SCHEMA)
    run_columns = {row[1] for row in conn.execute("PRAGMA table_info(procedure_runs)")}
    if "path_json" not in run_columns:
        conn.execute("ALTER TABLE procedure_runs ADD COLUMN path_json TEXT NOT NULL DEFAULT '[]'")
    if conn.execute("SELECT COUNT(*) FROM procedure_categories").fetchone()[0] == 0:
        now = _now()
        conn.execute(
            "INSERT INTO procedure_categories(name,sort,created_at,updated_at) VALUES(?,?,?,?)",
            (DEFAULT_CATEGORY, 900, now, now),
        )


def _text(value: Any, field: str, max_len: int, required: bool = False) -> str:
    if value is None:
        value = ""
    if not isinstance(value, str):
        raise ProcedureValidationError(f"{field} 需要是文本。")
    value = value.strip()
    if required and not value:
        raise ProcedureValidationError(f"{field} 不能为空。")
    if len(value) > max_len:
        raise ProcedureValidationError(f"{field} 不能超过 {max_len} 个字符。")
    if any(ord(ch) < 32 and ch not in "\n\t" for ch in value):
        raise ProcedureValidationError(f"{field} 含有不支持的控制字符。")
    return value


def _lines(value: Any, field: str, max_items: int, max_len: int) -> list[str]:
    if value is None:
        return []
    if isinstance(value, str):
        raw = value.splitlines()
    elif isinstance(value, list):
        raw = value
    else:
        raise ProcedureValidationError(f"{field} 需要是文本或列表。")
    result: list[str] = []
    seen: set[str] = set()
    for item in raw:
        if item is None:
            continue
        if not isinstance(item, str):
            raise ProcedureValidationError(f"{field} 的每一项都需要是文本。")
        item = item.strip()
        if not item:
            continue
        if len(item) > max_len:
            raise ProcedureValidationError(f"{field} 的单项不能超过 {max_len} 个字符。")
        if item not in seen:
            seen.add(item)
            result.append(item)
    if len(result) > max_items:
        raise ProcedureValidationError(f"{field} 最多 {max_items} 项。")
    return result


def _https_url(value: Any, field: str) -> str:
    value = _text(value, field, 2048)
    if not value:
        return ""
    if any(ch.isspace() for ch in value):
        raise ProcedureValidationError(f"{field} 必须是合法的 https 地址。")
    try:
        parsed = urllib.parse.urlsplit(value)
    except ValueError as exc:
        raise ProcedureValidationError(f"{field} 必须是合法的 https 地址。") from exc
    if parsed.scheme.lower() != "https" or not parsed.hostname:
        raise ProcedureValidationError(f"{field} 只支持 https 地址。")
    if parsed.username or parsed.password:
        raise ProcedureValidationError(f"{field} 不能包含账号密码。")
    if parsed.port is not None and not (1 <= parsed.port <= 65535):
        raise ProcedureValidationError(f"{field} 的端口不合法。")
    return value


def _category_id(value: Any) -> int:
    try:
        category_id = int(value)
    except (TypeError, ValueError) as exc:
        raise ProcedureValidationError("请选择分类。") from exc
    if category_id <= 0:
        raise ProcedureValidationError("请选择分类。")
    return category_id


def _build_content(data: dict[str, Any]) -> dict[str, Any]:
    title = _text(data.get("title"), "事项名称", 80, required=True)
    summary = _text(data.get("summary"), "一句话说明", 1000)
    source_url = _https_url(data.get("source_url"), "官方来源链接")
    raw_steps = data.get("steps")
    if not isinstance(raw_steps, list) or not raw_steps:
        raise ProcedureValidationError("至少需要 1 个办理步骤。")
    if len(raw_steps) > MAX_STEPS:
        raise ProcedureValidationError(f"办理步骤最多 {MAX_STEPS} 个。")
    steps: list[dict[str, Any]] = []
    used_ids: set[str] = set()
    for index, raw in enumerate(raw_steps):
        if not isinstance(raw, dict):
            raise ProcedureValidationError(f"第 {index + 1} 个步骤格式不正确。")
        step_id = _text(raw.get("id"), "步骤标识", 48)
        if not step_id:
            step_id = "s_" + secrets.token_hex(6)
        if not STEP_ID_RE.fullmatch(step_id):
            raise ProcedureValidationError(f"第 {index + 1} 个步骤标识不合法。")
        if step_id in used_ids:
            raise ProcedureValidationError("步骤标识重复，请重新打开编辑。")
        used_ids.add(step_id)
        duration = raw.get("duration_minutes", 0)
        if duration in (None, ""):
            duration = 0
        try:
            duration = int(duration)
        except (TypeError, ValueError) as exc:
            raise ProcedureValidationError(f"第 {index + 1} 个步骤的预计用时需要是整数分钟。") from exc
        if duration < 0 or duration > 10080:
            raise ProcedureValidationError(f"第 {index + 1} 个步骤的预计用时超出范围。")
        steps.append({
            "id": step_id,
            "title": _text(raw.get("title"), f"第 {index + 1} 个步骤标题", 120, required=True),
            "description": _text(raw.get("description") or raw.get("detail"), f"第 {index + 1} 个步骤说明", 4000),
            "materials": _lines(raw.get("materials"), f"第 {index + 1} 个步骤材料", 30, 120),
            "tips": _lines(raw.get("tips"), f"第 {index + 1} 个步骤提醒", 30, 240),
            "duration_minutes": duration,
            "next_id": "",
            "branches": [],
        })
    branch_ids: set[str] = set()
    for index, raw in enumerate(raw_steps):
        step = steps[index]
        next_id = _text(raw.get("next_id"), f"第 {index + 1} 个步骤的下一步", 48)
        if next_id:
            if next_id not in used_ids:
                raise ProcedureValidationError(f"第 {index + 1} 个步骤的下一步不存在。")
            if next_id == step["id"]:
                raise ProcedureValidationError("步骤不能把下一步指向自己。")
        step["next_id"] = next_id
        raw_branches = raw.get("branches") or []
        if not isinstance(raw_branches, list):
            raise ProcedureValidationError(f"第 {index + 1} 个步骤的分支格式不正确。")
        if len(raw_branches) > MAX_BRANCHES:
            raise ProcedureValidationError(f"每个步骤最多 {MAX_BRANCHES} 个分支。")
        for branch_index, branch in enumerate(raw_branches):
            if not isinstance(branch, dict):
                raise ProcedureValidationError(f"第 {index + 1} 个步骤的第 {branch_index + 1} 个分支格式不正确。")
            branch_id = _text(branch.get("id"), "分支标识", 48)
            if not branch_id:
                branch_id = "b_" + secrets.token_hex(6)
            if not STEP_ID_RE.fullmatch(branch_id):
                raise ProcedureValidationError("分支标识不合法。")
            if branch_id in branch_ids:
                raise ProcedureValidationError("分支标识重复，请重新打开编辑。")
            branch_ids.add(branch_id)
            target_id = _text(branch.get("target_id") or branch.get("target"), f"第 {index + 1} 个步骤的分支去向", 48, required=True)
            if target_id not in used_ids:
                raise ProcedureValidationError(f"第 {index + 1} 个步骤有分支指向了不存在的步骤。")
            if target_id == step["id"]:
                raise ProcedureValidationError("分支不能指向当前步骤自己。")
            step["branches"].append({
                "id": branch_id,
                "label": _text(branch.get("label") or branch.get("title"), f"第 {index + 1} 个步骤的分支名称", 80, required=True),
                "hint": _text(branch.get("hint") or branch.get("condition"), f"第 {index + 1} 个步骤的分支说明", 300),
                "target_id": target_id,
            })
    raw_attachments = data.get("attachments") or []
    if not isinstance(raw_attachments, list):
        raise ProcedureValidationError("附件格式不正确。")
    if len(raw_attachments) > MAX_ATTACHMENTS:
        raise ProcedureValidationError(f"附件最多 {MAX_ATTACHMENTS} 张。")
    attachments: list[dict[str, Any]] = []
    for index, raw in enumerate(raw_attachments):
        if not isinstance(raw, dict):
            raise ProcedureValidationError(f"第 {index + 1} 张附件格式不正确。")
        step_id = _text(raw.get("step_id"), "附件所属步骤", 48)
        if step_id and step_id not in used_ids:
            raise ProcedureValidationError("附件关联的步骤不存在。")
        attachments.append({
            "step_id": step_id,
            "url": _https_url(raw.get("url"), f"第 {index + 1} 张附件地址"),
            "caption": _text(raw.get("caption"), f"第 {index + 1} 张附件说明", 160),
            "sort": index,
        })
    attachments = [item for item in attachments if item["url"]]
    encoded = json.dumps(steps, ensure_ascii=False, separators=(",", ":"))
    if len(encoded.encode("utf-8")) > 512 * 1024:
        raise ProcedureValidationError("流程内容过大，请拆分后再保存。")
    return {
        "title": title,
        "summary": summary,
        "source_url": source_url,
        "steps": steps,
        "attachments": attachments,
        "note": _text(data.get("change_note") or data.get("note"), "版本说明", 200),
    }


def _category_row(conn: sqlite3.Connection, category_id: int):
    row = conn.execute("SELECT * FROM procedure_categories WHERE id=?", (category_id,)).fetchone()
    if not row:
        raise ProcedureValidationError("分类不存在。")
    return row


def _guide_row(conn: sqlite3.Connection, guide_id: int):
    row = conn.execute(
        "SELECT g.*,c.name AS category_name FROM procedure_guides g "
        "JOIN procedure_categories c ON c.id=g.category_id WHERE g.id=?",
        (guide_id,),
    ).fetchone()
    if not row:
        raise ProcedureNotFound("事项不存在。")
    return row


def _insert_version(conn: sqlite3.Connection, guide_id: int, version_no: int, content: dict[str, Any]) -> int:
    cursor = conn.execute(
        "INSERT INTO procedure_versions(guide_id,version_no,title,summary,source_url,steps_json,note,created_at) "
        "VALUES(?,?,?,?,?,?,?,?)",
        (
            guide_id,
            version_no,
            content["title"],
            content["summary"],
            content["source_url"],
            json.dumps(content["steps"], ensure_ascii=False, separators=(",", ":")),
            content["note"],
            _now(),
        ),
    )
    version_id = int(cursor.lastrowid)
    for attachment in content["attachments"]:
        conn.execute(
            "INSERT INTO procedure_attachments(version_id,step_id,url,caption,sort) VALUES(?,?,?,?,?)",
            (version_id, attachment["step_id"], attachment["url"], attachment["caption"], attachment["sort"]),
        )
    return version_id


def _version_snapshot(conn: sqlite3.Connection, guide_id: int, version_no: int) -> dict[str, Any] | None:
    row = conn.execute(
        "SELECT * FROM procedure_versions WHERE guide_id=? AND version_no=?",
        (guide_id, version_no),
    ).fetchone()
    if not row:
        return None
    try:
        steps = json.loads(row["steps_json"] or "[]")
    except (TypeError, ValueError):
        steps = []
    attachments = [
        dict(item) for item in conn.execute(
            "SELECT id,step_id,url,caption,sort FROM procedure_attachments "
            "WHERE version_id=? ORDER BY sort,id",
            (row["id"],),
        )
    ]
    return {
        "id": row["id"],
        "version_no": row["version_no"],
        "title": row["title"],
        "summary": row["summary"],
        "source_url": row["source_url"],
        "steps": steps,
        "attachments": attachments,
        "note": row["note"],
        "created_at": row["created_at"],
        "step_count": len(steps),
        "attachment_count": len(attachments),
    }


def _guide_summary(conn: sqlite3.Connection, row) -> dict[str, Any]:
    version = conn.execute(
        "SELECT steps_json FROM procedure_versions WHERE guide_id=? AND version_no=?",
        (row["id"], row["current_version_no"]),
    ).fetchone()
    step_count = 0
    if version:
        try:
            step_count = len(json.loads(version["steps_json"] or "[]"))
        except (TypeError, ValueError):
            pass
    attachment_count = conn.execute(
        "SELECT COUNT(*) FROM procedure_attachments a JOIN procedure_versions v ON v.id=a.version_id "
        "WHERE v.guide_id=? AND v.version_no=?",
        (row["id"], row["current_version_no"]),
    ).fetchone()[0]
    return {
        "id": row["id"],
        "category_id": row["category_id"],
        "category_name": row["category_name"],
        "title": row["title"],
        "summary": row["summary"],
        "source_url": row["source_url"],
        "status": row["status"],
        "current_version_no": row["current_version_no"],
        "step_count": step_count,
        "attachment_count": attachment_count,
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "archived_at": row["archived_at"],
    }


def _stable_id(value: Any) -> int:
    try:
        number = int(value)
    except (TypeError, ValueError) as exc:
        raise ProcedureValidationError("编号不正确。") from exc
    if number <= 0:
        raise ProcedureValidationError("编号不正确。")
    return number


def list_library(conn: sqlite3.Connection) -> dict[str, Any]:
    categories = []
    for row in conn.execute("SELECT * FROM procedure_categories ORDER BY sort,id"):
        count = conn.execute(
            "SELECT COUNT(*) FROM procedure_guides WHERE category_id=? AND status='active'",
            (row["id"],),
        ).fetchone()[0]
        categories.append({
            "id": row["id"],
            "name": row["name"],
            "sort": row["sort"],
            "count": count,
        })
    guides = [
        _guide_summary(conn, row) for row in conn.execute(
            "SELECT g.*,c.name AS category_name FROM procedure_guides g "
            "JOIN procedure_categories c ON c.id=g.category_id "
            "WHERE g.status='active' ORDER BY c.sort,c.id,g.updated_at DESC,g.id DESC LIMIT 300"
        )
    ]
    stats = {
        "guides": len(guides),
        "categories": len(categories),
        "active_runs": conn.execute("SELECT COUNT(*) FROM procedure_runs WHERE status='active'").fetchone()[0],
        "completed_runs": conn.execute("SELECT COUNT(*) FROM procedure_runs WHERE status='completed'").fetchone()[0],
    }
    return {"categories": categories, "guides": guides, "stats": stats}


def get_guide(conn: sqlite3.Connection, guide_id: Any) -> dict[str, Any]:
    guide_id = _stable_id(guide_id)
    row = _guide_row(conn, guide_id)
    current = _version_snapshot(conn, guide_id, row["current_version_no"])
    versions = []
    for version in conn.execute(
        "SELECT * FROM procedure_versions WHERE guide_id=? ORDER BY version_no DESC",
        (guide_id,),
    ):
        try:
            step_count = len(json.loads(version["steps_json"] or "[]"))
        except (TypeError, ValueError):
            step_count = 0
        attachment_count = conn.execute(
            "SELECT COUNT(*) FROM procedure_attachments WHERE version_id=?",
            (version["id"],),
        ).fetchone()[0]
        versions.append({
            "version_no": version["version_no"],
            "title": version["title"],
            "note": version["note"],
            "created_at": version["created_at"],
            "step_count": step_count,
            "attachment_count": attachment_count,
        })
    active_run = conn.execute(
        "SELECT * FROM procedure_runs WHERE guide_id=? AND status='active' ORDER BY id DESC LIMIT 1",
        (guide_id,),
    ).fetchone()
    runs = [
        _run_summary(conn, run) for run in conn.execute(
            "SELECT * FROM procedure_runs WHERE guide_id=? ORDER BY started_at DESC,id DESC LIMIT 20",
            (guide_id,),
        )
    ]
    return {
        "guide": _guide_summary(conn, row),
        "current": current,
        "versions": versions,
        "active_run": _run_summary(conn, active_run) if active_run else None,
        "runs": runs,
    }


def get_version(conn: sqlite3.Connection, guide_id: Any, version_no: Any) -> dict[str, Any]:
    guide_id = _stable_id(guide_id)
    try:
        version_no = int(version_no)
    except (TypeError, ValueError) as exc:
        raise ProcedureValidationError("版本号不正确。") from exc
    _guide_row(conn, guide_id)
    version = _version_snapshot(conn, guide_id, version_no)
    if not version:
        raise ProcedureNotFound("版本不存在。")
    return {"version": version}


def create_category(conn: sqlite3.Connection, data: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ProcedureValidationError("请求格式不正确。")
    name = _text(data.get("name"), "分类名称", 24, required=True)
    now = _now()
    try:
        cursor = conn.execute(
            "INSERT INTO procedure_categories(name,sort,created_at,updated_at) VALUES(?,?,?,?)",
            (name, 100, now, now),
        )
    except sqlite3.IntegrityError as exc:
        raise ProcedureConflict("已经有同名分类了。") from exc
    row = conn.execute("SELECT * FROM procedure_categories WHERE id=?", (cursor.lastrowid,)).fetchone()
    return {"category": {"id": row["id"], "name": row["name"], "sort": row["sort"], "count": 0}}


def update_category(conn: sqlite3.Connection, category_id: Any, data: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ProcedureValidationError("请求格式不正确。")
    category_id = _stable_id(category_id)
    _category_row(conn, category_id)
    name = _text(data.get("name"), "分类名称", 24, required=True)
    try:
        conn.execute(
            "UPDATE procedure_categories SET name=?,updated_at=? WHERE id=?",
            (name, _now(), category_id),
        )
    except sqlite3.IntegrityError as exc:
        raise ProcedureConflict("已经有同名分类了。") from exc
    row = conn.execute("SELECT * FROM procedure_categories WHERE id=?", (category_id,)).fetchone()
    count = conn.execute(
        "SELECT COUNT(*) FROM procedure_guides WHERE category_id=? AND status='active'",
        (category_id,),
    ).fetchone()[0]
    return {"category": {"id": row["id"], "name": row["name"], "sort": row["sort"], "count": count}}


def delete_category(conn: sqlite3.Connection, category_id: Any) -> dict[str, Any]:
    category_id = _stable_id(category_id)
    _category_row(conn, category_id)
    count = conn.execute(
        "SELECT COUNT(*) FROM procedure_guides WHERE category_id=?",
        (category_id,),
    ).fetchone()[0]
    if count:
        raise ProcedureConflict(f"这个分类下还有 {count} 个事项，先移走或删除后再删分类。")
    conn.execute("DELETE FROM procedure_categories WHERE id=?", (category_id,))
    return {"ok": True}


def create_guide(conn: sqlite3.Connection, data: dict[str, Any]) -> dict[str, Any]:
    if not isinstance(data, dict):
        raise ProcedureValidationError("请求格式不正确。")
    category_id = _category_id(data.get("category_id"))
    _category_row(conn, category_id)
    content = _build_content(data)
    if not content["note"]:
        content["note"] = "初始版本"
    now = _now()
    cursor = conn.execute(
        "INSERT INTO procedure_guides(category_id,title,summary,source_url,status,current_version_no,created_at,updated_at) "
        "VALUES(?,?,?,?, 'active', 1, ?, ?)",
        (category_id, content["title"], content["summary"], content["source_url"], now, now),
    )
    guide_id = int(cursor.lastrowid)
    _insert_version(conn, guide_id, 1, content)
    return get_guide(conn, guide_id)


def update_guide(conn: sqlite3.Connection, guide_id: Any, data: dict[str, Any]) -> dict[str, Any]:
    guide_id = _stable_id(guide_id)
    if not isinstance(data, dict):
        raise ProcedureValidationError("请求格式不正确。")
    row = _guide_row(conn, guide_id)
    if row["status"] != "active":
        raise ProcedureNotFound("事项不存在。")
    base_version = data.get("base_version")
    if base_version not in (None, ""):
        try:
            base_version = int(base_version)
        except (TypeError, ValueError) as exc:
            raise ProcedureValidationError("版本号不正确。") from exc
        if base_version != row["current_version_no"]:
            raise ProcedureConflict("这个事项刚刚被更新过，请刷新后再改。")
    category_id = _category_id(data.get("category_id"))
    _category_row(conn, category_id)
    content = _build_content(data)
    if not content["note"]:
        content["note"] = f"更新到第 {row['current_version_no'] + 1} 版"
    version_no = row["current_version_no"] + 1
    _insert_version(conn, guide_id, version_no, content)
    conn.execute(
        "UPDATE procedure_guides SET category_id=?,title=?,summary=?,source_url=?,current_version_no=?,updated_at=? WHERE id=?",
        (category_id, content["title"], content["summary"], content["source_url"], version_no, _now(), guide_id),
    )
    return get_guide(conn, guide_id)


def archive_guide(conn: sqlite3.Connection, guide_id: Any) -> dict[str, Any]:
    guide_id = _stable_id(guide_id)
    row = _guide_row(conn, guide_id)
    if row["status"] != "active":
        return {"ok": True}
    now = _now()
    conn.execute(
        "UPDATE procedure_guides SET status='archived',archived_at=?,updated_at=? WHERE id=?",
        (now, now, guide_id),
    )
    conn.execute(
        "UPDATE procedure_runs SET status='cancelled',completed_at=?,updated_at=? "
        "WHERE guide_id=? AND status='active'",
        (now, now, guide_id),
    )
    return {"ok": True}


def _run_summary(conn: sqlite3.Connection, row) -> dict[str, Any]:
    version = conn.execute(
        "SELECT steps_json FROM procedure_versions WHERE id=?",
        (row["version_id"],),
    ).fetchone()
    step_ids: list[str] = []
    if version:
        try:
            step_ids = [str(step.get("id")) for step in json.loads(version["steps_json"] or "[]") if step.get("id")]
        except (TypeError, ValueError):
            pass
    path_ids: list[str] = []
    try:
        raw_path = json.loads(row["path_json"] or "[]") if "path_json" in row.keys() else []
        seen_path: set[str] = set()
        for item in raw_path if isinstance(raw_path, list) else []:
            step_id = str(item)
            if step_id in step_ids and step_id not in seen_path:
                path_ids.append(step_id)
                seen_path.add(step_id)
    except (TypeError, ValueError):
        path_ids = []
    if path_ids:
        step_ids = path_ids
    states = {
        state["step_id"]: state for state in conn.execute(
            "SELECT step_id,done,note,updated_at FROM procedure_run_steps WHERE run_id=?",
            (row["id"],),
        )
    }
    done_count = sum(1 for step_id in step_ids if states.get(step_id) and states[step_id]["done"])
    total = len(step_ids)
    return {
        "id": row["id"],
        "guide_id": row["guide_id"],
        "version_id": row["version_id"],
        "version_no": row["version_no"],
        "title": row["title"],
        "status": row["status"],
        "note": row["note"],
        "started_at": row["started_at"],
        "updated_at": row["updated_at"],
        "completed_at": row["completed_at"],
        "total_steps": total,
        "done_steps": done_count,
        "progress": round(done_count * 100 / total) if total else 0,
        "path": path_ids,
        "steps": [
            {
                "step_id": step_id,
                "done": bool(states.get(step_id)["done"]) if states.get(step_id) else False,
                "note": states.get(step_id)["note"] if states.get(step_id) else "",
                "updated_at": states.get(step_id)["updated_at"] if states.get(step_id) else "",
            }
            for step_id in step_ids
        ],
    }


def _run_detail(conn: sqlite3.Connection, row) -> dict[str, Any]:
    summary = _run_summary(conn, row)
    summary["version"] = _version_snapshot(conn, row["guide_id"], row["version_no"])
    return summary


def start_run(conn: sqlite3.Connection, guide_id: Any, data: dict[str, Any] | None = None) -> dict[str, Any]:
    guide_id = _stable_id(guide_id)
    if data is not None and not isinstance(data, dict):
        raise ProcedureValidationError("请求格式不正确。")
    data = data or {}
    row = _guide_row(conn, guide_id)
    if row["status"] != "active":
        raise ProcedureNotFound("事项不存在。")
    existing = conn.execute(
        "SELECT * FROM procedure_runs WHERE guide_id=? AND status='active' ORDER BY id DESC LIMIT 1",
        (guide_id,),
    ).fetchone()
    if existing:
        return {"run": _run_detail(conn, existing), "existing": True}
    version_no = data.get("version_no") or row["current_version_no"]
    try:
        version_no = int(version_no)
    except (TypeError, ValueError) as exc:
        raise ProcedureValidationError("版本号不正确。") from exc
    version = _version_snapshot(conn, guide_id, version_no)
    if not version:
        raise ProcedureNotFound("版本不存在。")
    if not version["steps"]:
        raise ProcedureValidationError("先给事项添加办理步骤。")
    now = _now()
    cursor = conn.execute(
        "INSERT INTO procedure_runs(guide_id,version_id,version_no,title,status,note,started_at,updated_at) "
        "VALUES(?,?,?,?, 'active', '', ?, ?)",
        (guide_id, version["id"], version_no, version["title"], now, now),
    )
    run_id = int(cursor.lastrowid)
    for step in version["steps"]:
        conn.execute(
            "INSERT INTO procedure_run_steps(run_id,step_id,done,note,updated_at) VALUES(?,?,0,'',?)",
            (run_id, step["id"], now),
        )
    run_row = conn.execute("SELECT * FROM procedure_runs WHERE id=?", (run_id,)).fetchone()
    return {"run": _run_detail(conn, run_row), "existing": False}


def _run_row(conn: sqlite3.Connection, run_id: Any):
    run_id = _stable_id(run_id)
    row = conn.execute("SELECT * FROM procedure_runs WHERE id=?", (run_id,)).fetchone()
    if not row:
        raise ProcedureNotFound("办理记录不存在。")
    return row


def get_run(conn: sqlite3.Connection, run_id: Any) -> dict[str, Any]:
    return {"run": _run_detail(conn, _run_row(conn, run_id))}


def update_run(conn: sqlite3.Connection, run_id: Any, data: dict[str, Any]) -> dict[str, Any]:
    row = _run_row(conn, run_id)
    if not isinstance(data, dict):
        raise ProcedureValidationError("请求格式不正确。")
    now = _now()
    requested_version = data.get("version_no")
    if requested_version not in (None, ""):
        try:
            requested_version = int(requested_version)
        except (TypeError, ValueError):
            raise ProcedureValidationError("流程版本号不正确。")
        target = _version_snapshot(conn, row["guide_id"], requested_version)
        if not target:
            raise ProcedureNotFound("这一版流程不存在。")
        target_ids = {str(step.get("id")) for step in target["steps"]}
        try:
            walked = json.loads(row["path_json"] or "[]")
        except (TypeError, ValueError):
            walked = []
        if any(str(step_id) not in target_ids for step_id in walked):
            raise ProcedureValidationError("新版本缺少本次已走过的步骤，无法切换。")
        recorded = conn.execute(
            "SELECT step_id FROM procedure_run_steps WHERE run_id=?", (row["id"],)
        ).fetchall()
        if any(str(item["step_id"]) not in target_ids for item in recorded):
            raise ProcedureValidationError("新版本缺少本次已记录的步骤，无法切换。")
        conn.execute(
            "UPDATE procedure_runs SET version_no=?,version_id=?,updated_at=? WHERE id=?",
            (requested_version, target["id"], now, row["id"]),
        )
        row = _run_row(conn, run_id)
    version = _version_snapshot(conn, row["guide_id"], row["version_no"])
    if not version:
        raise ProcedureNotFound("这一版流程不存在。")
    valid_ids = {str(step.get("id")) for step in version["steps"]}
    status = data.get("status")
    if status is not None:
        if status not in {"active", "completed", "cancelled"}:
            raise ProcedureValidationError("办理状态不正确。")
    note = data.get("note")
    if note is not None:
        note = _text(note, "办理备注", 2000)
    path = data.get("path")
    if path is not None:
        if not isinstance(path, list):
            raise ProcedureValidationError("办理路径格式不正确。")
        clean_path: list[str] = []
        for item in path:
            step_id = str(item)
            if step_id not in valid_ids:
                raise ProcedureValidationError("办理路径里含有未知步骤。")
            if step_id not in clean_path:
                clean_path.append(step_id)
        conn.execute(
            "UPDATE procedure_runs SET path_json=?,updated_at=? WHERE id=?",
            (json.dumps(clean_path, ensure_ascii=False, separators=(",", ":")), now, row["id"]),
        )
    steps = data.get("steps")
    if steps is not None:
        if not isinstance(steps, list):
            raise ProcedureValidationError("步骤状态格式不正确。")
        for item in steps:
            if not isinstance(item, dict) or str(item.get("step_id")) not in valid_ids:
                raise ProcedureValidationError("步骤状态里含有未知步骤。")
            step_id = str(item.get("step_id"))
            done = 1 if item.get("done") else 0
            step_note = item.get("note")
            if step_note is None:
                current = conn.execute(
                    "SELECT note FROM procedure_run_steps WHERE run_id=? AND step_id=?",
                    (row["id"], step_id),
                ).fetchone()
                step_note = current["note"] if current else ""
            else:
                step_note = _text(step_note, "步骤备注", 2000)
            conn.execute(
                "INSERT INTO procedure_run_steps(run_id,step_id,done,note,updated_at) VALUES(?,?,?,?,?) "
                "ON CONFLICT(run_id,step_id) DO UPDATE SET done=excluded.done,note=excluded.note,updated_at=excluded.updated_at",
                (row["id"], step_id, done, step_note, now),
            )
    if status is not None:
        completed_at = now if status in {"completed", "cancelled"} else None
        conn.execute(
            "UPDATE procedure_runs SET status=?,note=?,updated_at=?,completed_at=? WHERE id=?",
            (status, note if note is not None else row["note"], now, completed_at, row["id"]),
        )
    elif note is not None:
        conn.execute("UPDATE procedure_runs SET note=?,updated_at=? WHERE id=?", (note, now, row["id"]))
    else:
        conn.execute("UPDATE procedure_runs SET updated_at=? WHERE id=?", (now, row["id"]))
    fresh = conn.execute("SELECT * FROM procedure_runs WHERE id=?", (row["id"],)).fetchone()
    return {"run": _run_detail(conn, fresh)}


def list_runs(conn: sqlite3.Connection, guide_id: Any) -> dict[str, Any]:
    guide_id = _stable_id(guide_id)
    _guide_row(conn, guide_id)
    rows = conn.execute(
        "SELECT * FROM procedure_runs WHERE guide_id=? ORDER BY started_at DESC,id DESC LIMIT 100",
        (guide_id,),
    )
    return {"runs": [_run_summary(conn, row) for row in rows]}


def list_all_runs(conn: sqlite3.Connection) -> dict[str, Any]:
    rows = conn.execute(
        "SELECT r.*,g.title AS guide_title,g.status AS guide_status FROM procedure_runs r "
        "JOIN procedure_guides g ON g.id=r.guide_id ORDER BY r.started_at DESC,r.id DESC LIMIT 100"
    )
    runs = []
    for row in rows:
        summary = _run_summary(conn, row)
        summary["guide_title"] = row["guide_title"]
        summary["guide_status"] = row["guide_status"]
        runs.append(summary)
    return {"runs": runs}


SEED_SAMPLES = [
    {
        "category": "民政",
        "title": "结婚登记（内地居民）",
        "summary": "双方均为内地居民，带身份证和合影照片共同到场申请；2025-05-10 起婚姻登记全国通办，不再需要户口簿。",
        "source_url": "https://www.mee.gov.cn/zcwj/gwywj/202504/t20250410_1113983.shtml",
        "steps": [
            {
                "id": "marriage-1",
                "title": "预约登记机关",
                "description": "通过当地民政部门公众号、政务服务网或电话预约。双方都是内地居民时，可以在全国任一县级民政部门婚姻登记机关办理。",
                "materials": ["双方居民身份证"],
                "tips": ["热门日期名额紧张，尽量提前预约。", "先确认登记机关当天是否办理结婚登记。"],
                "duration_minutes": 10,
            },
            {
                "id": "marriage-2",
                "title": "准备合影照片",
                "description": "准备双方近期半身免冠合影照片，通常为红底 2 寸。具体张数和底色以预约的登记机关通知为准。",
                "materials": ["双方近期半身免冠合影照片（通常 3 张）"],
                "tips": ["不要使用合成照或过度修图。", "可提前问登记机关是否现场提供拍照服务。"],
                "duration_minutes": 10,
            },
            {
                "id": "marriage-3",
                "title": "双方共同到场取号",
                "description": "男女双方必须亲自到场，不能代办。带齐双方身份证和照片，按预约时段到婚姻登记处取号。",
                "materials": ["双方居民身份证", "合影照片"],
                "tips": ["提前 10–15 分钟到，留出安检和取号时间。", "现场需要双方共同签署声明。"],
                "duration_minutes": 20,
            },
            {
                "id": "marriage-4",
                "title": "提交材料并现场声明",
                "description": "把身份证和照片交给窗口，填写申请结婚登记声明书，声明双方无配偶、没有直系血亲和三代以内旁系血亲关系。",
                "materials": ["申请结婚登记声明书（现场填写）"],
                "tips": ["婚姻状况或身份信息与系统不一致时，按窗口要求补充离婚证、法院文书等证明。", "不要签署空白表格。"],
                "duration_minutes": 20,
            },
            {
                "id": "marriage-5",
                "title": "核对信息并领取结婚证",
                "description": "登记员核对信息、询问情况后当场登记发证。领证前逐字核对姓名、身份证号、出生日期和照片。",
                "materials": ["结婚证（现场领取）"],
                "tips": ["发现错字当场提出更正。", "可自备喜糖，但不要影响窗口秩序。"],
                "duration_minutes": 10,
            },
        ],
        "attachments": [],
        "note": "示例初稿：按 2025-05-10 施行的《婚姻登记条例》和民政部全国通办问答整理；办理前以当地登记机关最新通知为准。",
    },
    {
        "category": "出入境",
        "title": "普通护照首次申请",
        "summary": "内地居民可在全国任一出入境管理窗口首次申请普通护照，申办手续与户籍地一致。",
        "source_url": "https://www.nia.gov.cn/n741440/n741577/c1015032/content.html",
        "steps": [
            {
                "id": "passport-1",
                "title": "预约办证点",
                "description": "通过国家移民管理局政务服务平台、当地出入境公众号或 12367 热线查询办证点和预约方式。",
                "materials": ["居民身份证"],
                "tips": ["首次申请通常需要本人到场。", "先确认办证点是否受理首次申请和周六是否办公。"],
                "duration_minutes": 10,
            },
            {
                "id": "passport-2",
                "title": "现场拍照并填写申请表",
                "description": "按《出入境证件相片照相指引》准备照片；多数办证点可现场自助拍照。填写中国公民出入境证件申请表。",
                "materials": ["符合指引的近期照片", "中国公民出入境证件申请表"],
                "tips": ["穿深色有领上衣，不要化浓妆、戴美瞳。", "未满 16 周岁需监护人陪同并带监护关系证明。"],
                "duration_minutes": 30,
            },
            {
                "id": "passport-3",
                "title": "提交材料并采集指纹",
                "description": "到窗口提交身份证、照片和申请表，核验身份，按工作人员指引采集指纹和现场人像。",
                "materials": ["居民身份证", "申请表", "照片"],
                "tips": ["身份证换领、补领期间可带临时居民身份证。", "国家工作人员按单位规定提交相关证明。"],
                "duration_minutes": 20,
            },
            {
                "id": "passport-4",
                "title": "缴费并确认领取方式",
                "description": "按受理回执上的金额缴费，选择邮寄或到点领取。核对回执上的姓名、证件号码和联系电话。",
                "materials": ["受理回执"],
                "tips": ["保留缴费凭证和回执编号。", "选择邮寄时确认收件地址和电话。"],
                "duration_minutes": 10,
            },
            {
                "id": "passport-5",
                "title": "等待制证并领取护照",
                "description": "按回执上的领证日期查询进度。收到后可核对护照资料页，并妥善保管。",
                "materials": ["受理回执", "居民身份证（领取时）"],
                "tips": ["法定签发时限一般为 15 日，偏远地区或特殊情况可延长。", "急事急办需提供相应证明材料。"],
                "duration_minutes": 10,
            },
        ],
        "attachments": [],
        "note": "示例初稿：按国家移民管理局公开的全国通办和申请材料说明整理；办理前以当地出入境管理机构最新要求为准。",
    },
]


def seed_samples(conn: sqlite3.Connection) -> dict[str, Any]:
    created = 0
    for sample in SEED_SAMPLES:
        category = conn.execute(
            "SELECT * FROM procedure_categories WHERE name=? COLLATE NOCASE",
            (sample["category"],),
        ).fetchone()
        if not category:
            now = _now()
            sort = 10 if sample["category"] == "民政" else 20
            cursor = conn.execute(
                "INSERT INTO procedure_categories(name,sort,created_at,updated_at) VALUES(?,?,?,?)",
                (sample["category"], sort, now, now),
            )
            category_id = int(cursor.lastrowid)
        else:
            category_id = category["id"]
        exists = conn.execute(
            "SELECT 1 FROM procedure_guides WHERE title=? LIMIT 1",
            (sample["title"],),
        ).fetchone()
        if exists:
            continue
        payload = dict(sample)
        payload["category_id"] = category_id
        content = _build_content(payload)
        now = _now()
        cursor = conn.execute(
            "INSERT INTO procedure_guides(category_id,title,summary,source_url,status,current_version_no,created_at,updated_at) "
            "VALUES(?,?,?,?, 'active', 1, ?, ?)",
            (category_id, content["title"], content["summary"], content["source_url"], now, now),
        )
        guide_id = int(cursor.lastrowid)
        _insert_version(conn, guide_id, 1, content)
        created += 1
    return {"created": created, **_library_counts(conn)}


def _library_counts(conn: sqlite3.Connection) -> dict[str, Any]:
    return {
        "guides": conn.execute("SELECT COUNT(*) FROM procedure_guides WHERE status='active'").fetchone()[0],
        "categories": conn.execute("SELECT COUNT(*) FROM procedure_categories").fetchone()[0],
    }
