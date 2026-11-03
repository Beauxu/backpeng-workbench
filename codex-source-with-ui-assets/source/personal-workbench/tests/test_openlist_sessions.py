from __future__ import annotations

import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

ROOT = Path(__file__).resolve().parents[1]


class OpenListSessionBridgeTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.observed = []
        cls.upstream_mode = "ok"
        cls.raw_token = "upstream-secret"
        cls.expired_token = "expired-upstream-token"
        cls.forbidden_token = "forbidden-upstream-token"

        class Upstream(BaseHTTPRequestHandler):
            def handle_request(inner):
                length = int(inner.headers.get("Content-Length", "0"))
                body = inner.rfile.read(length) if length else b""
                cls.observed.append(
                    {
                        "path": inner.path,
                        "method": inner.command,
                        "headers": dict(inner.headers),
                        "body": body,
                    }
                )
                path = urlsplit(inner.path).path
                auth = inner.headers.get("Authorization", "")
                status = 200
                payload = {"code": 200, "message": "success", "data": {}}
                content_type = "application/json"

                if path == "/openlist/api/auth/login/hash":
                    payload = {"code": 200, "data": {"token": cls.raw_token}}
                elif path == "/openlist/api/me":
                    if auth == cls.raw_token and cls.upstream_mode == "ok":
                        payload = {"code": 200, "data": {"user": "fixture-admin"}}
                    elif auth == cls.expired_token or (auth == cls.raw_token and cls.upstream_mode == "expired"):
                        status, payload = 401, {"code": 401, "message": "expired", "data": None}
                    elif auth == cls.forbidden_token or (auth == cls.raw_token and cls.upstream_mode == "forbidden"):
                        status, payload = 403, {"code": 403, "message": "forbidden", "data": None}
                    else:
                        status, payload = 401, {"code": 401, "message": "unauthorized", "data": None}
                elif path in {"/openlist/api/fs/list", "/openlist/api/fs/get"}:
                    if auth == cls.raw_token and cls.upstream_mode == "ok":
                        request = json.loads(body or b"{}")
                        payload = {"code": 200, "data": {
                            "path": request.get("path"), "name": "fixture.txt", "is_dir": False,
                        }}
                    elif auth == cls.expired_token or (auth == cls.raw_token and cls.upstream_mode == "expired"):
                        status, payload = 401, {"code": 401, "message": "expired", "data": None}
                    elif auth == cls.forbidden_token or (auth == cls.raw_token and cls.upstream_mode == "forbidden"):
                        status, payload = 403, {"code": 403, "message": "forbidden", "data": None}
                    else:
                        status, payload = 401, {"code": 401, "message": "unauthorized", "data": None}
                elif path.startswith("/openlist/api/admin/"):
                    if auth == cls.raw_token:
                        payload = {"code": 200, "data": {"admin": True}}
                    else:
                        status, payload = 401, {"code": 401, "message": "unauthorized", "data": None}
                elif path == "/openlist/p/baidu/movie.mp4":
                    content_type = "video/mp4"
                    payload = None
                else:
                    payload = {"code": 200, "data": {}}

                if payload is None:
                    raw = b"fixture-video"
                else:
                    raw = json.dumps(payload, separators=(",", ":")).encode()
                inner.send_response(status)
                inner.send_header("Content-Type", content_type)
                inner.send_header("Content-Length", str(len(raw)))
                inner.end_headers()
                if inner.command != "HEAD":
                    inner.wfile.write(raw)

            do_GET = handle_request
            do_POST = handle_request
            do_PUT = handle_request
            do_PATCH = handle_request
            do_DELETE = handle_request
            do_HEAD = handle_request

            def log_message(self, *args):
                pass

        cls.upstream = ThreadingHTTPServer(("127.0.0.1", 0), Upstream)
        cls.upstream.daemon_threads = True
        threading.Thread(target=cls.upstream.serve_forever, daemon=True).start()
        cls.temp = tempfile.TemporaryDirectory(prefix="openlist-session-bridge-")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        cls.origin = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env.update({
            "WORKBENCH_DATA_DIR": cls.temp.name,
            "WORKBENCH_HOST": "127.0.0.1",
            "PORT": str(cls.port),
            "WORKBENCH_COOKIE_SECURE": "0",
            "WORKBENCH_TRUSTED_PROXIES": "",
            "WORKBENCH_OPENLIST_PORT": str(cls.upstream.server_port),
        })
        cls.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")],
            cwd=ROOT,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(70):
            try:
                if cls.request("/health", cookie="")[0] == 200:
                    break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("test workbench did not start")
        status, _, _ = cls.request("/api/setup", "POST", {"password": "bridge-test-passphrase"}, cookie="")
        if status != 200:
            raise RuntimeError("fixture workbench setup failed")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(timeout=5)
        cls.upstream.shutdown()
        cls.upstream.server_close()
        cls.temp.cleanup()

    @classmethod
    def request(cls, path, method="GET", body=None, cookie="", headers=None):
        request_headers = dict(headers or {})
        if path in {"/api/setup", "/api/login"}:
            request_headers.setdefault("Origin", cls.origin)
            body = {"username": "Backpeng", **(body or {})}
        if cookie:
            request_headers["Cookie"] = cookie
        data = json.dumps(body).encode() if body is not None else None
        if data is not None:
            request_headers.setdefault("Content-Type", "application/json")
        conn = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=7)
        try:
            conn.request(method, path, body=data, headers=request_headers)
            response = conn.getresponse()
            return response.status, response.getheaders(), response.read()
        finally:
            conn.close()

    @staticmethod
    def json_body(body):
        return json.loads(body.decode())

    @staticmethod
    def cookie_from(headers):
        for name, value in headers:
            if name.lower() == "set-cookie" and value.startswith("wb_session="):
                return value.split(";", 1)[0]
        raise AssertionError("workbench session cookie missing")

    @classmethod
    def login_workbench(cls):
        status, headers, _ = cls.request("/api/login", "POST", {"password": "bridge-test-passphrase"})
        if status != 200:
            raise AssertionError(f"workbench login failed: {status}")
        return cls.cookie_from(headers)

    def setUp(self):
        self.cookie = self.login_workbench()
        self.observed.clear()

    def openlist_login(self, cookie=None):
        status, headers, body = self.request(
            "/openlist/api/auth/login/hash", "POST", {"username": "fixture", "password": "pw"},
            cookie=cookie or self.cookie, headers={"Origin": self.origin},
        )
        self.assertEqual(status, 200)
        data = self.json_body(body)
        alias = data["data"]["token"]
        self.assertTrue(alias.startswith("wb-openlist-v1."))
        self.assertNotIn(self.raw_token.encode(), body)
        self.assertNotIn(self.raw_token, " ".join(value for _, value in headers))
        return alias

    def bind_alias(self, alias, cookie=None):
        status, _, body = self.request(
            "/openlist/_workbench/session", "POST", cookie=cookie or self.cookie,
            headers={"Origin": self.origin, "Authorization": alias},
        )
        self.assertEqual(status, 200)
        data = self.json_body(body)
        self.assertEqual(data["code"], 200)
        self.assertEqual(data["data"]["token"], alias)

    def test_unlogged_requests_are_401_and_login_returns_opaque_alias(self):
        for path, body in (
            ("/openlist/api/auth/login/hash", {"password": "pw"}),
            ("/openlist/_workbench/session", None),
            ("/openlist/api/fs/list", {"path": "/baidu"}),
            ("/openlist/api/fs/get", {"path": "/baidu/a.txt"}),
        ):
            status, _, _ = self.request(path, "POST", body, headers={"Origin": self.origin})
            self.assertEqual(status, 401, path)

        alias = self.openlist_login()
        self.assertNotEqual(alias, self.raw_token)
        self.assertEqual(self.observed[0]["path"], "/openlist/api/auth/login/hash")
        self.assertEqual(self.observed[0]["headers"].get("Authorization"), None)

    def test_session_endpoint_accepts_alias_and_migrates_existing_raw_token(self):
        alias = self.openlist_login()
        self.bind_alias(alias)
        self.assertEqual(self.observed[-1]["path"], "/openlist/api/me")
        self.assertEqual(self.observed[-1]["headers"].get("Authorization"), self.raw_token)

        self.observed.clear()
        status, _, body = self.request(
            "/openlist/_workbench/session", "POST", cookie=self.cookie,
            headers={"Origin": self.origin, "Authorization": self.raw_token},
        )
        self.assertEqual(status, 200)
        self.assertEqual(self.json_body(body)["data"]["token"], alias)
        self.assertTrue(any(item["path"] == "/openlist/api/me" for item in self.observed))
        me = next(item for item in self.observed if item["path"] == "/openlist/api/me")
        self.assertEqual(me["headers"].get("Authorization"), self.raw_token)

    def test_list_and_get_require_bound_session_and_only_canonical_baidu_paths(self):
        alias = self.openlist_login()
        self.bind_alias(alias)
        self.observed.clear()
        for endpoint in ("/openlist/api/fs/list", "/openlist/api/fs/get"):
            status, _, body = self.request(
                endpoint, "POST", {"path": "/baidu" if endpoint.endswith("list") else "/baidu/a.txt"},
                cookie=self.cookie, headers={"Origin": self.origin},
            )
            self.assertEqual(status, 200)
            self.assertEqual(self.json_body(body)["code"], 200)
            self.assertEqual(self.observed[-1]["headers"].get("Authorization"), self.raw_token)
        for bad_path in ("/other", "/baidu/../other", "/baidu/%2e%2e/other", "/baidu2"):
            status, _, _ = self.request(
                "/openlist/api/fs/list", "POST", {"path": bad_path},
                cookie=self.cookie, headers={"Origin": self.origin},
            )
            self.assertIn(status, (401, 403), bad_path)

        other_cookie = self.login_workbench()
        status, _, _ = self.request(
            "/openlist/api/fs/list", "POST", {"path": "/baidu"}, cookie=other_cookie,
            headers={"Origin": self.origin},
        )
        self.assertIn(status, (401, 403))

    def test_admin_is_not_implicitly_authorized_but_explicit_alias_is_resolved(self):
        alias = self.openlist_login()
        self.bind_alias(alias)
        self.observed.clear()
        status, _, body = self.request(
            "/openlist/api/admin/settings/list", cookie=self.cookie,
        )
        self.assertTrue(status == 401 or (status == 200 and self.json_body(body).get("code") == 401))
        if self.observed:
            self.assertNotEqual(self.observed[-1]["headers"].get("Authorization"), self.raw_token)

        status, _, body = self.request(
            "/openlist/api/admin/settings/list", cookie=self.cookie,
            headers={"Authorization": alias},
        )
        self.assertEqual(status, 200)
        self.assertEqual(self.json_body(body)["code"], 200)
        self.assertEqual(self.observed[-1]["headers"].get("Authorization"), self.raw_token)

        other_cookie = self.login_workbench()
        status, _, _ = self.request(
            "/openlist/api/admin/settings/list", cookie=other_cookie, headers={"Authorization": alias},
        )
        self.assertEqual(status, 401)
        status, _, _ = self.request(
            "/openlist/api/admin/settings/list", cookie="", headers={"Authorization": alias},
        )
        self.assertEqual(status, 401)

    def test_csrf_rejects_mutations_without_legal_origin(self):
        alias = self.openlist_login()
        self.bind_alias(alias)
        for origin in (None, "https://attacker.invalid"):
            headers = {"Authorization": alias}
            if origin:
                headers["Origin"] = origin
            status, _, _ = self.request(
                "/openlist/api/admin/settings/save", "POST", {"x": 1}, self.cookie, headers,
            )
            self.assertEqual(status, 403)
        status, _, _ = self.request(
            "/openlist/_workbench/session", "POST", cookie=self.cookie,
            headers={"Authorization": alias, "Origin": "https://attacker.invalid"},
        )
        self.assertEqual(status, 403)

    def test_401_revokes_bridge_but_403_does_not(self):
        alias = self.openlist_login()
        self.bind_alias(alias)
        self.__class__.upstream_mode = "expired"
        status, _, body = self.request(
            "/openlist/api/fs/list", "POST", {"path": "/baidu"}, cookie=self.cookie,
            headers={"Origin": self.origin, "Authorization": alias},
        )
        self.assertTrue(status == 401 or self.json_body(body).get("code") == 401)
        self.__class__.upstream_mode = "ok"
        status, _, body = self.request(
            "/openlist/api/fs/list", "POST", {"path": "/baidu"}, cookie=self.cookie,
            headers={"Origin": self.origin, "Authorization": alias},
        )
        self.assertTrue(status == 401 or self.json_body(body).get("code") == 401)
        status, _, body = self.request(
            "/openlist/api/fs/list", "POST", {"path": "/baidu"}, cookie=self.cookie,
            headers={"Origin": self.origin},
        )
        self.assertTrue(status == 401 or self.json_body(body).get("code") == 401)

        alias = self.openlist_login()
        self.bind_alias(alias)
        self.__class__.upstream_mode = "forbidden"
        status, _, body = self.request(
            "/openlist/api/fs/list", "POST", {"path": "/baidu"}, cookie=self.cookie,
            headers={"Origin": self.origin, "Authorization": alias},
        )
        self.assertTrue(status == 403 or self.json_body(body).get("code") == 403)
        self.__class__.upstream_mode = "ok"
        status, _, body = self.request(
            "/openlist/api/fs/list", "POST", {"path": "/baidu"}, cookie=self.cookie,
            headers={"Origin": self.origin, "Authorization": alias},
        )
        self.assertEqual(self.json_body(body)["code"], 200)

    def test_both_logout_routes_revoke_bridge(self):
        for logout_path in ("/openlist/api/auth/logout", "/api/logout"):
            alias = self.openlist_login()
            self.bind_alias(alias)
            status, _, _ = self.request(logout_path, "POST", {}, self.cookie, {"Origin": self.origin})
            self.assertEqual(status, 200)
            status, _, _ = self.request(
                "/openlist/api/fs/list", "POST", {"path": "/baidu"}, cookie=self.cookie,
                headers={"Origin": self.origin, "Authorization": alias},
            )
            self.assertIn(status, (401, 403))
            self.cookie = self.login_workbench()

    def test_preview_stream_never_forwards_authorization_or_cookie(self):
        alias = self.openlist_login()
        self.bind_alias(alias)
        self.observed.clear()
        status, _, body = self.request(
            "/openlist/p/baidu/movie.mp4?sign=fixture", "GET", cookie=self.cookie,
            headers={"Authorization": alias},
        )
        self.assertEqual(status, 200)
        self.assertEqual(body, b"fixture-video")
        upstream = self.observed[-1]
        self.assertNotIn("Authorization", upstream["headers"])
        self.assertNotIn("Cookie", upstream["headers"])


if __name__ == "__main__":
    unittest.main()
