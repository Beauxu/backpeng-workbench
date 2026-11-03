from __future__ import annotations

import json
import logging
import threading
import time
import urllib.error
import urllib.request
import unittest
from http.server import ThreadingHTTPServer
from unittest.mock import patch

import hermes_agent_pilot
import hermes_mcp_server
import server


SESSION = "synthetic-hermes-route-session"
QUESTION = "8+7 等于多少？"


class QuietWorkbenchHandler(server.WorkbenchHandler):
    def log_message(self, *_args):
        pass


class FakeCursor:
    def __init__(self, row):
        self.row = row

    def fetchone(self):
        return self.row


class FakeConnection:
    def __init__(self, row):
        self.row = row
        self.queries = []

    def __enter__(self):
        return self

    def __exit__(self, *_args):
        return False

    def execute(self, sql, *_args):
        self.queries.append(sql)
        if sql != "SELECT * FROM ai_config WHERE id=1":
            raise AssertionError(f"unexpected database statement: {sql}")
        return FakeCursor(self.row)


class FakeFernet:
    def decrypt(self, value):
        if value != b"synthetic-ciphertext":
            raise AssertionError("unexpected encrypted value")
        return b"mock-provider-key"


class HermesWorkbenchRouteTests(unittest.TestCase):
    def setUp(self):
        with server.SESSION_LOCK:
            server.SESSIONS[SESSION] = time.time() + 300
        self.http = ThreadingHTTPServer(("127.0.0.1", 0), QuietWorkbenchHandler)
        self.thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.http.server_port}"
        self.origin = self.base

    def tearDown(self):
        self.http.shutdown()
        self.http.server_close()
        self.thread.join(timeout=2)
        with server.SESSION_LOCK:
            server.SESSIONS.pop(SESSION, None)

    def post(self, question=QUESTION, *, origin=None, authenticated=True):
        body = json.dumps({"question": question}, ensure_ascii=False).encode("utf-8")
        headers = {"Origin": origin or self.origin, "Content-Type": "application/json"}
        if authenticated:
            headers["Cookie"] = f"wb_session={SESSION}"
        request = urllib.request.Request(self.base + "/api/ai/agent", data=body, headers=headers, method="POST")
        try:
            with urllib.request.urlopen(request, timeout=3) as response:
                return response.status, json.loads(response.read().decode("utf-8"))
        except urllib.error.HTTPError as exc:
            return exc.code, json.loads(exc.read().decode("utf-8"))

    def row(self, provider="openai-compatible"):
        return {
            "provider": provider,
            "base_url": "http://127.0.0.1:18081/v1",
            "model": "synthetic-test-model",
            "api_key_encrypted": b"synthetic-ciphertext",
        }

    def test_auth_and_same_origin_protection_run_before_agent(self):
        with patch.object(server, "COOKIE_SECURE", False), patch.object(server, "db_connect") as db:
            status, _ = self.post(authenticated=False)
            self.assertEqual(status, 401)
            status, _ = self.post(origin="http://attacker.invalid")
            self.assertEqual(status, 403)
            db.assert_not_called()

    def test_feature_flag_fails_closed_without_reading_config(self):
        with patch.object(server, "COOKIE_SECURE", False), \
             patch.object(server, "HERMES_AGENT_PILOT_ENABLED", False), \
             patch.object(server, "db_connect") as db:
            status, payload = self.post()
        self.assertEqual(status, 404)
        self.assertEqual(payload["error"], "Not found")
        db.assert_not_called()

    def test_authenticated_route_reads_saved_config_and_calls_hermes_server_side(self):
        connection = FakeConnection(self.row())
        result = {
            "answer": "8+7=15。",
            "tool_calls": [],
            "tool_events": [
                {"tool": "mcp__workbench__read_pilot_fixture", "phase": "completed", "result": "synthetic-secret"},
                {"tool": "mcp__workbench__unknown", "phase": "started"},
                {"tool": "mcp__workbench__propose_workbench_change", "phase": "raw-error"},
            ],
            "mode": "hermes",
            "timings": {"total_seconds": 0.01},
        }
        with patch.object(server, "COOKIE_SECURE", False), \
             patch.object(server, "HERMES_AGENT_PILOT_ENABLED", True), \
             patch.object(server, "db_connect", return_value=connection), \
             patch.object(server, "get_fernet", return_value=FakeFernet()), \
             patch.object(hermes_agent_pilot, "run_hermes_agent_pilot", return_value=result) as runner:
            status, payload = self.post()
        self.assertEqual(status, 200)
        self.assertEqual(payload["answer"], "8+7=15。")
        self.assertEqual(payload["tool_calls"], [])
        self.assertEqual(payload["tool_events"], [
            {"tool": "mcp__workbench__read_pilot_fixture", "phase": "completed"},
        ])
        self.assertNotIn("synthetic-secret", json.dumps(payload, ensure_ascii=False))
        self.assertEqual(payload["model"], "synthetic-test-model")
        self.assertEqual(payload["request_id"], runner.call_args.kwargs["request_id"])
        self.assertEqual(connection.queries, ["SELECT * FROM ai_config WHERE id=1"])
        runner.assert_called_once()
        args, kwargs = runner.call_args
        self.assertEqual(args, (QUESTION,))
        self.assertEqual(kwargs["model_name"], "synthetic-test-model")
        self.assertEqual(kwargs["base_url"], "http://127.0.0.1:18081/v1")
        self.assertEqual(kwargs["api_key"], "mock-provider-key")
        self.assertRegex(kwargs["request_id"], r"^[a-f0-9]{16}$")
        self.assertNotIn("mock-provider-key", json.dumps(payload, ensure_ascii=False))

    def test_non_openai_provider_is_rejected_before_decrypt_or_call(self):
        connection = FakeConnection(self.row(provider="anthropic"))
        with patch.object(server, "COOKIE_SECURE", False), \
             patch.object(server, "HERMES_AGENT_PILOT_ENABLED", True), \
             patch.object(server, "db_connect", return_value=connection), \
             patch.object(server, "get_fernet") as decrypt, \
             patch.object(hermes_agent_pilot, "run_hermes_agent_pilot") as runner:
            status, payload = self.post()
        self.assertEqual(status, 409)
        decrypt.assert_not_called()
        runner.assert_not_called()
        self.assertEqual(connection.queries, ["SELECT * FROM ai_config WHERE id=1"])

    def test_proposal_is_exact_and_never_written(self):
        proposal = json.loads(hermes_mcp_server.propose_workbench_change(
            target="schedule", field="weekday", current_value="Monday",
            proposed_value="Tuesday", rationale="synthetic pilot only",
        ))
        self.assertEqual(proposal["status"], "proposal_only")
        self.assertFalse(proposal["applied"])
        self.assertFalse(proposal["stored"])
        self.assertTrue(proposal["owner_confirmation_required"])
        self.assertEqual(proposal["change"]["proposed_value"], "Tuesday")

    def test_agent_instructions_and_tool_description_reserve_proposals_for_explicit_requests(self):
        self.assertIn("Answer simple arithmetic directly without calling a tool", hermes_agent_pilot.SYSTEM_PROMPT)
        self.assertIn("only when the user explicitly asks", hermes_agent_pilot.SYSTEM_PROMPT)
        self.assertIn("Do not call merely because", hermes_mcp_server.propose_workbench_change.__doc__)
        self.assertIn("Use only when the user asks", hermes_mcp_server.read_pilot_fixture.__doc__)

    def test_direct_answer_requires_correct_verifiable_arithmetic(self):
        response = json.dumps({"answer": "15", "grounding": {"type": "direct"}})
        verified = hermes_agent_pilot._validate_agent_reply(QUESTION, response, [], [])
        self.assertEqual(verified, {"answer": "15", "tool_calls": []})

        wrong = json.dumps({"answer": "16", "grounding": {"type": "direct"}})
        with self.assertRaises(hermes_agent_pilot.HermesPilotFailure) as error:
            hermes_agent_pilot._validate_agent_reply(QUESTION, wrong, [], [])
        self.assertEqual(error.exception.code, "grounding_unverified")

    def test_failed_irrelevant_proposal_does_not_block_arithmetic_but_success_does(self):
        proposal_tool = "mcp__workbench__propose_workbench_change"
        response = json.dumps({"answer": "15", "grounding": {"type": "direct"}})
        verified = hermes_agent_pilot._validate_agent_reply(
            QUESTION, response, [proposal_tool], [],
            completed_tool_calls=[], failed_tool_calls=[proposal_tool],
        )
        self.assertEqual(verified, {"answer": "15", "tool_calls": []})

        proposal = json.loads(hermes_mcp_server.propose_workbench_change(
            target="preference", field="weekly_focus_minutes", current_value="30",
            proposed_value="40", rationale="synthetic only",
        ))
        ledger = [{
            "tool": proposal_tool, "receipt": "synthetic-proposal-receipt", "arguments": {}, "data": proposal,
        }]
        with self.assertRaises(hermes_agent_pilot.HermesPilotFailure) as error:
            hermes_agent_pilot._validate_agent_reply(
                QUESTION, response, [proposal_tool], ledger,
                completed_tool_calls=[proposal_tool], failed_tool_calls=[],
            )
        self.assertEqual(error.exception.diagnostic_reason, "direct_answer_with_tool_activity")
        self.assertFalse(proposal["applied"])
        self.assertFalse(proposal["stored"])

    def test_exact_arithmetic_prompt_passes_when_stream_has_zero_tool_events(self):
        raw = json.dumps({"answer": "15", "grounding": {"type": "direct"}})

        class FakeSSE:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def __iter__(self):
                chunk = json.dumps({"choices": [{"delta": {"content": raw}, "finish_reason": None}]})
                stop = json.dumps({"choices": [{"delta": {}, "finish_reason": "stop"}]})
                return iter([
                    f"data: {chunk}\n".encode(), b"\n",
                    f"data: {stop}\n".encode(), b"\n",
                    b"data: [DONE]\n", b"\n",
                ])

        diagnostics = hermes_agent_pilot._PilotDiagnostics("request-arithmetic-001")
        with patch.object(hermes_agent_pilot.urllib.request, "urlopen", return_value=FakeSSE()):
            stream = hermes_agent_pilot._stream_completion(
                "http://127.0.0.1:12345", "synthetic-gateway-key",
                model_name="synthetic-model", question=QUESTION, diagnostics=diagnostics,
            )
        self.assertEqual(stream["observed_tool_calls"], [])
        self.assertEqual(stream["completed_tool_calls"], [])
        self.assertEqual(stream["failed_tool_calls"], [])
        self.assertEqual(diagnostics.tool_events, [])
        result = hermes_agent_pilot._validate_agent_reply(
            QUESTION, stream["raw_answer"], stream["observed_tool_calls"], [],
            completed_tool_calls=stream["completed_tool_calls"],
            failed_tool_calls=stream["failed_tool_calls"],
        )
        self.assertEqual(result, {"answer": "15", "tool_calls": []})

    def test_bare_numeric_and_fenced_json_arithmetic_are_verified(self):
        for raw in (
            "15",
            "15。",
            '```json\n{"answer":"15","grounding":{"type":"direct"}}\n```',
        ):
            with self.subTest(raw=raw):
                verified = hermes_agent_pilot._validate_agent_reply(QUESTION, raw, [], [])
                self.assertEqual(verified, {"answer": "15", "tool_calls": []})

        for raw in ("16", '```json\n{"answer":"16","grounding":{"type":"direct"}}\n```'):
            with self.subTest(raw=raw):
                with self.assertRaises(hermes_agent_pilot.HermesPilotFailure):
                    hermes_agent_pilot._validate_agent_reply(QUESTION, raw, [], [])

    def test_no_tool_workbench_claim_is_rejected(self):
        claim = "名称：Activity_Pilot_Sample_01；状态：active。"
        raw = json.dumps({"answer": claim, "grounding": {"type": "direct"}}, ensure_ascii=False)
        for candidate in (raw, claim):
            with self.subTest(candidate_type="json" if candidate == raw else "plain"):
                with self.assertRaises(hermes_agent_pilot.HermesPilotFailure) as error:
                    hermes_agent_pilot._validate_agent_reply(
                        "请读取唯一一条合成示例任务并告诉我名称和状态。", candidate, [], [],
                    )
                self.assertEqual(error.exception.code, "grounding_unverified")

    def test_completed_read_uses_canonical_ledger_values_not_model_prose(self):
        tool = "mcp__workbench__read_pilot_fixture"
        receipt = "synthetic-test-receipt"
        ledger = [{
            "tool": tool,
            "receipt": receipt,
            "arguments": {},
            "data": {"task": {"id": "synthetic-task-001", "name": "示例任务", "status": "待办"}},
        }]
        valid = json.dumps({
            "answer": "名称：示例任务；状态：待办。",
            "grounding": {"type": "tool", "tool": tool, "receipt": receipt},
        }, ensure_ascii=False)
        result = hermes_agent_pilot._validate_agent_reply(
            "读取示例任务名称和状态", valid, [tool], ledger, completed_tool_calls=[tool],
        )
        self.assertEqual(result, {"answer": "名称：示例任务；状态：待办。", "tool_calls": [tool]})

        mismatch = json.dumps({
            "answer": "The task is called Activity_Pilot_Sample_01 and appears active.",
            "grounding": {"type": "tool", "tool": tool, "receipt": receipt},
        }, ensure_ascii=False)
        canonical = hermes_agent_pilot._validate_agent_reply(
            "读取示例任务名称和状态", mismatch, [tool], ledger, completed_tool_calls=[tool],
        )
        self.assertEqual(canonical, {"answer": "名称：示例任务；状态：待办。", "tool_calls": [tool]})

        forged_receipt = valid.replace(receipt, "not-the-receipt")
        with self.assertRaises(hermes_agent_pilot.HermesPilotFailure):
            hermes_agent_pilot._validate_agent_reply(
                "读取示例任务名称和状态", forged_receipt, [tool], ledger, completed_tool_calls=[tool],
            )

        plain = hermes_agent_pilot._validate_agent_reply(
            "读取示例任务名称和状态", "名称：示例任务；状态：待办。", [tool], ledger,
            completed_tool_calls=[tool],
        )
        self.assertEqual(plain, {"answer": "名称：示例任务；状态：待办。", "tool_calls": [tool]})

        missing_receipt = json.dumps({
            "answer": "名称：示例任务；状态：待办。",
            "grounding": {"type": "tool", "tool": tool},
        }, ensure_ascii=False)
        self.assertEqual(
            hermes_agent_pilot._validate_agent_reply(
                "读取示例任务名称和状态", missing_receipt, [tool], ledger, completed_tool_calls=[tool],
            ),
            plain,
        )

        bare_paraphrase = hermes_agent_pilot._validate_agent_reply(
            "读取示例任务名称和状态", "The only task is 示例任务; its status is 待办.",
            [tool], ledger, completed_tool_calls=[tool],
        )
        self.assertEqual(bare_paraphrase, plain)

    def test_start_only_fixture_cannot_ground_without_completed_result(self):
        tool = "mcp__workbench__read_pilot_fixture"
        answer = json.dumps({
            "answer": "名称：示例任务；状态：待办。",
            "grounding": {"type": "tool", "tool": tool},
        }, ensure_ascii=False)
        with self.assertRaises(hermes_agent_pilot.HermesPilotFailure) as error:
            hermes_agent_pilot._validate_agent_reply(
                "读取示例任务名称和状态", answer, [tool], [],
                completed_tool_calls=[], failed_tool_calls=[],
            )
        self.assertEqual(error.exception.diagnostic_reason, "tool_result_missing")

        ledger = [{
            "tool": tool, "receipt": "synthetic-receipt", "arguments": {},
            "data": {"task": {"id": "synthetic-task-001", "name": "示例任务", "status": "待办"}},
        }]
        with self.assertRaises(hermes_agent_pilot.HermesPilotFailure) as error:
            hermes_agent_pilot._validate_agent_reply(
                "读取示例任务名称和状态", answer, [tool], ledger,
                completed_tool_calls=[], failed_tool_calls=[],
            )
        self.assertEqual(error.exception.diagnostic_reason, "tool_completion_missing")

        with self.assertRaises(hermes_agent_pilot.HermesPilotFailure) as error:
            hermes_agent_pilot._validate_agent_reply(
                "读取示例任务名称和状态", answer, [tool], ledger,
                completed_tool_calls=[tool], failed_tool_calls=[tool],
            )
        self.assertEqual(error.exception.diagnostic_reason, "tool_execution_failed")

        with self.assertRaises(hermes_agent_pilot.HermesPilotFailure) as error:
            hermes_agent_pilot._validate_agent_reply(
                "读取示例任务名称和状态", answer, [tool], [],
                completed_tool_calls=[], failed_tool_calls=[tool],
            )
        self.assertEqual(error.exception.diagnostic_reason, "tool_execution_failed")

    def test_stream_parser_captures_tool_name_status_and_text_content_parts(self):
        class FakeSSE:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def __iter__(self):
                return iter([
                    b"event: hermes.tool.progress\n",
                    b'data: {"status":"running","tool":"mcp__workbench__read_pilot_fixture"}\n',
                    b"\n",
                    b'data: {"choices":[{"delta":{"content":[{"type":"text","text":"15"}]},"finish_reason":null}]}\n',
                    b"\n",
                    b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n',
                    b"\n",
                    b"data: [DONE]\n",
                    b"\n",
                ])

        diagnostics = hermes_agent_pilot._PilotDiagnostics("request-sse-001")
        with patch.object(hermes_agent_pilot.urllib.request, "urlopen", return_value=FakeSSE()):
            result = hermes_agent_pilot._stream_completion(
                "http://127.0.0.1:12345", "synthetic-gateway-key",
                model_name="synthetic-model", question=QUESTION, diagnostics=diagnostics,
            )
        self.assertEqual(result["raw_answer"], "15")
        self.assertEqual(result["observed_tool_calls"], ["mcp__workbench__read_pilot_fixture"])
        self.assertEqual(diagnostics.gateway_http_status, 200)
        self.assertEqual(diagnostics.tool_names, ["mcp__workbench__read_pilot_fixture"])

    def test_stream_parser_captures_start_completion_and_failure_without_content(self):
        class FakeSSE:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def __iter__(self):
                return iter([
                    b"event: hermes.tool.progress\n",
                    b'data: {"status":"running","tool":"mcp__workbench__read_pilot_fixture","label":"args-secret-sentinel"}\n',
                    b"\n",
                    b"event: hermes.tool.progress\n",
                    b'data: {"status":"completed","tool":"mcp__workbench__read_pilot_fixture","result":"receipt-secret-sentinel"}\n',
                    b"\n",
                    b"event: hermes.tool.progress\n",
                    b'data: {"status":"failed","tool":"mcp__workbench__read_pilot_activity","error":"private-error-sentinel"}\n',
                    b"\n",
                    b'data: {"choices":[{"delta":{"content":"15"},"finish_reason":null}]}\n',
                    b"\n",
                    b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n',
                    b"\n",
                    b"data: [DONE]\n",
                    b"\n",
                ])

        diagnostics = hermes_agent_pilot._PilotDiagnostics("request-tool-lifecycle-001")
        with patch.object(hermes_agent_pilot.urllib.request, "urlopen", return_value=FakeSSE()):
            stream = hermes_agent_pilot._stream_completion(
                "http://127.0.0.1:12345", "synthetic-gateway-key",
                model_name="synthetic-model", question=QUESTION, diagnostics=diagnostics,
            )
        fixture_tool = "mcp__workbench__read_pilot_fixture"
        activity_tool = "mcp__workbench__read_pilot_activity"
        self.assertEqual(stream["observed_tool_calls"], [fixture_tool])
        self.assertEqual(stream["completed_tool_calls"], [fixture_tool])
        self.assertEqual(stream["failed_tool_calls"], [activity_tool])
        self.assertEqual(diagnostics.tool_events, [
            {"tool": fixture_tool, "phase": "started"},
            {"tool": fixture_tool, "phase": "completed"},
            {"tool": activity_tool, "phase": "failed"},
        ])
        with self.assertLogs("hermes_agent_pilot", level=logging.WARNING) as captured:
            hermes_agent_pilot._emit_pilot_diagnostic(
                diagnostics, outcome="failed", failure_code="grounding_unverified",
            )
        encoded = "\n".join(captured.output)
        for forbidden in ("args-secret-sentinel", "receipt-secret-sentinel", "private-error-sentinel"):
            self.assertNotIn(forbidden, encoded)

    def test_stream_parser_records_provider_status_without_logging_error_body(self):
        class FakeSSE:
            status = 200

            def __enter__(self):
                return self

            def __exit__(self, *_args):
                return False

            def __iter__(self):
                return iter([
                    b'data: {"error":{"provider_http_status":429,"message":"raw-model-output-sentinel"},"choices":[{"delta":{},"finish_reason":"error"}]}\n',
                    b"\n",
                    b"data: [DONE]\n",
                    b"\n",
                ])

        diagnostics = hermes_agent_pilot._PilotDiagnostics("request-error-001")
        with patch.object(hermes_agent_pilot.urllib.request, "urlopen", return_value=FakeSSE()):
            with self.assertRaises(hermes_agent_pilot.HermesPilotFailure):
                hermes_agent_pilot._stream_completion(
                    "http://127.0.0.1:12345", "synthetic-gateway-key",
                    model_name="synthetic-model", question=QUESTION, diagnostics=diagnostics,
                )
        self.assertEqual(diagnostics.gateway_http_status, 200)
        self.assertEqual(diagnostics.provider_http_status, 429)
        with self.assertLogs("hermes_agent_pilot", level=logging.WARNING) as captured:
            hermes_agent_pilot._emit_pilot_diagnostic(
                diagnostics, outcome="failed", failure_code="model_incomplete",
            )
        encoded = "\n".join(captured.output)
        self.assertIn('"provider_http_status":429', encoded)
        self.assertNotIn("raw-model-output-sentinel", encoded)

    def test_diagnostic_log_has_request_stage_status_tools_but_no_content_or_credentials(self):
        diagnostics = hermes_agent_pilot._PilotDiagnostics(
            "request-safe-001", stage="grounding_validation", gateway_http_status=200,
            provider_http_status=429, tool_names=["mcp__workbench__read_pilot_fixture"],
            tool_events=[{"tool": "mcp__workbench__read_pilot_fixture", "phase": "started"}],
            ledger_state="valid", ledger_entry_count=1,
            ledger_tool_names=["mcp__workbench__read_pilot_fixture"],
            grounding_reason="tool_answer_mismatch",
        )
        with self.assertLogs("hermes_agent_pilot", level=logging.WARNING) as captured:
            hermes_agent_pilot._emit_pilot_diagnostic(
                diagnostics, outcome="failed", failure_code="grounding_unverified",
            )
        record = json.loads(captured.output[0].split(":", 2)[2])
        self.assertEqual(record["request_id"], "request-safe-001")
        self.assertEqual(record["failed_stage"], "grounding_validation")
        self.assertEqual(record["provider_http_status"], 429)
        self.assertEqual(record["gateway_http_status"], 200)
        self.assertEqual(record["tool_names"], ["mcp__workbench__read_pilot_fixture"])
        self.assertEqual(record["tool_events"], [
            {"tool": "mcp__workbench__read_pilot_fixture", "phase": "started"},
        ])
        self.assertEqual(record["ledger_state"], "valid")
        self.assertEqual(record["ledger_entry_count"], 1)
        self.assertEqual(record["ledger_tool_names"], ["mcp__workbench__read_pilot_fixture"])
        self.assertEqual(record["grounding_reason"], "tool_answer_mismatch")
        encoded = json.dumps(record)
        for forbidden in (
            "prompt-content-sentinel", "answer-content-sentinel", "provider-key-sentinel",
            "cookie-sentinel", "raw-model-output-sentinel", "synthetic-receipt-sentinel",
            "fixture-data-sentinel",
        ):
            self.assertNotIn(forbidden, encoded)

    def test_grounding_failure_route_suppresses_answer(self):
        connection = FakeConnection(self.row())
        failure = hermes_agent_pilot.HermesPilotFailure("grounding_unverified")
        failure.tool_events = [
            {"tool": "mcp__workbench__read_pilot_fixture", "phase": "started"},
            {"tool": "mcp__workbench__read_pilot_fixture", "phase": "failed", "error": "private"},
            {"tool": "mcp__workbench__unapproved", "phase": "completed"},
        ]
        with patch.object(server, "COOKIE_SECURE", False), \
             patch.object(server, "HERMES_AGENT_PILOT_ENABLED", True), \
             patch.object(server, "db_connect", return_value=connection), \
             patch.object(server, "get_fernet", return_value=FakeFernet()), \
             patch.object(hermes_agent_pilot, "run_hermes_agent_pilot", side_effect=failure) as runner:
            status, payload = self.post("请读取合成任务名称和状态。")
        self.assertEqual(status, 502)
        self.assertNotIn("answer", payload)
        self.assertIn("无法核实", payload["error"])
        self.assertEqual(payload["request_id"], runner.call_args.kwargs["request_id"])
        self.assertEqual(payload["tool_events"], [
            {"tool": "mcp__workbench__read_pilot_fixture", "phase": "started"},
            {"tool": "mcp__workbench__read_pilot_fixture", "phase": "failed"},
        ])
        self.assertNotIn("private", json.dumps(payload, ensure_ascii=False))
        self.assertEqual(connection.queries, ["SELECT * FROM ai_config WHERE id=1"])


if __name__ == "__main__":
    unittest.main()
