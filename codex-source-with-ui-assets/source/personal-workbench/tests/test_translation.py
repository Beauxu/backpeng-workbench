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
