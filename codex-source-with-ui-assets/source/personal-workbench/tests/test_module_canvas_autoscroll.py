"""浏览器验收：画布拖动时靠近视口边缘会自动滚动整页。"""

from __future__ import annotations

import os
import socket
import subprocess
import tempfile
import time
import unittest
import urllib.request
from pathlib import Path

from playwright.sync_api import sync_playwright


ROOT = Path(__file__).resolve().parents[1]


class ModuleCanvasAutoscrollTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="wb-mc-autoscroll-")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        cls.url = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env.update({
            "PORT": str(cls.port),
            "WORKBENCH_HOST": "127.0.0.1",
            "WORKBENCH_DATA_DIR": cls.tmp.name,
            "WORKBENCH_COOKIE_SECURE": "0",
            "WORKBENCH_TRUSTED_PROXIES": "",
            "WORKBENCH_HERMES_AUTOSTART": "0",
        })
        cls.log = open(Path(cls.tmp.name) / "server.log", "w+", encoding="utf-8")
        cls.proc = subprocess.Popen(
            ["/app/venv/bin/python3", str(ROOT / "server.py")],
            cwd=ROOT, env=env, stdin=subprocess.DEVNULL, stdout=cls.log, stderr=cls.log,
        )
        for _ in range(80):
            if cls.proc.poll() is not None:
                cls.log.seek(0)
                raise RuntimeError(cls.log.read())
            try:
                urllib.request.urlopen(cls.url + "/health", timeout=0.5)
                break
            except OSError:
                time.sleep(0.1)
        else:
            raise RuntimeError("工作台测试服务启动失败")
        cls.playwright = sync_playwright().start()
        cls.browser = cls.playwright.chromium.launch(
            executable_path="/usr/bin/chromium", args=["--no-sandbox"],
        )

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.playwright.stop()
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=10)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
            cls.proc.wait(timeout=5)
        cls.log.close()
        cls.tmp.cleanup()

    def test_dragging_near_viewport_bottom_scrolls_page(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 620})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(self.url)
        page.wait_for_selector("#authScreen:not([hidden])")
        page.locator("#authPassword").fill("canvas-test-password")
        if page.locator("#authConfirm").is_visible():
            page.locator("#authConfirm").fill("canvas-test-password")
        page.locator("#authSubmit").click()
        page.wait_for_selector("[data-mc-grid]", timeout=15000)
        page.wait_for_selector("[data-mc-grid] .module-tile [data-mc-content] > *", timeout=15000)

        page.locator("[data-mc-edit]").first.click()
        page.wait_for_timeout(300)
        # 把第一个模块单独摆到很靠下的行上，让文档高度超过视口以便测试滚动
        made = page.evaluate("""async () => {
          const res = await fetch('/api/canvases/overview').then(r => r.json());
          const layout = res.layout;
          const target = layout.instances[layout.instances.length - 1];
          target.desktop = { ...target.desktop, y: 60 };
          target.mobile = { ...(target.mobile || target.desktop), y: 60 };
          const put = await fetch('/api/canvases/overview', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ layout }),
          });
          if (!put.ok) return await put.text();
          return true;
        }""")
        self.assertTrue(made)
        page.reload()
        page.wait_for_selector("[data-mc-grid]", timeout=15000)
        page.wait_for_selector("[data-mc-grid] .module-tile [data-mc-content] > *", timeout=15000)
        page.wait_for_timeout(500)

        # 文档高度应大于视口，否则无法测试滚动
        dims = page.evaluate("() => ({ doc: document.documentElement.scrollHeight, vh: window.innerHeight })")
        self.assertGreater(dims["doc"], dims["vh"])

        page.locator("[data-mc-edit]").first.click()
        page.wait_for_timeout(300)

        # 把视野滚到最顶，找一个在视线内的第一个模块的拖动手柄
        page.evaluate("window.scrollTo(0, 0)")
        page.wait_for_timeout(200)

        handle = page.locator("[data-mc-grid] .module-tile .module-drag-handle").first
        handle.scroll_into_view_if_needed()
        box = handle.bounding_box()
        start_x = box["x"] + box["width"] / 2
        start_y = box["y"] + box["height"] / 2
        before_scroll = page.evaluate("window.scrollY")

        page.mouse.move(start_x, start_y)
        page.mouse.down()
        page.mouse.move(start_x, start_y + 20, steps=4)
        # 移到视口底边附近，保持不动，等待自动滚动
        vh = page.evaluate("window.innerHeight")
        page.mouse.move(start_x, vh - 10, steps=6)
        for _ in range(8):
            page.wait_for_timeout(100)
        after_scroll = page.evaluate("window.scrollY")
        # 模块应被拖到更靠下的位置（文档坐标跟随指针），而不是只滚页不跟手
        moved = page.evaluate("""() => {
          const tile = document.querySelector('[data-mc-grid] .module-tile');
          const rect = tile.getBoundingClientRect();
          return { top: rect.top + window.scrollY };
        }""")
        page.mouse.up()
        page.wait_for_timeout(400)
        saved = page.evaluate("""async () => {
          const res = await fetch('/api/canvases/overview').then(r => r.json());
          const target = res.layout.instances.find(i => i.instance_id === 'w_autoscroll_probe') || res.layout.instances[0];
          return target.desktop.y;
        }""")

        self.assertGreater(after_scroll, before_scroll, "拖到视口底部时页面应自动向下滚动")
        self.assertGreater(saved, 1, "被拖的模块应落到更靠下的行，位置随页面滚动一起移动")
        self.assertEqual(errors, [])

    def _login(self, page):
        page.goto(self.url)
        page.wait_for_selector("#authScreen:not([hidden])")
        page.locator("#authPassword").fill("canvas-test-password")
        if page.locator("#authConfirm").is_visible():
            page.locator("#authConfirm").fill("canvas-test-password")
        page.locator("#authSubmit").click()
        page.wait_for_selector("[data-identity-route]", timeout=15000)

    def _drag_to_bottom_edge(self, page, selector):
        page.evaluate("window.scrollTo(0, 0)")
        handle = page.locator(selector).first
        handle.scroll_into_view_if_needed()
        box = handle.bounding_box()
        sx, sy = box["x"] + box["width"] / 2, box["y"] + box["height"] / 2
        vh = page.evaluate("window.innerHeight")
        before = page.evaluate("window.scrollY")
        page.mouse.move(sx, sy)
        page.mouse.down()
        page.mouse.move(sx, sy + 20, steps=4)
        page.mouse.move(sx, vh - 10, steps=6)
        for _ in range(8):
            page.wait_for_timeout(100)
        after = page.evaluate("window.scrollY")
        page.mouse.up()
        page.wait_for_timeout(300)
        return before, after

    def test_identity_page_canvas_autoscroll(self):
        """身份页（identity 模块 → module-canvas.js）拖到视口底边自动滚页。"""
        context = self.browser.new_context(viewport={"width": 1280, "height": 620})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self._login(page)
        page.locator("[data-identity-route]").first.click()
        page.wait_for_selector(".module-tile:not([hidden])", timeout=15000)
        page.wait_for_timeout(600)
        # 把一个实例挪到很靠下的行，撑高文档以便测试滚动
        made = page.evaluate("""async () => {
          const id = document.querySelector('[data-identity-route]').dataset.identityRoute;
          const res = await fetch('/api/canvases/identity:' + id).then(r => r.json());
          const layout = res.layout;
          const target = layout.instances[layout.instances.length - 1];
          target.desktop = { ...target.desktop, y: 60 };
          target.mobile = { ...(target.mobile || target.desktop), y: 60 };
          const put = await fetch('/api/canvases/identity:' + id, {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ layout }),
          });
          return put.ok ? true : await put.text();
        }""")
        self.assertIs(made, True, str(made))
        page.reload()
        page.wait_for_selector("[data-identity-route]", timeout=15000)
        page.wait_for_timeout(800)
        page.locator("[data-identity-route]").first.click()
        page.wait_for_timeout(1500)
        page.wait_for_selector(".module-tile:not([hidden])", timeout=15000)
        page.wait_for_timeout(600)
        page.locator("[data-mc-edit]").first.click()
        page.wait_for_timeout(300)
        before, after = self._drag_to_bottom_edge(page, "[data-mc-grid] .module-tile .module-drag-handle")
        self.assertGreater(after, before, "身份页拖到视口底边应自动滚页")
        self.assertEqual(errors, [])

    def test_toolbox_canvas_autoscroll(self):
        """工具箱页（canvas.js）拖到视口底边自动滚页。"""
        context = self.browser.new_context(viewport={"width": 1280, "height": 620})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self._login(page)
        page.locator("#topToolbox").click()
        page.wait_for_selector(".canvas-tile:not([hidden])", timeout=15000)
        page.wait_for_timeout(600)
        # 把某个工具箱模块摆到很靠下的行，撑高文档
        made = page.evaluate("""async () => {
          const res = await fetch('/api/canvases/toolbox').then(r => r.json());
          const layout = res.layout;
          const target = layout.instances[layout.instances.length - 1];
          target.desktop = { ...target.desktop, y: 60 };
          target.mobile = { ...(target.mobile || target.desktop), y: 60 };
          const put = await fetch('/api/canvases/toolbox', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ layout }),
          });
          return put.ok ? true : await put.text();
        }""")
        self.assertIs(made, True, str(made))
        page.reload()
        page.wait_for_selector("#topToolbox", timeout=15000)
        page.locator("#topToolbox").click()
        page.wait_for_selector(".canvas-tile:not([hidden])", timeout=15000)
        page.wait_for_timeout(600)
        page.locator("[data-canvas-action=edit]").click()
        page.wait_for_timeout(300)
        before, after = self._drag_to_bottom_edge(page, ".canvas-tile:not([hidden]) [data-canvas-drag]")
        self.assertGreater(after, before, "工具箱页拖到视口底边应自动滚页")
        self.assertEqual(errors, [])


if __name__ == "__main__":
    unittest.main()
