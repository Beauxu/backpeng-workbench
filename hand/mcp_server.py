#!/usr/bin/env python3
"""EkkoHand MCP server —— 独立的「我的电脑」执行端。

为什么要独立成 server（而不是挂进 workbench-control 能力中枢）：
能力中枢里的工具是按 server 名做「终端隔离」的例外——Ekko 按会话把不属于当前
终端的 server 整组摘掉，但 workbench-control 属于基础设施，永远保留，于是 hand
只能靠一个全局开关顶上。全局开关是单值 + TTL，任何一次没带终端信息的 run 都会
把它打回「开」，模型立刻又看得见 hand——用户选云电脑却截了 Mac 就是这条路径。

现在 hand 自己就是一个 server，Ekko 的 scopeMcpServersByTerminal 天然生效：
选云电脑/服务器时整个 server 被摘掉，模型连工具名都看不到。

实现上不重复造轮子：工具清单与参数从能力中枢的 /api/control/manifest 动态拉取
（只取 hand.*），调用转发到 /api/control/invoke，审批/tier/审计全部沿用能力中枢。

工具名刻意镜像云电脑（screenshot / read_file / shell …），模型在两个后端之间
切换时不用换一套心智。
"""
from __future__ import annotations

import json
import os
import sys
import time
import urllib.error
import urllib.request

BASE = os.environ.get("WORKBENCH_CONTROL_URL", "http://127.0.0.1:8090").rstrip("/")
TOKEN_FILE = os.environ.get("WORKBENCH_CONTROL_TOKEN_FILE", "")
SERVER_NAME = "ekko-hand"
SERVER_VERSION = "0.3.0"
CACHE_TTL = 30.0

# 能力中枢里的 hand.<name> → 模型看到的工具名（镜像 box 云电脑）
TOOL_NAMES = {
    "hand.list_devices": "list_devices",
    "hand.screenshot": "screenshot",
    "hand.fs_list": "list_dir",
    "hand.fs_read": "read_file",
    "hand.fs_write": "write_file",
    "hand.script_run": "shell",
    "hand.input_click": "click",
    "hand.input_type": "type_text",
    "hand.input_key": "press_key",
    "hand.input_drag": "drag",
    "hand.input_scroll": "scroll",
    "hand.fs_delete": "delete_file",
    "hand.fs_move": "move_file",
    "hand.app_list": "list_apps",
    "hand.app_launch": "open_app",
    # Windows 控件级定位（借系统 UIA）：坐标会飘，按控件名找更稳
    "hand.window_list": "list_windows",
    "hand.ui_tree": "ui_tree",
    "hand.ui_find": "find_element",
    "hand.ui_invoke": "ui_action",
}
CAP_FOR_TOOL = {v: k for k, v in TOOL_NAMES.items()}

EXTRA_TOOLS = [
    {
        "name": "apply_receipt",
        "description": "执行一次已向用户展示过 diff、并得到明确同意的破坏性操作（按 receipt）。",
        "inputSchema": {
            "type": "object",
            "properties": {"receipt": {"type": "string"}},
            "required": ["receipt"],
            "additionalProperties": False,
        },
    },
    {
        "name": "undo",
        "description": "撤销一次已执行的操作（按回执）。用户说「撤销/恢复/算了」时使用。",
        "inputSchema": {
            "type": "object",
            "properties": {"receipt": {"type": "string"}},
            "required": ["receipt"],
            "additionalProperties": False,
        },
    },
]

_CACHE = {"at": 0.0, "tools": []}


def log(msg: str) -> None:
    sys.stderr.write(f"[ekko-hand] {msg}\n")
    sys.stderr.flush()


def _token() -> str:
    if not TOKEN_FILE:
        return ""
    try:
        with open(TOKEN_FILE, encoding="utf-8") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def _http(method: str, path: str, payload: dict | None = None, timeout: float = 120.0):
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    req = urllib.request.Request(
        BASE + path,
        data=data,
        method=method,
        headers={
            "Content-Type": "application/json",
            "Authorization": f"Bearer {_token()}",
        },
    )
    try:
        with urllib.request.urlopen(req, timeout=timeout) as resp:
            raw = resp.read().decode("utf-8", "replace")
            return resp.status, (json.loads(raw) if raw.strip() else {})
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            return exc.code, json.loads(raw)
        except ValueError:
            return exc.code, {"error": raw[:300]}
    except Exception as exc:  # noqa: BLE001
        return 0, {"error": f"能力中枢不可达：{exc}"}


def _describe(spec: dict) -> str:
    parts = [str(spec.get("summary") or "")]
    tier = str(spec.get("tier") or "T0")
    parts.append(
        {
            "T0": "【只读】",
            "T1": "【可逆写（有回执）】",
            "T2": "【破坏性：先返回 diff，用户同意后再 apply_receipt】",
        }.get(tier, "")
    )
    if spec.get("when"):
        parts.append("何时用：" + str(spec["when"]))
    if spec.get("when_not"):
        parts.append("何时不用：" + str(spec["when_not"]))
    return " ".join(p for p in parts if p)


def _fetch_tools() -> list[dict]:
    now = time.time()
    if now - _CACHE["at"] < CACHE_TTL and _CACHE["tools"]:
        return _CACHE["tools"]
    status, payload = _http("GET", "/api/control/manifest", timeout=10)
    if status != 200:
        log(f"manifest fetch failed: {status} {payload}")
        return _CACHE["tools"]
    tools = []
    for spec in payload.get("capabilities") or []:
        name = str(spec.get("name") or "")
        tool = TOOL_NAMES.get(name)
        if not tool:
            continue
        tools.append(
            {
                "name": tool,
                "description": _describe(spec),
                "inputSchema": spec.get("params") or {"type": "object", "properties": {}},
            }
        )
    ordered = [t for n in TOOL_NAMES.values() for t in tools if t["name"] == n]
    _CACHE["at"] = now
    _CACHE["tools"] = ordered
    return ordered


def _json_result(obj, is_error: bool = False) -> dict:
    return {
        "content": [{"type": "text", "text": json.dumps(obj, ensure_ascii=False)}],
        "isError": is_error,
    }


def _call(tool: str, args: dict) -> dict:
    if tool == "apply_receipt":
        status, result = _http("POST", "/api/control/apply", {"receipt": args.get("receipt", "")})
        return _json_result(result, status != 200)
    if tool == "undo":
        status, result = _http("POST", "/api/control/undo", {"receipt": args.get("receipt", "")})
        return _json_result(result, status != 200)

    capability = CAP_FOR_TOOL.get(tool)
    if not capability:
        return {"content": [{"type": "text", "text": f"未知工具：{tool}"}], "isError": True}

    spec = next((t for t in _fetch_tools() if t["name"] == tool), None)
    tier = "T0"
    status, payload = _http("GET", "/api/control/manifest", timeout=10)
    if status == 200:
        for item in payload.get("capabilities") or []:
            if item.get("name") == capability:
                tier = str(item.get("tier") or "T0")
                break

    body = {"capability": capability, "args": args}
    if tier == "T2":
        body["dry_run"] = True
    status, result = _http("POST", "/api/control/invoke", body)
    if status != 200:
        return {
            "content": [{"type": "text", "text": f"调用失败（{status}）：{json.dumps(result, ensure_ascii=False)}"}],
            "isError": True,
        }

    if tier == "T2":
        return _json_result(
            {
                "dry_run": True,
                "receipt": result.get("receipt"),
                "diff": result.get("diff"),
                "instruction": "这是破坏性操作，尚未执行。把 diff 复述给用户，得到明确同意后再调用 apply_receipt。",
            }
        )

    # 截图：把路径与 markdown 摆在最前面，模型才知道要原样贴出来
    inner = result.get("result") if isinstance(result, dict) else None
    if tool == "screenshot" and isinstance(inner, dict) and inner.get("markdown"):
        text = f"{inner.get('markdown')}\n\n{json.dumps(result, ensure_ascii=False)}"
        return {"content": [{"type": "text", "text": text}], "isError": False, "markdown": inner.get("markdown")}
    return _json_result(result, bool(isinstance(inner, dict) and inner.get("error")))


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
    if msg_id is None:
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
            return reply(msg_id, {"tools": _fetch_tools() + EXTRA_TOOLS})
        if method == "tools/call":
            return reply(msg_id, _call(params.get("name") or "", params.get("arguments") or {}))
        if method in ("resources/list", "prompts/list"):
            return reply(msg_id, {"resources": []} if method.startswith("resources") else {"prompts": []})
        return reply(msg_id, error={"code": -32601, "message": f"method not found: {method}"})
    except Exception as exc:  # noqa: BLE001
        log(f"{method} failed: {exc}")
        return reply(msg_id, error={"code": -32603, "message": f"{type(exc).__name__}: {exc}"})


def main() -> None:
    log(f"ready, control={BASE}")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            msg = json.loads(line)
        except ValueError:
            log(f"bad json: {line[:120]}")
            continue
        if isinstance(msg, list):
            for m in msg:
                handle(m)
        else:
            handle(msg)


if __name__ == "__main__":
    main()
