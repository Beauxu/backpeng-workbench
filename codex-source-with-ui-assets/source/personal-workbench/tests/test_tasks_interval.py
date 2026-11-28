"""间隔重复任务（repeat_kind=interval）+ 定时提醒的测试。

三层覆盖：
- 纯函数（clean_repeat / repeats_on / due_reminder / next_reminder_time）；
- reminder_sweep 进程内跑在临时数据目录上（照 test_smoke.py 里
  ModuleMigrationTest 的做法，不起端口）；
- HTTP 层照 test_smoke.py 的 harness：子进程 + 127.0.0.1 随机空闲端口 +
  独立数据目录，跑完即拆，绝不碰真实预览（8090）与生产数据。
"""
from __future__ import annotations

import http.cookiejar
import json
import os
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
import unittest
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from urllib.error import HTTPError
from urllib.request import HTTPCookieProcessor, Request, build_opener

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server as workbench_server
from services import clock, tasks


SCHEMA = """
CREATE TABLE identities(id INTEGER PRIMARY KEY, name TEXT NOT NULL DEFAULT '');
CREATE TABLE tasks(
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    identity_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    due_at TEXT NOT NULL DEFAULT '',
    done INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    repeat_kind TEXT NOT NULL DEFAULT 'none',
    repeat_config TEXT NOT NULL DEFAULT '{}',
    start_day TEXT NOT NULL DEFAULT '',
    last_reminded_at TEXT NOT NULL DEFAULT ''
);
CREATE TABLE task_day_state(
    task_id INTEGER NOT NULL, day TEXT NOT NULL, state TEXT NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY(task_id, day)
);
"""

# 本地口径的固定"现在"：naive 视为 clock.TZ 本地时间（与 due_reminder 约定一致）
NOW = datetime(2026, 11, 27, 10, 0)


def local_aware(naive: datetime) -> datetime:
    """把测试里的 naive 本地时间补上 clock 时区，便于断言比较。"""
    return naive.replace(tzinfo=clock.TZ) if clock.TZ else naive.astimezone()


def to_utc_str(naive_local: datetime) -> str:
    """本地 naive -> UTC ISO 串，用来验证"UTC 串也能按 clock 口径换算"。"""
    return local_aware(naive_local).astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def interval_task(minutes=20, start="2026-11-27T08:00", end="2026-11-27T22:00", **extra) -> dict:
    task = {
        "repeat_kind": "interval",
        "repeat_config": json.dumps({"minutes": minutes, "start": start, "end": end}),
        "done": 0,
    }
    task.update(extra)
    return task


class CleanRepeatIntervalTest(unittest.TestCase):
    """clean_repeat 对 interval 的校验：minutes 5..1440，起止时间必填且 end>start。"""

    def test_accepts_valid_config(self):
        kind, cfg = tasks.clean_repeat("interval", {
            "minutes": 20, "start": "2026-11-27T08:00", "end": "2026-11-27T22:00"})
        self.assertEqual(kind, "interval")
        self.assertEqual(json.loads(cfg), {"minutes": 20, "start": "2026-11-27T08:00", "end": "2026-11-27T22:00"})

    def test_accepts_cross_day_window(self):
        _, cfg = tasks.clean_repeat("interval", {
            "minutes": 30, "start": "2026-11-27T22:00", "end": "2026-11-28T08:00"})
        self.assertEqual(json.loads(cfg)["end"], "2026-11-28T08:00")

    def test_normalizes_seconds_and_json_string(self):
        _, cfg = tasks.clean_repeat("interval", json.dumps({
            "minutes": "25", "start": "2026-11-27T08:05:59", "end": "2026-11-27T18:00:00"}))
        self.assertEqual(json.loads(cfg), {"minutes": 25, "start": "2026-11-27T08:05", "end": "2026-11-27T18:00"})

    def test_accepts_minute_bounds(self):
        for minutes in (5, 1440):
            _, cfg = tasks.clean_repeat("interval", {
                "minutes": minutes, "start": "2026-11-27T08:00", "end": "2026-11-27T09:00"})
            self.assertEqual(json.loads(cfg)["minutes"], minutes)

    def test_rejects_bad_minutes(self):
        for minutes in (4, 1441, 0, -5, 20.5, "abc", "", None, True):
            with self.assertRaises(ValueError, msg=f"minutes={minutes!r} 应被拒绝"):
                tasks.clean_repeat("interval", {"minutes": minutes,
                                                "start": "2026-11-27T08:00", "end": "2026-11-27T09:00"})
        with self.assertRaises(ValueError):
            tasks.clean_repeat("interval", {})

    def test_window_is_required(self):
        # 用户要先设开始与结束时间，才有"这段时间内每 N 分钟"的语义
        for cfg in (
            {"minutes": 20},
            {"minutes": 20, "start": "2026-11-27T08:00"},
            {"minutes": 20, "end": "2026-11-27T22:00"},
            {"minutes": 20, "start": "", "end": "2026-11-27T22:00"},
        ):
            with self.assertRaises(ValueError, msg=f"{cfg} 应被拒绝"):
                tasks.clean_repeat("interval", cfg)

    def test_rejects_bad_window(self):
        bad = [
            {"minutes": 20, "start": "2026-11-27T24:00", "end": "2026-11-28T01:00"},
            {"minutes": 20, "start": "2026-11-27T08:00", "end": "2026-11-27T08:00"},  # 空窗口
            {"minutes": 20, "start": "2026-11-27T22:00", "end": "2026-11-27T08:00"},  # 反序
            {"minutes": 20, "start": "2026-11-27T08:00", "end": "2026-12-30T08:00"},  # 超 30 天
            {"minutes": 20, "start": "aa:bb", "end": "2026-11-27T09:00"},
        ]
        for cfg in bad:
            with self.assertRaises(ValueError, msg=f"{cfg} 应被拒绝"):
                tasks.clean_repeat("interval", cfg)

    def test_rejects_non_object_config(self):
        for cfg in ("not-json", "[1,2]", 42):
            with self.assertRaises(ValueError):
                tasks.clean_repeat("interval", cfg)

    def test_labels_and_kinds(self):
        self.assertIn("interval", tasks.REPEAT_KINDS)
        self.assertEqual(tasks.REPEAT_LABELS["interval"], "按间隔")


class IntervalWindowTest(unittest.TestCase):
    """interval_window：本地窗口换算，旧配置（裸 HH:MM）也能兜住。"""

    def test_window_is_local_aware(self):
        start, end = tasks.interval_window(interval_task())
        self.assertEqual(start, local_aware(datetime(2026, 11, 27, 8, 0)))
        self.assertEqual(end, local_aware(datetime(2026, 11, 27, 22, 0)))

    def test_broken_config_returns_none(self):
        for cfg in ("{}", '{"minutes": 20}', '{"minutes": 20, "start": "x", "end": "y"}'):
            task = {"repeat_kind": "interval", "repeat_config": cfg}
            self.assertEqual(tasks.interval_window(task), (None, None))

    def test_legacy_hhmm_window_crosses_midnight(self):
        task = interval_task(start="22:00", end="02:00")
        start, end = tasks.interval_window(task)
        self.assertEqual(end - start, timedelta(hours=4))


class IntervalRepeatStoreTest(unittest.TestCase):
    """create/update/repeats_on/annotate_today 的落库行为（内存 sqlite）。"""

    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA)
        self.conn.execute("INSERT INTO identities(id,name) VALUES(1,'工作者')")

    def make(self, **kwargs):
        return tasks.create(self.conn, identity_id=1, title=kwargs.pop("title", "巡检"),
                            ts="2026-11-27T00:00:00Z", **kwargs)

    def test_repeats_on_every_day(self):
        task = self.make(repeat_kind="interval", start_day="2026-11-01",
                         repeat_config={"minutes": 20,
                                        "start": "2026-11-01T08:00", "end": "2026-11-01T22:00"})
        # interval 每天都算：窗口约束由提醒器判断，不归 repeats_on 管
        self.assertTrue(tasks.repeats_on(task, date(2026, 11, 27)))
        self.assertTrue(tasks.repeats_on(task, date(2026, 11, 28)))
        self.assertFalse(tasks.repeats_on(task, date(2026, 10, 31)))

    def test_create_stores_config_and_clears_due(self):
        task = self.make(due_at="2026-12-01T10:00", repeat_kind="interval",
                         repeat_config={"minutes": 20,
                                        "start": "2026-11-27T08:00", "end": "2026-11-27T22:00"})
        self.assertEqual(task["repeat_kind"], "interval")
        self.assertEqual(json.loads(task["repeat_config"]),
                         {"minutes": 20, "start": "2026-11-27T08:00", "end": "2026-11-27T22:00"})
        self.assertEqual(task["due_at"], "")
        self.assertEqual(task["start_day"], clock.day_str())

    def test_update_switches_kind_with_config(self):
        plain = self.make()
        result = tasks.update(self.conn, plain["id"], {
            "repeat_kind": "interval",
            "repeat_config": {"minutes": 30,
                              "start": "2026-11-27T09:00", "end": "2026-11-27T12:00"},
        })
        task = result["task"]
        self.assertEqual(task["repeat_kind"], "interval")
        self.assertEqual(json.loads(task["repeat_config"])["minutes"], 30)

    def test_update_config_only(self):
        task = self.make(repeat_kind="interval",
                         repeat_config={"minutes": 20,
                                        "start": "2026-11-27T08:00", "end": "2026-11-27T22:00"})
        result = tasks.update(self.conn, task["id"], {
            "repeat_config": {"minutes": 45,
                              "start": "2026-11-27T09:00", "end": "2026-11-27T18:00"},
        })
        self.assertEqual(json.loads(result["task"]["repeat_config"]),
                         {"minutes": 45, "start": "2026-11-27T09:00", "end": "2026-11-27T18:00"})

    def test_update_config_only_validates(self):
        task = self.make(repeat_kind="interval",
                         repeat_config={"minutes": 20,
                                        "start": "2026-11-27T08:00", "end": "2026-11-27T22:00"})
        with self.assertRaises(ValueError):
            tasks.update(self.conn, task["id"], {"repeat_config": {"minutes": 1}})
        # 只改窗口不填全也拒绝
        with self.assertRaises(ValueError):
            tasks.update(self.conn, task["id"], {"repeat_config": {"minutes": 20, "start": "2026-11-27T08:00"}})

    def test_annotate_today_adds_next_reminder(self):
        task = self.make(repeat_kind="interval",
                         repeat_config={"minutes": 20,
                                        "start": "2026-11-27T08:00", "end": "2026-11-27T22:00"})
        rows = [dict(r) for r in self.conn.execute("SELECT * FROM tasks")]
        annotated = tasks.annotate_today(self.conn, rows, date(2026, 11, 28),
                                         lambda day: True, now_local=NOW)
        self.assertTrue(annotated[0]["applies_today"])
        self.assertTrue(annotated[0]["next_reminder_at"])
        plain = self.make(title="普通")
        rows = [dict(r) for r in self.conn.execute("SELECT * FROM tasks WHERE id=?", (plain["id"],))]
        annotated = tasks.annotate_today(self.conn, rows, date(2026, 11, 28), lambda day: True)
        self.assertNotIn("next_reminder_at", annotated[0])


class DueReminderTest(unittest.TestCase):
    """due_reminder：只在自己设的起止时间内提醒。"""

    def test_fires_inside_window_without_last(self):
        due = tasks.due_reminder(interval_task(), NOW, "")
        self.assertEqual(due, local_aware(NOW))

    def test_before_window_never_fires(self):
        task = interval_task(start="2026-11-27T12:00", end="2026-11-27T14:00")
        self.assertIsNone(tasks.due_reminder(task, NOW, ""))
        self.assertIsNone(tasks.due_reminder(task, NOW.replace(hour=11, minute=59), ""))

    def test_after_window_never_fires(self):
        task = interval_task(start="2026-11-26T08:00", end="2026-11-26T22:00")
        self.assertIsNone(tasks.due_reminder(task, NOW, ""))
        task = interval_task()
        self.assertIsNone(tasks.due_reminder(task, NOW.replace(hour=22, minute=1), ""))

    def test_window_edges_are_inclusive(self):
        task = interval_task(start="2026-11-27T08:00", end="2026-11-27T22:00")
        self.assertIsNone(tasks.due_reminder(task, NOW.replace(hour=7, minute=59), ""))
        self.assertIsNotNone(tasks.due_reminder(task, NOW.replace(hour=8, minute=0), ""))
        self.assertIsNotNone(tasks.due_reminder(task, NOW.replace(hour=22, minute=0), ""))
        self.assertIsNone(tasks.due_reminder(task, NOW.replace(hour=22, minute=1), ""))

    def test_cross_day_window(self):
        task = interval_task(start="2026-11-26T22:00", end="2026-11-27T02:00")
        self.assertIsNotNone(tasks.due_reminder(task, NOW.replace(hour=1, minute=30), ""))
        self.assertIsNone(tasks.due_reminder(task, NOW.replace(hour=3), ""))

    def test_interval_not_elapsed_returns_none(self):
        last = (NOW - timedelta(minutes=10)).isoformat()
        self.assertIsNone(tasks.due_reminder(interval_task(minutes=20), NOW, last))

    def test_interval_elapsed_fires(self):
        task = interval_task(minutes=20)
        exact = (NOW - timedelta(minutes=20)).isoformat()
        overdue = (NOW - timedelta(minutes=45)).isoformat()
        self.assertEqual(tasks.due_reminder(task, NOW, exact), local_aware(NOW))
        self.assertEqual(tasks.due_reminder(task, NOW, overdue), local_aware(NOW))

    def test_utc_last_is_converted_not_string_compared(self):
        task = interval_task(minutes=20)
        recent_utc = to_utc_str(NOW - timedelta(minutes=10))
        elapsed_utc = to_utc_str(NOW - timedelta(minutes=20))
        self.assertTrue(recent_utc.endswith("Z"))
        self.assertIsNone(tasks.due_reminder(task, NOW, recent_utc))
        self.assertIsNotNone(tasks.due_reminder(task, NOW, elapsed_utc))

    def test_last_from_task_dict_when_param_omitted(self):
        task = interval_task(minutes=20, last_reminded_at=(NOW - timedelta(minutes=5)).isoformat())
        self.assertIsNone(tasks.due_reminder(task, NOW))

    def test_quiet_when_done_or_skipped_today(self):
        for extra in ({"done": 1}, {"effective_done": True},
                      {"today_state": "done"}, {"today_state": "skip"}):
            self.assertIsNone(tasks.due_reminder(interval_task(**extra), NOW, ""), msg=f"{extra} 应静默")

    def test_non_interval_and_bad_config_never_fire(self):
        self.assertIsNone(tasks.due_reminder({"repeat_kind": "daily", "repeat_config": "{}", "done": 0}, NOW, ""))
        broken = interval_task()
        broken["repeat_config"] = json.dumps({"minutes": 0})
        self.assertIsNone(tasks.due_reminder(broken, NOW, ""))


class NextReminderTimeTest(unittest.TestCase):
    """next_reminder_at 的展示口径：窗口前=开始时间，窗口内=None/时间，窗口后=None。"""

    def due(self, value):
        return datetime.fromisoformat(value)

    def test_inside_window_never_reminded_is_now(self):
        self.assertEqual(self.due(tasks.next_reminder_time(interval_task(), NOW, "")), local_aware(NOW))

    def test_before_window_is_start(self):
        task = interval_task(start="2026-11-27T12:00", end="2026-11-27T14:00")
        nxt = self.due(tasks.next_reminder_time(task, NOW, ""))
        self.assertEqual((nxt.day, nxt.hour, nxt.minute), (27, 12, 0))

    def test_after_window_is_none(self):
        task = interval_task(start="2026-11-26T08:00", end="2026-11-26T22:00")
        self.assertIsNone(tasks.next_reminder_time(task, NOW, ""))
        self.assertIsNone(tasks.next_reminder_time(interval_task(), NOW.replace(hour=23), ""))

    def test_respects_last_plus_minutes(self):
        last = local_aware(NOW.replace(hour=9, minute=50)).isoformat()
        nxt = self.due(tasks.next_reminder_time(interval_task(minutes=20), NOW.replace(hour=9, minute=55), last))
        self.assertEqual((nxt.day, nxt.hour, nxt.minute), (27, 10, 10))

    def test_last_plus_minutes_past_window_end_is_none(self):
        task = interval_task(minutes=20, start="2026-11-27T08:00", end="2026-11-27T22:00")
        last = local_aware(NOW.replace(hour=21, minute=50)).isoformat()
        # 21:50 + 20 = 22:10，已超出 22:00 的窗口
        self.assertIsNone(tasks.next_reminder_time(task, NOW.replace(hour=21, minute=55), last))

    def test_done_returns_none(self):
        self.assertIsNone(tasks.next_reminder_time(interval_task(today_state="done"), NOW, ""))
        self.assertIsNone(tasks.next_reminder_time(interval_task(done=1), NOW, ""))

    def test_non_interval_returns_none(self):
        self.assertIsNone(tasks.next_reminder_time({"repeat_kind": "daily"}, NOW, ""))
        self.assertIsNone(tasks.next_reminder_time({"repeat_kind": "none"}, NOW, ""))


class ReminderSweepTest(unittest.TestCase):
    """server.reminder_sweep：推进 last_reminded_at + 走 publish_notification。

    进程内跑在临时数据目录上（照 test_smoke.py 的 ModuleMigrationTest 写法），
    不起 HTTP、不碰真实数据目录。
    """

    def setUp(self):
        self._original = (workbench_server.DATA_DIR, workbench_server.DB_PATH,
                          workbench_server.KEY_PATH)
        self.temp = tempfile.TemporaryDirectory(prefix="reminder-sweep-")
        root = Path(self.temp.name)
        workbench_server.DATA_DIR = root
        workbench_server.DB_PATH = root / "workbench.db"
        workbench_server.KEY_PATH = root / "encryption.key"
        workbench_server.initialize_db()

    def tearDown(self):
        workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH = self._original
        self.temp.cleanup()

    def make_interval(self, title="汇报进度", **cfg):
        now = clock.now().replace(microsecond=0)
        config = {"minutes": 20,
                  "start": (now - timedelta(hours=1)).isoformat(timespec="minutes"),
                  "end": (now + timedelta(hours=2)).isoformat(timespec="minutes")}
        config.update(cfg)
        with workbench_server.db_connect() as conn:
            identity_id = conn.execute("SELECT id FROM identities ORDER BY id LIMIT 1").fetchone()[0]
            return tasks.create(conn, identity_id=identity_id, title=title,
                                repeat_kind="interval", repeat_config=config)

    def test_fires_once_then_throttles_by_minutes(self):
        task = self.make_interval()
        now = clock.now().replace(microsecond=0)
        self.assertEqual(workbench_server.reminder_sweep(now_local=now), 1)
        with workbench_server.db_connect() as conn:
            row = conn.execute("SELECT last_reminded_at FROM tasks WHERE id=?", (task["id"],)).fetchone()
            notice = conn.execute(
                "SELECT title,body,event_type FROM notifications ORDER BY id DESC LIMIT 1").fetchone()
        self.assertEqual(row["last_reminded_at"], now.isoformat())
        self.assertEqual(notice["title"], "汇报进度")
        self.assertIn("每 20 分钟", notice["body"])
        self.assertEqual(notice["event_type"], "tasks.interval.reminder")
        # 未到间隔不再提醒；到点后再次提醒并推进时间戳
        self.assertEqual(workbench_server.reminder_sweep(now_local=now + timedelta(minutes=5)), 0)
        self.assertEqual(workbench_server.reminder_sweep(now_local=now + timedelta(minutes=20)), 1)
        with workbench_server.db_connect() as conn:
            row = conn.execute("SELECT last_reminded_at FROM tasks WHERE id=?", (task["id"],)).fetchone()
        self.assertEqual(row["last_reminded_at"], (now + timedelta(minutes=20)).isoformat())

    def test_respects_window(self):
        base = clock.now().replace(microsecond=0)
        start = (base - timedelta(hours=1)).isoformat(timespec="minutes")
        end = (base + timedelta(hours=1)).isoformat(timespec="minutes")
        self.make_interval(start=start, end=end)
        # 窗口开始前：不提醒
        self.assertEqual(workbench_server.reminder_sweep(now_local=base - timedelta(hours=2)), 0)
        # 窗口内：提醒一次
        self.assertEqual(workbench_server.reminder_sweep(now_local=base), 1)
        # 窗口结束后：不再提醒
        self.assertEqual(workbench_server.reminder_sweep(now_local=base + timedelta(hours=2)), 0)

    def test_skips_when_today_done(self):
        task = self.make_interval()
        now = clock.now().replace(microsecond=0)
        with workbench_server.db_connect() as conn:
            tasks.set_day_state(conn, task["id"], now.date(), "done")
        self.assertEqual(workbench_server.reminder_sweep(now_local=now), 0)

    def test_ignores_non_interval_tasks(self):
        with workbench_server.db_connect() as conn:
            identity_id = conn.execute("SELECT id FROM identities ORDER BY id LIMIT 1").fetchone()[0]
            tasks.create(conn, identity_id=identity_id, title="每天喝水", repeat_kind="daily")
        self.assertEqual(workbench_server.reminder_sweep(now_local=clock.now()), 0)


class TasksIntervalApiTest(unittest.TestCase):
    """/api/tasks 与 /api/data 返回 next_reminder_at（子进程 + 随机空闲端口）。"""

    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="tasks-interval-api-")
        cls.data_dir = Path(cls.temp.name)
        with socket.socket() as sock:
            sock.bind(("127.0.0.1", 0))
            cls.port = sock.getsockname()[1]
        cls.base = f"http://127.0.0.1:{cls.port}"
        env = os.environ.copy()
        env.update({
            "WORKBENCH_DATA_DIR": str(cls.data_dir),
            "WORKBENCH_HOST": "127.0.0.1",
            "PORT": str(cls.port),
            "WORKBENCH_COOKIE_SECURE": "0",
            "WORKBENCH_REMINDERS": "0",  # HTTP 用例不依赖巡检线程，保持确定性
        })
        env.pop("WORKBENCH_DEV_RELOAD", None)  # 子进程不许自重启/读 override
        cls.proc = subprocess.Popen(
            [sys.executable, str(ROOT / "server.py")], cwd=ROOT, env=env,
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        cls.jar = http.cookiejar.CookieJar()
        cls.client = build_opener(HTTPCookieProcessor(cls.jar))
        for _ in range(60):
            try:
                with cls.client.open(cls.base + "/health", timeout=1) as response:
                    if response.status == 200:
                        break
            except Exception:
                if cls.proc.poll() is not None:
                    raise RuntimeError("Test server exited before becoming ready")
                time.sleep(.1)
        else:
            raise RuntimeError("Test server did not become ready")

    @classmethod
    def tearDownClass(cls):
        cls.proc.terminate()
        try:
            cls.proc.wait(timeout=4)
        except subprocess.TimeoutExpired:
            cls.proc.kill()
            cls.proc.wait(timeout=4)
        cls.temp.cleanup()

    def call(self, path, method="GET", body=None):
        headers = {"Accept": "application/json"}
        if body is not None:
            headers["Content-Type"] = "application/json"
        if method.upper() != "GET":
            headers["Origin"] = self.base
        request = Request(self.base + path,
                          data=json.dumps(body).encode() if body is not None else None,
                          method=method, headers=headers)
        try:
            with self.client.open(request, timeout=5) as response:
                raw = response.read()
                return response.status, json.loads(raw) if raw else {}
        except HTTPError as exc:
            raw = exc.read()
            return exc.code, json.loads(raw) if raw else {}

    def test_interval_task_api_contract(self):
        status, _ = self.call("/api/setup", "POST", {"password": "test-passphrase-839"})
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        identity_id = next(x for x in data["identities"] if x["name"] == "工作者")["id"]

        # 非法 minutes / 非法窗口 -> 400，文案沿用 clean_repeat
        status, payload = self.call("/api/tasks", "POST", {
            "title": "看火", "identity_id": identity_id,
            "repeat_kind": "interval", "repeat_config": {"minutes": 3},
        })
        self.assertEqual(status, 400)
        self.assertIn("Interval minutes", payload.get("error", ""))
        # 只有分钟数、没给起止时间 -> 400（窗口现在是必填）
        status, payload = self.call("/api/tasks", "POST", {
            "title": "看火", "identity_id": identity_id,
            "repeat_kind": "interval", "repeat_config": {"minutes": 20},
        })
        self.assertEqual(status, 400)
        self.assertIn("interval window", payload.get("error", ""))
        status, _ = self.call("/api/tasks", "POST", {
            "title": "看火", "identity_id": identity_id,
            "repeat_kind": "interval",
            "repeat_config": {"minutes": 20, "start": "2026-11-27T22:00", "end": "2026-11-27T08:00"},
        })
        self.assertEqual(status, 400)

        # 合法创建 -> 201，任务带 next_reminder_at（仅 interval 有）
        now = clock.now().replace(second=0, microsecond=0, tzinfo=None)
        window_start = (now - timedelta(hours=1)).isoformat(timespec="minutes")
        window_end = (now + timedelta(hours=1)).isoformat(timespec="minutes")
        status, payload = self.call("/api/tasks", "POST", {
            "title": "每 20 分钟检查一次", "identity_id": identity_id,
            "due_at": "2026-12-01",
            "repeat_kind": "interval",
            "repeat_config": {"minutes": 20, "start": window_start, "end": window_end},
        })
        self.assertEqual(status, 201)
        task = payload["task"]
        self.assertEqual(task["repeat_kind"], "interval")
        self.assertEqual(json.loads(task["repeat_config"]),
                         {"minutes": 20, "start": window_start, "end": window_end})
        self.assertEqual(task["due_at"], "")  # 重复任务不落截止日
        self.assertTrue(task.get("next_reminder_at"))
        datetime.fromisoformat(task["next_reminder_at"])  # 本地 ISO 可解析

        # /api/data（UI 实际数据源）同样带 next_reminder_at；普通任务没有
        status, data = self.call("/api/data")
        served = next(x for x in data["tasks"] if x["id"] == task["id"])
        self.assertTrue(served["next_reminder_at"])
        self.assertTrue(served["applies_today"])
        plain = next(x for x in data["tasks"] if x["repeat_kind"] == "none")
        self.assertFalse(plain.get("next_reminder_at"))

        # 只调配置不换规则：PUT /api/tasks/{id} 存下新 minutes
        status, _ = self.call(f"/api/tasks/{task['id']}", "PUT",
                              {"repeat_config": {"minutes": 30, "start": window_start,
                                                 "end": window_end}})
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        served = next(x for x in data["tasks"] if x["id"] == task["id"])
        self.assertEqual(json.loads(served["repeat_config"])["minutes"], 30)
        self.assertTrue(served["next_reminder_at"])


if __name__ == "__main__":
    unittest.main(verbosity=2)
