"""Authenticated, fixed-loopback gateway for the OpenList admin UI.

OpenList must be configured with site_url=/openlist. Vendor bundles are not
rewritten. The browser only receives a short-lived alias bound to the current
workbench session. The OpenList administrator password, when configured, stays
in a server-side file and is never returned to the browser.
"""
from __future__ import annotations

import http.client
import gzip
import hashlib
import threading
from collections import OrderedDict
import json
import os
import re
import secrets
import urllib.parse
from http.cookies import CookieError, SimpleCookie
from pathlib import Path

from openlist_sessions import (ALIAS_PREFIX, SESSIONS, clear_openlist_session,
                               is_course_path, resolve_alias, session_key,
                               valid_credential)

OPENLIST_PREFIX = "/openlist"
OPENLIST_MANAGE = OPENLIST_PREFIX + "/@manage/settings"
HISTORY_COMPAT_JS = (Path(__file__).parent / "static" / "openlist-history.js").read_text(encoding="utf-8")
SESSION_BRIDGE_JS = (Path(__file__).parent / "static" / "openlist-session.js").read_text(encoding="utf-8")
SSO_JS = (Path(__file__).parent / "static" / "openlist-sso.js").read_text(encoding="utf-8")
BRIDGE_ENDPOINT = OPENLIST_PREFIX + "/_workbench/session"
SSO_ENDPOINT = OPENLIST_PREFIX + "/_workbench/sso"
COURSE_API_PATHS = {OPENLIST_PREFIX + "/api/fs/list", OPENLIST_PREFIX + "/api/fs/get"}
MAX_REQUEST_BYTES = 2 * 1024 * 1024
MAX_RESPONSE_BYTES = 16 * 1024 * 1024
FORWARD_HEADERS = {
    "accept", "accept-language", "authorization", "content-type",
    "range", "if-range", "if-none-match", "if-modified-since",
    "x-password", "x-requested-with", "user-agent",
}
RESPONSE_HEADERS = {
    "content-type", "content-disposition", "content-range", "accept-ranges",
    "etag", "last-modified", "www-authenticate", "retry-after",
}
VIDEO_SUFFIXES = {".mp4", ".m4v", ".webm", ".ogv", ".mov", ".mkv", ".avi", ".wmv", ".flv", ".ts", ".m2ts", ".mpg", ".mpeg", ".3gp", ".m3u8", ".m3u"}
TEXT_SUFFIXES = {".txt", ".md", ".csv", ".json", ".log"}
DOCUMENT_SUFFIXES = {".pdf", *TEXT_SUFFIXES}
PREVIEW_SUFFIXES = VIDEO_SUFFIXES | DOCUMENT_SUFFIXES
VIDEO_RESPONSE_HEADERS = {"content-range", "content-length", "accept-ranges", "etag", "last-modified"}
STREAM_CHUNK_BYTES = 64 * 1024
MAX_TEXT_PREVIEW_BYTES = 5 * 1024 * 1024
PREVIEW_CONTENT_TYPES = {
    ".mp4": "video/mp4", ".m4v": "video/mp4", ".webm": "video/webm",
    ".ogv": "video/ogg", ".mov": "video/quicktime", ".mkv": "video/x-matroska",
    ".avi": "video/x-msvideo", ".wmv": "video/x-ms-wmv", ".flv": "video/x-flv",
    ".ts": "video/mp2t", ".m2ts": "video/mp2t", ".mpg": "video/mpeg",
    ".mpeg": "video/mpeg", ".3gp": "video/3gpp", ".m3u8": "application/vnd.apple.mpegurl",
    ".m3u": "audio/x-mpegurl", ".pdf": "application/pdf", ".txt": "text/plain; charset=utf-8",
    ".md": "text/plain; charset=utf-8", ".csv": "text/plain; charset=utf-8",
    ".json": "text/plain; charset=utf-8", ".log": "text/plain; charset=utf-8",
}


def _valid_target(target: str) -> bool:
    parsed = urllib.parse.urlsplit(target)
    if parsed.scheme or parsed.netloc or parsed.fragment:
        return False
    path = parsed.path
    for _ in range(3):
        decoded = urllib.parse.unquote(path)
        if decoded == path:
            break
        path = decoded
    return (
        (path == OPENLIST_PREFIX or path.startswith(OPENLIST_PREFIX + "/"))
        and "\\" not in path
        and not any(ord(char) < 32 or ord(char) == 127 for char in target + path)
        and not any(part in (".", "..") for part in path.split("/"))
    )


def _signed_baidu_video(target: str) -> bool:
    return _signed_baidu_preview(target, VIDEO_SUFFIXES)


def _signed_baidu_preview(target: str, suffixes=PREVIEW_SUFFIXES) -> bool:
    parsed = urllib.parse.urlsplit(target)
    path = parsed.path
    for _ in range(3):
        decoded = urllib.parse.unquote(path)
        if decoded == path:
            break
        path = decoded
    if not path.startswith(OPENLIST_PREFIX + "/p/baidu/"):
        return False
    if Path(path).suffix.lower() not in suffixes:
        return False
    try:
        query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True, max_num_fields=64)
    except ValueError:
        return False
    return any(value for value in query.get("sign", []))


def _is_baidu_preview_file(path: object) -> bool:
    if not isinstance(path, str) or not path.startswith("/baidu/") or len(path) > 4096:
        return False
    decoded = path
    for _ in range(3):
        unquoted = urllib.parse.unquote(decoded)
        if unquoted == decoded:
            break
        decoded = unquoted
    return (
        decoded.startswith("/baidu/")
        and "\\" not in decoded
        and not any(ord(char) < 32 or ord(char) == 127 for char in decoded)
        and not any(part in (".", "..") for part in decoded.split("/"))
        and Path(decoded).suffix.lower() in PREVIEW_SUFFIXES
    )


def _is_baidu_video_file(path: object) -> bool:
    if not _is_baidu_preview_file(path):
        return False
    decoded = urllib.parse.unquote(str(path))
    return Path(decoded).suffix.lower() in VIDEO_SUFFIXES


def _rewrite_baidu_video_raw_url(request_body: bytes | None, response_body: bytes) -> bytes:
    """Give only supported /baidu previews a signed same-origin streaming URL."""
    if not request_body:
        return response_body
    try:
        request_data = json.loads(request_body)
        response_data = json.loads(response_body)
    except (ValueError, UnicodeDecodeError):
        return response_body
    if not isinstance(request_data, dict) or not _is_baidu_preview_file(request_data.get("path")):
        return response_body
    data = response_data.get("data") if isinstance(response_data, dict) else None
    if not isinstance(data, dict) or data.get("is_dir"):
        return response_body
    signature = data.get("sign") if isinstance(data, dict) else None
    if not isinstance(signature, str) or not signature or len(signature) > 4096:
        return response_body
    path = request_data["path"]
    data["raw_url"] = OPENLIST_PREFIX + "/p" + urllib.parse.quote(path, safe="/") + "?" + urllib.parse.urlencode({"sign": signature})
    return json.dumps(response_data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")


def _stream_video_response(handler, upstream, suffix: str = ".mp4") -> None:
    content_type = PREVIEW_CONTENT_TYPES.get(suffix, "application/octet-stream")
    if suffix in TEXT_SUFFIXES:
        raw_length = upstream.getheader("Content-Length", "")
        if not raw_length.isdigit() or int(raw_length) > MAX_TEXT_PREVIEW_BYTES:
            handler.send_error_json(413, "Text preview exceeds the 5 MiB limit.")
            return
    handler.send_response(upstream.status)
    for name, value in upstream.getheaders():
        if name.lower() in VIDEO_RESPONSE_HEADERS:
            handler.send_header(name, value)
    handler.send_header("Content-Type", content_type)
    handler.send_header("Cache-Control", "no-store")
    handler.send_header("Cross-Origin-Resource-Policy", "same-origin")
    handler.send_header("X-Content-Type-Options", "nosniff")
    handler.end_headers()
    if handler.command != "HEAD" and upstream.status not in (204, 304):
        try:
            while True:
                chunk = upstream.read(STREAM_CHUNK_BYTES)
                if not chunk:
                    break
                handler.wfile.write(chunk)
        except (BrokenPipeError, ConnectionResetError, TimeoutError, http.client.HTTPException, OSError):
            # Seeking or closing a media player is expected; do not buffer or retry.
            handler.close_connection = True


def _upstream_cookies(raw: str) -> str:
    cookies = SimpleCookie()
    try:
        cookies.load(raw)
    except CookieError:
        return ""
    # The workbench session is a gateway credential, never an upstream credential.
    return "; ".join(morsel.OutputString(attrs=[]) for name, morsel in cookies.items()
                     if name.lower() != "wb_session")


def _scoped_cookie(raw: str, secure: bool) -> str | None:
    cookies = SimpleCookie()
    try:
        cookies.load(raw)
    except CookieError:
        return None
    if len(cookies) != 1:
        return None
    name, morsel = next(iter(cookies.items()))
    if name.lower() == "wb_session":
        return None
    morsel["domain"] = ""
    morsel["path"] = OPENLIST_PREFIX + "/"
    morsel["samesite"] = "Strict"
    morsel["httponly"] = True
    if secure:
        morsel["secure"] = True
    return morsel.OutputString()


def _safe_location(location: str, request_path: str, host: str) -> str | None:
    parsed = urllib.parse.urlsplit(urllib.parse.urljoin(request_path, location))
    if parsed.netloc and parsed.netloc.lower() not in {host.lower(), "127.0.0.1:5244", "localhost:5244"}:
        return None
    target = urllib.parse.urlunsplit(("", "", parsed.path, parsed.query, parsed.fragment))
    # Redirects are only returned to this gateway, never followed by the server.
    if not _valid_target(target):
        return None
    return target


_GZIP_CACHE_LIMIT = 16 * 1024 * 1024
_GZIP_CACHE_ENTRIES = 128
_gzip_cache: OrderedDict[bytes, bytes] = OrderedDict()
_gzip_cache_bytes = 0
_gzip_cache_lock = threading.Lock()


def _gzip_static_body(body: bytes) -> bytes:
    """Content-keyed, bounded cache; never retains user/API response bodies."""
    global _gzip_cache_bytes
    key = hashlib.sha256(body).digest()
    with _gzip_cache_lock:
        cached = _gzip_cache.get(key)
        if cached is not None:
            _gzip_cache.move_to_end(key)
            return cached
    compressed = gzip.compress(body, compresslevel=6, mtime=0)
    if len(compressed) <= _GZIP_CACHE_LIMIT:
        with _gzip_cache_lock:
            if key not in _gzip_cache:
                while _gzip_cache and (_gzip_cache_bytes + len(compressed) > _GZIP_CACHE_LIMIT
                                      or len(_gzip_cache) >= _GZIP_CACHE_ENTRIES):
                    _, removed = _gzip_cache.popitem(last=False)
                    _gzip_cache_bytes -= len(removed)
                _gzip_cache[key] = compressed
                _gzip_cache_bytes += len(compressed)
    return compressed


def _compress_static_asset(body: bytes, accept_encoding: str) -> tuple[bytes, bool]:
    """Compress only when explicitly accepted; q=0 must remain identity."""
    accepted = False
    for item in accept_encoding.lower().split(','):
        parts = [part.strip() for part in item.split(';')]
        if parts[0] != 'gzip':
            continue
        try:
            quality = next((float(p[2:]) for p in parts[1:] if p.startswith('q=')), 1.0)
        except ValueError:
            quality = 0
        accepted = 0 < quality <= 1
        break
    if not accepted or len(body) < 1024:
        return body, False
    compressed = _gzip_static_body(body)
    return (compressed, True) if len(compressed) < len(body) else (body, False)


def _nonce_html(body: bytes) -> tuple[bytes, str]:
    nonce = secrets.token_urlsafe(24)
    text = body.decode("utf-8")
    text = re.sub(r"<script\b", lambda match: match.group(0) + ' nonce="' + nonce + '"', text, flags=re.I)
    compat = '<script nonce="' + nonce + '">' + SSO_JS + '\n' + HISTORY_COMPAT_JS + '\n' + SESSION_BRIDGE_JS + '</script>'
    text = re.sub(r"(?=<script\b)", lambda match: compat, text, count=1, flags=re.I)

    def manifest_credentials(match):
        tag = match.group(0)
        if not re.search(r"\brel\s*=\s*(['\"])manifest\1", tag, flags=re.I):
            return tag
        tag = re.sub(r"\s+crossorigin(?:\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]+))?", "", tag, flags=re.I)
        return tag[:-1] + ' crossorigin="use-credentials">'

    text = re.sub(r"<link\b[^>]*>", manifest_credentials, text, flags=re.I)
    # OpenList uses inline bootstrap scripts and CSS-in-JS. Keep the workbench's
    # own stricter CSP unchanged; only this proxied HTML gets a nonce policy.
    policy = (
        "default-src 'self'; "
        f"script-src 'self' 'nonce-{nonce}' 'strict-dynamic'; "
        "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://res.oplist.org; "
        "font-src 'self' data:; connect-src 'self'; object-src 'none'; "
        "base-uri 'none'; frame-src 'none'; frame-ancestors 'self'; form-action 'self'"
    )
    return text.encode("utf-8"), policy


def _validate_openlist_token(port: int, token: str) -> int:
    """Validate a browser's pre-existing login through OpenList, never its DB."""
    if not valid_credential(token) or token.startswith(ALIAS_PREFIX):
        return 401
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        connection.request("GET", OPENLIST_PREFIX + "/api/me", headers={
            "Authorization": token, "Accept": "application/json", "Accept-Encoding": "identity"})
        response = connection.getresponse()
        body = response.read(64 * 1024 + 1)
        if response.status in (401, 403):
            return response.status
        if response.status != 200 or len(body) > 64 * 1024:
            raise ValueError("OpenList session verification unavailable")
        data = json.loads(body)
        if isinstance(data, dict):
            if data.get("code") in (401, 403):
                return data["code"]
            if data.get("code") == 200 and isinstance(data.get("data"), dict):
                return 200
        raise ValueError("Invalid OpenList session verification response")
    finally:
        connection.close()


def _admin_secret() -> str:
    root = os.environ.get("WORKBENCH_DATA_DIR", "")
    if not root:
        return ""
    path = Path(root) / "openlist" / ".workbench-admin"
    try:
        text = path.read_text(encoding="utf-8").strip()
    except OSError:
        return ""
    if not text or len(text) > 256 or any(ord(char) <= 32 or ord(char) == 127 for char in text):
        return ""
    return text


def _upstream_login(port: int, password: str) -> str:
    username = os.environ.get("OPENLIST_ADMIN_USER", "admin")
    if not valid_credential(username):
        raise ValueError("Invalid OpenList administrator username")
    payload = json.dumps({"username": username, "password": password}).encode("utf-8")
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=15)
    try:
        connection.request("POST", OPENLIST_PREFIX + "/api/auth/login", body=payload, headers={
            "Content-Type": "application/json",
            "Accept": "application/json",
            "Accept-Encoding": "identity",
            "Content-Length": str(len(payload)),
        })
        response = connection.getresponse()
        body = response.read(64 * 1024 + 1)
        if response.status != 200 or len(body) > 64 * 1024:
            raise ValueError("OpenList sign-in unavailable")
        data = json.loads(body)
        token = data.get("data", {}).get("token") if isinstance(data, dict) else None
        if not isinstance(data, dict) or data.get("code") != 200 or not valid_credential(token):
            raise ValueError("OpenList sign-in rejected")
        return token
    finally:
        connection.close()


def _issue_openlist_sso(handler, port: int, key: str) -> None:
    if handler.command != "POST":
        handler.send_error_json(405, "Method not allowed.")
        return
    if not key:
        handler.send_error_json(401, "Workbench sign-in is required.")
        return
    existing = SESSIONS.get(key)
    if existing:
        handler.send_json(200, {"code": 200, "data": {"token": existing.alias}})
        return
    password = _admin_secret()
    if not password:
        handler.send_error_json(503, "OpenList automatic sign-in is not configured.")
        return
    try:
        token = _upstream_login(port, password)
        binding = SESSIONS.bind(key, token)
    except (OSError, http.client.HTTPException, ValueError, UnicodeDecodeError, json.JSONDecodeError):
        handler.send_error_json(502, "OpenList automatic sign-in is temporarily unavailable.")
        return
    handler.send_json(200, {"code": 200, "data": {"token": binding.alias}})


def _exchange_openlist_session(handler, port: int, key: str) -> None:
    if handler.command != "POST":
        handler.send_error_json(405, "Method not allowed.")
        return
    supplied = handler.headers.get("Authorization", "")
    binding = resolve_alias(key, supplied) if supplied.startswith(ALIAS_PREFIX) else None
    token = binding.token if binding else supplied
    try:
        status = _validate_openlist_token(port, token)
    except (OSError, http.client.HTTPException, ValueError, UnicodeDecodeError):
        handler.send_error_json(502, "OpenList session verification is temporarily unavailable.")
        return
    if status != 200:
        if binding and status == 401:
            SESSIONS.remove(key, binding)
        handler.send_error_json(status, "Please sign in to OpenList." if status == 401 else "OpenList permission denied.")
        return
    binding = SESSIONS.bind(key, token)
    handler.send_json(200, {"code": 200, "data": {"token": binding.alias}})


def _session_response(handler, path: str, body: bytes, key: str, binding, status: int) -> bytes:
    try:
        payload = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        payload = None
    code = payload.get("code") if isinstance(payload, dict) else None
    if binding and (status == 401 or code == 401):
        SESSIONS.remove(key, binding)
    login_response = (path.startswith(OPENLIST_PREFIX + "/api/auth/")
                      or path == OPENLIST_PREFIX + "/api/authn/webauthn_finish_login")
    data = payload.get("data") if isinstance(payload, dict) else None
    if login_response and isinstance(data, dict) and "token" in data:
        token = data.pop("token")
        if status == 200 and code == 200 and valid_credential(token):
            # OpenList, not the workbench, authenticated this login. The vendor
            # UI receives an opaque session-bound handle, never the real JWT.
            data["token"] = SESSIONS.bind(key, token).alias
        return json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode()
    return body


def route_openlist_request(handler, port: int, origin_check) -> bool:
    """Handle only /openlist, returning False for all workbench routes."""
    handler.__dict__.pop("_openlist_csp", None)
    handler.__dict__.pop("_openlist_embed", None)
    parsed = urllib.parse.urlsplit(handler.path)
    if parsed.path != OPENLIST_PREFIX and not parsed.path.startswith(OPENLIST_PREFIX + "/"):
        return False
    if not _valid_target(handler.path):
        handler.send_error_json(400, "Invalid OpenList gateway path.")
        return True
    if handler.reject_blocked_ip():
        return True
    if not handler.authenticated():
        suffix = parsed.path[len(OPENLIST_PREFIX):]
        navigation = suffix in ("", "/") or suffix.startswith(("/@manage", "/@login", "/@init"))
        if handler.command == "GET" and navigation and "text/html" in handler.headers.get("Accept", ""):
            handler.send_response(303)
            handler.send_header("Location", "/?openlist=1")
            handler.send_header("Cache-Control", "no-store")
            handler.send_header("Content-Length", "0")
            handler.end_headers()
        else:
            handler.send_error_json(401, "Please sign in to the workbench first.")
        return True
    if handler.command not in {"GET", "HEAD", "OPTIONS", "POST", "PUT", "PATCH", "DELETE"}:
        handler.send_error_json(405, "Method not allowed.")
        return True
    if handler.command not in {"GET", "HEAD", "OPTIONS"} and not origin_check(handler):
        handler.send_error_json(403, "Origin check failed.")
        return True
    if parsed.path == OPENLIST_PREFIX:
        handler.send_response(308)
        handler.send_header("Location", OPENLIST_MANAGE)
        handler.send_header("Cache-Control", "no-store")
        handler.send_header("Content-Length", "0")
        handler.end_headers()
        return True
    preview_stream = handler.command in {"GET", "HEAD"} and _signed_baidu_preview(handler.path)
    decoded_path = parsed.path
    for _ in range(3):
        unquoted_path = urllib.parse.unquote(decoded_path)
        if unquoted_path == decoded_path:
            break
        decoded_path = unquoted_path
    preview_suffix = Path(decoded_path).suffix.lower()
    if (decoded_path.startswith(OPENLIST_PREFIX + "/p/baidu/")
            and preview_suffix in PREVIEW_SUFFIXES
            and handler.command in {"GET", "HEAD"} and not preview_stream):
        handler.send_error_json(403, "A valid OpenList file signature is required for Baidu preview.")
        return True
    if handler.headers.get("Transfer-Encoding"):
        handler.send_error_json(400, "Chunked request bodies are not supported by this management gateway.")
        return True
    lengths = handler.headers.get_all("Content-Length", [])
    raw_length = lengths[0] if lengths else "0"
    if len(lengths) > 1 or not re.fullmatch(r"[0-9]+", raw_length):
        handler.send_error_json(400, "Invalid Content-Length.")
        return True
    length = int(raw_length)
    if length > MAX_REQUEST_BYTES:
        handler.send_error_json(413, "Management request is too large.")
        return True
    host = handler.headers.get("Host", "")
    if not host or not re.fullmatch(r"[A-Za-z0-9.\-\[\]:]+", host):
        handler.send_error_json(400, "Invalid Host.")
        return True
    scheme = handler.public_scheme()
    body = handler.rfile.read(length) if length else None
    if body is not None and len(body) != length:
        handler.send_error_json(400, "Incomplete request body.")
        return True
    key = session_key(handler.headers)
    if parsed.path == BRIDGE_ENDPOINT:
        _exchange_openlist_session(handler, port, key)
        return True
    if parsed.path == SSO_ENDPOINT:
        _issue_openlist_sso(handler, port, key)
        return True
    headers = {name: value for name, value in handler.headers.items() if name.lower() in FORWARD_HEADERS}
    binding = None
    authorization = handler.headers.get("Authorization", "")
    if not preview_stream and authorization.startswith(ALIAS_PREFIX):
        binding = resolve_alias(key, authorization)
        if not binding:
            handler.send_error_json(401, "OpenList session expired. Please sign in to OpenList.")
            return True
        headers = {name: value for name, value in headers.items() if name.lower() != "authorization"}
        headers["Authorization"] = binding.token
    elif not preview_stream and not authorization and handler.command == "POST" and parsed.path in COURSE_API_PATHS:
        try:
            request_data = json.loads(body or b"{}")
        except (ValueError, UnicodeDecodeError):
            request_data = None
        if not isinstance(request_data, dict) or not is_course_path(request_data.get("path")):
            handler.send_error_json(403, "Course material access is restricted to /baidu.")
            return True
        binding = SESSIONS.get(key)
        if binding:
            # Only these two read-only Baidu APIs can use the implicit bridge.
            # Admin APIs still require explicit OpenList authorization.
            headers = {name: value for name, value in headers.items() if name.lower() != "authorization"}
            headers["Authorization"] = binding.token
    if preview_stream:
        # File signatures authorize this stream; never forward OpenList admin credentials/cookies.
        headers = {name: value for name, value in headers.items() if name.lower() not in {"authorization", "cookie"}}
        try:
            query_fields = urllib.parse.parse_qsl(parsed.query, keep_blank_values=True, max_num_fields=64)
        except ValueError:
            handler.send_error_json(400, "Invalid video playback query.")
            return True
        if not any(key == "force" for key, _ in query_fields):
            target = handler.path + ("&" if parsed.query else "?") + "force=1"
        else:
            target = handler.path
    else:
        target = handler.path
    headers.update({"Host": host, "Accept-Encoding": "identity", "X-Forwarded-Host": host,
                    "X-Forwarded-Proto": scheme, "X-Forwarded-For": handler.client_address[0]})
    if handler.headers.get("Origin") and not preview_stream:
        headers["Origin"] = handler.headers["Origin"]
    cookie = _upstream_cookies(handler.headers.get("Cookie", "")) if not preview_stream else ""
    if cookie:
        headers["Cookie"] = cookie
    if parsed.path == OPENLIST_PREFIX + "/api/auth/logout":
        clear_openlist_session(handler.headers)
    connection = http.client.HTTPConnection("127.0.0.1", port, timeout=60 if preview_stream else 15)
    try:
        connection.request(handler.command, target, body=body, headers=headers)
        upstream = connection.getresponse()
        if preview_stream:
            _stream_video_response(handler, upstream, preview_suffix)
            return True
        response_body = upstream.read(MAX_RESPONSE_BYTES + 1)
        if len(response_body) > MAX_RESPONSE_BYTES:
            raise ValueError("Response exceeds the management gateway limit")
        if (handler.command == "POST" and parsed.path == OPENLIST_PREFIX + "/api/fs/list"
                and upstream.status == 200):
            cache_listing = getattr(handler, "cache_course_listing", None)
            if callable(cache_listing):
                try:
                    cache_listing(body, response_body)
                except Exception:
                    # Optional workbench caching must not alter proxy behavior.
                    pass
        response_body = _session_response(handler, parsed.path, response_body, key, binding, upstream.status)
        if (handler.command == "POST" and parsed.path == OPENLIST_PREFIX + "/api/fs/get"
                and upstream.getheader("Content-Type", "").split(";", 1)[0].strip() == "application/json"):
            response_body = _rewrite_baidu_video_raw_url(body, response_body)
        response_headers = upstream.getheaders()
        location = upstream.getheader("Location")
        if location:
            location = _safe_location(location, handler.path, host)
            if location is None:
                raise ValueError("Redirect is outside the management gateway")
        if handler.command != "HEAD" and upstream.getheader("Content-Type", "").split(";", 1)[0].strip() == "text/html":
            if upstream.getheader("Content-Encoding", "identity") != "identity":
                raise ValueError("Unexpected compressed HTML")
            response_body, handler._openlist_csp = _nonce_html(response_body)
            handler._openlist_embed = True
        # Transform only complete static text representations, never API bodies,
        # nonce-bearing HTML, range responses or file previews.
        asset_type = upstream.getheader("Content-Type", "").split(";", 1)[0].strip()
        compressible = (handler.command == "GET" and upstream.status == 200
                        and parsed.path.startswith(OPENLIST_PREFIX + "/assets/")
                        and asset_type in {"application/javascript", "text/javascript", "text/css"}
                        and not handler.headers.get("Range")
                        and upstream.getheader("Content-Encoding", "identity") == "identity")
        compressed = False
        if compressible:
            response_body, compressed = _compress_static_asset(response_body, handler.headers.get("Accept-Encoding", ""))
        # Only packaged content-addressed JS/CSS gets a fresh private cache.
        # The HTML remains no-store so an upgrade discovers the new file names.
        cacheable_bundle = (handler.command in {"GET", "HEAD"}
                            and upstream.status == 200
                            and re.fullmatch(r"/openlist/assets/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8,}\.(?:js|css)", parsed.path) is not None
                            and asset_type in {"application/javascript", "text/javascript", "text/css"}
                            and not handler.headers.get("Range")
                            and not upstream.getheader("Set-Cookie")
                            and upstream.getheader("Content-Encoding", "identity") == "identity")
        bundle_etag = None
        not_modified = False
        if cacheable_bundle and handler.command == "GET":
            bundle_etag = '"' + hashlib.sha256(response_body).hexdigest() + '"'
            candidates = {tag.strip().removeprefix("W/") for tag in handler.headers.get("If-None-Match", "").split(",")}
            not_modified = "*" in candidates or bundle_etag in candidates
        status = 304 if not_modified else upstream.status
        handler.send_response(status)
        if compressible or cacheable_bundle or upstream.status == 304:
            handler.send_header("Vary", "Accept-Encoding")
        if compressed:
            handler.send_header("Content-Encoding", "gzip")
        if bundle_etag:
            handler.send_header("ETag", bundle_etag)
        for name, value in response_headers:
            if bundle_etag and name.lower() == "etag":
                continue
            if compressed and name.lower() == "etag" and not value.startswith("W/"):
                handler.send_header(name, "W/" + value)
            elif name.lower() in RESPONSE_HEADERS:
                handler.send_header(name, value)
            elif name.lower() == "set-cookie":
                scoped = _scoped_cookie(value, scheme == "https")
                if scoped:
                    handler.send_header("Set-Cookie", scoped)
        if location:
            handler.send_header("Location", location)
        # Cache only packaged static code privately; all network requests still
        # pass the workbench auth gate. Never cache nonce HTML or user API data.
        static_asset = (handler.command in {"GET", "HEAD"}
                        and parsed.path.startswith(OPENLIST_PREFIX + "/assets/")
                        and upstream.status in {200, 304}
                        and upstream.getheader("Content-Type", "").split(";", 1)[0].strip() != "text/html")
        handler.send_header("Cache-Control", "private, max-age=86400, immutable" if cacheable_bundle else ("private, no-cache" if static_asset else "no-store"))
        handler.send_header("Cross-Origin-Opener-Policy", "same-origin")
        handler.send_header("Cross-Origin-Resource-Policy", "same-origin")
        if status != 304:
            handler.send_header("Content-Length", str(len(response_body)) if handler.command != "HEAD" else upstream.getheader("Content-Length", "0"))
        handler.end_headers()
        if handler.command != "HEAD" and status != 304:
            handler.wfile.write(response_body)
    except (OSError, http.client.HTTPException, ValueError, UnicodeDecodeError):
        handler.send_error_json(502, "OpenList management is temporarily unavailable. Please try again later.")
    finally:
        connection.close()
    return True
