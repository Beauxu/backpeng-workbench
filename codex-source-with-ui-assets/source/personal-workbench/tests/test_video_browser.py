"""浏览器冒烟：视频卡片在身份页渲染、来源管理/搜索/详情面板可用、无 CSP 报错。"""

from __future__ import annotations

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


def _source():
    return {"id": 1, "name": "测试源", "api_url": "https://api.example/vod/",
            "created_at": "2026-12-23T00:00:00Z", "updated_at": "2026-12-23T00:00:00Z"}


def _search_item():
    return {
        "source_id": 1, "source_name": "测试源", "vod_id": "42",
        "name": "测试影片", "pic": "", "remarks": "HD", "year": "2024",
        "type_name": "剧情", "area": "大陆", "score": "8.1",
        "actor": "", "director": "", "content": "简介内容",
    }


class VideoBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmpdir = tempfile.mkdtemp(prefix="wb-video-browser-")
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
            ["/app/venv/bin/python3", str(ROOT / "server.py")],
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

    def test_video_card_and_dialogs(self):
        context = self.browser.new_context(viewport={"width": 1400, "height": 1000})
        page = context.new_page()
        errors = []
        csp_errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        page.on("console", lambda msg: csp_errors.append(msg.text)
                if msg.type == "error" and "Content Security Policy" in msg.text else None)

        # 后端接口打桩：不访问外网
        page.route("**/api/plugins/video/v1/**", self._handle_api)

        self.login(page)

        seeded = page.evaluate("""async () => {
          const canvas = await fetch('/api/canvases/identity:1').then((r) => r.json());
          const layout = canvas.layout;
          const have = new Set(layout.instances.map((item) => item.type_id));
          if (!have.has('identity.video')) {
            const bottom = (profile) => layout.instances.reduce((acc, item) => Math.max(acc, (item[profile] && item[profile].y || 0) + (item[profile] && item[profile].h || 0)), 0);
            const dy = bottom('desktop') + 2;
            const my = bottom('mobile') + 2;
            layout.instances.push({
              instance_id: 'w_video', type_id: 'identity.video', config: { settings: {} },
              desktop: { x: 1, y: dy, w: 24, h: 34, z: 0 },
              mobile: { x: 1, y: my, w: 24, h: 34, z: 0 },
            });
          }
          const put = await fetch('/api/canvases/identity:1', {
            method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ layout }),
          });
          if (!put.ok) return await put.text();
          return 'ok';
        }""")
        self.assertEqual(seeded, "ok")

        page.locator("text=学习者").first.click()
        try:
            page.wait_for_selector(".vd-card", timeout=15000)
        except Exception:
            print("PAGE ERRORS:", errors)
            print("CONSOLE:", page.locator("body").inner_text()[:1500])
            raise
        page.wait_for_timeout(600)
        self.assertTrue(page.locator(".vd-card .module-card-title").first.inner_text().strip() == "视频")

        # 来源管理弹窗
        page.locator("[data-vd-sources]").first.click()
        page.wait_for_selector(".vd-sources-dialog")
        self.assertTrue(page.locator(".vd-source-row").count() >= 1)
        page.locator(".vd-sources-dialog [data-vd-dialog-close]").click()
        page.wait_for_timeout(200)
        self.assertEqual(page.locator(".vd-sources-dialog").count(), 0)

        # 默认是推荐页；不输入关键词也有内容
        page.wait_for_selector(".vd-card-item", timeout=10000)
        self.assertIn("测试影片", page.locator(".vd-card-item").first.inner_text())
        self.assertIn("电影片", page.locator("[data-vd-classes]").first.inner_text())

        # 搜索 → 结果卡片 → 详情播放器（ArtPlayer）
        page.locator("[data-vd-tab='search']").click()
        page.locator("[data-vd-input]").fill("测试")
        page.locator("[data-vd-search]").click()
        page.wait_for_selector(".vd-card-item", timeout=10000)
        page.locator(".vd-card-item").first.click()
        page.wait_for_selector(".vd-player-dialog", timeout=10000)
        page.wait_for_selector(".vd-player-dialog .art-video-player", timeout=15000)
        self.assertTrue(page.locator(".vd-player-dialog video").count() == 1)
        self.assertIn("测试影片", page.locator(".vd-player-dialog").inner_text())
        # 默认跳过网页播放页线路（index.html），选中可站内播放的 m3u8 线路
        self.assertEqual(page.locator(".vd-player-dialog .vd-line-btn.is-active").inner_text().strip(), "线路B")
        self.assertEqual(page.locator(".vd-player-dialog .vd-line-btn.is-unplayable").count(), 1)
        msg = page.locator(".vd-player-dialog [data-vd-msg]")
        self.assertNotIn("网页播放页", msg.text_content() or "")
        # 点网页播放页线路：给出提示、不抛错、不残留播放器
        page.locator(".vd-player-dialog .vd-line-btn", has_text="线路A").click()
        page.wait_for_selector(".vd-player-dialog [data-vd-msg]:not([hidden])", timeout=5000)
        self.assertIn("网页播放页", msg.inner_text())
        self.assertEqual(page.locator(".vd-player-dialog .art-video-player").count(), 0)
        # 切回 m3u8 线路可继续播放并清除提示
        page.locator(".vd-player-dialog .vd-line-btn", has_text="线路B").click()
        page.wait_for_selector(".vd-player-dialog .art-video-player", timeout=15000)
        page.wait_for_timeout(400)
        self.assertNotIn("网页播放页", msg.text_content() or "")
        # 连点/重复打开同一部片：不应叠出两层播放器，且始终只有一个
        page.evaluate("() => document.querySelector('.vd-card-item') && document.querySelector('.vd-card-item').click()")
        page.wait_for_timeout(600)
        self.assertEqual(page.locator("dialog.vd-player-dialog").count(), 1)
        # 关闭按钮必须能真正关掉弹窗（关完不留残余层）
        page.locator(".vd-player-dialog [data-vd-close]").click()
        page.wait_for_timeout(200)
        self.assertEqual(page.locator(".vd-player-dialog").count(), 0)
        self.assertEqual(page.evaluate("() => [...document.querySelectorAll('dialog')].filter(d => d.open).length"), 0)

        # 直播 tab：频道列表 → 点开播 → 弹窗可关闭
        page.locator("[data-vd-tab='live']").click()
        page.wait_for_selector(".vd-live-item", timeout=10000)
        self.assertIn("测试频道", page.locator(".vd-live-item").first.inner_text())
        self.assertIn("Test Channel", page.locator(".vd-live-item").first.inner_text())
        page.locator(".vd-live-item").first.click()
        page.wait_for_selector(".vd-live-dialog", timeout=10000)
        page.wait_for_selector(".vd-live-dialog .art-video-player", timeout=15000)
        self.assertIn("测试频道", page.locator(".vd-live-dialog").inner_text())
        page.locator(".vd-live-dialog [data-vd-close]").click()
        page.wait_for_timeout(200)
        self.assertEqual(page.locator(".vd-live-dialog").count(), 0)

        # 最近观看 tab
        page.locator("[data-vd-tab='history']").click()
        page.wait_for_timeout(300)
        self.assertIn("还没有观看记录", page.locator(".vd-body").inner_text())

        self.assertEqual(errors, [])
        self.assertEqual(csp_errors, [])
        context.close()

    def _handle_api(self, route):
        url = route.request.url
        method = route.request.method
        path = url.split("/api/plugins/video/v1", 1)[1].split("?", 1)[0]
        if path == "/sources" and method == "GET":
            body = {"ok": True, "items": [_source()]}
        elif path == "/recommend":
            body = {"ok": True, "items": [_search_item()], "errors": [], "has_more": False, "page": 1,
                    "classes": [{"type_id": "1", "type_name": "电影片", "type_pid": "0"},
                                {"type_id": "2", "type_name": "连续剧", "type_pid": "0"}]}
        elif path == "/search":
            body = {"ok": True, "items": [_search_item()], "errors": [], "has_more": False, "page": 1}
        elif path == "/detail":
            body = {"ok": True, "item": {**_search_item(), "lines": [
                {"name": "线路A", "episodes": [{"name": "第1集", "url": "https://cdn.example/play/index.html"}]},
                {"name": "线路B", "episodes": [{"name": "第1集", "url": "https://cdn.example/1.m3u8"}]},
            ]}}
        elif path == "/live/channels":
            body = {"ok": True, "items": [
                {"id": "live:1", "name": "Test Channel", "name_zh": "测试频道", "logo": "", "group": "新闻", "url": "https://cdn.example/live.m3u8"},
                {"id": "live:2", "name": "二号频道", "logo": "", "group": "Movies", "url": "https://cdn.example/live2.m3u8"},
            ], "total": 2, "page": 1, "has_more": False,
                "groups": [{"name": "News", "count": 1}, {"name": "Movies", "count": 1}]}
        elif path == "/live/proxy":
            body = {"ok": True}
        elif path == "/history" and method == "GET":
            body = {"ok": True, "items": []}
        elif path == "/history" and method == "POST":
            body = {"ok": True}
        else:
            body = {"ok": True}
        route.fulfill(status=200, content_type="application/json", body=json.dumps(body))


if __name__ == "__main__":
    unittest.main()
