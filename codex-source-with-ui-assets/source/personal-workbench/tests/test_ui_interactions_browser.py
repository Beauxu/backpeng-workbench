from __future__ import annotations

import base64
import os
import shutil
import sqlite3
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path
from urllib.request import urlopen

ROOT = Path(__file__).resolve().parents[1]


class UIInteractionsBrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as exc:
            raise unittest.SkipTest(f"Python Playwright is unavailable: {exc}")
        cls._pw = sync_playwright().start()
        executable = shutil.which("chromium") or shutil.which("google-chrome")
        try:
            launch_args = {"headless": True}
            if executable:
                launch_args["executable_path"] = executable
            cls._browser = cls._pw.chromium.launch(**launch_args)
        except Exception as exc:
            cls._pw.stop()
            raise unittest.SkipTest(f"Chromium is unavailable: {exc}")

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "_browser", None):
            cls._browser.close()
        if getattr(cls, "_pw", None):
            cls._pw.stop()

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="workbench-ui-test-")
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            self.port = sock.getsockname()[1]
        self.base = f"http://127.0.0.1:{self.port}"
        env = os.environ.copy()
        env.update({
            "WORKBENCH_DATA_DIR": str(Path(self.temp.name) / "data"),
            "WORKBENCH_HOST": "127.0.0.1",
            "PORT": str(self.port),
            "WORKBENCH_COOKIE_SECURE": "0",
        })
        self.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
        )
        for _ in range(60):
            try:
                with urlopen(self.base + "/health", timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                if self.proc.poll() is not None:
                    raise RuntimeError("Test server exited before becoming ready")
                time.sleep(0.1)
        else:
            raise RuntimeError("Test server did not become ready")

    def tearDown(self):
        self.proc.terminate()
        try:
            self.proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            self.proc.kill()
            self.proc.wait(timeout=4)
        self.temp.cleanup()

    def _page(self, mobile=False):
        page = self._browser.new_page(
            viewport={"width": 390, "height": 844} if mobile else {"width": 1280, "height": 1000},
            device_scale_factor=1, is_mobile=mobile, has_touch=mobile,
        )
        page.set_default_timeout(5000)
        page.goto(self.base, wait_until="domcontentloaded")
        page.locator("#authPassword").fill("ui-test-password")
        if page.locator("#authConfirm").is_visible():
            page.locator("#authConfirm").fill("ui-test-password")
        page.locator("#authSubmit").click()
        page.wait_for_selector("#appShell:not([hidden])")
        page.wait_for_selector("#mainContent .hero")
        return page

    @staticmethod
    def _data(page):
        return page.evaluate("""async () => (await (await fetch('/api/data')).json())""")

    def _open_worker(self, page, mobile=False):
        worker_id = next(item["id"] for item in self._data(page)["identities"] if item["name"] == "工作者")
        if mobile:
            page.locator("#mobileIdentityNav").click()
            page.locator(f'[data-mobile-identity="{worker_id}"]').click()
        else:
            page.locator(f'[data-identity-route="{worker_id}"]').click()
        page.locator("#identityAddTask").wait_for(state="visible")
        return worker_id

    def test_cancel_add_task_does_not_persist_dirty_input(self):
        page = self._page()
        before = self._data(page)["tasks"]
        page.locator("#quickAddBtn").click()
        page.locator("#taskTitleInput").fill("should not be saved")
        page.locator("#modalRoot [data-modal-close]").last.click()
        self.assertEqual(page.locator("#modalRoot").inner_html(), "")
        self.assertEqual(self._data(page)["tasks"], before)
        page.close()

    def test_overview_ai_layout_moves_resizes_and_saves_without_overlapping_static_cards(self):
        page = self._page()
        page.wait_for_selector('[data-layout-action="toggle"]:not([disabled])')
        self.assertEqual(page.locator("[data-layout-widget]").count(), 3)
        self.assertEqual(page.locator('[data-layout-drag="ai-search"]').count(), 1)
        self.assertEqual(page.locator('[data-layout-resize="ai-search"]').count(), 1)
        self.assertEqual(page.locator("[data-layout-drag]").count(), 1)
        page.locator('[data-layout-action="toggle"]').click()
        resize = page.locator('[data-layout-resize="ai-search"]')
        resize.focus()
        page.keyboard.press("ArrowUp")
        drag = page.locator('[data-layout-drag="ai-search"]')
        drag.focus()
        page.keyboard.press("ArrowDown")
        page.locator('[data-layout-status]').filter(has_text="已保存").wait_for(state="visible")

        saved = page.evaluate("""async () => (await (await fetch('/api/layouts/overview')).json()).layout""")
        geometry = saved["desktop"]["widgets"]
        self.assertEqual(geometry["ai-search"], {"x": 1, "y": 2, "w": 12, "h": 6})
        self.assertEqual(geometry["tasks"], {"x": 1, "y": 8, "w": 7, "h": 11})
        self.assertEqual(geometry["plans"], {"x": 8, "y": 8, "w": 5, "h": 11})
        rects = page.evaluate("""() => [...document.querySelectorAll('[data-layout-widget]')].map(tile => {
          const r=tile.getBoundingClientRect(); return {key:tile.dataset.overviewWidget,left:r.left,right:r.right,top:r.top,bottom:r.bottom};
        })""")
        for index, first in enumerate(rects):
            for second in rects[index + 1:]:
                overlaps = (
                    first["left"] < second["right"] and second["left"] < first["right"] and
                    first["top"] < second["bottom"] and second["top"] < first["bottom"]
                )
                self.assertFalse(overlaps, (first, second))

        page.set_viewport_size({"width": 800, "height": 1000})
        narrow_rects = page.evaluate("""() => [...document.querySelectorAll('[data-layout-widget]')].map(tile => {
          const r=tile.getBoundingClientRect(); return {left:r.left,right:r.right,top:r.top,bottom:r.bottom};
        })""")
        for index, first in enumerate(narrow_rects):
            for second in narrow_rects[index + 1:]:
                overlaps = (
                    first["left"] < second["right"] and second["left"] < first["right"] and
                    first["top"] < second["bottom"] and second["top"] < first["bottom"]
                )
                self.assertFalse(overlaps, (first, second))

        page.reload(wait_until="load")
        page.wait_for_selector('[data-layout-action="toggle"]:not([disabled])')
        restored = page.evaluate("""async () => (await (await fetch('/api/layouts/overview')).json()).layout""")
        self.assertEqual(restored["desktop"]["widgets"]["ai-search"], geometry["ai-search"])
        page.close()

    def test_overview_ai_mobile_height_is_saved_separately(self):
        page = self._page(mobile=True)
        page.wait_for_selector('[data-layout-action="toggle"]:not([disabled])')
        self.assertEqual(page.locator("[data-layout-profile]").text_content(), "手机布局")
        page.locator('[data-layout-action="toggle"]').click()
        resize = page.locator('[data-layout-resize="ai-search"]')
        original_height = page.locator('[data-layout-widget="ai-search"]').bounding_box()["height"]
        resize.focus()
        page.keyboard.press("ArrowDown")
        page.locator('[data-layout-status]').filter(has_text="已保存").wait_for(state="visible")
        saved = page.evaluate("""async () => (await (await fetch('/api/layouts/overview')).json()).layout""")
        mobile_height = saved["mobile"]["widgets"]["ai-search"]["height"]
        self.assertIsNotNone(mobile_height)
        self.assertGreater(mobile_height, original_height)
        self.assertEqual(saved["desktop"]["widgets"]["ai-search"], {"x": 1, "y": 1, "w": 12, "h": 7})
        rects = page.evaluate("""() => [...document.querySelectorAll('[data-layout-widget]')].map(tile => {
          const r=tile.getBoundingClientRect(); return {top:r.top,bottom:r.bottom};
        }).sort((a,b)=>a.top-b.top)""")
        for previous, current in zip(rects, rects[1:]):
            self.assertGreaterEqual(current["top"] + 1, previous["bottom"])
        page.close()

    def test_cancel_add_and_edit_identity_do_not_persist_dirty_input(self):
        page = self._page()
        before = self._data(page)["identities"]
        page.locator("#addIdentityBtn").click()
        page.locator("#identityNameInput").fill("should not be saved")
        page.locator("#modalRoot [data-modal-close]").last.click()
        self.assertEqual(page.locator("#modalRoot").inner_html(), "")
        self.assertEqual(self._data(page)["identities"], before)
        self._open_worker(page)
        page.locator("#editIdentityBtn").click()
        page.locator("#identityNameInput").fill("dirty worker name")
        page.locator("#modalRoot [data-modal-close]").last.click()
        self.assertEqual(page.locator("#modalRoot").inner_html(), "")
        self.assertEqual(self._data(page)["identities"], before)
        page.close()

    def test_close_icon_backdrop_and_escape_remain_available(self):
        page = self._page()
        page.locator("#quickAddBtn").click()
        page.locator("#modalRoot .modal-close").click()
        self.assertEqual(page.locator("#modalRoot").inner_html(), "")
        page.locator("#quickAddBtn").click()
        page.locator("#modalRoot .modal-backdrop").click(position={"x": 5, "y": 5})
        self.assertEqual(page.locator("#modalRoot").inner_html(), "")
        page.locator("#quickAddBtn").click()
        page.keyboard.press("Escape")
        self.assertEqual(page.locator("#modalRoot").inner_html(), "")
        page.close()

    def test_worker_all_filter_completion_badge_toast_undo_and_persistence(self):
        page = self._page()
        self._open_worker(page)
        task_row = page.locator('[data-task-row]').filter(has_text="完成项目周报")
        task_id = task_row.get_attribute("data-task-row")
        task_row.locator("[data-task-toggle]").click()
        page.locator('[data-identity-filter="all"]').click()
        done_row = page.locator(f'[data-task-row="{task_id}"]')
        done_row.locator('.task-done-badge').wait_for(state="visible")
        self.assertIn("is-done", done_row.get_attribute("class") or "")
        self.assertEqual(done_row.locator("[data-task-toggle]").get_attribute("aria-pressed"), "true")
        page.locator("#toastRoot .toast.success").filter(has_text="已完成").wait_for(state="visible")
        done_row.locator("[data-task-toggle]").click()
        page.locator(f'[data-task-row="{task_id}"] [data-task-toggle][aria-pressed="false"]').wait_for(state="visible")
        open_row = page.locator(f'[data-task-row="{task_id}"]')
        self.assertEqual(open_row.locator(".task-done-badge").count(), 0)
        self.assertNotIn("is-done", open_row.get_attribute("class") or "")
        page.locator("#toastRoot .toast.success").filter(has_text="恢复待办").wait_for(state="visible")
        self.assertEqual(next(item["done"] for item in self._data(page)["tasks"] if str(item["id"]) == task_id), 0)
        page.close()

    def test_notification_completion_refreshes_pending_list_and_count(self):
        page = self._page()
        tasks = self._data(page)["tasks"]
        task = next(item for item in tasks if item["title"] == "完成项目周报")
        open_count = sum(not item["done"] for item in tasks)
        page.locator("#notificationsNav").click()
        row = page.locator(f'#modalRoot [data-task-row="{task["id"]}"]')
        row.locator("[data-task-toggle]").click()
        row.wait_for(state="detached")
        self.assertTrue(page.locator("#modalRoot .modal-card").is_visible())
        self.assertEqual(page.locator("#modalRoot .modal-header p").inner_text(), f"{open_count - 1} 待处理事项")
        self.assertEqual(next(item["done"] for item in self._data(page)["tasks"] if item["id"] == task["id"]), 1)
        page.close()

    def test_mobile_completion_badge_is_visible_without_document_overflow(self):
        page = self._page(mobile=True)
        self._open_worker(page, mobile=True)
        page.locator('[data-task-row]').filter(has_text="完成项目周报").locator("[data-task-toggle]").click()
        page.locator('[data-identity-filter="all"]').click()
        badge = page.locator('[data-task-row]').filter(has_text="完成项目周报").locator(".task-done-badge")
        badge.wait_for(state="visible")
        bounds = badge.bounding_box()
        self.assertIsNotNone(bounds)
        self.assertGreaterEqual(bounds["x"], 0)
        self.assertLessEqual(bounds["x"] + bounds["width"], 390)
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth"), page.evaluate("document.documentElement.clientWidth"))
        page.close()

    def test_notification_center_keeps_task_list_and_marks_events_read(self):
        page = self._page()
        result = page.evaluate("""async () => {
          const response = await fetch('/api/notifications', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({event_type:'browser.test',event_key:'ui-test-notice',title:'浏览器通知测试',body:'通知内容',url:'/'})
          });
          return {status: response.status, body: await response.json()};
        }""")
        self.assertEqual(result["status"], 201)
        page.locator("#notificationsNav").click()
        notice = page.locator('[data-notification-item]').filter(has_text="浏览器通知测试")
        notice.wait_for(state="visible")
        self.assertTrue(page.locator("[data-task-notification-list] [data-task-row]").count() > 0)
        notice.locator("[data-notification-read]").click()
        notice.locator("[data-notification-read]").wait_for(state="detached")
        self.assertEqual(next(row for row in self._data(page)["tasks"] if row["title"] == "完成项目周报")["done"], 0)
        page.close()

    def test_learner_milestones_stay_private_and_search_fallback_is_honest(self):
        page = self._page()
        identities = self._data(page)["identities"]
        learner = next(item for item in identities if item["module_id"] == "learner")
        page.locator(f'[data-identity-route="{learner["id"]}"]').click()
        page.locator("[data-learner-milestones]").wait_for(state="visible")
        original_layout = page.evaluate("""async () => (await (await fetch('/api/learner/layout')).json()).layout""")

        page.locator("[data-milestone-exam]").fill("浏览器隔离测试考试")
        page.locator("[data-milestone-session]").fill("2099年场次")
        page.locator("[data-milestone-form] button[type=submit]").click()
        page.locator("[data-milestone-status]").filter(has_text="尚未配置 AI 服务").wait_for(state="visible")
        no_search = page.evaluate(f"""async () => (await (await fetch('/api/learner/milestones?identity_id={learner['id']}')).json())""")
        self.assertEqual(len(no_search["plans"]), 1)
        self.assertEqual(no_search["plans"][0]["milestones"], [])
        self.assertEqual(page.locator("[data-milestone-candidates] [data-candidate-index]").count(), 0)

        page.locator('[data-milestone-action="manual-add"]').click()
        page.locator("[data-manual-title]").fill("手动测试节点")
        page.locator("[data-manual-date]").fill("2099-03-15")
        page.locator("[data-manual-url]").fill("https://example.invalid/exam-notice")
        page.locator("[data-manual-source-title]").fill("测试公告（未请求）")
        page.locator("[data-manual-evidence]").fill("仅用于临时数据库验证，不代表真实考试日程。")
        page.locator('[data-milestone-action="save-manual"]').click()
        saved = page.locator("[data-milestone-list] .learner-milestone-item")
        saved.wait_for(state="visible")
        saved.locator('[data-field="title"]').wait_for(state="visible")

        other_identity = page.evaluate("""async () => {
          const response = await fetch('/api/identities', {method:'POST', headers:{'Content-Type':'application/json'},
            body:JSON.stringify({name:'节点隔离测试身份',module_id:'learner',description:'临时浏览器测试'})});
          return {status:response.status, body:await response.json()};
        }""")
        self.assertEqual(other_identity["status"], 201)
        other_id = other_identity["body"]["identity"]["id"]
        other_data = page.evaluate(f"""async () => await (await fetch('/api/learner/milestones?identity_id={other_id}')).json()""")
        self.assertEqual(other_data["plans"], [])
        self.assertEqual(page.evaluate("""async () => (await (await fetch('/api/learner/layout')).json()).layout"""), original_layout)
        self.assertEqual(page.evaluate("""async () => (await (await fetch('/api/notifications')).json()).notifications.length"""), 0)

        conn = sqlite3.connect(Path(self.temp.name) / "data" / "workbench.db")
        try:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM push_subscriptions").fetchone()[0], 0)
        finally:
            conn.close()
        page.close()

    def test_learner_milestone_card_fits_mobile_without_changing_layout_widgets(self):
        page = self._page(mobile=True)
        learner = next(item for item in self._data(page)["identities"] if item["module_id"] == "learner")
        page.locator("#mobileIdentityNav").click()
        page.locator(f'[data-mobile-identity="{learner["id"]}"]').click()
        page.locator("[data-learner-milestones]").wait_for(state="visible")
        self.assertEqual(page.evaluate("document.documentElement.scrollWidth"), page.evaluate("document.documentElement.clientWidth"))
        self.assertEqual(page.locator(".module-content [data-learner-milestones]").count(), 0)
        page.close()


    def test_ai_model_catalog_requires_explicit_choice_and_keeps_manual_entry(self):
        page = self._page()
        observed = []
        def mock_models(route):
            observed.append(route.request.post_data_json)
            route.fulfill(status=200, content_type="application/json", json={"models": [
                {"id": f"model-{index:02d}", "name": f"Model {index:02d}"}
                for index in range(1, 60)
            ]})
        page.route("**/api/ai/models", mock_models)
        page.locator("#topSettings").click()
        selector = page.locator("#aiModelSelect")
        selector.wait_for(state="visible")
        self.assertTrue(selector.is_disabled())
        for provider in ("openai-compatible", "google-gemini", "anthropic"):
            page.locator("#aiProvider").select_option(value=provider)
            self.assertTrue(selector.is_disabled())
            page.locator("#aiModel").fill("")
            page.locator("#fetchModelsBtn").click()
            page.locator("#aiModelSelect:not([disabled])").wait_for()
            self.assertEqual(selector.locator("option").count(), 60)
            self.assertEqual(selector.input_value(), "")
            self.assertEqual(selector.evaluate("element => element.selectedIndex"), 0)
            self.assertEqual(page.locator("#aiModel").input_value(), "")
            self.assertEqual(observed[-1]["provider"], provider)
            selector.select_option(value="model-02")
            self.assertEqual(page.locator("#aiModel").input_value(), "model-02")
            self.assertEqual(selector.input_value(), "model-02")
            page.locator("#fetchModelsBtn").click()
            self.assertEqual(selector.input_value(), "")
            self.assertEqual(selector.evaluate("element => element.selectedIndex"), 0)
            self.assertEqual(page.locator("#aiModel").input_value(), "model-02")
            page.locator("#aiModel").fill("custom/manual-model-id")
            self.assertEqual(selector.input_value(), "")
            page.locator("#fetchModelsBtn").click()
            self.assertEqual(selector.input_value(), "")
            self.assertEqual(selector.evaluate("element => element.selectedIndex"), 0)
            self.assertEqual(page.locator("#aiModel").input_value(), "custom/manual-model-id")
        page.close()

    def test_configured_ai_catalog_does_not_mutate_saved_model_until_explicit_save(self):
        page = self._page()
        configured_model = "saved-model-id"
        setup = page.evaluate("""async () => {
          const response = await fetch('/api/ai/config', {
            method: 'POST', headers: {'Content-Type': 'application/json'},
            body: JSON.stringify({provider:'openai-compatible', base_url:'https://example.invalid/v1',
              model:'saved-model-id', api_key:'temporary-fake-key'})
          });
          return {status: response.status, body: await response.json()};
        }""")
        self.assertEqual(setup["status"], 200)

        model_requests = []
        config_mutations = []
        def mock_models(route):
            model_requests.append(route.request.post_data_json)
            route.fulfill(status=200, content_type="application/json", json={"models": [
                {"id": f"catalog-model-{index:02d}", "name": f"Catalog Model {index:02d}"}
                for index in range(1, 60)
            ]})
        def observe_config_mutation(request):
            if request.url.endswith("/api/ai/config") and request.method in ("POST", "DELETE"):
                config_mutations.append(request.method)
        page.route("**/api/ai/models", mock_models)
        page.on("request", observe_config_mutation)
        page.locator("#topSettings").click()
        selector = page.locator("#aiModelSelect")
        selector.wait_for(state="visible")
        self.assertEqual(page.locator("#aiModel").input_value(), configured_model)
        self.assertTrue(page.locator("#clearAI").is_visible())

        page.locator("#fetchModelsBtn").click()
        page.locator("#aiModelSelect:not([disabled])").wait_for()
        self.assertEqual(len(model_requests), 1)
        self.assertEqual(selector.locator("option").count(), 60)
        self.assertEqual(selector.input_value(), "")
        self.assertEqual(selector.evaluate("element => element.selectedIndex"), 0)
        self.assertEqual(page.locator("#aiModel").input_value(), configured_model)
        self.assertEqual(config_mutations, [])
        unchanged = page.evaluate("""async () => (await (await fetch('/api/ai/config')).json())""")
        self.assertEqual(unchanged["model"], configured_model)
        self.assertTrue(unchanged["configured"])

        selector.select_option(value="catalog-model-02")
        self.assertEqual(page.locator("#aiModel").input_value(), "catalog-model-02")
        page.locator("#aiSettingsForm button[type=submit]").click()
        page.locator("#toastRoot .toast.success").filter(has_text="已保存").wait_for(state="visible")
        saved = page.evaluate("""async () => (await (await fetch('/api/ai/config')).json())""")
        self.assertEqual(saved["model"], "catalog-model-02")
        self.assertEqual(config_mutations, ["POST"])
        page.close()

    def test_toolbox_sends_between_desktop_and_mobile_devices(self):
        sender = self._page()
        sender.locator("#toolboxNav").click()
        sender.locator(".toolbox-category-card").wait_for(state="visible")
        sender.locator('[data-action="open-device"]').click()
        sender.locator("#toolboxTextForm").wait_for(state="visible")

        receiver = self._page(mobile=True)
        receiver.locator("#topToolbox").click()
        receiver.locator(".toolbox-category-card").wait_for(state="visible")
        receiver.locator('[data-action="open-device"]').click()
        receiver.locator("#toolboxTextForm").wait_for(state="visible")
        sender.locator('[data-action="refresh"]').first.click()
        sender.locator('[data-recipient]').nth(1).wait_for(state="visible")
        sender.locator("#toolboxAllDevices").check()
        sender.locator("#toolboxText").fill("跨设备 UI 测试消息")
        sender.locator('#toolboxTextForm button[type="submit"]').click()
        sender.locator(".toolbox-item-card").wait_for(state="visible")

        receiver.locator('[data-tab="inbox"]').click()
        receiver.locator('[data-action="refresh"]').last.click()
        receiver.locator(".toolbox-item-card").filter(has_text="跨设备 UI 测试消息").wait_for(state="visible")
        self.assertEqual(receiver.evaluate("document.documentElement.scrollWidth"), receiver.evaluate("document.documentElement.clientWidth"))
        self.assertTrue(receiver.locator(".toolbox-item-meta").filter(has_text="来自").count() > 0)
        receiver.close()
        sender.close()

    def test_identity_icon_picker_and_sidebar_drag_order_persist(self):
        page = self._page()
        identities = self._data(page)["identities"]
        self.assertGreaterEqual(len(identities), 2)
        target = identities[0]
        page.locator(f'[data-identity-route="{target["id"]}"]').click()
        page.locator("#editIdentityBtn").click()
        page.locator("#identityIconPicker [data-icon=book]").click()
        page.locator("#identityForm button[type=submit]").click()
        page.locator("#identityForm").wait_for(state="detached")
        updated = next(item for item in self._data(page)["identities"] if item["id"] == target["id"])
        self.assertEqual(updated["icon"], "book")
        self.assertIn("M16 12v4", page.locator(f'[data-identity-route="{target["id"]}"] .identity-mini-icon').inner_html())

        second_id = identities[1]["id"]
        with page.expect_response(lambda response: response.url.endswith("/api/settings") and response.request.method == "PUT") as saved:
            page.evaluate("""() => {
              const nav = document.querySelector('#identityNav');
              const items = [...nav.querySelectorAll('.identity-nav-item')];
              const source = items[1], target = items[0];
              const rect = target.getBoundingClientRect();
              const dataTransfer = new DataTransfer();
              source.dispatchEvent(new DragEvent('dragstart', {bubbles:true, cancelable:true, dataTransfer}));
              target.dispatchEvent(new DragEvent('dragover', {bubbles:true, cancelable:true, dataTransfer, clientY:rect.top + 1}));
              nav.dispatchEvent(new DragEvent('drop', {bubbles:true, cancelable:true, dataTransfer}));
              source.dispatchEvent(new DragEvent('dragend', {bubbles:true, dataTransfer}));
            }""")
        self.assertEqual(saved.value.status, 200)
        reordered = self._data(page)["identities"]
        self.assertEqual(reordered[0]["id"], second_id)
        self.assertEqual(page.locator('.identity-nav-item').first.get_attribute("data-identity-route"), str(second_id))
        page.reload(wait_until="domcontentloaded")
        page.wait_for_selector(".identity-nav-item")
        self.assertEqual(page.locator('.identity-nav-item').first.get_attribute("data-identity-route"), str(second_id))
        page.close()

    def test_identity_uploaded_icon_is_cropped_and_saved(self):
        page = self._page()
        target = self._data(page)["identities"][0]
        page.locator(f'[data-identity-route="{target["id"]}"]').click()
        page.locator("#editIdentityBtn").click()
        fixture_png = page.evaluate(
            """() => {
              const canvas = document.createElement('canvas');
              canvas.width = 400; canvas.height = 200;
              const context = canvas.getContext('2d');
              context.fillStyle = '#e1b36d'; context.fillRect(0, 0, 400, 200);
              context.fillStyle = '#171a29'; context.fillRect(170, 50, 60, 100);
              return canvas.toDataURL('image/png');
            }"""
        )
        png_bytes = base64.b64decode(fixture_png.split(",", 1)[1])
        page.locator("#identityIconUpload").set_input_files(
            {"name": "downloaded-too-large.png", "mimeType": "image/png", "buffer": png_bytes}
        )
        preview = page.locator(".identity-upload-visual img")
        preview.wait_for(state="visible")
        data_url = preview.get_attribute("src")
        self.assertTrue(data_url.startswith("data:image/"))
        dimensions = page.evaluate(
            """async (src) => {
              const image = new Image(); image.src = src; await image.decode();
              return [image.naturalWidth, image.naturalHeight];
            }""",
            data_url,
        )
        self.assertEqual(dimensions, [128, 128])
        self.assertLess(len(data_url), 512 * 1024)
        page.locator("#identityForm button[type=submit]").click()
        page.locator("#identityForm").wait_for(state="detached")
        updated = next(item for item in self._data(page)["identities"] if item["id"] == target["id"])
        self.assertEqual(updated["icon"], data_url)
        self.assertEqual(
            page.locator(f'[data-identity-route="{target["id"]}"] img.identity-uploaded-icon').count(), 1
        )
        page.close()

    def test_trading_brief_uses_live_quote_feed(self):
        page = self._page()
        result = page.evaluate(
            """async () => {
              const mod = (await import('/modules/trading-brief/module.js?v=live-test')).default;
              document.body.innerHTML = '<div id="tbTest"></div>';
              let quoteCalls = 0;
              const ctx = {
                settings: { refreshSec: 30 },
                escape: (value) => String(value ?? '').replace(/[&<>\"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[char])),
                api: async (path) => {
                  if (path.startsWith('/api/trading/quotes')) {
                    quoteCalls += 1;
                    return { items: [
                      { symbol: 'BTC', price: quoteCalls === 1 ? 100 : 120, d1: 1.5 },
                      { symbol: 'ETH', price: quoteCalls === 1 ? 10 : 12, d1: 2.5 },
                    ] };
                  }
                  return {
                    market: { data: [
                      { symbol: 'BTC', price: 90, d1: 1 },
                      { symbol: 'ETH', price: 9, d1: 2 },
                    ], age: 5 },
                    pulse: { data: { total_cap: 1000000000, total_d1: 1.2, btc_dominance: 50, fng: { value: 50, label: 'Neutral' } } },
                    rotation: { data: [] },
                  };
                },
              };
              const host = document.getElementById('tbTest');
              host.appendChild(mod.render(ctx));
              mod.mount(host, ctx);
              await new Promise((resolve) => setTimeout(resolve, 150));
              const price = host.querySelector('[data-tb-btc-price]');
              const first = price.dataset.text || price.textContent;
              const sub = host.querySelector('[data-tb-sub]').textContent;
              host.querySelector('[data-tb-refresh]').click();
              await new Promise((resolve) => setTimeout(resolve, 150));
              const second = price.dataset.text || price.textContent;
              mod.destroy();
              return { first, second, sub, quoteCalls };
            }"""
        )
        self.assertEqual(result["first"], "100.00")
        self.assertEqual(result["second"], "120.00")
        self.assertIn("实时", result["sub"])
        self.assertGreaterEqual(result["quoteCalls"], 2)
        page.close()


    def test_finance_history_chart_axes_tooltip_and_same_day_snapshot(self):
        page = self._page()
        result = page.evaluate(
            """async () => {
              const mod = (await import('/modules/finance-assets/module.js?v=history-test')).default;
              document.body.innerHTML = '<div id="faTest"></div>';
              const day = (offset) => {
                const value = new Date();
                value.setDate(value.getDate() + offset);
                const month = String(value.getMonth() + 1).padStart(2, '0');
                const date = String(value.getDate()).padStart(2, '0');
                return `${value.getFullYear()}-${month}-${date}`;
              };
              const today = day(0);
              const saved = {
                version: 3,
                onboarded: true,
                draftStep: 0,
                base: 'CNY',
                categories: [{ id: 'cash', label: '现金', tone: 0 }],
                accounts: [{ id: 'a1', name: '现金', type: 'cash', currency: 'CNY', amount: 12000, mode: 'cash' }],
                history: [
                  { date: day(-2), total: 10000, base: 'CNY' },
                  { date: day(-1), total: 11000, base: 'CNY' },
                  { date: today, total: 10500, base: 'CNY', updated_at: '2026-01-01T00:00:00.000Z' },
                ],
                plan: { monthly: 0, target: 0, targetDate: '', allocation: { cash: 100 } },
              };
              const writes = [];
              const ctx = {
                instance: { instance_id: 'fa-history-test' },
                dataUrl: '/api/finance-assets/test',
                toast: () => {},
                escape: (value) => String(value ?? '').replace(/[&<>\"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','\"':'&quot;',"'":'&#39;'}[char])),
                api: async (path, method = 'GET', body) => {
                  if (method === 'PUT') { writes.push(body.data); return { ok: true }; }
                  if (path === '/api/finance-assets/test') return { data: saved };
                  if (path.startsWith('/api/finance/rates')) return { ok: true, fiat: { CNY: 1 }, fetched_at: new Date().toISOString() };
                  return { ok: true };
                },
              };
              const host = document.getElementById('faTest');
              host.appendChild(mod.render(ctx));
              const cleanup = mod.mount(host, ctx);
              await new Promise((resolve) => setTimeout(resolve, 1100));
              const chart = host.querySelector('[data-fa-history-chart]');
              const labels = [...host.querySelectorAll('.fa-history-yaxis span')].map((node) => node.textContent.trim());
              const xLabels = [...host.querySelectorAll('.fa-history-xaxis span')].map((node) => node.textContent.trim());
              const active = host.querySelector('.fa-range button.is-active')?.textContent.trim();
              const summary = host.querySelector('.fa-history-summary-main')?.textContent.replace(/\s+/g, ' ').trim();
              const header = host.querySelector('[data-fa-panel-history] .fa-panel-head small')?.textContent.replace(/\s+/g, ' ').trim();
              const firstDate = day(-2);
              const firstXLabel = xLabels[0];
              const rect = chart.getBoundingClientRect();
              chart.dispatchEvent(new PointerEvent('pointermove', { bubbles: true, clientX: rect.left + rect.width * 0.55, clientY: rect.top + rect.height * 0.5 }));
              const tip = host.querySelector('[data-fa-history-tip]');
              const tipVisible = !tip.hidden && tip.textContent.trim().length > 0;
              const rangeButton = host.querySelector('[data-action="history-range"][data-days="7"]');
              rangeButton.click();
              const activeAfter = host.querySelector('.fa-range button.is-active')?.textContent.trim();
              const chartAfter = host.querySelector('[data-fa-history-chart]');
              chartAfter.focus();
              chartAfter.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
              const keyboardTip = host.querySelector('[data-fa-history-tip]');
              const keyboardTipVisible = !keyboardTip.hidden && keyboardTip.textContent.trim().length > 0;
              const stored = window.localStorage.getItem('fa-history-days-v1:fa-history-test');
              const latest = writes[writes.length - 1];
              const todayPoints = latest ? latest.history.filter((point) => point.date === today) : [];
              cleanup();
              return {
                labels, xLabels, active, activeAfter, stored, summary, tipVisible, header, firstDate, firstXLabel,
                hasChart: Boolean(chart), keyboardTipVisible, writes: writes.length,
                todayTotal: todayPoints[0]?.total, todayPoints: todayPoints.length,
              };
            }"""
        )
        self.assertTrue(result["hasChart"])
        self.assertGreaterEqual(len(result["labels"]), 2)
        self.assertGreaterEqual(len(result["xLabels"]), 3)
        self.assertEqual(len(set(result["xLabels"])), len(result["xLabels"]))
        self.assertEqual(result["active"], "30 天")
        self.assertEqual(result["firstXLabel"], result["firstDate"][5:].replace("-", "/"))
        self.assertIn(f"自 {result['firstDate']} 起", result["header"])
        self.assertEqual(result["activeAfter"], "7 天")
        self.assertEqual(result["stored"], "7")
        self.assertIn("12,000", result["summary"])
        self.assertTrue(result["tipVisible"])
        self.assertTrue(result["keyboardTipVisible"])
        self.assertGreaterEqual(result["writes"], 1)
        self.assertEqual(result["todayPoints"], 1)
        self.assertEqual(result["todayTotal"], 12000)
        page.close()

    def test_finance_history_attribution_reports_new_and_changed_accounts(self):
        page = self._page()
        result = page.evaluate(
            """async () => {
              const mod = (await import('/modules/finance-assets/module.js?v=attribution-test')).default;
              document.body.innerHTML = '<div id="faAttrTest"></div>';
              const day = (offset) => {
                const value = new Date();
                value.setDate(value.getDate() + offset);
                const month = String(value.getMonth() + 1).padStart(2, '0');
                const date = String(value.getDate()).padStart(2, '0');
                return `${value.getFullYear()}-${month}-${date}`;
              };
              const today = day(0);
              const saved = {
                version: 3,
                onboarded: true,
                draftStep: 0,
                base: 'CNY',
                categories: [{ id: 'cash', label: '现金', tone: 0 }],
                accounts: [
                  { id: 'a1', name: '现金', type: 'cash', currency: 'CNY', amount: 8000, mode: 'cash' },
                  { id: 'a2', name: '新资产', type: 'cash', currency: 'CNY', amount: 5000, mode: 'cash' },
                ],
                history: [
                  { date: day(-1), total: 10000, base: 'CNY', accounts: [{ id: 'a1', name: '现金', value: 10000 }], accounts_complete: true },
                  { date: today, total: 13000, base: 'CNY', updated_at: '2026-01-01T00:00:00.000Z', accounts: [{ id: 'a1', name: '现金', value: 13000 }], accounts_complete: true },
                ],
                plan: { monthly: 0, target: 0, targetDate: '', allocation: { cash: 100 } },
              };
              const writes = [];
              const ctx = {
                instance: { instance_id: 'fa-attribution-test' },
                dataUrl: '/api/finance-assets/test',
                toast: () => {},
                escape: (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char])),
                api: async (path, method = 'GET', body) => {
                  if (method === 'PUT') { writes.push(body.data); return { ok: true }; }
                  if (path === '/api/finance-assets/test') return { data: saved };
                  if (path.startsWith('/api/finance/rates')) return { ok: true, fiat: { CNY: 1 }, fetched_at: new Date().toISOString() };
                  return { ok: true };
                },
              };
              const host = document.getElementById('faAttrTest');
              host.appendChild(mod.render(ctx));
              const cleanup = mod.mount(host, ctx);
              await new Promise((resolve) => setTimeout(resolve, 1100));
              const chart = host.querySelector('[data-fa-history-chart]');
              chart.focus();
              chart.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true }));
              const tip = host.querySelector('[data-fa-history-tip]');
              const rows = [...tip.querySelectorAll('.fa-history-attribution-row')].map((row) => row.textContent.replace(/\s+/g, ' ').trim());
              const latest = writes[writes.length - 1];
              const todayPoint = latest?.history.find((point) => point.date === today);
              cleanup();
              return {
                text: tip.textContent.replace(/\s+/g, ' ').trim(),
                hidden: tip.hidden,
                rows,
                todayTotal: todayPoint?.total,
                todayAccounts: todayPoint?.accounts || [],
                complete: todayPoint?.accounts_complete,
              };
            }"""
        )
        self.assertFalse(result["hidden"])
        self.assertIn("较上一天明细", result["text"])
        self.assertEqual(result["todayTotal"], 13000)
        self.assertTrue(result["complete"])
        self.assertEqual(len(result["todayAccounts"]), 2)
        self.assertEqual(len(result["rows"]), 2)
        self.assertIn("新资产", result["text"])
        self.assertIn("新增", result["text"])
        self.assertIn("5,000", result["text"])
        self.assertIn("现金", result["text"])
        self.assertIn("2,000", result["text"])
        self.assertIn("-", result["text"])
        page.close()


if __name__ == "__main__":
    unittest.main(verbosity=2)
