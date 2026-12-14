"""排班表：班种（shift_types）+ 每天的排班（shift_days），按身份隔离。

`work_kind` 让班种自己定义"这天算不算工作日"：work=上班、off=休息、
auto=沿用默认（有排班就算上班，没排班按周一至周五）。
重复待办的"每个工作日"靠它判断，所以值 24 小时、单休、调休都能对上。
"""

from __future__ import annotations

from datetime import date, datetime, timezone


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


WORK_KINDS = ("auto", "work", "off")


def clean_work_kind(value) -> str:
    kind = str(value or "auto").strip().lower()
    return kind if kind in WORK_KINDS else "auto"


def list_types(conn, identity_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT t.id, t.name, t.color, t.note, t.sort, t.work_kind, "
        "COUNT(d.id) AS usage_count "
        "FROM shift_types t "
        "LEFT JOIN shift_days d ON d.type_id=t.id AND d.identity_id=t.identity_id "
        "WHERE t.identity_id=? GROUP BY t.id ORDER BY t.sort, t.id",
        (identity_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def add_type(conn, identity_id: int, name: str, color: str, note: str = '', work_kind: str = 'auto') -> int:
    cur = conn.execute(
        "INSERT INTO shift_types(identity_id,name,color,note,sort,created_at,work_kind) VALUES(?,?,?,?,0,?,?)",
        (identity_id, name, color, note, _now(), clean_work_kind(work_kind)),
    )
    return cur.lastrowid


def update_type(conn, type_id: int, name: str, color: str, note: str = '', work_kind: str = 'auto') -> None:
    conn.execute(
        "UPDATE shift_types SET name=?, color=?, note=?, work_kind=? WHERE id=?",
        (name, color, note, clean_work_kind(work_kind), type_id),
    )


def delete_type(conn, type_id: int) -> None:
    conn.execute("DELETE FROM shift_types WHERE id=?", (type_id,))


def month_days(conn, identity_id: int, year: int, month: int) -> dict:
    """某月每天的排班：{ 'YYYY-MM-DD': {type_id, name, color} }"""
    prefix = f"{year:04d}-{month:02d}-"
    rows = conn.execute(
        "SELECT d.day, d.type_id, t.name, t.color FROM shift_days d "
        "JOIN shift_types t ON t.id = d.type_id WHERE d.identity_id=? AND d.day LIKE ?",
        (identity_id, prefix + "%"),
    ).fetchall()
    return {r["day"]: {"type_id": r["type_id"], "name": r["name"], "color": r["color"]} for r in rows}


def set_day(conn, identity_id: int, day: str, type_id) -> None:
    """type_id 为 None 表示清除这天。"""
    if type_id is None:
        conn.execute("DELETE FROM shift_days WHERE identity_id=? AND day=?", (identity_id, day))
        return
    conn.execute(
        "INSERT INTO shift_days(identity_id,day,type_id) VALUES(?,?,?) "
        "ON CONFLICT(identity_id,day) DO UPDATE SET type_id=excluded.type_id",
        (identity_id, day, int(type_id)),
    )


def set_days(conn, identity_id: int, entries: list[dict]) -> None:
    """批量写多天；每项 {day, type_id}，None 表示清除。"""
    for entry in entries:
        set_day(conn, identity_id, entry["day"], entry.get("type_id"))

def month_notes(conn, identity_id: int, year: int, month: int) -> dict:
    """某月每天的备注：{ 'YYYY-MM-DD': note }（与是否标班无关）。"""
    prefix = f"{year:04d}-{month:02d}-"
    rows = conn.execute(
        "SELECT day, note FROM shift_day_notes WHERE identity_id=? AND day LIKE ?",
        (identity_id, prefix + "%"),
    ).fetchall()
    return {r["day"]: r["note"] for r in rows}


def set_day_note(conn, identity_id: int, day: str, note: str) -> None:
    """写单天备注；空备注表示删除该天备注（不影响标班）。"""
    note = (note or "").strip()
    if not note:
        conn.execute("DELETE FROM shift_day_notes WHERE identity_id=? AND day=?", (identity_id, day))
        return
    conn.execute(
        "INSERT INTO shift_day_notes(identity_id,day,note,updated_at) VALUES(?,?,?,?) "
        "ON CONFLICT(identity_id,day) DO UPDATE SET note=excluded.note, updated_at=excluded.updated_at",
        (identity_id, day, note, _now()),
    )



def day_state(conn, identity_id: int, day) -> tuple[bool, tuple[int, ...]]:
    """某天是否算工作日，以及这天排了哪些班种。

    返回 ``(is_workday, type_ids)``。没排班时沿用周一至周五；排了班就按班种的
    ``work_kind`` 判断。待办的"按排班 + 指定班种"需要同时拿到 type_id，所以把
    两件事放在同一次查询里，避免每个任务每天回查两遍。
    """
    day_key = day.isoformat() if hasattr(day, "isoformat") else str(day)[:10]
    rows = conn.execute(
        "SELECT d.type_id, t.work_kind FROM shift_days d "
        "JOIN shift_types t ON t.id = d.type_id "
        "WHERE d.identity_id=? AND d.day=?",
        (int(identity_id), day_key),
    ).fetchall()
    if not rows:
        try:
            weekday = date.fromisoformat(day_key).isoweekday()
        except ValueError:
            return True, ()
        return weekday <= 5, ()
    kinds = [clean_work_kind(r["work_kind"]) for r in rows]
    type_ids = tuple(int(r["type_id"]) for r in rows if r["type_id"] is not None)
    if "work" in kinds:
        return True, type_ids
    if "off" in kinds:
        return False, type_ids
    # 排了班但班种没表态：默认就是上班
    return True, type_ids


def is_workday(conn, identity_id: int, day) -> bool:
    """这天算不算工作日：先看排班上的班种，没排班就按周一至周五。"""
    return day_state(conn, identity_id, day)[0]
