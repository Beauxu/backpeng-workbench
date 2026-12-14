import sqlite3
import unittest

from services import procedures


def conn():
    db = sqlite3.connect(":memory:")
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys=ON")
    procedures.ensure_schema(db)
    return db


def guide_payload(category_id, title="测试事项"):
    return {
        "category_id": category_id,
        "title": title,
        "summary": "一句话说明",
        "source_url": "https://example.com/guide",
        "steps": [
            {
                "id": "step-1",
                "title": "第一步",
                "description": "带身份证",
                "materials": ["身份证", "照片"],
                "tips": ["提前预约"],
                "duration_minutes": 15,
            },
            {
                "id": "step-2",
                "title": "第二步",
                "description": "现场办理",
                "materials": ["身份证"],
                "tips": [],
                "duration_minutes": 30,
            },
        ],
        "attachments": [
            {"step_id": "step-1", "url": "https://example.com/a.jpg", "caption": "材料样例"},
            {"step_id": "", "url": "https://example.com/b.jpg", "caption": "整体示意"},
        ],
        "change_note": "初稿",
    }


class ProcedureServiceTests(unittest.TestCase):
    def setUp(self):
        self.db = conn()

    def tearDown(self):
        self.db.close()

    def test_category_guide_version_and_run_snapshot(self):
        category = procedures.create_category(self.db, {"name": "民政"})["category"]
        created = procedures.create_guide(self.db, guide_payload(category["id"]))
        guide_id = created["guide"]["id"]
        self.assertEqual(created["guide"]["current_version_no"], 1)
        self.assertEqual(created["current"]["step_count"], 2)
        self.assertEqual(created["current"]["attachment_count"], 2)

        started = procedures.start_run(self.db, guide_id, {})
        run_id = started["run"]["id"]
        self.assertFalse(started["existing"])
        self.assertEqual(started["run"]["total_steps"], 2)
        self.assertEqual(started["run"]["version_no"], 1)

        updated_payload = guide_payload(category["id"], title="测试事项（新版）")
        updated_payload["steps"][0]["title"] = "新版第一步"
        updated_payload["base_version"] = 1
        updated = procedures.update_guide(self.db, guide_id, updated_payload)
        self.assertEqual(updated["guide"]["current_version_no"], 2)
        self.assertEqual(updated["current"]["title"], "测试事项（新版）")
        self.assertEqual(updated["current"]["steps"][0]["title"], "新版第一步")

        run = procedures.get_run(self.db, run_id)["run"]
        self.assertEqual(run["version_no"], 1)
        self.assertEqual(run["version"]["title"], "测试事项")
        self.assertEqual(run["version"]["steps"][0]["title"], "第一步")

        result = procedures.update_run(self.db, run_id, {
            "steps": [
                {"step_id": "step-1", "done": True, "note": "已带齐"},
                {"step_id": "step-2", "done": True},
            ],
            "status": "completed",
            "note": "一次办完",
        })["run"]
        self.assertEqual(result["status"], "completed")
        self.assertEqual(result["progress"], 100)
        self.assertEqual(result["steps"][0]["note"], "已带齐")

    def test_branch_graph_roundtrip_and_run_path(self):
        category = procedures.create_category(self.db, {"name": "分支"})["category"]
        payload = guide_payload(category["id"])
        payload["steps"].append({
            "id": "step-3",
            "title": "共同后续",
            "description": "两条路径汇合到这里",
            "materials": [],
            "tips": [],
            "duration_minutes": 0,
            "next_id": "",
            "branches": [],
        })
        payload["steps"][0]["next_id"] = "step-2"
        payload["steps"][0]["branches"] = [{
            "id": "branch-a",
            "label": "一方是港澳台居民",
            "hint": "证件类型不同",
            "target_id": "step-3",
        }]
        payload["steps"][2]["branches"] = [{
            "id": "branch-b",
            "label": "需要补材料",
            "target_id": "step-2",
        }]
        created = procedures.create_guide(self.db, payload)
        steps = created["current"]["steps"]
        self.assertEqual(steps[0]["next_id"], "step-2")
        self.assertEqual(steps[0]["branches"][0]["target_id"], "step-3")
        self.assertEqual(steps[2]["branches"][0]["target_id"], "step-2")

        run = procedures.start_run(self.db, created["guide"]["id"], {})["run"]
        self.assertEqual(run["total_steps"], 3)
        partial = procedures.update_run(self.db, run["id"], {"path": ["step-1", "step-3"]})["run"]
        self.assertEqual(partial["total_steps"], 2)
        self.assertEqual(partial["path"], ["step-1", "step-3"])
        full = procedures.update_run(self.db, run["id"], {
            "path": ["step-1", "step-3", "step-2"],
            "steps": [{"step_id": "step-1", "done": True}, {"step_id": "step-3", "done": True}],
        })["run"]
        self.assertEqual(full["total_steps"], 3)
        self.assertEqual(full["done_steps"], 2)
        self.assertEqual(full["progress"], 67)

        bad = guide_payload(category["id"])
        bad["steps"][0]["branches"] = [{"label": "坏分支", "target_id": "missing"}]
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.create_guide(self.db, bad)

    def test_run_switches_to_new_version_mid_run(self):
        category = procedures.create_category(self.db, {"name": "办理中加分支"})["category"]
        created = procedures.create_guide(self.db, guide_payload(category["id"]))
        guide_id = created["guide"]["id"]
        run = procedures.start_run(self.db, guide_id, {})["run"]
        procedures.update_run(self.db, run["id"], {
            "path": ["step-1"],
            "steps": [{"step_id": "step-1", "done": True, "note": "已带齐"}],
        })
        payload = guide_payload(category["id"])
        payload["base_version"] = 1
        payload["steps"][0]["branches"] = [
            {"id": "b-new", "label": "只收现金", "hint": "带零钱", "target_id": "step-3"}
        ]
        payload["steps"].append({
            "id": "step-3", "title": "去取现金", "description": "", "materials": [],
            "tips": [], "duration_minutes": 0, "next_id": "step-2", "branches": [],
        })
        saved = procedures.update_guide(self.db, guide_id, payload)
        self.assertEqual(saved["guide"]["current_version_no"], 2)
        switched = procedures.update_run(self.db, run["id"], {"version_no": 2})["run"]
        self.assertEqual(switched["version_no"], 2)
        self.assertEqual(switched["path"], ["step-1"])
        self.assertEqual(switched["total_steps"], 1)
        self.assertEqual(len(switched["version"]["steps"]), 3)
        states = {item["step_id"]: item for item in switched["steps"]}
        self.assertTrue(states["step-1"]["done"])
        self.assertEqual(states["step-1"]["note"], "已带齐")
        branches = switched["version"]["steps"][0]["branches"]
        self.assertEqual(branches[0]["label"], "只收现金")
        self.assertEqual(branches[0]["target_id"], "step-3")

    def test_run_version_switch_rejects_missing_walked_step(self):
        category = procedures.create_category(self.db, {"name": "切版本保护"})["category"]
        created = procedures.create_guide(self.db, guide_payload(category["id"]))
        guide_id = created["guide"]["id"]
        run = procedures.start_run(self.db, guide_id, {})["run"]
        procedures.update_run(self.db, run["id"], {
            "path": ["step-1"], "steps": [{"step_id": "step-1", "done": True}],
        })
        payload = guide_payload(category["id"])
        payload["base_version"] = 1
        payload["attachments"] = []
        payload["steps"][0]["id"] = "step-renamed"
        procedures.update_guide(self.db, guide_id, payload)
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.update_run(self.db, run["id"], {"version_no": 2})
        self.assertEqual(procedures.get_run(self.db, run["id"])["run"]["version_no"], 1)

    def test_start_run_returns_existing_active(self):
        category = procedures.create_category(self.db, {"name": "出入境"})["category"]
        guide_id = procedures.create_guide(self.db, guide_payload(category["id"]))["guide"]["id"]
        first = procedures.start_run(self.db, guide_id, {})
        second = procedures.start_run(self.db, guide_id, {})
        self.assertFalse(first["existing"])
        self.assertTrue(second["existing"])
        self.assertEqual(first["run"]["id"], second["run"]["id"])

    def test_base_version_conflict(self):
        category = procedures.create_category(self.db, {"name": "冲突"})["category"]
        guide_id = procedures.create_guide(self.db, guide_payload(category["id"]))["guide"]["id"]
        payload = guide_payload(category["id"])
        payload["base_version"] = 99
        with self.assertRaises(procedures.ProcedureConflict):
            procedures.update_guide(self.db, guide_id, payload)

    def test_only_https_attachment_urls(self):
        category = procedures.create_category(self.db, {"name": "地址"})["category"]
        payload = guide_payload(category["id"])
        payload["attachments"] = [{"step_id": "", "url": "http://example.com/a.jpg", "caption": ""}]
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.create_guide(self.db, payload)

        for bad in ("javascript:alert(1)", "https://user:pass@example.com/a.jpg", "https://"):
            payload = guide_payload(category["id"])
            payload["source_url"] = bad
            with self.assertRaises(procedures.ProcedureValidationError):
                procedures.create_guide(self.db, payload)

    def test_attachment_requires_existing_step(self):
        category = procedures.create_category(self.db, {"name": "附件"})["category"]
        payload = guide_payload(category["id"])
        payload["attachments"] = [{"step_id": "missing", "url": "https://example.com/a.jpg", "caption": ""}]
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.create_guide(self.db, payload)

    def test_category_delete_and_guide_archive(self):
        category = procedures.create_category(self.db, {"name": "可删"})["category"]
        guide_id = procedures.create_guide(self.db, guide_payload(category["id"]))["guide"]["id"]
        with self.assertRaises(procedures.ProcedureConflict):
            procedures.delete_category(self.db, category["id"])
        self.assertTrue(procedures.archive_guide(self.db, guide_id)["ok"])
        with self.assertRaises(procedures.ProcedureConflict):
            procedures.delete_category(self.db, category["id"])

    def test_nested_categories_hierarchy(self):
        root = procedures.create_category(self.db, {"name": "证件"})["category"]
        self.assertIsNone(root["parent_id"])
        child = procedures.create_category(self.db, {"name": "护照", "parent_id": root["id"]})["category"]
        self.assertEqual(child["parent_id"], root["id"])
        grand = procedures.create_category(self.db, {"name": "首次申请", "parent_id": child["id"]})["category"]
        self.assertEqual(grand["parent_id"], child["id"])
        by_id = {c["id"]: c for c in procedures.list_library(self.db)["categories"]}
        self.assertEqual(by_id[child["id"]]["parent_id"], root["id"])
        self.assertEqual(by_id[grand["id"]]["parent_id"], child["id"])

    def test_category_depth_limit(self):
        parent = None
        for i in range(procedures.MAX_CATEGORY_DEPTH):
            parent = procedures.create_category(self.db, {"name": f"层{i}", "parent_id": parent})["category"]["id"]
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.create_category(self.db, {"name": "超限", "parent_id": parent})

    def test_category_cycle_and_self_parent_rejected(self):
        a = procedures.create_category(self.db, {"name": "甲"})["category"]
        b = procedures.create_category(self.db, {"name": "乙", "parent_id": a["id"]})["category"]
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.update_category(self.db, a["id"], {"name": "甲", "parent_id": a["id"]})
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.update_category(self.db, a["id"], {"name": "甲", "parent_id": b["id"]})

    def test_move_category_and_delete_with_children_blocked(self):
        a = procedures.create_category(self.db, {"name": "A"})["category"]
        b = procedures.create_category(self.db, {"name": "B"})["category"]
        c = procedures.create_category(self.db, {"name": "C", "parent_id": a["id"]})["category"]
        with self.assertRaises(procedures.ProcedureConflict):
            procedures.delete_category(self.db, a["id"])
        moved = procedures.update_category(self.db, c["id"], {"name": "C", "parent_id": b["id"]})["category"]
        self.assertEqual(moved["parent_id"], b["id"])
        self.assertTrue(procedures.delete_category(self.db, a["id"])["ok"])

    def test_category_direct_counts_and_parent_field(self):
        root = procedures.create_category(self.db, {"name": "根"})["category"]
        child = procedures.create_category(self.db, {"name": "子", "parent_id": root["id"]})["category"]
        procedures.create_guide(self.db, guide_payload(child["id"], title="子事项"))
        by_id = {c["id"]: c for c in procedures.list_library(self.db)["categories"]}
        self.assertEqual(by_id[root["id"]]["count"], 0)
        self.assertEqual(by_id[child["id"]]["count"], 1)
        self.assertEqual(by_id[child["id"]]["parent_id"], root["id"])

    def test_party_materials_roundtrip(self):
        category = procedures.create_category(self.db, {"name": "物业"})["category"]
        payload = guide_payload(category["id"])
        payload["party_a"] = "物业管理处"
        payload["party_b"] = "业主"
        payload["steps"][0]["materials_a"] = ["申请表", "盖章文件"]
        payload["steps"][0]["materials_b"] = ["身份证", "房产证"]
        payload["steps"][1]["materials_b"] = ["身份证"]
        created = procedures.create_guide(self.db, payload)
        current = created["current"]
        self.assertEqual(current["party_a"], "物业管理处")
        self.assertEqual(current["party_b"], "业主")
        self.assertEqual(current["steps"][0]["materials_a"], ["申请表", "盖章文件"])
        self.assertEqual(current["steps"][0]["materials_b"], ["身份证", "房产证"])
        self.assertEqual(current["steps"][0]["materials"], ["身份证", "照片"])
        self.assertEqual(current["steps"][1]["materials_a"], [])
        run = procedures.start_run(self.db, created["guide"]["id"], {})["run"]
        self.assertEqual(run["version"]["party_a"], "物业管理处")
        self.assertEqual(run["version"]["steps"][0]["materials_b"], ["身份证", "房产证"])

    def test_party_defaults_when_absent(self):
        category = procedures.create_category(self.db, {"name": "默认"})["category"]
        current = procedures.create_guide(self.db, guide_payload(category["id"]))["current"]
        self.assertEqual(current["party_a"], "办理方")
        self.assertEqual(current["party_b"], "需要办理方")
        self.assertEqual(current["steps"][0]["materials_a"], [])
        self.assertEqual(current["steps"][0]["materials_b"], [])

    def test_party_materials_validation(self):
        category = procedures.create_category(self.db, {"name": "校验"})["category"]
        bad = guide_payload(category["id"])
        bad["steps"][0]["materials_a"] = [123]
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.create_guide(self.db, bad)
        long = guide_payload(category["id"])
        long["party_a"] = "超" * 25
        with self.assertRaises(procedures.ProcedureValidationError):
            procedures.create_guide(self.db, long)


if __name__ == "__main__":
    unittest.main()
