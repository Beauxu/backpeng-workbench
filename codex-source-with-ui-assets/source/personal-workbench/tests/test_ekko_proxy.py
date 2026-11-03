from __future__ import annotations

import base64
import hashlib
import io
import unittest
from unittest.mock import patch

import ekko_proxy as ep


class FakeResponse:
    def __init__(self, status=200, headers=None, body=b"ok"):
        self.status = status
        self.reason = "OK"
        self._headers = headers or []
        self._body = io.BytesIO(body)

    def getheaders(self):
        return self._headers

    def getheader(self, name, default=None):
        for key, value in self._headers:
            if key.lower() == name.lower():
                return value
        return default

    def read(self, length=-1):
        return self._body.read(length)


class FakeConn:
    response = FakeResponse()
    calls = []

    def __init__(self, host, port, timeout=None):
        self.host, self.port = host, port

    def request(self, method, target, body=None, headers=None):
        self.calls.append((method, target, body, headers))

    def getresponse(self):
        return self.response

    def close(self):
        pass


class FakeHandler:
    def __init__(self, path="/ekko/api/x", method="GET", headers=None, body=b""):
        self.path, self.command = path, method
        self.headers = {key.lower(): value for key, value in (headers or {}).items()}
        self.rfile, self.wfile = io.BytesIO(body), io.BytesIO()
        self.events = []
        self.blocked = False
        self.authed = True
        self.connection = None
        self.close_connection = False
        self._ekko_proxy = False

    def reject_blocked_ip(self):
        if self.blocked:
            self.send_error_json(429, "Blocked")
        return self.blocked

    def require_auth(self):
        if not self.authed:
            self.send_error_json(401, "Please sign in.")
        return self.authed

    def authenticated(self):
        return self.authed

    def send_response(self, status, reason=None):
        self.events.append(("status", status))

    def send_header(self, key, value):
        self.events.append((key.lower(), value))

    def end_headers(self):
        self.events.append(("end",))

    def send_error_json(self, status, message):
        self.events.append(("error", status, message))

    def send_error(self, status, message=""):
        self.events.append(("error", status, message))


class ProxyTests(unittest.TestCase):
    def setUp(self):
        FakeConn.calls = []
        FakeConn.response = FakeResponse()
        self.valid = lambda _handler: True
        # Never read real signing credentials from the development instance.
        signer = patch.object(ep, "issue_workbench_token", return_value={"token": "fresh-workbench-jwt"})
        self.signer = signer.start()
        self.addCleanup(signer.stop)

    def test_unauthenticated_or_blocked_requests_never_reach_upstream(self):
        for blocked, authed, expected in ((False, False, 401), (True, True, 429)):
            handler = FakeHandler(headers={"Host": "workbench.test"})
            handler.blocked, handler.authed = blocked, authed
            if blocked:
                handler.send_error_json = lambda status, message: handler.events.append(("error", 429, message))
            with patch.object(ep.http.client, "HTTPConnection", FakeConn):
                self.assertTrue(ep.route_ekko_proxy(handler, self.valid))
            self.assertEqual(FakeConn.calls, [])
            self.assertTrue(any(event[0] == "error" and event[1] == expected for event in handler.events))

    def test_wrong_origin_for_mutation_is_403_without_upstream(self):
        handler = FakeHandler("/ekko/api/x", "POST", {"Host": "workbench.test", "Content-Length": "3"}, b"abc")
        with patch.object(ep.http.client, "HTTPConnection", FakeConn):
            self.assertTrue(ep.route_ekko_proxy(handler, lambda _handler: False))
        self.assertEqual(FakeConn.calls, [])
        self.assertTrue(any(event[0] == "error" and event[1] == 403 for event in handler.events))

    def test_unmatched_route_is_not_claimed(self):
        handler = FakeHandler("/hermes/api/x")
        self.assertFalse(ep.route_ekko_proxy(handler, self.valid))

    def test_prefix_removed_and_sensitive_headers_isolated(self):
        handler = FakeHandler(
            "/ekko/api/x?q=1",
            headers={
                "Host": "workbench.test",
                "Origin": "https://workbench.test",
                "Cookie": "wb_session=secret",
                "X-Forwarded-For": "public",
                "Authorization": "Bearer ekko-jwt",
                "X-Hermes-Profile": "default",
            },
        )
        with patch.object(ep.http.client, "HTTPConnection", FakeConn):
            self.assertTrue(ep.route_ekko_proxy(handler, self.valid))
        _, target, _, headers = FakeConn.calls[0]
        self.assertEqual(target, "/api/x?q=1")
        self.assertEqual(headers["Host"], "workbench.test")
        self.assertEqual(headers["authorization"], "Bearer fresh-workbench-jwt")
        self.signer.assert_called_once()
        self.assertEqual(headers["origin"], "https://workbench.test")
        self.assertEqual(headers["x-hermes-profile"], "default")
        self.assertNotIn("cookie", headers)
        self.assertNotIn("x-forwarded-for", headers)

    def test_expired_workbench_session_cannot_mint_or_forward_token(self):
        handler = FakeHandler(headers={"Host": "workbench.test", "Cookie": "wb_session=expired"})
        handler.authed = False
        with patch.object(ep.http.client, "HTTPConnection", FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        self.signer.assert_not_called()
        self.assertEqual(FakeConn.calls, [])
        self.assertTrue(any(event[:2] == ("error", 401) for event in handler.events))

    def test_static_assets_negotiate_gzip_without_minting_studio_token(self):
        handler = FakeHandler('/ekko/assets/js/index-fixture.js', headers={
            'Host': 'workbench.test', 'Cookie': 'wb_session=fixture',
            'Accept-Encoding': 'gzip, deflate, br', 'Authorization': 'Bearer browser-token',
        })
        with patch.object(ep.http.client, 'HTTPConnection', FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        self.signer.assert_not_called()
        headers = FakeConn.calls[0][3]
        self.assertEqual(headers['accept-encoding'], 'gzip, deflate, br')
        self.assertNotIn('authorization', headers)

    def test_api_keeps_studio_token_and_streaming_without_compression_change(self):
        handler = FakeHandler('/ekko/api/config', headers={
            'Host': 'workbench.test', 'Cookie': 'wb_session=fixture', 'Accept-Encoding': 'gzip',
        })
        with patch.object(ep.http.client, 'HTTPConnection', FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        self.assertEqual(FakeConn.calls[0][3]['authorization'], 'Bearer fresh-workbench-jwt')
        self.assertNotIn('accept-encoding', FakeConn.calls[0][3])

    def test_compressed_static_response_is_streamed_unchanged(self):
        import gzip
        body = gzip.compress(b'const fixture = 1;' * 100)
        FakeConn.response = FakeResponse(headers=[
            ('Content-Type', 'application/javascript'), ('Content-Encoding', 'gzip'),
            ('Content-Length', str(len(body))), ('Vary', 'Accept-Encoding'),
        ], body=body)
        handler = FakeHandler('/ekko/assets/js/index-fixture.js', headers={'Host': 'workbench.test'})
        with patch.object(ep.http.client, 'HTTPConnection', FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        self.assertEqual(handler.wfile.getvalue(), body)
        self.assertIn(('content-encoding', 'gzip'), handler.events)
        self.assertIn(('vary', 'Accept-Encoding'), handler.events)

    def test_set_cookie_and_xfo_are_dropped(self):
        FakeConn.response = FakeResponse(headers=[
            ("Set-Cookie", "x=y"),
            ("X-Frame-Options", "DENY"),
            ("Content-Type", "text/plain"),
        ])
        handler = FakeHandler(headers={"Host": "workbench.test"})
        with patch.object(ep.http.client, "HTTPConnection", FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        self.assertFalse(any(event[0] in {"set-cookie", "x-frame-options"} for event in handler.events))

    def test_only_self_frame_ancestor_is_narrowed_and_other_csp_is_preserved(self):
        policy = "default-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'none'; form-action 'self'"
        FakeConn.response = FakeResponse(headers=[("Content-Type", "text/html; charset=utf-8"), ("Content-Security-Policy", policy)])
        handler = FakeHandler(headers={"Host": "workbench.test"})
        with patch.object(ep.http.client, "HTTPConnection", FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        values = [event[1] for event in handler.events if event[0] == "content-security-policy"]
        self.assertEqual(handler._request_csp, "default-src 'self'; connect-src 'self' ws: wss:; frame-ancestors 'self'; form-action 'self'")

    def test_already_self_frame_ancestor_is_accepted(self):
        # 生产 Ekko 打了嵌入补丁后会直接发 frame-ancestors 'self'。
        # 代理必须原样放行，否则所有 HTML 响应都会被 502 Unsafe frame policy。
        policy = "default-src 'self'; frame-ancestors 'self'; form-action 'self'"
        FakeConn.response = FakeResponse(headers=[("Content-Type", "text/html"), ("Content-Security-Policy", policy)])
        handler = FakeHandler(headers={"Host": "workbench.test"})
        with patch.object(ep.http.client, "HTTPConnection", FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        self.assertFalse(any(event[0] == "error" for event in handler.events))
        self.assertEqual(handler._request_csp, policy)

    def test_html_missing_or_unknown_csp_fails_closed(self):
        for headers in (
            [("Content-Type", "text/html")],
            [("Content-Type", "text/html"), ("Content-Security-Policy", "default-src 'self'; frame-ancestors https://elsewhere")],
            [("Content-Type", "text/html"), ("Content-Security-Policy", "frame-ancestors 'none'"), ("Content-Security-Policy", "frame-ancestors 'none'")],
        ):
            FakeConn.response = FakeResponse(headers=headers)
            handler = FakeHandler(headers={"Host": "workbench.test"})
            with patch.object(ep.http.client, "HTTPConnection", FakeConn):
                ep.route_ekko_proxy(handler, self.valid)
            self.assertTrue(any(event[0] == "error" and event[1] == 502 for event in handler.events))

    def test_auth_paths_and_traversal_rejected(self):
        for path in (
            "/ekko/api/auth/login", "/ekko/api/auth/app-login", "/ekko/api/ekko/sso-token",
            "/ekko/../admin", "/ekko/%2fadmin", "/ekko/%2e%2e/admin", "/ekko/api/%5cadmin",
        ):
            handler = FakeHandler(path, headers={"Host": "workbench.test"})
            with patch.object(ep.http.client, "HTTPConnection", FakeConn):
                ep.route_ekko_proxy(handler, self.valid)
            self.assertEqual(FakeConn.calls, [], path)
        self.assertTrue(any(event[0] == "error" for event in handler.events))

    def test_location_is_rewritten_before_response_is_started(self):
        FakeConn.response = FakeResponse(status=302, headers=[("Location", "http://127.0.0.1:18782/api/x")])
        handler = FakeHandler(headers={"Host": "workbench.test"})
        with patch.object(ep.http.client, "HTTPConnection", FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        self.assertIn(("location", "/ekko/api/x"), handler.events)
        FakeConn.response = FakeResponse(status=302, headers=[("Location", "http://example.invalid/x")])
        handler = FakeHandler(headers={"Host": "workbench.test"})
        with patch.object(ep.http.client, "HTTPConnection", FakeConn):
            ep.route_ekko_proxy(handler, self.valid)
        self.assertEqual([event for event in handler.events if event[0] == "status"], [])
        self.assertTrue(any(event[0] == "error" and event[1] == 502 for event in handler.events))

    def test_websocket_path_gate_and_handshake_cookie_isolation(self):
        key = base64.b64encode(b"0123456789abcdef").decode("ascii")
        headers = {
            "Host": "workbench.test", "Origin": "https://workbench.test",
            "Upgrade": "websocket", "Connection": "Upgrade",
            "Sec-WebSocket-Key": key, "Sec-WebSocket-Version": "13",
            "Cookie": "wb_session=session-token",
        }
        handler = FakeHandler("/ekko/api/hermes/terminal?token=short", "GET", headers)

        class FakeSocket:
            def __init__(self, response=b""):
                self.sent = []
                self.response = response
                self.timeout = None
                self.closed = False
            def settimeout(self, value): self.timeout = value
            def sendall(self, value): self.sent.append(value)
            def recv(self, _size):
                value, self.response = self.response, b""
                return value
            def shutdown(self, _how): self.closed = True
            def close(self): self.closed = True

        accept = ep._ws_accept(key)
        upstream = FakeSocket((
            "HTTP/1.1 101 Switching Protocols\r\n"
            "Upgrade: websocket\r\nConnection: Upgrade\r\n"
            f"Sec-WebSocket-Accept: {accept}\r\n\r\n"
        ).encode())
        client = FakeSocket()
        handler.connection = client
        with patch.object(ep.socket, "create_connection", lambda *args, **kwargs: upstream):
            with patch.object(ep, "_tunnel", lambda *_args: None):
                self.assertTrue(ep.route_ekko_proxy(handler, self.valid))
        upstream_request = b"".join(upstream.sent)
        self.assertIn(b"origin: https://workbench.test", upstream_request)
        self.assertNotIn(b"Cookie:", upstream_request)
        self.assertIn(b"Sec-WebSocket-Accept:", b"".join(client.sent))
        self.assertEqual(ep._ws_registry, {})

        bad = FakeHandler("/ekko/api/hermes/terminal-extra", "GET", headers)
        with patch.object(ep.socket, "create_connection", lambda *args, **kwargs: self.fail("upstream must not be opened")):
            ep.route_ekko_proxy(bad, self.valid)
        self.assertTrue(any(event[0] == "error" and event[1] == 404 for event in bad.events))

    def test_websocket_wrong_origin_never_reaches_upstream(self):
        handler = FakeHandler("/ekko/socket.io/?transport=websocket", "GET", {
            "Host": "workbench.test", "Origin": "https://workbench.test",
            "Upgrade": "websocket", "Connection": "Upgrade",
            "Sec-WebSocket-Key": base64.b64encode(b"0123456789abcdef").decode(),
            "Sec-WebSocket-Version": "13",
        })
        with patch.object(ep.socket, "create_connection", lambda *args, **kwargs: self.fail("upstream must not be opened")):
            ep.route_ekko_proxy(handler, lambda _handler: False)
        self.assertTrue(any(event[0] == "error" and event[1] == 403 for event in handler.events))

    def test_close_registry(self):
        class Sock:
            def __init__(self): self.closed = False
            def shutdown(self, _how): self.closed = True
            def close(self): self.closed = True
        sock = Sock()
        ep._register("session", sock)
        ep.close_ekko_websockets_for_session("session")
        self.assertTrue(sock.closed)
        ep._unregister("session", sock)
        self.assertNotIn("session", ep._ws_registry)


if __name__ == "__main__":
    unittest.main()
