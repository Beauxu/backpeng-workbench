"""Authenticated same-origin reverse proxy for the existing Hermes WebUI.

The upstream remains the user's Hermes service. This module does not implement
or copy a chat UI; it gates and streams the native HTML, assets, API and SSE.
"""
from __future__ import annotations

import gzip
import hashlib
import http.client
import ipaddress
import json
import os
import re
import secrets
import ssl
import time
import urllib.parse
from typing import Any

from hermes_diagnostics import attempt_for_hermes_session, elapsed_ms, emit_event

_PREFIX = "/hermes"
_DEFAULT_UPSTREAM = "http://127.0.0.1:8787"
_MAX_REQUEST_BODY = 128 * 1024 * 1024
_MAX_HTML_BYTES = 16 * 1024 * 1024
_SERVICE_WORKER_POLICY_MARKER = b"// Workbench service-worker policy revision: same-origin-fetch-v1\n"
_HOP_HEADERS = frozenset({
    "connection", "keep-alive", "proxy-authenticate", "proxy-authorization",
    "te", "trailers", "transfer-encoding", "upgrade", "host",
})
# The native UI uses session/profile cookies and Hermes' CSRF header. Forward
# application credentials and Hermes-namespaced headers, but no arbitrary X-*.
_FORWARD_HEADERS = frozenset({
    "accept", "accept-language", "content-type", "if-range", "range",
    "user-agent",
})
_CSRF_HEADERS = frozenset({"x-hermes-csrf-token", "x-csrf-token"})
_AUTH_HEADERS = frozenset({"authorization"})
_ROUTING_HEADERS = frozenset({
    "forwarded", "x-forwarded", "x-real-ip", "x-original-host",
    "x-original-url", "x-rewrite-url",
})
_COOKIE_NAME_RE = re.compile(r"^[-!#$%&'*+.^_`|~0-9A-Za-z]+$")
_BAD_PATH_ESCAPE_RE = re.compile(
    r"%(?![0-9a-fA-F]{2})|%(?:2e|2f|5c|25|3f|23|0[0-9a-f]|1[0-9a-f]|7f)",
    re.IGNORECASE,
)
_STATIC_CONTENT_TYPES = ("text/html",)
_STATIC_CACHE_MAX_AGE = 300
_MAX_STATIC_RESPONSE_BYTES = 32 * 1024 * 1024
_STATIC_COMPRESSIBLE_MIME_TYPES = frozenset({
    "application/javascript", "application/x-javascript", "text/javascript",
    "text/css", "image/svg+xml", "application/json", "text/json",
    "application/manifest+json",
})


def _safe_url_path(path: str, required_prefix: str | None = None) -> bool:
    if (not isinstance(path, str) or not path.startswith("/") or path.startswith("//")
            or "\\" in path or "//" in path or "?" in path or "#" in path
            or _BAD_PATH_ESCAPE_RE.search(path)
            or any(ord(char) < 0x20 or ord(char) == 0x7F for char in path)):
        return False
    try:
        decoded = urllib.parse.unquote(path, errors="strict")
    except (UnicodeDecodeError, ValueError):
        return False
    if ("\\" in decoded or "?" in decoded or "#" in decoded
            or any(ord(char) < 0x20 or ord(char) == 0x7F for char in decoded)
            or any(segment in {".", ".."} for segment in decoded.split("/"))):
        return False
    if required_prefix and not (decoded == required_prefix or decoded.startswith(required_prefix + "/")):
        return False
    return True


def _upstream() -> tuple[http.client.HTTPConnection, str, str]:
    raw = os.environ.get("WORKBENCH_HERMES_API_URL", _DEFAULT_UPSTREAM).strip().rstrip("/")
    parsed = urllib.parse.urlsplit(raw)
    if (parsed.scheme not in {"http", "https"} or not parsed.hostname
            or parsed.username or parsed.password or parsed.query or parsed.fragment):
        raise ValueError("invalid upstream")
    hostname = parsed.hostname.lower()
    if "%" in hostname:
        raise ValueError("Hermes upstream must use a literal loopback host")
    try:
        address = ipaddress.ip_address(hostname)
    except ValueError as exc:
        raise ValueError("Hermes upstream must be a literal loopback IP") from exc
    if not address.is_loopback:
        raise ValueError("Hermes upstream must be loopback")
    if parsed.path not in {"", "/"}:
        raise ValueError("Hermes upstream must be a loopback origin without a path")
    configured_port = parsed.port
    if configured_port == 0:
        raise ValueError("invalid Hermes upstream port")
    port = configured_port if configured_port is not None else (443 if parsed.scheme == "https" else 80)
    if parsed.scheme == "https":
        conn: http.client.HTTPConnection = http.client.HTTPSConnection(
            parsed.hostname, port, timeout=180, context=ssl.create_default_context(),
        )
    else:
        conn = http.client.HTTPConnection(parsed.hostname, port, timeout=180)
    base_path = parsed.path.rstrip("/")
    origin = f"{parsed.scheme}://{parsed.netloc}"
    return conn, base_path, origin


def _is_hermes_url(path: str) -> bool:
    return path == _PREFIX or path.startswith(_PREFIX + "/")


def _hermes_cookie_names() -> set[str]:
    auth_name = os.environ.get("HERMES_WEBUI_COOKIE_NAME", "").strip() or "hermes_session"
    profile_name = (
        os.environ.get("HERMES_WEBUI_PROFILE_COOKIE_NAME", "").strip()
        or os.environ.get("WEBUI_PROFILE_COOKIE_NAME", "").strip()
        or "hermes_profile"
    )
    return {
        name for name in (auth_name, profile_name)
        if _COOKIE_NAME_RE.fullmatch(name)
        and name.lower() != "wb_session"
        and not name.lower().startswith(("wb_", "openlist_"))
    }


def _filtered_cookie(raw: str) -> str:
    kept: list[str] = []
    allowed = _hermes_cookie_names()
    for piece in raw.split(";"):
        name, sep, value = piece.strip().partition("=")
        if not sep or name not in allowed:
            continue
        kept.append(f"{name}={value}")
    return "; ".join(kept)


def _safe_response_header(name: str, value: str) -> bool:
    if not _COOKIE_NAME_RE.fullmatch(name):
        return False
    return not any((ord(char) < 0x20 and char != "\t") or ord(char) == 0x7F for char in value)


def _accepts_gzip(value: str) -> bool:
    gzip_quality: float | None = None
    wildcard_quality: float | None = None
    for item in value.split(","):
        coding, *_params = item.strip().split(";")
        coding = coding.strip().lower()
        if not coding:
            continue
        quality = 1.0
        for param in _params:
            key, sep, raw_quality = param.strip().partition("=")
            if sep and key.strip().lower() == "q":
                try:
                    quality = float(raw_quality.strip())
                except ValueError:
                    quality = 0.0
                if not 0.0 <= quality <= 1.0:
                    quality = 0.0
                break
        if coding == "gzip":
            gzip_quality = quality
        elif coding == "*":
            wildcard_quality = quality
    return (gzip_quality if gzip_quality is not None else wildcard_quality or 0.0) > 0.0


def _static_etag(body: bytes) -> str:
    return '"' + hashlib.sha256(body).hexdigest() + '"'


def _if_none_match_matches(value: str, etag: str) -> bool:
    value = value.strip()
    if value == "*":
        return True
    if not re.fullmatch(r'\s*(?:W/)?"[^"\r\n]*"(?:\s*,\s*(?:W/)?"[^"\r\n]*")*\s*', value):
        return False
    return any(
        match.removeprefix("W/") == etag.removeprefix("W/")
        for match in re.findall(r'(?:W/)"[^"\r\n]*"|"[^"\r\n]*"', value)
    )


def _merge_vary(values: list[str], required: str) -> str:
    tokens: dict[str, str] = {}
    for value in values:
        for item in value.split(","):
            token = item.strip()
            if token == "*":
                return "*"
            if token:
                tokens.setdefault(token.lower(), token)
    tokens.setdefault(required.lower(), required)
    return ", ".join(tokens.values())


def _rewrite_set_cookie(value: str) -> str | None:
    parts = [part.strip() for part in value.split(";") if part.strip()]
    if not parts:
        return None
    cookie_name = parts[0].partition("=")[0].strip()
    if cookie_name not in _hermes_cookie_names():
        return None
    rewritten = [parts[0]]
    has_path = False
    for part in parts[1:]:
        if part.lower().startswith("domain="):
            # The upstream host must never be exposed as the browser cookie domain.
            continue
        if part.lower().startswith("path="):
            upstream_path = part.split("=", 1)[1] or "/"
            if upstream_path == _PREFIX or upstream_path.startswith(_PREFIX + "/"):
                path = upstream_path
            else:
                path = _PREFIX + (upstream_path if upstream_path.startswith("/") else "/" + upstream_path)
            if not _safe_url_path(path, _PREFIX):
                return None
            rewritten.append("Path=" + path)
            has_path = True
        else:
            rewritten.append(part)
    if not has_path:
        rewritten.append("Path=/hermes/")
    return "; ".join(rewritten)


def _rewrite_location(value: str, upstream_origin: str, base_path: str) -> str | None:
    try:
        reference = urllib.parse.urlsplit(value)
        if reference.scheme and reference.scheme.lower() not in {"http", "https"}:
            return None
        base = upstream_origin + (base_path + "/" if base_path else "/")
        dest = urllib.parse.urlsplit(urllib.parse.urljoin(base, value))
        upstream = urllib.parse.urlsplit(upstream_origin)
        if dest.scheme.lower() != upstream.scheme.lower() or dest.netloc.lower() != upstream.netloc.lower():
            return None
        path = dest.path or "/"
        if base_path and path == base_path:
            path = "/"
        elif base_path and path.startswith(base_path + "/"):
            path = path[len(base_path):]
        if not _safe_url_path(path):
            return None
        local_path = _PREFIX + (path if path.startswith("/") else "/" + path)
        return urllib.parse.urlunsplit(("", "", local_path, dest.query, dest.fragment))
    except (TypeError, ValueError):
        return None


def _html_csp(nonce: str) -> str:
    return (
        "default-src 'self'; "
        f"script-src 'self' 'nonce-{nonce}' https://cdn.jsdelivr.net; "
        "style-src 'self' 'unsafe-inline' https://cdn.jsdelivr.net; "
        "img-src 'self' data: blob:; "
        "font-src 'self' data: https://cdn.jsdelivr.net; "
        "connect-src 'self'; "
        "media-src 'self' blob:; worker-src 'self' blob:; "
        "object-src 'none'; base-uri 'self'; frame-ancestors 'self'; form-action 'self'"
    )


def _service_worker_csp() -> str:
    # A worker's response CSP governs its own fetch/cache.addAll requests.
    # The generic non-HTML default-src 'none' makes an activated native worker
    # break later navigations. Keep networking same-origin and its scope limited
    # to /hermes/ by continuing to omit upstream Service-Worker-Allowed.
    return (
        "default-src 'none'; script-src 'self'; connect-src 'self'; "
        "object-src 'none'; base-uri 'none'; frame-ancestors 'self'; form-action 'none'"
    )


def _rewrite_html(body: bytes, nonce: str) -> bytes | None:
    try:
        text = body.decode("utf-8")
    except UnicodeDecodeError:
        return None

    def add_nonce(match: re.Match[str]) -> str:
        attrs = match.group(1)
        if re.search(r"\bsrc\s*=", attrs, flags=re.IGNORECASE):
            return match.group(0)
        if re.search(r"\bnonce\s*=", attrs, flags=re.IGNORECASE):
            attrs = re.sub(
                r"\bnonce\s*=\s*(?:\"[^\"]*\"|'[^']*'|[^\s>]*)",
                f'nonce="{nonce}"',
                attrs,
                count=1,
                flags=re.IGNORECASE,
            )
            return f"<script{attrs}>"
        return f'<script nonce="{nonce}"{attrs}>'

    text = re.sub(r"<script\b([^>]*)>", add_nonce, text, flags=re.IGNORECASE)
    shim = f'''<script nonce="{nonce}">
(function(){{
  var prefix='/hermes';
  function mapUrl(raw){{
    try{{
      var u=new URL(raw,document.baseURI||location.href);
      var local=u.origin===location.origin||((u.protocol==='ws:'||u.protocol==='wss:')&&u.host===location.host);
      if(local&&!u.pathname.startsWith(prefix+'/')&&u.pathname!==prefix){{
        u.pathname=prefix+(u.pathname==='/'?'/':u.pathname);
      }}
      return u.href;
    }}catch(_e){{return raw;}}
  }}
  var rawFetch=window.fetch.bind(window);
  window.fetch=function(input,init){{
    try{{
      if(input instanceof Request){{var mapped=mapUrl(input.url);if(mapped!==input.url)input=new Request(mapped,input);}}
      else input=mapUrl(input);
    }}catch(_e){{}}
    return rawFetch(input,init);
  }};
  if(window.XMLHttpRequest){{
    var rawOpen=XMLHttpRequest.prototype.open;
    XMLHttpRequest.prototype.open=function(method,url){{var args=Array.prototype.slice.call(arguments);args[1]=mapUrl(url);return rawOpen.apply(this,args);}};
  }}
  if(window.EventSource){{
    var RawEventSource=window.EventSource;
    var HermesEventSource=function(url,options){{return new RawEventSource(mapUrl(url),options);}};
    HermesEventSource.prototype=RawEventSource.prototype;window.EventSource=HermesEventSource;
  }}
  if(window.WebSocket){{
    var RawWebSocket=window.WebSocket;
    var HermesWebSocket=function(url,protocols){{return protocols===undefined?new RawWebSocket(mapUrl(url)):new RawWebSocket(mapUrl(url),protocols);}};
    HermesWebSocket.prototype=RawWebSocket.prototype;window.WebSocket=HermesWebSocket;
  }}
  if(navigator.sendBeacon){{var rawBeacon=navigator.sendBeacon.bind(navigator);navigator.sendBeacon=function(url,data){{return rawBeacon(mapUrl(url),data);}};}}
  var rawOpenWindow=window.open.bind(window);window.open=function(url){{var args=Array.prototype.slice.call(arguments);if(url)args[0]=mapUrl(url);return rawOpenWindow.apply(window,args);}};
  ['pushState','replaceState'].forEach(function(name){{var original=history[name].bind(history);history[name]=function(state,title,url){{return original(state,title,url?mapUrl(url):url);}};}});
  document.addEventListener('click',function(event){{var a=event.target&&event.target.closest?event.target.closest('a[href]'):null;if(a)a.href=mapUrl(a.href);}},true);
}})();
</script>'''
    head = re.search(r"<head\b[^>]*>", text, flags=re.IGNORECASE)
    if head:
        text = text[:head.end()] + shim + text[head.end():]
    else:
        text = shim + text
    return text.encode("utf-8")


def _request_headers(handler: Any, upstream_origin: str, forwarded_path: str) -> dict[str, str]:
    headers: dict[str, str] = {}
    get_all = getattr(handler.headers, "get_all", None)
    connection_values = get_all("Connection") if callable(get_all) else None
    if connection_values is None:
        connection_values = [handler.headers.get("Connection", "")]
    elif isinstance(connection_values, str):
        connection_values = [connection_values]
    connection_nominated = {
        token.strip().lower()
        for value in connection_values
        for token in value.split(",")
        if token.strip()
    }
    for name, value in handler.headers.items():
        lower = name.lower()
        if (not _COOKIE_NAME_RE.fullmatch(name)
                or lower in _HOP_HEADERS
                or lower in connection_nominated
                or lower in _ROUTING_HEADERS
                or lower.startswith("x-forwarded-")
                or lower in {"content-length", "accept-encoding"}):
            continue
        if lower == "cookie":
            cookie = _filtered_cookie(value)
            if cookie:
                headers["Cookie"] = cookie
            continue
        if lower == "origin":
            headers["Origin"] = upstream_origin
            continue
        if lower == "referer":
            referer_path = urllib.parse.urlsplit(forwarded_path).path or "/"
            headers["Referer"] = upstream_origin + referer_path
            continue
        if (lower in _CSRF_HEADERS or lower in _FORWARD_HEADERS
                or lower in _AUTH_HEADERS or lower.startswith("x-hermes-")):
            headers[name] = value
    return headers


def _send_proxy_error(handler: Any, status: int, message: str) -> None:
    handler.send_error_json(status, message)


def _proxy_event(
    handler: Any,
    *,
    component: str,
    stage: str,
    outcome: str,
    duration_ms: int | None = None,
    http_status: int | None = None,
    failure_code: str | None = None,
) -> None:
    request_id = getattr(handler, "_diagnostic_request_id", None)
    if request_id:
        emit_event(
            request_id,
            component=component,
            stage=stage,
            outcome=outcome,
            duration_ms=duration_ms,
            http_status=http_status,
            failure_code=failure_code,
            attempt_id=getattr(handler, "_diagnostic_attempt_id", None),
        )


def _proxy_response_event(handler: Any, status: int, outcome: str, failure_code: str | None = None) -> None:
    started_at = getattr(handler, "_diagnostic_started_at", None)
    _proxy_event(
        handler,
        component="workbench",
        stage="response",
        outcome=outcome,
        duration_ms=elapsed_ms(started_at) if isinstance(started_at, (int, float)) else None,
        http_status=status,
        failure_code=failure_code,
    )


def route_hermes_proxy(handler: Any, valid_origin) -> bool:
    """Handle one /hermes request, returning False when it is not in this mount."""
    parsed = urllib.parse.urlsplit(handler.path)
    path = parsed.path
    raw_path = handler.path.split("?", 1)[0]
    if not _is_hermes_url(path):
        return False
    method = str(getattr(handler, "command", "GET")).upper()
    session_values = urllib.parse.parse_qs(parsed.query, keep_blank_values=True).get("session_id", [])
    attempt_id = attempt_for_hermes_session(session_values[0]) if len(session_values) == 1 else None
    begin_diagnostic = getattr(handler, "begin_hermes_diagnostic", None)
    if callable(begin_diagnostic):
        begin_diagnostic("hermes_proxy", attempt_id=attempt_id)
    if handler.reject_blocked_ip():
        return True
    if method in {"POST", "PUT", "PATCH", "DELETE"} and not valid_origin(handler):
        _send_proxy_error(handler, 403, "Origin check failed.")
        return True
    if not handler.require_auth():
        return True
    handler._hermes_proxy = True
    handler.close_connection = True
    if (parsed.scheme or parsed.netloc or parsed.fragment or raw_path != path or not handler.path.startswith("/")
            or not _safe_url_path(path, _PREFIX)):
        _send_proxy_error(handler, 400, "Invalid Hermes path.")
        return True

    if path == _PREFIX and method in {"GET", "HEAD"}:
        handler.send_response(308)
        handler.send_header("Location", _PREFIX + "/" + ("?" + parsed.query if parsed.query else ""))
        handler.send_header("Cache-Control", "no-store")
        request_id = getattr(handler, "_diagnostic_request_id", None)
        if request_id:
            handler.send_header("X-Request-ID", request_id)
        handler.send_header("Content-Length", "0")
        handler.end_headers()
        _proxy_response_event(handler, 308, "success")
        return True

    length_text = handler.headers.get("Content-Length", "0")
    try:
        length = int(length_text)
    except (TypeError, ValueError):
        _send_proxy_error(handler, 400, "Invalid content length.")
        return True
    if length < 0 or length > _MAX_REQUEST_BODY:
        _send_proxy_error(handler, 413, "Hermes request body is too large.")
        return True
    if handler.headers.get("Transfer-Encoding", ""):
        _send_proxy_error(handler, 411, "Chunked request bodies are not supported by this bridge.")
        return True
    body = handler.rfile.read(length) if length else None
    if length and (body is None or len(body) != length):
        _send_proxy_error(handler, 400, "Incomplete request body.")
        return True

    conn: http.client.HTTPConnection | None = None
    upstream_started = time.perf_counter()
    _proxy_event(
        handler,
        component="hermes_proxy",
        stage="hermes_proxy_upstream",
        outcome="started",
    )
    try:
        conn, base_path, upstream_origin = _upstream()
        upstream_path = path[len(_PREFIX):] or "/"
        if not upstream_path.startswith("/"):
            upstream_path = "/" + upstream_path
        target = base_path + upstream_path
        if parsed.query:
            target += "?" + parsed.query
        headers = _request_headers(handler, upstream_origin, target)
        conn.request(method, target, body=body, headers=headers)
        response = conn.getresponse()
        upstream_failed = response.status >= 500
        _proxy_event(
            handler,
            component="hermes_proxy",
            stage="hermes_proxy_upstream",
            outcome="failed" if upstream_failed else "success",
            duration_ms=elapsed_ms(upstream_started),
            http_status=response.status,
            failure_code="proxy_upstream_http_error" if upstream_failed else None,
        )
    except (OSError, http.client.HTTPException, ssl.SSLError, ValueError):
        _proxy_event(
            handler,
            component="hermes_proxy",
            stage="hermes_proxy_upstream",
            outcome="failed",
            duration_ms=elapsed_ms(upstream_started),
            failure_code="proxy_upstream_unavailable",
        )
        if conn is not None:
            try:
                conn.close()
            except OSError:
                pass
        _send_proxy_error(handler, 502, "Hermes WebUI is unavailable.")
        return True

    content_type = response.getheader("Content-Type", "")
    content_length = response.getheader("Content-Length")
    service_worker_script = (
        response.status == 200 and upstream_path == "/sw.js"
        and content_type.split(";", 1)[0].strip().lower()
        in {"application/javascript", "text/javascript"}
    )
    static_response = (
        method == "GET" and response.status == 200
        and upstream_path.startswith("/static/")
        and not response.getheader("Content-Encoding")
        and not content_type.lower().startswith(_STATIC_CONTENT_TYPES)
    )
    static_body: bytes | None = None
    static_prefix: bytes | None = None
    static_etag: str | None = None
    static_vary: str | None = None
    static_gzip = False
    static_not_modified = False
    downstream_status = response.status
    rewritten: bytes | None = None
    nonce = secrets.token_urlsafe(18)
    stream_started = time.perf_counter()
    _proxy_event(
        handler,
        component="hermes_proxy",
        stage="hermes_proxy_stream",
        outcome="started",
    )
    if static_response:
        try:
            try:
                advertised_size = int(content_length) if content_length is not None else None
            except (TypeError, ValueError):
                advertised_size = None
            if advertised_size is not None and advertised_size > _MAX_STATIC_RESPONSE_BYTES:
                static_response = False
            else:
                static_parts: list[bytes] = []
                static_size = 0
                read_static_chunk = getattr(response, "read1", response.read)
                while static_size <= _MAX_STATIC_RESPONSE_BYTES:
                    chunk = read_static_chunk(
                        min(64 * 1024, _MAX_STATIC_RESPONSE_BYTES + 1 - static_size)
                    )
                    if not chunk:
                        break
                    static_parts.append(chunk)
                    static_size += len(chunk)
                if static_size > _MAX_STATIC_RESPONSE_BYTES:
                    static_response = False
                    static_prefix = b"".join(static_parts)
                else:
                    raw_static_body = b"".join(static_parts)
                    static_body = raw_static_body
                    media_type = content_type.split(";", 1)[0].strip().lower()
                    is_compressible = (
                        media_type in _STATIC_COMPRESSIBLE_MIME_TYPES
                        or media_type.endswith("+json")
                    )
                    if is_compressible and _accepts_gzip(
                        handler.headers.get("Accept-Encoding", "")
                    ):
                        static_body = gzip.compress(raw_static_body, mtime=0)
                        static_gzip = True
                    static_etag = _static_etag(static_body)
                    vary_values = [
                        value for name, value in response.getheaders()
                        if name.lower() == "vary"
                    ]
                    static_vary = _merge_vary(vary_values, "Accept-Encoding")
                    static_not_modified = _if_none_match_matches(
                        handler.headers.get("If-None-Match", ""), static_etag
                    )
                    if static_not_modified:
                        downstream_status = 304
        except (ValueError, OSError, http.client.HTTPException):
            _proxy_event(
                handler,
                component="hermes_proxy",
                stage="hermes_proxy_stream",
                outcome="failed",
                duration_ms=elapsed_ms(stream_started),
                http_status=response.status,
                failure_code="proxy_stream_failed",
            )
            try:
                conn.close()
            except OSError:
                pass
            _send_proxy_error(handler, 502, "Hermes WebUI response could not be streamed safely.")
            return True
    if (method != "HEAD" and response.status == 200
            and (content_type.lower().startswith(_STATIC_CONTENT_TYPES) or service_worker_script)):
        try:
            if content_length is not None and int(content_length) > _MAX_HTML_BYTES:
                raise ValueError("html response too large")
            html_parts: list[bytes] = []
            html_size = 0
            read_html_chunk = getattr(response, "read1", response.read)
            while html_size <= _MAX_HTML_BYTES:
                chunk = read_html_chunk(min(64 * 1024, _MAX_HTML_BYTES + 1 - html_size))
                if not chunk:
                    break
                html_parts.append(chunk)
                html_size += len(chunk)
            if html_size > _MAX_HTML_BYTES:
                raise ValueError("html response too large")
            raw_body = b"".join(html_parts)
            # Header-only changes may not replace an already-installed worker.
            # A stable byte revision makes its updated CSP install reliably.
            rewritten = (_SERVICE_WORKER_POLICY_MARKER + raw_body
                         if service_worker_script else _rewrite_html(raw_body, nonce))
            if rewritten is None:
                raise ValueError("html response could not be rewritten")
        except (ValueError, OSError, http.client.HTTPException):
            _proxy_event(
                handler,
                component="hermes_proxy",
                stage="hermes_proxy_stream",
                outcome="failed",
                duration_ms=elapsed_ms(stream_started),
                http_status=response.status,
                failure_code="proxy_stream_failed",
            )
            try:
                conn.close()
            except OSError:
                pass
            _send_proxy_error(handler, 502, "Hermes WebUI response could not be streamed safely.")
            return True

    if service_worker_script:
        handler._request_csp = _service_worker_csp()
        if method == "HEAD" and content_length and content_length.isdigit():
            content_length = str(int(content_length) + len(_SERVICE_WORKER_POLICY_MARKER))
    elif rewritten is not None:
        handler._request_csp = _html_csp(nonce)
    stream_failure_code: str | None = None
    try:
        handler.send_response(downstream_status)
        for name, value in response.getheaders():
            if not _safe_response_header(name, value):
                continue
            lower = name.lower()
            if lower in _HOP_HEADERS or lower in {"content-security-policy", "content-length", "etag", "content-encoding"}:
                continue
            if static_response and lower in {"cache-control", "vary"}:
                continue
            if lower == "set-cookie":
                cookie = _rewrite_set_cookie(value)
                if cookie is not None:
                    handler.send_header("Set-Cookie", cookie)
            elif lower == "location":
                location = _rewrite_location(value, upstream_origin, base_path)
                if location is not None:
                    handler.send_header("Location", location)
            # Service-Worker-Allowed is intentionally not forwarded: the native
            # worker must stay scoped to /hermes/, not the whole Workbench.
            elif lower in {"content-type", "last-modified", "expires", "vary", "accept-ranges", "content-range", "content-disposition", "www-authenticate", "retry-after", "x-content-type-options", "x-accel-buffering"}:
                handler.send_header(name, value)
        if static_response:
            handler.send_header(
                "Cache-Control",
                f"private, max-age={_STATIC_CACHE_MAX_AGE}, must-revalidate",
            )
            handler.send_header("ETag", static_etag or "")
            handler.send_header("Vary", static_vary or "Accept-Encoding")
            if static_gzip:
                handler.send_header("Content-Encoding", "gzip")
            if not static_not_modified and static_body is not None:
                handler.send_header("Content-Length", str(len(static_body)))
        elif rewritten is not None:
            handler.send_header("Content-Length", str(len(rewritten)))
        elif content_length and content_length.isdigit():
            handler.send_header("Content-Length", content_length)
        if not static_response:
            handler.send_header("Cache-Control", "no-store")
        handler.send_header("Connection", "close")
        request_id = getattr(handler, "_diagnostic_request_id", None)
        if request_id:
            handler.send_header("X-Request-ID", request_id)
        handler.end_headers()
        if method != "HEAD":
            if static_response:
                if not static_not_modified and static_body is not None:
                    handler.wfile.write(static_body)
                    handler.wfile.flush()
            elif rewritten is not None:
                handler.wfile.write(rewritten)
                handler.wfile.flush()
            else:
                if static_prefix:
                    handler.wfile.write(static_prefix)
                    handler.wfile.flush()
                read_chunk = getattr(response, "read1", response.read)
                while True:
                    chunk = read_chunk(64 * 1024)
                    if not chunk:
                        break
                    handler.wfile.write(chunk)
                    handler.wfile.flush()
    except (BrokenPipeError, ConnectionResetError, OSError, http.client.HTTPException, ValueError):
        stream_failure_code = "proxy_stream_failed"
    finally:
        try:
            conn.close()
        except OSError:
            pass
        _proxy_event(
            handler,
            component="hermes_proxy",
            stage="hermes_proxy_stream",
            outcome="failed" if stream_failure_code else "success",
            duration_ms=elapsed_ms(stream_started),
            http_status=downstream_status,
            failure_code=stream_failure_code,
        )
        response_failed = bool(stream_failure_code) or downstream_status >= 400
        response_failure_code = stream_failure_code or (
            "proxy_upstream_http_error" if downstream_status >= 500 else None
        )
        _proxy_response_event(
            handler,
            downstream_status,
            "failed" if response_failed else "success",
            response_failure_code,
        )
    return True
