from __future__ import annotations

import json
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from unittest.mock import AsyncMock, patch

from ai_agent_pilot import AgentPilotFailure, _failure_code, run_agent_pilot

SOURCES = [{
    "title": "教育部部署2027年全国硕士研究生考试招生工作",
    "url": "https://www.moe.gov.cn/jyb_xwfb/gzdt_gzdt/s5987/202609/t20260924_1451846.html",
    "excerpt": "2027年全国硕士研究生招生初试时间为2026年12月19日至20日。",
}]


class ProviderStub(BaseHTTPRequestHandler):
    requests = []
    answer = "初试时间为2026年12月19日至20日。来源：" + SOURCES[0]["url"]
    skip_tool = False

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
        type(self).requests.append(body)
        if len(self.requests) == 1 and not self.skip_tool:
            message = {"role": "assistant", "content": None, "tool_calls": [{
                "id": "call_public_search", "type": "function",
                "function": {"name": "search_official_exam_notice", "arguments": "{}"},
            }]}
            reason = "tool_calls"
        else:
            message = {"role": "assistant", "content": self.answer}
            reason = "stop"
        response = {
            "id": "mock-search", "object": "chat.completion", "created": 1,
            "model": "pilot-test", "choices": [{"index": 0, "message": message, "finish_reason": reason}],
            "usage": {"prompt_tokens": 10, "completion_tokens": 10, "total_tokens": 20},
        }
        raw = json.dumps(response, ensure_ascii=False).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class PilotSearchIntegrationTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.http = ThreadingHTTPServer(("127.0.0.1", 0), ProviderStub)
        cls.thread = threading.Thread(target=cls.http.serve_forever, daemon=True)
        cls.thread.start()
        cls.base = f"http://127.0.0.1:{cls.http.server_port}/v1"

    @classmethod
    def tearDownClass(cls):
        cls.http.shutdown()
        cls.http.server_close()
        cls.thread.join(timeout=2)

    def setUp(self):
        ProviderStub.requests.clear()
        ProviderStub.answer = "初试时间为2026年12月19日至20日。来源：" + SOURCES[0]["url"]
        ProviderStub.skip_tool = False

    def run_pilot(self):
        return run_agent_pilot("PRIVATE_INPUT_NOT_FOR_SEARCH", model_name="pilot-test",
                               base_url=self.base, api_key="fake-test-key", mode="search")

    def test_regular_named_tool_and_fixed_public_query(self):
        search = AsyncMock(return_value=SOURCES)
        with patch("ai_pilot_search.search_official_exam_notice", search):
            result = self.run_pilot()
        search.assert_awaited_once_with()
        self.assertEqual(result["sources"], SOURCES)
        self.assertEqual(result["mode"], "search")
        self.assertEqual(len(ProviderStub.requests), 2)
        self.assertEqual(len(result["timings"]["model_seconds"]), 2)
        tool = ProviderStub.requests[0]["tools"]
        self.assertEqual(len(tool), 1)
        self.assertEqual(tool[0]["type"], "function")
        self.assertEqual(tool[0]["function"]["name"], "search_official_exam_notice")
        body = json.dumps(ProviderStub.requests, ensure_ascii=False)
        self.assertNotIn("PRIVATE_INPUT_NOT_FOR_SEARCH", body)
        self.assertNotIn("fake-test-key", body)
        self.assertNotIn('"type": "web_search"', body)
        tool_results = [m for m in ProviderStub.requests[1]["messages"] if m["role"] == "tool"]
        self.assertEqual(len(tool_results), 1)
        self.assertIn(SOURCES[0]["url"], tool_results[0]["content"])

    def test_empty_sources_stop_before_summary(self):
        with patch("ai_pilot_search.search_official_exam_notice", AsyncMock(return_value=[])):
            with self.assertRaises(AgentPilotFailure) as error:
                self.run_pilot()
        self.assertEqual(error.exception.code, "no_sources")
        self.assertEqual(len(ProviderStub.requests), 1)

    def test_model_invented_link_is_not_displayed(self):
        ProviderStub.answer = "日期未知：https://education-ministry.gov.cn/"
        with patch("ai_pilot_search.search_official_exam_notice", AsyncMock(return_value=SOURCES)):
            with self.assertRaises(AgentPilotFailure) as error:
                self.run_pilot()
        self.assertEqual(error.exception.code, "unverified_citation")

    def test_answer_without_calling_tool_is_rejected(self):
        ProviderStub.skip_tool = True
        search = AsyncMock(return_value=SOURCES)
        with patch("ai_pilot_search.search_official_exam_notice", search):
            with self.assertRaises(AgentPilotFailure) as error:
                self.run_pilot()
        self.assertEqual(error.exception.code, "tool_not_called")
        search.assert_not_awaited()
        self.assertEqual(len(ProviderStub.requests), 1)

    def test_safe_failure_codes(self):
        self.assertEqual(_failure_code(TimeoutError("secret should not escape")), "model_timeout")
        self.assertEqual(_failure_code(RuntimeError("secret should not escape")), "model_failure")
        self.assertEqual(_failure_code(AgentPilotFailure(code="no_sources")), "no_sources")


if __name__ == "__main__":
    unittest.main()
