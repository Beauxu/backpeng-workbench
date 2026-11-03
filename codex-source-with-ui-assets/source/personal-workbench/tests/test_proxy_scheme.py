from __future__ import annotations

import ipaddress
import sys
import unittest
from email.message import Message
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import server


class ProxySchemePolicyTest(unittest.TestCase):
    def handler(self, peer="198.51.100.23", proto="https", origin="https://workbench.test"):
        headers = Message()
        headers["Host"] = "workbench.test"
        if proto is not None:
            headers["X-Forwarded-Proto"] = proto
        headers["Origin"] = origin
        return SimpleNamespace(client_address=(peer, 1234), headers=headers)

    def test_untrusted_forwarded_proto_cannot_change_origin_scheme(self):
        handler = self.handler()
        with patch.object(server, "COOKIE_SECURE", False), patch.object(server, "TRUSTED_PROXY_NETWORKS", ()):
            self.assertEqual(server.request_scheme(handler), "http")
            self.assertFalse(server.valid_origin(handler))

    def test_https_deployment_cannot_be_downgraded_by_untrusted_header(self):
        handler = self.handler(proto="http")
        with patch.object(server, "COOKIE_SECURE", True), patch.object(server, "TRUSTED_PROXY_NETWORKS", ()):
            self.assertEqual(server.request_scheme(handler), "https")
            self.assertTrue(server.valid_origin(handler))
            cookie = server.WorkbenchHandler.session_cookie(SimpleNamespace(_session_token="fixture"))
            self.assertIn("; Secure", cookie)
            self.assertIn("HttpOnly; SameSite=Strict", cookie)

    def test_only_single_valid_proto_from_trusted_peer_is_accepted(self):
        trusted = (ipaddress.ip_network("127.0.0.1/32"),)
        with patch.object(server, "COOKIE_SECURE", False), patch.object(server, "TRUSTED_PROXY_NETWORKS", trusted):
            handler = self.handler(peer="127.0.0.1")
            self.assertEqual(server.request_scheme(handler), "https")
            handler.headers["X-Forwarded-Proto"] = "http"
            self.assertEqual(server.request_scheme(handler), "http")
            handler = self.handler(peer="127.0.0.1", proto="https,http")
            self.assertEqual(server.request_scheme(handler), "http")
            self.assertEqual(server.request_scheme(self.handler()), "http")


if __name__ == "__main__":
    unittest.main()
