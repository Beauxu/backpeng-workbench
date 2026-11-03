from __future__ import annotations

import json
import sqlite3
import sys
import tempfile
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server as workbench_server


class LearnerMilestoneStorageTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="learner-milestones-test-")
        self.original_paths = (workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH)
        root = Path(self.temp.name)
        workbench_server.DATA_DIR = root
        workbench_server.DB_PATH = root / "workbench.db"
        workbench_server.KEY_PATH = root / "encryption.key"
        workbench_server.initialize_db()
        with workbench_server.db_connect() as conn:
            self.learner_id = conn.execute("SELECT id FROM identities WHERE module_id='learner' ORDER BY id LIMIT 1").fetchone()[0]
            self.worker_id = conn.execute("SELECT id FROM identities WHERE module_id='worker' ORDER BY id LIMIT 1").fetchone()[0]
            self.other_learner_id = conn.execute(
                "INSERT INTO identities(name,description,icon,color,weekly_goal,module_id,created_at) VALUES(?,?,?,?,?,?,?)",
                ("另一个学习者", "测试隔离", "grad", "violet", 3, "learner", workbench_server.utc_now()),
            ).lastrowid

    def tearDown(self):
        workbench_server.DATA_DIR, workbench_server.DB_PATH, workbench_server.KEY_PATH = self.original_paths
        self.temp.cleanup()

    @staticmethod
    def handler(path="/"):
        probe = object.__new__(workbench_server.WorkbenchHandler)
        probe.path = path
        probe.result = None
        probe.send_json = lambda status, data, *args, **kwargs: setattr(probe, "result", (status, data))
        probe.send_error_json = lambda status, message, *args, **kwargs: setattr(probe, "result", (status, {"error": message}))
        return probe

    def make_plan(self, identity_id=None):
        probe = self.handler()
        probe.create_learner_exam_plan({
            "identity_id": identity_id or self.learner_id,
            "exam_name": "隔离测试考试", "target_session": "2099年场次",
        })
        return probe.result

    def test_plan_and_milestone_data_is_scoped_to_learner_identities(self):
        status, payload = self.make_plan()
        self.assertEqual(status, 201)
        plan_id = payload["plan"]["id"]

        wrong_module = self.make_plan(self.worker_id)
        self.assertEqual(wrong_module[0], 404)

        first = self.handler(f"/api/learner/milestones?identity_id={self.learner_id}")
        first.get_learner_milestones()
        self.assertEqual(len(first.result[1]["plans"]), 1)
        second = self.handler(f"/api/learner/milestones?identity_id={self.other_learner_id}")
        second.get_learner_milestones()
        self.assertEqual(second.result, (200, {"identity_id": self.other_learner_id, "plans": []}))

        invalid = self.handler()
        invalid.create_learner_milestone({"plan_id": plan_id, "title": "无效来源", "source_url": "http://example.test/notice"})
        self.assertEqual(invalid.result[0], 400)

        created = self.handler()
        created.create_learner_milestone({
            "plan_id": plan_id, "title": "手动节点", "target_date": "2099-03",
            "source_url": "https://example.test/notice", "source_title": "测试公告",
            "source_date": "2098-12", "evidence": "测试备注",
        })
        self.assertEqual(created.result[0], 201)
        milestone = created.result[1]["milestone"]
        self.assertEqual(milestone["date_kind"], "manual")
        self.assertFalse(milestone["reviewed"])
        self.assertEqual(milestone["source_url"], "https://example.test/notice")

        edited = self.handler()
        edited.update_learner_milestone(milestone["id"], {"completed": True, "reviewed": True, "target_date": "2099-03-15"})
        self.assertEqual(edited.result[0], 200)
        self.assertTrue(edited.result[1]["milestone"]["completed"])
        self.assertTrue(edited.result[1]["milestone"]["reviewed"])

        deleted = self.handler()
        deleted.delete_learner_milestone(milestone["id"])
        self.assertEqual(deleted.result, (200, {"ok": True}))

    def test_unavailable_search_returns_no_dates_or_sources_and_does_not_touch_push(self):
        status, payload = self.make_plan()
        self.assertEqual(status, 201)
        probe = self.handler()
        probe.research_learner_exam_plan(payload["plan"]["id"])
        self.assertEqual(probe.result[0], 200)
        self.assertEqual(probe.result[1]["source_status"], "unavailable")
        self.assertEqual(probe.result[1]["candidates"], [])
        with workbench_server.db_connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM learner_research_drafts").fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM notifications").fetchone()[0], 0)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM push_subscriptions").fetchone()[0], 0)
            self.assertEqual(conn.execute("PRAGMA foreign_key_check").fetchall(), [])

    def test_reviewed_search_candidate_uses_citation_saved_by_server(self):
        status, payload = self.make_plan()
        plan_id = payload["plan"]["id"]
        draft_id = "test-draft"
        candidate = {
            "title": "检索节点", "date": "2099-02", "date_kind": "estimate",
            "source_url": "https://official.example.test/schedule", "source_title": "真实引用标题",
            "source_date": "2098-02", "evidence": "基于往年官方安排的摘要",
            "fetched_at": "2026-10-28T00:00:00Z", "adapter": "openai-compatible:web_search",
        }
        with workbench_server.db_connect() as conn:
            conn.execute(
                "INSERT INTO learner_research_drafts(id,plan_id,candidates_json,created_at,expires_at) VALUES(?,?,?,?,?)",
                (draft_id, plan_id, json.dumps([candidate]), workbench_server.utc_now(), "2099-12-31T00:00:00Z"),
            )
        probe = self.handler()
        probe.create_learner_milestone({
            "draft_id": draft_id, "candidate_index": 0,
            "title": "用户编辑后的节点", "target_date": "2099-02-12", "date_kind": "estimate",
            "source_url": "https://attacker.example.test/fake", "source_title": "伪造标题",
            "evidence": "编辑后的摘要",
        })
        self.assertEqual(probe.result[0], 201)
        milestone = probe.result[1]["milestone"]
        self.assertEqual(milestone["title"], "用户编辑后的节点")
        self.assertEqual(milestone["source_url"], candidate["source_url"])
        self.assertEqual(milestone["source_title"], candidate["source_title"])
        self.assertEqual(milestone["date_kind"], "estimate")
        self.assertFalse(milestone["reviewed"])

    def test_optional_reminder_event_is_explicit_and_deduplicated(self):
        status, payload = self.make_plan()
        plan_id = payload["plan"]["id"]
        node = self.handler()
        node.create_learner_milestone({"plan_id": plan_id, "title": "仅用于提醒钩子测试", "target_date": "2099-01-01"})
        milestone_id = node.result[1]["milestone"]["id"]

        first = workbench_server.publish_learner_milestone_reminder(milestone_id)
        second = workbench_server.publish_learner_milestone_reminder(milestone_id)
        self.assertEqual(first["event_type"], "learner.milestone.reminder")
        self.assertEqual(first["id"], second["id"])
        self.assertEqual(first["target_url"], "/")
        with workbench_server.db_connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM notifications").fetchone()[0], 1)
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM push_subscriptions").fetchone()[0], 0)

    def test_schema_initialization_is_idempotent_and_preserves_layout_push_tables(self):
        with workbench_server.db_connect() as conn:
            before_tasks = conn.execute("SELECT COUNT(*) FROM tasks").fetchone()[0]
        workbench_server.initialize_db()
        with workbench_server.db_connect() as conn:
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM tasks").fetchone()[0], before_tasks)
            self.assertIsNone(conn.execute("SELECT value FROM app_settings WHERE key='learner_layout'").fetchone())
            self.assertEqual(conn.execute("SELECT COUNT(*) FROM push_subscriptions").fetchone()[0], 0)
            self.assertEqual(conn.execute("PRAGMA integrity_check").fetchone()[0], "ok")


if __name__ == "__main__":
    unittest.main()
