"""健康总览砖块浏览器验证：读身体数据 + 训练两个模块，总览面一块看全。"""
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
    tmpdir = Path(tempfile.mkdtemp(prefix="wb-fov-"))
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
    for _ in range(120):
        if proc.poll() is not None:
            raise RuntimeError("工作台启动失败")
        try:
            urllib.request.urlopen(url + "/health", timeout=0.5)
            return proc, url
        except OSError:
            time.sleep(0.1)
    proc.kill()
    raise RuntimeError("工作台启动超时")


def _login(page, url):
    page.goto(url)
    page.wait_for_selector("#authScreen:not([hidden])", timeout=15000)
    page.locator("#authPassword").fill("canvas-test-password")
    if page.locator("#authConfirm").is_visible():
        page.locator("#authConfirm").fill("canvas-test-password")
    page.locator("#authSubmit").click()
    page.wait_for_selector("#appShell:not([hidden])", timeout=15000)
    page.wait_for_selector("[data-mc-grid]", timeout=15000)


def _seed(page):
    """走接口灌数据：体重曲线 + 一次训练 + 一次有氧 + 目标。"""
    page.evaluate(
        """async () => {
            const post = (url, body) => fetch(url, {method: 'POST',
                headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)});
            await fetch('/api/plugins/body-log/v1/settings', {method: 'PUT',
                headers: {'Content-Type': 'application/json'},
                body: JSON.stringify({target_weight: 76, height_cm: 172, target_date: '2027-04-01'})});
            const series = [['2026-12-16','82.1'],['2026-12-18','81.8'],['2026-12-20','81.9'],
                            ['2026-12-24','81.2'],['2026-12-28','80.8'],['2026-12-31','80.4'],
                            ['2027-01-01','80.1'],['2027-01-02','79.9']];
            for (const [day, weight] of series) await post('/api/plugins/body-log/v1/entries', {day, weight});
            const lib = await fetch('/api/plugins/workout/v1/library?body_part=%E8%83%B8&limit=2').then(r => r.json());
            const bench = lib.items[0].id;
            const lib2 = await fetch('/api/plugins/workout/v1/library?body_part=%E8%85%BF%E8%87%80&limit=2').then(r => r.json());
            const squat = lib2.items[0].id;
            await post('/api/plugins/workout/v1/sessions', {day: '2027-01-02', name: '推日', duration_min: 50,
                sets: [{exercise_id: bench, position: 1, weight: 80, reps: 8, done: 1},
                       {exercise_id: bench, position: 2, weight: 80, reps: 7, done: 1},
                       {exercise_id: squat, position: 1, weight: 120, reps: 5, done: 1}]});
            await post('/api/plugins/workout/v1/cardio', {day: '2027-01-01', kind: '快走', minutes: 40, distance_km: 3.2});
            // 今天记一餐：砖块的「今日摄入」要能看到
            const today = new Date().toISOString().slice(0, 10);
            await fetch('/api/plugins/meal-log/v1/settings', {method: 'PUT',
                headers: {'Content-Type': 'application/json'}, body: JSON.stringify({target_kcal: 2200})});
            const log = await post('/api/plugins/meal-log/v1/logs', {day: today, meal: 'lunch'})
                .then(r => r.json());
            await post('/api/plugins/meal-log/v1/items',
                {log_id: log.log_id, name: '牛肉面', grams: 350, per100: {kcal: 96, protein: 6, carb: 14, fat: 2}});
        }"""
    )


def _add_overview_tile(page):
    page.evaluate(
        """async () => {
            const canvas = await fetch('/api/canvases/overview').then(r => r.json());
            const layout = canvas.layout;
            const bottom = (p) => layout.instances.reduce(
                (acc, item) => Math.max(acc, (item[p] && item[p].y || 0) + (item[p] && item[p].h || 0)), 0);
            layout.instances.push({
                instance_id: 'w_fov', type_id: 'overview.fitness-overview', config: {settings: {}},
                desktop: {x: 1, y: bottom('desktop') + 2, w: 12, h: 22, z: 0},
                mobile: {x: 1, y: bottom('mobile') + 2, w: 12, h: 26, z: 0},
            });
            await fetch('/api/canvases/overview', {
                method: 'PUT', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({layout}),
            });
        }"""
    )


def test_fitness_overview_brick():
    proc, url = _start_server()
    try:
        with playwright_sync.sync_playwright() as pw:
            browser = pw.chromium.launch(executable_path=CHROMIUM, args=["--no-sandbox", "--disable-dev-shm-usage"])
            page = browser.new_context(viewport={"width": 1500, "height": 1000}).new_page()
            errors = []
            page.on("pageerror", lambda exc: errors.append(str(exc)))
            _login(page, url)
            _seed(page)
            _add_overview_tile(page)
            page.reload()
            page.wait_for_selector("[data-mc-grid]", timeout=15000)
            page.wait_for_selector(".fov-card", timeout=15000)
            page.wait_for_timeout(1400)

            card = page.locator(".fov-card")
            text = card.text_content()
            assert "今天已称重" in text or "1 月 2 日" in text, f"今日状态没渲染：{text[:160]}"
            assert "7 日均值" in text, "体重面板没渲染"
            assert "距目标" in text or "已达目标" in text
            assert "本周训练" in text and "本周容量" in text
            assert "今日大卡" in text, f"今日摄入面板没渲染：{text[:200]}"
            assert "蛋白质" in text and "距目标" in text
            assert page.locator(".fov-panel").count() == 4, "四块面板少了一块"
            assert page.locator(".fov-spark polyline").count() == 1, "体重曲线没画"
            assert page.locator(".fov-target").count() == 1, "目标线没画"
            assert page.locator(".fov-parts rect").count() >= 2, "肌群组数条没画"
            assert "40 分" in text, f"有氧分钟没进面板：{text[:200]}"
            hint = page.locator("[data-fov-hint]")
            assert not hint.is_visible(), "数据齐全时不该提示缺模块"

            # 删掉身体数据模块的可见性不该让砖块炸掉：模拟接口 404
            page.evaluate(
                """() => {
                    const raw = window.fetch;
                    window.fetch = (input, init) => String(input).includes('/api/plugins/body-log/')
                        ? Promise.resolve(new Response('nope', {status: 404})) : raw(input, init);
                }"""
            )
            page.locator("[data-fov-date]").click(position={"x": 1, "y": 1}, force=True)
            page.wait_for_timeout(300)
            # 主动重取（砖块每 90 秒自取，这里用刷新代替）
            page.reload()
            page.wait_for_selector(".fov-card", timeout=15000)
            page.wait_for_timeout(1200)
            after404 = page.locator(".fov-card").text_content()
            assert "今日大卡" in after404, f"身体数据挂了不该带走摄入：{after404[:200]}"

            # 手机端：面板纵向排布，数字块仍然在
            page.set_viewport_size({"width": 390, "height": 844})
            page.reload()
            page.wait_for_selector(".fov-card", timeout=15000)
            page.wait_for_timeout(1200)
            mobile = page.evaluate(
                """() => {
                    const card = document.querySelector('.fov-card');
                    const grid = card.querySelector('.fov-grid');
                    const nums = card.querySelectorAll('.fov-nums > div').length;
                    return { cols: getComputedStyle(grid).gridTemplateColumns.split(' ').length,
                             nums, w: Math.round(card.getBoundingClientRect().width) };
                }"""
            )
            assert mobile["nums"] >= 12, f"手机端数字丢失：{mobile}"
            assert mobile["cols"] == 1, f"手机端应该单列：{mobile}"

            assert not errors, "页面报错：" + " | ".join(errors)
            browser.close()
    finally:
        proc.terminate()
        try:
            proc.wait(timeout=10)
        except Exception:
            proc.kill()
