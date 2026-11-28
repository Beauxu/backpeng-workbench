"""Workbench → Ekko 的同步问答桥。

只负责 HTTP 调用：签发 10 分钟 Studio JWT（复用 SSO 的机制），打到本机
Ekko 后端的 chat-run 端点，同步拿回 agent 的完整回复。会话注册表在
server.py（ekko_session_links 表），这里不碰数据库。

端点行为（ekko-studio packages/server .../controllers/chat-run.ts）：
- 请求 {input, session_id?, source='api_server', timeout_ms}
- 不带 session_id 时自动建新会话并在响应里返回它的 id —— 创建即复用
- 响应 {ok, status, output, session_id, run_id}
"""

from __future__ import annotations

import json
import os
import re
import urllib.error
import urllib.parse
import urllib.request

from ekko_sso import issue_workbench_token

UPSTREAM_PORT = int(os.environ.get("WORKBENCH_EKKO_PORT", "18782"))
UPSTREAM = f"http://127.0.0.1:{UPSTREAM_PORT}/api/studio/chat-run/runs"
MESSAGES_URL = f"http://127.0.0.1:{UPSTREAM_PORT}/api/studio/sessions/conversations"
# agent 多步执行可能较慢；调用方（路由）可以给更紧的限制
DEFAULT_TIMEOUT_MS = 45_000

_MEDIA_RE = re.compile(r"MEDIA:(\S+)")
_TTS_TOKEN_RE = re.compile(r"\[\[\s*audio_as_voice\s*\]\]")


def clean_output(text: str) -> tuple[str, str]:
    """剥离 Ekko 自动 TTS 留下的标记。

    Ekko 会在回复尾部追加 ``MEDIA:/path/to/tts.ogg``，前端能渲染，但纯文本
    渠道（通知、快捷指令）只会看到一串乱码路径。返回 (干净正文, 音频路径或空)。
    """
    raw = str(text or "")
    media = _MEDIA_RE.findall(raw)
    cleaned = _MEDIA_RE.sub("", _TTS_TOKEN_RE.sub("", raw))
    cleaned = re.sub(r"[ \t]+\n", "\n", cleaned)
    cleaned = re.sub(r"\n{3,}", "\n\n", cleaned).strip()
    return cleaned, (media[0] if media else "")



class EkkoChatError(RuntimeError):
    pass


class EkkoChatTimeout(EkkoChatError):
    """chat-run 超时：Ekko 那边的会话仍在继续跑，结果稍后可在 Ekko 里看到。"""
    pass


def chat_run(text: str, session_id: str | None = None, timeout_ms: int = DEFAULT_TIMEOUT_MS) -> dict:
    """发送一条消息并同步等待回复。返回 {reply, session_id, run_id}。

    抛出 EkkoChatError：连接失败 / 超时 / agent 执行失败。
    """
    try:
        token = issue_workbench_token()["token"]
    except Exception as exc:
        raise EkkoChatError("Ekko 的登录凭据不可用，请确认 Ekko 正在运行。") from exc
    body: dict = {
        "input": text,
        "source": "api_server",
        "timeout_ms": int(timeout_ms),
    }
    if session_id:
        body["session_id"] = session_id
    request = urllib.request.Request(
        UPSTREAM,
        data=json.dumps(body, ensure_ascii=False).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {token}",
            "Accept": "application/json",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=timeout_ms / 1000 + 10) as response:
            result = json.loads(response.read(2_000_000).decode("utf-8"))
    except urllib.error.HTTPError as exc:
        detail = ""
        try:
            detail = str((json.loads(exc.read() or b"{}") or {}).get("error") or "")
        except (ValueError, OSError):
            detail = ""
        message = f"Ekko 返回 HTTP {exc.code}{('：' + detail[:120]) if detail else ''}"
        if exc.code == 504 or "timed out" in message:
            raise EkkoChatTimeout(message) from exc
        raise EkkoChatError(message) from exc
    except (urllib.error.URLError, TimeoutError, ValueError, json.JSONDecodeError) as exc:
        raise EkkoChatError("Ekko 服务没有响应，请确认它正在运行。") from exc
    if not isinstance(result, dict) or not result.get("ok"):
        message = str((result or {}).get("error") or "Ekko 处理失败")[:160]
        if (result or {}).get("status") == "timeout" or "timed out" in message:
            raise EkkoChatTimeout(message)
        raise EkkoChatError(message)
    reply, audio_path = clean_output(result.get("output"))
    return {
        "reply": reply,
        "audio_path": audio_path,
        "session_id": str(result.get("session_id") or session_id or ""),
        "run_id": str(result.get("run_id") or ""),
    }


def latest_reply(session_id: str, since_ms: int) -> dict:
    """取会话里 since 之后最新的 assistant 回复。返回 {reply, timestamp} 或 {reply: None}。

    用于 chat-run 超时后的补拉：agent 慢的时候，消息先进会话，前端轮询补上。
    """
    try:
        token = issue_workbench_token()["token"]
    except Exception as exc:
        raise EkkoChatError("Ekko 的登录凭据不可用。") from exc
    url = f"{MESSAGES_URL}/{urllib.parse.quote(session_id, safe='')}/messages/paginated?offset=0&limit=10"
    request = urllib.request.Request(url, headers={"Authorization": f"Bearer {token}", "Accept": "application/json"})
    try:
        with urllib.request.urlopen(request, timeout=15) as response:
            result = json.loads(response.read(1_000_000).decode("utf-8"))
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, ValueError, json.JSONDecodeError) as exc:
        raise EkkoChatError("读取 Ekko 会话失败。") from exc
    messages = result.get("messages", []) if isinstance(result, dict) else []
    latest = None
    for message in messages:
        if message.get("role") != "assistant":
            continue
        ts = int(message.get("timestamp") or 0)
        if ts > int(since_ms) and (latest is None or ts > int(latest.get("timestamp") or 0)):
            latest = message
    if not latest:
        return {"reply": None}
    reply, _audio = clean_output(latest.get("content"))
    return {"reply": reply, "timestamp": int(latest.get("timestamp") or 0)}
