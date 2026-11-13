"""客户档案：自由层级树 + 自定义字段档案。

- customer_nodes：树（按身份隔离，层级不限深度）
- customer_fields：用户自定义的信息类别（如 房号/面积/户型），按身份管理
- customers：档案，fields 是 {字段名: 值} 的 JSON；真正杂的信息进 note
- 搜索覆盖 姓名/电话/备注/字段值，人和 AI 都能快速找到
"""
from __future__ import annotations

import json
from datetime import datetime, timezone


def _now() -> str:
    return datetime.now(timezone.utc).isoformat()


def tree(conn, identity_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT n.id, n.parent_id, n.name, n.sort, "
        "(SELECT COUNT(*) FROM customers c WHERE c.node_id = n.id) AS customer_count "
        "FROM customer_nodes n WHERE n.identity_id=? ORDER BY n.sort, n.id",
        (identity_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def list_fields(conn, identity_id: int) -> list[dict]:
    rows = conn.execute(
        "SELECT id, name, type, options, sort FROM customer_fields WHERE identity_id=? ORDER BY sort, id",
        (identity_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def _with_fields(row: dict) -> dict:
    try:
        row["fields"] = json.loads(row.get("fields") or "{}")
    except (ValueError, TypeError):
        row["fields"] = {}
    return row


def list_customers(conn, identity_id: int, node_id: int | None, query: str, limit: int = 100) -> list[dict]:
    if query:
        like = f"%{query}%"
        rows = conn.execute(
            "SELECT * FROM customers WHERE identity_id=? AND (name LIKE ? OR phone LIKE ? OR note LIKE ? OR fields LIKE ?) "
            "ORDER BY updated_at DESC LIMIT ?",
            (identity_id, like, like, like, like, limit),
        ).fetchall()
    elif node_id:
        rows = conn.execute(
            "SELECT * FROM customers WHERE identity_id=? AND node_id=? ORDER BY name LIMIT ?",
            (identity_id, node_id, limit),
        ).fetchall()
    else:
        rows = conn.execute(
            "SELECT * FROM customers WHERE identity_id=? ORDER BY updated_at DESC LIMIT ?",
            (identity_id, limit),
        ).fetchall()
    return [_with_fields(dict(r)) for r in rows]


def search_for_ai(conn, identity_id: int, query: str, limit: int = 20) -> list[dict]:
    rows = list_customers(conn, identity_id, None, query, limit)
    nodes = {n["id"]: n for n in tree(conn, identity_id)}

    def path(node_id):
        parts, seen, cur = [], set(), nodes.get(node_id)
        while cur and cur["id"] not in seen:
            seen.add(cur["id"])
            parts.insert(0, cur["name"])
            cur = nodes.get(cur["parent_id"])
        return " / ".join(parts)

    return [{
        "name": r["name"], "phone": r["phone"], "fields": r["fields"], "note": r["note"],
        "path": path(r["node_id"]),
    } for r in rows]


def add_node(conn, identity_id: int, parent_id, name: str) -> int:
    cur = conn.execute(
        "INSERT INTO customer_nodes(identity_id,parent_id,name,sort,created_at) VALUES(?,?,?,0,?)",
        (identity_id, parent_id, name, _now()),
    )
    return cur.lastrowid


def rename_node(conn, node_id: int, name: str) -> None:
    conn.execute("UPDATE customer_nodes SET name=? WHERE id=?", (name, node_id))


def delete_node(conn, node_id: int) -> None:
    conn.execute("UPDATE customers SET node_id=NULL WHERE node_id=?", (node_id,))
    conn.execute("DELETE FROM customer_nodes WHERE id=?", (node_id,))


def add_field(conn, identity_id: int, name: str, ftype: str = 'text', options: str = '') -> int:
    cur = conn.execute(
        "INSERT INTO customer_fields(identity_id,name,type,options,sort,created_at) VALUES(?,?,?,?,0,?)",
        (identity_id, name, ftype, options, _now()),
    )
    return cur.lastrowid


def update_field(conn, field_id: int, name: str, ftype: str, options: str) -> None:
    conn.execute("UPDATE customer_fields SET name=?, type=?, options=? WHERE id=?", (name, ftype, options, field_id))


def delete_field(conn, field_id: int) -> None:
    conn.execute("DELETE FROM customer_fields WHERE id=?", (field_id,))


def add_customer(conn, identity_id: int, node_id, name: str, phone: str, fields: dict, note: str) -> int:
    cur = conn.execute(
        "INSERT INTO customers(identity_id,node_id,name,phone,fields,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)",
        (identity_id, node_id, name, phone, json.dumps(fields or {}, ensure_ascii=False), note, _now(), _now()),
    )
    return cur.lastrowid


def update_customer(conn, customer_id: int, name: str, phone: str, fields: dict, note: str, node_id) -> None:
    conn.execute(
        "UPDATE customers SET name=?,phone=?,fields=?,note=?,node_id=?,updated_at=? WHERE id=?",
        (name, phone, json.dumps(fields or {}, ensure_ascii=False), note, node_id, _now(), customer_id),
    )


def delete_customer(conn, customer_id: int) -> None:
    conn.execute("DELETE FROM customers WHERE id=?", (customer_id,))
