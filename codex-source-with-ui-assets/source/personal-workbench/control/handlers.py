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
import os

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


def customers_tree(ctx, args, dry_run):
    from services import customers as svc
    return {"result": {"nodes": svc.tree(ctx["conn"], int(args["identity_id"]))}, "diff": None, "undo": None}


def customers_fields(ctx, args, dry_run):
    from services import customers as svc
    return {"result": {"fields": svc.list_fields(ctx["conn"], int(args["identity_id"]))}, "diff": None, "undo": None}


def customers_search(ctx, args, dry_run):
    from services import customers as svc
    rows = svc.search_for_ai(ctx["conn"], int(args["identity_id"]), str(args["query"]), int(args.get("limit", 20)))
    return {"result": {"results": rows}, "diff": None, "undo": None}


def customers_list(ctx, args, dry_run):
    from services import customers as svc
    rows = svc.list_customers(ctx["conn"], int(args["identity_id"]), args.get("node_id"), "", int(args.get("limit", 100)))
    return {"result": {"customers": rows}, "diff": None, "undo": None}


def customers_add(ctx, args, dry_run):
    from services import customers as svc
    payload = {
        "identity_id": int(args["identity_id"]),
        "node_id": args.get("node_id"),
        "name": str(args["name"]).strip(),
        "phone": str(args.get("phone") or ""),
        "fields": args.get("fields") if isinstance(args.get("fields"), dict) else {},
        "note": str(args.get("note") or ""),
    }
    if dry_run:
        return {"result": {"would_create": payload}, "diff": {"create": {"table": "customers", **payload}}, "undo": None}
    cid = svc.add_customer(ctx["conn"], payload["identity_id"], payload["node_id"], payload["name"], payload["phone"], payload["fields"], payload["note"])
    return {"result": {"ok": True, "id": cid}, "diff": {"create": {"table": "customers", "id": cid}}, "undo": {"op": "delete_customer_row", "id": cid}}


def customers_update(ctx, args, dry_run):
    from services import customers as svc
    cid = int(args["customer_id"])
    conn = ctx["conn"]
    before = conn.execute("SELECT * FROM customers WHERE id=?", (cid,)).fetchone()
    if not before:
        raise ValueError("客户不存在。")
    before = dict(before)
    payload = {
        "name": str(args.get("name") or before["name"]),
        "phone": str(args.get("phone") if args.get("phone") is not None else before["phone"]),
        "fields": args.get("fields") if isinstance(args.get("fields"), dict) else json.loads(before["fields"] or "{}"),
        "note": str(args.get("note") if args.get("note") is not None else before["note"]),
        "node_id": args.get("node_id") if args.get("node_id") is not None else before["node_id"],
    }
    if dry_run:
        return {"result": {"would_update": {"id": cid, **payload}}, "diff": {"update": {"table": "customers", "id": cid, **payload}}, "undo": None}
    svc.update_customer(conn, cid, payload["name"], payload["phone"], payload["fields"], payload["note"], payload["node_id"])
    return {"result": {"ok": True}, "diff": {"update": {"table": "customers", "id": cid}}, "undo": {"op": "restore_customer_row", "before": before}}


def customers_add_node(ctx, args, dry_run):
    from services import customers as svc
    payload = {"identity_id": int(args["identity_id"]), "parent_id": args.get("parent_id"), "name": str(args["name"]).strip()}
    if dry_run:
        return {"result": {"would_create": payload}, "diff": {"create": {"table": "customer_nodes", **payload}}, "undo": None}
    nid = svc.add_node(ctx["conn"], payload["identity_id"], payload["parent_id"], payload["name"])
    return {"result": {"ok": True, "id": nid}, "diff": {"create": {"table": "customer_nodes", "id": nid}}, "undo": {"op": "delete_customer_node_row", "id": nid}}


def customers_add_field(ctx, args, dry_run):
    from services import customers as svc
    payload = {"identity_id": int(args["identity_id"]), "name": str(args["name"]).strip(),
               "type": str(args.get("type") or "text"), "options": str(args.get("options") or "")}
    if dry_run:
        return {"result": {"would_create": payload}, "diff": {"create": {"table": "customer_fields", **payload}}, "undo": None}
    fid = svc.add_field(ctx["conn"], payload["identity_id"], payload["name"], payload["type"], payload["options"])
    return {"result": {"ok": True, "id": fid}, "diff": {"create": {"table": "customer_fields", "id": fid}}, "undo": {"op": "delete_customer_field_row", "id": fid}}


def customers_delete(ctx, args, dry_run):
    from services import customers as svc
    cid = int(args["customer_id"])
    before = ctx["conn"].execute("SELECT * FROM customers WHERE id=?", (cid,)).fetchone()
    if not before:
        raise ValueError("客户不存在。")
    before = dict(before)
    if dry_run:
        return {"result": {"would_delete": {"id": cid, "name": before["name"]}}, "diff": {"delete": {"table": "customers", "id": cid, "name": before["name"]}}, "undo": None}
    svc.delete_customer(ctx["conn"], cid)
    return {"result": {"ok": True}, "diff": {"delete": {"table": "customers", "id": cid}}, "undo": {"op": "restore_customer_row", "before": dict(before)}}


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


# ---------------------------------------------------------------- hand（用户本机执行端）
_HAND_HUB = (os.environ.get("HAND_HUB_URL") or "http://127.0.0.1:8770").rstrip("/")


def _hand_call(path, payload=None, timeout=10.0, method=None):
    """调用本机 hand hub。hub 只绑 127.0.0.1，工作台是同机代理，不对外暴露。"""
    import urllib.error
    import urllib.parse
    import urllib.request

    data = None
    headers = {"Accept": "application/json"}
    if payload is not None:
        data = json.dumps(payload).encode("utf-8")
        headers["Content-Type"] = "application/json"
    req = urllib.request.Request(
        _HAND_HUB + path,
        data=data,
        headers=headers,
        method=method or ("POST" if data is not None else "GET"),
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        body_text = exc.read().decode("utf-8", "replace")
        try:
            detail = json.loads(body_text).get("error") or body_text[:200]
        except ValueError:
            detail = body_text[:200]
        raise RuntimeError("hand hub %s: %s" % (exc.code, detail)) from exc
    return json.loads(raw) if raw else {}


def _hand_terminals():
    return _hand_call("/terminals")


def _hand_paircode():
    return _hand_call("/paircode")


def _hand_new_paircode():
    return _hand_call("/newcode", payload={})


def _hand_forget_device(device_id):
    import urllib.parse

    target = urllib.parse.quote(str(device_id), safe="")
    return _hand_call("/devices/" + target, method="DELETE")


def _hand_rename_device(device_id, name):
    return _hand_call("/rename", payload={"device_id": device_id, "name": name})


def _hand_online_device(preferred=None):
    try:
        data = _hand_terminals()
    except Exception as exc:
        return None, f"hand hub 不可用：{exc}"
    items = [t for t in (data.get("terminals") or []) if t.get("status") == "online"]
    if preferred:
        for t in items:
            if t.get("device_id") == preferred:
                return t.get("device_id"), None
        return None, f"设备 {preferred} 不在线"
    if not items:
        return None, "没有在线的本机设备（用户需要先在自己电脑上打开 EkkoHand 并连接）"
    return items[0].get("device_id"), None


def hand_list_devices(ctx, args, dry_run):
    try:
        return {"result": _hand_terminals(), "diff": None, "undo": None}
    except Exception as exc:
        return {"result": {"terminals": [], "error": f"hand hub 不可用：{exc}"}, "diff": None, "undo": None}


def hand_screenshot(ctx, args, dry_run):
    import base64
    import os
    import urllib.request
    import uuid

    device, err = _hand_online_device(args.get("device"))
    if err:
        return {"result": {"error": err}, "diff": None, "undo": None}
    body = json.dumps({"device_id": device, "method": "screenshot", "params": {}, "timeout": 25}).encode("utf-8")
    req = urllib.request.Request(
        _HAND_HUB + "/rpc", data=body, headers={"Content-Type": "application/json"}, method="POST"
    )
    try:
        with urllib.request.urlopen(req, timeout=45) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except Exception as exc:
        return {"result": {"error": f"截图请求失败：{exc}"}, "diff": None, "undo": None}
    if not payload.get("ok"):
        return {"result": {"error": str(payload.get("error") or payload)[:300]}, "diff": None, "undo": None}
    result = payload.get("result") or {}
    b64 = result.get("png_b64") or ""
    if not b64:
        return {"result": {"error": "设备没有返回图像"}, "diff": None, "undo": None}
    # 与 server.py 的 /shots/ 路由保持同一口径：优先环境变量，其次按项目层级回退。
    shots = os.path.normpath(
        os.environ.get("HAND_SHOTS_DIR")
        or os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "..", "..", "..", "hand", "shots")
    )
    os.makedirs(shots, exist_ok=True)
    shot_name = f"{uuid.uuid4().hex}.png"
    path = os.path.join(shots, shot_name)
    with open(path, "wb") as fh:
        fh.write(base64.b64decode(b64))
    try:  # 过期截图（72h）先清，再按数量兜底保留最近 200 张
        import time

        cutoff = time.time() - 72 * 3600
        kept = []
        for name in os.listdir(shots):
            if not name.endswith(".png"):
                continue
            full = os.path.join(shots, name)
            try:
                mtime = os.path.getmtime(full)
            except OSError:
                continue
            if mtime < cutoff:
                try:
                    os.remove(full)
                except OSError:
                    pass
                continue
            kept.append((mtime, full))
        kept.sort(reverse=True)
        for _, stale in kept[200:]:
            try:
                os.remove(stale)
            except OSError:
                pass
    except Exception:
        pass
    caption = result.get("caption") or "我的屏幕"
    return {
        "result": {
            "device": device,
            "path": path,
            "markdown": "![%s](/shots/%s)" % (caption, shot_name),
            "hint": "把 markdown 原样贴进回复正文，用户才能直接看到这张图。",
        },
        "diff": None,
        "undo": None,
    }


def _hand_rpc(device: str, method: str, params: dict, timeout: float = 45.0) -> dict:
    """把一条指令转给用户本机的 agent，同步等结果。失败抛 RuntimeError（含设备给出的原因）。"""
    import urllib.error
    import urllib.request

    body = json.dumps({
        "device_id": device,
        "method": method,
        "params": params,
        "timeout": min(timeout, 120.0),
    }).encode("utf-8")
    req = urllib.request.Request(
        _HAND_HUB + "/rpc", data=body,
        headers={"Content-Type": "application/json"}, method="POST",
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout + 15) as resp:
            payload = json.loads(resp.read().decode("utf-8"))
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        raise RuntimeError("设备请求失败（%s）：%s" % (exc.code, raw[:200])) from exc
    except Exception as exc:  # noqa: BLE001
        raise RuntimeError("设备请求失败：%s" % exc) from exc
    if not payload.get("ok"):
        raise RuntimeError(str(payload.get("error") or payload)[:300])
    return payload.get("result") or {}


def _hand_simple(method: str, args: dict, params: dict):
    """所有 hand.* 结果统一形状：{result:{device,...}, diff, undo}。"""
    device, err = _hand_online_device(args.get("device"))
    if err:
        return {"result": {"error": err}, "diff": None, "undo": None}
    try:
        result = _hand_rpc(device, method, params)
    except RuntimeError as exc:
        return {"result": {"error": str(exc)}, "diff": None, "undo": None}
    return {"result": {"device": device, **(result if isinstance(result, dict) else {"value": result})},
            "diff": None, "undo": None}


def hand_fs_list(ctx, args, dry_run):
    return _hand_simple("fs.list", args, {
        "path": args.get("path") or "~",
        "limit": int(args.get("limit") or 200),
        "hidden": bool(args.get("hidden")),
    })


def hand_fs_read(ctx, args, dry_run):
    return _hand_simple("fs.read", args, {
        "path": args.get("path") or "",
        "max_bytes": int(args.get("max_bytes") or 400_000),
    })


def hand_fs_write(ctx, args, dry_run):
    device, err = _hand_online_device(args.get("device"))
    if err:
        return {"result": {"error": err}, "diff": None, "undo": None}
    path = str(args.get("path") or "")
    content = str(args.get("content") or "")
    mode = str(args.get("mode") or "overwrite")
    preview = content if len(content) <= 1200 else content[:1200] + "…（共 %d 字符）" % len(content)
    diff = {"write": {"device": device, "path": path, "mode": mode, "bytes": len(content.encode("utf-8")),
                      "preview": preview}}
    if dry_run:
        return {"result": {"would_write": diff["write"]}, "diff": diff, "undo": None}
    try:
        result = _hand_rpc(device, "fs.write", {"path": path, "content": content, "mode": mode})
    except RuntimeError as exc:
        return {"result": {"error": str(exc)}, "diff": None, "undo": None}
    return {"result": {"device": device, **result}, "diff": diff, "undo": None}


def hand_script_run(ctx, args, dry_run):
    device, err = _hand_online_device(args.get("device"))
    if err:
        return {"result": {"error": err}, "diff": None, "undo": None}
    script = str(args.get("script") or "")
    diff = {"run": {"device": device, "script": script[:1500], "cwd": args.get("cwd") or "~",
                    "timeout": args.get("timeout") or 30}}
    if dry_run:
        return {"result": {"would_run": diff["run"]}, "diff": diff, "undo": None}
    try:
        result = _hand_rpc(device, "script.run", {
            "script": script,
            "cwd": args.get("cwd") or "~",
            "timeout": float(args.get("timeout") or 30),
            "shell": args.get("shell") or "",
        }, timeout=float(args.get("timeout") or 30))
    except RuntimeError as exc:
        return {"result": {"error": str(exc)}, "diff": None, "undo": None}
    return {"result": {"device": device, **result}, "diff": diff, "undo": None}


def hand_input_click(ctx, args, dry_run):
    return _hand_simple("input.click", args, {"x": int(args.get("x") or 0), "y": int(args.get("y") or 0)})


def hand_input_type(ctx, args, dry_run):
    return _hand_simple("input.type", args, {"text": str(args.get("text") or "")})


def hand_input_key(ctx, args, dry_run):
    return _hand_simple("input.key", args, {"keys": str(args.get("keys") or "")})


def hand_fs_delete(ctx, args, dry_run):
    device, err = _hand_online_device(args.get("device"))
    if err:
        return {"result": {"error": err}, "diff": None, "undo": None}
    path = str(args.get("path") or "")
    recursive = bool(args.get("recursive"))
    diff = {"delete": {"device": device, "path": path, "recursive": recursive,
                       "note": "不可恢复；目录会连同其下全部内容一起删除"}}
    if dry_run:
        return {"result": {"would_delete": diff["delete"]}, "diff": diff, "undo": None}
    try:
        result = _hand_rpc(device, "fs.delete", {"path": path, "recursive": recursive})
    except RuntimeError as exc:
        return {"result": {"error": str(exc)}, "diff": None, "undo": None}
    return {"result": {"device": device, **result}, "diff": diff, "undo": None}


def hand_fs_move(ctx, args, dry_run):
    device, err = _hand_online_device(args.get("device"))
    if err:
        return {"result": {"error": err}, "diff": None, "undo": None}
    src = str(args.get("from") or "")
    dst = str(args.get("to") or "")
    overwrite = bool(args.get("overwrite"))
    diff = {"move": {"device": device, "from": src, "to": dst, "overwrite": overwrite}}
    if dry_run:
        return {"result": {"would_move": diff["move"]}, "diff": diff, "undo": None}
    try:
        result = _hand_rpc(device, "fs.move", {"from": src, "to": dst, "overwrite": overwrite})
    except RuntimeError as exc:
        return {"result": {"error": str(exc)}, "diff": None, "undo": None}
    return {"result": {"device": device, **result}, "diff": diff, "undo": None}


def hand_app_list(ctx, args, dry_run):
    return _hand_simple("app.list", args, {
        "query": str(args.get("query") or ""),
        "limit": int(args.get("limit") or 200),
    })


def hand_app_launch(ctx, args, dry_run):
    device, err = _hand_online_device(args.get("device"))
    if err:
        return {"result": {"error": err}, "diff": None, "undo": None}
    name = str(args.get("name") or "")
    path = str(args.get("path") or "")
    diff = {"launch": {"device": device, "name": name, "path": path}}
    if dry_run:
        return {"result": {"would_launch": diff["launch"]}, "diff": diff, "undo": None}
    try:
        result = _hand_rpc(device, "app.launch", {"name": name, "path": path})
    except RuntimeError as exc:
        return {"result": {"error": str(exc)}, "diff": None, "undo": None}
    return {"result": {"device": device, **result}, "diff": diff, "undo": None}


def hand_input_drag(ctx, args, dry_run):
    return _hand_simple("input.drag", args, {
        "x1": int(args.get("x1") or 0), "y1": int(args.get("y1") or 0),
        "x2": int(args.get("x2") or 0), "y2": int(args.get("y2") or 0),
        "steps": int(args.get("steps") or 12),
    })


def hand_input_scroll(ctx, args, dry_run):
    return _hand_simple("input.scroll", args, {"amount": int(args.get("amount") or 0)})


def hand_window_list(ctx, args, dry_run):
    """Windows：列所有可见顶层窗口（前台排前面），给后续 ui.* 定位用。"""
    return _hand_simple("window.list", args, {"query": str(args.get("query") or "")})


def _uia_args(args: dict) -> dict:
    return {
        "pid": int(args.get("pid") or 0),
        "title": str(args.get("title") or ""),
        "name": str(args.get("name") or ""),
        "automation_id": str(args.get("automation_id") or ""),
    }


def hand_ui_tree(ctx, args, dry_run):
    """Windows：导出某个窗口的控件树（名字/类型/AutomationId/矩形/可用模式）。"""
    params = _uia_args(args)
    params["depth"] = int(args.get("depth") or 3)
    params["max_nodes"] = int(args.get("max_nodes") or 400)
    return _hand_simple("ui.tree", args, params)


def hand_ui_find(ctx, args, dry_run):
    """Windows：按 Name / AutomationId 找控件，回候选与中心点坐标。"""
    params = _uia_args(args)
    params["control_type"] = str(args.get("control_type") or "")
    params["limit"] = int(args.get("limit") or 20)
    return _hand_simple("ui.find", args, params)


def hand_ui_invoke(ctx, args, dry_run):
    """Windows：对控件直接触发模式（invoke/toggle/select/set_value/...），不依赖坐标。"""
    device, err = _hand_online_device(args.get("device"))
    if err:
        return {"result": {"error": err}, "diff": None, "undo": None}
    params = _uia_args(args)
    params["action"] = str(args.get("action") or "invoke")
    params["value"] = str(args.get("value") or "")
    diff = {"ui_invoke": {"device": device, "target": params.get("name") or params.get("automation_id"),
                          "action": params["action"]}}
    if dry_run:
        return {"result": {"would_invoke": diff["ui_invoke"]}, "diff": diff, "undo": None}
    try:
        result = _hand_rpc(device, "ui.invoke", params)
    except RuntimeError as exc:
        return {"result": {"error": str(exc)}, "diff": None, "undo": None}
    return {"result": {"device": device, **(result if isinstance(result, dict) else {"value": result})},
            "diff": diff, "undo": None}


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
    "workbench.customers_tree": customers_tree,
    "workbench.customers_fields": customers_fields,
    "workbench.customers_search": customers_search,
    "workbench.customers_list": customers_list,
    "workbench.customers_add": customers_add,
    "workbench.customers_update": customers_update,
    "workbench.customers_add_node": customers_add_node,
    "workbench.customers_add_field": customers_add_field,
    "workbench.customers_delete": customers_delete,
    "hand.list_devices": hand_list_devices,
    "hand.screenshot": hand_screenshot,
    "hand.fs_list": hand_fs_list,
    "hand.fs_read": hand_fs_read,
    "hand.fs_write": hand_fs_write,
    "hand.script_run": hand_script_run,
    "hand.input_click": hand_input_click,
    "hand.input_type": hand_input_type,
    "hand.input_key": hand_input_key,
    "hand.input_drag": hand_input_drag,
    "hand.input_scroll": hand_input_scroll,
    "hand.window_list": hand_window_list,
    "hand.ui_tree": hand_ui_tree,
    "hand.ui_find": hand_ui_find,
    "hand.ui_invoke": hand_ui_invoke,
    "hand.fs_delete": hand_fs_delete,
    "hand.fs_move": hand_fs_move,
    "hand.app_list": hand_app_list,
    "hand.app_launch": hand_app_launch,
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
    # ---- 客户档案 ----
    if op == "delete_customer_row":
        conn.execute("DELETE FROM customers WHERE id=?", (int(payload["id"]),))
        return {"op": op, "affected": 1}
    if op == "restore_customer_row":
        row = payload["before"]
        conn.execute(
            "INSERT INTO customers(id,identity_id,node_id,name,phone,fields,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (int(row["id"]), int(row["identity_id"]), row.get("node_id"), row["name"], row.get("phone") or "",
             row.get("fields") or "{}", row.get("note") or "", row.get("created_at") or _iso_now(), row.get("updated_at") or _iso_now()),
        )
        return {"op": op, "restored_id": int(row["id"])}
    if op == "delete_customer_node_row":
        conn.execute("UPDATE customers SET node_id=NULL WHERE node_id=?", (int(payload["id"]),))
        conn.execute("DELETE FROM customer_nodes WHERE id=?", (int(payload["id"]),))
        return {"op": op, "affected": 1}
    if op == "delete_customer_field_row":
        conn.execute("DELETE FROM customer_fields WHERE id=?", (int(payload["id"]),))
        return {"op": op, "affected": 1}
    raise ValueError(f"unknown undo op: {op}")


def load_undo(row: dict) -> dict:
    raw = row.get("undo_json")
    return json.loads(raw) if raw else {}