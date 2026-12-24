"""BACK/3 video plugin: subscription sources (AppleCMS), search, playback, history.

Routes are mounted under /api/plugins/video/v1/... and every row is scoped by
identity_id so each identity keeps its own sources and watch history.
"""
from __future__ import annotations

import ipaddress
import json
import re
import socket
import urllib.error
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any

import back_host

SCHEMA_VERSION = 1
MAX_SOURCES = 20
MAX_HISTORY = 200
MAX_BODY_BYTES = 4 * 1024 * 1024
TIMEOUT = 12
USER_AGENT = (
    "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) "
    "Chrome/120.0 Safari/537.36"
)


# ------------------------------------------------------------------ schema
def migrate(ctx, conn):
    _ddl = """
        CREATE TABLE IF NOT EXISTS video_sources (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
            name TEXT NOT NULL,
            api_url TEXT NOT NULL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_video_sources_identity ON video_sources(identity_id, id);
        CREATE TABLE IF NOT EXISTS video_history (
            identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
            source_id INTEGER NOT NULL,
            source_name TEXT NOT NULL DEFAULT '',
            vod_id TEXT NOT NULL,
            vod_name TEXT NOT NULL DEFAULT '',
            vod_pic TEXT NOT NULL DEFAULT '',
            line_name TEXT NOT NULL DEFAULT '',
            line_index INTEGER NOT NULL DEFAULT 0,
            episode_name TEXT NOT NULL DEFAULT '',
            episode_index INTEGER NOT NULL DEFAULT 0,
            episode_url TEXT NOT NULL DEFAULT '',
            progress_seconds REAL NOT NULL DEFAULT 0,
            duration_seconds REAL NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (identity_id, source_id, vod_id)
        );
        CREATE INDEX IF NOT EXISTS idx_video_history_identity ON video_history(identity_id, updated_at DESC);
        """
    for _stmt in _ddl.split(";"):
        if _stmt.strip():
            conn.execute(_stmt)


# ------------------------------------------------------------------ helpers
def _now():
    return datetime.now(timezone.utc)


def _iso(dt):
    return dt.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _body(request):
    body = request.body
    if body is None:
        return {}
    if not isinstance(body, dict):
        raise back_host.PluginHttpError(400, "请求体必须是 JSON 对象。")
    return body


def _db(ctx):
    db = ctx.back.get("db")
    if db is None:
        raise back_host.PluginHttpError(500, "数据库服务不可用。")
    return db


def _identity(ctx, db, request, *, required=True):
    raw = None
    if request.method in ("POST", "PUT", "PATCH"):
        body = request.body if isinstance(request.body, dict) else {}
        raw = body.get("identity_id")
    if raw is None:
        raw = (request.query or {}).get("identity_id")
    if raw is None or raw == "":
        if required:
            raise back_host.PluginHttpError(400, "identity_id 不能为空。")
        return None
    try:
        identity_id = int(raw)
    except (TypeError, ValueError):
        raise back_host.PluginHttpError(400, "identity_id 无效。")
    row = db.query("SELECT id FROM identities WHERE id=?", (identity_id,))
    if not row:
        raise back_host.PluginHttpError(404, "身份不存在。")
    return identity_id


def _int(value, field="id", *, default=None, minimum=None, maximum=None):
    if value is None or value == "":
        if default is not None:
            return default
        raise back_host.PluginHttpError(400, f"{field} 不能为空。")
    try:
        number = int(value)
    except (TypeError, ValueError):
        raise back_host.PluginHttpError(400, f"{field} 必须是整数。")
    if minimum is not None and number < minimum:
        raise back_host.PluginHttpError(400, f"{field} 不能小于 {minimum}。")
    if maximum is not None and number > maximum:
        number = maximum
    return number


def _float(value, default=0.0):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


def _clip(value, limit):
    return str(value or "").strip()[:limit]


# ------------------------------------------------------------------ network
_HOST_CACHE: dict[str, tuple[float, bool]] = {}


def _host_is_public(host: str) -> bool:
    import time

    host = (host or "").strip().lower().rstrip(".")
    if not host or host in {"localhost", "localhost.localdomain"} or host.endswith(".local"):
        return False
    now = time.monotonic()
    cached = _HOST_CACHE.get(host)
    if cached and now - cached[0] < 600:
        return cached[1]
    try:
        infos = socket.getaddrinfo(host, 80, type=socket.SOCK_STREAM)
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
    _HOST_CACHE[host] = (now, allowed)
    return allowed


def _validate_url(url: str) -> str:
    url = str(url or "").strip()
    if not url:
        raise back_host.PluginHttpError(400, "地址不能为空。")
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        raise back_host.PluginHttpError(400, "只支持 http/https 地址。")
    if not _host_is_public(parsed.hostname):
        raise back_host.PluginHttpError(400, "不允许访问内网地址。")
    return url


def _read_url(url: str, *, accept: str = "*/*", limit: int = MAX_BODY_BYTES, timeout: int = TIMEOUT) -> tuple[bytes, str]:
    _validate_url(url)
    request = urllib.request.Request(url, headers={"User-Agent": USER_AGENT, "Accept": accept})
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            status = getattr(response, "status", 200)
            content_type = str(response.headers.get("Content-Type", "")).split(";", 1)[0].strip().lower()
            body = response.read(limit + 1)
    except (urllib.error.URLError, TimeoutError, OSError, ValueError) as exc:
        raise back_host.PluginHttpError(502, f"读取失败：{exc}")
    if status != 200:
        raise back_host.PluginHttpError(502, f"远端返回 HTTP {status}")
    if len(body) > limit:
        raise back_host.PluginHttpError(502, "返回内容过大。")
    return body, content_type


def _read_json(url: str) -> dict:
    body, _ = _read_url(url, accept="application/json, text/plain, */*")
    text = body.decode("utf-8", "replace").strip()
    if not text:
        raise back_host.PluginHttpError(502, "远端返回空内容。")
    try:
        payload = json.loads(text)
    except ValueError:
        raise back_host.PluginHttpError(502, "远端返回的不是有效 JSON。")
    if not isinstance(payload, dict):
        raise back_host.PluginHttpError(502, "远端返回的数据格式不对。")
    return payload


def _api_base(api_url: str) -> str:
    """Normalise an AppleCMS API address so query params can be appended."""
    url = str(api_url or "").strip()
    parsed = urllib.parse.urlsplit(url)
    query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
    filtered = {key: values for key, values in query.items() if key not in ("ac", "wd", "pg", "t", "ids", "h")}
    new_query = urllib.parse.urlencode(filtered, doseq=True)
    return urllib.parse.urlunsplit((parsed.scheme, parsed.netloc, parsed.path, new_query, ""))


def _with_params(base: str, **params) -> str:
    parsed = urllib.parse.urlsplit(base)
    query = urllib.parse.parse_qs(parsed.query, keep_blank_values=True)
    for key, value in params.items():
        if value is None or value == "":
            continue
        query[key] = [str(value)]
    return urllib.parse.urlunsplit(
        (parsed.scheme, parsed.netloc, parsed.path, urllib.parse.urlencode(query, doseq=True), "")
    )


def _item_from_remote(source: dict, raw: dict) -> dict:
    return {
        "source_id": source["id"],
        "source_name": source["name"],
        "vod_id": str(raw.get("vod_id") if raw.get("vod_id") is not None else ""),
        "name": str(raw.get("vod_name") or "").strip(),
        "pic": str(raw.get("vod_pic") or "").strip(),
        "remarks": str(raw.get("vod_remarks") or "").strip(),
        "year": str(raw.get("vod_year") or "").strip(),
        "type_name": str(raw.get("type_name") or "").strip(),
        "area": str(raw.get("vod_area") or "").strip(),
        "score": str(raw.get("vod_score") or "").strip(),
        "actor": str(raw.get("vod_actor") or "").strip()[:120],
        "director": str(raw.get("vod_director") or "").strip()[:80],
        "content": _strip_html(str(raw.get("vod_content") or ""))[:300],
    }


def _strip_html(value: str) -> str:
    text = re.sub(r"<[^>]+>", "", str(value or ""))
    text = re.sub(r"&nbsp;", " ", text)
    text = re.sub(r"&amp;", "&", text)
    return re.sub(r"\s+", " ", text).strip()


def parse_play_lines(raw_from: str, raw_url: str) -> list[dict]:
    """Turn AppleCMS vod_play_from / vod_play_url into playable lines."""
    names = [part.strip() for part in str(raw_from or "").split("$$$")]
    groups = str(raw_url or "").split("$$$")
    lines = []
    for index, group in enumerate(groups):
        line_name = names[index] if index < len(names) and names[index] else f"线路 {index + 1}"
        episodes = []
        for position, entry in enumerate(group.split("#")):
            entry = entry.strip()
            if not entry:
                continue
            if "$" in entry:
                name, _, url = entry.partition("$")
            else:
                name, url = f"第{position + 1}集", entry
            url = url.strip()
            if not url:
                continue
            episodes.append({"name": name.strip() or f"第{position + 1}集", "url": url})
        if episodes:
            lines.append({"name": line_name, "episodes": episodes})
    return lines


# ------------------------------------------------------------------ sources
def _source_out(row: dict) -> dict:
    return {
        "id": row["id"],
        "name": row["name"],
        "api_url": row["api_url"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


def list_sources(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request)
    rows = db.query(
        "SELECT * FROM video_sources WHERE identity_id=? ORDER BY id",
        (identity_id,),
    )
    return {"ok": True, "items": [_source_out(row) for row in rows]}


def _probe_source(api_url: str) -> dict:
    """Check that an AppleCMS endpoint answers and looks usable."""
    base = _api_base(_validate_url(api_url))
    payload = _read_json(_with_params(base, ac="detail", wd="的", pg="1"))
    rows = payload.get("list")
    if not isinstance(rows, list):
        raise back_host.PluginHttpError(400, "接口返回里没有 list 字段，可能不是苹果CMS接口。")
    sample = rows[0] if rows else {}
    if rows and not isinstance(sample, dict):
        raise back_host.PluginHttpError(400, "接口返回的 list 格式不对。")
    if rows and not (sample.get("vod_name") and sample.get("vod_id") is not None):
        raise back_host.PluginHttpError(400, "接口返回的数据缺少 vod_name/vod_id。")
    return {
        "ok": True,
        "total": payload.get("total", len(rows)),
        "sample": _item_from_remote({"id": 0, "name": "测试"}, sample) if rows else None,
    }


def test_source(ctx, request):
    body = _body(request)
    api_url = str(body.get("api_url") or "").strip()
    try:
        result = _probe_source(api_url)
    except back_host.PluginHttpError as exc:
        if exc.status == 400 and exc.message.startswith("不允许") or "不能为空" in exc.message or "只支持" in exc.message:
            raise
        return {"ok": False, "error": exc.message}
    return result


def create_source(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, request)
    name = _clip(body.get("name"), 40)
    api_url = str(body.get("api_url") or "").strip()
    if not name:
        raise back_host.PluginHttpError(400, "来源名称不能为空。")
    if not api_url:
        raise back_host.PluginHttpError(400, "接口地址不能为空。")
    _validate_url(api_url)
    count = db.query("SELECT COUNT(*) AS n FROM video_sources WHERE identity_id=?", (identity_id,))[0]["n"]
    if count >= MAX_SOURCES:
        raise back_host.PluginHttpError(400, f"最多添加 {MAX_SOURCES} 个来源。")
    duplicate = db.query(
        "SELECT id FROM video_sources WHERE identity_id=? AND api_url=?",
        (identity_id, api_url),
    )
    if duplicate:
        raise back_host.PluginHttpError(409, "这个接口地址已经添加过了。")
    now = _iso(_now())
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO video_sources(identity_id, name, api_url, created_at, updated_at) VALUES(?,?,?,?,?)",
            (identity_id, name, api_url, now, now),
        )
        source_id = cur.lastrowid
    row = db.query("SELECT * FROM video_sources WHERE id=?", (source_id,))[0]
    return {"ok": True, "item": _source_out(row)}


def update_source(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, request)
    source_id = _int(request.params.get("source_id"), "source_id")
    rows = db.query("SELECT * FROM video_sources WHERE id=? AND identity_id=?", (source_id, identity_id))
    if not rows:
        raise back_host.PluginHttpError(404, "来源不存在。")
    current = rows[0]
    name = _clip(body.get("name"), 40) if "name" in body else current["name"]
    api_url = str(body.get("api_url") or "").strip() if "api_url" in body else current["api_url"]
    if not name:
        raise back_host.PluginHttpError(400, "来源名称不能为空。")
    _validate_url(api_url)
    now = _iso(_now())
    with db.connect() as conn:
        conn.execute(
            "UPDATE video_sources SET name=?, api_url=?, updated_at=? WHERE id=? AND identity_id=?",
            (name, api_url, now, source_id, identity_id),
        )
    row = db.query("SELECT * FROM video_sources WHERE id=?", (source_id,))[0]
    return {"ok": True, "item": _source_out(row)}


def delete_source(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request)
    source_id = _int(request.params.get("source_id"), "source_id")
    rows = db.query("SELECT * FROM video_sources WHERE id=? AND identity_id=?", (source_id, identity_id))
    if not rows:
        raise back_host.PluginHttpError(404, "来源不存在。")
    with db.connect() as conn:
        conn.execute("DELETE FROM video_sources WHERE id=? AND identity_id=?", (source_id, identity_id))
        conn.execute("DELETE FROM video_history WHERE identity_id=? AND source_id=?", (identity_id, source_id))
    return {"ok": True}


def import_tvbox(ctx, request):
    """Import sources from a TVBox config URL (``sites`` list with ``api``)."""
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, request)
    url = str(body.get("url") or "").strip()
    if not url:
        raise back_host.PluginHttpError(400, "TVBox 配置地址不能为空。")
    payload = _read_json(_validate_url(url))
    sites = payload.get("sites")
    if not isinstance(sites, list):
        raise back_host.PluginHttpError(400, "TVBox 配置里没有 sites 列表。")
    candidates = []
    for site in sites:
        if not isinstance(site, dict):
            continue
        api = str(site.get("api") or "").strip()
        if not api or not api.startswith(("http://", "https://")):
            continue
        if "json.php" in api.lower() or "parse.php" in api.lower():
            continue
        key = str(site.get("key") or "").strip()
        name = _clip(site.get("name") or key or "未命名来源", 40)
        candidates.append((name, api))
    if not candidates:
        raise back_host.PluginHttpError(400, "配置里没有可用的苹果CMS接口站点。")
    now = _iso(_now())
    added, skipped = [], 0
    existing = {row["api_url"] for row in db.query(
        "SELECT api_url FROM video_sources WHERE identity_id=?", (identity_id,))}
    count = len(existing)
    seen = set()
    with db.connect() as conn:
        for name, api in candidates:
            if api in existing or api in seen:
                skipped += 1
                continue
            if count >= MAX_SOURCES:
                skipped += 1
                continue
            seen.add(api)
            cur = conn.execute(
                "INSERT INTO video_sources(identity_id, name, api_url, created_at, updated_at) VALUES(?,?,?,?,?)",
                (identity_id, name, api, now, now),
            )
            added.append({"id": cur.lastrowid, "name": name, "api_url": api})
            count += 1
    return {"ok": True, "added": added, "skipped": skipped}


# ------------------------------------------------------------------ search
def _search_one(source: dict, wd: str, pg: int) -> tuple[list[dict], str]:
    base = _api_base(source["api_url"])
    payload = _read_json(_with_params(base, ac="detail", wd=wd, pg=pg))
    rows = payload.get("list") or []
    items = [_item_from_remote(source, row) for row in rows if isinstance(row, dict)]
    return items, str(payload.get("total") or len(items))


def search(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request)
    query = request.query or {}
    wd = _clip(query.get("wd"), 60)
    pg = _int(query.get("pg"), "pg", default=1, minimum=1, maximum=500)
    source_raw = query.get("source_id")
    if source_raw not in (None, ""):
        source_id = _int(source_raw, "source_id", minimum=1)
        rows = db.query("SELECT * FROM video_sources WHERE identity_id=? AND id=?", (identity_id, source_id))
        if not rows:
            raise back_host.PluginHttpError(404, "来源不存在。")
    else:
        rows = db.query("SELECT * FROM video_sources WHERE identity_id=? ORDER BY id", (identity_id,))
    if not rows:
        return {"ok": True, "items": [], "errors": [], "has_more": False}
    if not wd and source_raw in (None, ""):
        # 无关键词且未指定来源：返回空，让用户先输入再搜
        return {"ok": True, "items": [], "errors": [], "has_more": False}
    errors = []
    items = []
    has_more = False

    def run(source):
        try:
            result_items, total = _search_one(source, wd, pg)
            return source, result_items, total, None
        except Exception as exc:  # noqa: BLE001 - collect per-source errors
            return source, [], "0", str(exc)

    with ThreadPoolExecutor(max_workers=min(6, len(rows))) as pool:
        for source, result_items, total, error in pool.map(run, rows):
            if error:
                errors.append({"source_id": source["id"], "source_name": source["name"], "error": error})
                continue
            items.extend(result_items)
            try:
                if int(total) > pg * 20:
                    has_more = True
            except (TypeError, ValueError):
                pass
    return {"ok": True, "items": items, "errors": errors, "has_more": has_more, "page": pg}


def _recommend_one(source: dict, pg: int, type_id: str = "") -> tuple[list[dict], str, list[dict]]:
    base = _api_base(source["api_url"])
    params = {"ac": "list", "pg": pg}
    if type_id:
        params["t"] = type_id
    payload = _read_json(_with_params(base, **params))
    rows = payload.get("list") or []
    items = [_item_from_remote(source, row) for row in rows if isinstance(row, dict)]
    classes = payload.get("class") if isinstance(payload.get("class"), list) else []
    clean_classes = []
    for raw in classes:
        if not isinstance(raw, dict):
            continue
        type_id_raw = raw.get("type_id")
        name = str(raw.get("type_name") or "").strip()
        if type_id_raw in (None, "") or not name:
            continue
        clean_classes.append({
            "type_id": str(type_id_raw),
            "type_name": name,
            "type_pid": str(raw.get("type_pid") or 0),
        })
    return items, str(payload.get("total") or len(items)), clean_classes


def recommend(ctx, request):
    """Latest updates from every subscribed source (no keyword required)."""
    db = _db(ctx)
    identity_id = _identity(ctx, db, request)
    query = request.query or {}
    pg = _int(query.get("pg"), "pg", default=1, minimum=1, maximum=500)
    type_id = _clip(query.get("type_id"), 20)
    source_raw = query.get("source_id")
    if source_raw not in (None, ""):
        source_id = _int(source_raw, "source_id", minimum=1)
        rows = db.query("SELECT * FROM video_sources WHERE identity_id=? AND id=?", (identity_id, source_id))
        if not rows:
            raise back_host.PluginHttpError(404, "来源不存在。")
    else:
        rows = db.query("SELECT * FROM video_sources WHERE identity_id=? ORDER BY id", (identity_id,))
    if not rows:
        return {"ok": True, "items": [], "errors": [], "classes": [], "has_more": False, "page": pg}
    errors = []
    items = []
    classes = []
    has_more = False

    def run(source):
        try:
            return source, _recommend_one(source, pg, type_id), None
        except Exception as exc:  # noqa: BLE001 - collect per-source errors
            return source, None, str(exc)

    with ThreadPoolExecutor(max_workers=min(6, len(rows))) as pool:
        for source, payload, error in pool.map(run, rows):
            if error:
                errors.append({"source_id": source["id"], "source_name": source["name"], "error": error})
                continue
            result_items, total, source_classes = payload
            items.extend(result_items)
            if not classes and source_classes:
                classes = source_classes
            try:
                if int(total) > pg * 20:
                    has_more = True
            except (TypeError, ValueError):
                pass
    return {"ok": True, "items": items, "errors": errors, "classes": classes, "has_more": has_more, "page": pg}


def detail(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request)
    query = request.query or {}
    source_id = _int(query.get("source_id"), "source_id", minimum=1)
    vod_id = _clip(query.get("vod_id"), 60)
    if not vod_id:
        raise back_host.PluginHttpError(400, "vod_id 不能为空。")
    rows = db.query("SELECT * FROM video_sources WHERE identity_id=? AND id=?", (identity_id, source_id))
    if not rows:
        raise back_host.PluginHttpError(404, "来源不存在。")
    source = rows[0]
    base = _api_base(source["api_url"])
    payload = _read_json(_with_params(base, ac="detail", ids=vod_id))
    raw_rows = payload.get("list") or []
    if not raw_rows or not isinstance(raw_rows[0], dict):
        raise back_host.PluginHttpError(404, "没有找到这个视频。")
    raw = raw_rows[0]
    item = _item_from_remote(source, raw)
    item["type_name"] = str(raw.get("type_name") or "").strip()
    item["content"] = _strip_html(str(raw.get("vod_content") or ""))[:600]
    item["lines"] = parse_play_lines(raw.get("vod_play_from"), raw.get("vod_play_url"))
    return {"ok": True, "item": item}


# ------------------------------------------------------------------ history
def _history_out(row: dict) -> dict:
    return {
        "source_id": row["source_id"],
        "source_name": row["source_name"],
        "vod_id": row["vod_id"],
        "vod_name": row["vod_name"],
        "vod_pic": row["vod_pic"],
        "line_name": row["line_name"],
        "line_index": row["line_index"],
        "episode_name": row["episode_name"],
        "episode_index": row["episode_index"],
        "episode_url": row["episode_url"],
        "progress_seconds": row["progress_seconds"],
        "duration_seconds": row["duration_seconds"],
        "updated_at": row["updated_at"],
    }


def list_history(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request)
    rows = db.query(
        "SELECT * FROM video_history WHERE identity_id=? ORDER BY updated_at DESC LIMIT ?",
        (identity_id, MAX_HISTORY),
    )
    return {"ok": True, "items": [_history_out(row) for row in rows]}


def save_history(ctx, request):
    db = _db(ctx)
    body = _body(request)
    identity_id = _identity(ctx, db, request)
    source_id = _int(body.get("source_id"), "source_id", minimum=1)
    vod_id = _clip(body.get("vod_id"), 60)
    if not vod_id:
        raise back_host.PluginHttpError(400, "vod_id 不能为空。")
    now = _iso(_now())
    record = (
        identity_id,
        source_id,
        _clip(body.get("source_name"), 80),
        vod_id,
        _clip(body.get("vod_name"), 200),
        _clip(body.get("vod_pic"), 500),
        _clip(body.get("line_name"), 80),
        _int(body.get("line_index"), "line_index", default=0, minimum=0, maximum=1000),
        _clip(body.get("episode_name"), 120),
        _int(body.get("episode_index"), "episode_index", default=0, minimum=0, maximum=100000),
        _clip(body.get("episode_url"), 1000),
        _float(body.get("progress_seconds"), 0.0),
        _float(body.get("duration_seconds"), 0.0),
        now,
    )
    with db.connect() as conn:
        conn.execute(
            "INSERT INTO video_history(identity_id, source_id, source_name, vod_id, vod_name, vod_pic, "
            "line_name, line_index, episode_name, episode_index, episode_url, progress_seconds, "
            "duration_seconds, updated_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?) "
            "ON CONFLICT(identity_id, source_id, vod_id) DO UPDATE SET "
            "source_name=excluded.source_name, vod_name=excluded.vod_name, vod_pic=excluded.vod_pic, "
            "line_name=excluded.line_name, line_index=excluded.line_index, "
            "episode_name=excluded.episode_name, episode_index=excluded.episode_index, "
            "episode_url=excluded.episode_url, progress_seconds=excluded.progress_seconds, "
            "duration_seconds=excluded.duration_seconds, updated_at=excluded.updated_at",
            record,
        )
        # 只留最近的 MAX_HISTORY 条
        conn.execute(
            "DELETE FROM video_history WHERE identity_id=? AND (source_id, vod_id) NOT IN "
            "(SELECT source_id, vod_id FROM video_history WHERE identity_id=? "
            "ORDER BY updated_at DESC LIMIT ?)",
            (identity_id, identity_id, MAX_HISTORY),
        )
    return {"ok": True}


def delete_history(ctx, request):
    db = _db(ctx)
    identity_id = _identity(ctx, db, request)
    query = request.query or {}
    source_id = query.get("source_id")
    vod_id = _clip(query.get("vod_id"), 60)
    if not vod_id:
        raise back_host.PluginHttpError(400, "vod_id 不能为空。")
    if source_id in (None, ""):
        with db.connect() as conn:
            conn.execute("DELETE FROM video_history WHERE identity_id=? AND vod_id=?", (identity_id, vod_id))
    else:
        with db.connect() as conn:
            conn.execute(
                "DELETE FROM video_history WHERE identity_id=? AND source_id=? AND vod_id=?",
                (identity_id, int(source_id), vod_id),
            )
    return {"ok": True}


# ------------------------------------------------------------------ proxy
def proxy(ctx, request):
    """Same-origin fetch for m3u8 playlists (rewrites relative segment URLs)."""
    query = request.query or {}
    url = str(query.get("url") or "").strip()
    if not url:
        raise back_host.PluginHttpError(400, "url 不能为空。")
    body, content_type = _read_url(url, accept="application/vnd.apple.mpegurl, application/x-mpegURL, text/plain, */*")
    text = body.decode("utf-8", "replace")
    base = urllib.parse.urlsplit(url)
    parent = url.rsplit("/", 1)[0] + "/"
    lines = []
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("#"):
            lines.append(line)
            continue
        lines.append(urllib.parse.urljoin(parent, stripped))
    rewritten = "\n".join(lines) + "\n"
    return back_host.PluginHttpResponse(
        rewritten,
        status=200,
        content_type="application/vnd.apple.mpegurl; charset=utf-8",
        headers={"Cache-Control": "no-store"},
    )


# ------------------------------------------------------------------ live TV zh labels
_LIVE_CATEGORY_ZH = {
    "undefined": "未分类",
    "auto": "汽车",
    "animation": "动画",
    "business": "商业",
    "classic": "经典",
    "comedy": "喜剧",
    "cooking": "美食",
    "culture": "文化",
    "documentary": "纪录片",
    "education": "教育",
    "entertainment": "娱乐",
    "family": "家庭",
    "general": "综合",
    "interactive": "互动",
    "kids": "少儿",
    "legislative": "政务",
    "lifestyle": "生活",
    "movies": "电影",
    "music": "音乐",
    "news": "新闻",
    "outdoor": "户外",
    "public": "公共",
    "relax": "休闲",
    "religious": "宗教",
    "series": "剧集",
    "science": "科学",
    "shop": "购物",
    "sports": "体育",
    "travel": "旅游",
    "weather": "天气",
    "woman": "女性",
    "xxx": "成人",
}

_LIVE_COUNTRY_ZH = {
    "AF": "阿富汗",
    "AX": "奥兰群岛",
    "AL": "阿尔巴尼亚",
    "DZ": "阿尔及利亚",
    "AS": "美属萨摩亚",
    "AD": "安道尔",
    "AO": "安哥拉",
    "AI": "安圭拉",
    "AQ": "南极洲",
    "AG": "安提瓜和巴布达",
    "AR": "阿根廷",
    "AM": "亚美尼亚",
    "AW": "阿鲁巴",
    "AU": "澳大利亚",
    "AT": "奥地利",
    "AZ": "阿塞拜疆",
    "BS": "巴哈马",
    "BH": "巴林",
    "BD": "孟加拉国",
    "BB": "巴巴多斯",
    "BY": "白俄罗斯",
    "BE": "比利时",
    "BZ": "伯利兹",
    "BJ": "贝宁",
    "BM": "百慕大",
    "BT": "不丹",
    "BO": "玻利维亚",
    "BQ": "博内尔",
    "BA": "波斯尼亚和黑塞哥维那",
    "BW": "博茨瓦纳",
    "BV": "布韦岛",
    "BR": "巴西",
    "IO": "英属印度洋领地",
    "VG": "英属维尔京群岛",
    "BN": "文莱",
    "BG": "保加利亚",
    "BF": "布基纳法索",
    "BI": "布隆迪",
    "KH": "柬埔寨",
    "CM": "喀麦隆",
    "CA": "加拿大",
    "CV": "佛得角",
    "KY": "开曼群岛",
    "CF": "中非共和国",
    "TD": "乍得",
    "CL": "智利",
    "CN": "中国",
    "CX": "圣诞岛",
    "CC": "科科斯群岛",
    "CO": "哥伦比亚",
    "KM": "科摩罗",
    "CK": "库克群岛",
    "CR": "哥斯达黎加",
    "HR": "克罗地亚",
    "CU": "古巴",
    "CW": "库拉索",
    "CY": "塞浦路斯",
    "CZ": "捷克",
    "CD": "刚果（金）",
    "DK": "丹麦",
    "DJ": "吉布提",
    "DM": "多米尼克",
    "DO": "多米尼加",
    "TL": "东帝汶",
    "EC": "厄瓜多尔",
    "EG": "埃及",
    "SV": "萨尔瓦多",
    "GQ": "赤道几内亚",
    "ER": "厄立特里亚",
    "EE": "爱沙尼亚",
    "ET": "埃塞俄比亚",
    "FK": "福克兰群岛",
    "FO": "法罗群岛",
    "FJ": "斐济",
    "FI": "芬兰",
    "FR": "法国",
    "GF": "法属圭亚那",
    "PF": "法属波利尼西亚",
    "TF": "法属南部领地",
    "GA": "加蓬",
    "GM": "冈比亚",
    "GE": "格鲁吉亚",
    "DE": "德国",
    "GH": "加纳",
    "GI": "直布罗陀",
    "GR": "希腊",
    "GL": "格陵兰",
    "GD": "格林纳达",
    "GP": "瓜德罗普",
    "GU": "关岛",
    "GT": "危地马拉",
    "GG": "根西岛",
    "GN": "几内亚",
    "GW": "几内亚比绍",
    "GY": "圭亚那",
    "HT": "海地",
    "HM": "赫德岛和麦克唐纳群岛",
    "HN": "洪都拉斯",
    "HK": "香港",
    "HU": "匈牙利",
    "IS": "冰岛",
    "IN": "印度",
    "ID": "印度尼西亚",
    "IR": "伊朗",
    "IQ": "伊拉克",
    "IE": "爱尔兰",
    "IM": "马恩岛",
    "IL": "以色列",
    "IT": "意大利",
    "CI": "科特迪瓦",
    "JM": "牙买加",
    "JP": "日本",
    "JE": "泽西岛",
    "JO": "约旦",
    "KZ": "哈萨克斯坦",
    "KE": "肯尼亚",
    "KI": "基里巴斯",
    "XK": "科索沃",
    "KW": "科威特",
    "KG": "吉尔吉斯斯坦",
    "LA": "老挝",
    "LV": "拉脱维亚",
    "LB": "黎巴嫩",
    "LS": "莱索托",
    "LR": "利比里亚",
    "LY": "利比亚",
    "LI": "列支敦士登",
    "LT": "立陶宛",
    "LU": "卢森堡",
    "MO": "澳门",
    "MG": "马达加斯加",
    "MW": "马拉维",
    "MY": "马来西亚",
    "MV": "马尔代夫",
    "ML": "马里",
    "MT": "马耳他",
    "MH": "马绍尔群岛",
    "MQ": "马提尼克",
    "MR": "毛里塔尼亚",
    "MU": "毛里求斯",
    "YT": "马约特",
    "MX": "墨西哥",
    "FM": "密克罗尼西亚",
    "MD": "摩尔多瓦",
    "MC": "摩纳哥",
    "MN": "蒙古",
    "ME": "黑山",
    "MS": "蒙特塞拉特",
    "MA": "摩洛哥",
    "MZ": "莫桑比克",
    "MM": "缅甸",
    "NA": "纳米比亚",
    "NR": "瑙鲁",
    "NP": "尼泊尔",
    "NL": "荷兰",
    "NC": "新喀里多尼亚",
    "NZ": "新西兰",
    "NI": "尼加拉瓜",
    "NE": "尼日尔",
    "NG": "尼日利亚",
    "NU": "纽埃",
    "NF": "诺福克岛",
    "KP": "朝鲜",
    "MK": "北马其顿",
    "MP": "北马里亚纳群岛",
    "NO": "挪威",
    "OM": "阿曼",
    "PK": "巴基斯坦",
    "PW": "帕劳",
    "PS": "巴勒斯坦",
    "PA": "巴拿马",
    "PG": "巴布亚新几内亚",
    "PY": "巴拉圭",
    "PE": "秘鲁",
    "PH": "菲律宾",
    "PN": "皮特凯恩群岛",
    "PL": "波兰",
    "PT": "葡萄牙",
    "PR": "波多黎各",
    "QA": "卡塔尔",
    "CG": "刚果（布）",
    "RO": "罗马尼亚",
    "RU": "俄罗斯",
    "RW": "卢旺达",
    "RE": "留尼汪",
    "BL": "圣巴泰勒米",
    "SH": "圣赫勒拿",
    "KN": "圣基茨和尼维斯",
    "LC": "圣卢西亚",
    "MF": "法属圣马丁",
    "PM": "圣皮埃尔和密克隆",
    "VC": "圣文森特和格林纳丁斯",
    "WS": "萨摩亚",
    "SM": "圣马力诺",
    "SA": "沙特阿拉伯",
    "SN": "塞内加尔",
    "RS": "塞尔维亚",
    "SC": "塞舌尔",
    "SL": "塞拉利昂",
    "SG": "新加坡",
    "SX": "荷属圣马丁",
    "SK": "斯洛伐克",
    "SI": "斯洛文尼亚",
    "SB": "所罗门群岛",
    "SO": "索马里",
    "ZA": "南非",
    "GS": "南乔治亚和南桑威奇群岛",
    "KR": "韩国",
    "SS": "南苏丹",
    "ES": "西班牙",
    "LK": "斯里兰卡",
    "SD": "苏丹",
    "SR": "苏里南",
    "SJ": "斯瓦尔巴和扬马延",
    "SZ": "斯威士兰",
    "SE": "瑞典",
    "CH": "瑞士",
    "SY": "叙利亚",
    "ST": "圣多美和普林西比",
    "TW": "台湾",
    "TJ": "塔吉克斯坦",
    "TZ": "坦桑尼亚",
    "TH": "泰国",
    "TG": "多哥",
    "TK": "托克劳",
    "TO": "汤加",
    "TT": "特立尼达和多巴哥",
    "TN": "突尼斯",
    "TR": "土耳其",
    "TM": "土库曼斯坦",
    "TC": "特克斯和凯科斯群岛",
    "TV": "图瓦卢",
    "UM": "美国本土外小岛屿",
    "VI": "美属维尔京群岛",
    "UG": "乌干达",
    "UA": "乌克兰",
    "AE": "阿联酋",
    "UK": "英国",
    "US": "美国",
    "UY": "乌拉圭",
    "UZ": "乌兹别克斯坦",
    "VU": "瓦努阿图",
    "VA": "梵蒂冈",
    "VE": "委内瑞拉",
    "VN": "越南",
    "WF": "瓦利斯和富图纳",
    "EH": "西撒哈拉",
    "YE": "也门",
    "ZM": "赞比亚",
    "ZW": "津巴布韦",
}

_LIVE_ZH_CHANNELS_CACHE: dict[str, Any] = {"at": 0.0, "names": {}}


def _live_zh_category(name: str) -> str:
    raw = str(name or "").strip()
    if not raw:
        return "未分类"
    # group-title may carry several categories separated by ';'
    parts = [p.strip() for p in raw.split(";") if p.strip()]
    out = []
    for part in parts:
        key = part.lower()
        out.append(_LIVE_CATEGORY_ZH.get(key) or _LIVE_CATEGORY_ZH.get(key.replace("-", "")) or part)
    return " / ".join(dict.fromkeys(out)) or "未分类"


def _live_zh_country(code: str) -> str:
    key = str(code or "").strip().upper()
    return _LIVE_COUNTRY_ZH.get(key, key or "未分类")


def _live_zh_channel_names() -> dict[str, str]:
    """tvg-id -> Chinese channel name from iptv-org's public channel database."""
    import time as _time
    import re as _re

    cache = _LIVE_ZH_CHANNELS_CACHE
    if cache["names"] and _time.time() - cache["at"] < 86400:
        return cache["names"]
    try:
        body, _ct = _read_url(
            "https://iptv-org.github.io/api/channels.json",
            accept="application/json, text/plain, */*",
            limit=32 * 1024 * 1024,
            timeout=30,
        )
        data = json.loads(body.decode("utf-8", "replace"))
    except Exception:  # noqa: BLE001
        return cache.get("names") or {}
    zh_re = _re.compile(r"[\u4e00-\u9fff]")
    names: dict[str, str] = {}
    if isinstance(data, list):
        for item in data:
            if not isinstance(item, dict):
                continue
            alt = item.get("alt_names") or []
            hit = next((str(a).strip() for a in alt if isinstance(a, str) and zh_re.search(a)), "")
            if hit:
                key = str(item.get("id") or "").strip()
                if key:
                    names[key] = hit
    if names:
        _LIVE_ZH_CHANNELS_CACHE["at"] = _time.time()
        _LIVE_ZH_CHANNELS_CACHE["names"] = names
    return names


def _live_apply_zh(row: dict, zh_names: dict[str, str]) -> dict:
    tvg = str(row.get("tvg_id") or "").split("@")[0].strip()
    name_zh = zh_names.get(tvg) if tvg else ""
    if name_zh and name_zh != row.get("name"):
        row["name_zh"] = name_zh
    else:
        row["name_zh"] = row.get("name_zh") or ""
    return row


# ------------------------------------------------------------------ live TV
LIVE_PLAYLISTS = [
    ("iptv-org 全量", "https://iptv-org.github.io/iptv/index.m3u"),
    ("famelack 剧集频道", "https://data.famelack.com/tv/categories/series.json"),
]
_LIVE_CACHE: dict[str, tuple[float, list[dict]]] = {}
_LIVE_TTL = 900


def _live_parse_m3u(text: str) -> list[dict]:
    rows = []
    pending = None
    for raw in text.splitlines():
        line = raw.strip()
        if not line:
            continue
        if line.startswith("#EXTINF"):
            name = ""
            if ',' in line:
                name = line.rsplit(',', 1)[1].strip()
            attrs = {}
            for key in ("tvg-id", "tvg-logo", "group-title"):
                import re as _re
                m = _re.search(key + r'="([^"]*)"', line)
                if m:
                    attrs[key] = m.group(1).strip()
            pending = {"name": name or "未命名频道", "logo": attrs.get("tvg-logo", ""),
                       "group": attrs.get("group-title", "") or "未分类",
                       "tvg_id": attrs.get("tvg-id", "")}
        elif line.startswith("#"):
            continue
        elif pending is not None:
            pending["url"] = line
            rows.append(pending)
            pending = None
    return rows


def _live_parse_json(payload) -> list[dict]:
    items = payload if isinstance(payload, list) else payload.get("items") or payload.get("list") or []
    rows = []
    for item in items:
        if not isinstance(item, dict):
            continue
        streams = (item.get("sources") or {}).get("streams") or item.get("streams") or []
        url = next((u for u in streams if isinstance(u, str) and u.strip()), "")
        if not url:
            continue
        country = str(item.get("country") or "").lower()
        rows.append({
            "name": str(item.get("name") or "未命名频道").strip(),
            "logo": str(item.get("logo") or item.get("icon") or "").strip(),
            "group": country.upper() if country else str(item.get("group") or "国际").upper(),
            "group_zh": _live_zh_country(country) if country else str(item.get("group") or "国际"),
            "url": url.strip(),
            "country": country,
            "id": str(item.get("nanoid") or ""),
        })
    return rows


def _live_fetch(playlist_url: str) -> list[dict]:
    import time as _time
    hit = _LIVE_CACHE.get(playlist_url)
    if hit and _time.time() - hit[0] < _LIVE_TTL:
        return hit[1]
    body, _ct = _read_url(playlist_url, accept="application/vnd.apple.mpegurl, application/json, text/plain, */*", limit=32 * 1024 * 1024)
    text = body.decode("utf-8", "replace").strip()
    if text.startswith("["):
        try:
            rows = _live_parse_json(json.loads(text))
        except ValueError:
            rows = _live_parse_m3u(text)
    elif text.startswith("{"):
        try:
            rows = _live_parse_json(json.loads(text))
        except ValueError:
            rows = _live_parse_m3u(text)
    else:
        rows = _live_parse_m3u(text)
    zh_names = _live_zh_channel_names() if rows and "tvg_id" in rows[0] else {}
    for row in rows:
        if "tvg_id" in row:
            row["group"] = _live_zh_category(row.get("group", ""))
            _live_apply_zh(row, zh_names)
        elif row.get("group_zh"):
            row["group"] = row["group_zh"]
    _LIVE_CACHE[playlist_url] = (_time.time(), rows)
    return rows


def live_lists(ctx, request):
    """Return the built-in live playlist catalog."""
    return {"ok": True, "items": [{"name": n, "url": u} for n, u in LIVE_PLAYLISTS]}


_LIVE_TRANSLATE_CACHE: dict[str, str] = {}


def _live_translate_names(names: list[str]) -> dict[str, str]:
    """Best-effort machine translation of channel names to Chinese (cached in memory)."""
    import time as _time

    out: dict[str, str] = {}
    todo: list[str] = []
    for name in names:
        key = str(name or "").strip()
        if not key or key in out or key in todo:
            continue
        hit = _LIVE_TRANSLATE_CACHE.get(key)
        if hit is not None:
            out[key] = hit
        elif len(todo) < 40:
            todo.append(key)
    if todo:
        query = urllib.parse.urlencode(
            {"client": "gtx", "sl": "auto", "tl": "zh-CN", "dt": "t",
             "q": "\n".join(todo)}
        )
        url = "https://translate.googleapis.com/translate_a/single?" + query
        try:
            body, _ct = _read_url(url, accept="application/json, text/plain, */*", limit=2 * 1024 * 1024, timeout=12)
            payload = json.loads(body.decode("utf-8", "replace"))
            segments = payload[0] if isinstance(payload, list) and payload and isinstance(payload[0], list) else []
            translated = "".join(seg[0] for seg in segments if isinstance(seg, list) and seg and isinstance(seg[0], str))
            parts = [part.strip() for part in translated.splitlines()]
            if len(parts) == len(todo):
                for src, dst in zip(todo, parts):
                    dst = dst or src
                    _LIVE_TRANSLATE_CACHE[src] = dst
                    out[src] = dst
        except Exception:  # noqa: BLE001
            pass
    for name in names:
        key = str(name or "").strip()
        if key and key not in out:
            out[key] = _LIVE_TRANSLATE_CACHE.get(key, "")
    return out


_LIVE_QUERY_ZH_CACHE: dict[str, str] = {}


def _live_phrase_en(phrase: str) -> str:
    """Translate a Chinese search phrase to English so it can match channel names."""
    import re as _re

    if not phrase or not _re.search(r"[\u4e00-\u9fff]", phrase):
        return ""
    hit = _LIVE_QUERY_ZH_CACHE.get(phrase)
    if hit is not None:
        return hit
    url = "https://translate.googleapis.com/translate_a/single?" + urllib.parse.urlencode(
        {"client": "gtx", "sl": "auto", "tl": "en", "dt": "t", "q": phrase}
    )
    try:
        body, _ct = _read_url(url, accept="application/json, text/plain, */*", limit=512 * 1024, timeout=10)
        payload = json.loads(body.decode("utf-8", "replace"))
        segments = payload[0] if isinstance(payload, list) and payload and isinstance(payload[0], list) else []
        translated = "".join(seg[0] for seg in segments if isinstance(seg, list) and seg and isinstance(seg[0], str)).strip().lower()
        _LIVE_QUERY_ZH_CACHE[phrase] = translated
        return translated
    except Exception:  # noqa: BLE001
        return ""


def live_channels(ctx, request):
    """List live channels from built-in IPTV playlists, filterable by group/q."""
    db = _db(ctx)
    identity_id = _identity(ctx, db, request)
    query = request.query or {}
    playlist = str(query.get("playlist") or LIVE_PLAYLISTS[0][1]).strip()
    if playlist not in [u for _, u in LIVE_PLAYLISTS]:
        raise back_host.PluginHttpError(400, "未知的播放列表。")
    group = str(query.get("group") or "").strip()
    phrase = str(query.get("q") or "").strip().lower()
    page = _int(query.get("pg"), "pg", default=1, minimum=1, maximum=500)
    try:
        rows = _live_fetch(playlist)
    except back_host.PluginHttpError:
        raise
    except Exception as exc:  # noqa: BLE001
        raise back_host.PluginHttpError(502, f"直播列表读取失败：{exc}")
    groups: dict[str, int] = {}
    for row in rows:
        g = row.get("group") or "未分类"
        groups[g] = groups.get(g, 0) + 1
    filtered = rows
    if group:
        filtered = [r for r in filtered if (r.get("group") or "未分类").lower() == group.lower()]
    if phrase:
        phrase_en = _live_phrase_en(phrase)
        terms = [t for t in [phrase, phrase_en] if t]
        filtered = [
            r for r in filtered
            if any(t in r["name"].lower() or t in str(r.get("name_zh") or "").lower() for t in terms)
        ]
    per_page = 40
    start = (page - 1) * per_page
    slice_rows = filtered[start:start + per_page]
    need_translate = [row["name"] for row in slice_rows if not row.get("name_zh")]
    translated = _live_translate_names(need_translate) if need_translate else {}
    items = []
    for row in slice_rows:
        items.append({
            "id": row.get("id") or ("live:" + row["url"]),
            "name": row["name"],
            "name_zh": row.get("name_zh", "") or translated.get(row["name"], ""),
            "logo": row.get("logo", ""),
            "group": row.get("group", ""),
            "url": row["url"],
        })
    top_groups = sorted(groups.items(), key=lambda kv: -kv[1])[:40]
    return {"ok": True, "items": items, "total": len(filtered), "page": page,
            "has_more": start + per_page < len(filtered),
            "groups": [{"name": n, "count": c} for n, c in top_groups]}


LIVE_PROXY_PATH = "/api/plugins/video/v1/live/proxy"


def _live_proxy_url(url: str) -> str:
    return LIVE_PROXY_PATH + "?url=" + urllib.parse.quote(url, safe="")


def _rewrite_live_playlist(text: str, base: str) -> str:
    """Rewrite every playlist/segment/key reference to go through this same-origin proxy."""
    import re as _re

    out = []
    uri_re = _re.compile(r'(URI=")([^"]+)(")')
    for line in text.splitlines():
        stripped = line.strip()
        if not stripped:
            out.append(line)
            continue
        if stripped.startswith("#"):
            def _repl(match):
                target = urllib.parse.urljoin(base, match.group(2))
                return match.group(1) + _live_proxy_url(target) + match.group(3)
            out.append(uri_re.sub(_repl, line))
            continue
        out.append(_live_proxy_url(urllib.parse.urljoin(base, stripped)))
    return "\n".join(out) + "\n"


def live_proxy(ctx, request):
    """Same-origin proxy for live HLS playlists, segments and keys.

    Playlists are rewritten so that hls.js fetches child playlists/segments/keys
    through this endpoint too, which removes CORS requirements on the origin.
    """
    query = request.query or {}
    url = str(query.get("url") or "").strip()
    if not url:
        raise back_host.PluginHttpError(400, "url 不能为空。")
    _validate_url(url)
    body, _ct = _read_url(url, accept="*/*", limit=8 * 1024 * 1024, timeout=20)
    lower = url.lower().split("?", 1)[0]
    if lower.endswith(".m3u8") or b"#EXTM3U" in body[:200]:
        text = body.decode("utf-8", "replace")
        base = url.rsplit("/", 1)[0] + "/"
        return back_host.PluginHttpResponse(_rewrite_live_playlist(text, base), status=200,
            content_type="application/vnd.apple.mpegurl; charset=utf-8",
            headers={"Cache-Control": "no-store"})
    return back_host.PluginHttpResponse(body, status=200,
        content_type=_ct or "application/octet-stream",
        headers={"Cache-Control": "no-store"})


def play_proxy(ctx, request):
    """Same-origin proxy for on-demand m3u8 playback (video sources often lack CORS)."""
    return live_proxy(ctx, request)


# ------------------------------------------------------------------ register
ROUTE_FUNCS = [
    ("GET", "/v1/sources", list_sources),
    ("POST", "/v1/sources", create_source),
    ("POST", "/v1/sources/test", test_source),
    ("POST", "/v1/sources/import-tvbox", import_tvbox),
    ("PUT", "/v1/sources/{source_id}", update_source),
    ("DELETE", "/v1/sources/{source_id}", delete_source),
    ("GET", "/v1/search", search),
    ("GET", "/v1/recommend", recommend),
    ("GET", "/v1/detail", detail),
    ("GET", "/v1/history", list_history),
    ("POST", "/v1/history", save_history),
    ("DELETE", "/v1/history", delete_history),
    ("GET", "/v1/proxy", proxy),
    ("GET", "/v1/live/lists", live_lists),
    ("GET", "/v1/live/channels", live_channels),
    ("GET", "/v1/live/proxy", live_proxy),
    ("GET", "/v1/play/proxy", play_proxy),
]


def register(ctx):
    for method, path, handler in ROUTE_FUNCS:
        ctx.route(method, path, handler)
