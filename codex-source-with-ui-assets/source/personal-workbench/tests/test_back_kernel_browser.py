"""浏览器验收：BACK/3 前端插件内核 + v2 模块适配器（阶段1）。"""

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


class BackKernelBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="wb-back-kernel-")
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

    def test_kernel_plugin_slots_events_and_v2_adapter(self):
        context = self.browser.new_context()
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self.login(page)

        page.wait_for_function("() => window.Back && window.Back.protocol === 'back/3'", timeout=15000)
        page.wait_for_function(
            "() => window.Back.diagnostics().plugins.some(p => p.id === 'tasks' && p.protocol === 'back/3')",
            timeout=15000,
        )
        info = page.evaluate("() => window.Back.diagnostics()")
        self.assertEqual(info["protocol"], "back/3")
        self.assertTrue(any(p["id"] == "back.shell" and p["protocol"] == "back/3" for p in info["plugins"]))
        self.assertNotIn("back/2", {p["protocol"] for p in info["plugins"]})
        v2_record = page.evaluate("""() => window.Back.registerV2(
          {id: 'test.kernel.legacy', name: 'Legacy v2', version: '1.0.0'},
          {apiVersion: 2, render() { return document.createElement('div'); }}
        )""")
        self.assertTrue(v2_record)
        info = page.evaluate("() => window.Back.diagnostics()")
        self.assertIn("back/2", {p["protocol"] for p in info["plugins"]})
        self.assertIn("shell", info["services"])
        self.assertGreaterEqual(info["pluginCount"], 2)

        # 默认画布卡片经 v2 适配器挂载：内容真实渲染，不是空壳。
        page.wait_for_selector("[data-mc-grid] .module-tile [data-mc-content] > *", timeout=15000)

        result = page.evaluate("""() => {
          const Back = window.Back;
          const host = document.createElement('div');
          host.dataset.backSlot = 'test.kernel.slot';
          host.hidden = true;
          document.body.append(host);
          const events = [];
          const record = Back.registerPlugin({
            id: 'test.kernel.plugin',
            protocol: 'back/3',
            apply(ctx) {
              ctx.provide('test.kernel.service', { answer: 42 });
              ctx.on('test.kernel.event', (p) => events.push(p.n));
              ctx.slot('test.kernel.slot', {
                id: 'test.kernel.item',
                render: () => {
                  const b = document.createElement('button');
                  b.textContent = 'kernel-slot-ok';
                  b.dataset.testKernelSlot = '1';
                  return b;
                },
              });
              ctx.onCleanup(() => { window.__backCleanupCount = (window.__backCleanupCount || 0) + 1; });
            },
          });
          Back.mountSlots(document);
          Back.emit('test.kernel.event', { n: 7 });
          const slotText = host.querySelector('[data-test-kernel-slot]')?.textContent || '';
          const hostShown = !host.hidden;
          const answer = Back.service('test.kernel.service')?.answer;
          record.dispose();
          Back.emit('test.kernel.event', { n: 8 });
          return {
            slotText,
            hostShown,
            answer,
            events,
            cleaned: window.__backCleanupCount || 0,
            remaining: !!Back.getPlugin('test.kernel.plugin'),
            serviceLeft: !!Back.service('test.kernel.service'),
            slotGone: !host.querySelector('[data-test-kernel-slot]'),
            hostHidden: host.hidden,
          };
        }""")
        self.assertEqual(result["slotText"], "kernel-slot-ok")
        self.assertTrue(result["hostShown"])
        self.assertEqual(result["answer"], 42)
        self.assertEqual(result["events"], [7])
        self.assertEqual(result["cleaned"], 1)
        self.assertFalse(result["remaining"])
        self.assertFalse(result["serviceLeft"])
        self.assertTrue(result["slotGone"])
        self.assertTrue(result["hostHidden"])

        # 设置页不再渲染「插件内核」「插件管理」两块重复长列表。
        page.locator("#topSettings").click()
        page.wait_for_selector(".settings-page", timeout=10000)
        settings_text = page.locator(".settings-page").inner_text()
        self.assertNotIn("插件内核", settings_text)
        self.assertNotIn("插件管理", settings_text)
        self.assertEqual(page.locator(".back-kernel-card").count(), 0)
        self.assertEqual(page.locator("[data-back-plugin-manager]").count(), 0)
        self.assertEqual(page.locator('[data-back-slot="settings.section"] > *').count(), 0)
        self.assertEqual(page.locator('[data-back-slot="shell.sidebar.footer"]').count(), 1)
        self.assertEqual(page.locator('[data-back-slot="shell.topbar.actions"]').count(), 1)
        self.assertEqual(errors, [])
        context.close()


if __name__ == "__main__":
    unittest.main()
