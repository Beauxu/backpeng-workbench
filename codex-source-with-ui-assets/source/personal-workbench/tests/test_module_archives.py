import contextlib
import json
import sqlite3
import unittest
from unittest.mock import MagicMock, patch

import server


class ModuleArchiveTests(unittest.TestCase):
    def setUp(self):
        self.db = sqlite3.connect(":memory:")
        self.db.row_factory = sqlite3.Row
        self.db.executescript(
            """
            CREATE TABLE identities(id INTEGER PRIMARY KEY, name TEXT);
            INSERT INTO identities(id, name) VALUES(1, '测试');
            CREATE TABLE module_archives(
                id TEXT PRIMARY KEY,
                module_type TEXT NOT NULL,
                name TEXT NOT NULL,
                source_instance_id TEXT,
                identity_id INTEGER,
                data TEXT NOT NULL,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            CREATE TABLE module_data(
                instance_id TEXT PRIMARY KEY,
                identity_id INTEGER,
                data TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );
            """
        )

        @contextlib.contextmanager
        def fake_db():
            yield self.db

        self.db_patch = patch.object(server, "db_connect", fake_db)
        self.db_patch.start()
        self.handler = MagicMock()
        self.handler.path = "/api/module-archives"

    def tearDown(self):
        self.db_patch.stop()
        self.db.close()

    def test_archive_create_list_get_and_delete(self):
        server.WorkbenchHandler.create_module_archive(self.handler, {
            "module_type": "identity.finance-assets",
            "name": "  主力资产   12月  ",
            "data": {"accounts": [{"name": "工资卡", "amount": 120000}]},
            "source_instance_id": "w_asset",
            "identity_id": 1,
        })
        status, payload = self.handler.send_json.call_args.args
        self.assertEqual(status, 200)
        archive = payload["archive"]
        self.assertEqual(archive["name"], "主力资产 12月")
        self.assertEqual(archive["module_type"], "identity.finance-assets")

        self.handler.send_json.reset_mock()
        self.handler.path = "/api/module-archives?type=identity.finance-assets"
        server.WorkbenchHandler.list_module_archives(self.handler)
        status, payload = self.handler.send_json.call_args.args
        self.assertEqual(status, 200)
        self.assertEqual([item["id"] for item in payload["archives"]], [archive["id"]])

        self.handler.send_json.reset_mock()
        server.WorkbenchHandler.get_module_archive(self.handler, archive["id"])
        status, payload = self.handler.send_json.call_args.args
        self.assertEqual(status, 200)
        self.assertEqual(payload["archive"]["data"]["accounts"][0]["amount"], 120000)

        self.handler.send_json.reset_mock()
        server.WorkbenchHandler.delete_module_archive(self.handler, archive["id"])
        status, payload = self.handler.send_json.call_args.args
        self.assertEqual(status, 200)
        self.assertTrue(payload["deleted"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM module_archives").fetchone()[0], 0)

    def test_archive_rename(self):
        server.WorkbenchHandler.create_module_archive(self.handler, {
            "module_type": "identity.finance-assets",
            "name": "旧名字",
            "data": {"accounts": []},
        })
        _, payload = self.handler.send_json.call_args.args
        archive_id = payload["archive"]["id"]

        self.handler.send_json.reset_mock()
        server.WorkbenchHandler.update_module_archive(self.handler, archive_id, {"name": "  新   名字  "})
        status, payload = self.handler.send_json.call_args.args
        self.assertEqual(status, 200)
        self.assertEqual(payload["archive"]["name"], "新 名字")

        self.handler.send_json.reset_mock()
        server.WorkbenchHandler.update_module_archive(self.handler, archive_id, {"name": "   "})
        status, message = self.handler.send_error_json.call_args.args
        self.assertEqual(status, 400)
        self.assertEqual(message, "请给保留数据取一个名字。")

    def test_archive_rejects_empty_name(self):
        server.WorkbenchHandler.create_module_archive(self.handler, {
            "module_type": "identity.finance-assets",
            "name": "   ",
            "data": {},
        })
        status, message = self.handler.send_error_json.call_args.args
        self.assertEqual(status, 400)
        self.assertEqual(message, "请给保留数据取一个名字。")

    def test_clear_module_data_deletes_row(self):
        self.db.execute(
            "INSERT INTO module_data(instance_id, identity_id, data, updated_at) VALUES(?,?,?,?)",
            ("w_asset", 1, json.dumps({"accounts": []}), "2026-12-10T00:00:00Z"),
        )
        self.handler._module_data_instance = MagicMock()
        server.WorkbenchHandler.delete_module_data(self.handler, 1, "w_asset")
        status, payload = self.handler.send_json.call_args.args
        self.assertEqual(status, 200)
        self.assertTrue(payload["deleted"])
        self.assertEqual(self.db.execute("SELECT COUNT(*) FROM module_data").fetchone()[0], 0)


if __name__ == "__main__":
    unittest.main()
