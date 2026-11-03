from __future__ import annotations

import json
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server as workbench_server


class LearnerCacheTest(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="learner-cache-test-")
        self.original_paths = (workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH)
        root = Path(self.temp.name)
        workbench_server.DATA_DIR = root
        workbench_server.DB_PATH = root / "workbench.db"
        workbench_server.KEY_PATH = root / "encryption.key"
        workbench_server.initialize_db()

    def tearDown(self):
        workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH = self.original_paths
        self.temp.cleanup()

    def test_cache_keeps_only_safe_listing_metadata_and_is_retrievable(self):
        probe = object.__new__(workbench_server.WorkbenchHandler)
        request = json.dumps({
            "path": "/baidu/课程", "page": 1, "per_page": 100, "password": "must-not-be-stored",
        }, ensure_ascii=False).encode()
        response = json.dumps({
            "code": 200,
            "data": {
                "total": 1,
                "content": [{
                    "name": "第一课.mp4", "is_dir": False, "size": 4096,
                    "modified": "2026-10-27T10:00:00Z", "sign": "private-signature",
                    "raw_url": "/openlist/p/baidu/第一课.mp4?sign=private-signature",
                    "token": "private-token", "password": "private-password",
                }],
            },
        }, ensure_ascii=False).encode()
        workbench_server.WorkbenchHandler.cache_course_listing(probe, request, response)

        with workbench_server.db_connect() as conn:
            row = conn.execute(
                "SELECT payload_json,updated_at FROM learner_material_cache WHERE path=? AND page=1 AND per_page=100",
                ("/baidu/课程",),
            ).fetchone()
        self.assertIsNotNone(row)
        cached_json = row["payload_json"]
        self.assertNotIn("private-signature", cached_json)
        self.assertNotIn("private-token", cached_json)
        self.assertNotIn("private-password", cached_json)
        payload = json.loads(cached_json)
        self.assertEqual(payload["content"], [{
            "name": "第一课.mp4", "is_dir": False, "size": 4096,
            "modified": "2026-10-27T10:00:00Z",
        }])

        result = {}
        probe.path = "/api/learner/material-cache?path=%2Fbaidu%2F%E8%AF%BE%E7%A8%8B&page=1&per_page=100"
        probe.send_json = lambda status, data: result.update(status=status, data=data)
        probe.send_error_json = lambda status, message: result.update(status=status, error=message)
        workbench_server.WorkbenchHandler.get_learner_material_cache(probe)
        self.assertEqual(result["status"], 200)
        self.assertTrue(result["data"]["cached"])
        self.assertEqual(result["data"]["data"], payload)

    def test_unsuccessful_or_out_of_scope_listing_is_not_cached(self):
        probe = object.__new__(workbench_server.WorkbenchHandler)
        request = json.dumps({"path": "/baidu", "page": 1, "per_page": 100}).encode()
        for response in (
            {"code": 401, "data": {"content": [{"name": "private.txt"}], "total": 1}},
            {"code": 200, "data": {"content": "not-a-list", "total": 1}},
        ):
            workbench_server.WorkbenchHandler.cache_course_listing(probe, request, json.dumps(response).encode())
        invalid = json.dumps({"path": "/other-drive", "page": 1, "per_page": 100}).encode()
        workbench_server.WorkbenchHandler.cache_course_listing(
            probe, invalid, json.dumps({"code": 200, "data": {"content": [], "total": 0}}).encode()
        )
        with workbench_server.db_connect() as conn:
            count = conn.execute("SELECT COUNT(*) FROM learner_material_cache").fetchone()[0]
        self.assertEqual(count, 0)


if __name__ == "__main__":
    unittest.main()
