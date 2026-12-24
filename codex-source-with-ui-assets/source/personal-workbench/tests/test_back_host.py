import contextlib
import json
import sqlite3
import tempfile
import unittest
from pathlib import Path

import back_host


def make_db_connect(path: Path):
    @contextlib.contextmanager
    def connect():
        conn = sqlite3.connect(str(path), timeout=8)
        conn.row_factory = sqlite3.Row
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()
    return connect


def write_plugin(root: Path, plugin_id: str, manifest: dict, server_code: str | None = None):
    directory = root / plugin_id
    directory.mkdir(parents=True, exist_ok=True)
    manifest = {"protocol": "back/3", "api_version": 3, "id": plugin_id, **manifest}
    (directory / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False), encoding="utf-8")
    if server_code is not None:
        (directory / "server.py").write_text(server_code, encoding="utf-8")
    return directory


class BackPluginHostTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.root = Path(self.tmp.name)
        self.modules = self.root / "modules"
        self.modules.mkdir()
        self.workspace = self.root / "workspace"
        self.workspace.mkdir()
        self.db_path = self.workspace / "workbench.db"
        self.db_connect = make_db_connect(self.db_path)
        self.host = back_host.BackPluginHost(self.modules, self.db_connect,
                                             workspace_dir=lambda: self.workspace,
                                             valid_origin=lambda handler: True)

    def tearDown(self):
        try:
            self.host.shutdown()
        finally:
            self.tmp.cleanup()

    def _provider_code(self, version="1.0.0"):
        return r"""
import back_host

def migrate(ctx, db):
    db.execute("CREATE TABLE IF NOT EXISTS zprovider_data(id INTEGER PRIMARY KEY, value TEXT)")
    db.execute("INSERT OR IGNORE INTO zprovider_data(id,value) VALUES(1, 'migrated')")

def install(ctx):
    ctx.config.set("install_count", int(ctx.config.get("install_count", 0)) + 1)
    ctx.config.set("installed_version", ctx.back.version)

def upgrade(ctx, from_version):
    ctx.config.set("upgraded_from", from_version)

def register(ctx):
    ctx.provide("zstore", {"value": "from-provider", "plugin": ctx.id})
    ctx.on("zprovider.ping", lambda payload: ctx.config.set("last_event", payload))
    def ping(request):
        auth = ctx.back.get("auth")
        db = ctx.back.get("db")
        return {
            "plugin": ctx.id,
            "protocol": ctx.back.version,
            "user": (request.user or {}).get("username"),
            "current_user": (auth.current_user() or {}).get("username"),
            "migrated": db.query("SELECT value FROM zprovider_data WHERE id=1")[0]["value"],
            "storage": ctx.back.get("storage") is not None,
            "optional_ai": ctx.back.get("ai"),
        }
    def public(request):
        return {"public": True}
    def echo(request):
        return {"body": request.body, "query": request.query}
    def item(request):
        return {"item_id": request.params["item_id"], "path": request.path}
    def admin(request):
        return {"admin": True}
    def config_set(request):
        scope = request.body.get("scope", "plugin")
        owner = request.body.get("owner")
        ctx.config.set(request.body["key"], request.body["value"], scope=scope, owner=owner)
        return {"key": request.body["key"], "value": ctx.config.get(request.body["key"], scope=scope, owner=owner)}
    def emit(request):
        ctx.emit("zprovider.ping", request.body or {})
        return {"emitted": True}
    def text(request):
        return "plain-pong"
    def explicit(request):
        return back_host.PluginHttpResponse({"explicit": True}, 201, headers={"X-Plugin": "yes"})
    ctx.route("GET", "/ping", ping)
    ctx.route("GET", "/public", public)
    ctx.route("POST", "/echo", echo)
    ctx.route("GET", "/items/{item_id}", item)
    ctx.route("GET", "/admin", admin)
    ctx.route("POST", "/config", config_set)
    ctx.route("POST", "/emit", emit)
    ctx.route("GET", "/text", text)
    ctx.route("GET", "/explicit", explicit)
    ctx.onCleanup(lambda: setattr(ctx, "_cleaned", True))
"""

    def _add_provider(self, version="1.0.0", manifest_extra=None):
        manifest = {
            "name": "Provider",
            "version": version,
            "description": "provider plugin",
            "inject": {"services": ["db", "auth", "events"], "optional": ["storage", "ai"]},
            "contributes": {"routes": [
                {"method": "GET", "path": "/ping", "auth": "session"},
                {"method": "GET", "path": "/public", "auth": "public"},
                {"method": "POST", "path": "/echo", "auth": "session"},
                {"method": "GET", "path": "/items/{item_id}", "auth": "session"},
                {"method": "GET", "path": "/admin", "auth": "admin"},
                {"method": "POST", "path": "/config", "auth": "session"},
                {"method": "POST", "path": "/emit", "auth": "session"},
                {"method": "GET", "path": "/text", "auth": "session"},
                {"method": "GET", "path": "/explicit", "auth": "session"},
            ]},
            "events": {"emits": ["zprovider.ping"], "listens": ["zprovider.ping"]},
        }
        if manifest_extra:
            manifest.update(manifest_extra)
        write_plugin(self.modules, "zprovider", manifest, self._provider_code(version))

    def _add_dependents(self):
        write_plugin(self.modules, "aconsumer", {
            "name": "Consumer",
            "version": "1.0.0",
            "inject": {"plugins": ["zprovider@>=1.0"], "services": ["zstore", "db"]},
            "contributes": {"routes": [{"method": "GET", "path": "/store", "auth": "session"}]},
        }, r"""
def register(ctx):
    store = ctx.back.get("zstore")
    def handler(request):
        return {"store": store, "injected": ctx.inject("zstore") is store}
    ctx.route("GET", "/store", handler)
""")
        write_plugin(self.modules, "missing-dep", {
            "name": "Missing dependency service",
            "version": "1.0.0",
            "inject": {"services": ["db", "ai"]},
            "contributes": {},
        }, "def register(ctx):\n    pass\n")
        write_plugin(self.modules, "bad-plugin-dep", {
            "name": "Missing plugin",
            "version": "1.0.0",
            "inject": {"plugins": ["nope@>=1.0"]},
            "contributes": {},
        }, "def register(ctx):\n    pass\n")
        write_plugin(self.modules, "isolated", {
            "name": "Isolated",
            "version": "1.0.0",
            "inject": {"optional": ["storage"]},
            "contributes": {"routes": [{"method": "GET", "path": "/check", "auth": "session"}]},
        }, r"""
def register(ctx):
    def handler(request):
        return {
            "db_visible": ctx.back.get("db") is not None,
            "auth_visible": ctx.back.get("auth") is not None,
            "storage_visible": ctx.back.get("storage") is not None,
        }
    ctx.route("GET", "/check", handler)
""")
        # A v2 module must be ignored by the v3 host.
        v2_dir = self.modules / "legacy"
        v2_dir.mkdir()
        (v2_dir / "manifest.json").write_text(json.dumps({
            "id": "legacy", "name": "Legacy", "version": "1.0.0",
            "api_version": 2, "entry": "module.js",
        }), encoding="utf-8")
        (v2_dir / "module.js").write_text("export default {};", encoding="utf-8")

    def test_dependency_services_isolation_and_migrations(self):
        self._add_provider()
        self._add_dependents()
        self.host.start()
        of = {item["id"]: item for item in self.host.describe()}
        self.assertNotIn("legacy", of)
        self.assertEqual(of["zprovider"]["status"], "active")
        self.assertEqual(of["aconsumer"]["status"], "active")
        self.assertEqual(of["isolated"]["status"], "active")
        self.assertEqual(of["missing-dep"]["status"], "inactive")
        self.assertIn("ai", of["missing-dep"]["error"])
        self.assertEqual(of["bad-plugin-dep"]["status"], "inactive")
        self.assertIn("nope", of["bad-plugin-dep"]["error"])

        with self.db_connect() as conn:
            rows = conn.execute(
                "SELECT plugin_id,version FROM plugin_migrations ORDER BY plugin_id,version"
            ).fetchall()
            self.assertEqual({(r[0], r[1]) for r in rows}, {("zprovider", "1.0.0")})
            state = conn.execute("SELECT installed_version,status FROM plugin_state WHERE plugin_id='zprovider'").fetchone()
            self.assertEqual((state[0], state[1]), ("1.0.0", "active"))
        self.assertEqual(self.host.list_configs("zprovider", scope="plugin")["install_count"], 1)

    def test_route_dispatch_auth_params_query_body_and_errors(self):
        self._add_provider()
        self._add_dependents()
        self.host.start()
        member = {"id": 2, "username": "alice", "role": "member"}
        admin = {"id": 1, "username": "owner", "role": "admin"}

        self.assertEqual(self.host.dispatch("zprovider", "GET", "/ping").status, 401)
        res = self.host.dispatch("zprovider", "GET", "/ping", user=member)
        self.assertEqual(res.status, 200)
        self.assertEqual(res.body["plugin"], "zprovider")
        self.assertEqual(res.body["protocol"], "back/3")
        self.assertEqual(res.body["user"], "alice")
        self.assertEqual(res.body["current_user"], "alice")
        self.assertEqual(res.body["migrated"], "migrated")
        self.assertTrue(res.body["storage"])
        self.assertIsNone(res.body["optional_ai"])

        public = self.host.dispatch("zprovider", "GET", "/public")
        self.assertEqual((public.status, public.body), (200, {"public": True}))

        echo = self.host.dispatch("zprovider", "POST", "/echo", query={"q": "1"},
                                  body={"hello": "世界"}, user=member)
        self.assertEqual(echo.status, 200)
        self.assertEqual(echo.body, {"body": {"hello": "世界"}, "query": {"q": "1"}})

        item = self.host.dispatch("zprovider", "GET", "/items/42", user=member)
        self.assertEqual(item.body["item_id"], "42")

        self.assertEqual(self.host.dispatch("zprovider", "GET", "/admin", user=member).status, 403)
        self.assertEqual(self.host.dispatch("zprovider", "GET", "/admin", user=admin).status, 200)

        wrong_method = self.host.dispatch("zprovider", "POST", "/ping", user=member)
        self.assertEqual(wrong_method.status, 405)
        self.assertIn("GET", wrong_method.body["error"])

        missing = self.host.dispatch("zprovider", "GET", "/nope", user=member)
        self.assertEqual(missing.status, 404)
        self.assertEqual(self.host.dispatch("no-such-plugin", "GET", "/x", user=member).status, 404)

        text = self.host.dispatch("zprovider", "GET", "/text", user=member)
        self.assertEqual((text.status, text.body, text.content_type), (200, "plain-pong", "text/plain; charset=utf-8"))
        explicit = self.host.dispatch("zprovider", "GET", "/explicit", user=member)
        self.assertEqual((explicit.status, explicit.headers), (201, {"X-Plugin": "yes"}))

        store = self.host.dispatch("aconsumer", "GET", "/store", user=member)
        self.assertEqual(store.body["store"]["value"], "from-provider")
        self.assertTrue(store.body["injected"])
        isolated = self.host.dispatch("isolated", "GET", "/check", user=member)
        self.assertEqual(isolated.body, {"db_visible": False, "auth_visible": False, "storage_visible": True})

    def test_config_scopes_and_events(self):
        self._add_provider()
        self.host.start()
        member = {"id": 7, "username": "bob", "role": "member"}
        self.host.dispatch("zprovider", "POST", "/config", user=member, body={
            "scope": "plugin", "key": "theme", "value": {"color": "blue"},
        })
        self.host.dispatch("zprovider", "POST", "/config", user=member, body={
            "scope": "user", "key": "theme", "value": {"color": "green"},
        })
        self.host.dispatch("zprovider", "POST", "/config", user=member, body={
            "scope": "instance", "owner": "inst-1", "key": "title", "value": "My card",
        })
        self.assertEqual(self.host.list_configs("zprovider", scope="plugin")["theme"], {"color": "blue"})
        self.assertEqual(self.host.list_configs("zprovider", scope="user", owner="7")["theme"], {"color": "green"})
        self.assertEqual(self.host.list_configs("zprovider", scope="instance", owner="inst-1")["title"], "My card")
        self.assertEqual(self.host.dispatch("zprovider", "POST", "/emit", user=member,
                                            body={"n": 3}).status, 200)
        self.assertEqual(self.host.list_configs("zprovider", scope="plugin")["last_event"], {"n": 3})

    def test_upgrade_disable_and_workspace_migration(self):
        self._add_provider("1.0.0")
        self.host.start()
        self.assertEqual(self.host.list_configs("zprovider", scope="plugin")["install_count"], 1)

        # Version bump: upgrade hook runs with the previous version, migration row is added.
        self._add_provider("1.1.0")
        upgraded = back_host.BackPluginHost(self.modules, self.db_connect,
                                            workspace_dir=lambda: self.workspace)
        upgraded.start()
        configs = upgraded.list_configs("zprovider", scope="plugin")
        self.assertEqual(configs["install_count"], 1)
        self.assertEqual(configs["upgraded_from"], "1.0.0")
        with self.db_connect() as conn:
            state = conn.execute("SELECT installed_version FROM plugin_state WHERE plugin_id='zprovider'").fetchone()
            versions = {r[0] for r in conn.execute("SELECT version FROM plugin_migrations WHERE plugin_id='zprovider'")}
        self.assertEqual(state[0], "1.1.0")
        self.assertEqual(versions, {"1.0.0", "1.1.0"})

        # Disabled plugin stays disabled and refuses requests.
        with self.db_connect() as conn:
            conn.execute("UPDATE plugin_state SET enabled=0 WHERE plugin_id='zprovider'")
            conn.commit()
        disabled = back_host.BackPluginHost(self.modules, self.db_connect,
                                            workspace_dir=lambda: self.workspace)
        disabled.start()
        status = {item["id"]: item for item in disabled.describe()}["zprovider"]
        self.assertEqual(status["status"], "disabled")
        res = disabled.dispatch("zprovider", "GET", "/ping", user={"id": 1, "username": "o", "role": "admin"})
        self.assertEqual(res.status, 503)
        disabled.shutdown()

        # A brand-new workspace database receives the plugin migrations/hooks.
        new_workspace = self.root / "workspace2"
        new_workspace.mkdir()
        new_db = new_workspace / "workbench.db"
        new_host = back_host.BackPluginHost(self.modules, make_db_connect(new_db),
                                            workspace_dir=lambda: new_workspace)
        new_host.start()
        with new_host._db_connect() as conn:
            back_host.ensure_schema(conn)
            rows = conn.execute("SELECT version FROM plugin_migrations WHERE plugin_id='zprovider'").fetchall()
            self.assertEqual([r[0] for r in rows], ["1.1.0"])
            table = conn.execute("SELECT value FROM zprovider_data WHERE id=1").fetchone()
            self.assertEqual(table[0], "migrated")
        new_host.shutdown()
        upgraded.shutdown()

    def test_http_adapter_plugins_list_and_route(self):
        self._add_provider()
        self.host.start()
        old_host = back_host._HOST
        back_host._HOST = self.host

        class FakeHandler:
            def __init__(self, path, command="GET", body=None, user=None):
                self.path = path
                self.command = command
                self.headers = {"Content-Type": "application/json"}
                self._auth_user = user
                self._body = body or {}
                self.sent = None
                self.status = None
            def authenticated(self):
                return bool(self._auth_user)
            def body_json(self):
                return self._body
            def send_json(self, status, payload, headers=None):
                self.status = status
                self.sent = payload
            def send_error_json(self, status, message):
                self.status = status
                self.sent = {"error": message}

        try:
            listing = FakeHandler("/api/plugins", user={"id": 1, "username": "owner", "role": "admin"})
            self.assertTrue(back_host.route_back_plugins(listing))
            self.assertEqual(listing.status, 200)
            self.assertEqual(listing.sent["protocol"], "back/3")
            self.assertTrue(any(item["id"] == "zprovider" for item in listing.sent["plugins"]))
            self.assertEqual(back_host.route_back_plugins(FakeHandler("/something")), False)

            route = FakeHandler("/api/plugins/zprovider/items/99?x=1",
                                user={"id": 1, "username": "owner", "role": "admin"})
            self.assertTrue(back_host.route_back_plugins(route))
            self.assertEqual(route.status, 200)
            self.assertEqual(route.sent, {"item_id": "99", "path": "/items/99"})

            anonymous = FakeHandler("/api/plugins")
            self.assertTrue(back_host.route_back_plugins(anonymous))
            self.assertEqual(anonymous.status, 401)
        finally:
            back_host._HOST = old_host

    def test_enable_disable_reload_and_management_routes(self):
        self._add_provider()
        self.host.start()
        member = {"id": 2, "username": "alice", "role": "member"}
        admin = {"id": 1, "username": "owner", "role": "admin"}

        disabled = self.host.set_enabled("zprovider", False)
        self.assertEqual((disabled["status"], disabled["enabled"]), ("disabled", False))
        self.assertTrue(self.host._allowed_manage("zprovider", enabled=False))
        self.assertEqual(self.host.dispatch("zprovider", "GET", "/ping", user=admin).status, 503)
        self.assertEqual(self.host.describe_plugin("zprovider")["status"], "disabled")
        self.assertIsNone(self.host.plugins["zprovider"].ctx)

        # Disabled state survives a restart and does not reload server.py.
        restarted = back_host.BackPluginHost(self.modules, self.db_connect,
                                             workspace_dir=lambda: self.workspace)
        restarted.start()
        info = restarted.describe_plugin("zprovider")
        self.assertEqual((info["status"], info["enabled"]), ("disabled", False))
        self.assertIsNone(restarted.plugins["zprovider"].ctx)
        enabled = restarted.set_enabled("zprovider", True)
        self.assertEqual((enabled["status"], enabled["enabled"]), ("active", True))
        self.assertEqual(restarted.list_configs("zprovider", scope="plugin")["install_count"], 1)
        self.assertEqual(restarted.dispatch("zprovider", "GET", "/ping", user=member).status, 200)
        reloaded = restarted.reload_plugin("zprovider")
        self.assertEqual(reloaded["status"], "active")
        self.assertEqual(restarted.dispatch("zprovider", "GET", "/ping", user=member).status, 200)
        with self.assertRaises(back_host.PluginHttpError) as ctx:
            restarted.set_enabled("zprovider", "yes")
        self.assertEqual(ctx.exception.status, 400)
        with self.assertRaises(back_host.PluginHttpError) as ctx:
            restarted.set_enabled("nope", True)
        self.assertEqual(ctx.exception.status, 404)

        old_host = back_host._HOST
        back_host._HOST = restarted

        class FakeHandler:
            def __init__(self, path, command="GET", body=None, user=None):
                self.path = path
                self.command = command
                self.headers = {"Content-Type": "application/json"}
                self._auth_user = user
                self._body = body or {}
                self.sent = None
                self.status = None
            def authenticated(self):
                return bool(self._auth_user)
            def body_json(self):
                return self._body
            def send_json(self, status, payload, headers=None):
                self.status = status
                self.sent = payload
            def send_error_json(self, status, message):
                self.status = status
                self.sent = {"error": message}

        try:
            listing = FakeHandler("/api/plugins", user=admin)
            self.assertTrue(back_host.route_back_plugins(listing))
            self.assertTrue(listing.sent["can_manage"])
            non_admin_listing = FakeHandler("/api/plugins", user=member)
            back_host.route_back_plugins(non_admin_listing)
            self.assertFalse(non_admin_listing.sent["can_manage"])

            forbidden = FakeHandler("/api/plugins/zprovider", "PATCH", {"enabled": False}, user=member)
            self.assertTrue(back_host.route_back_plugins(forbidden))
            self.assertEqual(forbidden.status, 403)

            bad_body = FakeHandler("/api/plugins/zprovider", "PATCH", {"enabled": "no"}, user=admin)
            back_host.route_back_plugins(bad_body)
            self.assertEqual(bad_body.status, 400)

            turn_off = FakeHandler("/api/plugins/zprovider", "PATCH", {"enabled": False}, user=admin)
            back_host.route_back_plugins(turn_off)
            self.assertEqual(turn_off.status, 200)
            self.assertEqual(turn_off.sent["plugin"]["status"], "disabled")

            reload_disabled = FakeHandler("/api/plugins/zprovider/_reload", "POST", {}, user=admin)
            back_host.route_back_plugins(reload_disabled)
            self.assertEqual(reload_disabled.status, 409)

            turn_on = FakeHandler("/api/plugins/zprovider", "PATCH", {"enabled": True}, user=admin)
            back_host.route_back_plugins(turn_on)
            self.assertEqual(turn_on.sent["plugin"]["status"], "active")

            reload_active = FakeHandler("/api/plugins/zprovider/_reload", "POST", {}, user=admin)
            back_host.route_back_plugins(reload_active)
            self.assertEqual(reload_active.status, 200)
            self.assertEqual(reload_active.sent["plugin"]["status"], "active")
        finally:
            back_host._HOST = old_host
            restarted.shutdown()

        # A plugin with an active dependent refuses to be disabled.
        self._add_dependents()
        dependent_host = back_host.BackPluginHost(self.modules, self.db_connect,
                                                  workspace_dir=lambda: self.workspace)
        dependent_host.start()
        try:
            with self.assertRaises(back_host.PluginHttpError) as ctx:
                dependent_host.set_enabled("zprovider", False)
            self.assertEqual(ctx.exception.status, 409)
            self.assertIn("aconsumer", ctx.exception.message)
        finally:
            dependent_host.shutdown()

    def test_invalid_manifest_is_reported(self):
        write_plugin(self.modules, "broken", {"name": "Broken", "version": "1.0.0",
                                             "contributes": {"routes": [{"method": "TRACE", "path": "/x"}]}},
                     "def register(ctx):\n    pass\n")
        self.host.start()
        info = {item["id"]: item for item in self.host.describe()}
        self.assertEqual(info["broken"]["status"], "invalid")
        self.assertIn("TRACE", info["broken"]["error"])


class SendDispatchResultTest(unittest.TestCase):
    class _FakeHandler:
        def __init__(self):
            import io
            self.status = None
            self.headers = {}
            self.wfile = io.BytesIO()

        def send_response(self, status):
            self.status = status

        def send_header(self, name, value):
            self.headers[name] = value

        def end_headers(self):
            pass

    def test_binary_body_is_written_verbatim(self):
        payload = bytes([0x47, 0x40, 0x11, 0x16, 0x00, 0x42, 0xF0, 0x25, 0xFF])
        handler = self._FakeHandler()
        back_host._send_dispatch_result(handler, back_host.PluginHttpResponse(
            payload, status=200, content_type="video/mp2t"))
        self.assertEqual(handler.wfile.getvalue(), payload)
        self.assertEqual(handler.headers.get("Content-Length"), str(len(payload)))
        self.assertEqual(handler.headers.get("Content-Type"), "video/mp2t")

    def test_text_body_is_encoded_utf8(self):
        handler = self._FakeHandler()
        back_host._send_dispatch_result(handler, back_host.PluginHttpResponse(
            "#EXTM3U\n你好\n", status=200, content_type="application/vnd.apple.mpegurl"))
        self.assertEqual(handler.wfile.getvalue(), "#EXTM3U\n你好\n".encode("utf-8"))


if __name__ == "__main__":
    unittest.main()
