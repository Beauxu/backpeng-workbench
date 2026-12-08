"""Authenticated same-origin proxy for the isolated Ekko Studio service."""
from __future__ import annotations

import base64
import hashlib
import http.client
import io
import os
import time
from collections import OrderedDict
import select
import socket
import sys
import threading
from urllib.parse import unquote, urlsplit

from ekko_sso import issue_workbench_token

UPSTREAM_HOST = "127.0.0.1"
UPSTREAM_PORT = int(os.environ.get("WORKBENCH_EKKO_PORT", "18782"))
MAX_BODY = 128 * 1024 * 1024
PREFIX = "/ekko"
_ALLOWED_METHODS = {"GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"}
_AUTH_PATHS = {"/api/auth/login", "/api/auth/app-login", "/api/auth/mcu-login"}
_PROTECTED_PATHS = {"/api/ekko/sso-token"}
_WS_PATHS = {"/socket.io", "/api/hermes/terminal", "/api/hermes/kanban/events"}
_ALLOWED_HEADERS = {
    "accept", "content-type", "user-agent", "range", "authorization",
    "x-hermes-profile", "if-none-match", "if-modified-since", "origin",
}
_HOP_HEADERS = {
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailer", "transfer-encoding", "upgrade", "host",
}
_registry_lock = threading.RLock()
_ws_registry: dict[str, set[socket.socket]] = {}


def _send_error(handler, status: int, message: str) -> None:
    if hasattr(handler, "send_error_json"):
        handler.send_error_json(status, message)
    else:
        handler.send_error(status, message)


def _header(handler, name: str) -> str:
    try:
        value = handler.headers.get(name, "")
        if not value:
            value = next((candidate for key, candidate in handler.headers.items()
                          if str(key).lower() == name.lower()), "")
    except Exception:
        value = ""
    return value if isinstance(value, str) else str(value)


_HOOK_PREFIX = "/ekko/hooks/"


def _is_public_hook_path(handler) -> bool:
    """入口（inbound webhook）不走工作台 SSO：Ekko 自己用令牌鉴权。"""
    try:
        path = urlsplit(getattr(handler, "path", "")).path
    except ValueError:
        return False
    if not path.startswith(_HOOK_PREFIX):
        return False
    token = path[len(_HOOK_PREFIX):]
    return bool(token) and "/" not in token and len(token) <= 128


def _is_ekko_path(path: str) -> bool:
    try:
        raw_path = urlsplit(path).path
    except ValueError:
        return False
    return raw_path == PREFIX or raw_path.startswith(PREFIX + "/")


def _safe_target(raw_target: str) -> str | None:
    try:
        parts = urlsplit(raw_target)
    except ValueError:
        return None
    path = parts.path
    if not _is_ekko_path(path):
        return None
    if any(ord(ch) < 0x20 or ord(ch) == 0x7f for ch in raw_target):
        return None
    lower = path.lower()
    if "\\" in path or "%2f" in lower or "%5c" in lower:
        return None
    decoded = unquote(path)
    if "\\" in decoded or any(ord(ch) < 0x20 or ord(ch) == 0x7f for ch in decoded):
        return None
    segments = decoded.split("/")
    if any(segment in {".", ".."} for segment in segments):
        return None
    tail = path[len(PREFIX):] or "/"
    if not tail.startswith("/") or tail.startswith("//"):
        return None
    return tail + (("?" + parts.query) if parts.query else "")


def _cookie(handler, name: str) -> str:
    for item in _header(handler, "Cookie").split(";"):
        key, sep, value = item.strip().partition("=")
        if sep and key == name and value and all(0x21 <= ord(ch) <= 0x7e and ch not in ";," for ch in value):
            return value
    return ""


def _check_access(handler, method: str, valid_origin=None) -> bool:
    # Workbench hooks send their own 429/401 responses; stop immediately on rejection.
    try:
        if handler.reject_blocked_ip():
            return False
        if not handler.require_auth():
            return False
    except Exception:
        _send_error(handler, 401, "Please sign in.")
        return False
    if method in {"POST", "PUT", "PATCH", "DELETE", "WEBSOCKET"}:
        try:
            origin_ok = bool(valid_origin and valid_origin(handler))
        except Exception:
            origin_ok = False
        if not origin_ok:
            _send_error(handler, 403, "Origin check failed.")
            return False
    return True


_FIXED_UI_IMAGES = {"/logo.png", "/coding-agents/ekko-agent.png", "/person/idle.gif"}


def _is_static_request(handler) -> bool:
    if getattr(handler, "command", "GET").upper() not in {"GET", "HEAD"}:
        return False
    target = _safe_target(getattr(handler, "path", ""))
    if target is None:
        return False
    path = target.split("?", 1)[0]
    return (path in _FIXED_UI_IMAGES or path == "/logo-loading.css" or
            (path.startswith("/assets/") and path.endswith((".js", ".css", ".woff", ".woff2", ".png", ".svg"))))


def _request_headers(handler) -> dict[str, str] | None:
    output: dict[str, str] = {}
    for name in _ALLOWED_HEADERS:
        value = _header(handler, name)
        if value:
            if "\r" in value or "\n" in value:
                return None
            output[name] = value
    host = _header(handler, "Host").strip()
    if not host or len(host) > 255 or any(ch in host for ch in "\r\n \t"):
        return None
    # Retain the browser origin/host so Ekko's same-host CORS check remains meaningful.
    output["Host"] = host
    # This function is used only after _check_access. Workbench is the
    # authentication authority; a throttled background tab must not strand
    # requests with an expired ten-minute browser JWT. Also covers WS upgrades.
    if _is_static_request(handler):
        # Static bytes still pass _check_access, but need no Studio JWT. Let
        # Ekko negotiate compression without buffering/recompressing here.
        output.pop("authorization", None)
        encoding = _header(handler, "Accept-Encoding")
        if encoding:
            if "\r" in encoding or "\n" in encoding:
                return None
            output["accept-encoding"] = encoding
    elif _cookie(handler, "wb_session"):
        try:
            output["authorization"] = "Bearer " + issue_workbench_token()["token"]
        except RuntimeError:
            return None
    return output


def _read_body(handler) -> bytes | None:
    if _header(handler, "Transfer-Encoding").strip():
        return None
    raw_length = _header(handler, "Content-Length").strip()
    if not raw_length:
        return b""
    try:
        length = int(raw_length)
    except ValueError:
        return None
    if length < 0 or length > MAX_BODY:
        return None
    body = handler.rfile.read(length)
    return body if len(body) == length else None


def _rewrite_csp(value: str) -> str | None:
    found = 0
    rewritten = []
    for directive in value.split(";"):
        words = directive.strip().split()
        if words and words[0].lower() == "frame-ancestors":
            found += 1
            # Upstream may ship either strict value: stock Ekko uses 'none',
            # while our embed patch emits 'self'. Both are safe; 'none' is
            # relaxed to 'self' because the workbench frames this service.
            if len(words) != 2 or words[1] not in ("'none'", "'self'"):
                return None
            if words[1] == "'none'":
                directive = directive.replace("'none'", "'self'", 1)
        rewritten.append(directive)
    return ";".join(rewritten) if found == 1 else None


def _reject_frame_policy(handler, detail: str) -> None:
    print(f"[ekko-proxy] unsafe frame policy on {getattr(handler, 'path', '?')}: {detail}",
          file=sys.stderr, flush=True)
    _send_error(handler, 502, "Unsafe frame policy")


def _rewrite_location(value: str) -> str | None:
    try:
        parts = urlsplit(value)
        port = parts.port
    except ValueError:
        return None
    if parts.scheme or parts.netloc:
        if parts.scheme.lower() != "http" or parts.hostname != UPSTREAM_HOST or port != UPSTREAM_PORT:
            return None
        path = parts.path or "/"
        if not path.startswith("/") or path.startswith("//"):
            return None
        path = path if path == PREFIX or path.startswith(PREFIX + "/") else PREFIX + path
        return path + (("?" + parts.query) if parts.query else "") + (("#" + parts.fragment) if parts.fragment else "")
    if parts.path.startswith("/"):
        if parts.path.startswith("//"):
            return None
        path = parts.path if parts.path == PREFIX or parts.path.startswith(PREFIX + "/") else PREFIX + parts.path
        return path + (("?" + parts.query) if parts.query else "") + (("#" + parts.fragment) if parts.fragment else "")
    return value


_ASSET_CACHE_LIMIT = 16 * 1024 * 1024
_ASSET_ITEM_LIMIT = 2 * 1024 * 1024
_ASSET_CACHE_TTL = 60
_asset_cache = OrderedDict()
_asset_cache_bytes = 0
_asset_cache_lock = threading.Lock()


class _CachedAsset:
    status = 200
    reason = "OK"

    def __init__(self, headers, body):
        self.headers = headers
        self.body = io.BytesIO(body)

    def getheaders(self):
        return self.headers

    def read(self, size=-1):
        return self.body.read(size)


def _asset_cache_key(handler, target, headers):
    if (getattr(handler, "command", "GET") != "GET" or not _is_static_request(handler)
            or any(_header(handler, name) for name in ("Range", "If-None-Match", "If-Modified-Since"))
            or "no-cache" in _header(handler, "Cache-Control").lower()
            or "no-store" in _header(handler, "Cache-Control").lower()):
        return None
    return (target, headers.get("Host", ""), headers.get("origin", ""),
            headers.get("accept-encoding", ""), headers.get("accept", ""))


def _cached_asset(key):
    global _asset_cache_bytes
    with _asset_cache_lock:
        now = time.monotonic()
        for expired in [k for k, v in _asset_cache.items() if v[0] <= now]:
            _, _, body = _asset_cache.pop(expired)
            _asset_cache_bytes -= len(body)
        value = _asset_cache.get(key)
        if value is None:
            return None
        _asset_cache.move_to_end(key)
        return _CachedAsset(value[1], value[2])


def _store_asset(key, headers, body):
    global _asset_cache_bytes
    with _asset_cache_lock:
        old = _asset_cache.pop(key, None)
        if old:
            _asset_cache_bytes -= len(old[2])
        while _asset_cache and (_asset_cache_bytes + len(body) > _ASSET_CACHE_LIMIT or len(_asset_cache) >= 128):
            _, removed = _asset_cache.popitem(last=False)
            _asset_cache_bytes -= len(removed[2])
        if len(body) <= _ASSET_CACHE_LIMIT:
            _asset_cache[key] = (time.monotonic() + _ASSET_CACHE_TTL, headers, body)
            _asset_cache_bytes += len(body)


def _send_response(handler, response, cache_key=None) -> None:
    headers = response.getheaders()
    content_types = [value for name, value in headers if name.lower() == "content-type"]
    content_type = content_types[-1] if content_types else ""
    is_html = content_type.lower().split(";", 1)[0].strip() == "text/html"
    csp_values = [value for name, value in headers if name.lower() == "content-security-policy"]
    csp = None
    if is_html:
        if len(csp_values) != 1:
            _reject_frame_policy(handler, f"{len(csp_values)} CSP header(s): {csp_values!r}")
            return
        csp = _rewrite_csp(csp_values[0])
        if csp is None:
            _reject_frame_policy(handler, f"unexpected CSP: {csp_values[0]!r}")
            return
    target = _safe_target(getattr(handler, "path", "")) or ""
    fixed_image = (target.split("?", 1)[0] in _FIXED_UI_IMAGES
                   and getattr(handler, "command", "GET") in {"GET", "HEAD"}
                   and response.status == 200
                   and content_type.split(";", 1)[0].strip() in {"image/png", "image/gif"}
                   and not any(n.lower() == "set-cookie" for n, _ in headers))
    safe_headers: list[tuple[str, str]] = []
    for name, value in headers:
        lower = name.lower()
        if lower in {"set-cookie", "x-frame-options", "content-security-policy", *_HOP_HEADERS}:
            continue
        if lower == "location":
            value = _rewrite_location(value)
            if value is None:
                _send_error(handler, 502, "Unsafe redirect")
                return
        if fixed_image and lower == "cache-control":
            continue
        safe_headers.append((name, value))
    if fixed_image:
        # Only packaged, non-personal UI images. Never extend auth/API/HTML or
        # user-upload caches. A hard refresh still reaches the authenticated gate.
        # One hour instead of five minutes: these files ship with the build and
        # changing them already means a deploy, so re-fetching the logo on every
        # studio open only added latency.
        safe_headers.append(("Cache-Control", "private, max-age=3600"))
    header_map = {name.lower(): value for name, value in headers}
    cache_control = header_map.get("cache-control", "").lower()
    vary = {v.strip().lower() for v in header_map.get("vary", "").split(",") if v.strip()}
    cacheable = (cache_key is not None and response.status == 200
                 and "immutable" in cache_control and "public" in cache_control
                 and "no-store" not in cache_control and "private" not in cache_control
                 and "set-cookie" not in header_map
                 and vary <= {"origin", "accept-encoding", "accept"}
                 and content_type.split(";", 1)[0].strip() in {
                     "application/javascript", "text/javascript", "text/css", "font/woff", "font/woff2",
                     "image/png", "image/svg+xml"})
    chunks = []
    cached_size = 0
    handler._ekko_proxy = True
    if csp:
        handler._request_csp = csp
    handler.close_connection = True
    handler.send_response(response.status, response.reason)
    for name, value in safe_headers:
        handler.send_header(name, value)
    handler.send_header("Connection", "close")
    handler.end_headers()
    handler._ekko_headers_sent = True
    if getattr(handler, "command", "GET").upper() != "HEAD":
        # read1 forwards available bytes instead of waiting to fill a 64KiB
        # buffer (important for small chunks and streaming API responses).
        read = getattr(response, "read1", response.read)
        while True:
            chunk = read(64 * 1024)
            if not chunk:
                break
            handler.wfile.write(chunk)
            if cacheable:
                cached_size += len(chunk)
                if cached_size <= _ASSET_ITEM_LIMIT:
                    chunks.append(chunk)
                else:
                    cacheable = False
                    chunks.clear()
        if cacheable:
            length = header_map.get("content-length")
            if length is None or (length.isdigit() and int(length) == cached_size):
                _store_asset(cache_key, headers, b"".join(chunks))


def proxy_http(handler, valid_origin=None) -> bool:
    method = getattr(handler, "command", "GET").upper()
    if method not in _ALLOWED_METHODS:
        handler._ekko_proxy = True
        _send_error(handler, 405, "Method Not Allowed")
        return True
    if _is_public_hook_path(handler):
        try:
            if handler.reject_blocked_ip():
                return True
        except Exception:
            handler._ekko_proxy = True
            _send_error(handler, 401, "Please sign in.")
            return True
    elif not _check_access(handler, method, valid_origin):
        return True
    raw_target = getattr(handler, "path", "")
    target = _safe_target(raw_target)
    if target is None:
        handler._ekko_proxy = True
        _send_error(handler, 400, "Invalid path")
        return True
    target_path = target.split("?", 1)[0]
    if target_path == PREFIX and method == "GET":
        handler._ekko_proxy = True
        handler.send_response(308)
        handler.send_header("Location", PREFIX + "/")
        handler.send_header("Cache-Control", "no-store")
        handler.end_headers()
        return True
    normalized_path = target_path
    for _ in range(2):
        normalized_path = unquote(normalized_path)
    if normalized_path in _AUTH_PATHS or normalized_path in _PROTECTED_PATHS:
        handler._ekko_proxy = True
        _send_error(handler, 404, "Not Found")
        return True
    headers = _request_headers(handler)
    body = _read_body(handler)
    if headers is None or body is None:
        handler._ekko_proxy = True
        _send_error(handler, 400, "Invalid request")
        return True
    cache_key = _asset_cache_key(handler, target, headers)
    if cache_key is not None:
        cached = _cached_asset(cache_key)
        if cached is not None:
            _send_response(handler, cached)
            return True
    conn = None
    try:
        # 30 秒太短：一次 chat-run 让模型答一道题常要 15~60 秒，
        # 超时后这里会吞掉异常、返回 502 "Upstream unavailable"，
        # 客户端看到的却是"网关坏了"。放到 300 秒，且可用环境变量覆盖。
        _upstream_timeout = float(os.environ.get("EKKO_PROXY_TIMEOUT", "300"))
        conn = http.client.HTTPConnection(UPSTREAM_HOST, UPSTREAM_PORT, timeout=_upstream_timeout)
        conn.request(method, target, body=body or None, headers=headers)
        response = conn.getresponse()
        if os.environ.get("WORKBENCH_DEV_RELOAD") == "1" and method != "GET":
            print(f"[ekko-proxy-dev] {method} {target} -> {response.status}", flush=True)
        _send_response(handler, response, cache_key)
    except Exception:
        handler._ekko_proxy = True
        if getattr(handler, "_ekko_headers_sent", False):
            handler.close_connection = True
        else:
            _send_error(handler, 502, "Upstream unavailable")
    finally:
        if conn:
            conn.close()
    return True


def _ws_headers(handler) -> dict[str, str] | None:
    headers = _request_headers(handler)
    if headers is None:
        return None
    key = _header(handler, "Sec-WebSocket-Key").strip()
    version = _header(handler, "Sec-WebSocket-Version").strip()
    upgrade = _header(handler, "Upgrade").strip().lower()
    connection = _header(handler, "Connection").lower()
    try:
        key_bytes = base64.b64decode(key, validate=True)
    except Exception:
        return None
    if len(key_bytes) != 16 or version != "13" or upgrade != "websocket" or "upgrade" not in connection:
        return None
    for name in ("sec-websocket-protocol", "sec-websocket-key", "sec-websocket-version"):
        value = _header(handler, name)
        if value:
            if "\r" in value or "\n" in value:
                return None
            headers[name] = value
    headers["Upgrade"] = "websocket"
    headers["Connection"] = "Upgrade"
    return headers


def _ws_accept(key: str) -> str:
    digest = hashlib.sha1((key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11").encode("ascii")).digest()
    return base64.b64encode(digest).decode("ascii")


def _register(token: str, sock: socket.socket) -> None:
    if not token:
        return
    with _registry_lock:
        _ws_registry.setdefault(token, set()).add(sock)


def _unregister(token: str, sock: socket.socket) -> None:
    if not token:
        return
    with _registry_lock:
        sockets = _ws_registry.get(token)
        if sockets:
            sockets.discard(sock)
            if not sockets:
                _ws_registry.pop(token, None)


def close_ekko_websockets_for_session(token: str) -> None:
    with _registry_lock:
        sockets = tuple(_ws_registry.get(token, ()))
    for sock in sockets:
        try:
            sock.shutdown(socket.SHUT_RDWR)
        except OSError:
            pass
        try:
            sock.close()
        except OSError:
            pass


def _tunnel(client: socket.socket, upstream: socket.socket, handler) -> None:
    client.settimeout(None)
    upstream.settimeout(None)
    while True:
        try:
            ready, _, _ = select.select((client, upstream), (), (), 30)
            if not ready:
                if not handler.authenticated():
                    return
                continue
            for source in ready:
                data = source.recv(65536)
                if not data:
                    return
                (upstream if source is client else client).sendall(data)
        except (OSError, ValueError):
            return


def proxy_websocket(handler, valid_origin=None) -> bool:
    handler._ekko_proxy = True
    if not _check_access(handler, "WEBSOCKET", valid_origin):
        return True
    target = _safe_target(getattr(handler, "path", ""))
    target_path = target.split("?", 1)[0] if target else ""
    normalized_ws_path = unquote(target_path) if target else ""
    if target is None or not (
        normalized_ws_path == "/socket.io" or normalized_ws_path.startswith("/socket.io/")
        or normalized_ws_path in {"/api/hermes/terminal", "/api/hermes/kanban/events"}
    ):
        _send_error(handler, 404, "Not Found")
        return True
    headers = _ws_headers(handler)
    if headers is None:
        _send_error(handler, 400, "Invalid WebSocket handshake")
        return True
    token = _cookie(handler, "wb_session")
    if not token:
        _send_error(handler, 401, "Please sign in.")
        return True
    upstream = None
    try:
        upstream = socket.create_connection((UPSTREAM_HOST, UPSTREAM_PORT), timeout=15)
        request = [f"GET {target} HTTP/1.1\r\n"]
        request.extend(f"{name}: {value}\r\n" for name, value in headers.items())
        request.append("\r\n")
        upstream.sendall("".join(request).encode("iso-8859-1"))
        upstream.settimeout(15)
        data = bytearray()
        while b"\r\n\r\n" not in data and len(data) <= 65536:
            chunk = upstream.recv(4096)
            if not chunk:
                raise OSError("incomplete handshake")
            data.extend(chunk)
        raw = bytes(data)
        if b"\r\n\r\n" not in raw:
            raise OSError("invalid handshake")
        head, rest = raw.split(b"\r\n\r\n", 1)
        lines = head.decode("iso-8859-1").split("\r\n")
        if not lines or not lines[0].startswith("HTTP/1.1 101 "):
            raise OSError("upgrade rejected")
        response_headers: dict[str, str] = {}
        for line in lines[1:]:
            if ":" in line:
                name, value = line.split(":", 1)
                response_headers[name.strip().lower()] = value.strip()
        expected = _ws_accept(_header(handler, "Sec-WebSocket-Key"))
        if (
            response_headers.get("upgrade", "").lower() != "websocket"
            or "upgrade" not in response_headers.get("connection", "").lower()
            or response_headers.get("sec-websocket-accept") != expected
        ):
            raise OSError("invalid upgrade response")
        selected_protocol = response_headers.get("sec-websocket-protocol", "")
        offered = {v.strip() for v in _header(handler, "Sec-WebSocket-Protocol").split(",") if v.strip()}
        if selected_protocol and selected_protocol not in offered:
            raise OSError("invalid subprotocol")
        client = handler.connection
        client.sendall(
            ("HTTP/1.1 101 Switching Protocols\r\n"
             "Upgrade: websocket\r\nConnection: Upgrade\r\n"
             f"Sec-WebSocket-Accept: {expected}\r\n"
             + (f"Sec-WebSocket-Protocol: {selected_protocol}\r\n" if selected_protocol else "")
             + "\r\n").encode("ascii")
        )
        if rest:
            client.sendall(rest)
        handler.close_connection = True
        _register(token, upstream)
        _tunnel(client, upstream, handler)
    except Exception:
        _send_error(handler, 502, "WebSocket unavailable")
    finally:
        if upstream:
            _unregister(token, upstream)
            try:
                upstream.close()
            except OSError:
                pass
    return True


def route_ekko_proxy(handler, valid_origin=None) -> bool:
    """Route only `/ekko` requests, including explicitly gated WebSocket upgrades."""
    if not _is_ekko_path(getattr(handler, "path", "")):
        return False
    handler._ekko_proxy = True
    method = getattr(handler, "command", "GET").upper()
    if method == "GET" and _header(handler, "Upgrade").strip().lower() == "websocket":
        return proxy_websocket(handler, valid_origin)
    return proxy_http(handler, valid_origin)
