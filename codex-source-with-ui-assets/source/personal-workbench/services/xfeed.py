"""Read public inspiration sources and normalise them for the workbench.

The workbench deliberately keeps the network layer small: RSS/Atom feeds and
public RSSHub routes are fetched with the standard library, then converted to a
single item shape.  Heavy browser automation is intentionally out of scope.

Supported source platforms:

* x          - public profile posts via RSSHub
* rss        - any RSS/Atom feed (with feed discovery for HTML pages)
* youtube    - channel uploads via YouTube's public Atom feed
* bilibili   - UP owner videos via RSSHub
* github     - repository releases or user activity Atom feeds
* telegram   - public channel messages via RSSHub
* instagram  - public profile posts via RSSHub
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from email.utils import parsedate_to_datetime
import functools
import hashlib
import html
from html.parser import HTMLParser
import ipaddress
import os
import re
import socket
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
PLATFORMS = {"x", "rss", "youtube", "bilibili", "github", "telegram", "instagram"}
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
MAX_SOURCES = 50
MAX_ITEMS = 300
MAX_PER_SOURCE = 30
MAX_BODY_BYTES = 4 * 1024 * 1024
IMAGE_MAX_BYTES = 8 * 1024 * 1024
IMAGE_TTL = 3600
TIMEOUT = 12
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36"
)
ATOM = "{http://www.w3.org/2005/Atom}"
MEDIA = "{http://search.yahoo.com/mrss/}"
YT = "{http://www.youtube.com/xml/schemas/2015}"

_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_CACHE_LOCK = threading.Lock()
_IMAGE_CACHE: dict[str, tuple[float, bytes, str]] = {}
_HOST_CACHE: dict[str, tuple[float, bool]] = {}
_RESOLVE_CACHE: dict[str, tuple[float, str]] = {}


class XFeedError(RuntimeError):
    """Raised when a source cannot be read."""


# ---------------------------------------------------------------------------
# small helpers


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1].lower()


def _child(node: ET.Element, name: str) -> ET.Element | None:
    for child in list(node):
        if _local(child.tag) == name.lower():
            return child
    return None


def _child_text(node: ET.Element, *names: str) -> str:
    for name in names:
        child = _child(node, name)
        if child is not None and child.text:
            value = child.text.strip()
            if value:
                return value
    return ""


def _strip_html(value: str) -> str:
    text = re.sub(r"<br\s*/?>", "\n", value or "", flags=re.I)
    text = re.sub(r"</(?:p|div|li|blockquote|h[1-6])>", "\n", text, flags=re.I)
    text = re.sub(r"<[^>]+>", "", text)
    text = html.unescape(text)
    text = re.sub(r"[ \t\f\v]+", " ", text)
    text = re.sub(r" *\n *", "\n", text)
    text = re.sub(r"\n{3,}", "\n\n", text)
    return text.strip()


def _url(value: str) -> str:
    raw = html.unescape(str(value or "")).strip()
    if raw.startswith("//"):
        raw = "https:" + raw
    if not raw.startswith("https://"):
        return ""
    try:
        parsed = urllib.parse.urlsplit(raw)
    except ValueError:
        return ""
    if parsed.scheme != "https" or not parsed.hostname:
        return ""
    return urllib.parse.urlunsplit(parsed)


def _media_from_html(value: str) -> list[dict[str, str]]:
    found: list[dict[str, str]] = []
    seen: set[str] = set()
    for match in re.finditer(r"<(img|video)\b[^>]*\bsrc=[\"']([^\"']+)", value or "", flags=re.I):
        kind = "image" if match.group(1).lower() == "img" else "video"
        url = _url(match.group(2))
        if not url or url in seen:
            continue
        seen.add(url)
        found.append({"type": kind, "url": url})
    return found


def _media_from_node(node: ET.Element) -> list[dict[str, str]]:
    found: list[dict[str, str]] = []
    seen: set[str] = set()

    def add(value: str, kind: str = "image") -> None:
        url = _url(value)
        if not url or url in seen:
            return
        seen.add(url)
        found.append({"type": kind, "url": url})

    for child in node.iter():
        name = _local(child.tag)
        if name in {"enclosure", "content", "thumbnail"}:
            media_type = str(child.attrib.get("type") or "").lower()
            if media_type.startswith("audio/"):
                continue
            if name == "thumbnail" or media_type.startswith("image/"):
                kind = "image"
            elif media_type.startswith("video/") or "shockwave" in media_type or name == "video":
                kind = "video"
            else:
                kind = "video" if name == "content" else "image"
            for key in ("url", "href"):
                if child.attrib.get(key):
                    add(child.attrib[key], kind)
        if name == "group":
            for thumb in child:
                if _local(thumb.tag) == "thumbnail" and thumb.attrib.get("url"):
                    add(thumb.attrib["url"], "image")
    for child in node.iter():
        if _local(child.tag) in {"description", "summary", "content", "encoded"} and child.text:
            for row in _media_from_html(child.text):
                if row["url"] not in seen:
                    seen.add(row["url"])
                    found.append(row)
    return found[:8]



def _entry_body(entry: ET.Element) -> str:
    """Pick the richest body without letting a short summary hide content."""
    for name in ("encoded", "content", "summary", "description"):
        value = _child_text(entry, name)
        if value:
            return value
    for child in list(entry):
        if _local(child.tag) == "group":
            value = _child_text(child, "description", "summary")
            if value:
                return value
    return ""


def _published_at(value: str) -> str:
    raw = str(value or "").strip()
    if raw:
        try:
            dt = parsedate_to_datetime(raw)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        except (TypeError, ValueError, OverflowError):
            pass
        try:
            if raw.endswith("Z"):
                raw = raw[:-1] + "+00:00"
            dt = datetime.fromisoformat(raw)
            if dt.tzinfo is None:
                dt = dt.replace(tzinfo=timezone.utc)
            return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
        except (TypeError, ValueError, OverflowError):
            pass
    return datetime.now(timezone.utc).isoformat().replace("+00:00", "Z")


def _digest(value: str) -> str:
    return hashlib.sha1(value.encode("utf-8", "replace")).hexdigest()[:20]


# ---------------------------------------------------------------------------
# source parsing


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


def _parse_instagram(value: str) -> str | None:
    raw = value.strip()
    if "instagram.com" in raw.lower():
        if not re.match(r"^https?://", raw, re.I):
            raw = "https://" + raw
        try:
            parsed = urllib.parse.urlsplit(raw)
        except ValueError:
            return None
        if (parsed.hostname or "").lower().removeprefix("www.") not in {"instagram.com", "m.instagram.com"}:
            return None
        parts = [p for p in parsed.path.split("/") if p]
        if not parts or parts[0] in {"p", "reel", "stories", "explore", "accounts"}:
            return None
        raw = parts[0]
    raw = raw.lstrip("@")
    return raw if re.fullmatch(r"[A-Za-z0-9._]{1,30}", raw) else None


def _parse_telegram(value: str) -> str | None:
    raw = value.strip()
    if "t.me/" in raw.lower() or "telegram.me/" in raw.lower():
        if not re.match(r"^https?://", raw, re.I):
            raw = "https://" + raw
        try:
            parsed = urllib.parse.urlsplit(raw)
        except ValueError:
            return None
        parts = [p for p in parsed.path.split("/") if p and p != "s"]
        if not parts:
            return None
        raw = parts[0]
    raw = raw.lstrip("@")
    return raw if re.fullmatch(r"[A-Za-z0-9_]{4,64}", raw) else None


def _parse_youtube(value: str) -> str | None:
    raw = value.strip()
    if "youtube.com" in raw.lower() or "youtu.be" in raw.lower():
        if not re.match(r"^https?://", raw, re.I):
            raw = "https://" + raw
        try:
            parsed = urllib.parse.urlsplit(raw)
        except ValueError:
            return None
        host = (parsed.hostname or "").lower().removeprefix("www.")
        parts = [p for p in parsed.path.split("/") if p]
        if host == "youtu.be" or not parts:
            return None
        if parts[0] == "channel" and len(parts) > 1:
            raw = parts[1]
        elif parts[0].startswith("@"):
            raw = parts[0]
        elif parts[0] == "user" and len(parts) > 1:
            raw = "user:" + parts[1]
        elif parts[0] == "c" and len(parts) > 1:
            raw = parts[1]
        else:
            return None
    raw = raw.lstrip("@")
    if raw.startswith("UC") and re.fullmatch(r"UC[A-Za-z0-9_-]{22}", raw):
        return raw
    if raw.startswith("user:") and re.fullmatch(r"user:[A-Za-z0-9._-]{1,80}", raw):
        return raw
    if re.fullmatch(r"[A-Za-z0-9._-]{1,80}", raw):
        return "@" + raw
    return None


def _parse_bilibili(value: str) -> str | None:
    raw = value.strip()
    if "bilibili.com" in raw.lower() or "b23.tv" in raw.lower():
        if not re.match(r"^https?://", raw, re.I):
            raw = "https://" + raw
        try:
            parsed = urllib.parse.urlsplit(raw)
        except ValueError:
            return None
        parts = [p for p in parsed.path.split("/") if p]
        if parts:
            if parts[0] == "space" and len(parts) > 1:
                raw = parts[1]
            elif parts[0].isdigit():
                raw = parts[0]
            else:
                return None
    if re.fullmatch(r"\d{1,20}", raw):
        return raw
    return None


def _parse_github(value: str) -> str | None:
    raw = value.strip()
    if "github.com" in raw.lower():
        if not re.match(r"^https?://", raw, re.I):
            raw = "https://" + raw
        try:
            parsed = urllib.parse.urlsplit(raw)
        except ValueError:
            return None
        host = (parsed.hostname or "").lower().removeprefix("www.")
        if host != "github.com":
            return None
        parts = [p for p in parsed.path.split("/") if p]
        if len(parts) < 1:
            return None
        raw = "/".join(parts[:2]) if len(parts) >= 2 else parts[0]
    raw = raw.strip("/")
    if re.fullmatch(r"[A-Za-z0-9_.-]{1,39}(?:/[A-Za-z0-9_.-]{1,100})?", raw):
        return raw
    return None


def _parse_rss(value: str) -> str | None:
    raw = value.strip()
    if not re.match(r"^https?://", raw, re.I):
        return None
    try:
        parsed = urllib.parse.urlsplit(raw)
    except ValueError:
        return None
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return None
    return raw


def parse_source(entry: Any) -> dict[str, str] | None:
    """Return a canonical source dict, accepting old X handle strings."""
    if isinstance(entry, str):
        handle = parse_handle(entry)
        return {"platform": "x", "key": handle, "id": f"x:{handle.lower()}"} if handle else None
    if not isinstance(entry, dict):
        return None
    platform = str(entry.get("platform") or "").strip().lower()
    raw = entry.get("key") or entry.get("url") or entry.get("handle") or ""
    if not platform and entry.get("handle"):
        platform = "x"
    if platform not in PLATFORMS:
        return None
    raw = str(raw).strip()
    if not raw:
        return None
    if platform == "x":
        key = parse_handle(raw)
    elif platform == "rss":
        key = _parse_rss(raw)
    elif platform == "youtube":
        key = _parse_youtube(raw)
    elif platform == "bilibili":
        key = _parse_bilibili(raw)
    elif platform == "github":
        key = _parse_github(raw)
    elif platform == "telegram":
        key = _parse_telegram(raw)
    elif platform == "instagram":
        key = _parse_instagram(raw)
    else:
        key = None
    if not key:
        return None
    source_id = f"{platform}:{key.lower()}" if platform != "rss" else f"rss:{key}"
    return {"platform": platform, "key": key, "id": source_id}


# ---------------------------------------------------------------------------
# feed parsing


def _atom_link(node: ET.Element) -> str:
    fallback = ""
    for link in node.findall(f"{ATOM}link"):
        href = _url(link.attrib.get("href", ""))
        if not href:
            continue
        if link.attrib.get("rel", "alternate") == "alternate":
            return href
        fallback = fallback or href
    return fallback


def _youtube_thumb(url: str) -> str:
    """Ask YouTube for the 720px thumbnail; hqdefault is only 480px wide."""
    if "ytimg.com" in url:
        for name in ("hqdefault", "mqdefault", "sddefault", "default"):
            url = url.replace("/" + name + ".jpg", "/hq720.jpg")
    return url


def parse_feed(xml_text: str, source: dict[str, str]) -> list[dict[str, Any]]:
    """Parse RSS 2.0 or Atom into normalised items."""
    root = ET.fromstring(xml_text)
    root_name = _local(root.tag)
    rows: list[dict[str, Any]] = []
    if root_name == "feed":
        feed_title = _child_text(root, "title")
        entries = [child for child in list(root) if _local(child.tag) == "entry"]
    else:
        channel = _child(root, "channel")
        if channel is None:
            raise XFeedError("RSS 返回格式不正确")
        feed_title = _child_text(channel, "title")
        entries = [child for child in list(channel) if _local(child.tag) == "item"]

    for entry in entries:
        title = _child_text(entry, "title")
        description = _entry_body(entry)
        text = _strip_html(description) or title
        if not text and not title:
            continue
        link = _child_text(entry, "link")
        if not link:
            link = _atom_link(entry)
        link = _url(link)
        guid = _child_text(entry, "guid", "id") or _child_text(entry, "videoId")
        published = _child_text(entry, "pubDate", "published", "updated")
        media = _media_from_node(entry)
        if source["platform"] == "youtube":
            for row in media:
                if row.get("type") == "image":
                    row["url"] = _youtube_thumb(row["url"])
        remote = guid or link or _digest(title[:80] + text[:200])
        remote = re.sub(r"^yt:video:", "", remote)
        rows.append({
            "id": f"{source['platform']}:{remote[:180]}",
            "platform": source["platform"],
            "source_id": source["id"],
            "source_key": source["key"],
            "source_label": feed_title or source["key"],
            "author": feed_title or source["key"],
            "author_handle": source["key"],
            "title": title[:300],
            "text": text[:4000],
            "url": link,
            "published_at": _published_at(published),
            "media": media,
        })
    rows.sort(key=lambda row: row["published_at"], reverse=True)
    return rows[:MAX_PER_SOURCE]


def parse_rss(xml_text: str, handle: str) -> list[dict[str, Any]]:
    """Backward-compatible X item parser used by the existing tests."""
    source = {"platform": "x", "key": handle, "id": f"x:{handle.lower()}"}
    rows = parse_feed(xml_text, source)
    out: list[dict[str, Any]] = []
    for row in rows:
        raw_id = str(row["id"]).split(":", 1)[-1]
        match = re.search(r"/status/(\d+)", str(row.get("url") or ""))
        if match:
            raw_id = match.group(1)
        out.append({
            "id": raw_id,
            "handle": handle,
            "text": row["text"],
            "url": row["url"] or f"https://x.com/{urllib.parse.quote(handle)}",
            "published_at": row["published_at"],
            "media": row["media"],
            "platform": "x",
            "source_id": source["id"],
            "source_key": handle,
            "source_label": handle,
            "author": handle,
            "author_handle": handle,
            "title": "",
        })
    return out


# ---------------------------------------------------------------------------
# public URL guard and HTTP


def _host_is_public(host: str) -> bool:
    host = (host or "").strip().lower().rstrip(".")
    if not host or host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        return False
    now = time.monotonic()
    with _CACHE_LOCK:
        cached = _HOST_CACHE.get(host)
    if cached and now - cached[0] < 600:
        return cached[1]
    try:
        infos = socket.getaddrinfo(host, 443, type=socket.SOCK_STREAM)
    except OSError:
        return False
    allowed = True
    for info in infos:
        try:
            ip = ipaddress.ip_address(info[4][0])
        except ValueError:
            allowed = False
            break
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_unspecified:
            allowed = False
            break
    with _CACHE_LOCK:
        _HOST_CACHE[host] = (now, allowed)
    return allowed


def _validate_public_https(url: str) -> str:
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("只允许读取 HTTPS 地址。")
    if not _host_is_public(parsed.hostname):
        raise ValueError("不允许读取内网地址。")
    return url


class _PublicRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        _validate_public_https(newurl)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


_SAFE_OPENER = urllib.request.build_opener(_PublicRedirect())


def _read_url(url: str, accept: str, limit: int = MAX_BODY_BYTES) -> tuple[bytes, str]:
    _validate_public_https(url)
    request = urllib.request.Request(url, headers={
        "User-Agent": USER_AGENT,
        "Accept": accept,
    })
    try:
        with _SAFE_OPENER.open(request, timeout=TIMEOUT) as response:
            status = getattr(response, "status", 200)
            content_type = str(response.headers.get("Content-Type", "")).split(";", 1)[0].strip().lower()
            body = response.read(limit + 1)
    except (urllib.error.URLError, TimeoutError, OSError) as exc:
        raise XFeedError(str(exc)) from exc
    if status != 200:
        raise XFeedError(f"HTTP {status}")
    if len(body) > limit:
        raise XFeedError("返回内容过大")
    return body, content_type


def _fetch_rsshub(path: str, source: dict[str, str]) -> tuple[list[dict[str, Any]], str]:
    errors: list[str] = []
    for base in BASES:
        url = f"{base}{path}"
        try:
            body, _ = _read_url(
                url,
                "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5",
            )
            rows = parse_feed(body.decode("utf-8", "replace"), source)
            return rows, base
        except (XFeedError, UnicodeError, ET.ParseError) as exc:
            errors.append(f"{base}: {exc}")
    detail = "；".join(errors[-2:]) if errors else "没有可用的 RSSHub 实例"
    raise XFeedError(detail)


@functools.lru_cache(maxsize=64)
def _resolve_youtube(handle: str) -> str:
    if handle.startswith("UC") and re.fullmatch(r"UC[A-Za-z0-9_-]{22}", handle):
        return handle
    if handle.startswith("user:"):
        return handle
    username = handle.lstrip("@")
    url = f"https://www.youtube.com/@{urllib.parse.quote(username)}"
    body, _ = _read_url(url, "text/html,application/xhtml+xml")
    page = body.decode("utf-8", "replace")
    match = re.search(r'"channelId"\s*:\s*"(UC[A-Za-z0-9_-]{22})"', page)
    if not match:
        match = re.search(r'itemprop="identifier"\s+content="(UC[A-Za-z0-9_-]{22})"', page)
    if not match:
        raise XFeedError("无法解析 YouTube 频道 ID")
    return match.group(1)


def _fetch_youtube(source: dict[str, str]) -> tuple[list[dict[str, Any]], str]:
    channel = _resolve_youtube(source["key"])
    if channel.startswith("user:"):
        url = f"https://www.youtube.com/feeds/videos.xml?user={urllib.parse.quote(channel[5:])}"
    else:
        url = f"https://www.youtube.com/feeds/videos.xml?channel_id={urllib.parse.quote(channel)}"
    body, _ = _read_url(url, "application/atom+xml, application/xml, text/xml")
    return parse_feed(body.decode("utf-8", "replace"), source), url


def _fetch_github(source: dict[str, str]) -> tuple[list[dict[str, Any]], str]:
    key = source["key"]
    if "/" in key:
        url = f"https://github.com/{key}/releases.atom"
    else:
        url = f"https://github.com/{key}.atom"
    body, _ = _read_url(url, "application/atom+xml, application/xml, text/xml")
    return parse_feed(body.decode("utf-8", "replace"), source), url


def _fetch_rss(source: dict[str, str]) -> tuple[list[dict[str, Any]], str]:
    url = source["key"]
    body, content_type = _read_url(
        url,
        "application/rss+xml, application/atom+xml, application/xml, text/xml;q=0.9, text/html;q=0.8, */*;q=0.5",
    )
    text = body.decode("utf-8", "replace")
    try:
        return parse_feed(text, source), url
    except (ET.ParseError, XFeedError):
        if "html" not in content_type and "<html" not in text[:500].lower():
            raise
    # A normal web page was supplied: find its advertised feed and fetch once.
    match = re.search(
        r'<link\b[^>]*\btype=["\']application/(?:rss|atom)\+xml["\'][^>]*>',
        text,
        flags=re.I,
    )
    if not match:
        raise XFeedError("这个页面没有声明 RSS/Atom 地址")
    href = re.search(r'\bhref=["\']([^"\']+)["\']', match.group(0), flags=re.I)
    if not href:
        raise XFeedError("无法读取 RSS 地址")
    feed_url = urllib.parse.urljoin(url, html.unescape(href.group(1)))
    feed_url = _parse_rss(feed_url)
    if not feed_url:
        raise XFeedError("RSS 地址无效")
    body, _ = _read_url(feed_url, "application/rss+xml, application/atom+xml, application/xml, text/xml")
    return parse_feed(body.decode("utf-8", "replace"), {**source, "key": feed_url}), feed_url


# ---------------------------------------------------------------------------
# X compatibility and unified fetching


def _fetch_from_base(base: str, handle: str) -> list[dict[str, Any]]:
    url = f"{base}/twitter/user/{urllib.parse.quote(handle)}"
    body, _ = _read_url(url, "application/rss+xml, application/xml, text/xml;q=0.9, */*;q=0.5")
    return parse_rss(body.decode("utf-8", "replace"), handle)


def fetch_feed(handle: str, force: bool = False) -> dict[str, Any]:
    key = "x:" + handle.lower()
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


def fetch_source(source: dict[str, str], force: bool = False) -> dict[str, Any]:
    cache_key = source["id"]
    now = time.monotonic()
    if not force:
        with _CACHE_LOCK:
            cached = _CACHE.get(cache_key)
        if cached and now - cached[0] < CACHE_TTL:
            return cached[1]

    platform = source["platform"]
    if platform == "x":
        result = fetch_feed(source["key"], force)
        rows = result["items"]
        origin = result.get("source", "")
        label = source["key"]
    elif platform == "rss":
        rows, origin = _fetch_rss(source)
        label = rows[0]["source_label"] if rows else source["key"]
    elif platform == "youtube":
        rows, origin = _fetch_youtube(source)
        label = rows[0]["source_label"] if rows else source["key"]
    elif platform == "bilibili":
        rows, origin = _fetch_rsshub(f"/bilibili/user/video/{urllib.parse.quote(source['key'])}", source)
        label = rows[0]["source_label"] if rows else source["key"]
    elif platform == "github":
        rows, origin = _fetch_github(source)
        label = rows[0]["source_label"] if rows else source["key"]
    elif platform == "telegram":
        rows, origin = _fetch_rsshub(f"/telegram/channel/{urllib.parse.quote(source['key'])}", source)
        label = rows[0]["source_label"] if rows else source["key"]
    elif platform == "instagram":
        rows, origin = _fetch_rsshub(f"/instagram/user/{urllib.parse.quote(source['key'])}", source)
        label = rows[0]["source_label"] if rows else source["key"]
    else:
        raise XFeedError("不支持的来源类型")

    result = {
        "source": origin,
        "source_id": source["id"],
        "platform": platform,
        "key": source["key"],
        "label": label,
        "items": rows,
        "fetched_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
    }
    with _CACHE_LOCK:
        _CACHE[cache_key] = (now, result)
    return result


def fetch_many(sources: Any, force: bool = False) -> dict[str, Any]:
    if sources is None:
        sources = []
    if not isinstance(sources, list):
        raise ValueError("sources 必须是数组。")
    if len(sources) > MAX_SOURCES:
        raise ValueError(f"一次最多读取 {MAX_SOURCES} 个来源。")

    seen: set[str] = set()
    parsed_sources: list[dict[str, str]] = []
    invalid: list[dict[str, str]] = []
    for entry in sources:
        source = parse_source(entry)
        if not source:
            raw = entry.get("key") if isinstance(entry, dict) else entry
            invalid.append({
                "input": str(raw or "")[:120],
                "error": "无法识别这个来源，请检查链接或账号。",
            })
            continue
        if source["id"] in seen:
            continue
        seen.add(source["id"])
        parsed_sources.append(source)

    results: dict[str, dict[str, Any]] = {}
    if parsed_sources:
        with ThreadPoolExecutor(max_workers=min(8, len(parsed_sources))) as pool:
            future_map = {
                pool.submit(fetch_source, source, force): source
                for source in parsed_sources
            }
            for future, source in future_map.items():
                try:
                    results[source["id"]] = future.result()
                except Exception as exc:  # One broken source must not fail the feed.
                    results[source["id"]] = {"error": str(exc) or "读取失败"}

    sources_out: list[dict[str, Any]] = []
    items: list[dict[str, Any]] = []
    seen_items: set[str] = set()
    for source in parsed_sources:
        result = results.get(source["id"]) or {}
        if result.get("error"):
            sources_out.append({
                "id": source["id"],
                "platform": source["platform"],
                "key": source["key"],
                "handle": source["key"] if source["platform"] == "x" else "",
                "label": source["key"],
                "ok": False,
                "count": 0,
                "error": "暂时无法读取，稍后重试。",
            })
            continue
        rows = result.get("items") or []
        sources_out.append({
            "id": source["id"],
            "platform": source["platform"],
            "key": source["key"],
            "handle": source["key"] if source["platform"] == "x" else "",
            "label": result.get("label") or source["key"],
            "ok": True,
            "count": len(rows),
            "source": result.get("source", ""),
        })
        for row in rows:
            row_id = str(row.get("id") or "")
            dedupe_key = row_id or f"{source['id']}:{_digest(str(row.get('url')) + str(row.get('text')))}"
            if dedupe_key in seen_items:
                continue
            seen_items.add(dedupe_key)
            items.append(row)

    items.sort(key=lambda row: row.get("published_at", ""), reverse=True)
    return {
        "ok": True,
        "fetched_at": datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "sources": sources_out,
        "errors": invalid,
        "items": items[:MAX_ITEMS],
    }


class _LinkPageParser(HTMLParser):
    """Small, dependency-free extractor for an in-workbench link preview."""

    SKIP = {"script", "style", "noscript", "svg", "template", "canvas", "nav", "footer", "aside", "form", "dialog"}
    BLOCKS = {"p", "li", "blockquote", "h1", "h2", "h3", "pre"}

    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.skip_depth = 0
        self.in_title = False
        self.title_parts: list[str] = []
        self.meta: dict[str, str] = {}
        self.blocks: list[str] = []
        self.current: list[str] | None = None

    def handle_starttag(self, tag: str, attrs) -> None:
        tag = tag.lower()
        if tag in self.SKIP:
            self.skip_depth += 1
            return
        if tag == "title":
            self.in_title = True
            return
        if tag == "meta":
            data = {str(key).lower(): str(value or "") for key, value in attrs}
            key = (data.get("property") or data.get("name") or "").lower()
            if key and data.get("content"):
                self.meta[key] = data["content"]
            return
        if tag in self.BLOCKS:
            self.current = []

    def handle_startendtag(self, tag: str, attrs) -> None:
        self.handle_starttag(tag, attrs)

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag in self.SKIP:
            self.skip_depth = max(0, self.skip_depth - 1)
            return
        if tag == "title":
            self.in_title = False
            return
        if tag in self.BLOCKS and self.current is not None:
            value = " ".join(self.current)
            if value.strip():
                self.blocks.append(value)
            self.current = None

    def handle_data(self, data: str) -> None:
        if self.in_title:
            self.title_parts.append(data)
            return
        if self.skip_depth or self.current is None:
            return
        self.current.append(data)


def _link_text(value: str, limit: int = 1200) -> str:
    return re.sub(r"\s+", " ", value or "").strip()[:limit]


def parse_link_preview(document: str, url: str) -> dict[str, Any]:
    """Return a compact preview for a public HTML page."""
    parser = _LinkPageParser()
    parser.feed(document or "")
    parsed = urllib.parse.urlsplit(url)
    host = parsed.hostname or ""
    title = _link_text(parser.meta.get("og:title") or " ".join(parser.title_parts), 300)
    description = _link_text(
        parser.meta.get("og:description") or parser.meta.get("description") or "",
        900,
    )
    image = (parser.meta.get("og:image") or parser.meta.get("twitter:image") or "").strip()
    if image:
        image = urllib.parse.urljoin(url, image)
        if image.startswith("http://"):
            image = "https://" + image[7:]
        if not image.startswith("https://"):
            image = ""
    paragraphs: list[str] = []
    seen: set[str] = set()
    for raw in parser.blocks:
        value = _link_text(raw)
        if len(value) < 30 or value in seen:
            continue
        if value == title or value == description or "(opens in a new window)" in value.lower():
            continue
        seen.add(value)
        paragraphs.append(value)
        if len(paragraphs) >= 8 or sum(len(row) for row in paragraphs) >= 6000:
            break
    return {
        "url": url,
        "title": title or host or url,
        "site": _link_text(parser.meta.get("og:site_name") or host, 120),
        "description": description,
        "image": image,
        "paragraphs": paragraphs,
    }


_LINK_CACHE: dict[str, tuple[float, dict[str, Any]]] = {}
_LINK_CACHE_LOCK = threading.Lock()
_LINK_TTL = 600
LINK_MAX_BYTES = 700_000


def fetch_link_preview(url: str) -> dict[str, Any]:
    """Fetch a public HTTPS page and return text that can be read in the module."""
    try:
        parsed = urllib.parse.urlsplit(url)
    except ValueError as exc:
        raise ValueError("链接地址无效。") from exc
    if parsed.scheme != "https" or not parsed.hostname:
        raise ValueError("只支持站内读取 HTTPS 链接。")
    key = urllib.parse.urlunsplit(parsed)
    now = time.monotonic()
    with _LINK_CACHE_LOCK:
        cached = _LINK_CACHE.get(key)
    if cached and now - cached[0] < _LINK_TTL:
        return cached[1]
    body, content_type = _read_url(
        key,
        "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        LINK_MAX_BYTES,
    )
    if "html" not in content_type and not body.lstrip()[:15].lower().startswith(b"<!doctype html"):
        raise ValueError("这个链接不是网页。")
    charset = "utf-8"
    match = re.search(r"charset=([A-Za-z0-9._-]+)", content_type)
    if match:
        charset = match.group(1)
    try:
        document = body.decode(charset, "replace")
    except LookupError:
        document = body.decode("utf-8", "replace")
    result = parse_link_preview(document, key)
    if not result["title"] and not result["paragraphs"]:
        raise ValueError("页面没有可读取的正文。")
    with _LINK_CACHE_LOCK:
        if len(_LINK_CACHE) >= 32:
            _LINK_CACHE.clear()
        _LINK_CACHE[key] = (now, result)
    return result


def fetch_image(url: str) -> tuple[bytes, str]:
    """Fetch a public image for the CSP-safe module proxy."""
    try:
        parsed = urllib.parse.urlsplit(url)
    except ValueError as exc:
        raise ValueError("图片地址无效。") from exc
    _validate_public_https(url)
    key = urllib.parse.urlunsplit(parsed)
    now = time.monotonic()
    with _CACHE_LOCK:
        cached = _IMAGE_CACHE.get(key)
    if cached and now - cached[0] < IMAGE_TTL:
        return cached[1], cached[2]
    body, content_type = _read_url(
        key,
        "image/avif,image/webp,image/apng,image/*,*/*;q=0.8",
        IMAGE_MAX_BYTES,
    )
    if content_type not in {"image/jpeg", "image/png", "image/webp", "image/gif", "image/avif"}:
        raise ValueError("远程图片格式不受支持。")
    with _CACHE_LOCK:
        if len(_IMAGE_CACHE) >= 80:
            _IMAGE_CACHE.clear()
        _IMAGE_CACHE[key] = (now, body, content_type)
    return body, content_type
