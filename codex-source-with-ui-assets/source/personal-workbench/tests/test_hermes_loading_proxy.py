import gzip
import io
import json
import sys
import threading
import urllib.error
import urllib.request
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest import mock

sys.path.insert(0, "/workspace/personal-workbench")
import hermes_proxy


class FakeResponse:
    def __init__(self, status=200, body=b"", headers=None):
        self.status = status
        self._body = body
        self._headers = list(headers or [])
        self._offset = 0

    def getheader(self, name, default=None):
        for key, value in self._headers:
            if key.lower() == name.lower():
                return value
        return default

    def getheaders(self):
        return list(self._headers)

    def read1(self, size=-1):
        if self._offset >= len(self._body):
            return b""
        end = len(self._body) if size < 0 else min(len(self._body), self._offset + size)
        chunk = self._body[self._offset:end]
        self._offset = end
        return chunk

    read = read1


class FakeHTTPConnection:
    def __init__(self, response):
        self.response = response
        self.requests = []
        self.closed = False

    def request(self, method, target, body=None, headers=None):
        self.requests.append((method, target, body, headers))

    def getresponse(self):
        return self.response

    def close(self):
        self.closed = True


class FakeHandler:
    def __init__(self, path, command="GET"):
        self.path = path
        self.command = command
        self.headers = {}
        self.rfile = io.BytesIO()
        self.wfile = io.BytesIO()
        self.sent_status = None
        self.sent_headers = []
        self.ended = False
        self.close_connection = False
        self._request_csp = None
        self._hermes_proxy = False

    def reject_blocked_ip(self):
        return False

    def require_auth(self):
        return True

    def send_response(self, status):
        self.sent_status = status

    def send_header(self, name, value):
        self.sent_headers.append((name, value))

    def end_headers(self):
        self.ended = True

    def send_error_json(self, status, message):
        self.sent_status = status
        self.send_header("Content-Type", "application/json")
        self.end_headers()

    def header(self, name):
        return [value for key, value in self.sent_headers if key.lower() == name.lower()]


class HermesLoadingProxyTests(unittest.TestCase):
    def run_proxy(self, path, response, method="GET", headers=None):
        handler = FakeHandler(path, method)
        handler.headers.update(headers or {})
        conn = FakeHTTPConnection(response)
        with mock.patch.object(hermes_proxy, "_upstream", return_value=(conn, "/api", "http://upstream.test")):
            handled = hermes_proxy.route_hermes_proxy(handler, lambda _handler: True)
        return handler, conn, handled

    def test_root_redirect_preserves_query(self):
        handler, conn, handled = self.run_proxy("/hermes/?session_id=s1", FakeResponse())
        self.assertTrue(handled)
        self.assertEqual(handler.sent_status, 200)
        # The slash-root is proxied; the no-slash root is the redirect case.
        handler = FakeHandler("/hermes?session_id=s1")
        self.assertTrue(hermes_proxy.route_hermes_proxy(handler, lambda _handler: True))
        self.assertEqual(handler.sent_status, 308)
        self.assertEqual(handler.header("Location"), ["/hermes/?session_id=s1"])
        self.assertEqual(conn.requests[0][1], "/api/?session_id=s1")

    def test_worker_get_query_sets_worker_csp_and_hides_scope_header(self):
        body = b"console.log('worker')"
        response = FakeResponse(200, body, [
            ("Content-Type", "application/javascript; charset=utf-8"),
            ("Content-Length", str(len(body))),
            ("Service-Worker-Allowed", "/"),
            ("X-Content-Type-Options", "nosniff"),
        ])
        handler, conn, handled = self.run_proxy("/hermes/sw.js?session_id=s1", response)
        self.assertTrue(handled)
        self.assertEqual(handler.sent_status, 200)
        self.assertIn("default-src 'none'", handler._request_csp)
        self.assertIn("connect-src 'self'", handler._request_csp)
        self.assertEqual(handler.header("Service-Worker-Allowed"), [])
        output = handler.wfile.getvalue()
        self.assertIn(hermes_proxy._SERVICE_WORKER_POLICY_MARKER, output)
        self.assertTrue(output.endswith(body))
        self.assertEqual(handler.header("Content-Length"), [str(len(output))])
        self.assertEqual(conn.requests[0][1], "/api/sw.js?session_id=s1")

    def test_head_worker_sets_worker_csp_without_reading_body(self):
        body = b"ignored"
        response = FakeResponse(200, body, [
            ("Content-Type", "application/javascript"),
            ("Content-Length", str(len(body))),
        ])
        handler, _conn, handled = self.run_proxy("/hermes/sw.js?cache=1", response, "HEAD")
        self.assertTrue(handled)
        self.assertEqual(handler.sent_status, 200)
        self.assertIn("default-src 'none'", handler._request_csp)
        self.assertEqual(handler.wfile.getvalue(), b"")
        self.assertEqual(
            handler.header("Content-Length"),
            [str(len(body) + len(hermes_proxy._SERVICE_WORKER_POLICY_MARKER))],
        )

    def test_non_worker_js_wrong_mime_and_not_found_do_not_relax_csp(self):
        cases = [
            ("/hermes/app.js", 200, "application/javascript"),
            ("/hermes/sw.js", 200, "text/plain"),
            ("/hermes/sw.js", 404, "application/javascript"),
        ]
        for path, status, mime in cases:
            with self.subTest(path=path, status=status, mime=mime):
                body = b"body"
                handler, _conn, handled = self.run_proxy(
                    path, FakeResponse(status, body, [("Content-Type", mime), ("Content-Length", str(len(body)))])
                )
                self.assertTrue(handled)
                self.assertIsNone(handler._request_csp)
                self.assertEqual(handler.wfile.getvalue(), body)
                self.assertEqual(handler.header("Content-Length"), [str(len(body))])

    def test_html_get_sets_nonce_csp_but_does_not_forward_upstream_csp_or_scope(self):
        html = b"<html><head></head><body><script>boot()</script></body></html>"
        response = FakeResponse(200, html, [
            ("Content-Type", "text/html; charset=utf-8"),
            ("Content-Security-Policy", "default-src *"),
            ("Service-Worker-Allowed", "/"),
        ])
        handler, _conn, handled = self.run_proxy("/hermes/?x=1", response)
        self.assertTrue(handled)
        self.assertEqual(handler.sent_status, 200)
        self.assertIsNotNone(handler._request_csp)
        self.assertIn("script-src 'self' 'nonce-", handler._request_csp)
        self.assertEqual(handler.header("Content-Security-Policy"), [])
        self.assertEqual(handler.header("Service-Worker-Allowed"), [])
        self.assertIn(b'nonce="', handler.wfile.getvalue())

    def test_worker_csp_is_not_set_for_non_200_response_even_with_query(self):
        response = FakeResponse(302, b"", [
            ("Content-Type", "application/javascript"),
            ("Location", "http://upstream.test/sw.js"),
            ("Service-Worker-Allowed", "/"),
        ])
        handler, _conn, handled = self.run_proxy("/hermes/sw.js?x=1", response)
        self.assertTrue(handled)
        self.assertIsNone(handler._request_csp)
        self.assertEqual(handler.header("Service-Worker-Allowed"), [])

    def test_static_javascript_css_svg_and_json_are_gzipped_for_accepting_clients(self):
        cases = [
            ("app.js", "application/javascript; charset=utf-8"),
            ("style.css", "text/css; charset=utf-8"),
            ("icon.svg", "image/svg+xml"),
            ("catalog.json", "application/json"),
        ]
        body = (b"const staticFixture = 'repeated asset content';\n" * 200)
        for filename, content_type in cases:
            with self.subTest(filename=filename):
                response = FakeResponse(200, body, [
                    ("Content-Type", content_type),
                    ("Content-Length", str(len(body))),
                    ("Vary", "Origin"),
                ])
                handler, _conn, handled = self.run_proxy(
                    f"/hermes/static/{filename}?rev=test",
                    response,
                    headers={"Accept-Encoding": "br, gzip;q=0.8"},
                )
                self.assertTrue(handled)
                self.assertEqual(handler.sent_status, 200)
                self.assertEqual(gzip.decompress(handler.wfile.getvalue()), body)
                self.assertEqual(handler.header("Content-Encoding"), ["gzip"])
                self.assertIn("Accept-Encoding", handler.header("Vary")[0])
                self.assertIn("Origin", handler.header("Vary")[0])
                self.assertRegex(handler.header("ETag")[0], r'^"[a-f0-9]{64}"$')
                self.assertEqual(
                    handler.header("Cache-Control"),
                    ["private, max-age=300, must-revalidate"],
                )

    def test_static_etag_match_returns_bodyless_304(self):
        body = b"const app = 'unchanged';"
        headers = {"Accept-Encoding": "gzip"}
        first, _conn, _handled = self.run_proxy(
            "/hermes/static/app.js", FakeResponse(200, body, [
                ("Content-Type", "application/javascript"),
                ("Content-Length", str(len(body))),
            ]), headers=headers,
        )
        etag = first.header("ETag")[0]
        second, _conn, handled = self.run_proxy(
            "/hermes/static/app.js", FakeResponse(200, body, [
                ("Content-Type", "application/javascript"),
                ("Content-Length", str(len(body))),
            ]), headers={**headers, "If-None-Match": etag},
        )
        self.assertTrue(handled)
        self.assertEqual(second.sent_status, 304)
        self.assertEqual(second.wfile.getvalue(), b"")
        self.assertEqual(second.header("ETag"), [etag])
        self.assertEqual(second.header("Content-Length"), [])
        self.assertEqual(
            second.header("Cache-Control"),
            ["private, max-age=300, must-revalidate"],
        )

    def test_static_resource_without_gzip_support_is_cached_uncompressed(self):
        body = b"/* small asset */"
        handler, _conn, handled = self.run_proxy(
            "/hermes/static/style.css", FakeResponse(200, body, [
                ("Content-Type", "text/css"),
                ("Content-Length", str(len(body))),
            ]),
        )
        self.assertTrue(handled)
        self.assertEqual(handler.wfile.getvalue(), body)
        self.assertEqual(handler.header("Content-Encoding"), [])
        self.assertEqual(len(handler.header("ETag")), 1)
        self.assertEqual(handler.header("Cache-Control"), [
            "private, max-age=300, must-revalidate",
        ])

    def test_api_sse_and_static_html_remain_uncompressed_and_no_store(self):
        cases = [
            ("/hermes/api/models", "application/json", b'{"models":[]}'),
            ("/hermes/api/session", "application/json", b'{"session":"synthetic"}'),
            ("/hermes/api/events", "text/event-stream", b"data: synthetic\n\n"),
            ("/hermes/static/fallback", "text/html", b"<html>fallback</html>"),
        ]
        for path, content_type, body in cases:
            with self.subTest(path=path):
                handler, _conn, handled = self.run_proxy(
                    path, FakeResponse(200, body, [
                        ("Content-Type", content_type),
                        ("Content-Length", str(len(body))),
                    ]), headers={"Accept-Encoding": "gzip"},
                )
                self.assertTrue(handled)
                self.assertEqual(handler.sent_status, 200)
                self.assertEqual(handler.header("Cache-Control"), ["no-store"])
                self.assertEqual(handler.header("Content-Encoding"), [])
                self.assertEqual(handler.header("ETag"), [])
                if path.endswith("fallback"):
                    self.assertIsNotNone(handler._request_csp)
                else:
                    self.assertEqual(handler.wfile.getvalue(), body)


class HermesRequestHeaderPolicyTests(unittest.TestCase):
    def test_application_headers_pass_but_security_routing_and_unapproved_cookies_do_not(self):
        request_headers = {
            "Accept": "application/json",
            "Accept-Language": "zh-CN",
            "Authorization": "Bearer hermes-credential",
            "Content-Type": "application/json",
            "Cookie": (
                "hermes_session=approved; hermes_profile=dark; "
                "wb_session=workbench-secret; openlist_session=openlist-secret; other=unapproved"
            ),
            "Origin": "https://workbench.example",
            "Referer": "https://workbench.example/hermes/api/chat?private=1",
            "Host": "attacker.example",
            "Content-Length": "0",
            "Accept-Encoding": "gzip",
            "Forwarded": "for=198.51.100.2;host=attacker.example;proto=http",
            "X-Forwarded-For": "198.51.100.2",
            "X-Forwarded-Host": "attacker.example",
            "X-Forwarded-Port": "8787",
            "X-Forwarded-Proto": "http",
            "X-Forwarded-Custom": "must-not-pass",
            "X-Real-IP": "198.51.100.2",
            "Proxy-Authorization": "Basic unrelated",
            "TE": "trailers",
            "Connection": "X-Hermes-Hop-Only, keep-alive",
            "X-Hermes-API-Key": "hermes-app-credential",
            "X-Hermes-Client-ID": "client-123",
            "X-Hermes-Hop-Only": "must-not-pass",
            "X-CSRF-Token": "csrf-value",
            "X-Unapproved-App-Header": "must-not-pass",
        }
        handler, conn, handled = HermesLoadingProxyTests().run_proxy(
            "/hermes/chat", FakeResponse(), headers=request_headers,
        )
        self.assertTrue(handled)
        forwarded = conn.requests[0][3]
        self.assertEqual(forwarded["Authorization"], "Bearer hermes-credential")
        self.assertEqual(forwarded["X-Hermes-API-Key"], "hermes-app-credential")
        self.assertEqual(forwarded["X-Hermes-Client-ID"], "client-123")
        self.assertEqual(forwarded["X-CSRF-Token"], "csrf-value")
        self.assertEqual(forwarded["Accept"], "application/json")
        self.assertEqual(forwarded["Accept-Language"], "zh-CN")
        self.assertEqual(forwarded["Content-Type"], "application/json")
        self.assertEqual(forwarded["Origin"], "http://upstream.test")
        self.assertEqual(forwarded["Referer"], "http://upstream.test/api/chat")
        self.assertEqual(forwarded["Cookie"], "hermes_session=approved; hermes_profile=dark")
        for blocked in (
            "Host", "Content-Length", "Accept-Encoding", "Forwarded",
            "X-Forwarded-For", "X-Forwarded-Host", "X-Forwarded-Port",
            "X-Forwarded-Proto", "X-Forwarded-Custom",
            "X-Real-IP", "Proxy-Authorization", "TE", "Connection",
            "X-Hermes-Hop-Only", "X-Unapproved-App-Header",
        ):
            self.assertFalse(any(name.lower() == blocked.lower() for name in forwarded), blocked)
        self.assertEqual(handler.sent_status, 200)

    def test_all_static_hop_by_hop_headers_are_stripped(self):
        handler = FakeHandler("/hermes/api/models")
        handler.headers.update({
            "Connection": "X-Hermes-Connection-Only",
            "Keep-Alive": "timeout=5",
            "Proxy-Authenticate": "Basic realm=proxy",
            "Proxy-Authorization": "Basic unrelated",
            "TE": "trailers",
            "Trailer": "X-Checksum",
            "Transfer-Encoding": "chunked",
            "Upgrade": "websocket",
            "Host": "attacker.example",
            "Content-Length": "0",
            "Accept-Encoding": "gzip",
            "Authorization": "Bearer allowed",
            "X-Hermes-Connection-Only": "must-not-pass",
        })
        forwarded = hermes_proxy._request_headers(
            handler, "http://127.0.0.1:8787", "/api/models",
        )
        for blocked in (
            "Connection", "Keep-Alive", "Proxy-Authenticate", "Proxy-Authorization",
            "TE", "Trailer", "Transfer-Encoding", "Upgrade", "Host",
            "Content-Length", "Accept-Encoding", "X-Hermes-Connection-Only",
        ):
            self.assertFalse(any(name.lower() == blocked.lower() for name in forwarded), blocked)
        self.assertEqual(forwarded["Authorization"], "Bearer allowed")

    def test_authorization_does_not_bypass_workbench_login(self):
        handler = FakeHandler("/hermes/api/models")
        handler.headers["Authorization"] = "Bearer application-token"

        def deny_auth():
            handler.send_error_json(401, "Unauthorized")
            return False

        handler.require_auth = deny_auth
        with mock.patch.object(hermes_proxy, "_upstream") as upstream:
            handled = hermes_proxy.route_hermes_proxy(handler, lambda _handler: True)
        self.assertTrue(handled)
        self.assertEqual(handler.sent_status, 401)
        upstream.assert_not_called()

    def test_default_upstream_is_still_loopback_8787_and_non_loopback_is_rejected(self):
        with mock.patch.dict("os.environ", {}, clear=True):
            connection, base_path, origin = hermes_proxy._upstream()
            try:
                self.assertEqual(connection.host, "127.0.0.1")
                self.assertEqual(connection.port, 8787)
                self.assertEqual(base_path, "")
                self.assertEqual(origin, "http://127.0.0.1:8787")
            finally:
                connection.close()

        with mock.patch.dict(
            "os.environ",
            {"WORKBENCH_HERMES_API_URL": "http://203.0.113.9:8787"},
            clear=True,
        ):
            with self.assertRaisesRegex(ValueError, "loopback"):
                hermes_proxy._upstream()


class HermesStaticProxyHTTPTests(unittest.TestCase):
    def test_local_http_auth_gzip_etag_and_api_sse_isolation(self):
        static_body = b"const localAsset = 'fixture';\n" * 100
        upstream_requests = []

        class UpstreamHandler(BaseHTTPRequestHandler):
            def do_GET(self):
                upstream_requests.append(self.path)
                if self.path == "/static/app.js":
                    content_type, body = "application/javascript", static_body
                elif self.path == "/api/models":
                    content_type, body = "application/json", b'{"models":[]}'
                elif self.path == "/api/session":
                    content_type, body = "application/json", b'{"session":"synthetic"}'
                elif self.path == "/api/events":
                    content_type, body = "text/event-stream", b"data: synthetic\n\n"
                else:
                    content_type, body = "text/plain", b"not found"
                self.send_response(200 if self.path != "/missing" else 404)
                self.send_header("Content-Type", content_type)
                self.send_header("Content-Length", str(len(body)))
                self.send_header("Cache-Control", "no-store")
                if self.path.startswith("/static/"):
                    self.send_header("Vary", "Origin")
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_args):
                pass

        class ProxyHandler(BaseHTTPRequestHandler):
            def reject_blocked_ip(self):
                return False

            def require_auth(self):
                if "wb_session=approved" in self.headers.get("Cookie", ""):
                    return True
                self.send_error_json(401, "Unauthorized")
                return False

            def send_error_json(self, status, message):
                body = json.dumps({"error": message}).encode("utf-8")
                self.send_response(status)
                self.send_header("Content-Type", "application/json")
                self.send_header("Cache-Control", "no-store")
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def do_GET(self):
                hermes_proxy.route_hermes_proxy(self, lambda _handler: True)

            def log_message(self, *_args):
                pass

        upstream = ThreadingHTTPServer(("127.0.0.1", 0), UpstreamHandler)
        proxy = None
        threads = []
        try:
            with mock.patch.dict(
                "os.environ",
                {"WORKBENCH_HERMES_API_URL": f"http://127.0.0.1:{upstream.server_port}"},
            ):
                proxy = ThreadingHTTPServer(("127.0.0.1", 0), ProxyHandler)
                for http_server in (upstream, proxy):
                    thread = threading.Thread(target=http_server.serve_forever, daemon=True)
                    thread.start()
                    threads.append(thread)

                base = f"http://127.0.0.1:{proxy.server_port}"

                def fetch(path, headers):
                    request = urllib.request.Request(base + path, headers=headers)
                    try:
                        with urllib.request.urlopen(request, timeout=3) as response:
                            return response.status, response.headers, response.read()
                    except urllib.error.HTTPError as error:
                        return error.code, error.headers, error.read()

                status, _headers, _body = fetch(
                    "/hermes/static/app.js", {"Accept-Encoding": "gzip"},
                )
                self.assertEqual(status, 401)
                self.assertEqual(upstream_requests, [])

                authorized = {
                    "Cookie": "wb_session=approved",
                    "Accept-Encoding": "gzip",
                }
                status, headers, body = fetch("/hermes/static/app.js", authorized)
                self.assertEqual(status, 200)
                self.assertEqual(gzip.decompress(body), static_body)
                self.assertEqual(headers.get("Content-Encoding"), "gzip")
                self.assertEqual(
                    headers.get("Cache-Control"),
                    "private, max-age=300, must-revalidate",
                )
                self.assertIn("Accept-Encoding", headers.get("Vary", ""))
                self.assertIn("Origin", headers.get("Vary", ""))
                etag = headers.get("ETag")
                self.assertTrue(etag)

                status, headers, body = fetch(
                    "/hermes/static/app.js",
                    {**authorized, "If-None-Match": etag},
                )
                self.assertEqual(status, 304)
                self.assertEqual(body, b"")
                self.assertEqual(headers.get("ETag"), etag)

                for path, expected_body in (
                    ("/hermes/api/models", b'{"models":[]}'),
                    ("/hermes/api/session", b'{"session":"synthetic"}'),
                    ("/hermes/api/events", b"data: synthetic\n\n"),
                ):
                    with self.subTest(path=path):
                        status, headers, body = fetch(path, authorized)
                        self.assertEqual(status, 200)
                        self.assertEqual(body, expected_body)
                        self.assertEqual(headers.get("Cache-Control"), "no-store")
                        self.assertIsNone(headers.get("Content-Encoding"))
                        self.assertIsNone(headers.get("ETag"))
        finally:
            if proxy is not None:
                proxy.shutdown()
                proxy.server_close()
            upstream.shutdown()
            upstream.server_close()
            for thread in threads:
                thread.join(timeout=2)


if __name__ == "__main__":
    unittest.main()
