"""身体数据（body-log）浏览器验证：记一笔、趋势图、目标弹窗、砖块尺寸自适应。"""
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
    tmpdir = Path(tempfile.mkdtemp(prefix="wb-body-"))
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


def _add_tile(page, rows):
    page.evaluate(
        """async (rows) => {
            const canvas = await fetch('/api/canvases/identity:1').then(r => r.json());
            const layout = canvas.layout;
            const bottom = (p) => layout.instances.reduce(
                (acc, item) => Math.max(acc, (item[p] && item[p].y || 0) + (item[p] && item[p].h || 0)), 0);
            layout.instances.push({
                instance_id: 'w_body', type_id: 'identity.body-log', config: {settings: {}},
                desktop: {x: 1, y: bottom('desktop') + 2, w: 20, h: rows, z: 0},
                mobile: {x: 1, y: bottom('mobile') + 2, w: 12, h: 30, z: 0},
            });
            await fetch('/api/canvases/identity:1', {
                method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({layout}),
            });
        }""",
        rows,
    )


def _seed_history(page):
    page.evaluate(
        """async () => {
            const days = [['2026-12-05','82.6'],['2026-12-12','81.9'],['2026-12-19','81.2'],
                          ['2026-12-26','80.6'],['2026-12-31','80.3'],['2027-01-02','80.0']];
            for (const [day, weight] of days) {
                await fetch('/api/plugins/body-log/v1/entries', {
                    method: 'POST', headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({day, weight}),
                });
            }
        }"""
    )


def _tile_metrics(page):
    return page.evaluate(
        """() => {
            const tile = document.querySelector('.module-tile[data-instance-id="w_body"]');
            const card = tile.querySelector('.body-card');
            const tb = tile.getBoundingClientRect();
            const quick = tile.querySelector('.body-quick').getBoundingClientRect();
            const svg = tile.querySelector('.body-svg');
            const scroll = tile.querySelector('.body-scroll').getBoundingClientRect();
            return {
                tileH: Math.round(tb.height),
                cardH: Math.round(card.getBoundingClientRect().height),
                fillsTile: Math.abs(card.getBoundingClientRect().height - tb.height) <= 34,
                quickVisible: quick.bottom <= tb.bottom + 1 && quick.height > 20,
                svgVisible: Boolean(svg) && svg.getBoundingClientRect().height > 40,
                scrollH: Math.round(scroll.height),
                rows: tile.querySelectorAll('.body-row').length,
                chips: tile.querySelectorAll('.body-chip').length,
            };
        }"""
    )


def test_body_log_card_flow():
    proc, url = _start_server()
    try:
        with playwright_sync.sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, args=["--no-sandbox", "--disable-dev-shm-usage"])
            page = browser.new_context(viewport={"width": 1500, "height": 1000}).new_page()
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            _login(page, url)
            _add_tile(page, 30)
            _seed_history(page)
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.locator("text=学习者").first.click()
            page.wait_for_selector(".body-card", timeout=15000)
            page.wait_for_timeout(800)

            metrics = _tile_metrics(page)
            assert metrics["rows"] >= 6, f"记录列表没渲染：{metrics}"
            assert metrics["svgVisible"], f"趋势图没画出来：{metrics}"
            assert metrics["chips"] >= 4, f"汇总指标太少：{metrics}"

            # 记一笔（已有 01-02 记录 → 应更新而不是新增，行数不变）
            page.fill("[data-body-day]", "2027-01-02")
            page.fill("[data-body-weight]", "79.6")
            page.click("[data-body-save]")
            page.wait_for_timeout(700)
            rows = page.locator(".body-row").count()
            assert rows == metrics["rows"], f"同一天应该更新而不是新增：{rows} vs {metrics['rows']}"
            hero = page.locator(".body-chip-value").first.text_content()
            assert "79.6" in hero, f"最新体重没刷新：{hero}"

            # 更多字段 → 填体脂腰围保存
            page.click("[data-body-more]")
            page.wait_for_selector("[data-extra='body_fat']")
            page.fill("[data-extra='body_fat']", "18.2")
            page.fill("[data-extra='waist']", "87.5")
            page.fill("[data-body-day]", "2027-01-02")
            page.fill("[data-body-weight]", "79.5")
            page.click("[data-body-save]")
            page.wait_for_timeout(700)
            assert "体脂 18.2%" in page.locator(".body-row").first.text_content()

            # 目标弹窗
            page.click("[data-body-goal]")
            page.wait_for_selector(".body-dialog[open]")
            page.fill("[data-goal-weight]", "76")
            page.fill("[data-goal-height]", "172")
            page.click("[data-body-goal-save]")
            page.wait_for_timeout(700)
            assert page.locator(".body-dialog[open]").count() == 0, "目标弹窗没关闭"
            body_text = page.locator(".body-card").text_content()
            assert "BMI" in body_text, "设了身高后应出现 BMI"
            assert "距目标" in body_text

            # 砖块尺寸：矮砖块也要保住记录行和图表
            page.evaluate(
                """async () => {
                    const canvas = await fetch('/api/canvases/identity:1').then(r => r.json());
                    const inst = canvas.layout.instances.find((i) => i.instance_id === 'w_body');
                    inst.desktop.h = 16;
                    await fetch('/api/canvases/identity:1', {
                        method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({layout: canvas.layout}),
                    });
                }"""
            )
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.locator("text=学习者").first.click()
            page.wait_for_selector(".body-card", timeout=15000)
            page.wait_for_timeout(700)
            small = _tile_metrics(page)
            assert small["quickVisible"], f"矮砖块下记录区被挤掉：{small}"
            assert small["fillsTile"], f"卡片没填满砖块：{small}"

            # 手机上输入控件不能太小
            page.set_viewport_size({"width": 390, "height": 844})
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.evaluate("() => { const el = document.querySelector('[data-identity-route]'); if (el) el.click(); }")
            page.wait_for_selector(".body-card", timeout=15000)
            page.wait_for_timeout(800)
            mobile = page.evaluate(
                """() => {
                    const card = document.querySelector('.body-card');
                    const weight = card.querySelector('[data-body-weight]').getBoundingClientRect();
                    const save = card.querySelector('[data-body-save]').getBoundingClientRect();
                    return { weightH: Math.round(weight.height), saveH: Math.round(save.height),
                             chips: card.querySelectorAll('.body-chip').length };
                }"""
            )
            assert mobile["saveH"] >= 40, f"手机端保存按钮太小：{mobile}"
            assert mobile["chips"] >= 4, f"手机端汇总缺失：{mobile}"

            assert not errors, "页面报错：" + " | ".join(errors)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
