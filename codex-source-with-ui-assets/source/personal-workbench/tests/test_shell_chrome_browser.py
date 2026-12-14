"""浏览器验收：侧栏收展 + 桌面自定义右键菜单（移动端/可编辑保留原生）。"""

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


class ShellChromeBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="wb-shell-chrome-")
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
            ["/tmp/wbvenv/bin/python", str(ROOT / "server.py")],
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

    def login(self, page):
        page.goto(self.url)
        page.wait_for_selector("#authScreen:not([hidden])")
        page.locator("#authPassword").fill("canvas-test-password")
        if page.locator("#authConfirm").is_visible():
            page.locator("#authConfirm").fill("canvas-test-password")
        page.locator("#authSubmit").click()
        page.wait_for_selector("#appShell:not([hidden])", timeout=15000)
        page.wait_for_selector("[data-mc-grid]", timeout=15000)

    def test_sidebar_collapse_and_persist(self):
        context = self.browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        self.login(page)
        sidebar = page.locator(".sidebar")
        main = page.locator(".app-main")
        self.assertTrue(sidebar.is_visible())
        before = main.bounding_box()["width"]
        page.locator("#sidebarToggle").click()
        page.wait_for_function("() => document.querySelector('#appShell').classList.contains('sidebar-collapsed')")
        # 收起态=图标窄栏：侧栏仍在，宽度收窄到一列图标。
        self.assertTrue(sidebar.is_visible())
        self.assertLessEqual(sidebar.bounding_box()["width"], 80)
        after = main.bounding_box()["width"]
        self.assertGreater(after, before + 100)
        text_label = page.locator('.nav-item[data-route="overview"] > span[data-i18n]')
        self.assertEqual(text_label.evaluate("el => getComputedStyle(el).display"), "none")
        self.assertTrue(page.locator('.nav-item[data-route="overview"] .nav-icon').is_visible())
        # 持久化：重载后仍收起。
        page.reload()
        page.wait_for_selector("#appShell:not([hidden])", timeout=15000)
        self.assertTrue(page.evaluate("() => document.querySelector('#appShell').classList.contains('sidebar-collapsed')"))
        self.assertTrue(page.locator(".sidebar").is_visible())
        self.assertLessEqual(page.locator(".sidebar").bounding_box()["width"], 80)
        # 窄栏不显示收展按钮，改用图标上方的 ››› 引导展开。
        self.assertFalse(page.locator("#sidebarToggle").is_visible())
        self.assertTrue(page.locator("#railExpand").is_visible())
        page.locator("#railExpand").click()
        page.wait_for_function("() => !document.querySelector('#appShell').classList.contains('sidebar-collapsed')")
        self.assertTrue(page.locator(".sidebar").is_visible())
        self.assertEqual(errors, [])
        context.close()

    def test_context_menu_desktop_actions_and_exceptions(self):
        context = self.browser.new_context(viewport={"width": 1440, "height": 900})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        self.login(page)
        page.locator("[data-identity-route]").first.click()
        page.wait_for_selector("[data-mc-add]", timeout=15000)
        page.wait_for_timeout(800)  # 等模块定义加载完，picker 才有项
        grid = page.locator("[data-mc-grid]").first
        box = grid.bounding_box()
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + 8, button="right")
        page.wait_for_selector(".wb-ctx-menu", timeout=5000)
        labels = page.locator(".wb-ctx-item").all_inner_texts()
        self.assertIn("添加模块", labels)
        self.assertIn("收起侧栏", labels)
        # 菜单动作：添加模块 → 打开模块选择器。
        page.locator(".wb-ctx-item", has_text="添加模块").click()
        page.wait_for_selector(".mcp-overlay", timeout=5000)
        page.wait_for_selector(".mcp-item", timeout=15000)
        page.keyboard.press("Escape")
        page.wait_for_timeout(300)
        # Escape 关闭菜单。
        page.mouse.click(box["x"] + box["width"] / 2, box["y"] + 8, button="right")
        page.wait_for_selector(".wb-ctx-menu", timeout=5000)
        page.keyboard.press("Escape")
        page.wait_for_selector(".wb-ctx-menu", state="detached")
        # 可编辑字段保留原生：右键搜索框不出现自定义菜单。
        search = page.locator("#globalSearchInput")
        sb = search.bounding_box()
        page.mouse.click(sb["x"] + sb["width"] / 2, sb["y"] + sb["height"] / 2, button="right")
        page.wait_for_timeout(400)
        self.assertEqual(page.locator(".wb-ctx-menu").count(), 0)
        self.assertEqual(errors, [])
        context.close()

    def test_mobile_keeps_native_and_hides_toggle(self):
        context = self.browser.new_context(
            viewport={"width": 390, "height": 844}, is_mobile=True, has_touch=True,
        )
        page = context.new_page()
        self.login(page)
        self.assertFalse(page.locator("#sidebarToggle").is_visible())
        self.assertEqual(page.locator("#sidebarExpand").count(), 0)
        page.evaluate("() => document.body.dispatchEvent(new MouseEvent('contextmenu', {bubbles: true, clientX: 100, clientY: 300}))")
        page.wait_for_timeout(400)
        self.assertEqual(page.locator(".wb-ctx-menu").count(), 0)
        context.close()


if __name__ == "__main__":
    unittest.main()
