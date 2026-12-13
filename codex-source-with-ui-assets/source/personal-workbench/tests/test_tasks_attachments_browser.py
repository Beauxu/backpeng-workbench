"""待办附件（链接/文件）真实页面：添加、上传、回显、下载、编辑、移动端。"""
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
PW = "canvas-test-password"


class TasksAttachmentsBrowserTests(unittest.TestCase):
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
            env={**os.environ, "PORT": str(port), "WORKBENCH_HOST": "127.0.0.1",
                 "WORKBENCH_DATA_DIR": cls.tmp.name, "WORKBENCH_COOKIE_SECURE": "0",
                 "WORKBENCH_TRUSTED_PROXIES": "", "WORKBENCH_HERMES_AUTOSTART": "0"},
            stdin=subprocess.DEVNULL, stdout=cls.log, stderr=cls.log,
        )
        for _ in range(100):
            try:
                urllib.request.urlopen(cls.url + "/health"); break
            except OSError:
                time.sleep(0.1)
        cls.pw = sync_playwright().start()
        cls.browser = cls.pw.chromium.launch(executable_path="/usr/bin/chromium", args=["--no-sandbox"])
        # 上传用的已知字节文件
        cls.payload = b"attachment-bytes-\xe4\xb8\xad\xe6\x96\x87-0123456789" * 40
        cls.upload = Path(cls.tmp.name) / "办事材料.txt"
        cls.upload.write_bytes(cls.payload)

    @classmethod
    def tearDownClass(cls):
        cls.browser.close(); cls.pw.stop()
        cls.proc.terminate(); cls.proc.wait(timeout=10)
        cls.log.close(); cls.tmp.cleanup()

    def login_identity(self, page):
        page.goto(self.url)
        page.wait_for_selector("#authScreen:not([hidden])")
        page.locator("#authPassword").fill(PW)
        if page.locator("#authConfirm").is_visible():
            page.locator("#authConfirm").fill(PW)
        page.locator("#authSubmit").click()
        page.wait_for_selector("#authScreen", state="hidden", timeout=20000)
        page.wait_for_selector("[data-mc-grid]", state="attached", timeout=20000)
        page.wait_for_selector("[data-identity-route]", state="attached", timeout=20000)
        page.wait_for_timeout(2500)
        page.locator("[data-identity-route]").first.click()
        page.wait_for_selector("[data-mc-add]", timeout=15000)
        page.wait_for_function("() => document.querySelectorAll('[data-mc-grid] > *').length > 0", timeout=15000)
        page.wait_for_timeout(400)
        card = page.locator(".identity-tasks-card").first
        if card.count() == 0:
            page.locator("[data-mc-add]").first.click()
            page.wait_for_selector(".mcp-item", timeout=10000)
            page.locator(".mcp-item", has_text="待办").first.click()
        card.wait_for(timeout=15000)
        page.wait_for_timeout(500)
        return card

    def test_link_and_file_attachments(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 950})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        card = self.login_identity(page)
        form = card.locator("[data-task-form]")

        # 1) 加链接附件
        card.locator("[data-tt-add-link]").click()
        card.locator("[data-tt-link-row]:not([hidden])").wait_for()
        form.locator('input[name="attach_url"]').fill("https://zwfw.gov.cn/hall")
        form.locator('input[name="attach_label"]').fill("办事大厅")
        card.locator("[data-tt-link-confirm]").click()
        card.locator("[data-tt-attach-list] .task-attach-chip.is-link").wait_for()
        self.assertEqual(card.locator("[data-tt-attach-list] .task-attach-chip").count(), 1)

        # 2) 上传文件附件
        with page.expect_response(lambda r: r.request.method == "POST" and "/api/tasks/attachment" in r.url) as ri:
            form.locator("[data-tt-file]").set_input_files(str(self.upload))
        self.assertEqual(ri.value.status, 201)
        card.locator("[data-tt-attach-list] .task-attach-chip.is-file").wait_for()
        self.assertEqual(card.locator("[data-tt-attach-list] .task-attach-chip").count(), 2)

        # 3) 提交任务
        form.locator('input[name="title"]').fill("去网站办事")
        with page.expect_response(lambda r: r.request.method == "POST" and r.url.endswith("/api/tasks")) as ri:
            form.locator("[data-tt-submit]").click()
        self.assertEqual(ri.value.status, 201)
        created = ri.value.json()["task"]
        self.assertEqual(len(created["attachments"]), 2)

        # 4) 任务行芯片：链接可点开 + 文件可下载
        row = card.locator(".module-task-row", has_text="去网站办事").first
        row.wait_for()
        link_chip = row.locator(".module-task-attach a.task-attach-chip.is-link")
        self.assertEqual(link_chip.get_attribute("href"), "https://zwfw.gov.cn/hall")
        self.assertEqual(link_chip.get_attribute("target"), "_blank")
        self.assertIn("办事大厅", link_chip.inner_text())
        self.assertEqual(link_chip.locator("svg").count(), 1, "link chip should use an inline SVG icon")
        file_chip = row.locator(".module-task-attach a.task-attach-chip.is-file")
        self.assertEqual(file_chip.locator("svg").count(), 1, "file chip should use an inline SVG icon")
        href = file_chip.get_attribute("href")
        self.assertTrue(href.startswith("/api/tasks/attachment/"))
        self.assertIn("办事材料.txt", file_chip.inner_text())

        # 5) 下载字节与上传一致
        got = page.evaluate("async (href) => { const r = await fetch(href, {credentials:'same-origin'}); const b = new Uint8Array(await r.arrayBuffer()); return {status:r.status, bytes:[...b]}; }", href)
        self.assertEqual(got["status"], 200)
        self.assertEqual(bytes(got["bytes"]), self.payload)

        # 6) 编辑回显附件
        row.locator("[data-tt-edit]").click(force=True)
        card.locator("[data-tt-attach-list] .task-attach-chip").first.wait_for()
        self.assertEqual(card.locator("[data-tt-attach-list] .task-attach-chip").count(), 2)

        # 7) 移除文件附件并保存
        card.locator("[data-tt-attach-list] .task-attach-chip.is-file [data-tt-attach-remove]").click()
        self.assertEqual(card.locator("[data-tt-attach-list] .task-attach-chip").count(), 1)
        with page.expect_response(lambda r: r.request.method == "PUT" and "/api/tasks/" in r.url) as ri:
            form.locator("[data-tt-submit]").click()
        self.assertEqual(ri.value.status, 200)
        page.wait_for_timeout(400)
        row2 = card.locator(".module-task-row", has_text="去网站办事").first
        self.assertEqual(row2.locator(".module-task-attach a.task-attach-chip").count(), 1)
        self.assertEqual(row2.locator(".module-task-attach a.is-link").count(), 1)
        self.assertEqual(errors, [])
        context.close()

    def test_mobile_no_overflow(self):
        # 桌面登录建好带附件的任务，再缩到 390px 验证响应式不横向溢出
        context = self.browser.new_context(viewport={"width": 1280, "height": 950})
        page = context.new_page()
        card = self.login_identity(page)
        form = card.locator("[data-task-form]")
        card.locator("[data-tt-add-link]").click()
        form.locator('input[name="attach_url"]').fill("https://example.com/very/long/path/that/could/overflow")
        form.locator('input[name="attach_label"]').fill("一个很长很长很长的链接名称用来测试溢出")
        card.locator("[data-tt-link-confirm]").click()
        form.locator("[data-tt-file]").set_input_files(str(self.upload))
        card.locator("[data-tt-attach-list] .task-attach-chip.is-file").wait_for()
        form.locator('input[name="title"]').fill("移动端附件任务")
        form.locator("[data-tt-submit]").click()
        page.wait_for_timeout(800)
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(800)
        metrics = page.evaluate("() => ({sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth})")
        self.assertLessEqual(metrics["sw"], metrics["cw"] + 1, f"horizontal overflow: {metrics}")
        context.close()


if __name__ == "__main__":
    unittest.main()
