from __future__ import annotations

import http.cookiejar
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]


class DeviceCollaborationApiTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="workbench-device-test-")
        self.data_dir = Path(self.temp.name) / "data"
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        self.base = f"http://127.0.0.1:{self.port}"
        env = os.environ.copy()
        env.update({
            "WORKBENCH_DATA_DIR": str(self.data_dir),
            "WORKBENCH_HOST": "127.0.0.1",
            "PORT": str(self.port),
            "WORKBENCH_COOKIE_SECURE": "0",
        })
        self.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        for _ in range(80):
            try:
                with self.opener().open(self.base + "/health", timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                if self.proc.poll() is not None:
                    self.fail("Test server exited before becoming ready")
                time.sleep(0.1)
        else:
            self.fail("Test server did not become ready")

    def tearDown(self):
        self.proc.terminate()
        try:
            self.proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(timeout=4)
        self.temp.cleanup()

    @staticmethod
    def device_id(label: str) -> str:
        return f"device-test-{label}-" + ("x" * 24)

    def opener(self):
        return build_opener(HTTPCookieProcessor(http.cookiejar.CookieJar()))

    def call(self, client, path, method="GET", body=None, *, headers=None, origin=True, json_body=False):
        request_headers = {"Accept": "application/json"}
        if headers:
            request_headers.update(headers)
        data = body
        if json_body:
            data = json.dumps(body).encode("utf-8")
            request_headers["Content-Type"] = "application/json"
        if origin and method.upper() != "GET":
            request_headers["Origin"] = self.base
        request = Request(self.base + path, data=data, method=method, headers=request_headers)
        try:
            with client.open(request, timeout=10) as response:
                return response.status, response.read(), response.headers
        except HTTPError as error:
            return error.code, error.read(), error.headers

    def signed_in_client(self):
        client = self.opener()
        if not getattr(self, '_setup_done', False):
            status, _, _ = self.call(client, "/api/setup", "POST", {"password": "device-test-password"}, json_body=True)
            self.assertEqual(status, 200)
            self._setup_done = True
        else:
            status, _, _ = self.call(client, "/api/login", "POST", {"username": "Backpeng", "password": "device-test-password", "trust_days": 0}, json_body=True)
            self.assertEqual(status, 200)
        return client

    def register(self, client, device_id, name):
        status, payload, _ = self.call(client, "/api/toolbox/devices", "POST", {"device_id": device_id, "name": name}, json_body=True)
        self.assertEqual(status, 201, payload)

    def device_headers(self, device_id):
        return {"X-Workbench-Device": device_id}

    def test_text_is_persisted_for_offline_recipient_and_seen_then_deleted_per_device(self):
        sender = self.signed_in_client()
        receiver = self.opener()
        status, _, _ = self.call(receiver, "/api/toolbox/inbox")
        self.assertEqual(status, 401)
        status, _, _ = self.call(receiver, "/api/login", "POST", {"username": "Backpeng", "password": "device-test-password"}, json_body=True)
        self.assertEqual(status, 200)
        a, b = self.device_id("a"), self.device_id("b")
        self.register(sender, a, "Sender laptop")
        self.register(receiver, b, "Receiver phone")
        with sqlite3.connect(self.data_dir / "workbench.db") as conn:
            conn.execute("UPDATE toolbox_devices SET last_seen='2000-01-01T00:00:00Z' WHERE device_id=?", (b,))

        text = "跨设备测试：Hello from the workbench"
        status, payload, _ = self.call(
            sender, f"/api/toolbox/text?to={a},{b}", "POST", text.encode("utf-8"),
            headers={**self.device_headers(a), "Content-Type": "text/plain; charset=utf-8"},
        )
        self.assertEqual(status, 201, payload)
        item_id = json.loads(payload)["item_id"]
        status, payload, _ = self.call(sender, "/api/toolbox/sent", headers=self.device_headers(a))
        sent = json.loads(payload)["items"][0]
        self.assertFalse(next(target for target in sent["recipients"] if target["device_id"] == b)["online"])

        status, payload, _ = self.call(receiver, "/api/toolbox/inbox", headers={"X-Workbench-Device": "unregistered-device-id-12345"})
        self.assertEqual(status, 403)
        status, payload, _ = self.call(receiver, "/api/toolbox/inbox", headers=self.device_headers(b))
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(payload)["items"][0]["text_preview"], text)
        status, payload, _ = self.call(receiver, f"/api/toolbox/items/{item_id}/content", headers=self.device_headers(b))
        self.assertEqual(status, 200)
        self.assertEqual(payload.decode("utf-8"), text)
        status, _, _ = self.call(receiver, f"/api/toolbox/items/{item_id}/seen", "PUT", {"seen": True}, headers=self.device_headers(b), json_body=True)
        self.assertEqual(status, 200)
        status, payload, _ = self.call(sender, "/api/toolbox/sent", headers=self.device_headers(a))
        self.assertIsNotNone(json.loads(payload)["items"][0]["recipients"][1]["seen_at"])

        status, _, _ = self.call(receiver, f"/api/toolbox/items/{item_id}", "DELETE", headers=self.device_headers(b))
        self.assertEqual(status, 200)
        status, payload, _ = self.call(receiver, "/api/toolbox/inbox", headers=self.device_headers(b))
        self.assertEqual(json.loads(payload)["items"], [])
        status, payload, _ = self.call(sender, "/api/toolbox/inbox", headers=self.device_headers(a))
        self.assertEqual(len(json.loads(payload)["items"]), 1)
        self.assertEqual(json.loads(payload)["items"][0]["item_id"], item_id)

    def test_file_transfer_download_delete_and_expiry_cleanup(self):
        client = self.signed_in_client()
        a, b = self.device_id("file-a"), self.device_id("file-b")
        self.register(client, a, "File sender")
        self.register(client, b, "File receiver")
        content = b"private file bytes\x00\xff"
        filename = "课程资料-试题.bin"
        status, payload, _ = self.call(
            client, f"/api/toolbox/upload?to={a},{b}&name={__import__('urllib.parse').parse.quote(filename)}",
            "POST", content,
            headers={**self.device_headers(a), "Content-Type": "application/octet-stream"},
        )
        self.assertEqual(status, 201, payload)
        item_id = json.loads(payload)["item_id"]
        status, payload, headers = self.call(client, f"/api/toolbox/items/{item_id}/download", headers=self.device_headers(b))
        self.assertEqual(status, 200)
        self.assertEqual(payload, content)
        self.assertIn("attachment", headers.get("Content-Disposition", ""))
        file_path = self.data_dir / "toolbox-files" / f"{item_id}.bin"
        self.assertTrue(file_path.is_file())
        self.assertEqual(file_path.stat().st_mode & 0o777, 0o600)
        status, _, _ = self.call(client, f"/api/toolbox/items/{item_id}", "DELETE", headers=self.device_headers(b))
        self.assertEqual(status, 200)
        self.assertTrue(file_path.exists(), "the other recipient must retain the shared file")
        status, _, _ = self.call(client, f"/api/toolbox/items/{item_id}", "DELETE", headers=self.device_headers(a))
        self.assertEqual(status, 200)
        self.assertFalse(file_path.exists())

        status, payload, _ = self.call(
            client, f"/api/toolbox/upload?to={a}&name=empty.txt", "POST", b"",
            headers={**self.device_headers(a), "Content-Type": "application/octet-stream"},
        )
        self.assertEqual(status, 201, payload)
        empty_id = json.loads(payload)["item_id"]
        status, payload, _ = self.call(client, f"/api/toolbox/items/{empty_id}/download", headers=self.device_headers(a))
        self.assertEqual(status, 200)
        self.assertEqual(payload, b"")
        status, _, _ = self.call(client, f"/api/toolbox/items/{empty_id}", "DELETE", headers=self.device_headers(a))
        self.assertEqual(status, 200)

        status, payload, _ = self.call(
            client, f"/api/toolbox/upload?to={a}&name=expires.txt", "POST", b"expires",
            headers={**self.device_headers(a), "Content-Type": "application/octet-stream"},
        )
        self.assertEqual(status, 201)
        expired_id = json.loads(payload)["item_id"]
        expired_path = self.data_dir / "toolbox-files" / f"{expired_id}.bin"
        with sqlite3.connect(self.data_dir / "workbench.db") as conn:
            conn.execute("UPDATE toolbox_items SET expires_at='2000-01-01T00:00:00Z' WHERE item_id=?", (expired_id,))
        status, payload, _ = self.call(client, "/api/toolbox/inbox", headers=self.device_headers(a))
        self.assertEqual(json.loads(payload)["items"], [])
        self.assertFalse(expired_path.exists())

    def test_origin_device_binding_and_text_size_limit(self):
        client = self.signed_in_client()
        a = self.device_id("limits")
        self.register(client, a, "Test device")
        status, _, _ = self.call(client, "/api/toolbox/inbox", "GET", headers=self.device_headers(a))
        self.assertEqual(status, 200)
        status, _, _ = self.call(client, "/api/toolbox/devices/current", "PUT", {"name": "new name"}, headers=self.device_headers(a), origin=False, json_body=True)
        self.assertEqual(status, 403)
        oversized = b"x" * (1024 * 1024 + 1)
        status, payload, _ = self.call(
            client, f"/api/toolbox/text?to={a}", "POST", oversized,
            headers={**self.device_headers(a), "Content-Type": "text/plain"},
        )
        self.assertEqual(status, 413, payload)
        self.assertEqual(json.loads(payload)["error"], "Text is limited to 1 MB.")
        with sqlite3.connect(self.data_dir / "workbench.db") as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM toolbox_items").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
