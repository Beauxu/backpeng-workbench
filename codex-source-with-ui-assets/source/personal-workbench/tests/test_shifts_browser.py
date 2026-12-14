"""排班模块的真实页面交互：单点、批量拖选、撤销、键盘和窄屏抽屉。"""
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


class ShiftsBrowserTests(unittest.TestCase):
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

    def add_type(self, page, name, color, note="", off=False):
        page.locator("[data-shift-types]").click()
        page.wait_for_selector(".shift-set")
        form = page.locator("[data-shift-typeform]")
        form.locator('input[name="name"]').fill(name)
        form.locator('input[name="color"]').fill(color)
        form.locator('input[name="note"]').fill(note)
        if off:
            form.locator('select[name="work_kind"]').select_option("off")
        form.locator('button[type="submit"]').click()
        page.wait_for_function(
            "(name) => [...document.querySelectorAll('.shift-set-name b')].some((n) => n.textContent === name)",
            arg=name,
        )
        page.locator("[data-shift-back]").click()
        page.wait_for_selector(".shift-grid .shift-day[data-shift-day]")

    def test_single_batch_undo_keyboard_and_sheet(self):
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
        page.wait_for_timeout(500)
        page.locator("[data-mc-add]").first.click()
        page.wait_for_selector(".mcp-item", timeout=5000)
        page.locator(".mcp-item", has_text="日历").first.click()
        page.wait_for_selector(".shift-card .shift-day[data-shift-day]", timeout=15000)

        self.add_type(page, "常班", "#f99732", "8:00-17:00")
        self.add_type(page, "休息", "#8a94a6", "", off=True)

        day_loc = page.locator(".shift-day[data-shift-day]").nth(9)
        day = day_loc.get_attribute("data-shift-day")
        cell = page.locator(f'[data-shift-day="{day}"]')

        month_requests = []
        batch_puts = []
        page.on("request", lambda request: month_requests.append(request.url)
                if "/api/shifts/month" in request.url else None)
        page.on("request", lambda request: batch_puts.append(request.url)
                if request.method == "PUT" and "/api/shifts/days" in request.url else None)

        # 单点：浮层贴着日期，选完立即落色，不重新拉整月。
        month_requests.clear()
        cell.click()
        page.wait_for_selector(".shift-popover")
        self.assertGreaterEqual(page.locator(".shift-pop-option").count(), 2)
        page.locator(".shift-pop-option", has_text="常班").click()
        page.wait_for_function(
            "(day) => document.querySelector(`[data-shift-day='${day}']`).classList.contains('marked')",
            arg=day,
        )
        page.wait_for_selector("[data-shift-undo-bar]:not([hidden])")
        self.assertEqual(
            cell.evaluate("el => getComputedStyle(el).getPropertyValue('--shift-color').trim()"),
            "#f99732",
        )
        self.assertEqual(month_requests, [])
        self.assertEqual(len(batch_puts), 1)

        page.locator("[data-shift-undo]").click()
        page.wait_for_function(
            "(day) => !document.querySelector(`[data-shift-day='${day}']`).classList.contains('marked')",
            arg=day,
        )

        # 批量：进入画笔，鼠标拖过三格，只发一次批量保存。
        page.locator("[data-shift-batch]").click()
        page.wait_for_selector("[data-shift-brushbar]:not([hidden])")
        self.assertTrue(page.locator("[data-shift-brush].active").is_visible())
        batch_puts.clear()
        cells = page.locator(".shift-day[data-shift-day]").nth(9), page.locator(".shift-day[data-shift-day]").nth(10), page.locator(".shift-day[data-shift-day]").nth(11)
        first = cells[0].bounding_box()
        last = cells[2].bounding_box()
        page.mouse.move(first["x"] + first["width"] / 2, first["y"] + first["height"] / 2)
        page.mouse.down()
        page.mouse.move(last["x"] + last["width"] / 2, last["y"] + last["height"] / 2, steps=12)
        page.mouse.up()
        page.wait_for_function(
            "() => [...document.querySelectorAll('.shift-day.marked')].length >= 3"
        )
        self.assertTrue(
            page.evaluate(
                "() => [...document.querySelectorAll('.shift-day.marked')]"
                ".every(el => getComputedStyle(el).getPropertyValue('--shift-color').trim() !== '')"
            )
        )
        page.wait_for_selector("[data-shift-undo-bar]:not([hidden])")
        self.assertEqual(len(batch_puts), 1)
        self.assertIn("已标", page.locator("[data-shift-undo-text]").inner_text())
        page.locator("[data-shift-undo]").click()
        page.wait_for_function(
            "() => [...document.querySelectorAll('.shift-day.marked')].length === 0"
        )
        page.locator("[data-shift-batch]").click()
        page.wait_for_selector("[data-shift-brushbar]", state="hidden")

        # 键盘：方向键移动选中格，Enter 打开选择器，Esc 关闭。
        page.locator(f'[data-shift-day="{day}"]').focus()
        page.keyboard.press("ArrowRight")
        selected = page.locator(".shift-day.is-selected")
        self.assertTrue(selected.is_visible())
        self.assertNotEqual(selected.get_attribute("data-shift-day"), day)
        page.keyboard.press("Enter")
        page.wait_for_selector(".shift-popover")
        page.keyboard.press("Escape")
        page.wait_for_selector(".shift-popover", state="detached")

        # 标一天后再看删除提示，影响天数必须是真的。
        page.locator(f'[data-shift-day="{day}"]').click()
        page.wait_for_selector(".shift-popover")
        page.locator(".shift-pop-option", has_text="常班").click()
        page.wait_for_function(
            "(day) => document.querySelector(`[data-shift-day='${day}']`).classList.contains('marked')",
            arg=day,
        )

        # 删除班种先问影响天数，不再直接清空。
        page.locator("[data-shift-types]").click()
        page.wait_for_selector(".shift-set")
        page.locator("[data-shift-deltype]").first.click()
        page.wait_for_selector(".shift-del-confirm")
        self.assertIn("清空 1 天", page.locator(".shift-del-confirm").inner_text())
        page.locator("[data-shift-delcancel]").click()
        self.assertEqual(page.locator(".shift-set-row").count(), 2)
        page.locator("[data-shift-back]").click()

        # 窄屏：同一天打开的是底部抽屉，有遮罩。
        page.set_viewport_size({"width": 390, "height": 844})
        page.locator(f'[data-shift-day="{day}"]').click()
        page.wait_for_selector(".shift-popover.is-sheet")
        self.assertTrue(page.locator(".shift-popover-backdrop").is_visible())
        page.locator("[data-shift-pop-close]").click()
        page.wait_for_selector(".shift-popover", state="detached")

        self.assertEqual(errors, [])
        context.close()



class ShiftDayNoteBrowserTests(unittest.TestCase):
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

    def open_calendar(self, page):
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
        page.wait_for_timeout(500)
        page.locator("[data-mc-add]").first.click()
        page.wait_for_selector(".mcp-item", timeout=5000)
        page.locator(".mcp-item", has_text="日历").first.click()
        page.wait_for_selector(".shift-card .shift-day[data-shift-day]", timeout=15000)

    def test_day_note_hover_and_persist(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self.open_calendar(page)
        cell = page.locator(".shift-day[data-shift-day]").nth(9)
        day = cell.get_attribute("data-shift-day")
        target = page.locator(f'[data-shift-day="{day}"]')

        # 点天 → 选择器里有当天备注框；写备注保存 → 角标出现。
        target.click()
        page.wait_for_selector(".shift-popover")
        note_box = page.locator("[data-shift-note]")
        self.assertTrue(note_box.is_visible())
        note_box.fill("交物业费+停车费")
        page.locator("[data-shift-note-save]").click()
        page.wait_for_function(
            "(day) => document.querySelector(`[data-shift-day='${day}']`).classList.contains('has-note')",
            arg=day,
        )
        self.assertEqual(target.locator(".shift-note-dot").count(), 1)
        page.locator("[data-shift-pop-close]").click()
        page.wait_for_selector(".shift-popover", state="detached")

        # 鼠标移到该天 → 浮层显示备注；移开 → 浮层消失。
        target.scroll_into_view_if_needed()
        page.wait_for_timeout(200)
        box = target.bounding_box()
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_selector(".shift-tip", timeout=5000)
        self.assertIn("交物业费+停车费", page.locator(".shift-tip").inner_text())
        page.mouse.move(10, 10)
        page.wait_for_selector(".shift-tip", state="detached")

        # 重载后备注仍在（持久化），hover 仍显示。
        page.reload()
        page.wait_for_selector("[data-identity-route]", timeout=15000)
        page.wait_for_selector("[data-mc-grid]", timeout=15000)
        page.wait_for_timeout(500)
        page.locator("[data-identity-route]").first.click()
        page.wait_for_selector(".shift-card .shift-day[data-shift-day]", timeout=15000)
        page.wait_for_timeout(800)
        target = page.locator(f'[data-shift-day="{day}"]')
        self.assertTrue(target.evaluate("el => el.classList.contains('has-note')"))
        target.scroll_into_view_if_needed()
        page.wait_for_timeout(200)
        box = target.bounding_box()
        page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2)
        page.wait_for_selector(".shift-tip", timeout=5000)
        self.assertIn("交物业费+停车费", page.locator(".shift-tip").inner_text())
        page.mouse.move(10, 10)
        page.wait_for_selector(".shift-tip", state="detached")

        # 清空备注保存 → 角标消失。
        target.click()
        page.wait_for_selector(".shift-popover")
        page.locator("[data-shift-note]").fill("")
        page.locator("[data-shift-note-save]").click()
        page.wait_for_function(
            "(day) => !document.querySelector(`[data-shift-day='${day}']`).classList.contains('has-note')",
            arg=day,
        )
        self.assertEqual(target.locator(".shift-note-dot").count(), 0)
        self.assertEqual(errors, [])
        context.close()


if __name__ == "__main__":
    unittest.main()
