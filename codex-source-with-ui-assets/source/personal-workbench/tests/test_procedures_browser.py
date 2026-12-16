from __future__ import annotations

import json
import shutil
import sqlite3
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlparse

from services import procedures

ROOT = Path(__file__).resolve().parents[1]
MODULE_JS = ROOT / "modules" / "procedures" / "module.js"
MODULE_CSS = ROOT / "modules" / "procedures" / "module.css"


def _seed(db):
    category = procedures.create_category(db, {"name": "出入境"})["category"]
    payload = {
        "category_id": category["id"],
        "title": "办理护照",
        "summary": "带齐材料去窗口",
        "source_url": "",
        "steps": [
            {"id": "step-1", "title": "准备材料", "description": "身份证、照片",
             "materials": ["身份证"], "tips": [], "duration_minutes": 10, "next_id": "step-2", "branches": []},
            {"id": "step-2", "title": "现场办理", "description": "取号排队",
             "materials": [], "tips": [], "duration_minutes": 30, "next_id": "step-3", "branches": []},
            {"id": "step-3", "title": "领取结果", "description": "核对信息",
             "materials": [], "tips": [], "duration_minutes": 5, "next_id": "", "branches": []},
        ],
        "attachments": [],
        "change_note": "初稿",
    }
    return procedures.create_guide(db, payload)


class _Handler(BaseHTTPRequestHandler):
    db = None
    lock = None
    js = ""
    css = ""

    def log_message(self, *_a):
        pass

    def _send(self, status, body, ctype):
        data = body.encode() if isinstance(body, str) else body
        self.send_response(status)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _json(self, status, obj):
        self._send(status, json.dumps(obj, ensure_ascii=False), "application/json; charset=utf-8")

    def _call(self, fn, *args, status=200):
        try:
            with self.lock:
                payload = fn(self.db, *args)
        except procedures.ProcedureNotFound as exc:
            self._json(404, {"error": str(exc)}); return
        except procedures.ProcedureConflict as exc:
            self._json(409, {"error": str(exc)}); return
        except procedures.ProcedureValidationError as exc:
            self._json(400, {"error": str(exc)}); return
        except Exception as exc:  # noqa: BLE001
            self._json(500, {"error": str(exc)}); return
        self._json(status, payload)

    def _body(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            return json.loads(raw or b"{}")
        except ValueError:
            return {}

    def do_GET(self):  # noqa: N802
        path = urlparse(self.path).path
        if path == "/":
            self._send(200, _fixture(), "text/html; charset=utf-8"); return
        if path == "/modules/procedures/module.js":
            self._send(200, self.js, "text/javascript; charset=utf-8"); return
        if path == "/modules/procedures/module.css":
            self._send(200, self.css, "text/css; charset=utf-8"); return
        if path == "/back-tokens.css":
            self._send(200, (ROOT / "static" / "back-tokens.css").read_text(encoding="utf-8"), "text/css; charset=utf-8"); return
        if path == "/design-tokens.css":
            self._send(200, (ROOT / "static" / "design-tokens.css").read_text(encoding="utf-8"), "text/css; charset=utf-8"); return
        if path == "/api/procedures":
            self._call(procedures.list_library); return
        if path == "/api/procedure-runs":
            self._call(procedures.list_all_runs); return
        if path.startswith("/api/procedure-runs/"):
            self._call(procedures.get_run, path[len("/api/procedure-runs/"):].strip("/")); return
        if path.startswith("/api/procedures/"):
            parts = path[len("/api/procedures/"):].strip("/").split("/")
            if len(parts) == 1:
                self._call(procedures.get_guide, parts[0]); return
            if len(parts) == 2 and parts[1] == "runs":
                self._call(procedures.list_runs, parts[0]); return
            if len(parts) == 3 and parts[1] == "versions":
                self._call(procedures.get_version, parts[0], parts[2]); return
        self._json(404, {"error": "not found"})

    def do_POST(self):  # noqa: N802
        path = urlparse(self.path).path
        data = self._body()
        if path == "/api/procedures":
            self._call(procedures.create_guide, data, status=201); return
        if path == "/api/procedures/categories":
            self._call(procedures.create_category, data, status=201); return
        if path.startswith("/api/procedures/"):
            parts = path[len("/api/procedures/"):].strip("/").split("/")
            if len(parts) == 2 and parts[1] == "runs":
                self._call(procedures.start_run, parts[0], data); return
        self._json(404, {"error": "not found"})

    def do_PUT(self):  # noqa: N802
        path = urlparse(self.path).path
        data = self._body()
        if path.startswith("/api/procedure-runs/"):
            self._call(procedures.update_run, path[len("/api/procedure-runs/"):].strip("/"), data); return
        if path.startswith("/api/procedures/categories/"):
            self._call(procedures.update_category, path[len("/api/procedures/categories/"):].strip("/"), data); return
        if path.startswith("/api/procedures/"):
            parts = path[len("/api/procedures/"):].strip("/").split("/")
            if len(parts) == 1:
                self._call(procedures.update_guide, parts[0], data); return
        self._json(404, {"error": "not found"})

    def do_DELETE(self):  # noqa: N802
        path = urlparse(self.path).path
        if path.startswith("/api/procedures/categories/"):
            self._call(procedures.delete_category, path[len("/api/procedures/categories/"):].strip("/")); return
        if path.startswith("/api/procedures/"):
            self._call(procedures.archive_guide, path[len("/api/procedures/"):].strip("/")); return
        self._json(404, {"error": "not found"})


def _fixture():
    return """<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/design-tokens.css">
<link rel="stylesheet" href="/back-tokens.css">
<link rel="stylesheet" href="/modules/procedures/module.css">
<style>*{box-sizing:border-box}html,body{margin:0;background:#f6f3ee}#mainContent{max-width:1000px;margin:0 auto;padding:16px}.proc-page{width:100%}</style>
</head><body><main id="mainContent"></main><div id="toast-root"></div>
<script type="module">
window.__toasts=[];
try{
  const mod=await import('/modules/procedures/module.js');
  const ctx={toast:(m,t)=>window.__toasts.push([m,t])};
  const el=mod.default.render(ctx);
  document.querySelector('#mainContent').append(el);
  mod.default.mount(el,ctx);
  window.__mounted=true;
}catch(e){window.__mountError=String(e);console.error(e)}
</script></body></html>"""


class ProceduresBrowserTest(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        try:
            from playwright.sync_api import sync_playwright
        except ImportError as exc:
            raise unittest.SkipTest(f"Playwright unavailable: {exc}")
        cls._pw = sync_playwright().start()
        try:
            executable = shutil.which("chromium") or shutil.which("google-chrome")
            cls._browser = cls._pw.chromium.launch(headless=True, executable_path=executable)
        except Exception as exc:  # noqa: BLE001
            cls._pw.stop()
            raise unittest.SkipTest(f"Chromium unavailable: {exc}")

    @classmethod
    def tearDownClass(cls):
        if getattr(cls, "_browser", None):
            cls._browser.close()
        if getattr(cls, "_pw", None):
            cls._pw.stop()

    def setUp(self):
        self.db = sqlite3.connect(":memory:", check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.db.execute("PRAGMA foreign_keys=ON")
        procedures.ensure_schema(self.db)
        self.guide = _seed(self.db)
        self.lock = threading.Lock()
        _Handler.db = self.db
        _Handler.lock = self.lock
        _Handler.js = MODULE_JS.read_text(encoding="utf-8")
        _Handler.css = MODULE_CSS.read_text(encoding="utf-8")
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.page = self._browser.new_page(viewport={"width": 1100, "height": 900})
        self.page.goto(self.base + "/")
        self.page.wait_for_function("window.__mounted===true || window.__mountError", timeout=15000)
        err = self.page.evaluate("window.__mountError||null")
        self.assertIsNone(err, f"mount error: {err}")

    def tearDown(self):
        self.page.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        self.db.close()

    def _open_wizard(self):
        self.page.wait_for_selector("[data-guide-id]", timeout=10000)
        self.page.click("[data-guide-id]")
        self.page.wait_for_selector('[data-proc-action="start-run"]', timeout=10000)
        self.page.click('[data-proc-action="start-run"]')
        # a fresh run opens the overall-materials overview first
        self.page.wait_for_selector(".proc-wizard-overview", timeout=10000)
        self.page.click("[data-wizard-begin]")
        self.page.wait_for_selector(".proc-wizard-stage", timeout=10000)

    def test_mode_switch_round_trip(self):
        self._open_wizard()
        self.page.wait_for_selector('.proc-mode-switch [data-run-mode="wizard"].active')
        # wizard -> list
        self.page.click('.proc-mode-switch [data-run-mode="list"]')
        self.page.wait_for_selector(".proc-run-steps", timeout=10000)
        self.page.wait_for_selector('.proc-mode-switch [data-run-mode="list"].active')
        self.assertEqual(self.page.locator(".proc-wizard-stage").count(), 0)
        # list -> wizard (the bug: this used to be impossible)
        self.page.click('.proc-mode-switch [data-run-mode="wizard"]')
        self.page.wait_for_selector(".proc-wizard-stage", timeout=10000)
        self.page.wait_for_selector('.proc-mode-switch [data-run-mode="wizard"].active')

    def test_add_branch_during_wizard(self):
        self._open_wizard()
        self.page.wait_for_selector('[data-proc-action="wizard-add-branch"]', timeout=10000)
        self.page.click('[data-proc-action="wizard-add-branch"]')
        self.page.wait_for_selector("[data-wizard-branch-form]", timeout=10000)
        self.page.fill('[data-wizard-branch-form] [name="label"]', "只收现金")
        self.page.fill('[data-wizard-branch-form] [name="hint"]', "记得带零钱")
        self.page.select_option('[data-wizard-branch-form] [name="target_id"]', "__new__")
        self.page.wait_for_selector("[data-new-step-fields]:not([hidden])", timeout=10000)
        self.page.fill('[data-wizard-branch-form] [name="new_title"]', "去取现金")
        self.page.click("[data-wizard-branch-save]")
        # modal closes; step view now shows the branch as a tag + a choose-destination button
        self.page.wait_for_selector("[data-wizard-branch-form]", state="detached", timeout=15000)
        tag = self.page.locator(".proc-wizard-branch-tag", has_text="只收现金")
        tag.wait_for(timeout=10000)
        self.assertEqual(tag.count(), 1)
        # persisted: guide bumped to v2 and the run re-pointed to v2
        with self.lock:
            guide_row = self.db.execute("SELECT current_version_no FROM procedure_guides").fetchone()
            run_row = self.db.execute("SELECT version_no FROM procedure_runs").fetchone()
        self.assertEqual(guide_row["current_version_no"], 2)
        self.assertEqual(run_row["version_no"], 2)
        # clicking next opens the choice screen: normal flow vs branch flow
        self.page.click("[data-wizard-next]")
        self.page.wait_for_selector(".proc-wizard-choice", timeout=10000)
        self.assertEqual(self.page.locator(".proc-wizard-choice-opt.is-normal").count(), 1)
        branch_opt = self.page.locator(".proc-wizard-choice-opt.is-branch", has_text="只收现金")
        self.assertEqual(branch_opt.count(), 1)
        # choosing the branch jumps to the freshly created step
        branch_opt.click()
        self.page.wait_for_function(
            "document.querySelector('.proc-wizard-stage')?.innerText.includes('去取现金')",
            timeout=10000,
        )

    def test_mobile_no_horizontal_overflow(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self._open_wizard()
        self.page.wait_for_selector('[data-proc-action="wizard-add-branch"]', timeout=10000)
        overflow = self.page.evaluate(
            "()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth})"
        )
        self.assertLessEqual(overflow["sw"], overflow["cw"] + 1, f"wizard overflow: {overflow}")
        self.page.click('[data-proc-action="wizard-add-branch"]')
        self.page.wait_for_selector("[data-wizard-branch-form]", timeout=10000)
        self.page.select_option('[data-wizard-branch-form] [name="target_id"]', "__new__")
        self.page.wait_for_selector("[data-new-step-fields]:not([hidden])")
        modal_overflow = self.page.evaluate(
            "()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth})"
        )
        self.assertLessEqual(modal_overflow["sw"], modal_overflow["cw"] + 1, f"modal overflow: {modal_overflow}")

    def test_library_title_compact_and_no_samples(self):
        self.page.wait_for_selector(".proc-head h1", timeout=10000)
        size = self.page.evaluate("()=>getComputedStyle(document.querySelector('.proc-head h1')).fontSize")
        self.assertEqual(size, "18px")
        self.assertEqual(self.page.locator(".proc-head .proc-eyebrow").count(), 0)
        self.assertEqual(self.page.locator('[data-proc-action="seed-samples"]').count(), 0)
        self.assertNotIn("办事清单", self.page.locator(".proc-head").inner_text())

    def test_nested_category_tree_and_subtree_filter(self):
        with self.lock:
            root = procedures.create_category(self.db, {"name": "证件"})["category"]
            child = procedures.create_category(self.db, {"name": "护照", "parent_id": root["id"]})["category"]
            procedures.create_guide(self.db, {
                "category_id": child["id"], "title": "子分类事项", "summary": "",
                "source_url": "",
                "steps": [{"id": "s1", "title": "一步", "description": "", "materials": [],
                           "tips": [], "duration_minutes": 5, "next_id": "", "branches": []}],
                "attachments": [], "change_note": "初稿",
            })
        self.page.reload()
        self.page.wait_for_function("window.__mounted===true || window.__mountError", timeout=15000)
        self.assertIsNone(self.page.evaluate("window.__mountError||null"))
        self.page.wait_for_selector(".proc-cats", timeout=10000)
        child_btn = self.page.locator(".proc-cat", has_text="护照")
        self.assertEqual(child_btn.count(), 1)
        self.assertIn("--cat-depth:1", child_btn.get_attribute("style"))
        root_btn = self.page.locator(".proc-cat", has_text="证件")
        self.assertIn("--cat-depth:0", root_btn.get_attribute("style"))
        self.assertEqual(root_btn.locator("b").inner_text(), "1")
        root_btn.click()
        self.page.wait_for_selector("[data-guide-id]", timeout=10000)
        list_text = self.page.locator("[data-proc-list]").inner_text()
        self.assertIn("子分类事项", list_text)
        self.assertNotIn("办理护照", list_text)

    def test_category_manager_creates_nested(self):
        self.page.click('[data-proc-action="manage-categories"]')
        self.page.wait_for_selector("[data-cat-add]", timeout=10000)
        self.page.fill('[data-cat-add] input[name="name"]', "证件")
        self.page.click('[data-cat-add] button[type="submit"]')
        self.page.wait_for_selector('.proc-cat-manage-row input[value="证件"]', timeout=10000)
        self.page.fill('[data-cat-add] input[name="name"]', "护照")
        self.page.select_option('[data-cat-add] select[name="parent_id"]', label="证件")
        self.page.click('[data-cat-add] button[type="submit"]')
        self.page.wait_for_selector('.proc-cat-manage-row input[value="护照"]', timeout=10000)
        with self.lock:
            cats = {c["name"]: c for c in procedures.list_library(self.db)["categories"]}
        self.assertIn("证件", cats)
        self.assertIn("护照", cats)
        self.assertEqual(cats["护照"]["parent_id"], cats["证件"]["id"])
        # parent row delete is disabled because it has a child
        root_row = self.page.locator('.proc-cat-manage-row', has=self.page.locator('input[value="证件"]'))
        self.assertTrue(root_row.locator("[data-cat-delete]").is_disabled())
        self.page.click("[data-modal-close]")
        self.page.wait_for_selector(".proc-cats", timeout=10000)
        child_btn = self.page.locator(".proc-cat", has_text="护照")
        self.assertIn("--cat-depth:1", child_btn.get_attribute("style"))


    def test_wizard_overview_at_start(self):
        self.page.wait_for_selector("[data-guide-id]", timeout=10000)
        self.page.click("[data-guide-id]")
        self.page.wait_for_selector('[data-proc-action="start-run"]', timeout=10000)
        self.page.click('[data-proc-action="start-run"]')
        self.page.wait_for_selector(".proc-wizard-overview", timeout=10000)
        text = self.page.locator(".proc-wizard-overview").inner_text()
        self.assertIn("总体备齐", text)
        self.assertIn("身份证", text)
        self.page.click("[data-wizard-begin]")
        self.page.wait_for_selector(".proc-wizard-stage", timeout=10000)

    def test_two_party_materials_and_overall_summary(self):
        with self.lock:
            cat = procedures.create_category(self.db, {"name": "物业"})["category"]
            procedures.create_guide(self.db, {
                "category_id": cat["id"], "title": "装修备案", "summary": "", "source_url": "",
                "party_a": "物业管理处", "party_b": "业主",
                "steps": [
                    {"id": "s1", "title": "提交申请", "description": "", "materials": ["身份证"],
                     "materials_a": ["申请表"], "materials_b": ["房产证"], "tips": [],
                     "duration_minutes": 10, "next_id": "s2", "branches": []},
                    {"id": "s2", "title": "现场核验", "description": "", "materials": [],
                     "materials_a": ["盖章文件"], "materials_b": ["身份证"], "tips": [],
                     "duration_minutes": 20, "next_id": "", "branches": []},
                ],
                "attachments": [], "change_note": "初稿",
            })
        self.page.reload()
        self.page.wait_for_function("window.__mounted===true || window.__mountError", timeout=15000)
        self.assertIsNone(self.page.evaluate("window.__mountError||null"))
        self.page.locator("[data-guide-id]", has_text="装修备案").click()
        overall = self.page.locator(".proc-overall-materials")
        overall.wait_for(timeout=10000)
        text = overall.inner_text()
        for token in ["物业管理处", "业主", "申请表", "盖章文件", "房产证", "通用"]:
            self.assertIn(token, text)
        self.assertEqual(overall.locator(".proc-mat-group.is-a").count(), 1)
        self.assertEqual(overall.locator(".proc-mat-group.is-b").count(), 1)
        # per-step materials are grouped by party too
        self.assertGreaterEqual(self.page.locator(".proc-step .proc-mat-group").count(), 2)
        # editor exposes editable party labels + per-step party material fields
        self.page.click('[data-proc-action="edit-guide"]')
        self.page.wait_for_selector('[data-draft-field="party_a"]', timeout=10000)
        self.assertEqual(self.page.input_value('[data-draft-field="party_a"]'), "物业管理处")
        self.assertEqual(self.page.input_value('[data-draft-field="party_b"]'), "业主")
        self.assertEqual(self.page.locator('[data-field="materials_a"]').count(), 2)
        self.assertEqual(self.page.locator('[data-field="materials_b"]').count(), 2)

    def test_category_tree_plain_no_icons(self):
        with self.lock:
            root = procedures.create_category(self.db, {"name": "证件"})["category"]
            procedures.create_category(self.db, {"name": "护照", "parent_id": root["id"]})
        self.page.reload()
        self.page.wait_for_function("window.__mounted===true || window.__mountError", timeout=15000)
        self.assertIsNone(self.page.evaluate("window.__mountError||null"))
        self.page.wait_for_selector(".proc-cats", timeout=10000)
        self.assertEqual(self.page.locator(".proc-cat svg").count(), 0)
        child = self.page.locator(".proc-cat.is-child", has_text="护照")
        self.assertEqual(child.count(), 1)
        self.assertEqual(child.locator(".proc-cat-twig").count(), 1)
        root_btn = self.page.locator(".proc-cat.is-root", has_text="证件")
        self.assertEqual(root_btn.count(), 1)
        self.assertEqual(root_btn.locator(".proc-cat-twig").count(), 0)


    def test_no_run_history_surface(self):
        self.page.wait_for_selector("[data-guide-id]", timeout=10000)
        self.assertEqual(self.page.locator('[data-proc-action="open-runs"]').count(), 0)
        lib = self.page.locator(".proc-shell").inner_text()
        self.assertNotIn("次办理中", lib)
        self.assertNotIn("次已完成", lib)
        self.assertNotIn("办理记录", lib)
        self.page.click("[data-guide-id]")
        self.page.wait_for_selector(".proc-detail-page", timeout=10000)
        detail = self.page.locator(".proc-detail-page").inner_text()
        self.assertNotIn("最近办理", detail)
        self.assertEqual(self.page.locator('[data-proc-action="open-runs"]').count(), 0)

    def test_delete_guide_from_detail(self):
        self.page.wait_for_selector("[data-guide-id]", timeout=10000)
        self.page.click("[data-guide-id]")
        self.page.wait_for_selector('.proc-detail-top [data-proc-action="delete-guide"]', timeout=10000)
        self.page.click('.proc-detail-top [data-proc-action="delete-guide"]')
        self.page.wait_for_selector("[data-confirm-yes]", timeout=10000)
        self.page.click("[data-confirm-yes]")
        self.page.wait_for_selector(".proc-cats", timeout=10000)
        self.assertEqual(self.page.locator("[data-guide-id]").count(), 0)
        with self.lock:
            row = self.db.execute("SELECT status FROM procedure_guides").fetchone()
        self.assertEqual(row["status"], "archived")


if __name__ == "__main__":
    unittest.main()
