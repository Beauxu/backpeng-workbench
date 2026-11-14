"""排班表：班种（shift_types）+ 每天的排班（shift_days），按身份隔离。"""

from __future__ import annotations

from datetime import datetime, timezone


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def list_types(conn, identity_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT id, name, color, note, sort FROM shift_types WHERE identity_id=? ORDER BY sort, id",
        (identity_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def add_type(conn, identity_id: int, name: str, color: str, note: str = '') -> int:
    cur = conn.execute(
        "INSERT INTO shift_types(identity_id,name,color,note,sort,created_at) VALUES(?,?,?,?,0,?)",
        (identity_id, name, color, note, _now()),
    )
    return cur.lastrowid


def update_type(conn, type_id: int, name: str, color: str, note: str = '') -> None:
    conn.execute("UPDATE shift_types SET name=?, color=?, note=? WHERE id=?", (name, color, note, type_id))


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
