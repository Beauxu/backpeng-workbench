from __future__ import annotations

import http.cookiejar
import ipaddress
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server as workbench_server


class LoginLockoutPolicyTest(unittest.TestCase):
    def setUp(self):
        with workbench_server.SESSION_LOCK:
            workbench_server.LOGIN_FAILURES.clear()
            workbench_server.LOGIN_BLOCKED_UNTIL.clear()

    def tearDown(self):
        with workbench_server.SESSION_LOCK:
            workbench_server.LOGIN_FAILURES.clear()
            workbench_server.LOGIN_BLOCKED_UNTIL.clear()

    def test_escalating_lockouts_by_source_ip(self):
        ip = "198.51.100.23"
        now = 10_000.0
        for _ in range(4):
            self.assertEqual(workbench_server.record_login_failure(ip, now), 0)
        self.assertEqual(workbench_server.record_login_failure(ip, now), 15 * 60)
        self.assertEqual(workbench_server.login_lock_remaining(ip, now + 899), 1)
        self.assertEqual(workbench_server.login_lock_remaining(ip, now + 900), 0)
        self.assertEqual(workbench_server.record_login_failure(ip, now + 900), 60 * 60)
        self.assertEqual(workbench_server.record_login_failure(ip, now + 4_500), 24 * 60 * 60)
        self.assertEqual(workbench_server.login_lock_remaining(ip, now + 4_500 + 86_399), 1)
        self.assertEqual(workbench_server.login_lock_remaining(ip, now + 4_500 + 86_400), 0)
        workbench_server.clear_login_failures(ip)
        for _ in range(4):
            self.assertEqual(workbench_server.record_login_failure(ip, now + 100_000), 0)
        self.assertEqual(workbench_server.record_login_failure(ip, now + 100_000), 15 * 60)

    def test_forwarded_ip_is_used_only_from_trusted_proxy(self):
        trusted = (ipaddress.ip_network("10.26.109.1/32"),)
        self.assertEqual(
            workbench_server.resolve_client_ip("10.26.109.1", "198.51.100.23", trusted),
            "198.51.100.23",
        )
        self.assertEqual(
            workbench_server.resolve_client_ip("198.51.100.8", "203.0.113.7", trusted),
            "198.51.100.8",
        )
        self.assertEqual(
            workbench_server.resolve_client_ip("10.26.109.1", "192.0.2.44, 203.0.113.7", trusted),
            "203.0.113.7",
        )


class ModuleMigrationTest(unittest.TestCase):
    def test_legacy_identity_schema_migrates_without_overwriting_user_module_choice(self):
        original = (workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH)
        with tempfile.TemporaryDirectory(prefix="module-migration-test-") as temp:
            root = Path(temp)
            db = root / "workbench.db"
            legacy_db = root / "workbench.sqlite3"
            conn = __import__("sqlite3").connect(legacy_db)
            conn.execute("CREATE TABLE identities (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT 'spark', color TEXT NOT NULL DEFAULT 'violet', weekly_goal INTEGER NOT NULL DEFAULT 3, created_at TEXT NOT NULL)")
            conn.executemany("INSERT INTO identities(name,created_at) VALUES(?,?)", [("学习者", "2026-01-01T00:00:00Z"), ("工作者", "2026-01-01T00:00:00Z")])
            conn.commit(); conn.close()
            workbench_server.DATA_DIR = root
            workbench_server.DB_PATH = db
            workbench_server.KEY_PATH = root / "encryption.key"
            try:
                workbench_server.initialize_db()
                with workbench_server.db_connect() as migrated:
                    self.assertEqual([tuple(row) for row in migrated.execute("SELECT name,module_id FROM identities ORDER BY id").fetchall()], [("学习者", "learner"), ("工作者", "worker")])
                    migrated.execute("UPDATE identities SET module_id='identity' WHERE name='学习者'")
                workbench_server.initialize_db()
                with workbench_server.db_connect() as migrated:
                    self.assertEqual(migrated.execute("SELECT module_id FROM identities WHERE name='学习者'").fetchone()[0], "identity")
            finally:
                workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH = original


class AIProtocolHelpersTest(unittest.TestCase):
    def test_endpoint_completion_and_protocol_auth_headers(self):
        self.assertEqual(
            workbench_server.ai_endpoint_url("https://api.openai.com/v1/chat/completions", "models"),
            "https://api.openai.com/v1/models",
        )
        gemini = workbench_server.make_ai_request("google-gemini", "https://generativelanguage.googleapis.com/v1beta", "gem-secret", "models")
        self.assertEqual(gemini.full_url, "https://generativelanguage.googleapis.com/v1beta/models")
        self.assertEqual(gemini.get_header("X-goog-api-key"), "gem-secret")
        self.assertIsNone(gemini.get_header("Authorization"))
        anthropic = workbench_server.make_ai_request("anthropic", "https://api.anthropic.com/v1", "claude-secret", "models")
        self.assertEqual(anthropic.get_header("X-api-key"), "claude-secret")
        self.assertEqual(anthropic.get_header("Anthropic-version"), "2023-06-01")
        self.assertEqual(workbench_server.ai_endpoint_url("https://api.anthropic.com/v1", "models?limit=1000"), "https://api.anthropic.com/v1/models?limit=1000")

    def test_provider_model_lists_are_normalized(self):
        self.assertEqual(
            workbench_server.normalize_ai_models("openai-compatible", {"data": [{"id": "gpt-example"}]}),
            [{"id": "gpt-example", "name": "gpt-example"}],
        )
        gemini = workbench_server.normalize_ai_models("google-gemini", {"models": [
            {"name": "models/gemini-fast", "displayName": "Gemini Fast", "supportedGenerationMethods": ["generateContent"]},
            {"name": "models/embedder", "supportedGenerationMethods": ["embedContent"]},
        ]})
        self.assertEqual(gemini, [{"id": "gemini-fast", "name": "Gemini Fast"}])
        anthropic = workbench_server.normalize_ai_models("anthropic", {"data": [
            {"id": "claude-new", "display_name": "Claude New", "lifecycle": "active"},
            {"id": "claude-old", "lifecycle": "retired"},
        ]})
        self.assertEqual(anthropic, [{"id": "claude-new", "name": "Claude New"}])

    def test_native_completion_payloads_and_response_parsing(self):
        gemini = workbench_server.ai_completion_request("google-gemini", "https://generativelanguage.googleapis.com/v1beta", "key", "models/gemini-fast", "system", "user")
        self.assertEqual(gemini.full_url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-fast:generateContent")
        gemini_body = json.loads(gemini.data)
        self.assertEqual(gemini_body["systemInstruction"]["parts"][0]["text"], "system")
        self.assertEqual(gemini_body["contents"][0]["parts"][0]["text"], "user")
        self.assertEqual(workbench_server.extract_ai_text("google-gemini", {"candidates": [{"content": {"parts": [{"text": "Gemini "}, {"text": "response"}]}}]}), "Gemini response")

        anthropic = workbench_server.ai_completion_request("anthropic", "https://api.anthropic.com/v1", "key", "claude-example", "system", "user")
        self.assertEqual(anthropic.full_url, "https://api.anthropic.com/v1/messages")
        anthropic_body = json.loads(anthropic.data)
        self.assertEqual(anthropic_body["system"], "system")
        self.assertEqual(anthropic_body["messages"][0]["content"], "user")
        self.assertEqual(workbench_server.extract_ai_text("anthropic", {"content": [{"type": "thinking", "thinking": "hidden"}, {"type": "text", "text": "Claude response"}]}), "Claude response")

    def test_base_url_rejects_query_parameters(self):
        with self.assertRaises(ValueError):
            workbench_server.check_base_url("https://api.example.com/v1?key=should-not-be-in-url")


class WorkbenchSmokeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="workbench-test-")
        cls.data_dir = Path(cls.temp.name) / "data"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env.update({"WORKBENCH_DATA_DIR": str(cls.data_dir), "WORKBENCH_HOST": "127.0.0.1", "PORT": str(cls.port), "WORKBENCH_COOKIE_SECURE": "0"})
        cls.proc = subprocess.Popen([sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.jar = http.cookiejar.CookieJar()
        cls.client = build_opener(HTTPCookieProcessor(cls.jar))
        for _ in range(60):
            try:
                with cls.client.open(cls.base + "/health", timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                if cls.proc.poll() is not None:
                    raise RuntimeError("Test server exited before becoming ready")
                time.sleep(.1)
        else:
            raise RuntimeError("Test server did not become ready")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
            cls.proc.wait(timeout=4)
        cls.temp.cleanup()

    def call(self, path, method="GET", body=None, origin=True):
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if origin and method.upper() != "GET":
            headers["Origin"] = self.base
        request = Request(self.base + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=headers)
        try:
            with self.client.open(request, timeout=5) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else {}
        except HTTPError as exc:
            raw = exc.read()
            return exc.code, json.loads(raw) if raw else {}

    def test_first_run_crud_settings_auth_and_encryption(self):
        status, payload = self.call("/api/status")
        self.assertEqual(status, 200)
        self.assertTrue(payload["needs_setup"])

        status, payload = self.call("/api/setup", "POST", {"password": "tiny"}, origin=False)
        self.assertEqual(status, 400)
        status, payload = self.call("/api/setup", "POST", {"password": "test-passphrase-839"}, origin=False)
        self.assertEqual(status, 200)

        status, data = self.call("/api/data")
        self.assertEqual(status, 200)
        self.assertEqual(data["app_name"], "个人工作台")
        self.assertEqual({x["name"] for x in data["identities"]}, {"学习者", "工作者"})
        self.assertEqual(len(data["tasks"]), 8)
        learner = next(x for x in data["identities"] if x["name"] == "学习者")
        worker = next(x for x in data["identities"] if x["name"] == "工作者")
        self.assertEqual(learner["module_id"], "learner")
        self.assertEqual(worker["module_id"], "worker")
        status, registry = self.call("/api/modules")
        self.assertEqual(status, 200)
        self.assertEqual(registry["api_version"], 1)
        self.assertEqual([x["id"] for x in registry["modules"]], ["learner", "worker", "identity"])
        status, worker_result = self.call("/api/layouts/worker")
        self.assertEqual(status, 200)
        self.assertIsNone(worker_result["layout"])
        worker_layout = {
            "version": 2,
            "desktop": {"widgets": {
                "summary": {"x": 1, "y": 1, "w": 12, "h": 5},
                "tasks": {"x": 1, "y": 7, "w": 8, "h": 14},
                "plan": {"x": 9, "y": 7, "w": 4, "h": 12},
            }},
            "mobile": {"widgets": {
                "summary": {"order": 1, "height": None},
                "tasks": {"order": 2, "height": None},
                "plan": {"order": 3, "height": None},
            }},
        }
        status, _ = self.call("/api/layouts/worker", "PUT", {"layout": worker_layout})
        self.assertEqual(status, 200)
        status, worker_result = self.call("/api/layouts/worker")
        self.assertEqual(worker_result["layout"], worker_layout)
        status, identity_result = self.call("/api/layouts/identity")
        self.assertEqual(status, 200)
        self.assertIsNone(identity_result["layout"])
        identity_layout = json.loads(json.dumps(worker_layout))
        identity_layout["desktop"]["widgets"]["summary"]["h"] = 6
        status, _ = self.call("/api/layouts/identity", "PUT", {"layout": identity_layout})
        self.assertEqual(status, 200)
        status, identity_result = self.call("/api/layouts/identity")
        self.assertEqual(identity_result["layout"], identity_layout)
        status, learner_result = self.call("/api/learner/layout")
        self.assertEqual(learner_result["layout"], workbench_server.DEFAULT_LEARNER_LAYOUT)
        invalid_worker_layout = json.loads(json.dumps(worker_layout))
        invalid_worker_layout["desktop"]["widgets"]["plan"]["x"] = 8
        status, _ = self.call("/api/layouts/worker", "PUT", {"layout": invalid_worker_layout})
        self.assertEqual(status, 400)
        status, worker_result = self.call("/api/layouts/worker")
        self.assertEqual(worker_result["layout"], worker_layout)
        status, result = self.call("/api/learner/layout")
        self.assertEqual(status, 200)
        layout = result["layout"]
        self.assertEqual(layout, workbench_server.DEFAULT_LEARNER_LAYOUT)
        layout["desktop"]["widgets"]["materials"]["y"] = 9
        layout["mobile"]["widgets"]["progress"]["order"] = 2
        layout["mobile"]["widgets"]["arrangements"]["order"] = 3
        layout["mobile"]["widgets"]["shortcuts"]["order"] = 4
        layout["mobile"]["widgets"]["materials"]["order"] = 1
        layout["mobile"]["widgets"]["materials"]["height"] = 288
        status, result = self.call("/api/learner/layout", "PUT", {"layout": layout})
        self.assertEqual(status, 200)
        status, result = self.call("/api/learner/layout")
        self.assertEqual(result["layout"], layout)
        overlapping = json.loads(json.dumps(layout))
        overlapping["desktop"]["widgets"]["arrangements"]["x"] = 1
        status, _ = self.call("/api/learner/layout", "PUT", {"layout": overlapping})
        self.assertEqual(status, 400)
        status, result = self.call("/api/learner/layout")
        self.assertEqual(result["layout"], layout)
        duplicate_mobile_order = json.loads(json.dumps(layout))
        duplicate_mobile_order["mobile"]["widgets"]["arrangements"]["order"] = duplicate_mobile_order["mobile"]["widgets"]["progress"]["order"]
        status, _ = self.call("/api/learner/layout", "PUT", {"layout": duplicate_mobile_order})
        self.assertEqual(status, 400)
        status, result = self.call("/api/learner/layout")
        self.assertEqual(result["layout"], layout)
        legacy = {"version": 1, **workbench_server.DEFAULT_LEARNER_DESKTOP_LAYOUT}
        normalized = workbench_server.validate_learner_layout(legacy)
        self.assertEqual(normalized["desktop"], workbench_server.DEFAULT_LEARNER_DESKTOP_LAYOUT)
        self.assertEqual(normalized["mobile"], workbench_server.DEFAULT_LEARNER_MOBILE_LAYOUT)
        # Module assets are JavaScript, not JSON API responses.
        request = Request(self.base + "/modules/learner/module.js")
        with self.client.open(request, timeout=5) as response:
            self.assertEqual(response.status, 200)
            self.assertIn(b"learner", response.read())
        request = Request(self.base + "/layout.js")
        with self.client.open(request, timeout=5) as response:
            self.assertEqual(response.status, 200)
            self.assertIn(b"mountFlexibleLayout", response.read())

        status, result = self.call("/api/learner/shortcuts")
        self.assertEqual(status, 200)
        self.assertEqual(result["shortcuts"], [])
        status, result = self.call("/api/learner/shortcuts", "POST", {
            "path": "/baidu/课程/讲义", "name": "讲义", "is_dir": True,
        })
        self.assertEqual(status, 201)
        shortcut_id = result["shortcut"]["id"]
        status, result = self.call("/api/learner/shortcuts")
        self.assertEqual(status, 200)
        self.assertEqual(result["shortcuts"][0]["path"], "/baidu/课程/讲义")
        status, _ = self.call("/api/learner/shortcuts", "POST", {
            "path": "/other-drive/private", "name": "private", "is_dir": True,
        })
        self.assertEqual(status, 400)
        status, _ = self.call(f"/api/learner/shortcuts/{shortcut_id}", "DELETE")
        self.assertEqual(status, 200)
        status, result = self.call("/api/learner/material-cache?path=%2Fbaidu&page=1&per_page=100")
        self.assertEqual(status, 200)
        self.assertFalse(result["cached"])
        status, _ = self.call("/api/learner/material-cache?path=%2Fbaidu%2F..%2Fsecret&page=1&per_page=100")
        self.assertEqual(status, 400)

        status, result = self.call("/api/identities", "POST", {"name": "创作者", "description": "写作和项目", "weekly_goal": 4, "module_id": "learner"})
        self.assertEqual(status, 201)
        new_identity = result["identity"]
        self.assertEqual(new_identity["name"], "创作者")
        self.assertEqual(new_identity["module_id"], "learner")
        status, result = self.call(f"/api/identities/{new_identity['id']}", "PUT", {"module_id": "missing-plugin"})
        self.assertEqual(status, 400)
        status, result = self.call("/api/tasks", "POST", {"title": "检查持久化", "identity_id": new_identity["id"], "due_at": ""})
        self.assertEqual(status, 201)
        task_id = result["task"]["id"]
        self.assertEqual(result["task"]["identity_id"], new_identity["id"])
        status, _ = self.call(f"/api/tasks/{task_id}", "PUT", {"done": True})
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        self.assertTrue(next(x for x in data["tasks"] if x["id"] == task_id)["done"])


        # The journal must capture hand-made UI edits too, not just agent calls.
        # (The HTTP-level check lives in EventJournalHttpTest, which sets up its
        # own server so it does not depend on the legacy setup path above.)

        status, _ = self.call("/api/settings", "PUT", {"language": "en", "app_name": "Peng's Desk"})
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        self.assertEqual(data["language"], "en")
        self.assertEqual(data["app_name"], "Peng's Desk")

        status, result = self.call("/api/settings", "PUT", {"app_name": "forbidden"}, origin=False)
        self.assertEqual(status, 403)

        api_key = "sk-test-not-plaintext-9d77"
        status, result = self.call("/api/ai/config", "POST", {"provider": "Local test", "base_url": "https://example.invalid/v1", "model": "test-model", "api_key": api_key})
        self.assertEqual(status, 200)
        status, config = self.call("/api/ai/config")
        self.assertEqual(status, 200)
        self.assertTrue(config["configured"])
        self.assertNotIn(api_key, json.dumps(config))
        stored = b"".join(p.read_bytes() for p in self.data_dir.iterdir() if p.is_file())
        self.assertNotIn(api_key.encode(), stored)
        self.assertTrue((self.data_dir / "encryption.key").exists())
        self.assertTrue((self.data_dir / "workbench.db").exists())
        self.assertEqual((self.data_dir / "encryption.key").stat().st_mode & 0o777, 0o600)
        status, _ = self.call("/api/ai/config", "POST", {"provider": "anthropic", "base_url": "https://api.anthropic.com/v1", "model": "claude-example", "api_key": ""})
        self.assertEqual(status, 400)

        observed = {}
        class ModelCatalogHandler(BaseHTTPRequestHandler):
            def do_GET(inner):
                observed["path"] = inner.path
                observed["authorization"] = inner.headers.get("Authorization")
                payload = json.dumps({"data": [{"id": "mock-model", "owned_by": "local"}]}).encode()
                inner.send_response(200)
                inner.send_header("Content-Type", "application/json")
                inner.send_header("Content-Length", str(len(payload)))
                inner.end_headers()
                inner.wfile.write(payload)
            def log_message(inner, fmt, *args):
                pass
        catalog = ThreadingHTTPServer(("127.0.0.1", 0), ModelCatalogHandler)
        catalog_thread = threading.Thread(target=catalog.serve_forever, daemon=True)
        catalog_thread.start()
        try:
            catalog_base = f"http://127.0.0.1:{catalog.server_port}/v1"
            status, _ = self.call("/api/ai/config", "POST", {"provider": "openai-compatible", "base_url": catalog_base, "model": "mock-model", "api_key": api_key})
            self.assertEqual(status, 200)
            status, models = self.call("/api/ai/models", "POST", {"provider": "openai-compatible", "base_url": catalog_base, "api_key": ""})
            self.assertEqual(status, 200)
            self.assertEqual(models["models"][0]["id"], "mock-model")
            self.assertEqual(observed["path"], "/v1/models")
            self.assertEqual(observed["authorization"], "Bearer " + api_key)
        finally:
            catalog.shutdown()
            catalog.server_close()
            catalog_thread.join(timeout=2)

        status, _ = self.call(f"/api/identities/{new_identity['id']}", "DELETE")
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        self.assertFalse(any(x["id"] == new_identity["id"] for x in data["identities"]))
        self.assertFalse(any(x["id"] == task_id for x in data["tasks"]))

        status, _ = self.call("/api/logout", "POST", {})
        self.assertEqual(status, 200)
        status, _ = self.call("/api/data")
        self.assertEqual(status, 401)
        status, _ = self.call("/api/login", "POST", {"password": "wrong-password"}, origin=False)
        self.assertEqual(status, 401)
        status, _ = self.call("/api/login", "POST", {"password": "test-passphrase-839"}, origin=False)
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        self.assertEqual(status, 200)
        self.assertEqual(data["app_name"], "Peng's Desk")
        self.assertEqual(worker["name"], "工作者")
        for _ in range(4):
            status, _ = self.call("/api/login", "POST", {"password": "wrong-password"}, origin=False)
            self.assertEqual(status, 401)
        status, _ = self.call("/api/login", "POST", {"password": "wrong-password"}, origin=False)
        self.assertEqual(status, 429)
        status, _ = self.call("/api/data")
        self.assertEqual(status, 429)
        status, _ = self.call("/api/status")
        self.assertEqual(status, 200)


class EventJournalHttpTest(unittest.TestCase):
    """Hand-made UI edits must land in control_events with source="ui"."""

    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="journal-http-")
        cls.data_dir = Path(cls.temp.name)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env.update({"WORKBENCH_DATA_DIR": str(cls.data_dir), "WORKBENCH_HOST": "127.0.0.1", "PORT": str(cls.port), "WORKBENCH_COOKIE_SECURE": "0"})
        cls.proc = subprocess.Popen([sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.jar = http.cookiejar.CookieJar()
        cls.client = build_opener(HTTPCookieProcessor(cls.jar))
        for _ in range(60):
            try:
                with cls.client.open(cls.base + "/health", timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                if cls.proc.poll() is not None:
                    raise RuntimeError("Test server exited before becoming ready")
                time.sleep(.1)
        else:
            raise RuntimeError("Test server did not become ready")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
            cls.proc.wait(timeout=4)
        cls.temp.cleanup()

    def call(self, path, method="GET", body=None):
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if method.upper() != "GET":
            headers["Origin"] = self.base
        request = Request(self.base + path, data=json.dumps(body).encode() if body is not None else None, method=method, headers=headers)
        try:
            with self.client.open(request, timeout=5) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else {}
        except HTTPError as exc:
            raw = exc.read()
            return exc.code, json.loads(raw) if raw else {}

    def test_ui_task_edits_are_journalled(self):
        status, _ = self.call("/api/setup", "POST", {"password": "test-passphrase-839"})
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        self.assertEqual(status, 200)
        identity_id = data["identities"][0]["id"]

        status, created = self.call("/api/tasks", "POST", {"title": "手改的任务", "identity_id": identity_id, "due_at": ""})
        self.assertEqual(status, 201)
        task_id = created["task"]["id"]
        status, _ = self.call(f"/api/tasks/{task_id}", "PUT", {"done": True})
        self.assertEqual(status, 200)

        with sqlite3.connect(self.data_dir / "workbench.db") as conn:
            conn.row_factory = sqlite3.Row
            rows = conn.execute(
                "SELECT kind,source,entity_id,payload_json FROM control_events WHERE entity_id=? ORDER BY id",
                (str(task_id),),
            ).fetchall()
        self.assertEqual([row["kind"] for row in rows], ["task.created", "task.updated"])
        self.assertEqual({row["source"] for row in rows}, {"ui"})
        self.assertEqual(json.loads(rows[0]["payload_json"])["title"], "手改的任务")

        status, served = self.call("/api/data")
        self.assertEqual(status, 200)
        self.assertTrue(next(item for item in served["tasks"] if item["id"] == task_id)["done"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
