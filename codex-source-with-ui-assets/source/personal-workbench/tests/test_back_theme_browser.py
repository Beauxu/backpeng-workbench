"""浏览器验收：BACK/3 主题包（阶段2）— /api/themes、应用、持久化、清除恢复。"""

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


class BackThemeBrowserTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.tmp = tempfile.TemporaryDirectory(prefix="wb-back-theme-")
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

    def test_theme_packs_apply_persist_and_clear(self):
        context = self.browser.new_context()
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self.login(page)

        page.wait_for_function("() => window.Back && window.Back.hasPlugin('back.theme')", timeout=15000)
        payload = page.evaluate("async () => (await (await fetch('/api/themes')).json())")
        self.assertEqual(payload["protocol"], "back/3")
        ids = {theme["id"] for theme in payload["themes"]}
        self.assertTrue({"paper-warm", "mist-blue"}.issubset(ids))
        warm = next(theme for theme in payload["themes"] if theme["id"] == "paper-warm")
        self.assertEqual(warm["mode"], "light")
        self.assertEqual(warm["tokens"]["color.bg.canvas"], "#f7f2e8")
        self.assertEqual(warm["tokens"]["color.accent.primary"], "#c07a3a")

        page.locator("#topSettings").click()
        page.wait_for_selector('[data-back-slot="settings.appearance"] [data-back-theme-choice="paper-warm"]', timeout=10000)
        self.assertEqual(page.locator('[data-back-theme-choice=""]').count(), 1)

        page.locator('[data-back-theme-choice="paper-warm"]').click()
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'paper-warm'")
        state = page.evaluate("""() => ({
          canvas: getComputedStyle(document.documentElement).getPropertyValue('--wb-canvas').trim(),
          backCanvas: getComputedStyle(document.documentElement).getPropertyValue('--back-color-bg-canvas').trim(),
          bodyBg: getComputedStyle(document.body).backgroundColor,
          saved: localStorage.getItem('back-theme'),
          workbenchPref: localStorage.getItem('workbench-theme'),
          selected: document.querySelector('[data-back-theme-choice="paper-warm"]')?.classList.contains('selected'),
          preference: document.documentElement.dataset.wbThemePreference,
        })""")
        self.assertEqual(state["canvas"], "#f7f2e8")
        self.assertEqual(state["backCanvas"], "#f7f2e8")
        self.assertEqual(state["bodyBg"], "rgb(247, 242, 232)")
        self.assertEqual(state["saved"], "paper-warm")
        self.assertEqual(state["preference"], "pack:paper-warm")
        self.assertTrue(state["selected"])

        # 刷新后恢复主题包。
        page.reload()
        page.wait_for_selector("#appShell:not([hidden])", timeout=15000)
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'paper-warm'", timeout=15000)
        page.wait_for_function("() => getComputedStyle(document.body).backgroundColor === 'rgb(247, 242, 232)'", timeout=10000)

        # 内置夜间模式会清除主题包并回到黑夜配色。
        page.locator("#topSettings").click()
        page.wait_for_selector('[data-back-theme-choice="paper-warm"]', timeout=10000)
        page.locator('#themeToggle').click()
        page.wait_for_function("() => !document.documentElement.dataset.backTheme")
        cleared = page.evaluate("""() => ({
          saved: localStorage.getItem('back-theme'),
          pref: document.documentElement.dataset.wbTheme,
          bodyBg: getComputedStyle(document.body).backgroundColor,
        })""")
        self.assertIsNone(cleared["saved"])
        self.assertEqual(cleared["pref"], "night")
        self.assertEqual(cleared["bodyBg"], "rgb(27, 24, 21)")

        # 第二个主题包生效，再切回默认后恢复用户原本的内置模式（night）。
        page.locator('[data-back-theme-choice="mist-blue"]').click()
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'mist-blue'")
        mist = page.evaluate("""() => ({
          canvas: getComputedStyle(document.documentElement).getPropertyValue('--wb-canvas').trim(),
          saved: localStorage.getItem('back-theme'),
        })""")
        self.assertEqual(mist["canvas"], "#f2f6f8")
        self.assertEqual(mist["saved"], "mist-blue")
        page.locator('[data-back-theme-choice=""]').click()
        page.wait_for_function("() => !document.documentElement.dataset.backTheme")
        restored = page.evaluate("""() => ({
          saved: localStorage.getItem('back-theme'),
          pref: document.documentElement.dataset.wbTheme,
          preference: document.documentElement.dataset.wbThemePreference,
          bodyBg: getComputedStyle(document.body).backgroundColor,
        })""")
        self.assertIsNone(restored["saved"])
        self.assertEqual(restored["pref"], "night")
        self.assertEqual(restored["preference"], "night")
        self.assertEqual(restored["bodyBg"], "rgb(27, 24, 21)")
        self.assertEqual(errors, [])
        context.close()



    def test_youtube_theme_and_warm_no_blue_text(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self.login(page)
        page.wait_for_function("() => window.Back && window.Back.hasPlugin('back.theme')", timeout=15000)
        payload = page.evaluate("async () => (await (await fetch('/api/themes')).json())")
        youtube = next((theme for theme in payload["themes"] if theme["id"] == "youtube"), None)
        self.assertIsNotNone(youtube)
        self.assertEqual(youtube["mode"], "light")
        self.assertEqual(youtube["tokens"]["color.bg.canvas"], "#ffffff")
        self.assertEqual(youtube["tokens"]["color.accent.primary"], "#ff0000")
        self.assertEqual(youtube["tokens"]["button.radius"], "999px")
        self.assertIn("/api/themes/youtube/theme.css", youtube.get("css", ""))
        css_status = page.evaluate("async () => { const r = await fetch('/api/themes/youtube/theme.css'); return [r.status, r.headers.get('content-type')]; }")
        self.assertEqual(css_status[0], 200)
        self.assertIn("text/css", css_status[1])

        page.locator("#topSettings").click()
        page.wait_for_selector('[data-back-theme-choice="youtube"]', timeout=10000)
        page.locator('[data-back-theme-choice="paper-warm"]').click()
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'paper-warm'")
        warm = page.evaluate("""() => {
          const root = getComputedStyle(document.documentElement);
          const select = document.querySelector('#authTrustDays');
          return {
            info: root.getPropertyValue('--back-color-feedback-info').trim(),
            selectColor: select ? getComputedStyle(select).color : null,
            bodyColor: getComputedStyle(document.body).color,
          };
        }""")
        self.assertEqual(warm["info"], "#9b5e24")
        self.assertEqual(warm["selectColor"], "rgb(42, 33, 24)")
        self.assertEqual(warm["bodyColor"], "rgb(42, 33, 24)")
        blue_text = page.evaluate("""() => {
          const out = [];
          for (const el of document.querySelectorAll('body *')) {
            if (!el.childNodes.length) continue;
            const txt = [...el.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent.trim()).join('');
            if (!txt || !el.getClientRects().length) continue;
            const cs = getComputedStyle(el);
            if (cs.display === 'none' || cs.visibility === 'hidden') continue;
            const m = cs.color.match(/rgb\((\d+), (\d+), (\d+)\)/);
            if (!m) continue;
            const [r, g, b] = m.slice(1).map(Number);
            if (b > r + 25 && b > g + 15) out.push(txt.slice(0, 30));
          }
          return out.slice(0, 20);
        }""")
        self.assertEqual(blue_text, [])

        page.locator('[data-back-theme-choice="youtube"]').click()
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'youtube'")
        page.wait_for_function("""() => {
          const link = document.getElementById('back-theme-style');
          return !!link && link.rel === 'stylesheet' && !!link.sheet && link.sheet.cssRules.length > 0;
        }""", timeout=10000)
        yt = page.evaluate("""() => {
          const root = getComputedStyle(document.documentElement);
          const button = document.querySelector('.button');
          const search = document.querySelector('.search-wrap');
          const styleLink = document.getElementById('back-theme-style');
          const settingsCard = document.querySelector('.settings-card');
          return {
            accent: root.getPropertyValue('--back-color-accent-primary').trim(),
            bodyBg: getComputedStyle(document.body).backgroundColor,
            buttonRadius: button ? getComputedStyle(button).borderRadius : null,
            searchRadius: search ? getComputedStyle(search).borderRadius : null,
            cssHref: styleLink ? styleLink.getAttribute('href') : null,
            settingsRadius: settingsCard ? getComputedStyle(settingsCard).borderRadius : null,
          };
        }""")
        self.assertEqual(yt["accent"], "#ff0000")
        self.assertEqual(yt["bodyBg"], "rgb(255, 255, 255)")
        self.assertEqual(yt["buttonRadius"], "999px")
        self.assertEqual(yt["searchRadius"], "999px")
        self.assertIn("/api/themes/youtube/theme.css", yt["cssHref"])
        self.assertEqual(yt["settingsRadius"], "12px")

        page.locator("#overviewNav").click()
        page.wait_for_selector(".hero", timeout=10000)
        page.wait_for_timeout(300)
        skin = page.evaluate("""() => {
          const hero = document.querySelector('.hero');
          const art = document.querySelector('.hero-art');
          const sidebar = document.querySelector('.sidebar');
          const topbar = document.querySelector('.topbar');
          const active = document.querySelector('.nav-item.active');
          const quick = document.querySelector('#quickAddBtn');
          return {
            heroBg: getComputedStyle(hero).backgroundImage,
            heroColor: getComputedStyle(hero).backgroundColor,
            heroRadius: getComputedStyle(hero).borderRadius,
            artDisplay: art ? getComputedStyle(art).display : null,
            heroAfter: getComputedStyle(hero.querySelector('.hero-aside'), '::after').content,
            sidebarWidth: getComputedStyle(sidebar).width,
            topbarHeight: getComputedStyle(topbar).height,
            activeBg: active ? getComputedStyle(active).backgroundColor : null,
            activeShadow: active ? getComputedStyle(active).boxShadow : null,
            quickAfter: getComputedStyle(quick, '::after').content,
            quickWidth: quick ? getComputedStyle(quick).width : null,
          };
        }""")
        self.assertEqual(skin["heroBg"], "none")
        self.assertEqual(skin["heroColor"], "rgb(255, 255, 255)")
        self.assertEqual(skin["heroRadius"], "0px")
        self.assertEqual(skin["artDisplay"], "none")
        self.assertIn("订阅", skin["heroAfter"])
        self.assertEqual(skin["sidebarWidth"], "240px")
        self.assertEqual(skin["topbarHeight"], "56px")
        self.assertEqual(skin["activeBg"], "rgb(242, 242, 242)")
        self.assertEqual(skin["activeShadow"], "none")
        self.assertIn("创建", skin["quickAfter"])
        self.assertEqual(skin["quickWidth"], "92px")

        # Leaving the pack must remove its layout skin (CSS link), not only tokens.
        page.locator("#topSettings").click()
        page.wait_for_selector('[data-back-theme-choice="paper-warm"]', timeout=10000)
        page.locator('[data-back-theme-choice="paper-warm"]').click()
        page.wait_for_function("() => document.documentElement.dataset.backTheme === 'paper-warm'")
        self.assertIsNone(page.evaluate("() => document.getElementById('back-theme-style')"))
        self.assertEqual(errors, [])
        context.close()


    def test_settings_groups_and_mobile_drilldown(self):
        context = self.browser.new_context(viewport={"width": 1280, "height": 900})
        page = context.new_page()
        errors = []
        page.on("pageerror", lambda error: errors.append(str(error)))
        self.login(page)
        page.locator("#topSettings").click()
        page.wait_for_selector(".settings-page", timeout=10000)

        labels = [text.strip() for text in page.locator(".settings-nav button").all_inner_texts()]
        self.assertEqual(labels, ["通用", "账号与安全", "设备与通知", "服务与集成"])
        self.assertEqual(page.locator("[data-workbench-theme]").count(), 0)
        self.assertEqual(page.locator(".back-theme-packs-head").count(), 0)
        pane_text = page.locator(".settings-pane").inner_text()
        self.assertIn("界面语言", pane_text)
        self.assertIn("主题", pane_text)
        self.assertIn("关于", pane_text)
        self.assertNotIn("外观", pane_text)
        self.assertNotIn("界面主题包", pane_text)
        page.wait_for_selector('[data-back-slot="settings.appearance"] [data-back-theme-choice="paper-warm"]', timeout=10000)

        page.locator('[data-settings-section="account"]').click()
        page.wait_for_selector('[data-settings-active="account"]', timeout=10000)
        account_text = page.locator(".settings-pane").inner_text()
        self.assertIn("登录与安全", account_text)
        self.assertNotIn("我的电脑", account_text)
        self.assertEqual(page.locator("#logoutBtn").count(), 1)
        self.assertEqual(page.locator("#openTrustedDevices").count(), 1)

        page.locator('[data-settings-section="devices"]').click()
        page.wait_for_selector('[data-settings-active="devices"]', timeout=10000)
        devices_text = page.locator(".settings-pane").inner_text()
        self.assertIn("我的电脑", devices_text)
        self.assertIn("通知", devices_text)

        page.locator('[data-settings-section="services"]').click()
        page.wait_for_selector('[data-settings-active="services"]', timeout=10000)
        page.wait_for_function("() => document.querySelector('.settings-pane').innerText.includes('Ekko 会话')", timeout=10000)
        services_text = page.locator(".settings-pane").inner_text()
        self.assertIn("存储与网盘", services_text)
        self.assertIn("Ekko 会话", services_text)

        page.set_viewport_size({"width": 390, "height": 844})
        page.locator("#mobileSettings").click()
        page.wait_for_selector('[data-settings-active="general"]', timeout=10000)
        page.wait_for_function("() => getComputedStyle(document.querySelector('.settings-pane')).display === 'none'")
        self.assertTrue(page.locator(".settings-nav").is_visible())
        self.assertEqual(page.locator(".settings-nav button").count(), 4)
        self.assertFalse(page.locator(".settings-pane").is_visible())

        page.locator('[data-settings-section="account"]').click()
        page.wait_for_selector(".settings-page.settings-mobile-detail", timeout=10000)
        self.assertTrue(page.locator(".settings-pane").is_visible())
        self.assertFalse(page.locator(".settings-nav").is_visible())
        self.assertTrue(page.locator("[data-settings-back]").is_visible())
        self.assertIn("登录与安全", page.locator(".settings-pane").inner_text())
        self.assertLessEqual(page.evaluate("document.documentElement.scrollWidth"), 390)

        page.locator("[data-settings-back]").click()
        page.wait_for_selector('.settings-page:not(.settings-mobile-detail)', timeout=10000)
        self.assertTrue(page.locator(".settings-nav").is_visible())
        self.assertFalse(page.locator(".settings-pane").is_visible())
        self.assertEqual(errors, [])
        context.close()


if __name__ == "__main__":
    unittest.main()
