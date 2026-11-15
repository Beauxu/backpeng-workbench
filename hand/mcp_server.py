#!/usr/bin/env python3
"""EkkoHand MCP server — Ekko(脑子) 与 hand_hub(手) 之间的 stdio MCP 桥。

设计约束
* 零第三方依赖：Ekko 用 `python3 -m hand.mcp_server` 拉起即可，不需要在
  Ekko 的 venv 里装 mcp SDK（照抄 box_mcp_bridge.py 的取舍）。
* 工具命名**镜像 box 云电脑**（screenshot / read_file / shell …）：模型在
  「我的 Mac」和「云电脑」之间切换时不需要重学一套工具名，换的只是 backend。
* 只有 JSON-RPC 走 stdout，日志一律 stderr。

P1 只暴露两个工具：list_devices、screenshot。其余等体积验证过再加。
"""
from __future__ import annotations

import base64
import json
import os
import sys
import time
import urllib.error
import urllib.request
import uuid
from pathlib import Path

HUB = os.environ.get("HAND_HUB_URL", "http://127.0.0.1:8770")
SERVER_NAME = "ekko-hand"
SERVER_VERSION = "0.1.0"

# 截图落地目录。Ekko 存消息时会把 data:image 全部改写成 [screenshot]，
# 只把 base64 塞进 MCP content 是看不到图的；必须存成文件、给一个能打开的路径。
SHOTS_DIR = Path(os.environ.get("HAND_SHOTS_DIR") or (Path(__file__).resolve().parent / "shots"))
SHOTS_KEEP = int(os.environ.get("HAND_SHOTS_KEEP") or "200")
SHOTS_TTL_HOURS = float(os.environ.get("HAND_SHOTS_TTL_HOURS") or "72")

TOOLS = [
    {
        "name": "list_devices",
        "description": (
            "List the user's own computers connected through EkkoHand, with online/offline "
            "status and last-seen time. Call this before acting on a device when you are not "
            "sure which devices exist or whether one is online."
        ),
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
        "annotations": {"readOnlyHint": True},
    },
    {
        "name": "screenshot",
        "description": (
            "Look at a user's own computer screen: a read-only screenshot of the whole screen, "
            "scaled so its long edge is at most max_edge (default 1024, 0 for full size). "
            "This shows the real desktop of that machine, not the server's virtual desktop."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "device_id": {"type": "string",
                              "description": "Device id from list_devices; omit for the only/first online device."},
                "max_edge": {"type": "integer",
                             "description": "Scale the screenshot so its long edge is at most this many pixels; default 1024, 0 for full size."},
            },
            "additionalProperties": False,
        },
        "annotations": {"readOnlyHint": True},
    },
]


def log(msg: str) -> None:
    sys.stderr.write(f"[ekko-hand] {msg}\n")
    sys.stderr.flush()


def hub_post(path: str, payload: dict, timeout: float = 30.0) -> tuple[int, dict]:
    req = urllib.request.Request(
        HUB + path,
        data=json.dumps(payload).encode(),
        method="POST",
        headers={"Content-Type": "application/json"},
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return resp.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            return exc.code, json.loads(raw)
        except ValueError:
            return exc.code, {"error": raw[:300]}
    except urllib.error.URLError as exc:
        return 0, {"error": f"hand_hub 未运行或不可达：{exc}"}


def hub_get(path: str) -> dict:
    try:
        with urllib.request.urlopen(HUB + path, timeout=5) as resp:
            return json.loads(resp.read().decode("utf-8", "replace") or "{}")
    except Exception:  # noqa: BLE001
        return {}


def pick_device(explicit: str | None) -> tuple[str | None, str | None, str | None]:
    """返回 (device_id, device_name, error)。"""
    data = hub_get("/terminals")
    terms = data.get("terminals") or []
    if explicit:
        for t in terms:
            if t["device_id"] == explicit:
                if t["status"] != "online":
                    return None, None, f"设备「{t['name']}」当前离线，任务未下发（不会自动改派到别的机器）。"
                return t["device_id"], t["name"], None
        return None, None, f"没有 id 为 {explicit} 的设备"
    if not terms:
        return None, None, "还没有任何设备配对。请在工作台生成配对码，在本机装 EkkoHand 配对。"
    online = [t for t in terms if t["status"] == "online"]
    if not online:
        names = "、".join(t["name"] for t in terms)
        return None, None, f"设备「{names}」当前离线，任务未下发（不会自动改派到别的机器）。"
    return online[0]["device_id"], online[0]["name"], None


def tool_list_devices() -> dict:
    data = hub_get("/terminals")
    terms = data.get("terminals") or []
    if not terms:
        text = "还没有设备配对。"
    else:
        lines = []
        for t in terms:
            seen = t.get("idle_seconds")
            lines.append(f"- {t['name']}（{t['device_id']}）{t['status']}，"
                         f"能力 {','.join(t.get('caps') or [])}，"
                         f"上次活跃 {seen}s 前" if seen is not None else
                         f"- {t['name']}（{t['device_id']}）{t['status']}")
        text = "已配对的设备：\n" + "\n".join(lines)
    return {"content": [{"type": "text", "text": text}], "isError": False}


def save_shot(png_b64: str) -> str | None:
    """把截图落盘并返回可展示的绝对路径；失败返回 None（不影响工具本身成功）。

    为什么必须给绝对路径：Ekko 的 MarkdownRenderer 只把以 `/` 开头的路径
    当成文件（相对路径会被浏览器当成 /ekko/... 静态资源而 404），而服务端
    `resolveProfileFilePath` 又会拒绝前导 `/` 的相对路径写法，只有绝对路径
    走 `validatePath`，由 Ekko 的 /api/studio/files/download 直接读盘。
    """
    try:
        SHOTS_DIR.mkdir(parents=True, exist_ok=True)
        name = f"{uuid.uuid4().hex}.png"
        shot = SHOTS_DIR / name
        shot.write_bytes(base64.b64decode(png_b64))
    except Exception as exc:  # noqa: BLE001
        log(f"save_shot failed: {exc}")
        return None
    prune_shots()
    return str(shot.resolve())


def prune_shots() -> None:
    """先删超过 SHOTS_TTL_HOURS 的过期截图，再兜底只保留最近 SHOTS_KEEP 张。"""
    try:
        cutoff = time.time() - SHOTS_TTL_HOURS * 3600
        kept = []
        for path in SHOTS_DIR.glob("*.png"):
            try:
                mtime = path.stat().st_mtime
            except OSError:
                continue
            if mtime < cutoff:
                path.unlink(missing_ok=True)
                continue
            kept.append((mtime, path))
        kept.sort(key=lambda item: item[0], reverse=True)
        for _, stale in kept[SHOTS_KEEP:]:
            stale.unlink(missing_ok=True)
    except Exception as exc:  # noqa: BLE001
        log(f"prune_shots failed: {exc}")


def tool_screenshot(args: dict) -> dict:
    device_id, device_name, err = pick_device(args.get("device_id"))
    if err:
        return {"content": [{"type": "text", "text": err}], "isError": True}
    max_edge = args.get("max_edge", 1024)
    status, body = hub_post("/rpc", {
        "device_id": device_id,
        "method": "screenshot",
        "params": {"max_edge": max_edge},
        "timeout": 45,
    }, timeout=60)
    if status != 200 or not body.get("ok"):
        msg = body.get("error") or body.get("result", {}).get("error") or f"hub 返回 {status}"
        return {"content": [{"type": "text", "text": f"截屏失败：{msg}"}], "isError": True}
    res = body.get("result") or {}
    b64 = res.get("png_b64")
    if not b64:
        return {"content": [{"type": "text", "text": "设备未返回图片数据"}], "isError": True}
    w, h = res.get("width"), res.get("height")
    caption = f"{res.get('device_name') or device_name or device_id} 的屏幕 {w}×{h}"
    if res.get("scaled"):
        caption += "（已缩放）"

    content: list[dict] = [{"type": "text", "text": caption}]
    url = save_shot(b64)
    if url:
        content.append({
            "type": "text",
            "text": (
                f"\n\n![{caption}]({url})\n\n"
                "（给用户看的：回复里请把上面这行图片 markdown 原样贴出来，"
                "用户才能在会话里直接看到这张截图。）"
            ),
        })
    content.append({"type": "image", "data": b64, "mimeType": "image/png"})
    return {"content": content, "isError": False}


def call_tool(name: str, args: dict) -> dict:
    if name == "list_devices":
        return tool_list_devices()
    if name == "screenshot":
        return tool_screenshot(args)
    return {"content": [{"type": "text", "text": f"未知工具 {name}"}], "isError": True}


def reply(msg_id, result=None, error=None) -> None:
    out = {"jsonrpc": "2.0", "id": msg_id}
    if error is not None:
        out["error"] = error
    else:
        out["result"] = result
    sys.stdout.write(json.dumps(out, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle(msg: dict) -> None:
    method = msg.get("method") or ""
    msg_id = msg.get("id")
    params = msg.get("params") or {}
    if msg_id is None:  # 通知，不回包
        return
    try:
        if method == "initialize":
            want = params.get("protocolVersion") or "2024-11-05"
            return reply(msg_id, {
                "protocolVersion": want,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            })
        if method == "ping":
            return reply(msg_id, {})
        if method == "tools/list":
            return reply(msg_id, {"tools": TOOLS})
        if method == "tools/call":
            name = params.get("name") or ""
            args = params.get("arguments") or {}
            return reply(msg_id, call_tool(name, args))
        if method in ("resources/list", "prompts/list"):
            return reply(msg_id, {"resources": []} if method.startswith("resources") else {"prompts": []})
        return reply(msg_id, error={"code": -32601, "message": f"method not found: {method}"})
    except Exception as exc:  # noqa: BLE001
        log(f"{method} failed: {exc}")
        return reply(msg_id, error={"code": -32603, "message": f"{type(exc).__name__}: {exc}"})


def main() -> None:
    log(f"ready, hub={HUB}")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            log(f"bad json: {line[:120]}")
            continue
        if isinstance(msg, list):  # 少见：batch
            for m in msg:
                handle(m)
        else:
            handle(msg)


if __name__ == "__main__":
    main()