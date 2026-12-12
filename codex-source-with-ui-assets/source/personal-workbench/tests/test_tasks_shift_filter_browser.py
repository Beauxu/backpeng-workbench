"""待办「按排班」选择班种：真实页面里的多选、回显与保存。"""
import json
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


class TasksShiftFilterBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory()
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            port = sock.getsockname()[1]
        cls.url = f"http://127.0.0.1:{port}"
        cls.log = open(Path(cls.tmp.name) / "server.log", "w")
        cls.proc = subprocess.Popen(
            ["/tmp/wbvenv/bin/python", str(ROOT / "server.py")],
            cwd=ROOT,
            env={
                **os.environ,
                "PORT": str(port),
                "WORKBENCH_HOST": "127.0.0.1",
                "WORKBENCH_DATA_DIR": cls.tmp.name,
                "WORKBENCH_COOKIE_SECURE": "0",
                "WORKBENCH_TRUSTED_PROXIES": "",
                "WORKBENCH_HERMES_AUTOSTART": "0",
            },
            stdin=subprocess.DEVNULL,
            stdout=cls.log,
            stderr=cls.log,
        )
        for _ in range(80):
            try:
                urllib.request.urlopen(cls.url + "/health")
                break
            except OSError:
                time.sleep(0.1)
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])

    @classmethod
    def tearDownClass(cls):
        cls.browser.close()
        cls.pw.stop()
        cls.proc.terminate()
        cls.proc.wait(timeout=10)
        cls.log.close()
        cls.tmp.cleanup()

    def add_type(self, page, name, color, off=False):
        page.locator("[data-shift-types]").click()
        page.wait_for_selector(".shift-set")
        form = page.locator("[data-shift-typeform]")
        form.locator('input[name="name"]').fill(name)
        form.locator('input[name="color"]').fill(color)
        if off:
            form.locator('select[name="work_kind"]').select_option("off")
        form.locator('button[type="submit"]').click()
        page.wait_for_function(
            "(name) => [...document.querySelectorAll('.shift-set-name b')].some((n) => n.textContent === name)",
            arg=name,
        )
        page.locator("[data-shift-back]").click()
        page.wait_for_selector(".shift-grid .shift-day[data-shift-day]")

    def test_shift_types_can_be_selected_and_edited(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.goto(self.url)
        page.wait_for_selector("#authScreen:not([hidden])")
        page.locator("#authPassword").fill("canvas-test-password")
        if page.locator("#authConfirm").is_visible():
            page.locator("#authConfirm").fill("canvas-test-password")
        page.locator("#authSubmit").click()
        page.wait_for_selector("[data-identity-route]", timeout=15000)
        page.wait_for_selector("[data-mc-grid]", timeout=15000)
        page.locator("[data-identity-route]").first.click()
        page.wait_for_selector("[data-mc-add]", timeout=15000)
        page.wait_for_function("() => document.querySelectorAll('[data-mc-grid] > *').length > 0", timeout=15000)
        page.wait_for_timeout(300)

        page.locator("[data-mc-add]").first.click()
        page.wait_for_selector(".mcp-item", timeout=10000)
        page.locator(".mcp-item", has_text="日历").first.click()
        page.wait_for_selector(".shift-card .shift-day[data-shift-day]", timeout=15000)
        self.add_type(page, "常班", "#f99732")
        self.add_type(page, "休息", "#8a94a6", off=True)
        today = page.evaluate("async()=>{const r=await fetch('/api/data'); return (await r.json()).today}")
        saved = page.evaluate("async({day}) => {const r=await fetch('/api/shifts/days',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({identity_id:1,entries:[{day,type_id:1}]})}); return r.status}", {"day": today})
        self.assertEqual(saved, 200)

        card = page.locator(".identity-tasks-card").first
        card.wait_for(timeout=15000)
        page.wait_for_timeout(800)
        form = card.locator("[data-task-form]")
        form.locator('input[name="title"]').fill("按班种打卡")
        form.locator('select[name="repeat_kind"]').select_option("shift")
        card.locator("[data-tt-shift-types]:not([hidden])").wait_for()
        card.locator(".task-shift-type").first.wait_for()
        self.assertEqual(card.locator(".task-shift-type").count(), 2)

        chips = card.locator(".task-shift-type")
        by_name = {chips.nth(i).inner_text().strip(): chips.nth(i) for i in range(chips.count())}
        by_name["常班"].click()
        by_name["休息"].click()
        self.assertTrue(by_name["常班"].get_attribute("aria-pressed") == "true")
        self.assertTrue(by_name["休息"].get_attribute("aria-pressed") == "true")

        posts = []
        page.on("request", lambda request: posts.append(request)
                if request.method == "POST" and request.url.endswith("/api/tasks") else None)
        with page.expect_response(lambda response: response.request.method == "POST"
                                  and response.url.endswith("/api/tasks")) as response_info:
            form.locator("[data-tt-submit]").click()
        self.assertEqual(response_info.value.status, 201)
        payload = json.loads(posts[-1].post_data)
        self.assertEqual(payload["repeat_kind"], "shift")
        self.assertEqual(sorted(payload["repeat_config"]["shift_type_ids"]), [1, 2])

        card.locator(".task-repeat-badge").first.wait_for()
        self.assertIn("按排班 · 常班·休息", card.locator(".task-repeat-badge").first.inner_text())

        card.locator("[data-tt-edit]").first.click(force=True)
        card.locator(".task-shift-type.active").first.wait_for()
        self.assertEqual(card.locator(".task-shift-type.active").count(), 2)
        card.locator(".task-shift-type", has_text="休息").click()
        self.assertEqual(card.locator(".task-shift-type.active").count(), 1)

        puts = []
        page.on("request", lambda request: puts.append(request)
                if request.method == "PUT" and "/api/tasks/" in request.url else None)
        with page.expect_response(lambda response: response.request.method == "PUT"
                                  and "/api/tasks/" in response.url) as response_info:
            form.locator("[data-tt-submit]").click()
        self.assertEqual(response_info.value.status, 200)
        payload = json.loads(puts[-1].post_data)
        self.assertEqual(payload["repeat_config"]["shift_type_ids"], [1])
        card.locator(".task-repeat-badge").first.wait_for()
        self.assertIn("按排班 · 常班", card.locator(".task-repeat-badge").first.inner_text())
        self.assertEqual(errors, [])
        context.close()


if __name__ == "__main__":
    unittest.main()
