"""训练（workout）浏览器验证：建模板 → 开练逐组记 → 草稿续练 → 历史 → 有氧。"""
import os
import socket
import subprocess
import sys
import tempfile
import time
import urllib.request
from pathlib import Path

import pytest

playwright_sync = pytest.importorskip("playwright.sync_api")
ROOT = Path(__file__).resolve().parents[1]
CHROMIUM = os.environ.get("CHROMIUM_PATH", "/usr/bin/chromium")


def _start_server():
    tmpdir = Path(tempfile.mkdtemp(prefix="wb-wto-"))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = os.environ.copy()
    env.update({
        "PORT": str(port), "WORKBENCH_HOST": "127.0.0.1", "WORKBENCH_DATA_DIR": str(tmpdir),
        "WORKBENCH_COOKIE_SECURE": "0", "WORKBENCH_TRUSTED_PROXIES": "", "WORKBENCH_HERMES_AUTOSTART": "0",
    })
    proc = subprocess.Popen([sys.executable, str(ROOT / "server.py")], cwd=str(ROOT), env=env,
                            stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    url = f"http://127.0.0.1:{port}"
    try:
        for _ in range(120):
            if proc.poll() is not None:
                raise RuntimeError(f"工作台启动失败，端口 {port}")
            try:
                urllib.request.urlopen(url + "/health", timeout=0.5)
                return proc, url
            except OSError:
                time.sleep(0.1)
        raise RuntimeError("工作台启动超时")
    except Exception:
        proc.kill()
        proc.wait(timeout=5)
        raise


def _login(page, url):
    page.goto(url)
    page.wait_for_selector("#authScreen:not([hidden])", timeout=15000)
    page.locator("#authPassword").fill("canvas-test-password")
    if page.locator("#authConfirm").is_visible():
        page.locator("#authConfirm").fill("canvas-test-password")
    page.locator("#authSubmit").click()
    page.wait_for_selector("#appShell:not([hidden])", timeout=15000)
    page.wait_for_selector("[data-mc-grid]", timeout=15000)


def _add_tile(page, h=40):
    page.evaluate(
        """async (h) => {
            const canvas = await fetch('/api/canvases/identity:1').then(r => r.json());
            const layout = canvas.layout;
            const bottom = (p) => layout.instances.reduce(
                (acc, item) => Math.max(acc, (item[p] && item[p].y || 0) + (item[p] && item[p].h || 0)), 0);
            layout.instances.push({
                instance_id: 'w_wto', type_id: 'identity.workout', config: {settings: {}},
                desktop: {x: 1, y: bottom('desktop') + 2, w: 20, h: h, z: 0},
                mobile: {x: 1, y: bottom('mobile') + 2, w: 12, h: 38, z: 0},
            });
            await fetch('/api/canvases/identity:1', {
                method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({layout}),
            });
        }""",
        h,
    )


def test_workout_card_flow():
    proc, url = _start_server()
    try:
        with playwright_sync.sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, args=["--no-sandbox", "--disable-dev-shm-usage"])
            page = browser.new_context(viewport={"width": 1500, "height": 1000}).new_page()
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            _login(page, url)
            _add_tile(page)
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.locator("text=学习者").first.click()
            page.wait_for_selector(".wto-card", timeout=15000)
            page.wait_for_timeout(900)

            assert page.locator("[data-wto-hero] .wto-chip").count() == 4, "统计指标块没渲染"
            assert "873" in page.locator(".wto-start").text_content(), "动作库总数应显示出来"

            # ---- 建模板
            page.click("[data-new-tpl]")
            page.wait_for_selector(".wto-dialog[open]")
            page.fill("[data-editor-name]", "推日")
            page.fill("[data-search]", "卧推")
            page.wait_for_selector(".wto-result")
            page.locator(".wto-result").first.click()
            page.wait_for_selector("[data-edit-sets='0']")
            page.fill("[data-edit-sets='0']", "3")
            page.fill("[data-edit-reps='0']", "8-10")
            page.click("[data-editor-save]")
            page.wait_for_timeout(900)
            assert page.locator(".wto-dialog[open]").count() == 0, "模板弹窗没关闭"
            page.locator('[data-tab="templates"]').click()
            page.wait_for_timeout(400)
            assert "推日" in page.locator(".wto-tpl-list").text_content()

            # ---- 开练：3 组铺开，第一组填重量次数后自动勾完成
            page.locator('[data-start]').first.click()
            page.wait_for_timeout(500)
            assert page.locator(".wto-exercise").count() == 1, "模板开练没铺开动作块"
            assert page.locator(".wto-set").count() == 3, "目标组数没生效"
            page.fill("[data-cell='0:0:weight']", "80")
            page.fill("[data-cell='0:0:reps']", "8")
            page.wait_for_timeout(1100)  # 草稿防抖 700ms
            assert page.locator(".wto-set.is-done").count() == 1, "填次数后应自动勾完成"
            assert "1 组已完成" in page.locator(".wto-active-head").text_content()

            # ---- 刷新后续练（草稿在服务端）
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.locator("text=学习者").first.click()
            page.wait_for_selector(".wto-card", timeout=15000)
            page.wait_for_timeout(900)
            assert page.locator(".wto-exercise").count() == 1, "刷新后草稿没恢复"
            assert page.locator("[data-cell='0:0:weight']").input_value() == "80", "草稿里的重量丢了"

            # ---- 加动作（库里搜）再结束保存
            page.click("[data-pick]")
            page.wait_for_selector("[data-pick-panel]:not([hidden])")
            page.fill("[data-pick-search]", "深蹲")
            page.wait_for_selector("[data-pick-results] .wto-result")
            page.locator("[data-pick-results] .wto-result").first.click()
            page.wait_for_timeout(700)
            assert page.locator(".wto-exercise").count() == 2, "加动作没生效"
            page.fill("[data-cell='1:0:weight']", "100")
            page.fill("[data-cell='1:0:reps']", "5")
            page.wait_for_timeout(1100)
            page.click("[data-finish]")
            page.wait_for_timeout(1200)
            assert page.locator(".wto-exercise").count() == 0, "保存后应退出训练"
            page.locator('[data-tab="history"]').click()
            page.wait_for_timeout(400)
            history = page.locator(".wto-history").text_content()
            assert "推日" in history and "容量" in history
            page.locator("[data-toggle-session]").first.click()
            page.wait_for_timeout(300)
            assert page.locator(".wto-h-item").count() == 2, "展开后应看到两个动作的组"

            # ---- 有氧
            page.locator('[data-tab="cardio"]').click()
            page.wait_for_timeout(300)
            page.select_option("[data-cardio-kind]", "跑步")
            page.fill("[data-cardio-minutes]", "30")
            page.fill("[data-cardio-distance]", "5")
            page.click("[data-cardio-save]")
            page.wait_for_timeout(900)
            assert "跑步" in page.locator(".wto-cardio-list").text_content()
            assert "30 分钟" in page.locator(".wto-cardio-list").text_content()

            # ---- 手机端控件尺寸
            page.set_viewport_size({"width": 390, "height": 844})
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.evaluate("() => { const el = document.querySelector('[data-identity-route]'); if (el) el.click(); }")
            page.wait_for_selector(".wto-card", timeout=15000)
            page.wait_for_timeout(900)
            mobile = page.evaluate(
                """() => {
                    const card = document.querySelector('.wto-card');
                    const chip = card.querySelector('.wto-chip').getBoundingClientRect();
                    const tab = card.querySelector('.wto-tab').getBoundingClientRect();
                    return { chips: card.querySelectorAll('.wto-chip').length, tabH: Math.round(tab.height),
                             heroW: Math.round(chip.width) };
                }"""
            )
            assert mobile["chips"] == 4, f"手机端统计丢失：{mobile}"

            assert not errors, "页面报错：" + " | ".join(errors)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
