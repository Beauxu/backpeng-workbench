"""邮箱「一键已读」浏览器验收：有状态 fake IMAP + 真 mail service + mock API。
验证工具栏按钮 → POST mark-all-seen → 收件箱刷新为已读 → 未读角标清零；空未读提示；390px 无横向溢出。"""
from __future__ import annotations

import json
import shutil
import threading
import unittest
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from unittest import mock
from urllib.parse import urlparse, parse_qs

from services import mail

ROOT = Path(__file__).resolve().parents[1]
MODULE_JS = ROOT / "modules" / "mail" / "module.js"
MODULE_CSS = ROOT / "modules" / "mail" / "module.css"

ACCOUNT = {
    "id": 1, "name": "测试邮箱", "username": "me@example.com",
    "imap_host": "imap.example.com", "imap_port": 993,
    "smtp_host": "smtp.example.com", "smtp_port": 465,
}


def _make_state():
    state = {}
    for uid, subj in [(b"1", "第一封"), (b"2", "第二封"), (b"3", "第三封")]:
        raw = (f"From: A <a@example.com>\r\nSubject: {subj}\r\n"
               "Date: Wed, 02 Dec 2026 10:00:00 +0000\r\n\r\n").encode()
        state[uid] = {"seen": False, "raw": raw}
    return state


class StatefulFakeIMAP:
    """跨连接共享 seen 状态：SEARCH UNSEEN 只返回未读，STORE +FLAGS \\Seen 置已读。"""

    def __init__(self, state):
        self.state = state

    def select(self, name, readonly=False):
        return "OK", [b"1"]

    def uid(self, command, *args):
        if command == "search":
            criteria = args[-1]
            if criteria == "UNSEEN":
                uids = [u for u, v in self.state.items() if not v["seen"]]
            else:
                uids = list(self.state.keys())
            return "OK", [b" ".join(uids)]
        if command == "fetch":
            rows = []
            for u in args[0].split(b","):
                v = self.state.get(u)
                if not v:
                    continue
                flags = b"\\Seen" if v["seen"] else b""
                meta = (b"1 (UID " + u + b" FLAGS (" + flags +
                        b") BODY[HEADER.FIELDS (FROM SUBJECT DATE MESSAGE-ID)] {" +
                        str(len(v["raw"])).encode() + b"}\r\n")
                rows.append((meta, v["raw"]))
            return "OK", rows
        if command == "store":
            if "\\Seen" in args[2]:
                for u in args[0].split(b","):
                    if u in self.state:
                        self.state[u]["seen"] = True
            return "OK", [b"1"]
        return "OK", []

    def logout(self):
        return "BYE", [b"bye"]


class _Handler(BaseHTTPRequestHandler):
    state = None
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

    def _body(self):
        length = int(self.headers.get("Content-Length", "0"))
        raw = self.rfile.read(length) if length else b"{}"
        try:
            return json.loads(raw or b"{}")
        except ValueError:
            return {}

    def _inbox(self, query):
        limit = max(1, min(50, int((query.get("limit") or ["15"])[0])))
        force = str((query.get("refresh") or ["0"])[0]).lower() in ("1", "true", "yes")
        with self.lock:
            items = mail.fetch_inbox_cached(ACCOUNT, "pw", limit, force=force)
            for it in items:
                it["account_id"] = ACCOUNT["id"]
                it["account_name"] = ACCOUNT["name"]
        self._json(200, {"items": items, "failed": []})

    def do_GET(self):  # noqa: N802
        parsed = urlparse(self.path)
        path = parsed.path
        if path == "/":
            self._send(200, _fixture(), "text/html; charset=utf-8"); return
        if path == "/modules/mail/module.js":
            self._send(200, self.js, "text/javascript; charset=utf-8"); return
        if path == "/modules/mail/module.css":
            self._send(200, self.css, "text/css; charset=utf-8"); return
        if path == "/api/mail/accounts":
            self._json(200, {"accounts": [ACCOUNT]}); return
        if path == "/api/mail/inbox":
            self._inbox(parse_qs(parsed.query)); return
        if path == "/api/mail/translation-settings":
            self._json(200, {}); return
        self._json(404, {"error": "not found"})

    def do_POST(self):  # noqa: N802
        path = urlparse(self.path).path
        data = self._body()
        if path == "/api/mail/mark-all-seen":
            with self.lock:
                try:
                    marked = mail.mark_all_seen(ACCOUNT, "pw")
                    mail.invalidate_inbox_cache(ACCOUNT["id"])
                    self._json(200, {"ok": True, "marked": marked, "failed": []})
                except mail.MailError as exc:
                    self._json(502, {"error": str(exc)})
            return
        self._json(404, {"error": "not found"})


def _fixture():
    return """<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<link rel="stylesheet" href="/modules/mail/module.css">
<style>*{box-sizing:border-box}html,body{margin:0;background:#f6f3ee}#mainContent{max-width:1000px;margin:0 auto;padding:16px}</style>
</head><body><main id="mainContent"></main><div id="toast-root"></div>
<script type="module">
window.__toasts=[];
const esc=(v)=>String(v??'').replace(/[&<>"']/g,(c)=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
async function api(path,method='GET',body){
  const opt={method,headers:{'Content-Type':'application/json'}};
  if(body!==undefined)opt.body=JSON.stringify(body);
  const r=await fetch(path,opt);const d=await r.json();
  if(!r.ok)throw new Error(d.error||('HTTP '+r.status));return d;
}
try{
  const mod=await import('/modules/mail/module.js');
  const ctx={
    api, escape:esc, identity:{id:1},
    config:{label:'邮箱'}, settings:{title:'邮箱',limit:15},
    toast:(m,t)=>window.__toasts.push([m,t||'info']),
    icon:()=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="12" cy="12" r="9"/></svg>',
  };
  const el=mod.default.render(ctx);
  document.querySelector('#mainContent').append(el);
  mod.default.mount(el,ctx);
  window.__mounted=true;
}catch(e){window.__mountError=String(e);console.error(e)}
</script></body></html>"""


class MailMarkAllBrowserTest(unittest.TestCase):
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
        self.state = _make_state()
        self.lock = threading.Lock()
        _Handler.state = self.state
        _Handler.lock = self.lock
        _Handler.js = MODULE_JS.read_text(encoding="utf-8")
        _Handler.css = MODULE_CSS.read_text(encoding="utf-8")
        self._patch = mock.patch.object(mail, "_open_imap", side_effect=lambda a, p: StatefulFakeIMAP(self.state))
        self._patch.start()
        mail.invalidate_inbox_cache(ACCOUNT["id"])
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.thread = threading.Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.base = f"http://127.0.0.1:{self.server.server_address[1]}"
        self.page = self._browser.new_page(viewport={"width": 1100, "height": 900})
        self.page.goto(self.base + "/")
        self.page.wait_for_function("window.__mounted===true || window.__mountError", timeout=15000)
        err = self.page.evaluate("window.__mountError||null")
        self.assertIsNone(err, f"mount error: {err}")
        self.page.wait_for_selector(".mail-item", timeout=10000)

    def tearDown(self):
        self.page.close()
        self.server.shutdown()
        self.server.server_close()
        self.thread.join(timeout=5)
        self._patch.stop()
        mail.invalidate_inbox_cache(ACCOUNT["id"])

    def test_button_marks_all_read_and_clears_badge(self):
        self.assertEqual(self.page.locator(".mail-item.unread").count(), 3)
        btn = self.page.locator("[data-mail-mark-all]")
        self.assertEqual(btn.count(), 1)
        self.assertIn("一键已读", btn.inner_text())
        self.assertTrue(all(not v["seen"] for v in self.state.values()))
        btn.click()
        self.page.wait_for_function("window.__toasts.some(t=>t[0].includes('3 封'))", timeout=10000)
        self.page.wait_for_function("document.querySelectorAll('.mail-item.unread').length===0", timeout=10000)
        self.assertTrue(all(v["seen"] for v in self.state.values()))
        self.assertEqual(self.page.locator(".mail-badge").count(), 0)

    def test_second_click_reports_no_unread(self):
        self.page.click("[data-mail-mark-all]")
        self.page.wait_for_function("document.querySelectorAll('.mail-item.unread').length===0", timeout=10000)
        self.page.evaluate("window.__toasts=[]")
        self.page.click("[data-mail-mark-all]")
        self.page.wait_for_function("window.__toasts.some(t=>t[0].includes('没有未读'))", timeout=10000)

    def test_mobile_no_horizontal_overflow(self):
        self.page.set_viewport_size({"width": 390, "height": 844})
        self.page.wait_for_selector("[data-mail-mark-all]", timeout=10000)
        overflow = self.page.evaluate(
            "()=>({sw:document.documentElement.scrollWidth,cw:document.documentElement.clientWidth})"
        )
        self.assertLessEqual(overflow["sw"], overflow["cw"] + 1, f"toolbar overflow: {overflow}")
        self.page.click("[data-mail-mark-all]")
        self.page.wait_for_function("document.querySelectorAll('.mail-item.unread').length===0", timeout=10000)


if __name__ == "__main__":
    unittest.main()
