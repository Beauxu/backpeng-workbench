from __future__ import annotations

import http.client
import json
import sys
import threading
import time
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import ekko_proxy
import server as workbench_server


class EkkoWorkbenchIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), workbench_server.WorkbenchHandler)
        cls.httpd.daemon_threads = True
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.thread.join(timeout=2)

    def setUp(self):
        with workbench_server.SESSION_LOCK:
            workbench_server.SESSIONS.clear()
        ekko_proxy._ws_registry.clear()
        store_patch = patch.object(workbench_server, 'auth_store')
        self.store = store_patch.start().return_value
        self.store.authenticate.return_value = None
        self.addCleanup(store_patch.stop)

    def request(self, method, path, cookie=None, payload=None):
        body = json.dumps(payload or {}, separators=(",", ":")).encode()
        headers = {
            "Host": f"127.0.0.1:{self.port}",
            "Origin": f"http://127.0.0.1:{self.port}",
            "Content-Type": "application/json",
            "Content-Length": str(len(body)),
        }
        if cookie:
            headers["Cookie"] = f"wb_session={cookie}"
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=3)
        conn.request(method, path, body=body if method not in {"GET", "HEAD"} else None, headers=headers)
        response = conn.getresponse()
        raw = response.read()
        result = (response.status, dict(response.getheaders()), raw)
        conn.close()
        return result

    def test_sso_token_requires_authenticated_workbench_session(self):
        status, _, body = self.request("POST", "/api/ekko/sso-token")
        self.assertEqual(status, 401)
        self.assertIn(b"sign in", body.lower())

    def test_authenticated_sso_endpoint_is_same_origin_and_uncacheable(self):
        session = "test-session-token"
        self.store.authenticate.return_value = {'id': 1, 'username': 'Backpeng', 'role': 'admin', 'device_id': 'fixture'}
        expected = {"token": "short-lived", "token_type": "Bearer", "expires_in": 600}
        with patch.object(workbench_server, "issue_workbench_token", return_value=expected) as issue:
            status, headers, body = self.request("POST", "/api/ekko/sso-token", session)
        self.assertEqual(status, 200)
        self.assertEqual(json.loads(body), expected)
        self.assertEqual(headers.get("Cache-Control"), "no-store")
        issue.assert_called_once_with()

    def test_ekko_iframe_requires_session_and_only_allows_same_origin_frame(self):
        status, headers, _ = self.request("GET", "/ekko/")
        self.assertEqual(status, 401)
        self.assertEqual(headers.get("X-Frame-Options"), "SAMEORIGIN")
        self.assertIn("frame-ancestors 'self'", headers.get("Content-Security-Policy", ""))

    def test_logout_closes_session_websockets(self):
        session = "logout-session-token"
        self.store.authenticate.return_value = {'id': 1, 'username': 'Backpeng', 'role': 'admin', 'device_id': 'fixture'}

        class FakeSocket:
            def __init__(self):
                self.closed = False
            def shutdown(self, _how):
                self.closed = True
            def close(self):
                self.closed = True

        sock = FakeSocket()
        ekko_proxy._register(session, sock)
        status, _, _ = self.request("POST", "/api/logout", session)
        self.assertEqual(status, 200)
        self.assertTrue(sock.closed)
        with workbench_server.SESSION_LOCK:
            self.assertNotIn(session, workbench_server.SESSIONS)


if __name__ == "__main__":
    unittest.main()
