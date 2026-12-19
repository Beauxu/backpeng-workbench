"""浏览器验收：学习三张卡片在身份页真实渲染，练习/考试/背记主流程可走通且无横向溢出。"""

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


class StudyBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="wb-study-browser-")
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

    def test_study_cards_full_flow(self):
        context = self.browser.new_context(viewport={"width": 1400, "height": 1000})
        page = context.new_page()
        errors = []
        csp_errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: csp_errors.append(msg.text) if msg.type == "error" and "Content Security Policy" in msg.text else None)
        dialogs = []
        page.on("dialog", lambda dialog: (dialogs.append(dialog.message), dialog.accept()))
        self.login(page)

        seeded = page.evaluate("""async () => {
          const json = (r) => r.json();
          const canvas = await fetch('/api/canvases/identity:1').then(json);
          const layout = canvas.layout;
          const have = new Set(layout.instances.map((item) => item.type_id));
          const defs = [
            ['w_study_practice', 'identity.study-practice'],
            ['w_study_exam', 'identity.study-exam'],
            ['w_study_memorize', 'identity.study-memorize'],
          ];
          let y = 50, my = 100;
          for (const [instanceId, typeId] of defs) {
            if (!have.has(typeId)) {
              layout.instances.push({
                instance_id: instanceId, type_id: typeId, config: { settings: {} },
                desktop: { x: 1, y, w: 24, h: 30, z: 0 },
                mobile: { x: 1, y: my, w: 24, h: 30, z: 0 },
              });
            }
            y += 32; my += 32;
          }
          const put = await fetch('/api/canvases/identity:1', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layout }),
          });
          if (!put.ok) return { error: await put.text() };
          const api = (path, method, body) => fetch('/api/plugins/study/v1' + path, {
            method, headers: { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
          });
          const q = await api('/questions/batch', 'POST', { identity_id: 1, items: [{
            external_id: 'ui1', question_type: 'single_choice', stem: '1+1=?',
            options: ['1', '2', '3'], answer: 'B', explanation: '算术', tags: ['数学'],
          }] }).then(json);
          const qid = q.results[0].id;
          const tpl = await api('/exam-templates', 'POST', { identity_id: 1, title: 'UI小测',
            spec: { duration_minutes: 20, sections: [{ title: '数学', question_ids: [qid], score_per: 10 }] } }).then(json);
          const deck = await api('/decks', 'POST', { identity_id: 1, name: 'UI卡组' }).then(json);
          await api('/cards/batch', 'POST', { identity_id: 1, items: [
            { deck_id: deck.deck.id, front: '2+2=?', back: '4' },
          ] }).then(json);
          return { qid, template: tpl.template?.id, deck: deck.deck?.id };
        }""")
        self.assertNotIn("error", seeded)

        page.locator("text=学习者").first.click()
        page.wait_for_selector(".sp-root", timeout=15000)
        page.wait_for_selector(".se-root", timeout=15000)
        page.wait_for_selector(".sm-root", timeout=15000)
        page.wait_for_timeout(1200)

        # 三个模块标题与卡片名一致，弹窗底部「取消」可关闭
        sp = page.locator(".sp-root")
        se = page.locator(".se-root")
        sm = page.locator(".sm-root")
        self.assertEqual(sp.locator("h2").first.inner_text(), "刷题")
        self.assertEqual(se.locator("h2").first.inner_text(), "模拟考试")
        self.assertEqual(sm.locator("h2").first.inner_text(), "背记卡片")

        sp.locator('[data-act="open-practice-config"]').first.click()
        page.wait_for_selector('[data-form="practice-config"]')
        page.locator('[data-form="practice-config"] [data-st-modal-close]').last.click()
        page.wait_for_selector('[data-form="practice-config"]', state="detached")

        se.locator('[data-act="new-template"]').first.click()
        page.wait_for_selector('[data-form="template"]')
        hint = page.locator('[data-form="template"] .st-hint')
        self.assertTrue(hint.is_visible())
        self.assertIn("指定题目 ID", hint.inner_text())
        overflow = hint.evaluate("el => ({sw: el.scrollWidth, cw: el.clientWidth})")
        self.assertLessEqual(overflow["sw"], overflow["cw"] + 1)
        page.locator('[data-form="template"] [data-st-modal-close]').last.click()
        page.wait_for_selector('[data-form="template"]', state="detached")

        # 通过界面真正新建考试模板（含添加/移除分节）
        se.locator('[data-act="new-template"]').first.click()
        page.wait_for_selector('[data-form="template"]')
        form = page.locator('[data-form="template"]')
        form.locator('[name="title"]').fill("界面模板")
        form.locator('[data-sec="question_ids"]').first.fill(str(seeded["qid"]))
        self.assertEqual(form.locator("[data-section]").count(), 1)
        form.locator('[data-act="add-section"]').click()
        self.assertEqual(form.locator("[data-section]").count(), 2)
        layout = form.evaluate("""() => {
          const rect = (el) => el.getBoundingClientRect();
          const sections = [...document.querySelectorAll('[data-section]')].map(rect);
          const hint = rect(document.querySelector('[data-form="template"] .st-hint'));
          const actions = rect(document.querySelector('[data-form="template"] .st-modal-actions'));
          const body = document.querySelector('.st-modal-body');
          return {
            sections, hintTop: hint.top, hintBottom: hint.bottom,
            actionsTop: actions.top, actionsBottom: actions.bottom,
            bodyScrollHeight: body.scrollHeight, bodyClientHeight: body.clientHeight,
            bodyOverflow: getComputedStyle(body).overflowY,
          };
        }""")
        self.assertGreaterEqual(layout["hintTop"], layout["sections"][1]["bottom"] - 1)
        self.assertGreaterEqual(layout["actionsTop"], layout["hintBottom"] - 1)
        self.assertGreater(layout["bodyScrollHeight"], layout["bodyClientHeight"])
        self.assertEqual(layout["bodyOverflow"], "auto")
        form.locator('[data-act="remove-section"]').last.click()
        self.assertEqual(form.locator("[data-section]").count(), 1)
        form.locator('button[type="submit"]').click()
        page.wait_for_selector('[data-form="template"]', state="detached")
        page.wait_for_timeout(300)
        self.assertIn("界面模板", se.inner_text())

        sm.locator('[data-act="new-deck"]').first.click()
        page.wait_for_selector('[data-form="deck"]')
        page.locator('[data-form="deck"] [data-st-modal-close]').last.click()
        page.wait_for_selector('[data-form="deck"]', state="detached")

        # 练习：开始 → 选择 B → 提交 → 完成 → 结果页
        sp.locator('[data-act="open-practice-config"]').first.click()
        page.wait_for_selector('[data-form="practice-config"]')
        page.locator('[data-form="practice-config"] button[type="submit"]').click()
        page.wait_for_selector("[data-practice-item]", timeout=10000)
        sp.locator('input[type="radio"][value="B"]').check()
        sp.locator('[data-act="practice-answer"]').click()
        page.wait_for_selector(".st-feedback", timeout=10000)
        self.assertIn("回答正确", sp.locator(".st-feedback").inner_text())
        sp.locator('[data-act="practice-next"]').click()
        page.wait_for_selector("text=练习结果", timeout=10000)
        self.assertIn("得分", sp.locator(".st-stats").inner_text())

        # 考试：刷新模板 → 开考 → 选择 B → 交卷 → 结果页
        se.locator('[data-act="reload-templates"]').click()
        page.wait_for_timeout(500)
        se.locator('.st-row', has_text="UI小测").locator('[data-act="start-template"]').click()
        page.wait_for_selector("[data-exam-timer]", timeout=10000)
        se.locator('input[type="radio"][value="B"]').check()
        se.locator('[data-act="exam-submit"]').click()
        page.wait_for_selector("text=考试结果", timeout=10000)
        self.assertIn("10", se.locator(".st-stats").inner_text())

        # 背记：开始复习 → 显示答案 → 良好 → 完成
        sm.locator('[data-act="start-review"]').first.click()
        page.wait_for_selector('[data-act="flip"]', timeout=10000)
        sm.locator('[data-act="flip"]').click()
        page.wait_for_selector('[data-act="rate"][data-rating="good"]', timeout=10000)
        sm.locator('[data-act="rate"][data-rating="good"]').click()
        page.wait_for_selector("text=复习完成", timeout=10000)
        self.assertIn("已复习", sm.locator(".st-stats").inner_text())
        sm.locator('[data-act="review-back"]').first.click()
        page.wait_for_selector('[data-act="open-deck"]', timeout=10000)
        sm.locator('[data-act="open-deck"]').first.click()
        page.wait_for_selector('[data-act="add-card"]', timeout=10000)
        sm.locator('[data-act="add-card"]').first.click()
        page.wait_for_selector('[data-form="card"]')
        self.assertEqual(page.locator('[data-form="card"] textarea[name="options"]').count(), 1)
        page.locator('[data-form="card"] [data-st-modal-close]').last.click()
        page.wait_for_selector('[data-form="card"]', state="detached")
        self.assertTrue(any("交卷" in msg for msg in dialogs))

        # 手机宽度下三张卡片不横向溢出
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(600)
        widths = page.evaluate("""() => Array.from(document.querySelectorAll('.sp-root,.se-root,.sm-root'))
          .map((el) => ({cw: el.clientWidth, sw: el.scrollWidth}))""")
        for width in widths:
            self.assertLessEqual(width["sw"], width["cw"] + 1)
        self.assertEqual(errors, [])
        self.assertEqual(csp_errors, [])


if __name__ == "__main__":
    unittest.main()
