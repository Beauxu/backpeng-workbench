"""浏览器验收：BACK/3 主题包（阶段2）— /api/themes、应用、持久化、清除恢复。"""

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


class BackThemeBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="wb-back-theme-")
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

    def test_theme_packs_apply_persist_and_clear(self):
        context = self.browser.new_context()
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self.login(page)

        page.wait_for_function("() => window.Back && window.Back.hasPlugin('back.theme')", timeout=15000)
        payload = page.evaluate("async () => (await (await fetch('/api/themes')).json())")
        self.assertEqual(payload["protocol"], "back/3")
        ids = {theme["id"] for theme in payload["themes"]}
        self.assertTrue({"paper-warm", "mist-blue"}.issubset(ids))
        warm = next(theme for theme in payload["themes"] if theme["id"] == "paper-warm")
        self.assertEqual(warm["mode"], "light")
        self.assertEqual(warm["tokens"]["color.bg.canvas"], "#f7f2e8")
        self.assertEqual(warm["tokens"]["color.accent.primary"], "#c07a3a")

        page.locator("#topSettings").click()
        page.wait_for_selector('[data-back-slot="settings.appearance"] [data-back-theme-choice="paper-warm"]', timeout=10000)
        self.assertEqual(page.locator('[data-back-theme-choice=""]').count(), 1)

        page.locator('[data-back-theme-choice="paper-warm"]').click()
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'paper-warm'")
        state = page.evaluate("""() => ({
          canvas: getComputedStyle(document.documentElement).getPropertyValue('--wb-canvas').trim(),
          backCanvas: getComputedStyle(document.documentElement).getPropertyValue('--back-color-bg-canvas').trim(),
          bodyBg: getComputedStyle(document.body).backgroundColor,
          saved: localStorage.getItem('back-theme'),
          workbenchPref: localStorage.getItem('workbench-theme'),
          selected: document.querySelector('[data-back-theme-choice="paper-warm"]')?.classList.contains('selected'),
          preference: document.documentElement.dataset.wbThemePreference,
        })""")
        self.assertEqual(state["canvas"], "#f7f2e8")
        self.assertEqual(state["backCanvas"], "#f7f2e8")
        self.assertEqual(state["bodyBg"], "rgb(247, 242, 232)")
        self.assertEqual(state["saved"], "paper-warm")
        self.assertEqual(state["preference"], "pack:paper-warm")
        self.assertTrue(state["selected"])

        # 刷新后恢复主题包。
        page.reload()
        page.wait_for_selector("#appShell:not([hidden])", timeout=15000)
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'paper-warm'", timeout=15000)
        page.wait_for_function("() => getComputedStyle(document.body).backgroundColor === 'rgb(247, 242, 232)'", timeout=10000)

        # 内置夜间模式会清除主题包并回到黑夜配色。
        page.locator("#topSettings").click()
        page.wait_for_selector('[data-back-theme-choice="paper-warm"]', timeout=10000)
        page.locator('[data-workbench-theme="night"]').click()
        page.wait_for_function("() => !document.documentElement.dataset.backTheme")
        cleared = page.evaluate("""() => ({
          saved: localStorage.getItem('back-theme'),
          pref: document.documentElement.dataset.wbTheme,
          bodyBg: getComputedStyle(document.body).backgroundColor,
        })""")
        self.assertIsNone(cleared["saved"])
        self.assertEqual(cleared["pref"], "night")
        self.assertEqual(cleared["bodyBg"], "rgb(27, 24, 21)")

        # 第二个主题包生效，再切回默认后恢复用户原本的内置模式（night）。
        page.locator('[data-back-theme-choice="mist-blue"]').click()
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'mist-blue'")
        mist = page.evaluate("""() => ({
          canvas: getComputedStyle(document.documentElement).getPropertyValue('--wb-canvas').trim(),
          saved: localStorage.getItem('back-theme'),
        })""")
        self.assertEqual(mist["canvas"], "#f2f6f8")
        self.assertEqual(mist["saved"], "mist-blue")
        page.locator('[data-back-theme-choice=""]').click()
        page.wait_for_function("() => !document.documentElement.dataset.backTheme")
        restored = page.evaluate("""() => ({
          saved: localStorage.getItem('back-theme'),
          pref: document.documentElement.dataset.wbTheme,
          preference: document.documentElement.dataset.wbThemePreference,
          bodyBg: getComputedStyle(document.body).backgroundColor,
        })""")
        self.assertIsNone(restored["saved"])
        self.assertEqual(restored["pref"], "night")
        self.assertEqual(restored["preference"], "night")
        self.assertEqual(restored["bodyBg"], "rgb(27, 24, 21)")
        self.assertEqual(errors, [])
        context.close()


if __name__ == "__main__":
    unittest.main()
