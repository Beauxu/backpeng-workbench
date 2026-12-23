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
        cls.tmpdir = tempfile.mkdtemp(prefix="wb-study-browser-")
        cls.tmp = tempfile.TemporaryDirectory(dir=cls.tmpdir)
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
          }, {
            external_id: 'ui2', question_type: 'short_answer', stem: '说说你为什么学习。',
            answer: '自学', explanation: '开放题', tags: ['语文'],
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
        # 「指定题目 ID」已换成题库选题器：点开数选，确认后写入隐藏字段
        form.locator('[data-act="pick-questions"]').first.click()
        page.wait_for_selector('.st-pick-row', timeout=10000)
        form.locator('[data-act="pick-questions"]').first.wait_for(state="visible")
        page.locator(f'.st-pick input[data-qid="{seeded["qid"]}"]').check()
        page.locator('[data-pick-ok]').click()
        page.wait_for_selector('.st-pick', state="detached")
        self.assertEqual(form.locator('[data-sec="question_ids"]').first.input_value(), str(seeded["qid"]))
        self.assertIn(f"#{seeded['qid']}", form.locator('[data-picked-ids]').first.inner_text())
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
        # 按「数学」标签练习，避开简答题，保证第一题是选择题
        page.locator('[data-form="practice-config"] select[name="scope"]').select_option("tag")
        page.wait_for_timeout(200)
        page.locator('[data-form="practice-config"] select[name="tag"]').select_option("数学")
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
        # 考试逐题存服务端：作答后自动保存，且不泄露判分/答案；交卷后才给成绩
        page.wait_for_timeout(1500)
        active = page.evaluate("""async () => {
          const list = await fetch('/api/plugins/study/v1/attempts?identity_id=1&kind=exam&limit=5').then((r) => r.json());
          const act = (list.items || []).find((a) => a.status === 'active');
          if (!act) return null;
          const detail = await fetch('/api/plugins/study/v1/attempts/' + act.id).then((r) => r.json());
          return detail.attempt;
        }""")
        self.assertIsNotNone(active, "考试进行中应能在服务端找到进行中的记录（逐题保存后）")
        answered = [it for it in active["items"] if it.get("answer")]
        self.assertTrue(answered, "作答应在服务端被记录")
        for it in active["items"]:
            self.assertIsNone(it.get("correct"), "考试进行中不应回传判分")
            self.assertNotIn("solution", it, "考试进行中不应回传答案")
        self.assertIn("已保存", se.locator("[data-saved-hint]").inner_text())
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

        # 卡片编辑与卡组改名
        sm.locator('[data-act="edit-card"]').first.click()
        page.wait_for_selector('[data-form="card"]')
        self.assertIn("编辑卡片", page.locator('.st-modal h3').first.inner_text())
        page.locator('[data-form="card"] textarea[name="back"]').fill('4（已修改）')
        page.locator('[data-form="card"] button[type="submit"]').click()
        page.wait_for_selector('[data-form="card"]', state="detached")
        page.wait_for_timeout(600)
        self.assertIn("已修改", sm.inner_text())
        sm.locator('[data-act="rename-deck"]').first.click()
        page.wait_for_selector('[data-form="deck-rename"]')
        page.locator('[data-form="deck-rename"] [name="name"]').fill('改名后的卡组')
        page.locator('[data-form="deck-rename"] button[type="submit"]').click()
        page.wait_for_selector('[data-form="deck-rename"]', state="detached")
        page.wait_for_timeout(600)
        self.assertIn("改名后的卡组", sm.inner_text())
        self.assertTrue(any("交卷" in msg for msg in dialogs))

        # 撤销上次评分：接口可用且把卡片放回待复习
        undo = page.evaluate("""async () => {
          const api = (path, method, body) => fetch('/api/plugins/study/v1' + path, {
            method, headers: { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
          }).then((r) => r.json());
          const deck = await api('/decks', 'POST', { identity_id: 1, name: '撤销卡组' });
          const add = await api('/cards', 'POST', { identity_id: 1, deck_id: deck.deck.id, front: '撤销测试', back: '答案' });
          const queue = await api('/review/queue?identity_id=1&deck_id=' + deck.deck.id + '&limit=5');
          const card = queue.cards[0];
          await api('/reviews', 'POST', { identity_id: 1, card_id: card.id, rating: 'good', duration_ms: 1200 });
          const afterRate = await api('/decks?identity_id=1');
          const undoRes = await api('/reviews/undo', 'POST', { identity_id: 1, card_id: card.id });
          const afterUndo = await api('/decks?identity_id=1');
          const d1 = (afterRate.items || []).find((d) => d.id === deck.deck.id);
          const d2 = (afterUndo.items || []).find((d) => d.id === deck.deck.id);
          return { dueAfterRate: d1?.due_count, dueAfterUndo: d2?.due_count, undoOk: undoRes.ok, cardId: add.card.id };
        }""")
        self.assertTrue(undo["undoOk"], "撤销评分接口应成功")
        self.assertEqual(undo["dueAfterRate"], 0)
        self.assertEqual(undo["dueAfterUndo"], 1, "撤销后卡片应回到待复习")

        # 导出：三模块导出按钮触发下载（先把刷题切回题库列表）
        if sp.locator('[data-act="result-bank"]').count():
            sp.locator('[data-act="result-bank"]').first.click()
            page.wait_for_selector('[data-act="export-data"]', timeout=10000)
        with page.expect_download() as download_info:
            sp.locator('[data-act="export-data"]').first.click()
        download = download_info.value
        self.assertTrue(download.suggested_filename.startswith("study-export-"))
        export_path = download.path()
        import json as _json
        self.assertIn("questions", _json.load(open(export_path, encoding="utf-8")))

        # 手机宽度下三张卡片不横向溢出
        page.set_viewport_size({"width": 390, "height": 844})
        page.wait_for_timeout(600)
        widths = page.evaluate("""() => Array.from(document.querySelectorAll('.sp-root,.se-root,.sm-root'))
          .map((el) => ({cw: el.clientWidth, sw: el.scrollWidth}))""")
        for width in widths:
            self.assertLessEqual(width["sw"], width["cw"] + 1)
        self.assertEqual(errors, [])
        self.assertEqual(csp_errors, [])


    def test_study_self_grade_and_picker(self):
        """主观题自评（练习+考试）与考试模板题库选题器搜索。"""
        context = self.browser.new_context(viewport={"width": 1400, "height": 1000}, accept_downloads=True)
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda dialog: dialog.accept())
        self.login(page)
        # 已由上一个用例加入三张卡片；这里只补一道简答题
        seeded = page.evaluate("""async () => {
          const api = (path, method, body) => fetch('/api/plugins/study/v1' + path, {
            method, headers: { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
          }).then((r) => r.json());
          const q = await api('/questions/batch', 'POST', { identity_id: 1, items: [{
            external_id: 'ui-sa', question_type: 'short_answer', stem: '请谈谈你的学习方法。',
            answer: {'reference': '先做题再看解析'}, explanation: '开放题，无标准答案', tags: ['语文'],
          }] });
          return { qid: q.results[0].id };
        }""")
        page.locator("text=学习者").first.click()
        page.wait_for_selector(".sp-root", timeout=15000)
        page.wait_for_timeout(800)
        sp = page.locator(".sp-root")

        # 练习主观题 → 待自评 → 自评给分
        sp.locator('[data-act="open-practice-config"]').first.click()
        page.wait_for_selector('[data-form="practice-config"]')
        page.locator('[data-form="practice-config"] select[name="scope"]').select_option("tag")
        page.wait_for_timeout(200)
        page.locator('[data-form="practice-config"] select[name="tag"]').select_option("语文")
        page.locator('[data-form="practice-config"] button[type="submit"]').click()
        page.wait_for_selector("[data-practice-item]", timeout=10000)
        # 主观题作答 → 判为待自评，再过自评给分
        sp.locator(".st-textarea").first.fill("另一种回答")
        sp.locator('[data-act="practice-answer"]').click()
        page.wait_for_selector('.st-feedback', timeout=10000)
        self.assertIn("待自评", sp.locator(".st-feedback").inner_text())
        sp.locator('[data-grade-input]').fill("1")
        sp.locator('[data-act="self-grade"]').click()
        page.wait_for_timeout(600)
        fb_text = sp.locator(".st-feedback").inner_text()
        self.assertNotIn("待自评", fb_text)
        self.assertIn("分", fb_text)
        # 结束练习
        sp.locator('[data-act="practice-stop"]').click()
        page.wait_for_selector("text=练习结果", timeout=10000)

        # 考试模板选题器：搜索过滤
        se = page.locator(".se-root")
        se.locator('[data-act="new-template"]').first.click()
        page.wait_for_selector('[data-form="template"]')
        form = page.locator('[data-form="template"]')
        form.locator('[data-act="pick-questions"]').first.click()
        page.wait_for_selector('.st-pick-row', timeout=10000)
        before = page.locator('.st-pick-row').count()
        page.locator('[data-pick-search]').fill("学习方法")
        page.wait_for_timeout(300)
        after = page.locator('.st-pick-row').count()
        self.assertLessEqual(after, before)
        self.assertGreaterEqual(after, 1)
        page.locator(f'.st-pick input[data-qid="{seeded["qid"]}"]').check()
        page.locator('[data-pick-ok]').click()
        page.wait_for_selector('.st-pick', state="detached")
        form.locator('[name="title"]').fill("简答小测")
        form.locator('[name="duration_minutes"]').fill("15")
        # 该分节已选题目；直接把每题分值保持默认
        form.locator('button[type="submit"]').click()
        page.wait_for_selector('[data-form="template"]', state="detached")
        page.wait_for_timeout(400)
        self.assertIn("简答小测", se.inner_text())

        # 考试主观题 → 交卷 → 待自评 → 自评
        se.locator('[data-act="reload-templates"]').click()
        page.wait_for_timeout(400)
        se.locator('.st-row', has_text="简答小测").locator('[data-act="start-template"]').click()
        page.wait_for_selector("[data-exam-timer]", timeout=10000)
        se.locator(".st-textarea").first.fill("刷题并复盘")
        page.wait_for_timeout(1200)
        se.locator('[data-act="exam-submit"]').click()
        page.wait_for_selector("text=考试结果", timeout=10000)
        page.wait_for_selector('[data-act="self-grade"]', timeout=10000)
        se.locator('[data-grade-input]').fill("2")
        se.locator('[data-act="self-grade"]').click()
        page.wait_for_timeout(600)
        self.assertNotEqual("待自评", se.locator('.st-chip.warn').first.inner_text() if se.locator('.st-chip.warn').count() else "")
        self.assertEqual(errors, [])


    def test_study_card_type_form_and_tag_suggest(self):
        """卡片弹窗按类型切换字段、标签输入实时联想。"""
        context = self.browser.new_context(viewport={"width": 1400, "height": 1000})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("dialog", lambda dialog: dialog.accept())
        self.login(page)
        # 准备一个带卡片的卡组和两个已有标签；若画布还没挂三个学习模块则一并挂上
        ids = page.evaluate("""async () => {
          const canvas = await fetch('/api/canvases/identity:1').then((r) => r.json());
          const layout = canvas.layout;
          const have = new Set(layout.instances.map((item) => item.type_id));
          let y = 50, my = 100;
          for (const [instanceId, typeId] of [['w_study_practice', 'identity.study-practice'], ['w_study_exam', 'identity.study-exam'], ['w_study_memorize', 'identity.study-memorize']]) {
            if (!have.has(typeId)) {
              layout.instances.push({ instance_id: instanceId, type_id: typeId, config: { settings: {} },
                desktop: { x: 1, y, w: 24, h: 30, z: 0 }, mobile: { x: 1, y: my, w: 24, h: 30, z: 0 } });
            }
            y += 32; my += 32;
          }
          const putRes = await fetch('/api/canvases/identity:1', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layout }) });
          if (!putRes.ok) return { error: await putRes.text() };
          const api = (path, method, body) => fetch('/api/plugins/study/v1' + path, {
            method, headers: { 'Content-Type': 'application/json' },
            body: body === undefined ? undefined : JSON.stringify(body),
          }).then((r) => r.json());
          const deck = await api('/decks', 'POST', { identity_id: 1, name: '类型测试组' });
          await api('/cards', 'POST', { identity_id: 1, deck_id: deck.deck.id, front: '旧卡', back: '旧答案' });
          await api('/questions/batch', 'POST', { identity_id: 1, items: [
            { external_id: 'tag-1', question_type: 'single_choice', stem: '标签题1', options: ['a','b'], answer: 'A', tags: ['高等数学'] },
            { external_id: 'tag-2', question_type: 'single_choice', stem: '标签题2', options: ['a','b'], answer: 'A', tags: ['高中物理'] },
          ] });
          return deck.deck.id;
        }""")
        self.assertFalse(isinstance(ids, dict), ids)
        page.locator("text=学习者").first.click()
        page.wait_for_selector(".sm-root", timeout=15000)
        page.wait_for_timeout(1200)
        sm = page.locator(".sm-root")
        # 进入卡组 → 编辑卡片 → 三个类型卡片都在、默认 qa 时选项区隐藏
        sm.locator(f'[data-act="open-deck"][data-id="{ids}"]').click()
        page.wait_for_selector('[data-act="edit-card"]', timeout=10000)
        sm.locator('[data-act="edit-card"]').first.click()
        page.wait_for_selector('[data-form="card"]')
        self.assertEqual(page.locator('[data-type-card]').count(), 3)
        self.assertTrue(page.locator('[data-form="card"] [data-choice-only]').is_hidden())
        page.locator('[data-type-card="choice"]').click()
        page.wait_for_timeout(200)
        self.assertTrue(page.locator('[data-form="card"] [data-choice-only]').is_visible())
        page.locator('[data-form="card"] textarea[name="options"]').fill("A. 选项一\nB. 选项二")
        page.wait_for_timeout(150)
        self.assertIn("已识别 2 个选项", page.locator('[data-options-preview]').inner_text())
        page.locator('[data-form="card"] [data-st-modal-close]').last.click()
        page.wait_for_selector('[data-form="card"]', state="detached")

        # 刷题：新建题目，标签输入「高」→ 实时出现「高等数学 / 高中物理」→ 选其一填入
        sp = page.locator(".sp-root")
        sp.locator('[data-act="new-question"]').first.click()
        page.wait_for_selector('[data-form="question"]')
        tag_input = page.locator('[data-form="question"] [data-tag-input]')
        tag_input.fill("高")
        page.wait_for_timeout(250)
        options_text = page.locator('[data-form="question"] [data-tag-list]').inner_text()
        self.assertIn("高等数学", options_text)
        self.assertIn("高中物理", options_text)
        page.locator('[data-form="question"] [data-tag-option]', has_text="高等数学").click()
        self.assertEqual(tag_input.input_value(), "高等数学")
        self.assertTrue(page.locator('[data-form="question"] [data-tag-list]').is_hidden())
        self.assertEqual(errors, [])


if __name__ == "__main__":
    unittest.main()
