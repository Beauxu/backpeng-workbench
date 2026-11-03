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

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from openlist_gateway import _valid_target


class OpenListGatewayTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.observed = []

        class Upstream(BaseHTTPRequestHandler):
            def handle_request(inner):
                length = int(inner.headers.get("Content-Length", "0"))
                body = inner.rfile.read(length) if length else b""
                cls.observed.append({"path": inner.path, "method": inner.command,
                                     "headers": dict(inner.headers), "body": body})
                status, content_type = 200, "application/json"
                headers = []
                if inner.path.startswith("/openlist/@manage"):
                    content_type = "text/html"
                    payload = b'<html><link rel="manifest" href="/openlist/manifest.json"><script>window.OPENLIST_CONFIG={base_path:"/openlist/"}</script><script type="module" src="/openlist/assets/index.js"></script></html>'
                elif inner.path == "/openlist/redirect-local":
                    status, payload = 302, b""
                    headers.append(("Location", "/openlist/@manage/settings"))
                elif inner.path == "/openlist/redirect-away":
                    status, payload = 302, b""
                    headers.append(("Location", "https://example.invalid/steal"))
                elif inner.path == "/openlist/cookies":
                    payload = b'{}'
                    headers.extend([
                        ("Set-Cookie", "openlist_state=fixture; Path=/; Domain=example.invalid"),
                        ("Set-Cookie", "wb_session=upstream-must-not-overwrite; Path=/"),
                    ])
                elif inner.path.startswith("/openlist/p/baidu/"):
                    if "sign=video-sign" not in inner.path:
                        status, payload = 403, b"signature required"
                    elif "force=1" not in inner.path:
                        status, payload = 403, b"proxy not allowed"
                    elif inner.headers.get("Range") == "bytes=0-1023":
                        status, payload = 206, (b"%PDF" + b"p" * 1020) if inner.path.endswith(".pdf?sign=video-sign&force=1") else b"v" * 1024
                        headers.extend([
                            ("Content-Type", "application/pdf" if ".pdf?" in inner.path else "video/mp4"),
                            ("Content-Disposition", 'attachment; filename="movie.mp4"'),
                            ("Content-Range", "bytes 0-1023/2523880452"),
                            ("Accept-Ranges", "bytes"),
                        ])
                    elif ".txt?" in inner.path:
                        status, payload = 200, b"course notes"
                        headers.append(("Content-Type", "text/plain"))
                    else:
                        status, payload = 200, b"video fixture"
                        headers.append(("Content-Type", "video/mp4"))
                elif inner.path == "/openlist/api/fs/get":
                    requested = json.loads(body).get("path", "")
                    payload = json.dumps({"code": 200, "message": "success", "data": {
                        "name": requested.rsplit("/", 1)[-1], "is_dir": False,
                        "sign": "video-sign", "raw_url": "https://nd7.baidupcs.com/file?access_token=fixture-secret"
                    }}).encode()
                elif inner.path == "/openlist/api/fs/list":
                    payload = json.dumps({"code": 200, "data": {"total": 1, "content": [{
                        "name": "Course", "is_dir": True, "size": 7,
                        "sign": "private-signature", "raw_url": "/openlist/p/baidu/Course?sign=private-signature",
                    }]}}).encode()
                elif inner.path == "/openlist/api/auth/login":
                    request_data = json.loads(body or b"{}")
                    if request_data.get("username") == "admin" and request_data.get("password") == "gateway-admin-secret":
                        payload = json.dumps({"code": 200, "data": {"token": "openlist-test-token"}}).encode()
                    else:
                        payload = b'{"code":401,"message":"unauthorized","data":null}'
                elif inner.path.startswith("/openlist/api/admin/") and inner.headers.get("Authorization") != "openlist-test-token":
                    payload = b'{"code":401,"message":"unauthorized","data":null}'
                elif inner.path.startswith("/openlist/assets/"):
                    content_type, payload = "text/javascript", b'console.log("fixture");'
                    if inner.path == "/openlist/assets/large.js":
                        payload *= 1000
                        headers.append(("ETag", '"fixture-v1"'))
                else:
                    payload = json.dumps({"code": 200, "path": inner.path, "method": inner.command}).encode()
                inner.send_response(status)
                inner.send_header("Content-Type", content_type)
                inner.send_header("Content-Length", str(len(payload)))
                for name, value in headers:
                    inner.send_header(name, value)
                inner.end_headers()
                if inner.command != "HEAD":
                    inner.wfile.write(payload)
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
        cls.temp = tempfile.TemporaryDirectory(prefix="openlist-gateway-test-")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        cls.origin = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env.update({"WORKBENCH_DATA_DIR": cls.temp.name, "WORKBENCH_HOST": "127.0.0.1",
                    "PORT": str(cls.port), "WORKBENCH_COOKIE_SECURE": "0",
                    "WORKBENCH_TRUSTED_PROXIES": "",
                    "WORKBENCH_OPENLIST_PORT": str(cls.upstream.server_port)})
        cls.proc = subprocess.Popen([sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(70):
            try:
                if cls.request("/health", cookie="")[0] == 200:
                    break
            except OSError:
                time.sleep(.1)
        else:
            raise RuntimeError("Test workbench did not start")
        status, _, _ = cls.request("/api/setup", "POST", {"password": "gateway-test-passphrase"}, cookie="")
        if status != 200:
            raise RuntimeError("Fixture workbench setup failed")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        cls.proc.wait(timeout=5)
        cls.upstream.shutdown()
        cls.upstream.server_close()
        cls.temp.cleanup()

    @classmethod
    def request(cls, path, method="GET", body=None, cookie="", headers=None):
        req_headers = dict(headers or {})
        if path in {"/api/setup", "/api/login"}:
            req_headers.setdefault("Origin", cls.origin)
            body = {"username": "Backpeng", **(body or {})}
        if cookie:
            req_headers["Cookie"] = cookie
        data = json.dumps(body).encode() if body is not None else None
        if data is not None:
            req_headers.setdefault("Content-Type", "application/json")
        conn = http.client.HTTPConnection("127.0.0.1", cls.port, timeout=5)
        try:
            conn.request(method, path, body=data, headers=req_headers)
            response = conn.getresponse()
            return response.status, response.getheaders(), response.read()
        finally:
            conn.close()

    def setUp(self):
        status, headers, _ = self.request("/api/login", "POST", {"password": "gateway-test-passphrase"})
        self.assertEqual(status, 200)
        self.cookie = dict(headers)["Set-Cookie"].split(";", 1)[0]
        self.observed.clear()

    def test_gateway_requires_workbench_session_for_page_assets_and_api(self):
        status, headers, _ = self.request("/openlist/@manage/settings", headers={"Accept": "text/html"})
        self.assertEqual(status, 303)
        self.assertEqual(dict(headers)["Location"], "/?openlist=1")
        for path in ("/openlist/api/public/settings", "/openlist/assets/index.js", "/openlist/api/admin/settings/list"):
            self.assertEqual(self.request(path, headers={"Authorization": "openlist-test-token"})[0], 401)
        self.assertEqual(self.observed, [])

    def test_native_prefix_html_and_nonce_without_relaxing_workbench_csp(self):
        status, headers, body = self.request("/openlist/@manage/settings", cookie=self.cookie)
        self.assertEqual(status, 200)
        self.assertIn(b'/openlist/assets/index.js', body)
        self.assertEqual(body.count(b'<script nonce="'), 3)
        self.assertLess(body.index(b'__workbenchOpenListHistory'), body.index(b'window.OPENLIST_CONFIG'))
        self.assertIn(b'crossorigin="use-credentials"', body)
        csp = dict(headers)["Content-Security-Policy"]
        self.assertIn("'nonce-", csp)
        self.assertNotIn("script-src 'self' 'unsafe-inline'", csp)
        self.assertEqual(dict(headers)["X-Frame-Options"], "SAMEORIGIN")
        self.assertIn("frame-ancestors 'self'", csp)
        self.assertIn(b"/_workbench/sso", body)
        status, headers, _ = self.request("/", cookie=self.cookie)
        self.assertEqual(status, 200)
        self.assertNotIn("nonce-", dict(headers)["Content-Security-Policy"])
        self.assertNotIn("unsafe-inline", dict(headers)["Content-Security-Policy"])
        self.assertEqual(self.request("/openlist/assets/index.js", cookie=self.cookie)[0], 200)

    def test_hashed_bundle_private_cache_and_conditional_get(self):
        path='/openlist/assets/index-AbCd1234.js'
        status, headers, body=self.request(path,cookie=self.cookie)
        headers=dict(headers)
        self.assertEqual(status,200)
        self.assertEqual(headers['Cache-Control'],'private, max-age=86400, immutable')
        etag=headers['ETag']
        status, headers, body=self.request(path,cookie=self.cookie,headers={'If-None-Match':etag})
        self.assertEqual(status,304)
        self.assertEqual(body,b'')
        self.assertNotIn('Content-Length',dict(headers))
        self.assertEqual(self.request(path,headers={'If-None-Match':etag})[0],401)
        status, headers, body=self.request('/openlist/assets/index.js',cookie=self.cookie)
        self.assertEqual(dict(headers)['Cache-Control'],'private, no-cache')
        status, headers, body=self.request('/openlist/@manage/settings',cookie=self.cookie)
        self.assertEqual(dict(headers)['Cache-Control'],'no-store')

    def test_static_gzip_delivery_round_trip(self):
        import gzip
        path = "/openlist/assets/large.js"
        status, raw_headers, raw = self.request(path, cookie=self.cookie, headers={"Accept-Encoding": "identity"})
        self.assertEqual(status, 200)
        status, headers, compressed = self.request(path, cookie=self.cookie, headers={"Accept-Encoding": "gzip"})
        headers = dict(headers)
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Encoding"], "gzip")
        self.assertEqual(headers["Vary"], "Accept-Encoding")
        self.assertEqual(headers["ETag"], 'W/"fixture-v1"')
        self.assertEqual(int(headers["Content-Length"]), len(compressed))
        self.assertEqual(gzip.decompress(compressed), raw)
        self.assertLess(len(compressed), len(raw))
        status, headers, unchanged = self.request(path, cookie=self.cookie, headers={"Accept-Encoding": "gzip;q=0"})
        self.assertEqual(unchanged, raw)
        self.assertNotIn("Content-Encoding", dict(headers))

    def test_openlist_authorization_is_not_injected_or_bypassed(self):
        path = "/openlist/api/admin/settings/list"
        status, _, body = self.request(path, cookie=self.cookie)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body)["code"], 401)
        self.assertNotIn("Authorization", self.observed[-1]["headers"])
        status, _, body = self.request(path, cookie=self.cookie, headers={"Authorization": "openlist-test-token"})
        self.assertEqual(json.loads(body)["code"], 200)

    def test_workbench_cookie_and_spoofed_forwarding_headers_never_reach_upstream(self):
        self.request("/openlist/api/me", cookie=self.cookie + "; openlist_state=fixture", headers={
            "X-Forwarded-Host": "attacker.invalid", "X-Forwarded-For": "198.51.100.123",
            "X-OpenList-Target": "http://attacker.invalid", "Authorization": "openlist-test-token"})
        headers = self.observed[-1]["headers"]
        self.assertNotIn("wb_session", headers.get("Cookie", ""))
        self.assertEqual(headers.get("Cookie"), "openlist_state=fixture")
        self.assertEqual(headers["X-Forwarded-Host"], f"127.0.0.1:{self.port}")
        self.assertEqual(headers["X-Forwarded-For"], "127.0.0.1")
        self.assertNotIn("X-OpenList-Target", headers)

    def test_mutations_require_same_origin_and_preserve_method_body(self):
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            for origin in (None, "https://attacker.invalid"):
                headers = {"Origin": origin} if origin else {}
                self.assertEqual(self.request("/openlist/api/admin/settings/save", method, {"x": 1}, self.cookie, headers)[0], 403)
            self.assertEqual(self.observed, [])
        for method in ("POST", "PUT", "PATCH", "DELETE"):
            status, _, _ = self.request("/openlist/api/admin/settings/save", method, {"x": 1}, self.cookie,
                                        {"Origin": self.origin, "Authorization": "openlist-test-token"})
            self.assertEqual(status, 200)
            self.assertEqual(self.observed[-1]["method"], method)
            self.assertEqual(json.loads(self.observed[-1]["body"]), {"x": 1})

    def test_cookie_scope_isolated_and_upstream_cannot_replace_workbench_session(self):
        status, headers, _ = self.request("/openlist/cookies", cookie=self.cookie, headers={"X-Forwarded-Proto": "https"})
        cookies = [value for name, value in headers if name.lower() == "set-cookie"]
        self.assertEqual(status, 200)
        self.assertEqual(len(cookies), 1)
        self.assertIn("Path=/openlist/", cookies[0])
        self.assertIn("SameSite=Strict", cookies[0])
        self.assertIn("HttpOnly", cookies[0])
        self.assertNotIn("Secure", cookies[0])
        self.assertEqual(self.observed[-1]["headers"]["X-Forwarded-Proto"], "http")
        self.assertNotIn("Domain=", cookies[0])
        self.assertNotIn("wb_session", cookies[0])

    def test_redirects_cannot_escape_fixed_gateway(self):
        status, headers, _ = self.request("/openlist/redirect-local", cookie=self.cookie)
        self.assertEqual(status, 302)
        self.assertEqual(dict(headers)["Location"], "/openlist/@manage/settings")
        self.assertEqual(self.request("/openlist/redirect-away", cookie=self.cookie)[0], 502)

    def test_signed_baidu_video_is_range_streamed_without_forwarding_admin_credentials(self):
        path = "/openlist/p/baidu/movie.mp4?sign=video-sign"
        status, headers, body = self.request(path, cookie=self.cookie, headers={
            "Range": "bytes=0-1023", "Authorization": "openlist-test-token"})
        self.assertEqual(status, 206)
        self.assertEqual(len(body), 1024)
        self.assertEqual(dict(headers)["Content-Range"], "bytes 0-1023/2523880452")
        self.assertEqual(dict(headers)["Accept-Ranges"], "bytes")
        self.assertNotIn("Content-Disposition", dict(headers))
        observed = self.observed[-1]
        self.assertIn("force=1", observed["path"])
        self.assertEqual(observed["headers"].get("Range"), "bytes=0-1023")
        self.assertNotIn("Authorization", observed["headers"])
        self.assertNotIn("Cookie", observed["headers"])

    def test_signed_baidu_pdf_and_text_are_inline_streamed_with_safe_types(self):
        status, headers, body = self.request("/openlist/p/baidu/lesson.pdf?sign=video-sign", cookie=self.cookie, headers={"Range": "bytes=0-1023"})
        self.assertEqual(status, 206)
        self.assertEqual(len(body), 1024)
        self.assertEqual(dict(headers)["Content-Type"], "application/pdf")
        self.assertEqual(dict(headers)["Content-Range"], "bytes 0-1023/2523880452")
        self.assertNotIn("Content-Disposition", dict(headers))
        self.assertIn("force=1", self.observed[-1]["path"])
        self.assertNotIn("Cookie", self.observed[-1]["headers"])

        status, headers, body = self.request("/openlist/p/baidu/notes.txt?sign=video-sign", cookie=self.cookie)
        self.assertEqual(status, 200)
        self.assertEqual(body, b"course notes")
        self.assertEqual(dict(headers)["Content-Type"], "text/plain; charset=utf-8")
        self.assertEqual(dict(headers)["X-Content-Type-Options"], "nosniff")

    def test_workbench_file_list_api_is_proxied_without_leaking_session_cookie(self):
        status, _, body = self.request("/openlist/api/fs/list", "POST", {"path": "/baidu", "page": 1, "per_page": 100}, self.cookie, {"Origin": self.origin})
        self.assertEqual(status, 200)
        self.assertEqual(self.observed[-1]["path"], "/openlist/api/fs/list")
        self.assertEqual(self.observed[-1]["method"], "POST")
        self.assertEqual(json.loads(self.observed[-1]["body"])["path"], "/baidu")
        self.assertNotIn("wb_session", self.observed[-1]["headers"].get("Cookie", ""))

    def test_successful_list_is_cached_without_signatures_and_cache_stays_authenticated(self):
        status, _, body = self.request("/openlist/api/fs/list", "POST", {
            "path": "/baidu", "page": 1, "per_page": 100,
        }, self.cookie, {"Origin": self.origin})
        self.assertEqual(status, 200)
        status, _, cached_body = self.request(
            "/api/learner/material-cache?path=%2Fbaidu&page=1&per_page=100", cookie=self.cookie,
        )
        self.assertEqual(status, 200)
        cached = json.loads(cached_body)
        self.assertTrue(cached["cached"])
        self.assertEqual(cached["data"]["content"], [{"name": "Course", "is_dir": True, "size": 7}])
        self.assertNotIn("private-signature", cached_body.decode())
        self.assertEqual(self.request("/api/learner/material-cache?path=%2Fbaidu&page=1&per_page=100")[0], 401)

    def test_baidu_video_requires_workbench_session_and_file_signature(self):
        path = "/openlist/p/baidu/movie.mp4?sign=video-sign"
        self.assertEqual(self.request(path)[0], 401)
        self.assertEqual(self.observed, [])
        status, _, body = self.request("/openlist/p/baidu/movie.mp4", cookie=self.cookie)
        self.assertEqual(status, 403)
        self.assertIn(b"signature", body)
        for suffix in ("pdf", "txt"):
            self.assertEqual(self.request(f"/openlist/p/baidu/notes.{suffix}")[0], 401)
            status, _, body = self.request(f"/openlist/p/baidu/notes.{suffix}", cookie=self.cookie)
            self.assertEqual(status, 403)
            self.assertIn(b"signature", body)
        self.assertEqual(self.observed, [])

    def test_only_supported_baidu_preview_metadata_gets_same_origin_signed_proxy_url(self):
        headers = {"Authorization": "openlist-test-token", "Origin": self.origin}
        for path, should_rewrite in (("/baidu/movie.mp4", True), ("/baidu/notes.pdf", True), ("/baidu/notes.txt", True), ("/baidu/archive.zip", False), ("/elsewhere/movie.mp4", False)):
            status, _, body = self.request("/openlist/api/fs/get", "POST", {"path": path}, self.cookie, headers)
            self.assertEqual(status, 200)
            url = json.loads(body)["data"]["raw_url"]
            if should_rewrite:
                self.assertTrue(url.startswith("/openlist/p" + path + "?sign="))
                self.assertNotIn("baidupcs.com", url)
                self.assertNotIn("access_token", url)
            else:
                self.assertTrue(url.startswith("https://nd7.baidupcs.com/"))

    def test_non_baidu_video_and_unsupported_baidu_files_are_not_forced_into_stream_proxy(self):
        self.request("/openlist/p/other/movie.mp4?sign=video-sign", cookie=self.cookie)
        self.assertNotIn("force=1", self.observed[-1]["path"])
        self.request("/openlist/p/baidu/archive.zip?sign=video-sign", cookie=self.cookie)
        self.assertNotIn("force=1", self.observed[-1]["path"])

    def test_encoded_traversal_and_oversized_body_are_rejected(self):
        for path in ("/openlist/../api/data", "/openlist/%2e%2e/api/data", "/openlist/%252e%252e/api/data", "/openlist/%5capi"):
            self.assertEqual(self.request(path, cookie=self.cookie)[0], 400)
        self.assertEqual(self.observed, [])
        self.assertFalse(_valid_target("http://attacker.invalid/openlist/api/me"))
        self.assertEqual(self.request("/openlist/api/admin/save", "POST", cookie=self.cookie,
                                     headers={"Origin": self.origin, "Content-Length": "2097153"})[0], 413)

    def test_workbench_routes_still_use_workbench_and_logout_revokes_gateway(self):
        status, _, body = self.request("/api/data", cookie=self.cookie)
        self.assertEqual(status, 200)
        self.assertIn("identities", json.loads(body))
        self.assertEqual(self.observed, [])
        self.assertEqual(self.request("/api/logout", "POST", {}, self.cookie, {"Origin": self.origin})[0], 200)
        self.assertEqual(self.request("/openlist/api/me", cookie=self.cookie, headers={"Authorization": "openlist-test-token"})[0], 401)
        self.assertEqual(self.observed, [])

    def test_workbench_session_can_issue_openlist_alias_without_exposing_password(self):
        secret = Path(self.temp.name) / "openlist" / ".workbench-admin"
        secret.parent.mkdir(parents=True, exist_ok=True)
        secret.write_text("gateway-admin-secret\n", encoding="utf-8")
        status, _, body = self.request("/openlist/_workbench/sso", "POST", {}, self.cookie, {"Origin": self.origin})
        self.assertEqual(status, 200)
        token = json.loads(body)["data"]["token"]
        self.assertTrue(token.startswith("wb-openlist-v1."))
        self.assertNotIn(b"gateway-admin-secret", body)
        self.assertEqual(self.observed[-1]["path"], "/openlist/api/auth/login")
        self.assertEqual(json.loads(self.observed[-1]["body"])["password"], "gateway-admin-secret")
        status, _, body = self.request("/openlist/api/admin/settings/list", cookie=self.cookie,
                                        headers={"Authorization": token, "Origin": self.origin})
        self.assertEqual(status, 200)
        self.assertEqual(self.observed[-1]["headers"].get("Authorization"), "openlist-test-token")


if __name__ == "__main__":
    unittest.main()
