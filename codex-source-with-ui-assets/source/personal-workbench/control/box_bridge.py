#!/usr/bin/env python3
"""stdio <-> Streamable HTTP bridge for the Simular box MCP server.

Why this exists: Studio's Ekko-agent MCP client only speaks stdio or plain
url+headers, and box needs OAuth. A static bearer header dies after an hour, so
this bridge owns the token: it reads the same token file Hermes/keepalive use,
refreshes it when it is about to expire, and forwards each JSON-RPC line from
stdin to https://mcp.box.simular.ai/mcp.

Register it as a stdio MCP server named "box"; every session then gets
mcp__box__* tools without any per-session setup.

环境变量（预览/测试用，生产走默认值）：
    BOX_TOKEN_PATH   token 文件路径
    BOX_BRIDGE_LOG   日志文件路径
"""
import json
import os
import sys
import time
import pathlib
import urllib.request
import urllib.error
import urllib.parse

TOK_PATH = pathlib.Path(
    os.environ.get("BOX_TOKEN_PATH", "/srv/workbench/ekko-data/hermes-home/mcp-tokens/box.json")
)
MCP_URL = "https://mcp.box.simular.ai/mcp"
TOKEN_URL = "https://mcp.box.simular.ai/oauth/token"
CLIENT_ID = "https://nousresearch.github.io/hermes-agent/docs/oauth/client-metadata.json"
RESOURCE = "https://mcp.box.simular.ai/mcp"
ISSUER = "https://mcp.box.simular.ai"
REFRESH_MARGIN_S = 180
LOG = pathlib.Path(
    os.environ.get("BOX_BRIDGE_LOG", "/srv/workbench/ekko-data/workspace/EKKO自维/logs/box-bridge.log")
)


def log(msg: str) -> None:
    try:
        LOG.parent.mkdir(parents=True, exist_ok=True)
        if LOG.exists() and LOG.stat().st_size > 200_000:
            LOG.write_text("")
        with LOG.open("a", encoding="utf-8") as fh:
            fh.write(time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime()) + " " + msg + "\n")
    except OSError:
        pass


def _form_post(url: str, fields: dict, timeout: int = 60):
    data = urllib.parse.urlencode(fields).encode()
    req = urllib.request.Request(url, data=data, method="POST",
                                 headers={"Content-Type": "application/x-www-form-urlencoded"})
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        return resp.status, resp.read().decode("utf-8", "replace")


def load_tokens() -> dict:
    return json.loads(TOK_PATH.read_text())


def save_tokens(tok: dict) -> None:
    if tok.get("expires_in") is not None:
        tok["expires_at"] = time.time() + int(tok["expires_in"])
    tok["hermes_issuer"] = ISSUER
    tmp = TOK_PATH.with_suffix(".tmp")
    tmp.write_text(json.dumps(tok, indent=2))
    os.chmod(tmp, 0o600)
    tmp.replace(TOK_PATH)


def access_token(force: bool = False) -> str:
    tok = load_tokens()
    fresh = (tok.get("expires_at") or 0) - REFRESH_MARGIN_S > time.time()
    if fresh and not force:
        return tok["access_token"]
    if not tok.get("refresh_token"):
        raise RuntimeError("no refresh_token; re-authorization needed")
    fields = {"grant_type": "refresh_token", "refresh_token": tok["refresh_token"],
              "client_id": CLIENT_ID, "resource": RESOURCE}
    status, text = _form_post(TOKEN_URL, fields)
    new = json.loads(text)
    if status != 200 or "access_token" not in new:
        raise RuntimeError(f"refresh failed {status}: {text[:200]}")
    tok["access_token"] = new["access_token"]
    if new.get("refresh_token"):
        tok["refresh_token"] = new["refresh_token"]
    tok["token_type"] = new.get("token_type", "Bearer")
    tok["expires_in"] = int(new.get("expires_in", 3600))
    if new.get("scope"):
        tok["scope"] = new["scope"]
    save_tokens(tok)
    return tok["access_token"]


def emit(obj) -> None:
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def parse_body(ctype: str, text: str):
    if "text/event-stream" in (ctype or "").lower():
        out = []
        for line in text.splitlines():
            if line.startswith("data:"):
                chunk = line[5:].strip()
                if chunk:
                    try:
                        out.append(json.loads(chunk))
                    except ValueError:
                        pass
        return out
    if not text.strip():
        return []
    try:
        return [json.loads(text)]
    except ValueError:
        return []


def forward(payload: dict, session_id: str | None):
    token = access_token()
    for attempt in (1, 2):
        headers = {
            "Authorization": f"Bearer {token}",
            "Content-Type": "application/json",
            "Accept": "application/json, text/event-stream",
        }
        if session_id:
            headers["Mcp-Session-Id"] = session_id
        req = urllib.request.Request(MCP_URL, data=json.dumps(payload).encode(),
                                     headers=headers, method="POST")
        try:
            with urllib.request.urlopen(req, timeout=180) as resp:
                sid = resp.headers.get("mcp-session-id")
                body = resp.read().decode("utf-8", "replace")
                return resp.status, sid, body, resp.headers.get("content-type", "")
        except urllib.error.HTTPError as exc:
            body = exc.read().decode("utf-8", "replace")
            if exc.code == 401 and attempt == 1:
                log("401 -> forcing token refresh")
                token = access_token(force=True)
                continue
            return exc.code, None, body, exc.headers.get("content-type", "") if exc.headers else ""
    return 500, None, "bridge: unreachable", ""


def main() -> None:
    session_id = None
    for raw in sys.stdin:
        raw = raw.strip()
        if not raw:
            continue
        try:
            payload = json.loads(raw)
        except ValueError:
            log(f"skip non-json line: {raw[:120]}")
            continue
        rid = payload.get("id")
        method = payload.get("method", "")
        try:
            status, sid, body, ctype = forward(payload, session_id)
            if sid:
                session_id = sid
            if status >= 400:
                log(f"{method} -> HTTP {status} {body[:160]}")
                if rid is not None:
                    emit({"jsonrpc": "2.0", "id": rid,
                          "error": {"code": -32000, "message": f"box bridge HTTP {status}: {body[:400]}"}})
                continue
            for msg in parse_body(ctype, body):
                emit(msg)
        except Exception as exc:  # noqa: BLE001 - never kill the stdio stream
            log(f"{method} exception {type(exc).__name__}: {exc}")
            if rid is not None:
                emit({"jsonrpc": "2.0", "id": rid,
                      "error": {"code": -32000, "message": f"box bridge error: {exc}"}})


if __name__ == "__main__":
    main()