"""重复待办 + 排班工作日联动的单元测试（纯 sqlite，不依赖服务器）。"""
import json
import sqlite3
import unittest
from datetime import date, timedelta

from services import clock, shifts, tasks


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
CREATE TABLE shift_types(
    id INTEGER PRIMARY KEY AUTOINCREMENT, identity_id INTEGER NOT NULL,
    name TEXT NOT NULL, color TEXT NOT NULL DEFAULT '#f99732', note TEXT NOT NULL DEFAULT '',
    sort INTEGER NOT NULL DEFAULT 0, created_at TEXT NOT NULL,
    work_kind TEXT NOT NULL DEFAULT 'auto'
);
CREATE TABLE shift_days(
    id INTEGER PRIMARY KEY AUTOINCREMENT, identity_id INTEGER NOT NULL,
    day TEXT NOT NULL, type_id INTEGER, UNIQUE(identity_id, day)
);
"""

TODAY = date(2026, 11, 18)  # 周三


class RepeatTaskTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA)
        self.conn.execute("INSERT INTO identities(id,name) VALUES(1,'工作者')")

    def make(self, **kwargs):
        return tasks.create(self.conn, identity_id=1, title=kwargs.pop("title", "做事"),
                            ts="2026-11-18T00:00:00Z", **kwargs)

    def annotate(self, day=TODAY):
        rows = [dict(r) for r in self.conn.execute("SELECT * FROM tasks ORDER BY id")]
        cache = {}

        def state(d):
            key = d.isoformat()
            if key not in cache:
                cache[key] = shifts.day_state(self.conn, 1, d)
            return cache[key]

        def workday_for(d):
            return state(d)[0]

        def shift_for(d):
            return state(d)[1]

        return tasks.annotate_today(self.conn, rows, day, workday_for, shift_for=shift_for)

    def test_daily_appears_every_day(self):
        self.make(repeat_kind="daily", start_day="2026-11-18")
        sat = self.annotate(date(2026, 11, 21))
        self.assertTrue(sat[0]["applies_today"])
        self.assertFalse(sat[0]["effective_done"])

    def test_workday_skips_weekend_by_default(self):
        self.make(repeat_kind="workday", start_day="2026-11-18")
        wed, sat = self.annotate(TODAY)[0], self.annotate(date(2026, 11, 21))[0]
        self.assertTrue(wed["applies_today"])
        self.assertFalse(sat["applies_today"])

    def test_shift_kind_overrides_weekend(self):
        work = shifts.add_type(self.conn, 1, "值班", "#f99732", "", "work")
        shifts.set_day(self.conn, 1, "2026-11-21", work)
        self.assertTrue(shifts.is_workday(self.conn, 1, date(2026, 11, 21)))
        self.make(repeat_kind="shift", start_day="2026-11-18")
        self.assertTrue(self.annotate(date(2026, 11, 21))[0]["applies_today"])

    def test_rest_shift_skips_weekday(self):
        off = shifts.add_type(self.conn, 1, "休息", "#8a94a6", "", "off")
        shifts.set_day(self.conn, 1, "2026-11-18", off)
        self.assertFalse(shifts.is_workday(self.conn, 1, TODAY))
        self.make(repeat_kind="shift", start_day="2026-11-18")
        self.assertFalse(self.annotate()[0]["applies_today"])

    def test_shift_filter_can_target_rest_days(self):
        work = shifts.add_type(self.conn, 1, "常班", "#f99732", "", "work")
        off = shifts.add_type(self.conn, 1, "休息", "#8a94a6", "", "off")
        shifts.set_day(self.conn, 1, "2026-11-18", work)
        shifts.set_day(self.conn, 1, "2026-11-19", off)
        self.make(repeat_kind="shift", repeat_config={"shift_type_ids": [off]},
                  start_day="2026-11-18")
        self.assertFalse(self.annotate(TODAY)[0]["applies_today"])
        self.assertTrue(self.annotate(date(2026, 11, 19))[0]["applies_today"])

    def test_shift_filter_supports_multiple_types(self):
        work = shifts.add_type(self.conn, 1, "常班", "#f99732", "", "work")
        off = shifts.add_type(self.conn, 1, "休息", "#8a94a6", "", "off")
        shifts.set_day(self.conn, 1, "2026-11-18", work)
        shifts.set_day(self.conn, 1, "2026-11-19", off)
        self.make(repeat_kind="shift",
                  repeat_config={"shift_type_ids": [work, off]},
                  start_day="2026-11-18")
        self.assertTrue(self.annotate(TODAY)[0]["applies_today"])
        self.assertTrue(self.annotate(date(2026, 11, 19))[0]["applies_today"])

    def test_shift_filter_excludes_unmarked_weekday(self):
        work = shifts.add_type(self.conn, 1, "常班", "#f99732", "", "work")
        shifts.set_day(self.conn, 1, "2026-11-18", work)
        self.make(repeat_kind="shift", repeat_config={"shift_type_ids": [work]},
                  start_day="2026-11-17")
        self.assertFalse(self.annotate(date(2026, 11, 17))[0]["applies_today"])
        self.assertTrue(self.annotate(TODAY)[0]["applies_today"])

    def test_shift_filter_is_persisted_as_ids(self):
        task = self.make(repeat_kind="shift", repeat_config={"shift_type_ids": [3, 1, 3]})
        self.assertEqual(json.loads(task["repeat_config"]), {"shift_type_ids": [1, 3]})
        with self.assertRaises(ValueError):
            self.make(repeat_kind="shift", repeat_config={"shift_type_ids": [0]})

    def test_workday_kind_ignores_shift_calendar(self):
        """每个工作日固定周一到五，日历标休息也照样出。"""
        off = shifts.add_type(self.conn, 1, "休息", "#8a94a6", "", "off")
        shifts.set_day(self.conn, 1, "2026-11-18", off)
        self.assertFalse(shifts.is_workday(self.conn, 1, TODAY))
        self.make(repeat_kind="workday", start_day="2026-11-18")
        self.assertTrue(self.annotate()[0]["applies_today"])

    def test_shift_kind_follows_weekend_rest(self):
        """按排班模式下，周末没标注就不出。"""
        self.make(repeat_kind="shift", start_day="2026-11-18")
        self.assertTrue(self.annotate()[0]["applies_today"])
        self.assertFalse(self.annotate(date(2026, 11, 21))[0]["applies_today"])

    def test_weekly_weekdays(self):
        self.make(repeat_kind="weekly", repeat_config={"weekdays": [1, 3, 5]},
                  start_day="2026-11-18")
        self.assertTrue(self.annotate(TODAY)[0]["applies_today"])
        self.assertFalse(self.annotate(date(2026, 11, 17))[0]["applies_today"])

    def test_today_check_marks_done(self):
        task = self.make(repeat_kind="daily", start_day="2026-11-18")
        tasks.set_day_state(self.conn, task["id"], TODAY, "done")
        row = self.annotate()[0]
        self.assertTrue(row["effective_done"])
        self.assertEqual(row["today_state"], "done")
        tasks.set_day_state(self.conn, task["id"], TODAY, "clear")
        self.assertFalse(self.annotate()[0]["effective_done"])

    def test_missed_day_points_at_yesterday(self):
        self.make(repeat_kind="daily", start_day="2026-11-01")
        self.assertEqual(self.annotate()[0]["missed_day"], "2026-11-17")

    def test_start_day_in_future_hides_task(self):
        self.make(repeat_kind="daily", start_day="2026-12-01")
        self.assertFalse(self.annotate(TODAY)[0]["applies_today"])

    def test_defer_keeps_plain_task_and_rejects_repeat(self):
        plain = self.make(due_at="2026-11-10")
        result = tasks.defer(self.conn, plain["id"], day=date(2026, 11, 18))
        self.assertEqual(result["task"]["due_at"], "2026-11-18")
        repeat = self.make(repeat_kind="daily", start_day="2026-11-01")
        with self.assertRaises(ValueError):
            tasks.defer(self.conn, repeat["id"])

    def test_day_state_defaults_to_today(self):
        # 不传 day 时应该落到"现实的今天"，用 clock 口径验，避免测试随日期腐烂
        task = self.make(repeat_kind="daily", start_day="2020-01-01")
        tasks.set_day_state(self.conn, task["id"], None, "done")
        row = self.annotate(clock.today())[0]
        self.assertTrue(row["effective_done"])
        self.assertEqual(row["today_state"], "done")

    def test_day_state_rejects_plain_task(self):
        plain = self.make()
        with self.assertRaises(ValueError):
            tasks.set_day_state(self.conn, plain["id"], TODAY, "done")

    def test_repeat_task_clears_due_date(self):
        task = self.make(due_at="2026-11-20", repeat_kind="daily")
        self.assertEqual(task["due_at"], "")
        self.assertEqual(task["start_day"], clock.day_str())

    def test_weekly_requires_a_day(self):
        with self.assertRaises(ValueError):
            self.make(repeat_kind="weekly", repeat_config={"weekdays": []})


class HabitStatsTest(unittest.TestCase):
    """习惯识别：Wilson 下界 + 天数 + 完成率 + 近 14 天 + 最长连续缺席。"""

    TODAY = date(2026, 11, 18)

    def task(self, kind="daily", start="2026-11-01", cfg=None):
        return {"repeat_kind": kind, "repeat_config": json.dumps(cfg or {}), "start_day": start}

    def stats(self, marked, kind="daily", start="2026-11-01", cfg=None):
        return tasks.habit_stats(self.task(kind, start, cfg), self.TODAY, marked,
                                 lambda day: True)

    def days_between(self, first, last, state="done", skip=()):
        out = {}
        day = first
        while day <= last:
            if day.isoformat() not in skip:
                out[day.isoformat()] = state
            day = day + timedelta(days=1)
        return out

    def test_wilson_lower_shrinks_small_samples(self):
        self.assertLess(tasks.wilson_lower(3, 3), tasks.wilson_lower(30, 30))
        self.assertEqual(tasks.wilson_lower(0, 0), 0.0)
        self.assertGreater(tasks.wilson_lower(30, 30), 0.75)

    def test_perfect_month_becomes_candidate(self):
        marked = self.days_between(date(2026, 11, 1), date(2026, 11, 17))
        result = self.stats(marked)
        self.assertEqual(result["days"], 17)
        self.assertTrue(result["candidate"])

    def test_long_miss_streak_vetoes(self):
        marked = self.days_between(date(2026, 11, 1), date(2026, 11, 17),
                                   skip={"2026-11-10", "2026-11-11", "2026-11-12"})
        marked.update({"2026-11-10": "miss", "2026-11-11": "miss", "2026-11-12": "miss"})
        result = self.stats(marked)
        self.assertEqual(result["max_miss"], 3)
        self.assertFalse(result["candidate"])

    def test_too_few_days_is_not_a_habit(self):
        marked = self.days_between(date(2026, 11, 8), date(2026, 11, 17))
        result = self.stats(marked, start="2026-11-08")
        self.assertEqual(result["days"], 10)
        self.assertFalse(result["candidate"])

    def test_skip_days_leave_the_denominator(self):
        marked = self.days_between(date(2026, 11, 1), date(2026, 11, 17),
                                   skip={"2026-11-05", "2026-11-06"})
        marked.update({"2026-11-05": "skip", "2026-11-06": "skip"})
        result = self.stats(marked)
        self.assertEqual(result["days"], 15)
        self.assertTrue(result["candidate"])

    def test_today_is_not_counted_as_a_miss(self):
        # 一个多月全勤，只有昨天漏了：连续缺席只算 1，今天的缺席不计数
        marked = self.days_between(date(2026, 10, 1), date(2026, 11, 16))
        result = self.stats(marked, start="2026-10-01")
        self.assertEqual(result["max_miss"], 1)
        self.assertTrue(result["candidate"])

    def test_weekly_counts_only_selected_weekdays(self):
        marked = self.days_between(date(2026, 10, 1), date(2026, 11, 17))
        result = self.stats(marked, kind="weekly", start="2026-10-01",
                            cfg={"weekdays": [1, 3, 5]})
        self.assertEqual(result["days"], sum(
            1 for n in range(1, 48)
            if (date(2026, 10, 1) + timedelta(days=n - 1)).isoweekday() in (1, 3, 5)
            and (date(2026, 10, 1) + timedelta(days=n - 1)) <= date(2026, 11, 17)
        ))
        self.assertTrue(result["candidate"])


if __name__ == "__main__":
    unittest.main()
