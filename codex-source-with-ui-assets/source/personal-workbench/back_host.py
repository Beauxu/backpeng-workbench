"""BACK Protocol v3 — backend plugin host (stage 3).

The host discovers v3 plugins under ``modules/<id>/`` (manifest
``protocol: "back/3"``), loads their optional ``server.py``, applies the
dependency rules from ``inject`` and exposes the contributions declared in
``contributes.routes`` under ``/api/plugins/<id>/...``.

Plugin entry contract
---------------------
``manifest.json`` (v3)::

    {
      "protocol": "back/3",
      "id": "demo",
      "api_version": 3,
      "inject": {"services": ["db", "auth", "events"], "optional": ["storage"]},
      "contributes": {"routes": [{"method": "GET", "path": "/ping", "auth": "session"}]}
    }

``server.py`` may export:

* ``register(ctx)`` — called once after migrations; may call
  ``ctx.route(method, path, handler)``, ``ctx.on(...)``, ``ctx.provide(...)``
  and ``ctx.onCleanup(...)``.
* ``migrate(ctx, db)`` — called once per workspace/plugin version; ``db`` is
  the workspace SQLite connection.
* ``install(ctx)`` / ``upgrade(ctx, from_version)`` / ``dispose(ctx)``.

A route handler is called as ``handler(request)`` or ``handler(request, ctx)``
(and, for convenience, ``handler(ctx, request)`` when the first parameter is
named ``ctx``). It returns a dict/list (JSON 200), a string (text 200), a
``PluginHttpResponse``, a ``(status, payload)`` tuple, or ``None`` (204).
"""
from __future__ import annotations

import contextlib
import importlib.util
import inspect
import json
import re
import sqlite3
import sys
import threading
import traceback
import urllib.parse
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Callable

PROTOCOL = "back/3"
PLUGIN_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*$")
METHODS = ("GET", "POST", "PUT", "PATCH", "DELETE")
AUTH_MODES = ("session", "admin", "public")
CORE_EVENTS = {
    "app.ready", "theme.changed", "identity.opened", "identity.updated",
    "module.added", "module.removed", "module.settings-changed",
    "task.created", "task.updated", "task.completed", "search.query",
}
CORE_SERVICE_NAMES = {"db", "auth", "events", "storage"}

_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS plugin_state (
    plugin_id TEXT PRIMARY KEY,
    enabled INTEGER NOT NULL DEFAULT 1,
    installed_version TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'inactive',
    last_error TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS plugin_migrations (
    plugin_id TEXT NOT NULL,
    version TEXT NOT NULL,
    applied_at TEXT NOT NULL,
    PRIMARY KEY (plugin_id, version)
);
CREATE TABLE IF NOT EXISTS plugin_config (
    plugin_id TEXT NOT NULL,
    scope TEXT NOT NULL CHECK (scope IN ('plugin', 'user', 'instance')),
    owner_id TEXT NOT NULL DEFAULT '',
    key TEXT NOT NULL,
    value_json TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (plugin_id, scope, owner_id, key)
);
"""


def utc_now() -> str:
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def ensure_schema(conn: sqlite3.Connection) -> None:
    """Create the host-owned tables in a workspace database."""
    conn.executescript(_SCHEMA_SQL)


class PluginHttpError(Exception):
    status = 500
    message = "插件请求失败。"

    def __init__(self, status: int, message: str):
        super().__init__(message)
        self.status = int(status)
        self.message = str(message)


class PluginHttpResponse:
    """Explicit response object a backend plugin may return."""

    def __init__(self, body: Any = None, status: int = 200, *,
                 headers: dict[str, str] | None = None,
                 content_type: str = "application/json"):
        self.body = body
        self.status = int(status)
        self.headers = dict(headers or {})
        self.content_type = content_type


@dataclass
class PluginRequest:
    plugin_id: str
    method: str
    path: str
    params: dict[str, str] = field(default_factory=dict)
    query: dict[str, str] = field(default_factory=dict)
    headers: dict[str, str] = field(default_factory=dict)
    body: Any = None
    user: dict | None = None

    @property
    def path_params(self) -> dict[str, str]:
        return self.params

    def json(self) -> Any:
        return self.body if self.body is not None else {}

    def get_json(self) -> Any:
        return self.json()


@dataclass
class _PluginRecord:
    id: str
    manifest: dict
    directory: Path
    server_path: Path | None
    status: str = "inactive"
    enabled: bool = True
    error: str = ""
    installed_version: str = ""
    ctx: "PluginContext | None" = None
    module: Any = None
    routes: list["_RouteRecord"] = field(default_factory=list)
    declared_routes: list[dict] = field(default_factory=list)
    provides: set[str] = field(default_factory=set)


@dataclass
class _RouteRecord:
    plugin_id: str
    method: str
    path: str
    auth: str
    handler: Callable
    segments: tuple[str, ...]
    param_names: set[str]


# ------------------------------------------------------------------ helpers
def _parse_version(value: str) -> tuple[int, int, int]:
    text = str(value or "").strip().lstrip("v")
    match = re.match(r"^(\d+)(?:\.(\d+))?(?:\.(\d+))?", text)
    if not match:
        return (0, 0, 0)
    return tuple(int(part or 0) for part in match.groups())


def _satisfies(version: str, constraint: str | None) -> bool:
    constraint = str(constraint or "").strip()
    if not constraint:
        return True
    current = _parse_version(version)
    parts = [p for p in re.split(r"[\s,]+", constraint) if p]
    for part in parts:
        match = re.match(r"^(>=|<=|==|!=|>|<|=|\^|~)?\s*(\d+(?:\.\d+){0,2})$", part)
        if not match:
            continue
        op = match.group(1) or "=="
        target = _parse_version(match.group(2))
        if op in ("=", "==") and current != target:
            return False
        if op == "!=" and current == target:
            return False
        if op == ">=" and current < target:
            return False
        if op == "<=" and current > target:
            return False
        if op == ">" and current <= target:
            return False
        if op == "<" and current >= target:
            return False
        if op == "^" and not (current >= target and current[0] == target[0]):
            return False
        if op == "~" and not (current >= target and current[:2] == target[:2]):
            return False
    return True


def _parse_plugin_dependency(raw: str) -> tuple[str, str]:
    text = str(raw or "").strip()
    if "@" in text:
        pid, constraint = text.split("@", 1)
        return pid.strip(), constraint.strip()
    return text, ""


def _normalize_route_path(path: Any) -> str:
    if not isinstance(path, str):
        raise ValueError("路由路径必须是字符串")
    path = path.strip()
    if not path.startswith("/") or len(path) > 240 or "?" in path or "#" in path or "\\" in path:
        raise ValueError(f"非法路由路径: {path!r}")
    if "//" in path or ".." in path.split("/"):
        raise ValueError(f"非法路由路径: {path!r}")
    body = path.strip("/")
    if not body:
        return "/"
    segments = body.split("/")
    names = set()
    normalized = []
    for segment in segments:
        if re.fullmatch(r"\{[A-Za-z_][A-Za-z0-9_]*\}", segment):
            name = segment[1:-1]
            if name in names:
                raise ValueError(f"路由参数重复: {name}")
            names.add(name)
            normalized.append(segment)
        elif re.fullmatch(r"[A-Za-z0-9._~-]+", segment):
            normalized.append(segment)
        else:
            raise ValueError(f"非法路由段: {segment!r}")
    return "/" + "/".join(normalized)


def _route_segments(path: str) -> tuple[str, ...]:
    body = path.strip("/")
    return tuple(body.split("/")) if body else ()


def _path_matches(template_segments: tuple[str, ...], request_segments: tuple[str, ...]) -> dict[str, str] | None:
    if len(template_segments) != len(request_segments):
        return None
    params: dict[str, str] = {}
    for expected, actual in zip(template_segments, request_segments):
        if expected.startswith("{") and expected.endswith("}"):
            if not actual:
                return None
            params[expected[1:-1]] = actual
        elif expected != actual:
            return None
    return params


class _BackHandle:
    version = PROTOCOL

    def __init__(self, ctx: "PluginContext", host: "BackPluginHost", allowed: set[str]):
        self._ctx = ctx
        self._host = host
        self._allowed = allowed

    def get(self, name: str):
        if name not in self._allowed:
            return None
        return self._ctx._resolve_service(name)


class _DBService:
    def __init__(self, host: "BackPluginHost"):
        self._host = host

    def connect(self):
        return self._host._db_connect()

    def query(self, sql: str, params: tuple | list = ()) -> list:
        with self.connect() as conn:
            rows = conn.execute(sql, params).fetchall()
        result = []
        for row in rows:
            try:
                result.append(dict(row))
            except (TypeError, ValueError):
                result.append(tuple(row))
        return result

    def execute(self, sql: str, params: tuple | list = ()) -> int:
        with self.connect() as conn:
            cursor = conn.execute(sql, params)
            conn.commit()
            return int(cursor.rowcount)


class _AuthService:
    def __init__(self, host: "BackPluginHost"):
        self._host = host

    def current_user(self) -> dict | None:
        user = getattr(self._host._local, "user", None)
        return dict(user) if isinstance(user, dict) else None

    def require_user(self) -> dict:
        user = self.current_user()
        if not user:
            raise PluginHttpError(401, "请先登录。")
        return user


class _StorageService:
    def __init__(self, host: "BackPluginHost", plugin_id: str):
        self._host = host
        self._plugin_id = plugin_id

    @property
    def root(self) -> Path:
        return self._host.storage_dir(self._plugin_id)

    def ensure(self) -> Path:
        root = self.root
        root.mkdir(parents=True, exist_ok=True, mode=0o700)
        return root

    def path(self, *parts: str) -> Path:
        root = self.ensure().resolve()
        target = root.joinpath(*[str(part) for part in parts]).resolve()
        if not target.is_relative_to(root):
            raise ValueError("存储路径越界")
        target.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
        return target


class _EventsService:
    def __init__(self, host: "BackPluginHost", ctx: "PluginContext"):
        self._host = host
        self._ctx = ctx

    def on(self, event: str, handler: Callable):
        return self._ctx.on(event, handler)

    def emit(self, event: str, payload: Any = None):
        return self._ctx.emit(event, payload)


class _ConfigAPI:
    def __init__(self, host: "BackPluginHost", plugin_id: str):
        self._host = host
        self._plugin_id = plugin_id

    def _owner(self, scope: str, owner: str | None) -> str:
        if scope not in ("plugin", "user", "instance"):
            raise ValueError("非法配置作用域")
        if scope == "plugin":
            return ""
        if owner is not None and str(owner).strip():
            return str(owner).strip()[:160]
        if scope == "user":
            user = getattr(self._host._local, "user", None)
            if isinstance(user, dict) and user.get("id") is not None:
                return str(user.get("id"))
            if isinstance(user, dict) and user.get("username"):
                return str(user.get("username"))
            return "anonymous"
        return ""

    @staticmethod
    def _validate_key(key: Any) -> str:
        if not isinstance(key, str) or not re.fullmatch(r"[A-Za-z0-9._-]{1,100}", key):
            raise ValueError("非法配置键")
        return key

    def get(self, key: str, default: Any = None, *, scope: str = "plugin", owner: str | None = None):
        key = self._validate_key(key)
        owner_id = self._owner(scope, owner)
        with self._host._db_connect() as conn:
            row = conn.execute(
                "SELECT value_json FROM plugin_config WHERE plugin_id=? AND scope=? AND owner_id=? AND key=?",
                (self._plugin_id, scope, owner_id, key),
            ).fetchone()
        if row is None:
            return default
        try:
            return json.loads(row[0])
        except (TypeError, ValueError):
            return default

    def set(self, key: str, value: Any, *, scope: str = "plugin", owner: str | None = None):
        key = self._validate_key(key)
        owner_id = self._owner(scope, owner)
        encoded = json.dumps(value, ensure_ascii=False)
        with self._host._db_connect() as conn:
            conn.execute(
                "INSERT INTO plugin_config(plugin_id,scope,owner_id,key,value_json,updated_at) "
                "VALUES(?,?,?,?,?,?) ON CONFLICT(plugin_id,scope,owner_id,key) "
                "DO UPDATE SET value_json=excluded.value_json, updated_at=excluded.updated_at",
                (self._plugin_id, scope, owner_id, key, encoded, utc_now()),
            )
            conn.commit()
        return value

    def delete(self, key: str, *, scope: str = "plugin", owner: str | None = None) -> bool:
        key = self._validate_key(key)
        owner_id = self._owner(scope, owner)
        with self._host._db_connect() as conn:
            cursor = conn.execute(
                "DELETE FROM plugin_config WHERE plugin_id=? AND scope=? AND owner_id=? AND key=?",
                (self._plugin_id, scope, owner_id, key),
            )
            conn.commit()
            return cursor.rowcount > 0

    def all(self, *, scope: str = "plugin", owner: str | None = None) -> dict:
        owner_id = self._owner(scope, owner)
        with self._host._db_connect() as conn:
            rows = conn.execute(
                "SELECT key,value_json FROM plugin_config WHERE plugin_id=? AND scope=? AND owner_id=?",
                (self._plugin_id, scope, owner_id),
            ).fetchall()
        result = {}
        for key, value_json in rows:
            try:
                result[key] = json.loads(value_json)
            except (TypeError, ValueError):
                continue
        return result


class PluginContext:
    """Isolated context handed to one backend plugin."""

    def __init__(self, host: "BackPluginHost", record: _PluginRecord, allowed_services: set[str]):
        self._host = host
        self._record = record
        self.id = record.id
        self.protocol = PROTOCOL
        self._allowed_services = set(allowed_services)
        self._cleanup: list[Callable] = []
        self._disposed = False
        self.back = _BackHandle(self, host, self._allowed_services)
        self.config = _ConfigAPI(host, record.id)

    def _resolve_service(self, name: str):
        return self._host.resolve_service(name, self)

    def provide(self, name: str, api: Any):
        if not isinstance(name, str) or not re.fullmatch(r"[a-z][a-z0-9._-]{0,63}", name):
            raise ValueError("非法服务名")
        if name in CORE_SERVICE_NAMES:
            raise ValueError(f"核心服务不可覆盖: {name}")
        self._host.provide_service(self, name, api)
        return lambda: self._host.unprovide_service(self, name, api)

    def inject(self, name: str):
        return self.back.get(name)

    def route(self, *args, **kwargs):
        """Register a route handler.

        Supported forms:
          ctx.route("GET", "/path", handler)
          @ctx.route("GET", "/path")
          ctx.route("/path", handler, methods=["GET"])   # default GET
        """
        methods: list[str] = []
        path: str | None = None
        handler: Callable | None = None
        if len(args) == 3:
            method, path, handler = args
            methods = [str(method).upper()]
        elif len(args) == 2:
            if isinstance(args[0], str) and args[0].upper() in METHODS:
                return self._route_decorator(args[0].upper(), args[1])
            path, handler = args
            raw_methods = kwargs.get("methods", kwargs.get("method", "GET"))
            methods = [str(m).upper() for m in (raw_methods if isinstance(raw_methods, (list, tuple, set)) else [raw_methods])]
        elif len(args) == 1 and isinstance(args[0], str):
            path = args[0]
            raw_methods = kwargs.get("methods", kwargs.get("method", "GET"))
            methods = [str(m).upper() for m in (raw_methods if isinstance(raw_methods, (list, tuple, set)) else [raw_methods])]
            return self._route_decorator(methods, path)
        else:
            raise TypeError("ctx.route 需要 (method, path, handler)")

        if handler is None:
            return self._route_decorator(methods, str(path))
        for method in methods:
            self._host.register_route(self, method, str(path), handler)
        return handler

    def _route_decorator(self, methods, path):
        if isinstance(methods, str):
            methods = [methods]
        def decorator(fn: Callable):
            for method in methods:
                self._host.register_route(self, str(method).upper(), str(path), fn)
            return fn
        return decorator

    def on(self, event: str, handler: Callable):
        return self._host.add_listener(self, event, handler)

    def emit(self, event: str, payload: Any = None):
        return self._host.emit_event(self, event, payload)

    def onCleanup(self, fn: Callable):
        if callable(fn):
            self._cleanup.append(fn)
        return self

    def log(self, message: Any):
        print(f"[back:{self.id}] {message}", flush=True)

    def _dispose(self):
        if self._disposed:
            return
        self._disposed = True
        for fn in reversed(self._cleanup):
            try:
                fn()
            except Exception:
                traceback.print_exc()
        self._cleanup.clear()


class BackPluginHost:
    def __init__(self, modules_dir: Path | str, db_connect: Callable, *,
                 workspace_dir: Callable[[], Path] | None = None,
                 valid_origin: Callable | None = None):
        self.modules_dir = Path(modules_dir)
        self._db_connect = db_connect
        self._workspace_dir = workspace_dir
        self._valid_origin = valid_origin
        self.plugins: dict[str, _PluginRecord] = {}
        self.routes: list[_RouteRecord] = []
        self._provided_services: dict[str, tuple[str, Any]] = {}
        self._event_listeners: dict[str, list[tuple[str, Callable]]] = {}
        self._lock = threading.RLock()
        self._local = threading.local()
        self._started = False
        self._base_db = _DBService(self)
        self._base_auth = _AuthService(self)

    # ------------------------------------------------------------ services
    def _available_service_names(self) -> set[str]:
        return set(CORE_SERVICE_NAMES) | set(self._provided_services)

    def resolve_service(self, name: str, ctx: PluginContext):
        if name == "db":
            return self._base_db
        if name == "auth":
            return self._base_auth
        if name == "events":
            return _EventsService(self, ctx)
        if name == "storage":
            return _StorageService(self, ctx.id)
        entry = self._provided_services.get(name)
        return entry[1] if entry else None

    def provide_service(self, ctx: PluginContext, name: str, api: Any):
        with self._lock:
            self._provided_services[name] = (ctx.id, api)
            ctx._record.provides.add(name)

    def unprovide_service(self, ctx: PluginContext, name: str, api: Any):
        with self._lock:
            entry = self._provided_services.get(name)
            if entry and entry[0] == ctx.id and entry[1] is api:
                self._provided_services.pop(name, None)
            ctx._record.provides.discard(name)

    def storage_dir(self, plugin_id: str) -> Path:
        base = self._workspace_dir() if callable(self._workspace_dir) else Path.cwd()
        return Path(base) / "plugin-data" / plugin_id

    def _user(self) -> dict | None:
        user = getattr(self._local, "user", None)
        return dict(user) if isinstance(user, dict) else None

    # ------------------------------------------------------------- events
    def _validate_event_name(self, event: Any) -> str:
        if not isinstance(event, str) or not re.fullmatch(r"[A-Za-z0-9][A-Za-z0-9._-]{0,80}", event):
            raise ValueError(f"非法事件名: {event!r}")
        return event

    def add_listener(self, ctx: PluginContext, event: str, handler: Callable):
        event = self._validate_event_name(event)
        if not callable(handler):
            raise TypeError("事件处理器必须是函数")
        if not event.startswith(ctx.id + ".") and event not in CORE_EVENTS:
            declared = (ctx._record.manifest.get("events") or {}).get("listens")
            if isinstance(declared, list) and event not in declared:
                raise ValueError(f"插件未声明监听事件: {event}")
        with self._lock:
            self._event_listeners.setdefault(event, []).append((ctx.id, handler))

        def off():
            with self._lock:
                items = self._event_listeners.get(event)
                if not items:
                    return
                self._event_listeners[event] = [
                    item for item in items if not (item[0] == ctx.id and item[1] is handler)
                ]
                if not self._event_listeners[event]:
                    self._event_listeners.pop(event, None)
        ctx.onCleanup(off)
        return off

    def emit_event(self, ctx: PluginContext, event: str, payload: Any = None):
        event = self._validate_event_name(event)
        if event not in CORE_EVENTS and not event.startswith(ctx.id + "."):
            raise ValueError("插件自定义事件必须带插件命名空间")
        declared = (ctx._record.manifest.get("events") or {}).get("emits")
        if isinstance(declared, list) and declared and event not in declared:
            raise ValueError(f"插件未声明事件: {event}")
        return self.deliver_event(event, payload)

    def deliver_event(self, event: str, payload: Any = None) -> int:
        with self._lock:
            listeners = list(self._event_listeners.get(event, []))
        delivered = 0
        for plugin_id, handler in listeners:
            try:
                handler(payload)
                delivered += 1
            except Exception:
                print(f"[back:{plugin_id}] event {event} failed", flush=True)
                traceback.print_exc()
        return delivered

    # -------------------------------------------------------------- routes
    def _declared_routes(self, manifest: dict) -> list[dict]:
        contributes = manifest.get("contributes") if isinstance(manifest.get("contributes"), dict) else {}
        raw_routes = contributes.get("routes")
        if not isinstance(raw_routes, list):
            return []
        routes = []
        for raw in raw_routes:
            if not isinstance(raw, dict):
                raise ValueError("contributes.routes 项必须是对象")
            method = str(raw.get("method", "GET")).upper()
            if method not in METHODS:
                raise ValueError(f"不支持的路由方法: {method}")
            path = _normalize_route_path(raw.get("path"))
            auth = str(raw.get("auth", "session")).lower()
            if auth not in AUTH_MODES:
                raise ValueError(f"不支持的路由鉴权方式: {auth}")
            routes.append({"method": method, "path": path, "auth": auth})
        return routes

    def register_route(self, ctx: PluginContext, method: str, path: str, handler: Callable):
        method = str(method).upper()
        if method not in METHODS:
            raise ValueError(f"不支持的路由方法: {method}")
        if not callable(handler):
            raise TypeError("路由处理器必须是函数")
        normalized = _normalize_route_path(path)
        auth = "session"
        matched_declared = False
        for declared in ctx._record.declared_routes:
            if declared["method"] == method and declared["path"] == normalized:
                auth = declared["auth"]
                matched_declared = True
                break
        if not matched_declared and ctx._record.declared_routes:
            # An undeclared route is refused when the plugin publishes a route table.
            raise ValueError(f"路由未在 contributes.routes 中声明: {method} {normalized}")
        record = _RouteRecord(
            plugin_id=ctx.id, method=method, path=normalized, auth=auth,
            handler=handler, segments=_route_segments(normalized),
            param_names={s[1:-1] for s in _route_segments(normalized) if s.startswith("{")},
        )
        with self._lock:
            ctx._record.routes.append(record)
            self.routes.append(record)

        def cleanup():
            with self._lock:
                if record in ctx._record.routes:
                    ctx._record.routes.remove(record)
                if record in self.routes:
                    self.routes.remove(record)
        ctx.onCleanup(cleanup)
        return handler

    # ------------------------------------------------------------ discovery
    def _discover(self) -> list[_PluginRecord]:
        records: dict[str, _PluginRecord] = {}
        if not self.modules_dir.is_dir():
            return []
        for manifest_path in sorted(self.modules_dir.glob("*/manifest.json")):
            try:
                manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
            except (OSError, ValueError, TypeError, json.JSONDecodeError):
                continue
            if not isinstance(manifest, dict):
                continue
            if str(manifest.get("protocol", "")) != PROTOCOL:
                continue
            plugin_id = str(manifest.get("id", ""))
            if plugin_id != manifest_path.parent.name or not PLUGIN_ID_RE.fullmatch(plugin_id):
                continue
            directory = manifest_path.parent.resolve()
            server_path = directory / "server.py"
            if server_path.exists() and (not server_path.is_file() or server_path.parent != directory):
                server_path = None
            record = _PluginRecord(
                id=plugin_id, manifest=manifest, directory=directory,
                server_path=server_path if server_path and server_path.is_file() else None,
            )
            try:
                if not str(manifest.get("name", "")).strip():
                    raise ValueError("manifest 缺少 name")
                if not str(manifest.get("version", "")).strip():
                    raise ValueError("manifest 缺少 version")
                api_version = int(manifest.get("api_version", 0))
                if api_version != 3:
                    raise ValueError("manifest api_version 必须为 3")
                inject = manifest.get("inject")
                if inject is not None and not isinstance(inject, dict):
                    raise ValueError("inject 必须是对象")
                record.declared_routes = self._declared_routes(manifest)
            except (ValueError, TypeError) as exc:
                record.status = "invalid"
                record.error = str(exc)
                records[plugin_id] = record
                continue
            records[plugin_id] = record
        return list(records.values())

    def _dependencies(self, record: _PluginRecord) -> list[tuple[str, str]]:
        inject = record.manifest.get("inject") if isinstance(record.manifest.get("inject"), dict) else {}
        raw = inject.get("plugins") if isinstance(inject.get("plugins"), list) else []
        return [_parse_plugin_dependency(item) for item in raw if isinstance(item, str) and item.strip()]

    def _sort_records(self, records: list[_PluginRecord]) -> list[_PluginRecord]:
        by_id = {rec.id: rec for rec in records}
        ordered: list[_PluginRecord] = []
        visiting: set[str] = set()
        done: set[str] = set()

        def visit(rec: _PluginRecord):
            if rec.id in done:
                return
            if rec.id in visiting:
                rec.status = "invalid"
                rec.error = "插件依赖存在环"
                done.add(rec.id)
                ordered.append(rec)
                return
            visiting.add(rec.id)
            for dep_id, _constraint in self._dependencies(rec):
                dep = by_id.get(dep_id)
                if dep is not None:
                    visit(dep)
            visiting.discard(rec.id)
            if rec.id not in done:
                done.add(rec.id)
                ordered.append(rec)

        for rec in sorted(records, key=lambda r: r.id):
            visit(rec)
        return ordered

    # ---------------------------------------------------------------- load
    def _load_module(self, record: _PluginRecord):
        if record.server_path is None:
            return None
        name = f"back_plugin_{record.id}_{abs(hash(str(record.server_path)))}"
        spec = importlib.util.spec_from_file_location(name, record.server_path)
        if spec is None or spec.loader is None:
            raise ImportError("无法加载 server.py")
        module = importlib.util.module_from_spec(spec)
        sys.modules[name] = module
        try:
            spec.loader.exec_module(module)
        except Exception:
            sys.modules.pop(name, None)
            raise
        return module

    def _state_row(self, conn: sqlite3.Connection, plugin_id: str):
        return conn.execute(
            "SELECT enabled,installed_version,status,last_error FROM plugin_state WHERE plugin_id=?",
            (plugin_id,),
        ).fetchone()

    def _save_state(self, conn: sqlite3.Connection, plugin_id: str, *, enabled: bool,
                    installed_version: str, status: str, last_error: str = ""):
        conn.execute(
            "INSERT INTO plugin_state(plugin_id,enabled,installed_version,status,last_error,updated_at) "
            "VALUES(?,?,?,?,?,?) ON CONFLICT(plugin_id) DO UPDATE SET "
            "enabled=excluded.enabled,installed_version=excluded.installed_version,"
            "status=excluded.status,last_error=excluded.last_error,updated_at=excluded.updated_at",
            (plugin_id, 1 if enabled else 0, installed_version, status, last_error[:500], utc_now()),
        )

    def _migration_applied(self, conn: sqlite3.Connection, plugin_id: str, version: str) -> bool:
        row = conn.execute(
            "SELECT 1 FROM plugin_migrations WHERE plugin_id=? AND version=?",
            (plugin_id, version),
        ).fetchone()
        return row is not None

    def _record_migration(self, conn: sqlite3.Connection, plugin_id: str, version: str):
        conn.execute(
            "INSERT OR IGNORE INTO plugin_migrations(plugin_id,version,applied_at) VALUES(?,?,?)",
            (plugin_id, version, utc_now()),
        )

    @contextlib.contextmanager
    def _savepoint(self, conn: sqlite3.Connection, name: str):
        conn.execute(f"SAVEPOINT {name}")
        try:
            yield
        except Exception:
            conn.execute(f"ROLLBACK TO {name}")
            conn.execute(f"RELEASE {name}")
            raise
        else:
            conn.execute(f"RELEASE {name}")

    def _workspace_sync_plugin(self, record: _PluginRecord, ctx: PluginContext, conn: sqlite3.Connection,
                               *, call_register: bool) -> None:
        version = str(record.manifest.get("version", "0.0.0"))[:40]
        state = self._state_row(conn, record.id)
        if state is not None and not int(state[0]):
            record.enabled = False
            record.status = "disabled"
            record.error = ""
            record.installed_version = str(state[1] or "")
            return
        record.enabled = True
        old_version = str(state[1] or "") if state is not None else ""
        module = record.module if record.module is not None else None
        migrate = getattr(module, "migrate", None) if module is not None else None
        install = getattr(module, "install", None) if module is not None else None
        upgrade = getattr(module, "upgrade", None) if module is not None else None
        register = getattr(module, "register", None) if module is not None else None

        if callable(migrate) and not self._migration_applied(conn, record.id, version):
            with self._savepoint(conn, "back_migrate"):
                migrate(ctx, conn)
                self._record_migration(conn, record.id, version)
        if not old_version:
            if callable(install):
                with self._savepoint(conn, "back_install"):
                    install(ctx)
        elif old_version != version:
            if callable(upgrade):
                with self._savepoint(conn, "back_upgrade"):
                    upgrade(ctx, old_version)

        if call_register:
            if callable(register):
                with self._savepoint(conn, "back_register"):
                    result = register(ctx)
                    if callable(result):
                        ctx.onCleanup(result)
            if record.declared_routes:
                if module is None:
                    raise RuntimeError("声明了路由但缺少 server.py")
                fallback = getattr(module, "handle", None)
                registered = {(route.method, route.path) for route in record.routes}
                for declared in record.declared_routes:
                    key = (declared["method"], declared["path"])
                    if key in registered:
                        continue
                    if not callable(fallback):
                        raise RuntimeError(f"路由缺少处理函数: {declared['method']} {declared['path']}")
                    self.register_route(ctx, declared["method"], declared["path"], fallback)
        self._save_state(
            conn, record.id, enabled=True, installed_version=version,
            status="active", last_error="",
        )
        record.installed_version = version
        record.status = "active"
        record.error = ""

    def start(self) -> "BackPluginHost":
        with self._lock:
            if self._started:
                return self
            self._started = True
            self.routes.clear()
            self._event_listeners.clear()
            self._provided_services.clear()
            for old in self.plugins.values():
                if old.ctx is not None:
                    old.ctx._dispose()
            self.plugins = {}
            discovered = self._discover()
            with self._db_connect() as conn:
                ensure_schema(conn)
                conn.commit()
            ordered = self._sort_records(discovered)
            for record in ordered:
                self.plugins[record.id] = record
                if record.status == "invalid":
                    continue
                self._activate_plugin(record)
            return self

    def _activate_plugin(self, record: _PluginRecord):
        if record.status == "invalid":
            return
        with self._db_connect() as conn:
            ensure_schema(conn)
            state = self._state_row(conn, record.id)
        if state is not None and not int(state[0]):
            record.enabled = False
            record.status = "disabled"
            record.error = ""
            record.installed_version = str(state[1] or "")
            return
        # Check plugin dependencies first.
        for dep_id, constraint in self._dependencies(record):
            dep = self.plugins.get(dep_id)
            dep_version = str((dep.manifest if dep else {}).get("version", "0"))
            if dep is None or not _satisfies(dep_version, constraint):
                record.status = "inactive"
                record.error = f"缺少依赖插件: {dep_id}{'@' + constraint if constraint else ''}"
                self._mark_error_state(record)
                return
            if dep.status != "active":
                record.status = "inactive"
                record.error = f"依赖插件未激活: {dep_id}"
                self._mark_error_state(record)
                return
        inject = record.manifest.get("inject") if isinstance(record.manifest.get("inject"), dict) else {}
        required = inject.get("services") if isinstance(inject.get("services"), list) else []
        optional = inject.get("optional") if isinstance(inject.get("optional"), list) else []
        optional = [s for s in optional if isinstance(s, str)]
        required = [s for s in required if isinstance(s, str)]
        available = self._available_service_names()
        missing = [name for name in required if name not in available]
        if missing:
            record.status = "inactive"
            record.error = "缺少依赖服务: " + ", ".join(missing)
            self._mark_error_state(record)
            return
        try:
            module = self._load_module(record)
            record.module = module
            allowed = set(required) | set(optional)
            ctx = PluginContext(self, record, allowed)
            record.ctx = ctx
            with self._db_connect() as conn:
                self._workspace_sync_plugin(record, ctx, conn, call_register=True)
                conn.commit()
        except Exception as exc:
            traceback.print_exc()
            if record.ctx is not None:
                record.ctx._dispose()
                record.ctx = None
            record.routes.clear()
            record.status = "inactive"
            record.error = str(exc)[:500] or type(exc).__name__
            self._mark_error_state(record)

    def _mark_error_state(self, record: _PluginRecord):
        try:
            with self._db_connect() as conn:
                ensure_schema(conn)
                state = self._state_row(conn, record.id)
                enabled = bool(state[0]) if state is not None else True
                installed = str(state[1] or "") if state is not None else ""
                self._save_state(conn, record.id, enabled=enabled, installed_version=installed,
                                 status=record.status, last_error=record.error)
                conn.commit()
        except Exception:
            pass

    def on_workspace_ready(self, conn: sqlite3.Connection) -> None:
        """Run backend migrations/install hooks for a newly created workspace DB."""
        if not self._started:
            return
        with self._lock:
            try:
                ensure_schema(conn)
            except Exception:
                return
            for record in self.plugins.values():
                if record.status not in ("active",) or record.ctx is None:
                    continue
                try:
                    ctx = record.ctx
                    with self._savepoint(conn, "back_ws_sync"):
                        self._workspace_sync_plugin(record, ctx, conn, call_register=False)
                except Exception:
                    print(f"[back:{record.id}] workspace migration failed", flush=True)
                    traceback.print_exc()

    def shutdown(self) -> None:
        with self._lock:
            for record in self.plugins.values():
                self._dispose_record(record)
            self.routes.clear()
            self._event_listeners.clear()
            self._provided_services.clear()
            self._started = False

    def _dispose_record(self, record: _PluginRecord) -> None:
        """Dispose one plugin instance while keeping discovery metadata intact."""
        if record.ctx is not None:
            try:
                dispose = getattr(record.module, "dispose", None) if record.module is not None else None
                if callable(dispose):
                    dispose(record.ctx)
            except Exception:
                traceback.print_exc()
            try:
                record.ctx._dispose()
            except Exception:
                traceback.print_exc()
            record.ctx = None
        record.module = None
        record.routes.clear()
        self.routes = [route for route in self.routes if route.plugin_id != record.id]

    def _describe_record(self, record: _PluginRecord) -> dict:
        manifest = record.manifest
        inject = manifest.get("inject") if isinstance(manifest.get("inject"), dict) else {}
        return {
            "protocol": PROTOCOL,
            "id": record.id,
            "name": str(manifest.get("name", record.id)),
            "version": str(manifest.get("version", "0.0.0")),
            "description": str(manifest.get("description", "")),
            "icon": str(manifest.get("icon", "")),
            "api_version": int(manifest.get("api_version", 3) or 3),
            "status": record.status,
            "enabled": bool(record.enabled),
            "error": record.error,
            "installed_version": record.installed_version,
            "has_server": record.server_path is not None,
            "services": {
                "required": [s for s in inject.get("services", []) if isinstance(s, str)] if isinstance(inject, dict) else [],
                "optional": [s for s in inject.get("optional", []) if isinstance(s, str)] if isinstance(inject, dict) else [],
                "provided": sorted(record.provides),
            },
            "plugins": [dep_id for dep_id, _ in self._dependencies(record)],
            "routes": [{"method": route.method, "path": route.path, "auth": route.auth}
                       for route in record.routes],
            "contributes": manifest.get("contributes", {}),
        }

    # --------------------------------------------------------------- config
    def list_configs(self, plugin_id: str, *, scope: str, owner: str | None = None) -> dict:
        record = self.plugins.get(plugin_id)
        if record is None:
            raise PluginHttpError(404, "插件不存在。")
        return _ConfigAPI(self, plugin_id).all(scope=scope, owner=owner)

    def set_config(self, plugin_id: str, key: str, value: Any, *, scope: str, owner: str | None = None):
        record = self.plugins.get(plugin_id)
        if record is None:
            raise PluginHttpError(404, "插件不存在。")
        return _ConfigAPI(self, plugin_id).set(key, value, scope=scope, owner=owner)

    def _allowed_manage(self, plugin_id: str, *, enabled: bool) -> bool:
        record = self.plugins.get(plugin_id)
        return bool(record is not None and record.status != "invalid" and isinstance(enabled, bool))

    # -------------------------------------------------------------- dispatch
    def describe(self) -> list[dict]:
        with self._lock:
            return [self._describe_record(record)
                    for record in sorted(self.plugins.values(), key=lambda item: item.id)]

    def describe_plugin(self, plugin_id: str) -> dict:
        with self._lock:
            record = self.plugins.get(plugin_id)
            if record is None:
                raise PluginHttpError(404, "插件不存在。")
            return self._describe_record(record)

    def set_enabled(self, plugin_id: str, enabled: bool) -> dict:
        """Enable or disable one backend plugin and persist the choice."""
        if not isinstance(enabled, bool):
            raise PluginHttpError(400, "enabled 必须是布尔值。")
        with self._lock:
            record = self.plugins.get(plugin_id)
            if record is None:
                raise PluginHttpError(404, "插件不存在。")
            if record.status == "invalid":
                raise PluginHttpError(409, "插件配置无效，无法启用。")
            if enabled:
                if record.enabled and record.status == "active":
                    return self._describe_record(record)
                record.enabled = True
                record.status = "inactive"
                record.error = ""
                with self._db_connect() as conn:
                    ensure_schema(conn)
                    state = self._state_row(conn, plugin_id)
                    installed = str(state[1] or "") if state is not None else str(record.installed_version or "")
                    self._save_state(conn, plugin_id, enabled=True, installed_version=installed,
                                     status="inactive", last_error="")
                    conn.commit()
                self._activate_plugin(record)
                return self._describe_record(record)

            if not record.enabled and record.status == "disabled":
                return self._describe_record(record)
            dependents = [
                other.id for other in self.plugins.values()
                if other.id != plugin_id and other.status == "active"
                and any(dep_id == plugin_id for dep_id, _ in self._dependencies(other))
            ]
            if dependents:
                raise PluginHttpError(409, "被其他插件依赖: " + "、".join(sorted(dependents)))
            self._dispose_record(record)
            record.enabled = False
            record.status = "disabled"
            record.error = ""
            with self._db_connect() as conn:
                ensure_schema(conn)
                state = self._state_row(conn, plugin_id)
                installed = str(state[1] or "") if state is not None else ""
                if not installed:
                    installed = str(record.manifest.get("version", "0.0.0"))[:40]
                self._save_state(conn, plugin_id, enabled=False, installed_version=installed,
                                 status="disabled", last_error="")
                conn.commit()
            return self._describe_record(record)

    def reload_plugin(self, plugin_id: str) -> dict:
        """Dispose and activate a plugin again without resetting install state."""
        with self._lock:
            record = self.plugins.get(plugin_id)
            if record is None:
                raise PluginHttpError(404, "插件不存在。")
            if record.status == "invalid":
                raise PluginHttpError(409, "插件配置无效，无法重新加载。")
            if not record.enabled or record.status == "disabled":
                raise PluginHttpError(409, "插件已停用，启用后才能重新加载。")
            self._dispose_record(record)
            record.status = "inactive"
            record.error = ""
            self._activate_plugin(record)
            return self._describe_record(record)

    def find_route(self, plugin_id: str, method: str, subpath: str):
        with self._lock:
            record = self.plugins.get(plugin_id)
            if record is None:
                raise PluginHttpError(404, "插件不存在。")
            if record.status == "disabled" or not record.enabled:
                raise PluginHttpError(503, "插件已停用。")
            if record.status != "active":
                raise PluginHttpError(503, "插件未激活: " + (record.error or record.status))
            segments = tuple(urllib.parse.unquote(seg) for seg in _route_segments(subpath))
            normalized_method = str(method or "GET").upper()
            path_matched: list[_RouteRecord] = []
            for route in record.routes:
                params = _path_matches(route.segments, segments)
                if params is None:
                    continue
                path_matched.append(route)
                if route.method == normalized_method:
                    return record, route, params
            if path_matched:
                allowed = sorted({route.method for route in path_matched})
                raise PluginHttpError(405, "Method not allowed. 可用: " + ", ".join(allowed))
            raise PluginHttpError(404, "接口不存在。")

    def _invoke_handler(self, handler: Callable, request: PluginRequest, ctx: PluginContext):
        # 只有 signature() 自己失败时才退回单参调用；handler 内部抛出的
        # TypeError/ValueError 必须原样冒到 dispatch，否则会被单参回退伪装成「参数个数不对」。
        try:
            signature = inspect.signature(handler)
            params = [p for p in signature.parameters.values()
                      if p.kind in (inspect.Parameter.POSITIONAL_ONLY, inspect.Parameter.POSITIONAL_OR_KEYWORD)]
        except (TypeError, ValueError):
            params = []
        if len(params) >= 2:
            if params[0].name in ("ctx", "context"):
                return handler(ctx, request)
            return handler(request, ctx)
        return handler(request)

    @staticmethod
    def _coerce_response(result: Any) -> PluginHttpResponse:
        if isinstance(result, PluginHttpResponse):
            return result
        if result is None:
            return PluginHttpResponse(None, 204, content_type="text/plain")
        if isinstance(result, tuple):
            if len(result) == 2:
                status, payload = result
                headers = None
            elif len(result) == 3:
                status, payload, headers = result
            else:
                raise TypeError("元组响应必须是 (status, payload) 或 (status, payload, headers)")
            status = int(status)
            if isinstance(payload, (dict, list)):
                return PluginHttpResponse(payload, status, headers=headers, content_type="application/json")
            if isinstance(payload, str):
                return PluginHttpResponse(payload, status, headers=headers, content_type="text/plain; charset=utf-8")
            return PluginHttpResponse("" if payload is None else str(payload), status,
                                      headers=headers, content_type="text/plain; charset=utf-8")
        if isinstance(result, (dict, list)):
            return PluginHttpResponse(result, 200, content_type="application/json")
        if isinstance(result, str):
            return PluginHttpResponse(result, 200, content_type="text/plain; charset=utf-8")
        if isinstance(result, (int, float, bool)):
            return PluginHttpResponse({"value": result}, 200, content_type="application/json")
        raise TypeError(f"不支持的插件响应类型: {type(result).__name__}")

    def dispatch(self, plugin_id: str, method: str, subpath: str, *,
                 query: dict | None = None, headers: dict | None = None,
                 body: Any = None, user: dict | None = None) -> PluginHttpResponse:
        try:
            record, route, params = self.find_route(plugin_id, method, subpath)
            if route.auth in ("session", "admin") and not user:
                raise PluginHttpError(401, "请先登录。")
            if route.auth == "admin" and str((user or {}).get("role", "")) != "admin":
                raise PluginHttpError(403, "需要管理员权限。")
            request = PluginRequest(
                plugin_id=plugin_id,
                method=str(method or "GET").upper(),
                path="/" + subpath.lstrip("/") if subpath else "/",
                params=params,
                query=dict(query or {}),
                headers={str(k): str(v) for k, v in (headers or {}).items()},
                body=body,
                user=user,
            )
            previous_user = getattr(self._local, "user", None)
            self._local.user = user
            try:
                result = self._invoke_handler(route.handler, request, record.ctx)
            finally:
                self._local.user = previous_user
            return self._coerce_response(result)
        except PluginHttpError as exc:
            return PluginHttpResponse({"error": exc.message}, exc.status, content_type="application/json")
        except Exception as exc:
            traceback.print_exc()
            return PluginHttpResponse({"error": "插件处理失败。"}, 500, content_type="application/json")


# ------------------------------------------------------------ global wiring
_HOST: BackPluginHost | None = None


def configure(*, modules_dir: Path | str, db_connect: Callable,
              workspace_dir: Callable[[], Path] | None = None,
              valid_origin: Callable | None = None) -> BackPluginHost:
    global _HOST
    if _HOST is not None and _HOST._started:
        _HOST.shutdown()
    _HOST = BackPluginHost(modules_dir, db_connect, workspace_dir=workspace_dir,
                           valid_origin=valid_origin)
    return _HOST


def get_host() -> BackPluginHost | None:
    return _HOST


def start() -> BackPluginHost | None:
    if _HOST is None:
        return None
    return _HOST.start()


def shutdown() -> None:
    if _HOST is not None:
        _HOST.shutdown()


def on_workspace_ready(conn: sqlite3.Connection) -> None:
    if _HOST is not None:
        _HOST.on_workspace_ready(conn)


def _request_user(handler) -> dict | None:
    user = getattr(handler, "_auth_user", None)
    if isinstance(user, dict) and user:
        return dict(user)
    authenticated = getattr(handler, "authenticated", None)
    if callable(authenticated):
        try:
            authenticated()
        except Exception:
            return None
        user = getattr(handler, "_auth_user", None)
        if isinstance(user, dict) and user:
            return dict(user)
    return None


def _origin_allowed(handler, host: BackPluginHost, method: str) -> bool:
    if method in ("GET", "HEAD", "OPTIONS"):
        return True
    checker = host._valid_origin
    if not callable(checker):
        return True
    try:
        return bool(checker(handler))
    except Exception:
        return False


def _send_dispatch_result(handler, result: PluginHttpResponse):
    headers = dict(result.headers or {})
    if result.content_type.startswith("application/json"):
        payload = result.body if result.body is not None else {}
        handler.send_json(result.status, payload, headers or None)
        return
    if result.status == 204:
        try:
            handler.send_response(204)
            for name, value in headers.items():
                handler.send_header(name, value)
            handler.send_header("Content-Length", "0")
            handler.end_headers()
        except (BrokenPipeError, ConnectionResetError, OSError):
            pass
        return
    raw = result.body
    if isinstance(raw, (bytes, bytearray, memoryview)):
        # 二进制响应（如 HLS 的 .ts 分片）必须原样写出，不能 str() 成 "b'...'"
        body = bytes(raw)
    else:
        text = "" if raw is None else str(raw)
        body = text.encode("utf-8")
    try:
        handler.send_response(result.status)
        handler.send_header("Content-Type", result.content_type or "text/plain; charset=utf-8")
        handler.send_header("Cache-Control", headers.pop("Cache-Control", "no-store"))
        for name, value in headers.items():
            handler.send_header(name, value)
        handler.send_header("Content-Length", str(len(body)))
        handler.end_headers()
        handler.wfile.write(body)
    except (BrokenPipeError, ConnectionResetError, OSError):
        pass


def route_back_plugins(handler) -> bool:
    """HTTP hook for ``/api/plugins...``; mirrors route_control(handler)."""
    try:
        raw_path = urllib.parse.urlsplit(getattr(handler, "path", "") or "").path
    except Exception:
        return False
    if raw_path != "/api/plugins" and not raw_path.startswith("/api/plugins/"):
        return False
    host = _HOST
    if host is None:
        handler.send_error_json(503, "BACK 插件宿主未初始化。")
        return True
    if not host._started:
        try:
            host.start()
        except Exception as exc:
            print(f"[back] start failed: {exc}", flush=True)
            traceback.print_exc()
            handler.send_error_json(500, "BACK 插件宿主启动失败。")
            return True
    method = str(getattr(handler, "command", "GET") or "GET").upper()
    if not _origin_allowed(handler, host, method):
        handler.send_error_json(403, "Origin check failed.")
        return True

    if raw_path == "/api/plugins":
        if method != "GET":
            handler.send_error_json(405, "Method not allowed.")
            return True
        user = _request_user(handler)
        if not user:
            handler.send_error_json(401, "Please sign in.")
            return True
        handler.send_json(200, {
            "protocol": PROTOCOL,
            "plugins": host.describe(),
            "can_manage": str(user.get("role", "")) == "admin",
        })
        return True

    rest = raw_path[len("/api/plugins/"):]
    parts = rest.split("/", 1)
    plugin_id = urllib.parse.unquote(parts[0])
    subpath = "/" + parts[1] if len(parts) > 1 and parts[1] else "/"
    if not PLUGIN_ID_RE.fullmatch(plugin_id):
        handler.send_error_json(404, "插件不存在。")
        return True

    query = {}
    try:
        parsed_query = urllib.parse.parse_qs(urllib.parse.urlsplit(handler.path).query,
                                              keep_blank_values=True)
        query = {key: values[-1] if values else "" for key, values in parsed_query.items()}
    except Exception:
        query = {}
    body = None
    if method in ("POST", "PUT", "PATCH"):
        reader = getattr(handler, "body_json", None)
        if callable(reader):
            try:
                body = reader()
            except Exception as exc:
                handler.send_error_json(400, str(exc) or "Invalid JSON")
                return True
    user = _request_user(handler)
    if raw_path == f"/api/plugins/{plugin_id}" and method in ("PATCH", "PUT"):
        if not user:
            handler.send_error_json(401, "Please sign in.")
            return True
        if str(user.get("role", "")) != "admin":
            handler.send_error_json(403, "需要管理员权限。")
            return True
        if not isinstance(body, dict) or not isinstance(body.get("enabled"), bool):
            handler.send_error_json(400, "请求体需要 enabled 布尔值。")
            return True
        try:
            result = host.set_enabled(plugin_id, body["enabled"])
        except PluginHttpError as exc:
            handler.send_error_json(exc.status, exc.message)
            return True
        except Exception as exc:
            traceback.print_exc()
            handler.send_error_json(500, str(exc) or "插件状态更新失败。")
            return True
        handler.send_json(200, {"protocol": PROTOCOL, "plugin": result})
        return True
    if raw_path == f"/api/plugins/{plugin_id}/_reload" and method == "POST":
        if not user:
            handler.send_error_json(401, "Please sign in.")
            return True
        if str(user.get("role", "")) != "admin":
            handler.send_error_json(403, "需要管理员权限。")
            return True
        try:
            result = host.reload_plugin(plugin_id)
        except PluginHttpError as exc:
            handler.send_error_json(exc.status, exc.message)
            return True
        except Exception as exc:
            traceback.print_exc()
            handler.send_error_json(500, str(exc) or "插件重新加载失败。")
            return True
        handler.send_json(200, {"protocol": PROTOCOL, "plugin": result})
        return True
    headers = getattr(handler, "headers", None)
    header_dict = {}
    if headers is not None:
        try:
            header_dict = {str(key): str(value) for key, value in headers.items()}
        except Exception:
            header_dict = {}
    result = host.dispatch(plugin_id, method, subpath, query=query, headers=header_dict,
                           body=body, user=user)
    _send_dispatch_result(handler, result)
    return True
