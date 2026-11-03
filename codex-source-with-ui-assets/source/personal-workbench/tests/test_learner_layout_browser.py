from __future__ import annotations

import json
import shutil
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

ROOT = Path(__file__).resolve().parents[1]
MODULE = ROOT / "modules" / "learner" / "module.js"
CSS = ROOT / "modules" / "learner" / "module.css"
SHARED_LAYOUT = ROOT / "static" / "layout.js"
SHARED_CSS = ROOT / "static" / "modules.css"

DEFAULT_DESKTOP = {
    "widgets": {
        "progress": {"x": 1, "y": 1, "w": 6, "h": 5},
        "arrangements": {"x": 7, "y": 1, "w": 6, "h": 8},
        "shortcuts": {"x": 1, "y": 7, "w": 6, "h": 7},
        "materials": {"x": 7, "y": 11, "w": 6, "h": 10},
    },
}
DEFAULT_MOBILE = {
    "widgets": {
        "progress": {"order": 1, "height": None},
        "arrangements": {"order": 2, "height": None},
        "shortcuts": {"order": 3, "height": None},
        "materials": {"order": 4, "height": None},
    },
}
DEFAULT_LAYOUT = {"version": 2, "desktop": DEFAULT_DESKTOP, "mobile": DEFAULT_MOBILE}


class _FixtureHandler(BaseHTTPRequestHandler):
    state = None
    module_source = ""
    css_source = ""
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
        if path == "/module.js":
            self._send(200, self.module_source, "text/javascript; charset=utf-8")
        elif path == "/module.css":
            self._send(200, self.css_source, "text/css; charset=utf-8")
        elif path == "/layout.js":
            self._send(200, self.shared_source, "text/javascript; charset=utf-8")
        elif path == "/modules.css":
            self._send(200, self.shared_css, "text/css; charset=utf-8")
        elif path == "/api/learner/layout":
            with self.state["lock"]:
                self.state["calls"].append(("GET", None))
                layout = json.loads(json.dumps(self.state["layout"]))
            self._send(200, json.dumps({"layout": layout}), "application/json")
        elif path == "/":
            self._send(200, self.state["html"], "text/html; charset=utf-8")
        else:
            self._send(404, "not found", "text/plain")

    def do_PUT(self):  # noqa: N802 - BaseHTTPRequestHandler API
        if urlparse(self.path).path != "/api/learner/layout":
            self._send(404, "not found", "text/plain")
            return
        length = int(self.headers.get("Content-Length", "0"))
        payload = json.loads(self.rfile.read(length) or b"{}")
        with self.state["lock"]:
            self.state["calls"].append(("PUT", payload))
            self.state["layout"] = payload["layout"]
        self._send(200, json.dumps({"ok": True}), "application/json")


def _fixture_html():
    # This is intentionally only the minimum DOM required by module.js mount.
    return """<!doctype html>
<html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><link rel="stylesheet" href="/modules.css"><link rel="stylesheet" href="/module.css">
<style>
* { box-sizing: border-box; }
html, body { margin: 0; background: #fff; }
#mainContent { width: 1200px; margin: 0; }
.learner-module { width: 1200px; }
.module-content { width: 1160px; padding: 12px; }
.learner-page-head { height: 30px; }
.learner-layout-grid { width: 1120px; grid-template-columns: repeat(12, minmax(0, 1fr)); grid-auto-rows: 32px; gap: 12px; }
.learner-layout-item { min-height: 0; }
.card { min-height: 0; overflow: hidden; border: 1px solid #ddd; }
.section-heading, .learner-shortcuts-heading, .learner-materials-heading { height: 28px; }
.learner-widget-drag, .learner-widget-resize { touch-action: none; }
@media(max-width:760px) {
  #mainContent, .learner-module, .module-content { width: 100%; }
  .module-content { padding: 12px; }
  .learner-layout-grid { width: 100%; }
}
</style></head><body><main id="mainContent"><section class="module-frame learner-module" data-module-id="learner">
<div class="module-content">
<div class="learner-page-head"></div>
<section class="card learner-progress-card"><div class="section-heading">Progress</div></section>
<section class="card learner-arrangements-card"><div class="section-heading">Arrangements</div></section>
<section class="card learner-shortcuts" data-learner-shortcuts><div class="learner-shortcuts-heading">Shortcuts</div><div data-shortcuts-list></div></section>
<section class="card learner-materials" data-learner-materials>
<div class="learner-materials-heading">Materials</div><button type="button" data-material-action="up"></button><button type="button" data-material-action="refresh"></button>
<nav data-material-breadcrumb></nav><span data-material-count></span><span data-material-cache></span>
<div class="learner-materials-status" data-material-status></div><div data-material-list></div><div data-material-more></div><div data-material-preview hidden></div>
</section></div></section></main>
<script>
window.__fixture = {moves: [], orderMutations: 0};
window.addEventListener('load', async () => {
  const mod = await import('/module.js');
  const root = document.querySelector('#mainContent');
  const context = {
    locale: 'en',
    renderDefault: () => '',
    escape: value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])),
    api: async (url, method, body) => {
      const response = await fetch(url, {method: method || 'GET', headers: body ? {'Content-Type':'application/json'} : undefined, body: body ? JSON.stringify(body) : undefined});
      return response.json();
    }
  };
  mod.default.mount(root, context);
  await new Promise(resolve => setTimeout(resolve, 0));
  window.__mounted = true;
});
</script></body></html>"""


class LearnerLayoutBrowserTest(unittest.TestCase):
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
        self.state = {"layout": json.loads(json.dumps(DEFAULT_LAYOUT)), "calls": [], "lock": threading.Lock(), "html": _fixture_html()}
        _FixtureHandler.state = self.state
        _FixtureHandler.module_source = MODULE.read_text(encoding="utf-8")
        _FixtureHandler.css_source = CSS.read_text(encoding="utf-8")
        _FixtureHandler.shared_source = SHARED_LAYOUT.read_text(encoding="utf-8")
        _FixtureHandler.shared_css = SHARED_CSS.read_text(encoding="utf-8")
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _FixtureHandler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()

    def tearDown(self):
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=2)

    def _new_page(self, mobile=False):
        viewport = {"width": 390, "height": 844} if mobile else {"width": 1280, "height": 1600}
        page = self._browser.new_page(viewport=viewport, device_scale_factor=1, is_mobile=mobile, has_touch=mobile)
        page.set_default_timeout(5000)
        page.goto(f"http://127.0.0.1:{self.server.server_port}/", wait_until="load")
        page.wait_for_function("window.__mounted === true")
        page.wait_for_function("document.querySelector('[data-layout-action=toggle]:not([disabled])') !== null")
        return page

    @staticmethod
    def _assert_layout_valid(layout, profile="desktop"):
        if profile == "mobile":
            widgets = layout["mobile"]["widgets"]
            assert sorted(item["order"] for item in widgets.values()) == [1, 2, 3, 4]
            for item in widgets.values():
                assert item["height"] is None or 120 <= item["height"] <= 1600
            return
        widgets = layout["desktop"]["widgets"]
        seen = list(widgets.items())
        for key, g in seen:
            minimum = {"progress": 3, "arrangements": 4, "shortcuts": 3, "materials": 4}[key]
            assert 1 <= g["x"] <= 12 and g["x"] + g["w"] <= 13
            assert 1 <= g["y"] <= 150 and g["y"] + g["h"] <= 181
            assert minimum <= g["w"] <= 12 and 3 <= g["h"] <= 40
        for i, (_, a) in enumerate(seen):
            for _, b in seen[i + 1:]:
                assert not (a["x"] < b["x"] + b["w"] and b["x"] < a["x"] + a["w"] and a["y"] < b["y"] + b["h"] and b["y"] < a["y"] + a["h"])

    def _exercise(self, key, resize):
        with self.state["lock"]:
            self.state["layout"] = json.loads(json.dumps(DEFAULT_LAYOUT))
            self.state["calls"].clear()
        page = self._new_page()
        try:
            page.locator('[data-layout-action="toggle"]').click()
            page.evaluate("""() => {
              const grid = document.querySelector('.learner-layout-grid');
              window.__fixture.order = [...grid.children].map(n => n.dataset.learnerWidget);
              new MutationObserver(records => { window.__fixture.orderMutations += records.filter(r => r.type === 'childList').length; }).observe(grid, {childList: true});
              grid.addEventListener('pointermove', e => { if (e.buttons === 1) window.__fixture.moves.push({key: e.target.dataset.layoutDrag || e.target.dataset.layoutResize, captured: e.target.hasPointerCapture(e.pointerId)}); }, true);
            }""")
            selector = f'[data-layout-{"resize" if resize else "drag"}="{key}"]'
            box = page.locator(selector).bounding_box()
            self.assertIsNotNone(box)
            x = box["x"] + box["width"] / 2
            y = box["y"] + box["height"] / 2
            page.mouse.move(x, y)
            pitch = page.evaluate("""() => { const g = document.querySelector('.learner-layout-grid'), s = getComputedStyle(g); return (g.clientWidth - parseFloat(s.columnGap) * 11) / 12 + parseFloat(s.columnGap); }""")
            page.mouse.down()
            if resize:
                page.mouse.move(x - pitch, y - 44, steps=8)
                page.mouse.move(x - pitch * 2, y - 88, steps=8)
            else:
                distance = 44 if key == "progress" else 88
                page.mouse.move(x, y + distance / 2, steps=8)
                page.mouse.move(x, y + distance, steps=8)
            # The pointer stream must stay on the original handle and captured throughout.
            evidence = page.evaluate("window.__fixture")
            self.assertGreaterEqual(len(evidence["moves"]), 4, evidence)
            self.assertTrue(all(item["key"] == key and item["captured"] for item in evidence["moves"]), evidence)
            self.assertEqual(evidence["orderMutations"], 0, evidence)
            with self.state["lock"]:
                self.assertFalse([body for method, body in self.state["calls"] if method == "PUT"])
            page.mouse.up()
            page.wait_for_function("document.querySelector('[data-layout-status]').textContent === 'Saved'")
            with self.state["lock"]:
                puts = [body for method, body in self.state["calls"] if method == "PUT"]
            self.assertEqual(len(puts), 1, puts)
            self._assert_layout_valid(puts[0]["layout"], "desktop")
            self.assertNotEqual(puts[0]["layout"]["desktop"]["widgets"][key], DEFAULT_DESKTOP["widgets"][key])
            self.assertEqual(puts[0]["layout"], self.state["layout"])
            saved = json.loads(json.dumps(self.state["layout"]))
            page.reload(wait_until="load")
            page.wait_for_function("window.__mounted === true")
            page.wait_for_function("document.querySelector('[data-layout-action=toggle]:not([disabled])') !== null")
            restored = page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('[data-learner-widget]')].map(tile => [tile.dataset.learnerWidget, {x: tile.style.gridColumn, y: tile.style.gridRow}]))""")
            for name, geometry in saved["desktop"]["widgets"].items():
                self.assertEqual(restored[name]["x"], f'{geometry["x"]} / span {geometry["w"]}')
                self.assertEqual(restored[name]["y"], f'{geometry["y"]} / span {geometry["h"]}')
        finally:
            page.close()

    def _touch_drag(self, page, selector, delta_x=0, delta_y=0, steps=12):
        box = page.locator(selector).bounding_box()
        self.assertIsNotNone(box)
        start_x = box["x"] + box["width"] / 2
        start_y = box["y"] + box["height"] / 2
        session = page.context.new_cdp_session(page)
        session.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": start_x, "y": start_y, "id": 1}]})
        for step in range(1, steps + 1):
            session.send("Input.dispatchTouchEvent", {
                "type": "touchMove",
                "touchPoints": [{"x": start_x + delta_x * step / steps, "y": start_y + delta_y * step / steps, "id": 1}],
            })
        session.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        session.detach()

    def test_mobile_touch_reorders_resizes_and_persists_separate_profile_without_overlap(self):
        with self.state["lock"]:
            self.state["layout"] = json.loads(json.dumps(DEFAULT_LAYOUT))
            self.state["calls"].clear()
        page = self._new_page(mobile=True)
        try:
            page.locator('[data-layout-action="toggle"]').click()
            page.locator('[data-layout-drag="materials"]').wait_for(state="visible")
            self.assertEqual(page.locator("[data-layout-profile]").text_content(), "Phone layout")
            initial_rects = page.evaluate("""() => Object.fromEntries([...document.querySelectorAll('[data-learner-widget]')].map(tile => {
              const r = tile.getBoundingClientRect(); return [tile.dataset.learnerWidget, {top:r.top,height:r.height}];
            }))""")
            delta = initial_rects["progress"]["top"] + initial_rects["progress"]["height"] / 2 - (initial_rects["materials"]["top"] + initial_rects["materials"]["height"] / 2) - 20
            self._touch_drag(page, '[data-layout-drag="materials"]', delta_y=delta)
            page.wait_for_function("document.querySelector('[data-layout-status]').textContent === 'Saved'")
            with self.state["lock"]:
                puts = [body for method, body in self.state["calls"] if method == "PUT"]
            self.assertEqual(len(puts), 1, puts)
            saved = puts[0]["layout"]
            self._assert_layout_valid(saved, "mobile")
            self.assertEqual(saved["mobile"]["widgets"]["materials"]["order"], 1)
            self.assertEqual(saved["desktop"], DEFAULT_DESKTOP)

            rects = page.evaluate("""() => [...document.querySelectorAll('[data-learner-widget]')].map(tile => {
              const r = tile.getBoundingClientRect(); return {key:tile.dataset.learnerWidget,top:r.top,bottom:r.bottom};
            }).sort((a,b) => a.top-b.top)""")
            self.assertEqual([item["key"] for item in rects], ["materials", "progress", "arrangements", "shortcuts"])
            for previous, current in zip(rects, rects[1:]):
                self.assertGreaterEqual(current["top"] + 1, previous["bottom"])

            before_height = page.locator('[data-learner-widget="progress"]').bounding_box()["height"]
            with self.state["lock"]:
                self.state["calls"].clear()
            self._touch_drag(page, '[data-layout-resize="progress"]', delta_y=96)
            page.wait_for_function("document.querySelector('[data-layout-status]').textContent === 'Saved'")
            with self.state["lock"]:
                puts = [body for method, body in self.state["calls"] if method == "PUT"]
            self.assertEqual(len(puts), 1, puts)
            saved = puts[0]["layout"]
            self._assert_layout_valid(saved, "mobile")
            self.assertIsNotNone(saved["mobile"]["widgets"]["progress"]["height"])
            self.assertGreater(saved["mobile"]["widgets"]["progress"]["height"], before_height)
            progress_rect = page.locator('[data-learner-widget="progress"]').bounding_box()
            self.assertAlmostEqual(progress_rect["height"], saved["mobile"]["widgets"]["progress"]["height"], delta=1)
            rects = page.evaluate("""() => [...document.querySelectorAll('[data-learner-widget]')].map(tile => {
              const r = tile.getBoundingClientRect(); return {top:r.top,bottom:r.bottom};
            }).sort((a,b) => a.top-b.top)""")
            for previous, current in zip(rects, rects[1:]):
                self.assertGreaterEqual(current["top"] + 1, previous["bottom"])

            page.reload(wait_until="load")
            page.wait_for_function("window.__mounted === true")
            page.wait_for_function("document.querySelector('[data-layout-action=toggle]:not([disabled])') !== null")
            restored = page.evaluate("""() => [...document.querySelectorAll('[data-learner-widget]')].map(tile => {
              const r = tile.getBoundingClientRect(); return {key:tile.dataset.learnerWidget,top:r.top,height:r.height};
            }).sort((a,b) => a.top-b.top)""")
            self.assertEqual([item["key"] for item in restored], ["materials", "progress", "arrangements", "shortcuts"])
            self.assertAlmostEqual(restored[1]["height"], saved["mobile"]["widgets"]["progress"]["height"], delta=1)
        finally:
            page.close()

        desktop = self._new_page()
        try:
            self.assertEqual(desktop.locator("[data-layout-profile]").text_content(), "Desktop layout")
            desktop_values = desktop.evaluate("""() => Object.fromEntries([...document.querySelectorAll('[data-learner-widget]')].map(tile => [tile.dataset.learnerWidget, tile.style.gridColumn]))""")
            for name, geometry in DEFAULT_DESKTOP["widgets"].items():
                self.assertEqual(desktop_values[name], f'{geometry["x"]} / span {geometry["w"]}')
            with self.state["lock"]:
                self.assertEqual(self.state["layout"]["mobile"], saved["mobile"])
                self.assertEqual(self.state["layout"]["desktop"], DEFAULT_DESKTOP)
        finally:
            desktop.close()

    def test_all_widgets_drag_and_resize_keep_capture_constraints_and_persist_once(self):
        for key in ("progress", "arrangements", "shortcuts", "materials"):
            with self.subTest(operation="drag", widget=key):
                self._exercise(key, resize=False)
            with self.subTest(operation="resize", widget=key):
                self._exercise(key, resize=True)


if __name__ == "__main__":
    unittest.main()
