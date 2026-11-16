"""MCP server: a shell on THIS host (the workbench server).

P3 统一终端里的「服务器」执行端。和三方 hand（用户 Mac）不同，这里直接在本机执行，
没有中转进程，因此护栏与审计都在本文件内自理。

安全模型（用户 2026-11-16 拍板）：
- 会话审批是唯一闸门：``server__exec`` 属于写/执行类，必然弹卡；只有 ``server__info``
  是只读免问。
- 不设命令白名单（否则工作台自我管理都做不了），只挡两条会立刻毁掉机器或本进程的形态：
  根目录删除、fork bomb。
- 允许 ``detach``：重启 wb-stack / ekko-hand-hub 时会把执行它的进程一起带走，
  所以要把命令甩到新会话里再返回。

Environment
-----------
SERVER_SHELL_AUDIT     审计 jsonl 路径（留空则不记）
SERVER_SHELL_LOG_DIR   detach 命令的输出目录（默认 /tmp/server-shell）
SERVER_SHELL_TIMEOUT   默认超时秒数（默认 30）
SERVER_SHELL_MAX_TIMEOUT 超时上限（默认 300）
SERVER_SHELL_MAX_OUTPUT   回传输出字节上限（默认 200000，保留尾部）
"""
from __future__ import annotations

import json
import os
import re
import shlex
import subprocess
import sys
import time
import uuid

SERVER_NAME = "server"
SERVER_VERSION = "0.1.0"
PROTOCOL_VERSION = "2024-11-05"

AUDIT_PATH = os.environ.get("SERVER_SHELL_AUDIT", "")
LOG_DIR = os.environ.get("SERVER_SHELL_LOG_DIR", "/tmp/server-shell")
DEFAULT_TIMEOUT = float(os.environ.get("SERVER_SHELL_TIMEOUT", "30"))
MAX_TIMEOUT = float(os.environ.get("SERVER_SHELL_MAX_TIMEOUT", "300"))
MAX_OUTPUT = int(os.environ.get("SERVER_SHELL_MAX_OUTPUT", "200000"))
MAX_COMMAND = 8192

# 只看两条：能把宿主机或本进程直接弄没的形态。其余交给会话审批。
BLOCKED = [
    (re.compile(r"(?:^|[;&|]\s*)rm\s+(?:-[A-Za-z]+\s+)*/(?:\s|$|\*)"), "拒绝：不能删除根目录"),
    (re.compile(r":\s*\(\s*\)\s*\{"), "拒绝：疑似 fork bomb"),
]

TOOLS = [
    {
        "name": "server__info",
        "description": (
            "读取工作台这台服务器自己的状态：主机名、运行时长、负载、内存、磁盘、"
            "以及关键 systemd 单元的 active 状态。只读，可以直接调用。"
        ),
        "inputSchema": {"type": "object", "properties": {}, "additionalProperties": False},
    },
    {
        "name": "server__exec",
        "description": (
            "在工作台服务器上跑一条 shell 命令，回传退出码与合并后的 stdout/stderr。"
            "用于查看服务状态、读日志、改配置、重启服务。"
            "会重启 wb-stack 这类连带杀掉执行进程的命令，必须传 detach=true，"
            "否则命令跑一半被自己打断。"
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "command": {"type": "string", "minLength": 1, "maxLength": MAX_COMMAND},
                "cwd": {"type": "string", "maxLength": 300, "description": "工作目录，默认 /"},
                "timeout_s": {"type": "number", "description": f"超时秒数，默认 {DEFAULT_TIMEOUT:.0f}，上限 {MAX_TIMEOUT:.0f}"},
                "detach": {"type": "boolean", "description": "true 时把命令甩到独立会话立刻返回，用于重启自身服务"},
            },
            "required": ["command"],
            "additionalProperties": False,
        },
    },
]


def _log(msg: str) -> None:
    print(f"[server-shell] {msg}", file=sys.stderr, flush=True)


def _audit(**fields) -> None:
    if not AUDIT_PATH:
        return
    fields["ts"] = time.time()
    try:
        os.makedirs(os.path.dirname(AUDIT_PATH) or ".", exist_ok=True)
        with open(AUDIT_PATH, "a", encoding="utf-8") as fh:
            fh.write(json.dumps(fields, ensure_ascii=False) + "\n")
    except OSError:
        pass


def _clip(text: str) -> str:
    data = text.encode("utf-8", "replace")
    if len(data) <= MAX_OUTPUT:
        return text
    tail = data[-MAX_OUTPUT:].decode("utf-8", "replace")
    return f"…（前 {len(data) - MAX_OUTPUT} 字节已省略，保留尾部）\n{tail}"


def _read(path: str) -> str:
    try:
        with open(path, encoding="utf-8", errors="replace") as fh:
            return fh.read().strip()
    except OSError:
        return ""


def op_info(params: dict) -> dict:
    load = _read("/proc/loadavg").split()
    mem = {}
    for line in _read("/proc/meminfo").splitlines():
        key, _, rest = line.partition(":")
        if key in ("MemTotal", "MemAvailable", "SwapTotal", "SwapFree"):
            mem[key] = int(rest.strip().split()[0]) // 1024  # MB
    up_raw = _read("/proc/uptime").split()
    up_s = float(up_raw[0]) if up_raw else 0.0
    try:
        disk = subprocess.run(["df", "-h", "/"], capture_output=True, text=True, timeout=5).stdout.strip().splitlines()
    except (OSError, subprocess.SubprocessError):
        disk = []
    units = {}
    for unit in ("wb-stack", "ekko-hand-hub", "nginx", "openlist"):
        try:
            run = subprocess.run(["systemctl", "is-active", unit], capture_output=True, text=True, timeout=5)
            units[unit] = run.stdout.strip() or run.returncode
        except (OSError, subprocess.SubprocessError):
            units[unit] = "unknown"
    return {
        "host": os.uname().nodename,
        "os": f"{os.uname().sysname} {os.uname().release}",
        "uptime_hours": round(up_s / 3600, 1),
        "load": load[:3],
        "memory_mb": mem,
        "disk": disk[-1] if disk else None,
        "services": units,
        "cwd": os.getcwd(),
        "log_dir": LOG_DIR,
    }


def op_exec(params: dict) -> dict:
    command = str(params.get("command") or "").strip()
    if not command:
        raise ValueError("command 不能为空")
    if len(command) > MAX_COMMAND:
        raise ValueError(f"命令过长（上限 {MAX_COMMAND} 字符）")
    for pattern, reason in BLOCKED:
        if pattern.search(command):
            raise ValueError(reason)
    cwd = str(params.get("cwd") or "/").strip() or "/"
    if not os.path.isdir(cwd):
        raise ValueError(f"目录不存在：{cwd}")
    timeout = float(params.get("timeout_s") or DEFAULT_TIMEOUT)
    timeout = max(1.0, min(timeout, MAX_TIMEOUT))
    detach = bool(params.get("detach"))

    if detach:
        os.makedirs(LOG_DIR, exist_ok=True)
        log_path = os.path.join(LOG_DIR, f"detached-{time.strftime('%Y%m%dT%H%M%S')}-{uuid.uuid4().hex[:6]}.log")
        shell_cmd = f"cd {shlex.quote(cwd)} && exec sh -lc {shlex.quote(command)}"
        with open(log_path, "ab") as fh:
            proc = subprocess.Popen(
                ["setsid", "sh", "-c", shell_cmd],
                stdin=subprocess.DEVNULL,
                stdout=fh,
                stderr=subprocess.STDOUT,
                start_new_session=True,
            )
        _audit(event="exec", mode="detach", command=command, cwd=cwd, pid=proc.pid, log=log_path)
        return {
            "detached": True,
            "pid": proc.pid,
            "log": log_path,
            "note": "命令已在独立会话里启动，不随本次调用结束。用 server__exec 读这个日志确认结果。",
        }

    started = time.time()
    try:
        run = subprocess.run(
            ["sh", "-lc", command],
            cwd=cwd,
            stdin=subprocess.DEVNULL,
            capture_output=True,
            timeout=timeout,
        )
        out = (run.stdout or b"").decode("utf-8", "replace")
        err = (run.stderr or b"").decode("utf-8", "replace")
        merged = out + (("\n" + err) if err.strip() else "")
        _audit(event="exec", mode="sync", command=command, cwd=cwd,
               exit=run.returncode, ms=int((time.time() - started) * 1000))
        return {
            "ok": run.returncode == 0,
            "exit_code": run.returncode,
            "output": _clip(merged.strip()),
            "ms": int((time.time() - started) * 1000),
        }
    except subprocess.TimeoutExpired as exc:
        partial = ((exc.stdout or b"") + (exc.stderr or b"")).decode("utf-8", "replace")
        _audit(event="exec", mode="sync", command=command, cwd=cwd, timeout=timeout)
        raise ValueError(f"命令在 {timeout:.0f}s 内未结束，已终止。已有输出：\n{_clip(partial.strip())[:2000]}") from None


def call_tool(name: str, arguments: dict) -> dict:
    if name == "server__info":
        return {"isError": False, "text": json.dumps(op_info(arguments), ensure_ascii=False)}
    if name == "server__exec":
        try:
            return {"isError": False, "text": json.dumps(op_exec(arguments), ensure_ascii=False)}
        except ValueError as exc:
            return {"isError": True, "text": str(exc)}
    return {"isError": True, "text": f"未知工具：{name}"}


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
        return {"jsonrpc": "2.0", "id": request_id, "result": {"tools": TOOLS}}
    if method == "tools/call":
        params = message.get("params") or {}
        name = params.get("name", "")
        arguments = params.get("arguments") or {}
        result = call_tool(name, arguments)
        return {
            "jsonrpc": "2.0",
            "id": request_id,
            "result": {
                "content": [{"type": "text", "text": result["text"]}],
                "isError": result["isError"],
            },
        }
    if method in ("notifications/cancelled",):
        return None
    return {
        "jsonrpc": "2.0",
        "id": request_id,
        "error": {"code": -32601, "message": f"不支持的方法：{method}"},
    }


def main() -> None:
    _log(f"ready (host={os.uname().nodename}, audit={AUDIT_PATH or '(off)'})")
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
