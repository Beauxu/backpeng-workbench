"""待办附件（链接 / 文件）的服务层测试。

附件是叠在任务上的一层：[{"type":"link","url","label"} | {"type":"file","id","name","size","mime"}]。
链接只收 http(s)；文件引用上传端点发的 32 位 id。这里覆盖校验、创建、编辑、解析。
"""
from __future__ import annotations

import json
import sqlite3
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from services import tasks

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
CREATE TABLE task_attachments(
    id TEXT PRIMARY KEY, name TEXT NOT NULL, size INTEGER NOT NULL DEFAULT 0,
    mime TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL
);
CREATE TABLE task_day_state(
    task_id INTEGER NOT NULL, day TEXT NOT NULL, state TEXT NOT NULL, at TEXT NOT NULL,
    PRIMARY KEY(task_id, day)
);
"""
FID = "a" * 32


def conn():
    c = sqlite3.connect(":memory:")
    c.row_factory = sqlite3.Row
    c.executescript(SCHEMA)
    c.execute("INSERT INTO identities(id,name) VALUES(1,'工作者')")
    return c


class CleanAttachments(unittest.TestCase):
    def test_empty(self):
        self.assertEqual(tasks.clean_attachments(None), "[]")
        self.assertEqual(tasks.clean_attachments(""), "[]")
        self.assertEqual(tasks.clean_attachments([]), "[]")

    def test_link(self):
        out = json.loads(tasks.clean_attachments([{"type": "link", "url": "https://gov.cn/form", "label": "办事网站"}]))
        self.assertEqual(out, [{"type": "link", "url": "https://gov.cn/form", "label": "办事网站"}])

    def test_link_requires_http(self):
        for bad in ("ftp://x", "javascript:alert(1)", "gov.cn", ""):
            with self.assertRaises(ValueError):
                tasks.clean_attachments([{"type": "link", "url": bad}])

    def test_file(self):
        out = json.loads(tasks.clean_attachments([{"type": "file", "id": FID, "name": "表.pdf", "size": 123, "mime": "application/pdf"}]))
        self.assertEqual(out[0]["id"], FID)
        self.assertEqual(out[0]["name"], "表.pdf")

    def test_file_bad_id(self):
        with self.assertRaises(ValueError):
            tasks.clean_attachments([{"type": "file", "id": "../etc/passwd", "name": "x"}])

    def test_bad_type(self):
        with self.assertRaises(ValueError):
            tasks.clean_attachments([{"type": "exe", "url": "https://x"}])

    def test_max(self):
        many = [{"type": "link", "url": "https://x"}] * (tasks.ATTACH_MAX + 1)
        with self.assertRaises(ValueError):
            tasks.clean_attachments(many)

    def test_json_string_input(self):
        out = json.loads(tasks.clean_attachments(json.dumps([{"type": "link", "url": "http://a"}])))
        self.assertEqual(out[0]["url"], "http://a")


class CreateUpdate(unittest.TestCase):
    def test_create_with_attachments(self):
        c = conn()
        att = [{"type": "link", "url": "https://site.gov", "label": "办理"}]
        t = tasks.create(c, identity_id=1, title="去网站办事", attachments=att)
        self.assertEqual(tasks.attachments_list(t), [{"type": "link", "url": "https://site.gov", "label": "办理"}])
        got = tasks.get(c, t["id"])
        self.assertEqual(tasks.attachments_list(got)[0]["url"], "https://site.gov")

    def test_create_default_empty(self):
        c = conn()
        t = tasks.create(c, identity_id=1, title="无附件")
        self.assertEqual(tasks.attachments_list(t), [])

    def test_update_attachments(self):
        c = conn()
        t = tasks.create(c, identity_id=1, title="x")
        res = tasks.update(c, t["id"], {"attachments": [{"type": "file", "id": FID, "name": "f.pdf", "size": 9, "mime": "application/pdf"}]})
        self.assertIn("attachments", res["changed"])
        self.assertEqual(tasks.attachments_list(res["task"])[0]["id"], FID)
        # 清空
        res2 = tasks.update(c, t["id"], {"attachments": []})
        self.assertEqual(tasks.attachments_list(res2["task"]), [])

    def test_update_rejects_bad_link(self):
        c = conn()
        t = tasks.create(c, identity_id=1, title="x")
        with self.assertRaises(ValueError):
            tasks.update(c, t["id"], {"attachments": [{"type": "link", "url": "javascript:x"}]})

    def test_attachments_list_bad_json(self):
        self.assertEqual(tasks.attachments_list({"attachments": "not json"}), [])
        self.assertEqual(tasks.attachments_list({}), [])


if __name__ == "__main__":
    unittest.main()
