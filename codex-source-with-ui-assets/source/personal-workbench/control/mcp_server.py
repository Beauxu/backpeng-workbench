"""MCP bridge: exposes the workbench capability manifest as MCP tools.

Runs as a short-lived stdio child of the Hermes agent runtime. The tool list is
read from the live manifest on every ``tools/list``, so a new capability shows
up at the next agent run without touching this file.

Environment
-----------
WORKBENCH_CONTROL_URL         base URL of the workbench (default http://127.0.0.1:8090)
WORKBENCH_CONTROL_TOKEN_FILE  token file written by the workbench on startup
WORKBENCH_CONTROL_TIMEOUT     per-call HTTP timeout in seconds (default 30)
"""
from __future__ import annotations

import json
import os
import secrets
import sys
import time
import urllib.error
import urllib.request

SERVER_NAME = "workbench-control"
SERVER_VERSION = "1.0.0"
PROTOCOL_VERSION = "2024-11-05"

BASE_URL = os.environ.get("WORKBENCH_CONTROL_URL", "http://127.0.0.1:8090").rstrip("/")
TOKEN_FILE = os.environ.get("WORKBENCH_CONTROL_TOKEN_FILE", "")
TIMEOUT = float(os.environ.get("WORKBENCH_CONTROL_TIMEOUT", "30"))

# Extra tools that are not plain capability calls.
EXTRA_TOOLS = [
    {
        "name": "workbench__apply_receipt",
        "description": (
            "应用一次已 dry-run 的破坏性操作（删除类）。只有在用户明确同意 diff 之后才可调用。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {"receipt": {"type": "string"}},
            "required": ["receipt"],
            "additionalProperties": False,
        },
    },
    {
        "name": "workbench__undo",
        "description": "撤销一次已执行的操作（按回执）。用户说‘撤销/撤回/算了恢复’时使用。",
        "inputSchema": {
            "type": "object",
            "properties": {"receipt": {"type": "string"}},
            "required": ["receipt"],
            "additionalProperties": False,
        },
    },
    {
        "name": "workbench__timeline",
        "description": "查看最近的 AI 操作时间线（含可撤销项），用于向用户交代做过什么。",
        "inputSchema": {
            "type": "object",
            "properties": {"limit": {"type": "integer", "minimum": 1, "maximum": 50}},
            "additionalProperties": False,
        },
    },
]


def _log(message: str) -> None:
    print(f"[{SERVER_NAME}] {message}", file=sys.stderr, flush=True)


def _service_token() -> str:
    if TOKEN_FILE:
        # The workbench may still be starting; wait for the file briefly.
        for _ in range(20):
            if os.path.isfile(TOKEN_FILE):
                token = open(TOKEN_FILE, encoding="utf-8").read().strip()
                if token:
                    return token
            time.sleep(0.5)
    raise RuntimeError(
        "control token unavailable: set WORKBENCH_CONTROL_TOKEN_FILE to the workbench control.token path"
    )


SESSION_SAFETY_SECONDS = 60
_FALLBACK: dict = {"until": 0.0}
_SESSION: dict = {"token": "", "expires_at": 0.0, "session_id": ""}


def _session_id() -> str:
    """One id per bridge process; WORKBENCH_CONTROL_SESSION_ID overrides it."""
    if not _SESSION["session_id"]:
        _SESSION["session_id"] = (
            os.environ.get("WORKBENCH_CONTROL_SESSION_ID", "").strip()
            or f"mcp-{os.getpid()}-{secrets.token_hex(4)}"
        )
    return _SESSION["session_id"]


def _session_token() -> str:
    """Ten-minute token bound to this bridge session, refreshed a minute early."""
    now = time.time()
    if _SESSION["token"] and _SESSION["expires_at"] - now > SESSION_SAFETY_SECONDS:
        return _SESSION["token"]
    status, payload = _http(
        "POST",
        "/api/control/session-token",
        {"session_id": _session_id()},
        token=_service_token(),
    )
    if status != 200 or not payload.get("token"):
        raise RuntimeError(f"session token refused ({status}): {payload.get('error', '')}")
    _SESSION["token"] = payload["token"]
    _SESSION["expires_at"] = now + int(payload.get("expires_in") or 600)
    _FALLBACK["until"] = 0.0
    _log(
        f"session token acquired (sid={_session_id()}, ttl={payload.get('expires_in')}s)"
    )
    return _SESSION["token"]


def _token() -> str:
    """Calls use the session token; the service token is only a fallback.

    A refused exchange is remembered for a minute so a workbench without the
    endpoint does not add a failed round-trip to every single tool call.
    """
    now = time.time()
    if _FALLBACK["until"] > now:
        return _service_token()
    try:
        return _session_token()
    except Exception as exc:  # noqa: BLE001 - any failure must not break tool calls
        _FALLBACK["until"] = now + 60
        _log(f"falling back to the service token for 60s: {exc}")
        return _service_token()


def _http(method: str, path: str, body: dict | None = None, token: str | None = None) -> tuple[int, dict]:
    data = None
    headers = {"Authorization": f"Bearer {token or _token()}", "Accept": "application/json"}
    if body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    request = urllib.request.Request(f"{BASE_URL}{path}", data=data, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            raw = response.read().decode("utf-8")
            return response.status, json.loads(raw) if raw else {}
    except urllib.error.HTTPError as exc:
        raw = exc.read().decode("utf-8", "replace")
        try:
            return exc.code, json.loads(raw)
        except ValueError:
            return exc.code, {"error": raw or exc.reason}


def _tool_name(capability: str) -> str:
    return capability.replace(".", "__")


def _describe(spec: dict) -> str:
    hint = {
        "T0": "只读",
        "T1": "可逆写（有回执，可撤销）",
        "T2": "破坏性：会先返回 diff，需要用户同意后再 apply_receipt",
    }[spec["tier"]]
    parts = [spec["summary"], f"【{hint}】", f"何时用：{spec['when']}"]
    if spec.get("when_not"):
        parts.append(f"何时不用：{spec['when_not']}")
    return " ".join(parts)


_SCOPE_CACHE = {"at": 0.0, "enabled": True}
_SCOPE_CACHE_TTL = 2.0


def hand_scope_enabled() -> bool:
    """本次 run 是否允许把 hand.* 暴露给模型。

    hand 挂在能力中枢里（不是独立 MCP server），Ekko 侧按 server 名做终端隔离时
    剔不掉它。两条通道：

    1. ``WORKBENCH_HAND_SCOPE`` —— Ekko Agent 会话在 run 时注入，进程级、最干净；
    2. 网关瞬时开关 ``GET /api/control/hand-scope`` —— Hermes 会话的 MCP 进程是常驻
       共享的，注入不了 per-run env，只能读网关状态（带 TTL，Ekko 崩了自动回 on）。

    默认 on，不改变未注入 env 的老部署行为。查询失败也按 on 处理：宁可多露工具，
    也不要因为网关抖动把用户的 Mac 能力整片藏掉。
    """
    env = os.environ.get("WORKBENCH_HAND_SCOPE")
    if env is not None:
        return env.strip().lower() != "off"
    now = time.time()
    if now - _SCOPE_CACHE["at"] < _SCOPE_CACHE_TTL:
        return _SCOPE_CACHE["enabled"]
    enabled = True
    try:
        status, payload = _http("GET", "/api/control/hand-scope")
        if status == 200:
            enabled = str(payload.get("scope", "on")).strip().lower() != "off"
    except Exception:
        enabled = True
    _SCOPE_CACHE["at"] = now
    _SCOPE_CACHE["enabled"] = enabled
    return enabled


def _list_tools() -> list[dict]:
    status, payload = _http("GET", "/api/control/manifest")
    if status != 200:
        raise RuntimeError(f"manifest fetch failed ({status}): {payload}")
    capabilities = payload.get("capabilities", [])
    # hand.* 已拆成独立 MCP server（hand/mcp_server.py）：
    # 那个 server 会被 Ekko 按终端整组摘掉，能力中枢这里永久不再暴露，
    # 否则「选云电脑却截了 Mac」的漏洞（工具永远可见）会重现。
    capabilities = [
        spec for spec in capabilities
        if not str(spec.get("name", "")).startswith("hand.")
    ]
    tools = [
        {
            "name": _tool_name(spec["name"]),
            "description": _describe(spec),
            "inputSchema": spec["params"],
        }
        for spec in capabilities
    ]
    return tools + EXTRA_TOOLS


def _capability_for(tool_name: str, manifest_tools: list[dict]) -> str | None:
    for tool in manifest_tools:
        if tool["name"] == tool_name:
            return tool["name"].replace("__", ".", 1) if False else tool["name"].replace("__", ".")
    return None


def _call_capability(tool_name: str, arguments: dict) -> dict:
    status, payload = _http("GET", "/api/control/manifest")
    if status != 200:
        return {"isError": True, "text": f"manifest 不可用（{status}）：{payload}"}
    mapping = {
        _tool_name(spec["name"]): (spec["name"], spec["tier"])
        for spec in payload.get("capabilities", [])
    }
    if tool_name.startswith("hand__"):
        return {
            "isError": True,
            "text": (
                "hand.* 已拆成独立工具集（hand server），能力中枢不再提供。"
                "这条会话的执行终端不是「我的电脑」，或该 server 未被加载。"
            ),
        }
    entry = mapping.get(tool_name)
    if entry is None:
        return {"isError": True, "text": f"未知工具：{tool_name}"}
    capability, tier = entry
    body = {"capability": capability, "args": arguments}
    if tier == "T2":
        body["dry_run"] = True
    status, result = _http("POST", "/api/control/invoke", body)
    if status != 200:
        return {"isError": True, "text": f"调用失败（{status}）：{json.dumps(result, ensure_ascii=False)}"}
    if tier == "T2":
        return {
            "isError": False,
            "text": json.dumps(
                {
                    "dry_run": True,
                    "receipt": result.get("receipt"),
                    "diff": result.get("diff"),
                    "instruction": (
                        "这是破坏性操作，尚未执行。把 diff 复述给用户，得到明确同意后"
                        f"调用 workbench__apply_receipt(receipt=\"{result.get('receipt')}\")。"
                    ),
                },
                ensure_ascii=False,
            ),
        }
    return {"isError": False, "text": json.dumps(result, ensure_ascii=False)}


def _call_extra(tool_name: str, arguments: dict) -> dict:
    if tool_name == "workbench__apply_receipt":
        # The receipt carries its own capability + args; the server validates them.
        status, result = _http("POST", "/api/control/apply", {"receipt": arguments["receipt"]})
        return {
            "isError": status != 200,
            "text": json.dumps(result, ensure_ascii=False),
        }
    if tool_name == "workbench__undo":
        status, result = _http("POST", "/api/control/undo", {"receipt": arguments["receipt"]})
        return {"isError": status != 200, "text": json.dumps(result, ensure_ascii=False)}
    if tool_name == "workbench__timeline":
        limit = int(arguments.get("limit", 10))
        status, result = _http("GET", f"/api/control/audit?limit={limit}")
        return {"isError": status != 200, "text": json.dumps(result, ensure_ascii=False)}
    return {"isError": True, "text": f"未知工具：{tool_name}"}


def handle(message: dict) -> dict | None:
    method = message.get("method")
    request_id = message.get("id")
    if method == "initialize":
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": SERVER_NAME, "version": SERVER_VERSION},
            },
        }
    if method in ("notifications/initialized", "initialized"):
        return None
    if method == "ping":
        return {"jsonrpc": "2.0", "id": request_id, "result": {}}
    if method == "tools/list":
        try:
            tools = _list_tools()
        except Exception as exc:
            return {"jsonrpc": "2.0", "id": request_id,
                    "error": {"code": -32000, "message": str(exc)}}
        return {"jsonrpc": "2.0", "id": request_id, "result": {"tools": tools}}
    if method == "tools/call":
        params = message.get("params") or {}
        name = params.get("name", "")
        arguments = params.get("arguments") or {}
        try:
            if name.startswith("workbench__") and name in {tool["name"] for tool in EXTRA_TOOLS}:
                outcome = _call_extra(name, arguments)
            else:
                outcome = _call_capability(name, arguments)
        except Exception as exc:
            outcome = {"isError": True, "text": f"{type(exc).__name__}: {exc}"}
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {
                "content": [{"type": "text", "text": outcome["text"]}],
                "isError": bool(outcome.get("isError")),
            },
        }
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": -32601, "message": f"unsupported method: {method}"},
    }


def main() -> None:
    _log(f"ready (workbench={BASE_URL}, token_file={TOKEN_FILE or '(unset)'})")
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            message = json.loads(line)
        except ValueError:
            _log("dropping malformed JSON line")
            continue
        try:
            response = handle(message)
        except Exception as exc:  # pragma: no cover
            response = {
                "jsonrpc": "2.0",
                "id": message.get("id"),
                "error": {"code": -32603, "message": str(exc)},
            }
        if response is not None:
            sys.stdout.write(json.dumps(response, ensure_ascii=False) + "\n")
            sys.stdout.flush()


if __name__ == "__main__":
    main()