from __future__ import annotations

import base64
import http.cookiejar
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener, urlopen

from cryptography.hazmat.primitives.asymmetric import ec
from cryptography.hazmat.primitives import serialization
from pywebpush import webpush

ROOT = Path(__file__).resolve().parents[1]


def b64url(value: bytes) -> str:
    return base64.urlsafe_b64encode(value).rstrip(b"=").decode("ascii")


class NotificationApiTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="workbench-notification-test-")
        cls.data_dir = Path(cls.temp.name) / "data"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env.update({
            "WORKBENCH_DATA_DIR": str(cls.data_dir),
            "WORKBENCH_HOST": "127.0.0.1",
            "PORT": str(cls.port),
            "WORKBENCH_COOKIE_SECURE": "0",
        })
        cls.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        cls.jar = http.cookiejar.CookieJar()
        cls.client = build_opener(HTTPCookieProcessor(cls.jar))
        for _ in range(80):
            try:
                with urlopen(cls.base + "/health", timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                if cls.proc.poll() is not None:
                    raise RuntimeError("Test server exited before becoming ready")
                time.sleep(.1)
        else:
            raise RuntimeError("Test server did not become ready")
        cls.call("/api/setup", "POST", {"password": "test-notification-password"}, origin=False)

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
            cls.proc.wait(timeout=4)
        cls.temp.cleanup()

    @classmethod
    def call(cls, path, method="GET", body=None, origin=True):
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json" 
        if origin and method.upper() != "GET":
            headers["Origin"] = cls.base
        request = Request(
            cls.base + path,
            data=json.dumps(body).encode("utf-8") if body is not None else None,
            method=method,
            headers=headers,
        )
        try:
            with cls.client.open(request, timeout=5) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else {}
        except HTTPError as exc:
            raw = exc.read()
            return exc.code, json.loads(raw) if raw else {}

    def test_generic_notification_is_idempotent_and_readable(self):
        event = {
            "event_type": "future.source",
            "event_key": "unique-retry-key",
            "title": "通用事件通知",
            "body": "通知内容可扩展。",
            "url": "/?from=notification",
            "payload": {"source": "test"},
        }
        status, first = self.call("/api/notifications", "POST", event)
        self.assertEqual(status, 201)
        status, retry = self.call("/api/notifications", "POST", event)
        self.assertEqual(status, 201)
        self.assertEqual(first["notification"]["id"], retry["notification"]["id"])

        status, result = self.call("/api/notifications")
        self.assertEqual(status, 200)
        row = next(item for item in result["notifications"] if item["id"] == first["notification"]["id"])
        self.assertEqual(row["event_type"], "future.source")
        self.assertEqual(result["unread_count"], 1)

        status, result = self.call(f"/api/notifications/{row['id']}", "PUT", {"read": True})
        self.assertEqual(status, 200)
        status, result = self.call("/api/notifications")
        self.assertEqual(result["unread_count"], 0)
        row = next(item for item in result["notifications"] if item["id"] == first["notification"]["id"])
        self.assertTrue(row["read_at"])

        status, result = self.call("/api/notifications/read-all", "PUT", {})
        self.assertEqual(status, 200)
        status, result = self.call(f"/api/notifications/{row['id']}", "DELETE")
        self.assertEqual(status, 200)

    def test_vapid_key_is_stable_and_subscription_can_be_revoked(self):
        status, first = self.call("/api/push/public-key")
        self.assertEqual(status, 200)
        public_key = base64.urlsafe_b64decode(first["public_key"] + "=" * (-len(first["public_key"]) % 4))
        self.assertEqual(len(public_key), 65)
        status, second = self.call("/api/push/public-key")
        self.assertEqual(first["public_key"], second["public_key"])
        key_path = self.data_dir / "webpush-vapid.pem"
        self.assertTrue(key_path.is_file())
        self.assertEqual(key_path.stat().st_mode & 0o777, 0o600)

        browser_key = ec.generate_private_key(ec.SECP256R1()).public_key().public_bytes(
            serialization.Encoding.X962, serialization.PublicFormat.UncompressedPoint,
        )
        subscription = {
            "endpoint": "https://updates.push.services.mozilla.com/wpush/v2/test-subscription",
            "keys": {"p256dh": b64url(browser_key), "auth": b64url(b"a" * 16)},
        }
        prepared = webpush(
            subscription_info=subscription,
            data=json.dumps({"title": "test", "body": "payload"}),
            vapid_private_key=str(key_path),
            vapid_claims={"sub": "mailto:personal-workbench@example.com"},
            ttl=86400,
            curl=True,
        )
        self.assertIn("content-encoding: aes128gcm", prepared.lower())
        self.assertIn("authorization: vapid t=", prepared.lower())
        status, _ = self.call("/api/push/subscribe", "POST", subscription)
        self.assertEqual(status, 201)
        status, _ = self.call("/api/push/subscribe", "POST", subscription)
        self.assertEqual(status, 201)
        status, _ = self.call("/api/push/unsubscribe", "POST", {"endpoint": subscription["endpoint"]})
        self.assertEqual(status, 200)

    def test_invalid_event_and_push_inputs_are_rejected(self):
        status, _ = self.call("/api/notifications", "POST", {"title": "bad", "url": "https://example.com"})
        self.assertEqual(status, 400)
        status, _ = self.call("/api/notifications", "POST", {"title": "bad", "event_type": "不安全"})
        self.assertEqual(status, 400)
        status, _ = self.call("/api/push/subscribe", "POST", {
            "endpoint": "http://push.example.com/subscription",
            "keys": {"p256dh": b64url(b"x" * 65), "auth": b64url(b"a" * 16)},
        })
        self.assertEqual(status, 400)
        status, _ = self.call("/api/push/subscribe", "POST", {
            "endpoint": "https://127.0.0.1/private",
            "keys": {"p256dh": b64url(b"x" * 65), "auth": b64url(b"a" * 16)},
        })
        self.assertEqual(status, 400)

    def test_service_worker_and_notification_styles_are_served(self):
        for path, expected in (("/service-worker.js", "notificationclick"), ("/notifications.css", ".notification-row")):
            with self.client.open(self.base + path, timeout=5) as response:
                self.assertEqual(response.status, 200)
                self.assertIn(expected, response.read().decode("utf-8"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
