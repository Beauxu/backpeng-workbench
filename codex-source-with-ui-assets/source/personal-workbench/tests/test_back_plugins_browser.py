"""浏览器验收：BACK/3 插件管理界面、启停重载与首批 v3 模块（阶段4）。"""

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


class BackPluginsBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="wb-back-plugins-")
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

    def open_settings(self, page):
        page.locator("#topSettings").click()
        page.wait_for_selector("[data-back-plugin-manager]", timeout=10000)
        page.wait_for_selector('[data-plugin-list="backend"] [data-plugin-id="progress"]', timeout=10000)

    def test_plugin_manager_toggle_reload_and_v3_modules(self):
        context = self.browser.new_context()
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self.login(page)

        page.wait_for_function(
            "() => window.Back && window.Back.diagnostics().plugins.some(p => p.id === 'back.manager') && ['progress','notes','shortcuts'].every(id => window.Back.diagnostics().plugins.some(p => p.id === id && p.protocol === 'back/3'))",
            timeout=15000,
        )
        # v3 卡片模块通过 canvas.tile 插槽给回旧卡片实现，默认画布正常显示。
        page.wait_for_selector("[data-mc-grid] .module-tile [data-mc-content] > *", timeout=15000)
        diagnostics = page.evaluate("() => window.Back.diagnostics()")
        v3_ids = {p["id"] for p in diagnostics["plugins"] if p["protocol"] == "back/3"}
        self.assertTrue({"progress", "notes", "shortcuts", "back.manager"} <= v3_ids)

        # 全量迁移校验：所有 /api/modules 暴露的 v3 入口都能真实 import，且声明 back/3 + apply。
        loaded = page.evaluate("""async () => {
          const payload = await fetch('/api/modules').then((r) => r.json());
          const out = [];
          for (const item of payload.modules || []) {
            const mod = await import(item.entry);
            const plugin = mod.default || {};
            out.push({id: plugin.id || item.id, protocol: plugin.protocol, apiVersion: plugin.apiVersion, apply: typeof plugin.apply});
          }
          return out;
        }""")
        loaded_by_id = {item["id"]: item for item in loaded}
        self.assertGreaterEqual(len(loaded_by_id), 22)
        for mid in ("identity", "learner", "worker", "remittance", "tasks", "procedures"):
            self.assertIn(mid, loaded_by_id)
        for mid, item in loaded_by_id.items():
            self.assertEqual(item["protocol"], "back/3", mid)
            self.assertEqual(item["apiVersion"], 3, mid)
            self.assertEqual(item["apply"], "function", mid)

        self.open_settings(page)
        manager = page.locator("[data-back-plugin-manager]")
        text = manager.inner_text()
        self.assertIn("插件管理", text)
        self.assertIn("周进度", text)
        self.assertIn("兼容模块", text)
        self.assertGreaterEqual(page.locator('[data-plugin-list="backend"] [data-plugin-id]').count(), 22)
        self.assertEqual(page.locator('[data-compat-plugin-id]').count(), 0)
        self.assertTrue(page.locator('[data-plugin-id="progress"] [data-plugin-toggle]').is_visible())

        # 停用 → 刷新后 v3 模块不再加载，但插件管理仍可重新启用。
        page.once("dialog", lambda dialog: dialog.accept())
        page.locator('[data-plugin-id="progress"] [data-plugin-toggle]').click()
        page.wait_for_function(
            "() => document.querySelector('[data-plugin-id=\"progress\"]')?.innerText.includes('已停用')",
            timeout=10000,
        )
        page.reload()
        page.wait_for_selector("#appShell:not([hidden])", timeout=15000)
        page.wait_for_function(
            "() => window.Back && !window.Back.diagnostics().plugins.some(p => p.id === 'progress')",
            timeout=15000,
        )
        self.open_settings(page)
        row = page.locator('[data-plugin-id="progress"]')
        self.assertIn("已停用", row.inner_text())
        row.locator("[data-plugin-toggle]").click()
        page.wait_for_function(
            "() => document.querySelector('[data-plugin-id=\"progress\"]')?.innerText.includes('运行中')",
            timeout=10000,
        )
        page.locator('[data-plugin-id="progress"] [data-plugin-reload]').click()
        page.wait_for_function(
            "() => document.querySelector('[data-plugin-id=\"progress\"]')?.innerText.includes('运行中')",
            timeout=10000,
        )
        page.reload()
        page.wait_for_selector("#appShell:not([hidden])", timeout=15000)
        page.wait_for_function(
            "() => window.Back.diagnostics().plugins.some(p => p.id === 'progress' && p.protocol === 'back/3')",
            timeout=15000,
        )
        self.assertEqual(errors, [])
        context.close()


if __name__ == "__main__":
    unittest.main()
