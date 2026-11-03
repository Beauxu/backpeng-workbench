from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import sqlite3
import stat
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import ekko_sso


class EkkoSsoTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="ekko-sso-test-")
        self.root = Path(self.temp.name)
        self.source = self.root / "source"
        store = self.source / "packages/server/src/modules/studio/repositories/users-store.ts"
        store.parent.mkdir(parents=True)
        store.write_text(
            "export const DEFAULT_USERNAME = 'test-admin'\n"
            "export const DEFAULT_PASSWORD = 'test-initial-password'\n",
            encoding="utf-8",
        )
        self.data = self.root / "data"
        self.home = self.data / "studio"
        self.home.mkdir(parents=True, mode=0o700)
        self.db_path = self.home / "hermes-web-ui.db"
        self.secret = "a" * 64
        secret_path = self.home / ".token"
        secret_path.write_text(self.secret + "\n", encoding="utf-8")
        secret_path.chmod(0o600)
        self.env = patch.dict(os.environ, {
            "WORKBENCH_EKKO_DATA_DIR": str(self.data),
            "WORKBENCH_EKKO_DIR": str(self.source),
        })
        self.env.start()

    def tearDown(self):
        self.env.stop()
        self.temp.cleanup()

    def create_db(self, users=()):
        with sqlite3.connect(self.db_path) as conn:
            conn.execute(
                "CREATE TABLE users (id INTEGER PRIMARY KEY, username TEXT, password_hash TEXT, role TEXT, status TEXT)"
            )
            for row in users:
                conn.execute("INSERT INTO users(id,username,password_hash,role,status) VALUES(?,?,?,?,?)", row)

    def issue_marker_user(self, user_id=7, username="test-admin"):
        self.create_db([(user_id, username, "scrypt:salt:dummy", "super_admin", "active")])
        (self.home / ekko_sso.SSO_USERNAME_MARKER).write_text(f"{user_id}\n", encoding="ascii")
        (self.home / ekko_sso.SSO_USERNAME_MARKER).chmod(0o600)

    @staticmethod
    def decode_payload(token):
        part = token.split(".")[1]
        part += "=" * (-len(part) % 4)
        return json.loads(base64.urlsafe_b64decode(part))

    def test_initial_bootstrap_rotates_password_and_issues_10_minute_user_jwt(self):
        calls = []

        def fake_http_json(method, path, payload=None, token=None):
            calls.append((method, path, payload, token))
            if path == "/api/auth/status":
                return {"hasUsers": False}
            if path == "/api/auth/login":
                self.create_db([(1, "test-admin", "scrypt:salt:randomized", "super_admin", "active")])
                return {"token": "internal-login-token", "userId": 1}
            if path == "/api/auth/change-password":
                self.assertEqual(token, "internal-login-token")
                self.assertEqual(payload["currentPassword"], "test-initial-password")
                self.assertNotEqual(payload["newPassword"], "test-initial-password")
                self.assertGreaterEqual(len(payload["newPassword"]), 60)
                return {"success": True}
            self.fail("Unexpected Ekko API call")

        with patch.object(ekko_sso, "_http_json", side_effect=fake_http_json):
            result = ekko_sso.issue_workbench_token()

        self.assertEqual([call[1] for call in calls], [
            "/api/auth/status", "/api/auth/login", "/api/auth/change-password",
        ])
        self.assertEqual(result["token_type"], "Bearer")
        self.assertEqual(result["expires_in"], 600)
        token = result["token"]
        header, payload, signature = token.split(".")
        expected = base64.urlsafe_b64encode(
            hmac.new(self.secret.encode(), f"{header}.{payload}".encode("ascii"), hashlib.sha256).digest()
        ).rstrip(b"=").decode("ascii")
        self.assertTrue(hmac.compare_digest(signature, expected))
        claims = self.decode_payload(token)
        self.assertEqual(claims["sub"], "1")
        self.assertEqual(claims["username"], "test-admin")
        self.assertEqual(claims["role"], "super_admin")
        self.assertEqual(claims["type"], "access")
        self.assertEqual(claims["aud"], "hermes-studio")
        self.assertEqual(claims["exp"] - claims["iat"], 600)
        marker = self.home / ekko_sso.SSO_USERNAME_MARKER
        self.assertEqual(marker.read_text(encoding="ascii").strip(), "1")
        self.assertEqual(stat.S_IMODE(marker.stat().st_mode), 0o600)

    def test_existing_marked_account_is_read_only_and_uses_no_login_api(self):
        self.issue_marker_user()
        with patch.object(ekko_sso, "_http_json", side_effect=AssertionError("must not call login API")):
            with patch.object(ekko_sso.time, "time", side_effect=[1000, 1001]):
                first = ekko_sso.issue_workbench_token()
                second = ekko_sso.issue_workbench_token()
        self.assertNotEqual(first["token"], second["token"])
        with sqlite3.connect(self.db_path) as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM users").fetchone()[0], 1)

    def test_ambiguous_existing_accounts_fail_closed(self):
        self.create_db([
            (1, "test-admin", "hash1", "super_admin", "active"),
            (2, "other-admin", "hash2", "super_admin", "active"),
        ])
        with patch.object(ekko_sso, "_http_json", return_value={"hasUsers": True}) as request:
            with self.assertRaises(RuntimeError):
                ekko_sso.issue_workbench_token()
        self.assertEqual(request.call_count, 1)
        self.assertEqual(request.call_args.args[1], "/api/auth/status")

    def test_unsafe_signing_key_permissions_fail_closed(self):
        self.issue_marker_user()
        (self.home / ".token").chmod(0o644)
        with self.assertRaisesRegex(RuntimeError, "permissions"):
            ekko_sso.issue_workbench_token()


if __name__ == "__main__":
    unittest.main()
