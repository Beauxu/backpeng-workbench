from __future__ import annotations

import http.cookiejar
import json
import os
import socket
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener, urlopen

ROOT = Path(__file__).resolve().parents[1]


class SearchProviderStub(BaseHTTPRequestHandler):
    search_supported = True
    calls = []

    def log_message(self, *args):
        pass

    def do_POST(self):
        body = json.loads(self.rfile.read(int(self.headers.get('Content-Length', '0'))))
        type(self).calls.append((self.path, body))
        status = 200
        if self.path.endswith('/responses'):
            if not type(self).search_supported:
                status, result = 404, {'error': 'upstream body must not be exposed'}
            else:
                result = {'output': [{'type': 'message', 'content': [{
                    'type': 'output_text', 'text': '这是依据网页来源整理的测试回答。',
                    'annotations': [{'type': 'url_citation', 'url': 'https://example.org/official-notice',
                                     'title': '官方通知（测试来源）', 'cited_text': '这段依据来自 provider 返回的引用。'}],
                }]}]}
        elif self.path.endswith('/chat/completions'):
            result = {'choices': [{'message': {'content': '普通 AI 建议仍然可用。'}}]}
        else:
            status, result = 404, {'error': 'unknown path'}
        raw = json.dumps(result, ensure_ascii=False).encode('utf-8')
        self.send_response(status)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class AIWebChatAPITests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix='workbench-web-chat-test-')
        cls.data_dir = Path(cls.temp.name) / 'data'
        cls.upstream = ThreadingHTTPServer(('127.0.0.1', 0), SearchProviderStub)
        cls.upstream_thread = threading.Thread(target=cls.upstream.serve_forever, daemon=True)
        cls.upstream_thread.start()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            cls.port = sock.getsockname()[1]
        cls.base = f'http://127.0.0.1:{cls.port}'
        env = os.environ.copy()
        env.update({'WORKBENCH_DATA_DIR': str(cls.data_dir), 'WORKBENCH_HOST': '0.0.0.0',
                    'PORT': str(cls.port), 'WORKBENCH_COOKIE_SECURE': '0',
                    'WORKBENCH_PYDANTIC_AI_PILOT': '0'})
        cls.proc = subprocess.Popen([sys.executable, str(ROOT / 'server.py')], cwd=ROOT, env=env,
                                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        for _ in range(60):
            try:
                with urlopen(cls.base + '/health', timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                if cls.proc.poll() is not None:
                    raise RuntimeError('Test server exited before becoming ready')
                time.sleep(.1)
        else:
            raise RuntimeError('Test server did not become ready')
        cls.jar = http.cookiejar.CookieJar()
        cls.client = build_opener(HTTPCookieProcessor(cls.jar))
        instance = cls('test_question_returns_provider_citations')
        status, _ = instance.call('/api/setup', 'POST', {'password': 'search-test-password-839'}, origin=False)
        if status != 200:
            raise RuntimeError('Test setup failed')
        status, _ = instance.call('/api/ai/config', 'POST', {
            'provider': 'openai-compatible', 'base_url': f'http://127.0.0.1:{cls.upstream.server_port}/v1',
            'model': 'web-search-test-model', 'api_key': 'test-key-not-a-real-secret',
        })
        if status != 200:
            raise RuntimeError('Test AI configuration failed')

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
        SearchProviderStub.search_supported = True
        SearchProviderStub.calls.clear()

    def call(self, path, method='GET', body=None, origin=True, client=None):
        headers = {'Accept': 'application/json'}
        if body is not None:
            headers['Content-Type'] = 'application/json'
        if origin and method != 'GET':
            headers['Origin'] = self.base
        request = Request(self.base + path, data=json.dumps(body).encode('utf-8') if body is not None else None,
                          method=method, headers=headers)
        try:
            with (client or self.client).open(request, timeout=5) as response:
                return response.status, json.loads(response.read())
        except HTTPError as exc:
            return exc.code, json.loads(exc.read())

    def test_question_returns_provider_citations(self):
        status, before = self.call('/api/data')
        self.assertEqual(status, 200)
        status, result = self.call('/api/ai/chat', 'POST', {'question': '请搜索并解释这个通知。'})
        self.assertEqual(status, 200)
        self.assertIn('测试回答', result['answer'])
        self.assertEqual(result['citations'][0]['source_url'], 'https://example.org/official-notice')
        self.assertEqual(result['citations'][0]['cited_text'], '这段依据来自 provider 返回的引用。')
        self.assertEqual(SearchProviderStub.calls[0][0], '/v1/responses')
        self.assertEqual(SearchProviderStub.calls[0][1]['tools'], [{'type': 'web_search'}])
        self.assertEqual(self.call('/api/data')[1], before)

    def test_unsupported_search_does_not_break_ordinary_ai(self):
        SearchProviderStub.search_supported = False
        status, result = self.call('/api/ai/chat', 'POST', {'question': '查一下最新消息。'})
        self.assertEqual(status, 502)
        self.assertIn('不支持内置网页搜索', result['error'])
        self.assertNotIn('upstream body', result['error'])
        status, result = self.call('/api/ai/summary', 'POST', {})
        self.assertEqual(status, 200)
        self.assertIn('仍然可用', result['summary'])

    def test_invalid_question_and_request_protection(self):
        self.assertEqual(self.call('/api/ai/chat', 'POST', {'question': ''})[0], 400)
        self.assertEqual(self.call('/api/ai/chat', 'POST', {'question': 'x' * 2001})[0], 400)
        self.assertEqual(self.call('/api/ai/chat', 'POST', {'question': 'hello'}, origin=False)[0], 403)
        self.assertEqual(self.call('/api/ai/chat', 'POST', {'question': 'hello'}, client=build_opener())[0], 401)

    def test_pydantic_ai_pilot_is_disabled_by_default(self):
        status, result = self.call('/api/ai/pilot', 'POST', {'question': 'pilot'})
        self.assertEqual(status, 404)
        self.assertEqual(result['error'], 'Not found')


if __name__ == '__main__':
    unittest.main()
