from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
sys.path.insert(0, str(ROOT / "scripts"))

import server as workbench_server
from configure_openlist import configure_openlist


class SharedDatabaseMigrationTest(unittest.TestCase):
    def test_legacy_workbench_tables_merge_into_database_with_openlist_tables(self):
        original = (workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH)
        with tempfile.TemporaryDirectory(prefix="shared-db-test-") as temp:
            root = Path(temp)
            target = root / "workbench.db"
            legacy = root / "workbench.sqlite3"
            with sqlite3.connect(target) as conn:
                conn.execute("CREATE TABLE x_accounts (id INTEGER PRIMARY KEY, name TEXT NOT NULL)")
                conn.execute("INSERT INTO x_accounts VALUES (1, 'OpenList row')")
            with sqlite3.connect(legacy) as conn:
                conn.execute("CREATE TABLE identities (id INTEGER PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL)")
                conn.execute("INSERT INTO identities VALUES (1, '旧工作台身份', '2026-01-01T00:00:00Z')")

            workbench_server.DATA_DIR = root
            workbench_server.DB_PATH = target
            workbench_server.KEY_PATH = root / "encryption.key"
            try:
                workbench_server.initialize_db()
                with sqlite3.connect(target) as conn:
                    self.assertEqual(conn.execute("SELECT name FROM x_accounts").fetchone()[0], "OpenList row")
                    self.assertEqual(conn.execute("SELECT name FROM identities").fetchone()[0], "旧工作台身份")
                    self.assertIn("module_id", {row[1] for row in conn.execute("PRAGMA table_info(identities)")})
                self.assertTrue(legacy.exists(), "legacy database should be retained for rollback")
            finally:
                workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH = original

    def test_openlist_old_database_is_imported_and_config_is_preserved(self):
        with tempfile.TemporaryDirectory(prefix="openlist-db-test-") as temp:
            root = Path(temp)
            data_dir = root / "openlist"
            config_path = data_dir / "config.json"
            old_db = root / "openlist-old.db"
            shared_db = root / "workbench.db"
            data_dir.mkdir()
            with sqlite3.connect(old_db) as conn:
                conn.execute("CREATE TABLE x_accounts (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL)")
                conn.execute("CREATE INDEX x_accounts_name_idx ON x_accounts(name)")
                conn.execute("INSERT INTO x_accounts(name) VALUES ('existing account')")
            with sqlite3.connect(shared_db) as conn:
                conn.execute("CREATE TABLE users (id INTEGER PRIMARY KEY, salt TEXT NOT NULL)")
                conn.execute("INSERT INTO users VALUES (1, 'workbench-user')")
            config_path.write_text(json.dumps({
                "force": False,
                "database": {
                    "type": "sqlite3",
                    "db_file": str(old_db),
                    "table_prefix": "x_",
                },
                "scheme": {"http_port": 5245},
            }), encoding="utf-8")

            imported = configure_openlist(config_path, data_dir, shared_db)
            self.assertTrue(imported)
            config = json.loads(config_path.read_text(encoding="utf-8"))
            self.assertTrue(config["force"])
            self.assertEqual(config["database"]["db_file"], str(shared_db.resolve()))
            self.assertEqual(config["database"]["table_prefix"], "x_")
            self.assertEqual(config["scheme"]["address"], "127.0.0.1")
            self.assertEqual(config["scheme"]["http_port"], 5245)
            self.assertEqual(config["site_url"], "/openlist")
            with sqlite3.connect(shared_db) as conn:
                self.assertEqual(conn.execute("SELECT salt FROM users").fetchone()[0], "workbench-user")
                self.assertEqual(conn.execute("SELECT name FROM x_accounts").fetchone()[0], "existing account")
                self.assertTrue(conn.execute(
                    "SELECT 1 FROM sqlite_master WHERE type='index' AND name='x_accounts_name_idx'"
                ).fetchone())
            self.assertTrue(old_db.exists(), "old OpenList database should be retained for rollback")
            self.assertEqual(old_db.stat().st_size > 0, True)


if __name__ == "__main__":
    unittest.main()
