"""饮食（meal-log）浏览器验证：搜食物 → 点份量 → 撤销 → 改克数 → 自定义食物 →
刷新留存 → 常吃一键加 → 目标 → 历史。顺带在 390px 宽度上检查手机端控件尺寸。"""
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
    tmpdir = Path(tempfile.mkdtemp(prefix="wb-ml-"))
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


def _add_tile(page, h=46):
    page.evaluate(
        """async (h) => {
            const canvas = await fetch('/api/canvases/identity:1').then(r => r.json());
            const layout = canvas.layout;
            const bottom = (p) => layout.instances.reduce(
                (acc, item) => Math.max(acc, (item[p] && item[p].y || 0) + (item[p] && item[p].h || 0)), 0);
            layout.instances.push({
                instance_id: 'm_ml', type_id: 'identity.meal-log', config: {settings: {}},
                desktop: {x: 1, y: bottom('desktop') + 2, w: 20, h: h, z: 0},
                mobile: {x: 1, y: bottom('mobile') + 2, w: 12, h: 42, z: 0},
            });
            await fetch('/api/canvases/identity:1', {
                method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({layout}),
            });
        }""",
        h,
    )


def _kcal(page):
    return float(page.locator(".ml-kcal strong").text_content().replace(",", ""))


def test_meal_card_flow():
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
            page.wait_for_selector(".ml-card", timeout=15000)
            page.wait_for_timeout(800)

            assert page.locator(".ml-meal").count() == 4, "四餐分组没渲染"
            assert _kcal(page) == 0
            assert "没设目标" in page.locator(".ml-kcal").text_content()
            assert page.locator(".ml-chip").count() == 0, "空库不该有常吃快捷键"

            # ---- 搜食物 + 点份量（最快路径：搜 → 点「一碗」）
            page.click("[data-ml-add='lunch']")
            page.wait_for_selector(".ml-dialog[open]")
            page.fill("[data-ml-q]", "米饭")
            page.wait_for_selector(".ml-food")
            page.locator(".ml-portion[data-ml-grams='150']").first.click()
            page.wait_for_timeout(700)
            after_rice = _kcal(page)
            assert after_rice > 100, f"一碗米饭没算进今日：{after_rice}"
            assert page.locator(".ml-item").count() == 1
            assert "午餐" in page.locator(".ml-toast").text_content()

            # ---- 再加一个，然后用撤销退掉
            page.fill("[data-ml-q]", "鸡蛋")
            page.wait_for_selector(".ml-food")
            page.locator(".ml-portion[data-ml-grams='50']").first.click()
            page.wait_for_timeout(700)
            assert page.locator(".ml-item").count() == 2
            with_egg = _kcal(page)
            assert with_egg > after_rice
            assert page.locator("[data-ml-undo]").is_visible(), "弹窗里没给撤销出口"
            page.click("[data-ml-undo]")
            page.wait_for_timeout(800)
            assert page.locator(".ml-item").count() == 1, "撤销没把刚加的那条退掉"
            assert _kcal(page) == after_rice, "撤销后热量没回到原值"

            # ---- 自定义克数（库里没份量提示的食物走输入）
            page.click("[data-ml-search-done]")
            page.wait_for_timeout(300)
            assert page.locator(".ml-dialog[open]").count() == 0, "记完了没关弹窗"

            # ---- 改克数
            first_kcal = _kcal(page)
            page.locator(".ml-item-main").first.click()
            page.wait_for_selector("[data-ml-item-dialog][open]")
            page.click("[data-ml-step='50']")
            assert "≈" in page.locator("[data-ml-item-preview]").text_content()
            page.click("[data-ml-item-save]")
            page.wait_for_timeout(700)
            assert _kcal(page) > first_kcal, "加克数后今日热量该涨"
            assert "200" in page.locator(".ml-item-meta").first.text_content()

            # ---- 自定义食物
            page.click("[data-ml-add='dinner']")
            page.wait_for_selector(".ml-dialog[open]")
            page.click("[data-ml-custom-toggle]")
            page.wait_for_selector("[data-ml-custom]:not([hidden])")
            page.fill("[data-ml-c-name]", "楼下的牛肉面")
            page.fill("[data-ml-c-kcal]", "96")
            page.fill("[data-ml-c-protein]", "6")
            page.fill("[data-ml-c-grams]", "350")
            page.click("[data-ml-custom-save]")
            page.wait_for_timeout(900)
            text = page.locator(".ml-meals").text_content()
            assert "楼下的牛肉面" in text, "自定义食物没进明细"
            assert "336" in text or "336.0" in text, f"96×3.5 应为 336 大卡：{text[:200]}"

            # ---- 目标（先把加食物弹窗收掉）
            page.click("[data-ml-search-done]")
            page.wait_for_timeout(400)
            assert page.locator(".ml-dialog[open]").count() == 0, "加食物弹窗没关掉"
            page.click("[data-ml-targets]")
            page.wait_for_selector("[data-ml-target-dialog][open]")
            page.fill("[data-ml-target-kcal]", "2000")
            page.fill("[data-ml-target-protein]", "130")
            page.click("[data-ml-target-save]")
            page.wait_for_timeout(700)
            summary = page.locator(".ml-summary").text_content()
            assert "/ 2000" in summary, f"目标没进汇总：{summary[:160]}"
            assert "还剩" in summary or "超" in summary

            # ---- 刷新后仍在，常吃出现
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.locator("text=学习者").first.click()
            page.wait_for_selector(".ml-card", timeout=15000)
            page.wait_for_timeout(900)
            assert page.locator(".ml-item").count() == 2, "刷新后明细丢了"
            assert page.locator(".ml-chip").count() >= 2, "常吃快捷键没出现"
            chips_before = page.locator(".ml-item").count()
            page.locator(".ml-chip").first.click()
            page.wait_for_timeout(800)
            assert page.locator(".ml-item").count() == chips_before + 1, "常吃一键加没生效"
            page.click(".ml-toast-btn")
            page.wait_for_timeout(800)
            assert page.locator(".ml-item").count() == chips_before, "轻提示里的撤销没生效"

            # ---- 历史
            page.locator('[data-ml-tab="history"]').click()
            page.wait_for_timeout(400)
            assert "大卡" in page.locator(".ml-day-head").first.text_content()
            page.locator(".ml-day-head").first.click()
            page.wait_for_timeout(700)
            assert "今天再来一遍" in page.locator(".ml-day-body").text_content()
            page.locator('[data-ml-tab="today"]').click()
            page.wait_for_timeout(300)

            # ---- 手机端：无横向溢出 + 触控尺寸
            page.set_viewport_size({"width": 390, "height": 844})
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.evaluate("() => { const el = document.querySelector('[data-identity-route]'); if (el) el.click(); }")
            page.wait_for_selector(".ml-card", timeout=15000)
            page.wait_for_timeout(900)
            mobile = page.evaluate(
                """() => {
                    const card = document.querySelector('.ml-card');
                    const rect = card.getBoundingClientRect();
                    const chip = card.querySelector('.ml-chip');
                    const del = card.querySelector('.ml-item-del');
                    const add = card.querySelector('[data-ml-add]');
                    return {
                        items: card.querySelectorAll('.ml-item').length,
                        overflow: Math.round(card.scrollWidth - card.clientWidth),
                        pageOverflow: Math.round(document.documentElement.scrollWidth - window.innerWidth),
                        chipH: chip ? Math.round(chip.getBoundingClientRect().height) : 0,
                        delH: del ? Math.round(del.getBoundingClientRect().height) : 0,
                        addH: add ? Math.round(add.getBoundingClientRect().height) : 0,
                        kcal: Number(card.querySelector('.ml-kcal strong').textContent),
                    };
                }"""
            )
            assert mobile["items"] >= 2, f"手机端明细丢失：{mobile}"
            assert mobile["overflow"] <= 1, f"卡片内横向溢出：{mobile}"
            assert mobile["pageOverflow"] <= 1, f"页面横向溢出：{mobile}"
            assert mobile["chipH"] >= 44, f"常吃快捷键太小：{mobile}"
            assert mobile["delH"] >= 44, f"删除按钮太小：{mobile}"
            assert mobile["addH"] >= 34, f"加食物按钮太小：{mobile}"
            assert mobile["kcal"] > 0

            assert not errors, "页面报错：" + " | ".join(errors)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
