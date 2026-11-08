"""Route contract: every mutating /api route is registered, and registered
write paths really go through the shared service layer.

Why this exists: tasks used to be implemented twice (UI route + capability
handler) and the copies drifted — the UI skipped the `task.deleted` event and
allowed different title lengths. This test makes the inventory explicit so a
new mutating route cannot appear without someone deciding where its logic
lives.
"""
from __future__ import annotations

import ast
import json
import re
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import server as workbench_server  # noqa: E402
from control import events, handlers  # noqa: E402

INVENTORY = ROOT / "control" / "internal_endpoints.json"
MUTATING_METHODS = ("POST", "PUT", "DELETE", "PATCH")


def _scan_routes(source: str) -> set[tuple[str, str, str]]:
    """(method, match, path) for every /api route handled by a mutating method."""
    found: set[tuple[str, str, str]] = set()
    for node in ast.walk(ast.parse(source)):
        if not isinstance(node, ast.FunctionDef) or node.name not in {
            f"do_{method}" for method in MUTATING_METHODS
        }:
            continue
        method = node.name[3:]
        for sub in ast.walk(node):
            if (
                isinstance(sub, ast.Compare)
                and isinstance(sub.left, ast.Name)
                and sub.left.id == "path"
                and isinstance(sub.ops[0], ast.Eq)
            ):
                value = getattr(sub.comparators[0], "value", None)
                if isinstance(value, str) and value.startswith("/api/"):
                    found.add((method, "eq", value))
            if (
                isinstance(sub, ast.Call)
                and isinstance(sub.func, ast.Attribute)
                and sub.func.attr == "startswith"
                and isinstance(sub.func.value, ast.Name)
                and sub.func.value.id == "path"
                and sub.args
            ):
                value = getattr(sub.args[0], "value", None)
                if isinstance(value, str) and value.startswith("/api/"):
                    found.add((method, "prefix", value))
    # `path.startswith("/api/")` is the auth/block guard, not a route.
    return {route for route in found if not (route[1] == "prefix" and route[2] == "/api/")}


def _function_body(source: str, name: str) -> str | None:
    tree = ast.parse(source)
    for node in ast.walk(tree):
        if isinstance(node, ast.FunctionDef) and node.name == name:
            start = min(
                [node.lineno] + [decorator.lineno for decorator in node.decorator_list]
            )
            return "\n".join(source.splitlines()[start - 1 : node.end_lineno])
    return None


class RouteInventoryTests(unittest.TestCase):
    def setUp(self):
        self.source = (ROOT / "server.py").read_text(encoding="utf-8")
        self.routes = _scan_routes(self.source)
        self.inventory = json.loads(INVENTORY.read_text(encoding="utf-8"))
        self.entries = {
            (item["method"], item["match"], item["path"]): item
            for item in self.inventory["endpoints"]
        }

    def test_every_mutating_route_is_registered(self):
        missing = sorted(self.routes - set(self.entries))
        self.assertEqual([], missing, f"unregistered mutating routes: {missing}")

    def test_inventory_has_no_stale_entries(self):
        stale = sorted(set(self.entries) - self.routes)
        self.assertEqual([], stale, f"registered but no longer routed: {stale}")

    def test_every_entry_has_exactly_one_owner(self):
        for key, item in self.entries.items():
            owners = [field for field in ("service", "shared", "exempt", "pending") if field in item]
            self.assertEqual(1, len(owners), f"{key} declares {owners}")
            if "service" not in item:
                self.assertTrue(str(item[owners[0]]).strip(), f"{key} needs a reason")

    def test_service_references_resolve(self):
        for key, item in self.entries.items():
            if "service" not in item:
                continue
            module_name, _, function_name = item["service"].partition(".")
            module = __import__(f"services.{module_name}", fromlist=[function_name])
            self.assertTrue(
                callable(getattr(module, function_name, None)),
                f"{key} points at missing services.{item['service']}",
            )

    def test_shared_references_resolve(self):
        for key, item in self.entries.items():
            if "shared" not in item:
                continue
            module_name, _, function_name = item["shared"].rpartition(".")
            module = __import__(module_name, fromlist=[function_name])
            self.assertTrue(
                callable(getattr(module, function_name, None)),
                f"{key} points at missing {item['shared']}",
            )

    def test_pending_count_does_not_grow(self):
        pending = [key for key, item in self.entries.items() if "pending" in item]
        self.assertLessEqual(
            len(pending),
            self.inventory["pending_baseline"],
            "a new mutating route was added without a shared implementation; "
            "converge it or raise pending_baseline deliberately",
        )


class TaskWritePathTests(unittest.TestCase):
    """The task write path must not be re-implemented behind the service layer."""

    def setUp(self):
        self.server_source = (ROOT / "server.py").read_text(encoding="utf-8")
        self.handler_source = (ROOT / "control" / "handlers.py").read_text(encoding="utf-8")

    def _assert_uses_service(self, source: str, name: str, call: str):
        body = _function_body(source, name)
        self.assertIsNotNone(body, f"{name} not found")
        self.assertIn(call, body, f"{name} should call {call}")
        self.assertIsNone(
            re.search(r"(INSERT INTO tasks|UPDATE tasks|DELETE FROM tasks)", body),
            f"{name} must not run task SQL itself",
        )

    def test_ui_routes_delegate_to_services(self):
        self._assert_uses_service(self.server_source, "create_task", "tasks_service.create")
        self._assert_uses_service(self.server_source, "update_task", "tasks_service.update")
        self.assertIn("tasks_service.delete", self.server_source)
        self.assertIn("settings_service.apply", self.server_source)

    def test_capability_handlers_delegate_to_services(self):
        self._assert_uses_service(self.handler_source, "create_task", "tasks_service.create")
        self._assert_uses_service(self.handler_source, "update_task", "tasks_service.update")
        self._assert_uses_service(self.handler_source, "delete_task", "tasks_service.delete")
        self._assert_uses_service(self.handler_source, "list_tasks", "tasks_service.list_tasks")

    def test_server_has_no_stray_task_writes(self):
        # The one INSERT left is first-run sample data (seed_demo_data).
        self.assertEqual(1, self.server_source.count("INSERT INTO tasks"))
        self.assertNotIn("UPDATE tasks", self.server_source)
        self.assertNotIn("DELETE FROM tasks", self.server_source)


class ServiceBehaviourTests(unittest.TestCase):
    """Both callers must observe identical validation."""

    def test_title_limit_is_shared(self):
        from services import tasks as tasks_service

        with self.assertRaises(ValueError):
            tasks_service.clean_title("x" * 121)
        self.assertEqual("  ok  ".strip(), tasks_service.clean_title("  ok  "))
        with self.assertRaises(ValueError):
            tasks_service.clean_title("   ")

    def test_due_at_format_is_shared(self):
        from services import tasks as tasks_service

        self.assertEqual("", tasks_service.clean_due_at(""))
        self.assertEqual("2026-11-06T09:30", tasks_service.clean_due_at(" 2026-11-06T09:30 "))
        with self.assertRaises(ValueError):
            tasks_service.clean_due_at("tomorrow")

    def test_settings_language_whitelist_is_shared(self):
        from services import settings as settings_service

        with self.assertRaises(ValueError):
            settings_service.clean({"language": "xx"}, languages={"zh-CN"})
        self.assertEqual({"language": "zh-CN"}, settings_service.clean({"language": "zh-CN"}, languages={"zh-CN"}))
        # App name is no longer configurable: the wordmark is fixed branding.
        with self.assertRaises(ValueError):
            settings_service.clean({"app_name": "工作台"}, languages={"zh-CN"})
        with self.assertRaises(ValueError):
            settings_service.clean({}, languages={"zh-CN"})


class EventSourceTests(unittest.TestCase):
    """The UI delete path now journals `task.deleted` too — it used to skip it."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="route-contract-")
        self.patch = patch.object(workbench_server, "DATA_DIR", Path(self.temp.name))
        self.patch.start()
        # db_connect() falls back to the module-level DB_PATH, which is bound at
        # import time; patch it too so the test never touches the real database.
        self.patch_db = patch.object(workbench_server, "DB_PATH", Path(self.temp.name) / "workbench.db")
        self.patch_db.start()
        workbench_server.initialize_db()
        self.conn = workbench_server.db_connect()
        events.ensure_table(self.conn)
        self.identity_id = self.conn.execute("SELECT id FROM identities ORDER BY id LIMIT 1").fetchone()[0]

    def tearDown(self):
        self.conn.close()
        self.patch_db.stop()
        self.patch.stop()
        self.temp.cleanup()

    def _journal(self):
        return [
            (row["kind"], row["source"], row["actor"])
            for row in self.conn.execute(
                "SELECT kind,source,actor FROM control_events ORDER BY id"
            )
        ]

    def test_ui_paths_journal_with_ui_source(self):
        from services import tasks as tasks_service

        task = tasks_service.create(
            self.conn, identity_id=self.identity_id, title="界面建的", source="ui", actor="owner"
        )
        tasks_service.update(self.conn, task["id"], {"done": True}, source="ui", actor="owner")
        tasks_service.delete(self.conn, task["id"], source="ui", actor="owner")
        self.assertEqual(
            [
                ("task.created", "ui", "owner"),
                ("task.updated", "ui", "owner"),
                ("task.deleted", "ui", "owner"),
            ],
            self._journal(),
        )

    def test_agent_paths_journal_with_session_identity(self):
        from services import tasks as tasks_service

        task = tasks_service.create(
            self.conn, identity_id=self.identity_id, title="代理建的", source="agent", actor="s-42"
        )
        tasks_service.delete(self.conn, task["id"], source="agent", actor="s-42")
        self.assertEqual(
            [("task.created", "agent", "s-42"), ("task.deleted", "agent", "s-42")],
            self._journal(),
        )

    def test_validation_is_identical_for_both_callers(self):
        from services import tasks as tasks_service

        for source in ("ui", "agent"):
            with self.assertRaises(ValueError):
                tasks_service.create(
                    self.conn, identity_id=self.identity_id, title="x" * 121, source=source
                )
            with self.assertRaises(LookupError):
                tasks_service.create(self.conn, identity_id=999999, title="x", source=source)


if __name__ == "__main__":
    unittest.main()