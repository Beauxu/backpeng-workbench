from __future__ import annotations

import json
import shutil
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
MODULE = ROOT / "modules" / "worker" / "module.js"
SHARED_LAYOUT = ROOT / "static" / "layout.js"
SHARED_CSS = ROOT / "static" / "modules.css"


class _Handler(BaseHTTPRequestHandler):
    state = None
    module_source = ""
    shared_source = ""
    shared_css = ""

    def log_message(self, *_args):
        pass

    def _send(self, status, body, content_type):
        data = body.encode() if isinstance(body, str) else body
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def do_GET(self):  # noqa: N802 - BaseHTTPRequestHandler API
        path = urlparse(self.path).path
        if path == "/modules/worker/module.js":
            self._send(200, self.module_source, "text/javascript; charset=utf-8")
        elif path == "/layout.js":
            self._send(200, self.shared_source, "text/javascript; charset=utf-8")
        elif path == "/modules.css":
            self._send(200, self.shared_css, "text/css; charset=utf-8")
        elif path == "/api/layouts/worker":
            with self.state["lock"]:
                layout = json.loads(json.dumps(self.state["layout"])) if self.state["layout"] else None
            self._send(200, json.dumps({"layout": layout}), "application/json")
        elif path == "/":
            self._send(200, _fixture_html(), "text/html; charset=utf-8")
        else:
            self._send(404, "not found", "text/plain")

    def do_PUT(self):  # noqa: N802 - BaseHTTPRequestHandler API
        if urlparse(self.path).path != "/api/layouts/worker":
            self._send(404, "not found", "text/plain")
            return
        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length) or b"{}")
        with self.state["lock"]:
            self.state["layout"] = payload["layout"]
            self.state["calls"].append(payload["layout"])
        self._send(200, json.dumps({"ok": True}), "application/json")


def _fixture_html():
    return """<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/modules.css"><style>
*{box-sizing:border-box}html,body{margin:0;background:#fff}#mainContent{width:1200px}.worker-module{width:1200px}.module-content{width:1160px;padding:12px}.identity-page-head{height:36px}.identity-stats{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:12px}.stat-card{border:1px solid #ddd;padding:12px}.card{min-height:0;border:1px solid #ddd;padding:12px}.section-heading{height:28px}.identity-side-card h3{margin:0}
@media(max-width:760px){#mainContent,.worker-module,.module-content{width:100%}.module-content{padding:12px}.identity-stats{grid-template-columns:repeat(3,minmax(0,1fr))}}
</style></head><body><main id="mainContent"><section class="module-frame worker-module" data-module-id="worker"><div class="module-content">
<div class="identity-page-head"><h1>Work</h1></div>
<div class="identity-stats"><div class="stat-card">Week plan</div><div class="stat-card">Completed</div><div class="stat-card">Open</div></div>
<div class="identity-detail-grid"><section class="card identity-tasks-card"><div class="section-heading">Tasks</div><div>Task list</div></section><aside class="card identity-side-card"><h3>Plan</h3><div>Progress</div></aside></div>
</div></section></main>
<script>window.__fixture={calls:[]};window.addEventListener('load',async()=>{try{const mod=await import('/modules/worker/module.js');const root=document.querySelector('#mainContent');const context={locale:'en',escape:value=>String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),api:async(url,method,body)=>{const response=await fetch(url,{method:method||'GET',headers:body?{'Content-Type':'application/json'}:undefined,body:body?JSON.stringify(body):undefined});return response.json()}};window.__cleanup=mod.default.mount(root,context);window.__mounted=true}catch(error){window.__mountError=String(error);console.error(error)}});</script></body></html>"""


class WorkerLayoutBrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import Error as PlaywrightError
            from playwright.sync_api import sync_playwright
        except ImportError as exc:
            raise unittest.SkipTest(f"Python Playwright is unavailable: {exc}")
        cls._playwright_error = PlaywrightError
        cls._pw = sync_playwright().start()
        try:
            executable = shutil.which("chromium") or shutil.which("google-chrome")
            cls._browser = cls._pw.chromium.launch(headless=True, executable_path=executable)
        except PlaywrightError as exc:
            cls._pw.stop()
            raise unittest.SkipTest(f"Chromium is unavailable: {exc}")

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "_browser", None):
            cls._browser.close()
        if getattr(cls, "_pw", None):
            cls._pw.stop()

    def setUp(self):
        self.state = {"layout": None, "calls": [], "lock": threading.Lock()}
        _Handler.state = self.state
        _Handler.module_source = MODULE.read_text(encoding="utf-8")
        _Handler.shared_source = SHARED_LAYOUT.read_text(encoding="utf-8")
        _Handler.shared_css = SHARED_CSS.read_text(encoding="utf-8")
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def _new_page(self, mobile=False):
        viewport = {"width": 390, "height": 844} if mobile else {"width": 1280, "height": 1200}
        page = self._browser.new_page(viewport=viewport, device_scale_factor=1, is_mobile=mobile, has_touch=mobile)
        page.set_default_timeout(5000)
        page.goto(f"http://127.0.0.1:{self.server.server_port}/", wait_until="load")
        page.wait_for_function("window.__mounted === true")
        page.wait_for_function("document.querySelector('[data-layout-action=toggle]:not([disabled])') !== null")
        self.assertIsNone(page.evaluate("window.__mountError || null"))
        self.assertEqual(page.locator("[data-layout-widget]").count(), 3)
        return page

    def test_desktop_worker_widgets_resize_and_save_to_worker_endpoint(self):
        page = self._new_page()
        page.locator('[data-layout-action="toggle"]').click()
        handle = page.locator('[data-layout-resize="plan"]')
        handle.focus()
        handle.press("ArrowLeft")
        page.wait_for_function("document.querySelector('[data-layout-status]').textContent === 'Saved'")
        self.assertEqual(len(self.state["calls"]), 1)
        saved = self.state["calls"][0]
        self.assertEqual(set(saved["desktop"]["widgets"]), {"summary", "tasks", "plan"})
        self.assertEqual(saved["desktop"]["widgets"]["plan"]["w"], 3)
        self.assertEqual(saved["mobile"]["widgets"]["plan"], {"order": 3, "height": None})
        self.assertEqual(page.locator("[data-layout-profile]").text_content(), "Desktop layout")
        page.close()

    def test_mobile_worker_widgets_keep_separate_reorder_profile(self):
        page = self._new_page(mobile=True)
        self.assertEqual(page.locator("[data-layout-profile]").text_content(), "Phone layout")
        page.locator('[data-layout-action="toggle"]').click()
        handle = page.locator('[data-layout-drag="plan"]')
        handle.focus()
        handle.press("ArrowUp")
        page.wait_for_function("document.querySelector('[data-layout-status]').textContent === 'Saved'")
        self.assertEqual(len(self.state["calls"]), 1)
        saved = self.state["calls"][0]
        self.assertEqual(saved["mobile"]["widgets"]["plan"]["order"], 2)
        self.assertEqual(saved["desktop"]["widgets"]["plan"]["w"], 4)
        page.close()
