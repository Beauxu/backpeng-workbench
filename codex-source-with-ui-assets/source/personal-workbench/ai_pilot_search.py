"""Keyless, fixed-purpose search for the official 2027 graduate exam notice."""
from __future__ import annotations

import asyncio
import html
import re
from html.parser import HTMLParser
from urllib.parse import parse_qs, unquote, urljoin, urlsplit, urlunsplit

PUBLIC_QUESTION = "2027年全国硕士研究生招生考试初试日期是什么？请引用官方公告。"
DDG_QUERY = "2027年考研 初试 教育部"
_DDG_URL = "https://lite.duckduckgo.com/lite/"
_ALLOWED_HOSTS = {"www.moe.gov.cn", "moe.gov.cn", "yankao.neea.edu.cn", "yz.chsi.com.cn"}
_MAX_BODY = 1024 * 1024
_MAX_URL = 4096
_MAX_PATH = 2048
_MAX_RESULTS = 2
_MAX_CANDIDATES = 4


class PublicSearchFailure(RuntimeError):
    """A safe, non-sensitive failure category for the fixed public search."""

    _CODES = {"search_challenge", "search_unavailable", "no_sources"}

    def __init__(self, code: str):
        self.code = code if code in self._CODES else "search_unavailable"
        super().__init__(self.code)


class _LinkParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag.lower() != "a":
            return
        values = dict(attrs)
        classes = set((values.get("class") or "").split())
        if "result-link" in classes or "result__a" in classes:
            self._href = values.get("href")
            self._text = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag.lower() == "a" and self._href is not None:
            self.links.append((self._href, _clean_text(" ".join(self._text))))
            self._href = None
            self._text = []


class _PageParser(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.title = ""
        self.paragraphs: list[str] = []
        self._stack: list[str] = []
        self._chunks: list[str] = []
        self._skip = 0
        self._in_title = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        tag = tag.lower()
        self._stack.append(tag)
        if tag in {"script", "style", "noscript", "template", "svg"}:
            self._skip += 1
        if tag == "title":
            self._in_title = True
            self._chunks = []
        if tag in {"p", "li", "article", "section", "div", "br", "h1", "h2", "h3", "td"} and self._skip == 0:
            if self._chunks:
                self._flush()

    def handle_endtag(self, tag: str) -> None:
        tag = tag.lower()
        if tag == "title" and self._in_title:
            self.title = _clean_text(" ".join(self._chunks))
            self._in_title = False
        if tag in {"p", "li", "article", "section", "div", "br", "h1", "h2", "h3", "td"}:
            self._flush()
        if tag in {"script", "style", "noscript", "template", "svg"} and self._skip:
            self._skip -= 1
        if self._stack:
            self._stack.pop()

    def handle_data(self, data: str) -> None:
        if self._skip == 0:
            self._chunks.append(data)

    def _flush(self) -> None:
        text = _clean_text(" ".join(self._chunks))
        if text:
            self.paragraphs.append(text)
        self._chunks = []


def _clean_text(value: str) -> str:
    return re.sub(r"\s+", " ", html.unescape(value)).strip()


def _valid_official_url(value: str, *, allow_http_moe: bool = False) -> str | None:
    if not isinstance(value, str) or len(value) > _MAX_URL or any(ord(c) < 32 or ord(c) == 127 for c in value):
        return None
    try:
        parts = urlsplit(value)
        host = (parts.hostname or "").lower()
        if host not in _ALLOWED_HOSTS or parts.username or parts.password or parts.fragment:
            return None
        if parts.port is not None:
            return None
        if parts.scheme != "https" and not (allow_http_moe and parts.scheme == "http" and host in {"moe.gov.cn", "www.moe.gov.cn"}):
            return None
        if len(parts.path) > _MAX_PATH:
            return None
        return urlunsplit((parts.scheme.lower(), host, parts.path or "/", parts.query, ""))
    except (ValueError, TypeError):
        return None


def _candidate_url(href: str) -> str | None:
    if not href:
        return None
    href = html.unescape(href.strip())
    parts = urlsplit(href)
    if parts.query:
        target = parse_qs(parts.query).get("uddg", [None])[0]
        if target:
            href = unquote(target)
    if href.startswith("//"):
        href = "https:" + href
    elif href.startswith("/") and "uddg=" in href:
        href = urljoin(_DDG_URL, href)
        target = parse_qs(urlsplit(href).query).get("uddg", [None])[0]
        href = unquote(target) if target else href
    return _valid_official_url(href)


def _parse_search_results(body: bytes | str) -> list[tuple[str, str]]:
    parser = _LinkParser()
    parser.feed(body.decode("utf-8", "replace") if isinstance(body, bytes) else body)
    found: list[tuple[str, str]] = []
    seen: set[str] = set()
    for href, title in parser.links:
        url = _candidate_url(href)
        if url and url not in seen:
            seen.add(url)
            found.append((url, title))
        if len(found) >= _MAX_CANDIDATES:
            break
    return found


def _is_challenge(body: bytes | str) -> bool:
    text = (body.decode("utf-8", "replace") if isinstance(body, bytes) else body).lower()
    return "captcha" in text or "challenge-form" in text or "anomaly" in text or ("form" in text and "challenge" in text)


def _official_excerpt(body: bytes) -> tuple[str, str] | None:
    parser = _PageParser()
    parser.feed(body.decode("utf-8", "replace"))
    for paragraph in parser.paragraphs:
        if "2027" in paragraph and "初试" in paragraph:
            return parser.title[:160], paragraph[:900]
    return None


async def _read_stream(response) -> bytes:
    total = 0
    chunks: list[bytes] = []
    iterator = getattr(response, "aiter_bytes", None)
    if iterator is not None:
        async for chunk in iterator():
            total += len(chunk)
            if total > _MAX_BODY:
                raise ValueError("body_limit")
            chunks.append(chunk)
        return b"".join(chunks)
    data = getattr(response, "content", b"")
    if hasattr(data, "__await__"):
        data = await data
    if len(data) > _MAX_BODY:
        raise ValueError("body_limit")
    return bytes(data)


async def search_official_exam_notice() -> list[dict[str, str]]:
    """Search DuckDuckGo Lite and extract dated content from official sources only."""
    import httpx2  # intentionally lazy: this helper has no import-time network dependency

    async def run() -> list[dict[str, str]]:
        timeout = httpx2.Timeout(10.0, connect=8.0)
        try:
            async with httpx2.AsyncClient(timeout=timeout, follow_redirects=False,
                                          headers={"User-Agent": "Mozilla/5.0"}) as client:
                async with client.stream("GET", _DDG_URL, params={"q": DDG_QUERY}, follow_redirects=False) as response:
                    if response.status_code == 202:
                        raise PublicSearchFailure("search_challenge")
                    if response.status_code != 200:
                        raise PublicSearchFailure("search_unavailable")
                    search_body = await _read_stream(response)
                if _is_challenge(search_body):
                    raise PublicSearchFailure("search_challenge")
                candidates = _parse_search_results(search_body)
                results: list[dict[str, str]] = []
                for url, search_title in candidates:
                    try:
                        async with client.stream("GET", url, follow_redirects=False) as page:
                            body = await _read_stream(page)
                            final_url = url
                            if page.status_code in {301, 302, 303, 307, 308}:
                                location = page.headers.get("location", "")
                                downgraded = _valid_official_url(location, allow_http_moe=True)
                                original = urlsplit(url)
                                target = urlsplit(downgraded or "")
                                if (downgraded and original.scheme == "https" and target.scheme == "http" and
                                        target.hostname == (original.hostname or "").lower() and target.path == original.path and target.query == original.query and
                                        target.hostname in {"moe.gov.cn", "www.moe.gov.cn"}):
                                    async with client.stream("GET", downgraded, follow_redirects=False) as redirected:
                                        body = await _read_stream(redirected)
                                        if redirected.status_code != 200:
                                            continue
                                        final_url = downgraded
                                else:
                                    continue
                            elif page.status_code != 200:
                                continue
                            extracted = _official_excerpt(body)
                            if extracted:
                                title, excerpt = extracted
                                results.append({"title": (title or search_title or "官方公告")[:160], "url": final_url, "excerpt": excerpt[:900]})
                                if len(results) >= _MAX_RESULTS:
                                    break
                    except (ValueError, UnicodeError):
                        continue
                    except Exception:
                        continue
                if not results:
                    raise PublicSearchFailure("no_sources")
                return results
        except PublicSearchFailure:
            raise
        except Exception as exc:
            raise PublicSearchFailure("search_unavailable") from exc

    try:
        return await asyncio.wait_for(run(), timeout=30.0)
    except asyncio.TimeoutError as exc:
        raise PublicSearchFailure("search_unavailable") from exc
