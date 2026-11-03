from __future__ import annotations

import hashlib
import http.cookiejar
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

try:
    import pydantic_ai  # noqa: F401
    import openai  # noqa: F401
    HAS_PYDANTIC_AI = True
except ImportError:
    HAS_PYDANTIC_AI = False

ROOT = Path(__file__).resolve().parents[1]


class OpenAICompatibleToolStub(BaseHTTPRequestHandler):
    requests: list[tuple[str, dict, str]] = []

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get("Content-Length", "0"))))
        type(self).requests.append((self.path, body, self.headers.get("Authorization", "")))
        if len(type(self).requests) == 1:
            response = {
                "id": "chatcmpl-pilot-tool",
                "object": "chat.completion",
                "created": 1,
                "model": "pilot-model",
                "choices": [{
                    "index": 0,
                    "message": {
                        "role": "assistant",
                        "content": None,
                        "tool_calls": [{
                            "id": "call_pilot_probe",
                            "type": "function",
                            "function": {"name": "workbench_tool_probe", "arguments": "{}"},
                        }],
                    },
                    "finish_reason": "tool_calls",
                }],
                "usage": {"prompt_tokens": 15, "completion_tokens": 5, "total_tokens": 20},
            }
        else:
            response = {
                "id": "chatcmpl-pilot-answer",
                "object": "chat.completion",
                "created": 2,
                "model": "pilot-model",
                "choices": [{
                    "index": 0,
                    "message": {"role": "assistant", "content": "工具探针成功；没有读取工作台记录。"},
                    "finish_reason": "stop",
                }],
                "usage": {"prompt_tokens": 25, "completion_tokens": 12, "total_tokens": 37},
            }
        raw = json.dumps(response, ensure_ascii=False).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


@unittest.skipUnless(HAS_PYDANTIC_AI, "optional PydanticAI pilot dependencies are not installed")
class PydanticAIPilotAPITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="workbench-pydantic-ai-pilot-")
        cls.data_dir = Path(cls.temp.name) / "data"
        OpenAICompatibleToolStub.requests.clear()
        cls.upstream = ThreadingHTTPServer(("127.0.0.1", 0), OpenAICompatibleToolStub)
        cls.upstream_thread = threading.Thread(target=cls.upstream.serve_forever, daemon=True)
        cls.upstream_thread.start()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env.update({
            "WORKBENCH_DATA_DIR": str(cls.data_dir),
            "WORKBENCH_HOST": "127.0.0.1",
            "PORT": str(cls.port),
            "WORKBENCH_COOKIE_SECURE": "0",
            "WORKBENCH_PYDANTIC_AI_PILOT": "1",
        })
        cls.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")],
            cwd=ROOT,
            env=env,
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
        )
        for _ in range(80):
            try:
                with opener().open(cls.base + "/health", timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                if cls.proc.poll() is not None:
                    raise RuntimeError("Test workbench exited before becoming ready")
                time.sleep(0.1)
        else:
            raise RuntimeError("Test workbench did not become ready")
        cls.jar = http.cookiejar.CookieJar()
        cls.client = build_opener(HTTPCookieProcessor(cls.jar))
        instance = cls("test_pilot_executes_only_fixed_tool_and_preserves_workbench_data")
        status, _ = instance.call("/api/setup", "POST", {"password": "pilot-test-password-839"}, origin=False)
        if status != 200:
            raise RuntimeError("Test workbench setup failed")
        status, _ = instance.call("/api/ai/config", "POST", {
            "provider": "openai-compatible",
            "base_url": f"http://127.0.0.1:{cls.upstream.server_port}/v1",
            "model": "pilot-model",
            "api_key": "unit-test-not-a-real-secret",
        })
        if status != 200:
            raise RuntimeError("Test AI configuration failed")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
            cls.proc.wait(timeout=4)
        cls.upstream.shutdown()
        cls.upstream.server_close()
        cls.upstream_thread.join(timeout=2)
        cls.temp.cleanup()

    def setUp(self):
        OpenAICompatibleToolStub.requests.clear()

    def call(self, path, method="GET", body=None, origin=True, client=None):
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if origin and method != "GET":
            headers["Origin"] = self.base
        request = Request(
            self.base + path,
            data=json.dumps(body, ensure_ascii=False).encode("utf-8") if body is not None else None,
            method=method,
            headers=headers,
        )
        try:
            with (client or self.client).open(request, timeout=12) as response:
                return response.status, json.loads(response.read())
        except HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def test_pilot_executes_only_fixed_tool_and_preserves_workbench_data(self):
        unauthenticated = build_opener()
        self.assertEqual(self.call("/api/ai/pilot", "POST", {"question": "验证"}, client=unauthenticated)[0], 401)
        self.assertEqual(self.call("/api/ai/pilot", "POST", {"question": "验证"}, origin=False)[0], 403)
        unsupported_mode_request = {"mode": "unsupported", "question": "验证模式校验"}
        self.assertEqual(self.call("/api/ai/pilot", "POST", unsupported_mode_request, client=unauthenticated)[0], 401)
        self.assertEqual(self.call("/api/ai/pilot", "POST", unsupported_mode_request, origin=False)[0], 403)
        self.assertEqual(self.call("/api/ai/pilot", "POST", unsupported_mode_request)[0], 400)
        self.assertEqual(self.call("/api/ai/pilot", "POST", {"question": ""})[0], 400)
        self.assertEqual(self.call("/api/ai/pilot", "POST", {"question": "x" * 1001})[0], 400)
        self.assertEqual(OpenAICompatibleToolStub.requests, [])

        status, before = self.call("/api/data")
        self.assertEqual(status, 200)
        with sqlite3.connect(self.data_dir / "workbench.db") as conn:
            schema_before = conn.execute(
                "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name"
            ).fetchall()
            config_before = conn.execute(
                "SELECT provider,base_url,model,updated_at,api_key_encrypted FROM ai_config WHERE id=1"
            ).fetchone()
        key_digest_before = hashlib.sha256(config_before[4]).hexdigest()

        status, result = self.call("/api/ai/pilot", "POST", {"question": "请执行一次 PydanticAI 工具探针。"})
        self.assertEqual(status, 200, result)
        self.assertTrue(result["tool_called"])
        self.assertEqual(result["model"], "pilot-model")
        self.assertIn("工具探针成功", result["answer"])
        self.assertEqual(len(OpenAICompatibleToolStub.requests), 2)
        first_path, first_body, auth_header = OpenAICompatibleToolStub.requests[0]
        self.assertEqual(first_path, "/v1/chat/completions")
        self.assertEqual(auth_header, "Bearer unit-test-not-a-real-secret")
        self.assertEqual([item["function"]["name"] for item in first_body["tools"]], ["workbench_tool_probe"])
        self.assertNotIn("unit-test-not-a-real-secret", json.dumps(first_body))
        self.assertIn("请执行一次 PydanticAI 工具探针。", json.dumps(first_body, ensure_ascii=False))
        messages_after_tool = OpenAICompatibleToolStub.requests[1][1]["messages"]
        tool_results = [message for message in messages_after_tool if message.get("role") == "tool"]
        self.assertEqual(len(tool_results), 1)
        self.assertIn("未读取或更改工作台数据", tool_results[0]["content"])

        status, after = self.call("/api/data")
        self.assertEqual(status, 200)
        self.assertEqual(after, before)
        with sqlite3.connect(self.data_dir / "workbench.db") as conn:
            schema_after = conn.execute(
                "SELECT type,name,sql FROM sqlite_master WHERE name NOT LIKE 'sqlite_%' ORDER BY type,name"
            ).fetchall()
            config_after = conn.execute(
                "SELECT provider,base_url,model,updated_at,api_key_encrypted FROM ai_config WHERE id=1"
            ).fetchone()
        self.assertEqual(schema_after, schema_before)
        self.assertEqual(config_after[:4], config_before[:4])
        self.assertEqual(hashlib.sha256(config_after[4]).hexdigest(), key_digest_before)


def opener():
    return build_opener()


if __name__ == "__main__":
    unittest.main()
