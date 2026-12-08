"""邮件翻译链的单元测试：Google/MyMemory 解析、回退、额度与字节切分。"""
import sqlite3
import unittest
from unittest import mock

from services import translation


def make_conn():
    conn = sqlite3.connect(":memory:")
    conn.row_factory = sqlite3.Row
    translation.ensure_schema(conn)
    return conn


def provider(pid, label, translator, *, limit=None, period=None, max_chars=12000, max_bytes=None):
    return translation.Provider(pid, label, limit, period, max_chars, max_bytes, translator)


class GoogleAndMyMemoryTests(unittest.TestCase):
    @mock.patch("services.translation._read_json")
    def test_google_joins_segments(self, read_json):
        read_json.return_value = [
            [["你好，", "Hello, ", None, None], ["世界！", "world!", None, None]],
            None,
            "en",
        ]
        self.assertEqual(
            translation._translate_google("Hello, world!", "zh-CN", {}),
            "你好，世界！",
        )
        request = read_json.call_args.args[0]
        self.assertEqual(request.get_method(), "POST")
        self.assertIn(b"q=Hello%2C+world%21", request.data)

    @mock.patch("services.translation._read_json")
    def test_mymemory_unescapes_html_and_detects_quota(self, read_json):
        read_json.return_value = {
            "responseData": {"translatedText": "Tom &amp; Jerry"},
            "responseStatus": 200,
            "quotaFinished": False,
        }
        self.assertEqual(
            translation._translate_mymemory("Tom & Jerry", "zh-CN", {}),
            "Tom & Jerry",
        )
        read_json.return_value = {
            "responseData": {"translatedText": ""},
            "responseStatus": 200,
            "quotaFinished": True,
        }
        with self.assertRaises(translation.TranslationError) as ctx:
            translation._translate_mymemory("Hello", "zh-CN", {})
        self.assertTrue(ctx.exception.quota)

        read_json.return_value = {
            "responseData": {"translatedText": "MYMEMORY WARNING: YOU USED ALL AVAILABLE FREE TRANSLATIONS FOR TODAY"},
            "responseStatus": 200,
            "quotaFinished": False,
        }
        with self.assertRaises(translation.TranslationError) as ctx:
            translation._translate_mymemory("Hello", "zh-CN", {})
        self.assertTrue(ctx.exception.quota)


class FakeFernet:
    """Deterministic stand-in so these tests do not need the cryptography wheel."""

    def encrypt(self, value: bytes) -> bytes:
        return b"enc:" + value[::-1]

    def decrypt(self, value: bytes) -> bytes:
        if not value.startswith(b"enc:"):
            raise ValueError("bad token")
        return value[4:][::-1]


class CredentialSettingsTests(unittest.TestCase):
    def setUp(self):
        self.conn = make_conn()
        self.fernet = FakeFernet()

    def test_save_encrypts_masks_and_feeds_env(self):
        self.conn.execute(
            "INSERT INTO translation_usage(provider, period, chars, requests, updated_at) VALUES('azure','month',999,9,'now')"
        )
        self.conn.commit()
        translation.save_credential(
            self.conn,
            "azure",
            "azure-secret-1234",
            fernet=self.fernet,
            config={"region": "eastasia"},
        )
        row = self.conn.execute("SELECT * FROM translation_credentials WHERE provider='azure'").fetchone()
        self.assertNotIn(b"azure-secret-1234", bytes(row["secret_encrypted"]))

        public = translation.public_credentials(self.conn, fernet=self.fernet, base_env={})
        azure = public["providers"]["azure"]
        self.assertTrue(azure["configured"])
        self.assertEqual("settings", azure["source"])
        self.assertEqual("1234", azure["hint"])
        self.assertEqual("eastasia", azure["region"])

        env = translation.credential_env(
            self.conn,
            fernet=self.fernet,
            base_env={"AZURE_TRANSLATOR_KEY": "old", "AZURE_TRANSLATOR_REGION": "old"},
        )
        self.assertEqual("azure-secret-1234", env["AZURE_TRANSLATOR_KEY"])
        self.assertEqual(0, self.conn.execute(
            "SELECT COUNT(*) FROM translation_usage WHERE provider='azure'"
        ).fetchone()[0])
        self.assertEqual("eastasia", env["AZURE_TRANSLATOR_REGION"])

    def test_blank_key_keeps_existing_and_updates_config(self):
        translation.save_credential(
            self.conn, "azure", "azure-secret-1234", fernet=self.fernet,
            config={"region": "eastasia"},
        )
        translation.save_credential(
            self.conn, "azure", "", fernet=self.fernet, config={"region": "westus"}
        )
        public = translation.public_credentials(self.conn, fernet=self.fernet, base_env={})
        self.assertEqual("1234", public["providers"]["azure"]["hint"])
        env = translation.credential_env(self.conn, fernet=self.fernet, base_env={})
        self.assertEqual("azure-secret-1234", env["AZURE_TRANSLATOR_KEY"])
        self.assertEqual("westus", env["AZURE_TRANSLATOR_REGION"])

    def test_delete_falls_back_to_environment(self):
        translation.save_credential(
            self.conn, "deepl", "deepl-secret-5678", fernet=self.fernet
        )
        self.assertTrue(translation.delete_credential(self.conn, "deepl"))
        public = translation.public_credentials(
            self.conn, fernet=self.fernet, base_env={"DEEPL_API_KEY": "env-key"}
        )
        deepl = public["providers"]["deepl"]
        self.assertTrue(deepl["configured"])
        self.assertEqual("environment", deepl["source"])
        self.assertEqual("env-key", translation.credential_env(
            self.conn, fernet=self.fernet, base_env={"DEEPL_API_KEY": "env-key"}
        )["DEEPL_API_KEY"])

    def test_corrupt_ciphertext_is_reported_and_not_replaced_by_env(self):
        translation.save_credential(
            self.conn, "deepl", "deepl-secret-5678", fernet=self.fernet
        )
        self.conn.execute(
            "UPDATE translation_credentials SET secret_encrypted=? WHERE provider='deepl'",
            (b"broken",),
        )
        self.conn.commit()
        public = translation.public_credentials(
            self.conn, fernet=self.fernet, base_env={"DEEPL_API_KEY": "env-key"}
        )
        self.assertFalse(public["providers"]["deepl"]["configured"])
        self.assertIn("密钥读取失败", public["providers"]["deepl"]["error"])
        env = translation.credential_env(
            self.conn, fernet=self.fernet, base_env={"DEEPL_API_KEY": "env-key"}
        )
        self.assertNotIn("DEEPL_API_KEY", env)


class FallbackTests(unittest.TestCase):
    def test_falls_back_and_records_usage(self):
        conn = make_conn()
        calls = []

        def bad(text, target, env):
            calls.append(("bad", text))
            raise translation.TranslationError("HTTP 503", status=503)

        def good(text, target, env):
            calls.append(("good", text))
            return "T:" + text

        providers = [
            provider("bad", "Bad", bad),
            provider("good", "Good", good),
        ]
        result = translation.translate_email(
            "Hello", "Body", "zh-CN", conn=conn, providers=providers
        )
        self.assertEqual(result.provider, "good")
        self.assertEqual(result.subject, "T:Hello")
        self.assertEqual(result.body, "T:Body")
        self.assertEqual(calls, [("bad", "Hello"), ("good", "Hello"), ("good", "Body")])
        row = conn.execute(
            "SELECT chars FROM translation_usage WHERE provider='good'"
        ).fetchone()
        self.assertEqual(row["chars"], 9)

    def test_quota_exhaustion_skips_provider(self):
        conn = make_conn()
        called = []

        def limited(text, target, env):
            called.append(text)
            return text

        def fallback(text, target, env):
            return "F:" + text

        providers = [
            provider("limited", "Limited", limited, limit=5, period="day"),
            provider("fallback", "Fallback", fallback),
        ]
        result = translation.translate_email(
            "Hello", "Body", "zh-CN", conn=conn, providers=providers
        )
        self.assertEqual(result.provider, "fallback")
        self.assertEqual(called, [])
        self.assertEqual(result.subject, "F:Hello")

    def test_all_failed_reports_attempts(self):
        providers = [
            provider("a", "A", lambda text, target, env: (_ for _ in ()).throw(
                translation.TranslationError("timeout"))),
            provider("b", "B", lambda text, target, env: (_ for _ in ()).throw(
                translation.TranslationError("HTTP 429", status=429, quota=True))),
        ]
        with self.assertRaises(translation.AllProvidersFailed) as ctx:
            translation.translate_email("S", "B", "zh-CN", providers=providers)
        self.assertEqual([item["provider"] for item in ctx.exception.attempts], ["a", "b"])

    def test_google_rate_limit_cooldown_is_not_a_day(self):
        conn = make_conn()
        now = translation._local_now()
        p = provider("google_free", "Google", lambda text, target, env: text)
        translation._record_failure(
            conn, p, translation.TranslationError("HTTP 429", status=429, quota=True), now
        )
        row = conn.execute(
            "SELECT cooldown_until FROM translation_provider_state WHERE provider='google_free'"
        ).fetchone()
        remaining = translation.datetime.fromisoformat(row["cooldown_until"]) - now
        self.assertLess(remaining, translation.timedelta(hours=1))

    def test_chunking_honors_utf8_bytes(self):
        text = "中" * 400
        chunks = translation._chunk_text(text, 500, 450)
        self.assertGreater(len(chunks), 1)
        self.assertTrue(all(len(chunk.encode("utf-8")) <= 450 for chunk in chunks))
        self.assertEqual("".join(chunks), text)


if __name__ == "__main__":
    unittest.main()
