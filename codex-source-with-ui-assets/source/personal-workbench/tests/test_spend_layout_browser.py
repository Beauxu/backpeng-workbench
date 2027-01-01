import contextlib

"""花销管家（spend-tracker）随模块尺寸自适应的浏览器验证。

背景：卡片根元素此前没有 height:100%、列表区没有 flex:1，导致砖块拉大拉小都不影响
内容布局——记一笔表单的日期/币种那一行被挤掉，分类（支出种类）选不了。
"""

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
    tmpdir = Path(tempfile.mkdtemp(prefix="wb-spend-layout-"))
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    env = os.environ.copy()
    env.update({
        "PORT": str(port),
        "WORKBENCH_HOST": "127.0.0.1",
        "WORKBENCH_DATA_DIR": str(tmpdir),
        "WORKBENCH_COOKIE_SECURE": "0",
        "WORKBENCH_TRUSTED_PROXIES": "",
        "WORKBENCH_HERMES_AUTOSTART": "0",
    })
    proc = subprocess.Popen(
        [sys.executable, str(ROOT / "server.py")],
        cwd=str(ROOT), env=env, stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
    )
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


def _set_tile_height(page, rows):
    page.evaluate(
        """async (rows) => {
            const canvas = await fetch('/api/canvases/identity:1').then(r => r.json());
            const layout = canvas.layout;
            const bottom = (p) => layout.instances.reduce(
                (acc, item) => Math.max(acc, (item[p] && item[p].y || 0) + (item[p] && item[p].h || 0)), 0);
            if (!layout.instances.some(item => item.instance_id === 'w_spend')) {
                layout.instances.push({
                    instance_id: 'w_spend', type_id: 'identity.spend-tracker', config: {settings: {}},
                    desktop: {x: 1, y: bottom('desktop') + 2, w: 20, h: rows, z: 0},
                    mobile: {x: 1, y: bottom('mobile') + 2, w: 12, h: 34, z: 0},
                });
            } else {
                layout.instances.find(item => item.instance_id === 'w_spend').desktop.h = rows;
            }
            await fetch('/api/canvases/identity:1', {
                method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({layout}),
            });
        }""",
        rows,
    )


def _seed_entries(page):
    page.evaluate(
        """async () => {
            const cats = await fetch('/api/plugins/spend-tracker/v1/categories').then(r => r.json());
            const cat = cats.items[0].id;
            const today = new Date().toISOString().slice(0, 10);
            for (const [amount, note] of [['120','午饭'],['45','地铁'],['300','球鞋'],['60','咖啡'],['22','水']]) {
                await fetch('/api/plugins/spend-tracker/v1/entries', {
                    method: 'POST', headers: {'Content-Type': 'application/json'},
                    body: JSON.stringify({amount, note, category_id: cat, occurred_on: today}),
                });
            }
        }"""
    )


def _metrics(page):
    return page.evaluate(
        """() => {
            const tile = document.querySelector('.module-tile[data-instance-id="w_spend"]');
            const card = tile.querySelector('.spend-card');
            const body = tile.querySelector('.spend-body');
            const foot = tile.querySelector('.spend-composer-foot');
            const chips = Array.from(tile.querySelectorAll('.spend-composer-chips .spend-chip'));
            const tb = tile.getBoundingClientRect();
            const bb = body.getBoundingClientRect();
            return {
                tileH: Math.round(tb.height),
                cardH: Math.round(card.getBoundingClientRect().height),
                bodyH: Math.round(bb.height),
                bodyBottomInside: Math.round(bb.bottom) <= Math.round(tb.bottom) + 1,
                footVisible: foot ? foot.getBoundingClientRect().bottom <= tb.bottom + 1 : false,
                chips: chips.length,
                chipSize: chips.length ? Math.round(chips[0].getBoundingClientRect().height) : 0,
            };
        }"""
    )


def test_spend_card_follows_tile_size():
    proc, url = _start_server()
    try:
        with playwright_sync.sync_playwright() as pw:
            browser = pw.chromium.launch(
                executable_path=CHROMIUM, args=["--no-sandbox", "--disable-dev-shm-usage"])
            page = browser.new_context(viewport={"width": 1500, "height": 1000}).new_page()
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            _login(page, url)
            _set_tile_height(page, 16)
            _seed_entries(page)
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.locator("text=学习者").first.click()
            page.wait_for_selector(".spend-card", timeout=15000)
            page.wait_for_timeout(700)
            page.locator("[data-spend-add]").click()
            page.wait_for_timeout(300)
            small = _metrics(page)
            # 矮砖块：记一笔表单完整可见（含日期/币种行），分类 chips 可点
            assert small["footVisible"], f"矮砖块下记一笔表单被裁掉：{small}"
            assert small["chips"] >= 6 and small["chipSize"] >= 20, f"分类 chips 不可用：{small}"
            assert small["bodyH"] >= 90, f"列表区被压扁：{small}"

            # 高砖块：列表区应跟着变高，而不是留白
            _set_tile_height(page, 34)
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.locator("text=学习者").first.click()
            page.wait_for_selector(".spend-card", timeout=15000)
            page.wait_for_timeout(700)
            page.locator("[data-spend-add]").click()
            page.wait_for_timeout(300)
            tall = _metrics(page)
            assert tall["tileH"] > small["tileH"] + 200, f"砖块没变高：{tall}"
            assert tall["bodyH"] > small["bodyH"] + 150, f"列表区没跟随模块尺寸：{small} -> {tall}"
            assert tall["bodyBottomInside"], f"列表区溢出砖块：{tall}"
            assert tall["footVisible"], f"高砖块下表单不可见：{tall}"

            # 手机上分类 chips 同样可点
            page.set_viewport_size({"width": 390, "height": 844})
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.evaluate("() => { const el = document.querySelector('[data-identity-route]'); if (el) el.click(); }")
            page.wait_for_selector(".spend-card", timeout=15000)
            page.wait_for_timeout(800)
            page.locator("[data-spend-add]").click()
            page.wait_for_timeout(300)
            mobile = _metrics(page)
            assert mobile["chips"] >= 6 and mobile["chipSize"] >= 20, f"手机端分类 chips 不可用：{mobile}"
            assert mobile["footVisible"], f"手机端记一笔表单被裁掉：{mobile}"

            assert not errors, "页面报错：" + " | ".join(errors)
            browser.close()
    finally:
        proc.terminate()
        with contextlib_suppress():
            proc.wait(timeout=10)


def contextlib_suppress():
    return contextlib.suppress(Exception)
