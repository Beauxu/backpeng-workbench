import json
import unittest
from urllib.parse import urlsplit

from web_research import IncompleteWebSearch, make_research_request, make_web_chat_request, parse_grounded_research_response, parse_web_chat_response


class WebResearchRequestTests(unittest.TestCase):
    def test_openai_compatible_responses_request(self):
        r = make_research_request("openai-compatible", "https://api.example.test/v1", "key", "m", "Exam", "2027", "2026-10-28")
        self.assertEqual(r.full_url, "https://api.example.test/v1/responses")
        self.assertEqual(r.get_header("Authorization"), "Bearer key")
        body = json.loads(r.data)
        self.assertEqual(body["tools"], [{"type": "web_search"}])
        self.assertEqual(body["model"], "m")
        self.assertIn("milestones", body["input"])

    def test_gemini_generate_content_request(self):
        r = make_research_request("gemini", "https://generativelanguage.googleapis.com", "gkey", "gemini-2.5-flash", "Exam", "2027", "2026")
        self.assertTrue(r.full_url.endswith("/v1beta/models/gemini-2.5-flash:generateContent"))
        self.assertEqual(r.get_header("X-goog-api-key"), "gkey")
        body = json.loads(r.data)
        self.assertEqual(body["tools"], [{"google_search": {}}])

    def test_saved_gemini_provider_alias_and_v1beta_base(self):
        r = make_research_request("google-gemini", "https://generativelanguage.googleapis.com/v1beta", "gkey", "gemini-2.5-flash", "Exam", "2027", "2026")
        self.assertEqual(r.full_url, "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent")

    def test_anthropic_messages_request(self):
        r = make_research_request("anthropic", "https://api.anthropic.com/v1", "akey", "claude", "Exam", "2027", "2026")
        self.assertEqual(r.full_url, "https://api.anthropic.com/v1/messages")
        self.assertEqual(r.get_header("X-api-key"), "akey")
        body = json.loads(r.data)
        self.assertEqual(body["tools"][0]["type"], "web_search_20250305")
        self.assertEqual(body["tools"][0]["max_uses"], 5)


class WebResearchParseTests(unittest.TestCase):
    def setUp(self):
        self.url = "https://official.example.test/schedule"
        self.model = {"milestones": [{"title": "Registration", "date": "2027-03", "date_kind": "official", "source_url": self.url, "source_title": "ignored model title", "source_date": "1999", "evidence": "Official notice says registration opens in March."}]}

    def test_openai_citation_and_candidate(self):
        result = {"output": [{"type": "message", "content": [{"type": "output_text", "text": json.dumps(self.model), "annotations": [{"type": "url_citation", "url": self.url, "title": "Official schedule", "cited_text": "Registration opens in March."}]}]}]}
        parsed = parse_grounded_research_response("openai-compatible", result, "2026-10-28T00:00:00Z")
        self.assertEqual(len(parsed["candidates"]), 1)
        self.assertEqual(parsed["candidates"][0]["source_title"], "Official schedule")
        self.assertEqual(parsed["adapter"], "openai-compatible:web_search")

    def test_gemini_grounding_and_anthropic_citations(self):
        gem = {"candidates": [{"content": {"parts": [{"text": json.dumps(self.model)}]}, "groundingMetadata": {"groundingChunks": [{"web": {"uri": self.url, "title": "Gemini source"}}]}}]}
        self.assertEqual(len(parse_grounded_research_response("gemini", gem, "now")["candidates"]), 1)
        ant = {"content": [{"type": "text", "text": json.dumps(self.model), "citations": [{"type": "web_search_result_location", "url": self.url, "title": "Anthropic source", "cited_text": "Official"}]}]}
        self.assertEqual(len(parse_grounded_research_response("anthropic", ant, "now")["candidates"]), 1)

    def test_rejects_unreferenced_and_unsafe_urls(self):
        result = {"output_text": json.dumps(self.model), "output": [{"type": "message", "content": [{"annotations": [{"type": "url_citation", "url": "https://other.example.test/x"}]}]}]}
        self.assertEqual(parse_grounded_research_response("openai-compatible", result, "now")["candidates"], [])
        unsafe = {"output_text": json.dumps({**self.model, "milestones": [{**self.model["milestones"][0], "source_url": "https://user:pass@official.example.test/x#frag"}]}), "output": [{"annotations": [{"type": "url_citation", "url": "https://user:pass@official.example.test/x#frag"}]}]}
        parsed = parse_grounded_research_response("openai-compatible", unsafe, "now")
        self.assertEqual(parsed["citations"], [])
        self.assertEqual(parsed["candidates"], [])

    def test_validates_dates_fields_and_uses_citation_metadata(self):
        bad = {"milestones": [
            {**self.model["milestones"][0], "date": "03/2027"},
            {**self.model["milestones"][0], "date_kind": "guess"},
            {**self.model["milestones"][0], "evidence": "x" * 1001},
        ]}
        result = {"output_text": json.dumps(bad), "output": [{"annotations": [{"type": "url_citation", "url": self.url, "title": "Real title", "source_date": "2027-01", "cited_text": "quoted"}]}]}
        self.assertEqual(parse_grounded_research_response("openai-compatible", result, "now")["candidates"], [])

    def test_missing_citations_returns_empty_candidates(self):
        result = {"output_text": json.dumps(self.model)}
        parsed = parse_grounded_research_response("openai-compatible", result, "now")
        self.assertEqual(parsed["citations"], [])
        self.assertEqual(parsed["candidates"], [])

    def test_general_chat_parses_answer_and_safe_provider_citations(self):
        openai_result = {
            "output_text": "Use the official announcement.",
            "output": [{"type": "message", "content": [{"type": "output_text", "text": "Use the official announcement.", "annotations": [{"type": "url_citation", "url": self.url, "title": "Official page", "cited_text": "Published notice"}]}]}],
        }
        parsed = parse_web_chat_response("openai-compatible", openai_result)
        self.assertEqual(parsed["answer"], "Use the official announcement.")
        self.assertEqual(parsed["citations"][0]["source_title"], "Official page")
        self.assertEqual(parsed["citations"][0]["cited_text"], "Published notice")

        gemini_result = {"candidates": [{"content": {"parts": [{"text": "Gemini answer"}]}, "groundingMetadata": {"groundingChunks": [{"web": {"uri": self.url, "title": "Gemini page"}}]}}]}
        self.assertEqual(parse_web_chat_response("gemini", gemini_result)["answer"], "Gemini answer")
        anthropic_result = {"content": [{"type": "text", "text": "Claude answer", "citations": [{"type": "web_search_result_location", "url": self.url, "title": "Claude page", "cited_text": "A sourced detail"}]}]}
        self.assertEqual(parse_web_chat_response("anthropic", anthropic_result)["citations"][0]["source_title"], "Claude page")

    def test_general_chat_discards_unsafe_citations(self):
        result = {"output_text": "Answer", "output": [{"annotations": [{"type": "url_citation", "url": "http://insecure.example/x", "title": "Unsafe"}]}]}
        self.assertEqual(parse_web_chat_response("openai-compatible", result)["citations"], [])

    def test_general_chat_rejects_unfinished_search_and_bad_root(self):
        with self.assertRaises(IncompleteWebSearch):
            parse_web_chat_response("anthropic", {"stop_reason": "pause_turn", "content": [{"type": "text", "text": "Partial"}]})
        with self.assertRaises(IncompleteWebSearch):
            parse_web_chat_response("openai-compatible", {"status": "incomplete", "output_text": "Partial"})
        with self.assertRaises(ValueError):
            parse_web_chat_response("openai-compatible", [])


class WebChatRequestTests(unittest.TestCase):
    def test_requests_enable_provider_native_search(self):
        openai = make_web_chat_request("openai-compatible", "https://api.example.test/v1", "key", "m", "What changed today?")
        self.assertEqual(openai.full_url, "https://api.example.test/v1/responses")
        self.assertEqual(json.loads(openai.data)["tools"], [{"type": "web_search"}])
        gemini = make_web_chat_request("google-gemini", "https://generativelanguage.googleapis.com/v1beta", "gkey", "gemini-2.5-flash", "Question")
        self.assertTrue(gemini.full_url.endswith("/v1beta/models/gemini-2.5-flash:generateContent"))
        self.assertEqual(json.loads(gemini.data)["tools"], [{"google_search": {}}])
        anthropic = make_web_chat_request("anthropic", "https://api.anthropic.com/v1", "akey", "claude", "Question")
        self.assertEqual(json.loads(anthropic.data)["tools"][0]["type"], "web_search_20250305")


if __name__ == "__main__":
    unittest.main()
