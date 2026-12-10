"""Read the latest original posts from public X profile pages via RSSHub.

The public profiles expose only a handful of recent original posts without an
account.  This module keeps the fetch/normalisation logic small and isolates
the RSSHub dependency behind a cache so the workbench can use it without an X
API key or a logged-in account.
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import hashlib
import html
import os
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
from typing import Any

HANDLE_RE = re.compile(r"^[A-Za-z0-9_]{1,15}$")
RESERVED_HANDLES = {
    "about", "account", "compose", "download", "explore", "home", "i",
    "intent", "login", "logout", "messages", "notifications", "privacy",
    "search", "settings", "share", "signup", "tos", "hashtag", "help",
}
DEFAULT_BASES = (
    "https://hub.slarker.me",
    "https://rsshub.ktachibana.party",
    "https://rss.peachyjoy.top",
)
BASES = tuple(
    item.strip().rstrip("/")
    for item in os.environ.get("XFEED_RSSHUB_BASES", "").split(",")
    if item.strip()
) or DEFAULT_BASES
CACHE_TTL = 300
ERROR_TTL = 60
MAX_SOURCES = 30
MAX_ITEMS = 120
IMAGE_MAX_BYTES = 8 * 1024 * 1024
IMAGE_TTL = 3600
TIMEOUT = 10
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)

_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_LOCK = threading.Lock()
_IMAGE_CACHE: dict[str, tuple[float, bytes, str]] = {}


class XFeedError(RuntimeError):
    """Raised when no RSSHub instance can serve a profile."""


def parse_handle(value: Any) -> str | None:
    """Accept an @handle or an x.com/twitter.com profile/status URL."""
    if not isinstance(value, str):
        return None
    raw = value.strip()
    if not raw:
        return None
    lowered = raw.lower()
    if "x.com" in lowered or "twitter.com" in lowered:
        if not re.match(r"^https?://", raw, re.I):
            raw = "https://" + raw
        try:
            parsed = urllib.parse.urlsplit(raw)
            host = (parsed.hostname or "").lower()
        except ValueError:
            return None
        for prefix in ("www.", "mobile.", "m."):
            if host.startswith(prefix):
                host = host[len(prefix):]
        if host not in {"x.com", "twitter.com"}:
            return None
        parts = [part for part in parsed.path.split("/") if part]
        if not parts:
            return None
        raw = parts[0].lstrip("@")
    else:
        raw = raw.lstrip("@")
    if not HANDLE_RE.fullmatch(raw):
        return None
    if raw.lower() in RESERVED_HANDLES:
        return None
    return raw


def _strip_html(value: str) -> str:
    text = re.sub(r"<br\s*/?>", "\n", value or "", flags=re.I)
    text = re.sub(r"</(?:p|div|li|blockquote)>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _media(value: str) -> list[dict[str, str]]:
    found: list[dict[str, str]] = []
    seen: set[str] = set()
    for match in re.finditer(r"<(img|video)\b[^>]*\bsrc=[\"']([^\"']+)", value or "", flags=re.I):
        kind = "image" if match.group(1).lower() == "img" else "video"
        url = html.unescape(match.group(2)).strip()
        if not url.startswith("https://"):
            continue
        host = urllib.parse.urlsplit(url).hostname or ""
        if not (host == "twimg.com" or host.endswith(".twimg.com")):
            continue
        if url in seen:
            continue
        seen.add(url)
        found.append({"type": kind, "url": url})
    return found


def _published_at(value: str) -> str:
    if value:
        try:
            dt = parsedate_to_datetime(value)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        except (TypeError, ValueError, OverflowError):
            pass
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _item_id(link: str, guid: str, text: str) -> str:
    match = re.search(r"/status/(\d+)", link or "")
    if match:
        return match.group(1)
    if guid:
        return guid.strip()[:160]
    return hashlib.sha1(text.encode("utf-8", "replace")).hexdigest()


def parse_rss(xml_text: str, handle: str) -> list[dict[str, Any]]:
    root = ET.fromstring(xml_text)
    channel = root.find("channel")
    if channel is None:
        raise XFeedError("RSS 返回格式不正确")
    rows: list[dict[str, Any]] = []
    for item in channel.findall("item"):
        link = (item.findtext("link") or "").strip()
        guid = (item.findtext("guid") or "").strip()
        title = (item.findtext("title") or "").strip()
        description = item.findtext("description") or ""
        text = _strip_html(description) or title
        if not text and not link:
            continue
        rows.append({
            "id": _item_id(link, guid, text),
            "handle": handle,
            "text": text[:4000],
            "url": link or f"https://x.com/{urllib.parse.quote(handle)}",
            "published_at": _published_at((item.findtext("pubDate") or "").strip()),
            "media": _media(description),
        })
    rows.sort(key=lambda row: row["published_at"], reverse=True)
    return rows


def _fetch_from_base(base: str, handle: str) -> list[dict[str, Any]]:
    url = f"{base}/twitter/user/{urllib.parse.quote(handle)}"
    request = urllib.request.Request(url, headers={
        "User-Agent": USER_AGENT,
        "Accept": "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
    })
    try:
        with urllib.request.urlopen(request, timeout=TIMEOUT) as response:
            body = response.read()
            status = getattr(response, "status", 200)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise XFeedError(str(exc)) from exc
    if status != 200:
        raise XFeedError(f"HTTP {status}")
    try:
        text = body.decode("utf-8", "replace")
        return parse_rss(text, handle)
    except (ET.ParseError, UnicodeError) as exc:
        raise XFeedError("RSS 解析失败") from exc


def fetch_feed(handle: str, force: bool = False) -> dict[str, Any]:
    key = handle.lower()
    now = time.monotonic()
    if not force:
        with _CACHE_LOCK:
            cached = _CACHE.get(key)
        if cached and now - cached[0] < CACHE_TTL:
            return cached[1]

    errors: list[str] = []
    for base in BASES:
        try:
            items = _fetch_from_base(base, handle)
        except XFeedError as exc:
            errors.append(f"{base}: {exc}")
            continue
        result = {
            "handle": handle,
            "items": items,
            "source": base,
            "fetched_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        }
        with _CACHE_LOCK:
            _CACHE[key] = (now, result)
        return result

    detail = "；".join(errors[-2:]) if errors else "没有可用的 RSSHub 实例"
    raise XFeedError(detail)


def fetch_many(sources: Any, force: bool = False) -> dict[str, Any]:
    if sources is None:
        sources = []
    if not isinstance(sources, list):
        raise ValueError("sources 必须是数组。")
    if len(sources) > MAX_SOURCES:
        raise ValueError(f"一次最多读取 {MAX_SOURCES} 位博主。")

    seen: set[str] = set()
    handles: list[str] = []
    invalid: list[dict[str, str]] = []
    for entry in sources:
        raw = entry.get("handle") if isinstance(entry, dict) else entry
        handle = parse_handle(raw)
        if not handle:
            invalid.append({
                "input": str(raw or "")[:120],
                "error": "无法识别 X 博主链接或用户名。",
            })
            continue
        key = handle.lower()
        if key in seen:
            continue
        seen.add(key)
        handles.append(handle)

    results: dict[str, dict[str, Any]] = {}
    if handles:
        with ThreadPoolExecutor(max_workers=min(4, len(handles))) as pool:
            future_map = {pool.submit(fetch_feed, handle, force): handle for handle in handles}
            for future, handle in future_map.items():
                try:
                    results[handle] = future.result()
                except Exception as exc:  # Keep one broken profile from failing the whole feed.
                    results[handle] = {"handle": handle, "error": str(exc) or "读取失败"}

    sources_out: list[dict[str, Any]] = []
    items: list[dict[str, Any]] = []
    seen_ids: set[str] = set()
    for handle in handles:
        result = results.get(handle) or {}
        if result.get("error"):
            sources_out.append({
                "handle": handle,
                "ok": False,
                "count": 0,
                "error": "暂时无法读取，稍后重试。",
            })
            continue
        rows = result.get("items") or []
        sources_out.append({
            "handle": handle,
            "ok": True,
            "count": len(rows),
            "source": result.get("source", ""),
        })
        for row in rows:
            row_id = str(row.get("id") or "")
            if not row_id or row_id in seen_ids:
                continue
            seen_ids.add(row_id)
            items.append(row)

    items.sort(key=lambda row: row.get("published_at", ""), reverse=True)
    return {
        "ok": True,
        "fetched_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "sources": sources_out,
        "errors": invalid,
        "items": items[:MAX_ITEMS],
    }

class _TwimgRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        parsed = urllib.parse.urlsplit(newurl)
        if parsed.scheme != "https" or (parsed.hostname or "").lower() != "pbs.twimg.com":
            raise ValueError("图片重定向到了不允许的主机。")
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_IMAGE_OPENER = urllib.request.build_opener(_TwimgRedirect())


def fetch_image(url: str) -> tuple[bytes, str]:
    """Fetch a public pbs.twimg.com image for the CSP-safe module proxy."""
    try:
        parsed = urllib.parse.urlsplit(url)
    except ValueError as exc:
        raise ValueError("图片地址无效。") from exc
    if parsed.scheme != "https" or (parsed.hostname or "").lower() != "pbs.twimg.com":
        raise ValueError("只允许读取 pbs.twimg.com 的公开图片。")
    key = urllib.parse.urlunsplit(parsed)
    now = time.monotonic()
    with _CACHE_LOCK:
        cached = _IMAGE_CACHE.get(key)
    if cached and now - cached[0] < IMAGE_TTL:
        return cached[1], cached[2]
    request = urllib.request.Request(key, headers={
        "User-Agent": USER_AGENT,
        "Accept": "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
    })
    try:
        with _IMAGE_OPENER.open(request, timeout=TIMEOUT) as response:
            content_type = str(response.headers.get("Content-Type", "")).split(";", 1)[0].strip().lower()
            if content_type not in {"image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"}:
                raise ValueError("远程图片格式不受支持。")
            body = response.read(IMAGE_MAX_BYTES + 1)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise XFeedError("图片读取失败") from exc
    if len(body) > IMAGE_MAX_BYTES:
        raise ValueError("图片过大。")
    with _CACHE_LOCK:
        if len(_IMAGE_CACHE) >= 80:
            _IMAGE_CACHE.clear()
        _IMAGE_CACHE[key] = (now, body, content_type)
    return body, content_type

