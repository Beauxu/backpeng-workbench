import sqlite3
import unittest

from services import shifts


SCHEMA = """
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


class ShiftsTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA)

    def test_list_types_reports_usage_and_ignores_other_identities(self):
        day = shifts.add_type(self.conn, 1, "常班", "#f99732")
        off = shifts.add_type(self.conn, 1, "休息", "#8a94a6")
        other = shifts.add_type(self.conn, 2, "别人的班", "#111111")
        shifts.set_day(self.conn, 1, "2026-12-12", day)
        shifts.set_day(self.conn, 1, "2026-12-13", day)
        shifts.set_day(self.conn, 1, "2026-12-14", off)
        shifts.set_day(self.conn, 2, "2026-12-12", other)
        rows = shifts.list_types(self.conn, 1)
        self.assertEqual([row["name"] for row in rows], ["常班", "休息"])
        self.assertEqual([row["usage_count"] for row in rows], [2, 1])

    def test_set_days_updates_and_clears_in_one_call(self):
        day = shifts.add_type(self.conn, 1, "常班", "#f99732")
        shifts.set_day(self.conn, 1, "2026-12-12", day)
        shifts.set_day(self.conn, 1, "2026-12-15", day)
        shifts.set_days(self.conn, 1, [
            {"day": "2026-12-10", "type_id": day},
            {"day": "2026-12-11", "type_id": day},
            {"day": "2026-12-12", "type_id": None},
        ])
        rows = {row["day"]: row["type_id"] for row in self.conn.execute(
            "SELECT day, type_id FROM shift_days WHERE identity_id=1"
        )}
        self.assertEqual(rows, {"2026-12-10": day, "2026-12-11": day, "2026-12-15": day})


class DayNoteTest(unittest.TestCase):
    def setUp(self):
        self.conn = sqlite3.connect(":memory:")
        self.conn.row_factory = sqlite3.Row
        self.conn.executescript(SCHEMA + """
CREATE TABLE shift_day_notes(
  identity_id INTEGER NOT NULL, day TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '', updated_at TEXT NOT NULL DEFAULT '',
  PRIMARY KEY(identity_id, day)
);
""")

    def test_set_and_read_note_upsert(self):
        shifts.set_day_note(self.conn, 1, "2026-12-14", "交物业费")
        shifts.set_day_note(self.conn, 1, "2026-12-14", "交物业费+停车费")
        self.assertEqual(shifts.month_notes(self.conn, 1, 2026, 12), {"2026-12-14": "交物业费+停车费"})

    def test_empty_note_deletes_row(self):
        shifts.set_day_note(self.conn, 1, "2026-12-14", "x")
        shifts.set_day_note(self.conn, 1, "2026-12-14", "   ")
        self.assertEqual(shifts.month_notes(self.conn, 1, 2026, 12), {})

    def test_note_independent_of_shift_clear(self):
        t = shifts.add_type(self.conn, 1, "常班", "#f99732")
        shifts.set_day(self.conn, 1, "2026-12-14", t)
        shifts.set_day_note(self.conn, 1, "2026-12-14", "备注保留")
        shifts.set_day(self.conn, 1, "2026-12-14", None)  # 清除标班
        self.assertEqual(shifts.month_days(self.conn, 1, 2026, 12), {})
        self.assertEqual(shifts.month_notes(self.conn, 1, 2026, 12), {"2026-12-14": "备注保留"})

    def test_note_isolated_per_identity_and_month(self):
        shifts.set_day_note(self.conn, 1, "2026-12-14", "甲")
        shifts.set_day_note(self.conn, 2, "2026-12-14", "乙")
        shifts.set_day_note(self.conn, 1, "2027-01-01", "明年")
        self.assertEqual(shifts.month_notes(self.conn, 1, 2026, 12), {"2026-12-14": "甲"})
        self.assertEqual(shifts.month_notes(self.conn, 2, 2026, 12), {"2026-12-14": "乙"})
        self.assertEqual(shifts.month_notes(self.conn, 1, 2027, 1), {"2027-01-01": "明年"})


if __name__ == "__main__":
    unittest.main()
