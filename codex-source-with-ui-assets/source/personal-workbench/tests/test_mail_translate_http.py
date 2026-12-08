"""邮件翻译接口的本地集成测试：mock AI + 临时工作台实例。"""
import http.client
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
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class MockAIHandler(BaseHTTPRequestHandler):
    last_body = None

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        MockAIHandler.last_body = json.loads(self.rfile.read(length) or b"{}")
        payload = {
            "choices": [{
                "message": {
                    "content": "===SUBJECT===\n你好，世界\n===BODY===\n这是一封测试邮件。"
                }
            }]
        }
        raw = json.dumps(payload).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)

    def log_message(self, fmt, *args):
        pass


class MailTranslateHttpTest(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.ai = ThreadingHTTPServer(("127.0.0.1", 0), MockAIHandler)
        threading.Thread(target=self.ai.serve_forever, daemon=True).start()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        env = {
            **os.environ,
            "WORKBENCH_DATA_DIR": self.tmp.name,
            "PORT": str(self.port),
            "WORKBENCH_HOST": "127.0.0.1",
            "WORKBENCH_COOKIE_SECURE": "0",
            "WORKBENCH_TRUSTED_PROXIES": "",
            "WORKBENCH_REMINDERS": "0",
            # Keep this test deterministic: force the AI fallback instead of
            # depending on whether Google/MyMemory are reachable from CI.
            "TRANSLATION_GOOGLE_ENABLED": "0",
            "MYMEMORY_DAILY_LIMIT": "0",
        }
        self.log = open(Path(self.tmp.name) / "log", "ab")
        self.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env,
            stdin=subprocess.DEVNULL, stdout=self.log, stderr=self.log,
        )
        for _ in range(80):
            try:
                if self.req("/health")[0] == 200:
                    break
            except OSError:
                pass
            if self.proc.poll() is not None:
                break
            time.sleep(0.1)
        else:
            raise RuntimeError((Path(self.tmp.name) / "log").read_text())
        self.assertEqual(self.req("/api/setup", "POST", {"password": "admin-password"})[0], 200)
        status, headers, body = self.req(
            "/api/login", "POST", {"username": "Backpeng", "password": "admin-password", "trust_days": 0}
        )
        self.assertEqual(status, 200, body)
        self.cookie = headers["Set-Cookie"].split(";")[0]
        status, _, body = self.req("/api/ai/config", "POST", {
            "provider": "openai-compatible",
            "base_url": f"http://127.0.0.1:{self.ai.server_port}/v1",
            "model": "mock-model",
            "api_key": "test-key",
        }, self.cookie)
        self.assertEqual(status, 200, body)

    def tearDown(self):
        self.proc.terminate()
        try:
            self.proc.wait(timeout=10)
        finally:
            self.log.close()
            self.ai.shutdown()
            self.ai.server_close()
            self.tmp.cleanup()

    def req(self, path, method="GET", data=None, cookie=""):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=15)
        headers = {"Content-Type": "application/json", "Origin": f"http://127.0.0.1:{self.port}"}
        if cookie:
            headers["Cookie"] = cookie
        try:
            conn.request(method, path, body=json.dumps(data) if data is not None else None, headers=headers)
            response = conn.getresponse()
            raw = response.read()
            try:
                body = json.loads(raw)
            except ValueError:
                body = raw.decode(errors="replace")
            return response.status, dict(response.getheaders()), body
        finally:
            conn.close()

    def test_translate_uses_configured_ai_and_parses_sections(self):
        status, _, body = self.req("/api/mail/translate", "POST", {
            "subject": "Hello world",
            "text": "This is a test email.",
            "target": "zh-CN",
        }, self.cookie)
        self.assertEqual(status, 200, body)
        self.assertEqual(body["subject"], "你好，世界")
        self.assertEqual(body["body"], "这是一封测试邮件。")
        self.assertEqual(body["target_label"], "简体中文")
        prompt = json.dumps(MockAIHandler.last_body, ensure_ascii=False)
        self.assertIn("Hello world", prompt)
        self.assertIn("===SUBJECT===", prompt)

    def test_translation_settings_round_trip_masks_and_encrypts(self):
        status, _, body = self.req("/api/mail/translation-settings", cookie=self.cookie)
        self.assertEqual(status, 200, body)
        self.assertFalse(body["providers"]["azure"]["configured"])

        status, _, body = self.req("/api/mail/translation-settings", "PUT", {
            "provider": "azure",
            "api_key": "azure-test-key-9876",
            "region": "eastasia",
        }, self.cookie)
        self.assertEqual(status, 200, body)
        azure = body["providers"]["azure"]
        self.assertTrue(azure["configured"])
        self.assertEqual("9876", azure["hint"])
        self.assertEqual("eastasia", azure["region"])
        self.assertNotIn("azure-test-key-9876", json.dumps(body))

        db_path = Path(self.tmp.name) / "workbench.db"
        with sqlite3.connect(db_path) as conn:
            encrypted = conn.execute(
                "SELECT secret_encrypted FROM translation_credentials WHERE provider='azure'"
            ).fetchone()[0]
        self.assertNotIn(b"azure-test-key-9876", bytes(encrypted))

        status, _, body = self.req("/api/mail/translation-settings", cookie=self.cookie)
        self.assertEqual(status, 200, body)
        self.assertEqual("9876", body["providers"]["azure"]["hint"])
        self.assertNotIn("azure-test-key-9876", json.dumps(body))

        status, _, body = self.req(
            "/api/mail/translation-settings?provider=azure", "DELETE", cookie=self.cookie
        )
        self.assertEqual(status, 200, body)
        self.assertFalse(body["providers"]["azure"]["configured"])

    def test_translate_rejects_empty_content(self):
        status, _, body = self.req("/api/mail/translate", "POST", {
            "subject": "", "text": "", "target": "zh-CN",
        }, self.cookie)
        self.assertEqual(status, 400, body)


if __name__ == "__main__":
    unittest.main()
