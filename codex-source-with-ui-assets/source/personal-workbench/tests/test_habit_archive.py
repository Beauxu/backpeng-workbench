import contextlib
import sqlite3
import unittest
from unittest.mock import MagicMock, patch

import server


class HabitArchiveTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript(
            """
            CREATE TABLE habit_logs(
                identity_id INTEGER NOT NULL,
                instance_id TEXT NOT NULL,
                log_date TEXT NOT NULL,
                value INTEGER NOT NULL,
                note TEXT,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                PRIMARY KEY(identity_id, instance_id, log_date)
            );
            """
        )

        @contextlib.contextmanager
        def fake_db():
            yield self.db

        self.db_patch = patch.object(server, "db_connect", fake_db)
        self.db_patch.start()
        self.handler = MagicMock()
        self.handler._habit_instance.return_value = {"instance_id": "w_habit", "config": {}}
        self.handler._habit_payload.return_value = {"logs": {"2026-12-01": {"value": 1, "note": "done"}}}

    def tearDown(self):
        self.db_patch.stop()
        self.db.close()

    def test_restore_habit_logs_upserts_and_deletes(self):
        server.WorkbenchHandler.put_habit_logs(self.handler, 1, "w_habit", {
            "logs": {
                "2026-12-01": {"value": 1, "note": "done"},
                "2026-12-02": {"value": 0, "note": "skip"},
            }
        })
        status, _ = self.handler.send_json.call_args.args
        self.assertEqual(status, 200)
        rows = self.db.execute("SELECT log_date, value, note FROM habit_logs ORDER BY log_date").fetchall()
        self.assertEqual([(row["log_date"], row["value"], row["note"]) for row in rows], [("2026-12-01", 1, "done")])

    def test_clear_habit_logs(self):
        self.db.execute(
            "INSERT INTO habit_logs(identity_id,instance_id,log_date,value,note,created_at,updated_at) VALUES(?,?,?,?,?,?,?)",
            (1, "w_habit", "2026-12-01", 1, "", "now", "now"),
        )
        server.WorkbenchHandler.delete_habit_logs(self.handler, 1, "w_habit")
        status, payload = self.handler.send_json.call_args.args
        self.assertEqual(status, 200)
        self.assertTrue(payload["deleted"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM habit_logs").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
