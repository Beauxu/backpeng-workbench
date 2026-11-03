from __future__ import annotations

import asyncio
import sys
import unittest
from unittest.mock import patch

sys.path.insert(0, "/workspace/personal-workbench")
import ai_pilot_search as search


class Stream:
    def __init__(self, status=200, body=b"", headers=None):
        self.status_code = status
        self._body = body
        self.headers = headers or {}

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    async def aiter_bytes(self):
        yield self._body


class Client:
    def __init__(self, routes):
        self.routes = routes
        self.calls = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *args):
        return False

    def stream(self, method, url, **kwargs):
        self.calls.append((method, url, kwargs))
        if url == search._DDG_URL:
            return self.routes["search"]
        return self.routes.get(url, Stream(404))


class FakeHTTPX:
    Timeout = staticmethod(lambda *args, **kwargs: object())

    def __init__(self, client):
        self.AsyncClient = lambda **kwargs: client


class AIPilotSearchTests(unittest.TestCase):
    def run_search(self, routes):
        client = Client(routes)
        fake = FakeHTTPX(client)
        with patch.dict(sys.modules, {"httpx2": fake}):
            result = asyncio.run(search.search_official_exam_notice())
        return result, client

    def test_valid_lite_result_and_official_extract(self):
        target = "https://www.moe.gov.cn/jyb_xx公告/notice.html?x=1"
        lite = f'<a class="result-link" href="//duckduckgo.com/l/?uddg={target}&rut=x">公告标题</a>'.encode()
        page = "<html><head><title>教育部公告</title><style>假日期</style></head><body><p>《规定》明确，2027年全国硕士研究生招生初试时间为2026年12月19日至20日。</p></body></html>".encode()
        result, client = self.run_search({"search": Stream(body=lite), target: Stream(body=page)})
        self.assertEqual(result, [{"title": "教育部公告", "url": target, "excerpt": "《规定》明确，2027年全国硕士研究生招生初试时间为2026年12月19日至20日。"}])
        self.assertNotIn("Authorization", str(client.calls))

    def test_challenge_status_and_no_sources(self):
        with self.assertRaises(search.PublicSearchFailure) as caught:
            self.run_search({"search": Stream(202, b"challenge")})
        self.assertEqual(caught.exception.code, "search_challenge")

        with self.assertRaises(search.PublicSearchFailure) as caught:
            self.run_search({"search": Stream(body=b'<a class="result-link" href="https://example.com/a">x</a>')})
        self.assertEqual(caught.exception.code, "no_sources")

    def test_bad_urls_and_redirects_are_filtered(self):
        good = "https://moe.gov.cn/a"
        lite = (f'<a class="result-link" href="https://example.com/">bad</a>'
                f'<a class="result-link" href="https://moe.gov.cn.evil.test/a">bad</a>'
                f'<a class="result-link" href="https://user:pass@moe.gov.cn/a">bad</a>'
                f'<a class="result-link" href="https://moe.gov.cn:443/a">bad</a>'
                f'<a class="result-link" href="{good}">good</a>').encode()
        page = "<title>公告</title><p>2027年全国硕士研究生招生初试时间为2026年12月19日至20日。</p>".encode()
        result, client = self.run_search({"search": Stream(body=lite), good: Stream(302, headers={"location": "http://moe.gov.cn/a"}), "http://moe.gov.cn/a": Stream(body=page)})
        self.assertEqual(result[0]["url"], "http://moe.gov.cn/a")
        self.assertEqual([call[1] for call in client.calls], [search._DDG_URL, good, "http://moe.gov.cn/a"])

    def test_non_moe_redirect_is_not_followed(self):
        target = "https://yz.chsi.edu.cn/a"
        lite = f'<a class="result__a" href="{target}">x</a>'.encode()
        with self.assertRaises(search.PublicSearchFailure) as caught:
            self.run_search({"search": Stream(body=lite), target: Stream(302, headers={"location": "https://yz.chsi.edu.cn/b"})})
        self.assertEqual(caught.exception.code, "no_sources")

    def test_body_cap(self):
        target = "https://moe.gov.cn/a"
        lite = f'<a class="result-link" href="{target}">x</a>'.encode()
        with self.assertRaises(search.PublicSearchFailure) as caught:
            self.run_search({"search": Stream(body=lite), target: Stream(body=b"x" * (search._MAX_BODY + 1))})
        self.assertEqual(caught.exception.code, "no_sources")


if __name__ == "__main__":
    unittest.main()
