"""间隔提醒 + 重复规则叠加的测试。

间隔提醒不是一种重复规则，而是叠在规则之上的一层：
规则（每天/工作日/按排班/每周/不重复）决定"哪天要做"，间隔层决定
"那天窗口内每 N 分钟催一次"。所以这里的重点用例是**叠加**——按排班的任务
只在上班日提醒，休息日一条都不发。

三层覆盖：
- 纯函数（clean_interval_config / occurs_on / interval_window / due_reminder / next_reminder_time）
- reminder_sweep 进程内跑在临时数据目录上（照 test_smoke.py 的写法，不起端口）
- HTTP 层照 test_smoke.py 的 harness：子进程 + 随机空闲端口 + 独立数据目录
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
    interval_config TEXT NOT NULL DEFAULT '',
    last_reminded_at TEXT NOT NULL DEFAULT '',
    attachments TEXT NOT NULL DEFAULT '[]'
);
CREATE TABLE task_day_state(
    task_id INTEGER NOT NULL, day TEXT NOT NULL, state TEXT NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY(task_id, day)
);
"""

# 2026-11-27 是周五；本地口径固定"现在"
NOW = datetime(2026, 11, 27, 10, 0)


def local_aware(naive: datetime) -> datetime:
    return naive.replace(tzinfo=clock.TZ) if clock.TZ else naive.astimezone()


def to_utc_str(naive_local: datetime) -> str:
    return local_aware(naive_local).astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def interval_task(minutes=20, start="08:00", end="18:00", **extra) -> dict:
    """一条"每天 + 间隔层"的任务字典（纯函数用例用）。"""
    task = {
        "repeat_kind": "daily",
        "repeat_config": "{}",
        "start_day": "2026-11-01",
        "interval_config": json.dumps({"minutes": minutes, "start": start, "end": end}),
        "done": 0,
    }
    task.update(extra)
    return task


def weekday_check(day) -> bool:
    return day.isoweekday() <= 5


class CleanIntervalConfigTest(unittest.TestCase):
    """间隔层配置：分钟 5..1440，起止钟点必填，end <= start 表示跨午夜。"""

    def clean(self, cfg):
        return json.loads(tasks.clean_interval_config(cfg))

    def test_accepts_hhmm(self):
        self.assertEqual(self.clean({"minutes": 20, "start": "09:00", "end": "18:00"}),
                         {"minutes": 20, "start": "09:00", "end": "18:00"})

    def test_normalizes_legacy_datetime_local(self):
        # 旧前端传的是 datetime-local / 带秒 ISO：只保留钟面
        self.assertEqual(self.clean({"minutes": "25", "start": "2026-11-27T08:05:59",
                                     "end": "2026-11-27T18:00:00Z"}),
                         {"minutes": 25, "start": "08:05", "end": "18:00"})

    def test_cross_midnight_is_end_before_start(self):
        self.assertEqual(self.clean({"minutes": 30, "start": "22:00", "end": "02:00"}),
                         {"minutes": 30, "start": "22:00", "end": "02:00"})

    def test_empty_switches_the_layer_off(self):
        for cfg in (None, "", {}, "  ", {"minutes": 0, "start": "", "end": ""}):
            self.assertEqual(tasks.clean_interval_config(cfg), "", msg=f"{cfg!r} 应关闭间隔层")

    def test_rejects_bad_minutes(self):
        for minutes in (4, 1441, 0, -5, 20.5, "abc", "", None, True):
            with self.assertRaises(ValueError, msg=f"minutes={minutes!r}"):
                tasks.clean_interval_config({"minutes": minutes, "start": "09:00", "end": "18:00"})

    def test_requires_both_ends(self):
        for cfg in ({"minutes": 20}, {"minutes": 20, "start": "09:00"},
                    {"minutes": 20, "end": "18:00"}, {"minutes": 20, "start": "", "end": "18:00"}):
            with self.assertRaises(ValueError, msg=f"{cfg} 应被拒绝"):
                tasks.clean_interval_config(cfg)

    def test_rejects_bad_times_and_empty_window(self):
        for cfg in ({"minutes": 20, "start": "24:00", "end": "18:00"},
                    {"minutes": 20, "start": "aa", "end": "18:00"},
                    {"minutes": 20, "start": "09:00", "end": "09:00"}):
            with self.assertRaises(ValueError, msg=f"{cfg} 应被拒绝"):
                tasks.clean_interval_config(cfg)

    def test_rejects_non_object(self):
        for cfg in ("not-json", "[1,2]", 42):
            with self.assertRaises(ValueError):
                tasks.clean_interval_config(cfg)


class RepeatKindTest(unittest.TestCase):
    def test_interval_is_no_longer_a_repeat_rule(self):
        self.assertNotIn("interval", tasks.REPEAT_KINDS)
        self.assertNotIn("interval", tasks.REPEAT_LABELS)
        with self.assertRaises(ValueError):
            tasks.clean_repeat("interval", {"minutes": 20, "start": "09:00", "end": "18:00"})


class WindowTest(unittest.TestCase):
    """当前这一轮窗口：按每天的钟点重复，支持跨午夜。"""

    def test_inside_window(self):
        start, end = tasks.interval_window(interval_task(), NOW)
        self.assertEqual(start, local_aware(datetime(2026, 11, 27, 8, 0)))
        self.assertEqual(end, local_aware(datetime(2026, 11, 27, 18, 0)))

    def test_outside_window(self):
        task = interval_task(start="12:00", end="14:00")
        self.assertEqual(tasks.interval_window(task, NOW), (None, None))
        self.assertEqual(tasks.interval_window(interval_task(), NOW.replace(hour=18, minute=1)), (None, None))

    def test_cross_midnight_belongs_to_previous_day(self):
        task = interval_task(start="22:00", end="02:00")
        start, end = tasks.interval_window(task, NOW.replace(hour=1, minute=30))
        self.assertEqual(start, local_aware(datetime(2026, 11, 26, 22, 0)))
        self.assertEqual(end, local_aware(datetime(2026, 11, 27, 2, 0)))

    def test_broken_config_returns_none(self):
        for raw in ("{}", '{"minutes": 20}', '{"minutes": 20, "start": "x", "end": "18:00"}'):
            task = {"repeat_kind": "daily", "interval_config": raw}
            self.assertEqual(tasks.interval_window(task, NOW), (None, None))


class OccursOnTest(unittest.TestCase):
    """哪天要做：重复规则说了算，一次性任务只在自己那天。"""

    def test_daily_every_day(self):
        task = interval_task()
        self.assertTrue(tasks.occurs_on(task, date(2026, 11, 27)))
        self.assertTrue(tasks.occurs_on(task, date(2026, 11, 28)))
        self.assertFalse(tasks.occurs_on(task, date(2026, 10, 31)))

    def test_shift_follows_the_roster(self):
        task = interval_task(repeat_kind="shift")
        self.assertTrue(tasks.occurs_on(task, date(2026, 11, 27), True))
        self.assertFalse(tasks.occurs_on(task, date(2026, 11, 27), False))

    def test_one_off_uses_due_day(self):
        task = {"repeat_kind": "none", "due_at": "2026-11-27T09:00", "created_at": "2026-11-01T09:00:00Z"}
        self.assertTrue(tasks.occurs_on(task, date(2026, 11, 27)))
        self.assertFalse(tasks.occurs_on(task, date(2026, 11, 28)))

    def test_one_off_without_due_uses_created_day(self):
        task = {"repeat_kind": "none", "due_at": "", "created_at": "2026-11-27T09:00:00Z"}
        self.assertTrue(tasks.occurs_on(task, date(2026, 11, 27)))
        self.assertFalse(tasks.occurs_on(task, date(2026, 11, 26)))


class DueReminderTest(unittest.TestCase):
    """due_reminder：间隔层 + 重复规则叠加后才决定发不发。"""

    def test_fires_inside_window(self):
        self.assertEqual(tasks.due_reminder(interval_task(), NOW, ""), local_aware(NOW))

    def test_shift_task_only_reminds_on_workdays(self):
        # 这就是"间隔和按排班同时生效"：规则说今天休息 -> 一条都不发
        task = interval_task(repeat_kind="shift")
        self.assertIsNone(tasks.due_reminder(task, NOW, "", workday_for=lambda day: False))
        self.assertIsNotNone(tasks.due_reminder(task, NOW, "", workday_for=weekday_check))

    def test_workday_rule_skips_weekend(self):
        task = interval_task(repeat_kind="workday")
        saturday = datetime(2026, 11, 28, 10, 0)
        self.assertIsNone(tasks.due_reminder(task, saturday, ""))
        self.assertIsNotNone(tasks.due_reminder(task, NOW, ""))

    def test_weekly_rule_skips_unselected_days(self):
        task = interval_task(repeat_kind="weekly",
                             repeat_config=json.dumps({"weekdays": [1]}))  # 周一
        self.assertIsNone(tasks.due_reminder(task, NOW, ""))

    def test_one_off_task_stops_after_its_day(self):
        task = interval_task(repeat_kind="none", due_at="2026-11-27T09:00",
                             created_at="2026-11-27T08:00:00Z")
        self.assertIsNotNone(tasks.due_reminder(task, NOW, ""))
        self.assertIsNone(tasks.due_reminder(task, NOW + timedelta(days=1), ""))

    def test_throttle_by_minutes(self):
        task = interval_task(minutes=20)
        self.assertIsNone(tasks.due_reminder(task, NOW, (NOW - timedelta(minutes=10)).isoformat()))
        self.assertIsNotNone(tasks.due_reminder(task, NOW, (NOW - timedelta(minutes=20)).isoformat()))

    def test_new_window_restarts_the_throttle(self):
        # 昨天 17:50 提醒过：今天 08:00 进新窗口就该立刻响，不受 20 分钟限制
        task = interval_task(minutes=20)
        yesterday = local_aware(datetime(2026, 11, 26, 17, 50)).isoformat()
        self.assertIsNotNone(tasks.due_reminder(task, datetime(2026, 11, 27, 8, 0), yesterday))

    def test_utc_last_is_converted(self):
        task = interval_task(minutes=20)
        self.assertIsNone(tasks.due_reminder(task, NOW, to_utc_str(NOW - timedelta(minutes=10))))
        self.assertIsNotNone(tasks.due_reminder(task, NOW, to_utc_str(NOW - timedelta(minutes=20))))

    def test_quiet_when_done_or_skipped(self):
        for extra in ({"done": 1}, {"effective_done": True},
                      {"today_state": "done"}, {"today_state": "skip"}):
            self.assertIsNone(tasks.due_reminder(interval_task(**extra), NOW, ""), msg=f"{extra}")

    def test_without_interval_layer_never_fires(self):
        for task in ({"repeat_kind": "daily", "interval_config": "", "done": 0},
                     {"repeat_kind": "daily", "interval_config": '{"minutes": 0}'}):
            self.assertIsNone(tasks.due_reminder(task, NOW, ""))


class NextReminderTimeTest(unittest.TestCase):
    def due(self, value):
        return datetime.fromisoformat(value)

    def test_inside_window_without_history_is_now(self):
        self.assertEqual(self.due(tasks.next_reminder_time(interval_task(), NOW, "")), local_aware(NOW))

    def test_before_window_is_window_start(self):
        nxt = self.due(tasks.next_reminder_time(interval_task(start="12:00", end="14:00"), NOW, ""))
        self.assertEqual((nxt.day, nxt.hour), (27, 12))

    def test_shift_rest_day_points_at_next_workday(self):
        # 周五 18:30 已过窗口 + 周六周日休息 -> 下周一九点
        task = interval_task(repeat_kind="shift", start="09:00", end="18:00")
        nxt = self.due(tasks.next_reminder_time(task, datetime(2026, 11, 27, 18, 30), "",
                                                workday_for=weekday_check))
        self.assertEqual((nxt.month, nxt.day, nxt.hour, nxt.minute), (11, 30, 9, 0))

    def test_respects_last_plus_minutes(self):
        last = local_aware(datetime(2026, 11, 27, 9, 50)).isoformat()
        nxt = self.due(tasks.next_reminder_time(interval_task(minutes=20), datetime(2026, 11, 27, 9, 55), last))
        self.assertEqual((nxt.hour, nxt.minute), (10, 10))

    def test_done_returns_none(self):
        self.assertIsNone(tasks.next_reminder_time(interval_task(today_state="done"), NOW, ""))

    def test_without_interval_returns_none(self):
        self.assertIsNone(tasks.next_reminder_time({"repeat_kind": "daily"}, NOW, ""))


class StoreTest(unittest.TestCase):
    """落库：interval_config 与重复规则各存各的。"""

    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA)
        self.conn.execute("INSERT INTO identities(id,name) VALUES(1,'工作者')")

    def make(self, **kwargs):
        return tasks.create(self.conn, identity_id=1, title=kwargs.pop("title", "巡检"),
                            ts="2026-11-27T00:00:00Z", **kwargs)

    def test_shift_task_can_carry_an_interval_layer(self):
        task = self.make(repeat_kind="shift", interval_config={"minutes": 20, "start": "09:00", "end": "18:00"})
        self.assertEqual(task["repeat_kind"], "shift")  # 规则没被换成 interval
        self.assertEqual(json.loads(task["interval_config"]),
                         {"minutes": 20, "start": "09:00", "end": "18:00"})
        self.assertEqual(task["repeat_config"], "{}")

    def test_create_without_interval_stores_empty(self):
        task = self.make(repeat_kind="daily")
        self.assertEqual(task["interval_config"], "")

    def test_update_interval_only_keeps_repeat_kind(self):
        task = self.make(repeat_kind="shift", interval_config={"minutes": 20, "start": "09:00", "end": "18:00"})
        result = tasks.update(self.conn, task["id"], {"interval_config": {"minutes": 45, "start": "08:30", "end": "17:30"}})
        self.assertEqual(result["task"]["repeat_kind"], "shift")
        self.assertEqual(json.loads(result["task"]["interval_config"])["minutes"], 45)

    def test_update_interval_resets_throttle_timestamp(self):
        task = self.make(repeat_kind="daily", interval_config={"minutes": 20, "start": "09:00", "end": "18:00"})
        self.conn.execute("UPDATE tasks SET last_reminded_at='2026-11-27T09:10' WHERE id=?", (task["id"],))
        result = tasks.update(self.conn, task["id"], {"interval_config": {"minutes": 30, "start": "09:00", "end": "18:00"}})
        self.assertEqual(result["task"]["last_reminded_at"], "")

    def test_update_repeat_kind_keeps_interval_layer(self):
        task = self.make(repeat_kind="daily", interval_config={"minutes": 20, "start": "09:00", "end": "18:00"})
        result = tasks.update(self.conn, task["id"], {"repeat_kind": "workday"})
        self.assertEqual(result["task"]["repeat_kind"], "workday")
        self.assertEqual(json.loads(result["task"]["interval_config"])["minutes"], 20)

    def test_turning_interval_off(self):
        task = self.make(repeat_kind="daily", interval_config={"minutes": 20, "start": "09:00", "end": "18:00"})
        result = tasks.update(self.conn, task["id"], {"interval_config": {}})
        self.assertEqual(result["task"]["interval_config"], "")

    def test_annotate_today_adds_next_reminder(self):
        self.make(repeat_kind="shift", start_day="2026-11-01",
                  interval_config={"minutes": 20, "start": "08:00", "end": "18:00"})
        rows = [dict(r) for r in self.conn.execute("SELECT * FROM tasks")]
        annotated = tasks.annotate_today(self.conn, rows, date(2026, 11, 27), lambda day: True, now_local=NOW)
        self.assertTrue(annotated[0]["next_reminder_at"])
        plain = self.make(title="普通待办", repeat_kind="daily")
        rows = [dict(r) for r in self.conn.execute("SELECT * FROM tasks WHERE id=?", (plain["id"],))]
        annotated = tasks.annotate_today(self.conn, rows, date(2026, 11, 27), lambda day: True)
        self.assertNotIn("next_reminder_at", annotated[0])


class MigrateTest(unittest.TestCase):
    """老库：repeat_kind='interval' 的独立类型 -> 每天 + 间隔层。"""

    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA)
        self.conn.execute("INSERT INTO identities(id,name) VALUES(1,'工作者')")

    def legacy(self, minutes, start, end):
        cur = self.conn.execute(
            "INSERT INTO tasks(identity_id,title,created_at,updated_at,repeat_kind,repeat_config,start_day)"
            " VALUES(1,'看火','2026-11-01T00:00:00Z','2026-11-01T00:00:00Z','interval',?, '2026-11-01')",
            (json.dumps({"minutes": minutes, "start": start, "end": end}),),
        )
        return cur.lastrowid

    def test_converts_to_daily_plus_layer(self):
        task_id = self.legacy(20, "2026-11-27T09:00", "2026-11-27T18:00")
        self.assertEqual(tasks.migrate_interval(self.conn), 1)
        row = self.conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
        self.assertEqual(row["repeat_kind"], "daily")
        self.assertEqual(json.loads(row["interval_config"]), {"minutes": 20, "start": "09:00", "end": "18:00"})

    def test_cross_day_legacy_window_keeps_times(self):
        task_id = self.legacy(30, "2026-11-27T22:00", "2026-11-28T02:00")
        tasks.migrate_interval(self.conn)
        row = self.conn.execute("SELECT interval_config FROM tasks WHERE id=?", (task_id,)).fetchone()
        self.assertEqual(json.loads(row["interval_config"])["end"], "02:00")

    def test_broken_legacy_config_becomes_plain_daily(self):
        task_id = self.legacy(20, "x", "y")
        tasks.migrate_interval(self.conn)
        row = self.conn.execute("SELECT * FROM tasks WHERE id=?", (task_id,)).fetchone()
        self.assertEqual(row["repeat_kind"], "daily")
        self.assertEqual(row["interval_config"], "")

    def test_is_idempotent(self):
        self.legacy(20, "2026-11-27T09:00", "2026-11-27T18:00")
        self.assertEqual(tasks.migrate_interval(self.conn), 1)
        self.assertEqual(tasks.migrate_interval(self.conn), 0)


class ReminderSweepTest(unittest.TestCase):
    """server.reminder_sweep：扫所有配了间隔层的任务，再按规则过滤。"""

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

    def make(self, title="汇报进度", repeat_kind="daily", minutes=20, start=None, end=None,
             start_day=None):
        now = clock.now().replace(microsecond=0)
        config = {
            "minutes": minutes,
            "start": start or (now - timedelta(hours=1)).strftime("%H:%M"),
            "end": end or (now + timedelta(hours=2)).strftime("%H:%M"),
        }
        with workbench_server.db_connect() as conn:
            identity_id = conn.execute("SELECT id FROM identities ORDER BY id LIMIT 1").fetchone()[0]
            return tasks.create(conn, identity_id=identity_id, title=title,
                                repeat_kind=repeat_kind, interval_config=config,
                                start_day=start_day)

    def test_fires_once_then_throttles(self):
        task = self.make()
        now = clock.now().replace(microsecond=0)
        self.assertEqual(workbench_server.reminder_sweep(now_local=now), 1)
        with workbench_server.db_connect() as conn:
            row = conn.execute("SELECT last_reminded_at FROM tasks WHERE id=?", (task["id"],)).fetchone()
            notice = conn.execute("SELECT title,body,event_type FROM notifications ORDER BY id DESC LIMIT 1").fetchone()
        self.assertEqual(row["last_reminded_at"], now.isoformat())
        self.assertEqual(notice["title"], "汇报进度")
        self.assertIn("每 20 分钟", notice["body"])
        self.assertEqual(notice["event_type"], "tasks.interval.reminder")
        self.assertEqual(workbench_server.reminder_sweep(now_local=now + timedelta(minutes=5)), 0)
        self.assertEqual(workbench_server.reminder_sweep(now_local=now + timedelta(minutes=20)), 1)

    def test_shift_task_is_silent_on_rest_days(self):
        # 关键用例：按排班 + 间隔 -> 休息日一条都不发，上班日照常提醒
        self.make(repeat_kind="shift", start="00:00", end="23:59", start_day="2026-11-01")
        saturday = datetime(2026, 11, 28, 10, 0)
        monday = datetime(2026, 11, 30, 10, 0)
        if clock.TZ:
            saturday = saturday.replace(tzinfo=clock.TZ)
            monday = monday.replace(tzinfo=clock.TZ)
        self.assertEqual(workbench_server.reminder_sweep(now_local=saturday), 0)
        self.assertEqual(workbench_server.reminder_sweep(now_local=monday), 1)

    def test_respects_window(self):
        base = clock.now().replace(microsecond=0)
        self.make(start=base.strftime("%H:%M"), end=(base + timedelta(hours=1)).strftime("%H:%M"))
        self.assertEqual(workbench_server.reminder_sweep(now_local=base - timedelta(minutes=30)), 0)
        self.assertEqual(workbench_server.reminder_sweep(now_local=base), 1)
        self.assertEqual(workbench_server.reminder_sweep(now_local=base + timedelta(hours=2)), 0)

    def test_skips_when_today_done(self):
        task = self.make()
        now = clock.now().replace(microsecond=0)
        with workbench_server.db_connect() as conn:
            tasks.set_day_state(conn, task["id"], now.date(), "done")
        self.assertEqual(workbench_server.reminder_sweep(now_local=now), 0)


class TasksIntervalApiTest(unittest.TestCase):
    """HTTP：interval_config 与 repeat_kind 一起传，按排班也能挂间隔层。"""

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
            "WORKBENCH_REMINDERS": "0",
        })
        env.pop("WORKBENCH_DEV_RELOAD", None)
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

    def test_shift_task_with_interval_layer(self):
        status, _ = self.call("/api/setup", "POST", {"password": "test-passphrase-839"})
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        identity_id = next(x for x in data["identities"] if x["name"] == "工作者")["id"]

        # 非法分钟数 / 缺窗口 -> 400
        status, payload = self.call("/api/tasks", "POST", {
            "title": "看火", "identity_id": identity_id, "repeat_kind": "shift",
            "interval_config": {"minutes": 3, "start": "09:00", "end": "18:00"},
        })
        self.assertEqual(status, 400)
        self.assertIn("Interval minutes", payload.get("error", ""))
        status, payload = self.call("/api/tasks", "POST", {
            "title": "看火", "identity_id": identity_id, "repeat_kind": "shift",
            "interval_config": {"minutes": 20},
        })
        self.assertEqual(status, 400)
        self.assertIn("reminder window", payload.get("error", ""))

        # 按排班 + 间隔：两个字段并存
        now = clock.now()
        start = (now - timedelta(hours=1)).strftime("%H:%M")
        end = (now + timedelta(hours=1)).strftime("%H:%M")
        status, payload = self.call("/api/tasks", "POST", {
            "title": "开工前后巡检", "identity_id": identity_id,
            "repeat_kind": "shift",
            "interval_config": {"minutes": 20, "start": start, "end": end},
        })
        self.assertEqual(status, 201)
        task = payload["task"]
        self.assertEqual(task["repeat_kind"], "shift")
        self.assertEqual(json.loads(task["interval_config"]),
                         {"minutes": 20, "start": start, "end": end})
        self.assertEqual(task["repeat_config"], "{}")

        # 同样的间隔层挂到"每天"上：next_reminder_at 才会出现
        # （按排班的任务在休息日 applies_today=False，UI 不展示"下次提醒"）
        status, daily = self.call("/api/tasks", "POST", {
            "title": "整点喝水", "identity_id": identity_id, "repeat_kind": "daily",
            "interval_config": {"minutes": 30, "start": "00:00", "end": "23:59"},
        })
        self.assertEqual(status, 201)
        self.assertTrue(daily["task"].get("next_reminder_at"))

        # /api/data：规则与间隔都在
        status, data = self.call("/api/data")
        served = next(x for x in data["tasks"] if x["id"] == task["id"])
        self.assertEqual(served["repeat_kind"], "shift")
        self.assertTrue(served["interval_config"])
        served_daily = next(x for x in data["tasks"] if x["id"] == daily["task"]["id"])
        datetime.fromisoformat(served_daily["next_reminder_at"])

        # 只改间隔层：规则不动
        status, _ = self.call(f"/api/tasks/{task['id']}", "PUT",
                              {"interval_config": {"minutes": 30, "start": start, "end": end}})
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        served = next(x for x in data["tasks"] if x["id"] == task["id"])
        self.assertEqual(json.loads(served["interval_config"])["minutes"], 30)
        self.assertEqual(served["repeat_kind"], "shift")

        # 关掉间隔层：任务还在，只是不提醒了
        status, _ = self.call(f"/api/tasks/{task['id']}", "PUT", {"interval_config": {}})
        self.assertEqual(status, 200)
        status, data = self.call("/api/data")
        served = next(x for x in data["tasks"] if x["id"] == task["id"])
        self.assertEqual(served["interval_config"], "")
        self.assertFalse(served.get("next_reminder_at"))


if __name__ == "__main__":
    unittest.main(verbosity=2)
