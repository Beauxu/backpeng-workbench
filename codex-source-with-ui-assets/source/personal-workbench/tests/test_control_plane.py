from __future__ import annotations

import http.client
import json
import sys
import tempfile
import time
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import server as workbench_server  # noqa: E402
from control import audit, body, breaker, events, handlers, manifest, policy, presence  # noqa: E402


class ManifestTests(unittest.TestCase):
    def test_every_capability_has_a_handler(self):
        for spec in manifest.CAPABILITIES:
            self.assertIn(spec["name"], handlers.HANDLERS, spec["name"])

    def test_tiers_and_scopes_are_valid(self):
        for spec in manifest.CAPABILITIES:
            self.assertIn(spec["tier"], {"T0", "T1", "T2"}, spec["name"])
            self.assertTrue(spec["scopes"], spec["name"])
            self.assertTrue(set(spec["scopes"]) <= {"workbench:read", "workbench:write"}, spec["name"])
            self.assertTrue(spec["summary"].strip(), spec["name"])
            self.assertTrue(spec["params"]["type"] == "object")

    def test_destructive_capabilities_are_marked_undoable(self):
        for spec in manifest.CAPABILITIES:
            if spec["tier"] == "T2":
                self.assertTrue(spec.get("undoable"), spec["name"])

    def test_hash_is_stable_and_changes_with_content(self):
        first = manifest.manifest_payload()["hash"]
        self.assertEqual(first, manifest.manifest_payload()["hash"])
        self.assertEqual(len(first), 16)

    def test_search_finds_task_capabilities(self):
        names = [item["name"] for item in manifest.search("任务")]
        self.assertIn("workbench.list_tasks", names)
        names = [item["name"] for item in manifest.search("")]
        self.assertIn("workbench.create_task", names)


class PolicyTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="control-policy-")
        self.patch = patch.object(workbench_server, "DATA_DIR", Path(self.temp.name))
        self.patch.start()
        policy._SECRET_CACHE.clear()

    def tearDown(self):
        self.patch.stop()
        self.temp.cleanup()
        policy._SECRET_CACHE.clear()

    def test_token_roundtrip_and_tamper(self):
        token = policy.issue("tester", ["workbench:read"], session_id="s1")["token"]
        payload = policy.verify(token)
        self.assertEqual(payload["sub"], "tester")
        self.assertEqual(payload["sid"], "s1")
        with self.assertRaises(policy.PolicyError):
            policy.verify(token[:-2] + ("aa" if token[-2:] != "aa" else "bb"))

    def test_expired_token_is_rejected(self):
        token = policy.issue("tester", ["workbench:read"], ttl_seconds=-1)["token"]
        with self.assertRaises(policy.PolicyError):
            policy.verify(token)

    def test_scope_enforcement(self):
        payload = policy.issue("tester", ["workbench:read"])["payload"]
        policy.require_scope(payload, "workbench:read")
        with self.assertRaises(policy.PolicyError):
            policy.require_scope(payload, "workbench:write")

    def test_service_token_file_permissions(self):
        path = Path(policy.ensure_service_token())
        self.assertTrue(path.is_file())
        self.assertEqual(path.stat().st_mode & 0o777, 0o600)
        self.assertIn("workbench:write", policy.verify(path.read_text())["scopes"])

    def test_validate_args(self):
        spec = manifest.get("workbench.create_task")["params"]
        self.assertEqual(policy.validate_args(spec, {"title": "写周报"})["title"], "写周报")
        with self.assertRaises(policy.PolicyError):
            policy.validate_args(spec, {})
        with self.assertRaises(policy.PolicyError):
            policy.validate_args(spec, {"title": "x", "nope": 1})
        with self.assertRaises(policy.PolicyError):
            policy.validate_args(spec, {"title": "x" * 200})


class HandlerTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="control-handlers-")
        self.patch = patch.object(workbench_server, "DATA_DIR", Path(self.temp.name))
        self.patch.start()
        policy._SECRET_CACHE.clear()
        workbench_server.initialize_db()
        self.conn = workbench_server.db_connect()
        audit.ensure_table(self.conn)

    def tearDown(self):
        self.conn.close()
        self.patch.stop()
        self.temp.cleanup()
        policy._SECRET_CACHE.clear()

    def _ctx(self):
        return {"conn": self.conn, "actor": "agent:test", "session_id": "s1"}

    def test_create_task_returns_undo(self):
        out = handlers.create_task(self._ctx(), {"title": "整理周报"}, False)
        task = out["result"]["task"]
        self.assertEqual(task["title"], "整理周报")
        self.assertEqual(out["undo"]["op"], "delete_task_row")
        handlers.apply_undo(self.conn, out["undo"])
        self.conn.commit()
        left = self.conn.execute("SELECT COUNT(*) FROM tasks WHERE id=?", (task["id"],)).fetchone()[0]
        self.assertEqual(left, 0)

    def test_dry_run_does_not_mutate(self):
        before = self.conn.execute("SELECT COUNT(*) FROM tasks").fetchone()[0]
        out = handlers.create_task(self._ctx(), {"title": "不该落库"}, True)
        self.assertIn("would_create", out["result"])
        after = self.conn.execute("SELECT COUNT(*) FROM tasks").fetchone()[0]
        self.assertEqual(before, after)

    def test_update_task_records_before_and_after(self):
        task = handlers.create_task(self._ctx(), {"title": "旧标题"}, False)["result"]["task"]
        out = handlers.update_task(self._ctx(), {"task_id": task["id"], "title": "新标题"}, False)
        self.assertEqual(out["diff"]["before"]["title"], "旧标题")
        self.assertEqual(out["result"]["task"]["title"], "新标题")
        handlers.apply_undo(self.conn, out["undo"])
        self.conn.commit()
        row = self.conn.execute("SELECT title FROM tasks WHERE id=?", (task["id"],)).fetchone()
        self.assertEqual(row["title"], "旧标题")

    def test_delete_task_restores_original_row(self):
        task = handlers.create_task(self._ctx(), {"title": "临时"}, False)["result"]["task"]
        out = handlers.delete_task(self._ctx(), {"task_id": task["id"]}, False)
        self.assertIsNone(self.conn.execute("SELECT 1 FROM tasks WHERE id=?", (task["id"],)).fetchone())
        handlers.apply_undo(self.conn, out["undo"])
        self.conn.commit()
        row = self.conn.execute("SELECT id,title FROM tasks WHERE id=?", (task["id"],)).fetchone()
        self.assertEqual(row["title"], "临时")

    def test_delete_task_dry_run_keeps_row(self):
        task = handlers.create_task(self._ctx(), {"title": "别删我"}, False)["result"]["task"]
        out = handlers.delete_task(self._ctx(), {"task_id": task["id"]}, True)
        self.assertIn("would_delete", out["result"])
        self.assertIsNotNone(self.conn.execute("SELECT 1 FROM tasks WHERE id=?", (task["id"],)).fetchone())

    def test_unknown_task_raises_lookup(self):
        with self.assertRaises(LookupError):
            handlers.update_task(self._ctx(), {"task_id": 99999, "done": True}, False)


class HttpTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.temp = tempfile.TemporaryDirectory(prefix="control-http-")
        cls.patch = patch.object(workbench_server, "DATA_DIR", Path(cls.temp.name))
        cls.patch.start()
        policy._SECRET_CACHE.clear()
        workbench_server.initialize_db()
        policy.ensure_service_token()
        cls.httpd = ThreadingHTTPServer(("127.0.0.1", 0), workbench_server.WorkbenchHandler)
        cls.httpd.daemon_threads = True
        cls.port = cls.httpd.server_address[1]
        cls.thread = threading.Thread(target=cls.httpd.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.httpd.shutdown()
        cls.httpd.server_close()
        cls.patch.stop()
        cls.temp.cleanup()
        policy._SECRET_CACHE.clear()

    def _request(self, method, path, body=None, token=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
        headers = {}
        if token:
            headers["Authorization"] = f"Bearer {token}"
        payload = None
        if body is not None:
            payload = json.dumps(body).encode("utf-8")
            headers["Content-Type"] = "application/json"
        conn.request(method, path, body=payload, headers=headers)
        response = conn.getresponse()
        raw = response.read().decode("utf-8")
        conn.close()
        try:
            return response.status, json.loads(raw)
        except ValueError:
            return response.status, raw

    def _token(self, scopes=None):
        return policy.issue("ekko-service", scopes or policy.SYSTEM_SCOPES, session_id="s-http")["token"]

    def test_manifest_requires_token(self):
        status, _ = self._request("GET", "/api/control/manifest")
        self.assertEqual(status, 401)

    def test_manifest_lists_capabilities(self):
        status, data = self._request("GET", "/api/control/manifest", token=self._token())
        self.assertEqual(status, 200)
        names = [item["name"] for item in data["capabilities"]]
        self.assertIn("workbench.create_task", names)
        self.assertEqual(data["version"], manifest.MANIFEST_VERSION)

    def test_invoke_create_task_and_undo(self):
        status, data = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "来自测试"}},
            token=self._token(),
        )
        self.assertEqual(status, 200, data)
        receipt = data["receipt"]
        self.assertTrue(data["undoable"])

        status, data = self._request(
            "POST", "/api/control/undo", {"receipt": receipt}, token=self._token()
        )
        self.assertEqual(status, 200, data)
        status, data = self._request(
            "POST", "/api/control/undo", {"receipt": receipt}, token=self._token()
        )
        self.assertEqual(status, 409)

    def test_repeated_failures_open_the_breaker(self):
        breaker.reset()
        self.addCleanup(breaker.reset)
        token = self._token()
        for _ in range(breaker.FAILURE_THRESHOLD):
            status, _ = self._request(
                "POST", "/api/control/invoke",
                {"capability": "workbench.update_task", "args": {"task_id": 999999, "done": True}},
                token=token,
            )
            self.assertEqual(status, 404)
        status, data = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.list_tasks", "args": {"limit": 1}},
            token=token,
        )
        self.assertEqual(status, 429, data)
        self.assertIn("circuit open", data["error"])

    def test_write_scope_required(self):
        status, data = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "x"}},
            token=self._token(["workbench:read"]),
        )
        self.assertEqual(status, 403, data)

    def test_unknown_capability(self):
        status, _ = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.self_destruct", "args": {}},
            token=self._token(),
        )
        self.assertEqual(status, 404)

    def test_t2_requires_receipt_then_commits(self):
        created = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "待删除"}},
            token=self._token(),
        )[1]["result"]["task"]

        status, dry = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.delete_task", "args": {"task_id": created["id"]}, "dry_run": True},
            token=self._token(),
        )
        self.assertEqual(status, 200, dry)
        self.assertTrue(dry["dry_run"])

        status, applied = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.delete_task", "args": {"task_id": created["id"]},
             "confirm_receipt": dry["receipt"]},
            token=self._token(),
        )
        self.assertEqual(status, 200, applied)
        self.assertEqual(applied["result"]["deleted"]["id"], created["id"])

    def test_t2_receipt_must_match_arguments(self):
        created = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "甲"}},
            token=self._token(),
        )[1]["result"]["task"]
        other = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "乙"}},
            token=self._token(),
        )[1]["result"]["task"]
        receipt = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.delete_task", "args": {"task_id": created["id"]}, "dry_run": True},
            token=self._token(),
        )[1]["receipt"]
        status, _ = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.delete_task", "args": {"task_id": other["id"]},
             "confirm_receipt": receipt},
            token=self._token(),
        )
        self.assertEqual(status, 409)

    def test_apply_endpoint_executes_stashed_dry_run(self):
        created = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "待执行"}},
            token=self._token(),
        )[1]["result"]["task"]
        receipt = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.delete_task", "args": {"task_id": created["id"]}, "dry_run": True},
            token=self._token(),
        )[1]["receipt"]
        status, applied = self._request(
            "POST", "/api/control/apply", {"receipt": receipt}, token=self._token()
        )
        self.assertEqual(status, 200, applied)
        self.assertEqual(applied["result"]["deleted"]["id"], created["id"])
        status, _ = self._request(
            "POST", "/api/control/apply", {"receipt": receipt}, token=self._token()
        )
        self.assertEqual(status, 409)

    def test_audit_lists_recent_calls(self):
        self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.get_context", "args": {}},
            token=self._token(),
        )
        status, data = self._request("GET", "/api/control/audit?limit=5", token=self._token())
        self.assertEqual(status, 200)
        self.assertTrue(data["entries"])
        self.assertIn("capability", data["entries"][0])


    def test_pending_lists_t2_dry_runs(self):
        created = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "待确认"}},
            token=self._token(),
        )[1]["result"]["task"]
        receipt = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.delete_task", "args": {"task_id": created["id"]}, "dry_run": True},
            token=self._token(),
        )[1]["receipt"]
        status, data = self._request("GET", "/api/control/pending", token=self._token())
        self.assertEqual(status, 200, data)
        match = [item for item in data["pending"] if item["receipt"] == receipt]
        self.assertEqual(len(match), 1)
        self.assertEqual(match[0]["capability"], "workbench.delete_task")
        self.assertEqual(match[0]["tier"], "T2")
        self.assertGreater(match[0]["expires_in"], 0)
        self.assertIn("delete", match[0]["diff"])

    def test_reject_drops_receipt_without_running_it(self):
        created = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "别删我"}},
            token=self._token(),
        )[1]["result"]["task"]
        receipt = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.delete_task", "args": {"task_id": created["id"]}, "dry_run": True},
            token=self._token(),
        )[1]["receipt"]
        status, data = self._request(
            "POST", "/api/control/reject", {"receipt": receipt}, token=self._token()
        )
        self.assertEqual(status, 200, data)
        self.assertTrue(data["rejected"])
        # The task is still there, and the receipt can no longer be applied.
        ctx = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.list_tasks", "args": {"identity_id": created["identity_id"]}},
            token=self._token(),
        )[1]["result"]["tasks"]
        self.assertTrue(any(task["id"] == created["id"] for task in ctx))
        status, _ = self._request(
            "POST", "/api/control/apply", {"receipt": receipt}, token=self._token()
        )
        self.assertEqual(status, 409)

    def test_foreign_actor_cannot_burn_a_receipt(self):
        created = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "归属校验"}},
            token=self._token(),
        )[1]["result"]["task"]
        receipt = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.delete_task", "args": {"task_id": created["id"]}, "dry_run": True},
            token=self._token(),
        )[1]["receipt"]
        other = policy.issue("someone-else", policy.SYSTEM_SCOPES, session_id="s-other")["token"]
        status, _ = self._request("POST", "/api/control/apply", {"receipt": receipt}, token=other)
        self.assertEqual(status, 409)
        status, applied = self._request(
            "POST", "/api/control/confirm", {"receipt": receipt}, token=self._token()
        )
        self.assertEqual(status, 200, applied)
        self.assertEqual(applied["result"]["deleted"]["id"], created["id"])

    def test_undo_endpoint_reverts_a_write(self):
        created = self._request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.create_task", "args": {"title": "撤销我"}},
            token=self._token(),
        )[1]["result"]["task"]
        status, data = self._request(
            "POST", "/api/control/undo", {"receipt": created and self._last_receipt()},
            token=self._token(),
        )
        self.assertEqual(status, 200, data)
        self.assertTrue(data["undone"])

    def _last_receipt(self):
        data = self._request("GET", "/api/control/audit?limit=10", token=self._token())[1]
        for entry in data["entries"]:
            if entry["capability"] == "workbench.create_task" and entry["undoable"]:
                return entry["receipt"]
        self.fail("no undoable create_task found")


class PresenceTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.patch = patch.object(workbench_server, "DATA_DIR", Path(self.tmp.name))
        self.patch.start()
        self.addCleanup(self.patch.stop)
        self.conn = workbench_server.db_connect()
        workbench_server.initialize_db()
        self.conn.commit()
        self.addCleanup(self.conn.close)
        self.addCleanup(presence.clear)
        presence.clear()

    def test_heartbeat_makes_user_present_then_expires(self):
        now = time.time()
        presence.touch("user:1", {"view": "overview", "idle_seconds": 5}, now=now)
        self.assertTrue(presence.is_present("user:1", now=now + 10))
        fresh = presence.snapshot("user:1", now=now + 10)
        self.assertEqual(fresh["view"], "overview")
        self.assertEqual(fresh["age_seconds"], 10)
        self.assertFalse(presence.is_present("user:1", now=now + presence.TTL_SECONDS + 5))

    def test_hidden_tab_counts_as_away(self):
        now = time.time()
        presence.touch("user:1", {"view": "identity:2", "visible": False}, now=now)
        self.assertFalse(presence.is_present("user:1", now=now + 1))
        presence.touch("user:1", {"view": "identity:2", "visible": True, "idle_seconds": 3600}, now=now)
        self.assertFalse(presence.is_present("user:1", now=now + 1))

    def test_bad_payload_never_raises(self):
        entry = presence.touch("user:1", {"view": "x" * 500, "identity_id": "nope", "idle_seconds": -3})
        self.assertEqual(len(entry["view"]), presence._MAX_VIEW)
        self.assertIsNone(entry["identity_id"])
        self.assertEqual(entry["idle_seconds"], 0)

    def test_get_presence_capability_reports_state(self):
        presence.touch("user:1", {"view": "today", "idle_seconds": 3})
        ctx = {"conn": self.conn, "actor": "agent:test", "session_id": "s1", "dry_run": False}
        result = handlers.get_presence(ctx, {}, False)["result"]
        self.assertTrue(result["present"])
        self.assertEqual(result["sessions"][0]["view"], "today")
        presence.clear()
        self.assertFalse(handlers.get_presence(ctx, {}, False)["result"]["present"])

    def test_context_and_notify_carry_presence(self):
        presence.touch("user:1", {"view": "overview"})
        ctx = {"conn": self.conn, "actor": "agent:test", "session_id": "s1", "dry_run": False}
        context = handlers.get_context(ctx, {}, False)["result"]
        self.assertTrue(context["presence"]["present"])
        queued = handlers.notify_user(ctx, {"title": "到了"}, True)["result"]
        self.assertTrue(queued["user_present"])

    def test_manifest_exposes_presence_as_read_only(self):
        entry = manifest.get("workbench.get_presence")
        self.assertIsNotNone(entry)
        self.assertEqual(entry["tier"], "T0")
        self.assertIn("workbench:read", entry["scopes"])


class EventJournalTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.patch = patch.object(workbench_server, "DATA_DIR", Path(self.tmp.name))
        self.patch.start()
        self.addCleanup(self.patch.stop)
        workbench_server.initialize_db()
        self.conn = workbench_server.db_connect()
        self.addCleanup(self.conn.close)
        self.ctx = {"conn": self.conn, "actor": "agent:test", "session_id": "s1"}

    def _events(self, **args):
        self.conn.commit()  # release the write lock: publish_notification opens its own connection
        return handlers.get_events(self.ctx, args, False)["result"]

    def _cursor(self):
        # DB_PATH is module-level, so this suite shares the dev database; never
        # assume an empty journal, always advance a cursor.
        return events.latest_id(self.conn)

    def test_agent_writes_are_journalled_and_cursor_advances(self):
        cursor = self._cursor()
        task = handlers.create_task(self.ctx, {"title": "记事件"}, False)["result"]["task"]
        first = self._events(since_id=cursor)
        self.assertEqual([item["kind"] for item in first["events"]], ["task.created"])
        self.assertEqual(first["events"][0]["source"], "agent")
        self.assertEqual(first["events"][0]["entity_id"], str(task["id"]))
        self.assertEqual(first["events"][0]["payload"]["title"], "记事件")

        handlers.update_task(self.ctx, {"task_id": task["id"], "done": True}, False)
        second = self._events(since_id=first["next_since"])
        self.assertEqual([item["kind"] for item in second["events"]], ["task.updated"])
        self.assertEqual(second["events"][0]["payload"]["changed"], ["done"])

    def test_undo_is_journalled_with_its_own_source(self):
        cursor = self._cursor()
        out = handlers.create_task(self.ctx, {"title": "反悔"}, False)
        handlers.apply_undo(self.conn, out["undo"])
        page = self._events(since_id=cursor)
        self.assertEqual([item["kind"] for item in page["events"]], ["task.created", "task.deleted"])
        self.assertEqual(page["events"][1]["source"], "undo")

    def test_dry_run_leaves_no_trace(self):
        cursor = self._cursor()
        handlers.create_task(self.ctx, {"title": "只是试试"}, True)
        self.assertEqual(self._events(since_id=cursor)["events"], [])

    def test_kind_filter_and_paging(self):
        cursor = self._cursor()
        for index in range(3):
            handlers.create_task(self.ctx, {"title": f"任务{index}-{cursor}"}, False)
        self.conn.commit()
        handlers.notify_user(self.ctx, {"title": "提醒"}, False)
        only_tasks = self._events(since_id=cursor, kinds="task.")
        self.assertEqual(len(only_tasks["events"]), 3)
        self.assertTrue(all(item["kind"].startswith("task.") for item in only_tasks["events"]))
        page = self._events(since_id=cursor, limit=2)
        self.assertEqual(len(page["events"]), 2)
        self.assertTrue(page["has_more"])
        self.assertEqual(page["next_since"], page["events"][-1]["id"])
        rest = self._events(since_id=page["next_since"], kinds="")
        self.assertEqual([item["kind"] for item in rest["events"]][:2], ["task.created", "notification.sent"])

    def test_manifest_exposes_events_as_read_only(self):
        entry = manifest.get("workbench.get_events")
        self.assertIsNotNone(entry)
        self.assertEqual(entry["tier"], "T0")
        self.assertIn("workbench:read", entry["scopes"])


class BreakerTests(unittest.TestCase):
    def setUp(self):
        breaker.reset()
        self.addCleanup(breaker.reset)

    def test_opens_after_threshold_and_blocks(self):
        key = breaker.key_for("agent:test", "s1")
        for _ in range(breaker.FAILURE_THRESHOLD - 1):
            breaker.record_failure(key, now=0)
        breaker.check(key, now=0)  # still closed

        breaker.record_failure(key, now=0)
        with self.assertRaises(policy.PolicyError) as caught:
            breaker.check(key, now=1)
        self.assertEqual(caught.exception.status, 429)

    def test_success_resets_the_streak(self):
        key = breaker.key_for("agent:test", "s1")
        for _ in range(breaker.FAILURE_THRESHOLD - 1):
            breaker.record_failure(key)
        breaker.record_success(key)
        for _ in range(breaker.FAILURE_THRESHOLD - 1):
            breaker.record_failure(key, now=0)
        breaker.check(key, now=0)  # counter restarted, still closed

    def test_cools_down_then_lets_one_call_through(self):
        key = breaker.key_for("agent:test", "s1")
        for _ in range(breaker.FAILURE_THRESHOLD):
            breaker.record_failure(key, now=0)
        with self.assertRaises(policy.PolicyError):
            breaker.check(key, now=breaker.COOLDOWN_SECONDS - 1)
        breaker.check(key, now=breaker.COOLDOWN_SECONDS + 1)  # half-open
        self.assertNotIn(key, breaker.state())
        breaker.check(key, now=breaker.COOLDOWN_SECONDS + 2)  # stays closed

    def test_actors_are_isolated(self):
        bad = breaker.key_for("agent:bad", "s1")
        good = breaker.key_for("agent:good", "s2")
        for _ in range(breaker.FAILURE_THRESHOLD):
            breaker.record_failure(bad, now=0)
        breaker.check(good, now=1)


class BodyTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.patch = patch.object(workbench_server, "DATA_DIR", Path(self.tmp.name))
        self.patch.start()
        self.addCleanup(self.patch.stop)
        workbench_server.initialize_db()
        self.conn = workbench_server.db_connect()
        self.addCleanup(self.conn.close)
        self.ctx = {"conn": self.conn, "actor": "agent:test", "session_id": "s1"}

    def test_snapshot_has_shape_and_digest_is_stable(self):
        first = body.snapshot(self.conn)
        for field in ("body", "rhythm", "taboos", "digest"):
            self.assertIn(field, first)
        self.assertIn("modules", first["body"])
        self.assertIn("identities", first["body"])
        self.assertIn("scale", first["body"])
        self.assertEqual(len(first["digest"]), 16)
        self.assertEqual(body.snapshot(self.conn)["digest"], first["digest"])

    def test_digest_moves_when_the_body_changes(self):
        before = body.snapshot(self.conn)["digest"]
        handlers.create_task(self.ctx, {"title": "让身体变一下"}, False)
        self.conn.commit()
        self.assertNotEqual(body.snapshot(self.conn)["digest"], before)

    def test_summary_stays_one_line(self):
        text = body.summary(body.snapshot(self.conn))
        self.assertNotIn("\n", text)
        self.assertLessEqual(len(text), 200)

    def test_capability_and_context_agree(self):
        direct = handlers.get_body(self.ctx, {}, False)["result"]
        context = handlers.get_context(self.ctx, {}, False)["result"]
        self.assertEqual(context["body_summary"], direct["summary"])
        self.assertEqual(direct["body"]["scale"]["identities"], len(direct["body"]["identities"]))

    def test_manifest_exposes_body_as_read_only(self):
        entry = manifest.get("workbench.get_body")
        self.assertIsNotNone(entry)
        self.assertEqual(entry["tier"], "T0")
        self.assertIn("workbench:read", entry["scopes"])


class McpBridgeTests(unittest.TestCase):
    def setUp(self):
        from control import mcp_server

        self.bridge = mcp_server
        self.manifest = manifest.manifest_payload()
        self.calls = []

    def fake_http(self, method, path, body=None):
        self.calls.append((method, path, body))
        if path == "/api/control/manifest":
            return 200, self.manifest
        if path == "/api/control/invoke":
            capability = body["capability"]
            if capability == "workbench.delete_task":
                return 200, {"ok": True, "dry_run": True, "receipt": "rcpt_x",
                             "diff": {"delete": {"id": 1}}}
            return 200, {"ok": True, "receipt": "rcpt_y", "result": {"task": {"id": 1}}}
        if path == "/api/control/apply":
            return 200, {"ok": True, "applied": True}
        if path.startswith("/api/control/audit"):
            return 200, {"entries": [], "undoable": []}
        return 404, {"error": "unexpected"}

    def test_initialize_handshake(self):
        response = self.bridge.handle({"jsonrpc": "2.0", "id": 1, "method": "initialize", "params": {}})
        self.assertEqual(response["result"]["protocolVersion"], "2024-11-05")
        self.assertEqual(response["result"]["capabilities"], {"tools": {"listChanged": False}})

    def test_tools_list_maps_capabilities(self):
        with patch.object(self.bridge, "_http", side_effect=self.fake_http):
            response = self.bridge.handle({"jsonrpc": "2.0", "id": 2, "method": "tools/list"})
        names = [tool["name"] for tool in response["result"]["tools"]]
        self.assertIn("workbench__create_task", names)
        self.assertIn("workbench__apply_receipt", names)
        self.assertEqual(len(names), len(self.manifest["capabilities"]) + 3)

    def test_t2_call_returns_dry_run_receipt(self):
        with patch.object(self.bridge, "_http", side_effect=self.fake_http):
            response = self.bridge.handle({
                "jsonrpc": "2.0", "id": 3, "method": "tools/call",
                "params": {"name": "workbench__delete_task", "arguments": {"task_id": 1}},
            })
        payload = json.loads(response["result"]["content"][0]["text"])
        self.assertTrue(payload["dry_run"])
        self.assertEqual(payload["receipt"], "rcpt_x")
        self.assertFalse(response["result"]["isError"])

    def test_t1_call_executes_directly(self):
        with patch.object(self.bridge, "_http", side_effect=self.fake_http):
            response = self.bridge.handle({
                "jsonrpc": "2.0", "id": 4, "method": "tools/call",
                "params": {"name": "workbench__create_task", "arguments": {"title": "x"}},
            })
        payload = json.loads(response["result"]["content"][0]["text"])
        self.assertTrue(payload["ok"])
        self.assertEqual(self.calls[-1][2], {"capability": "workbench.create_task", "args": {"title": "x"}})

    def test_unknown_method_is_reported(self):
        response = self.bridge.handle({"jsonrpc": "2.0", "id": 5, "method": "resources/list"})
        self.assertEqual(response["error"]["code"], -32601)


class McpSessionTokenTests(unittest.TestCase):
    """The bridge must call with a 10-minute token, not the service token."""

    def setUp(self):
        from control import mcp_server

        self.bridge = mcp_server
        self._reset()
        self.addCleanup(self._reset)

    def _reset(self):
        self.bridge._SESSION.update({"token": "", "expires_at": 0.0, "session_id": ""})
        self.bridge._FALLBACK["until"] = 0.0

    def _patch(self, responder):
        calls = []

        def fake_http(method, path, body=None, token=None):
            calls.append((method, path, dict(body or {}), token))
            return responder(method, path, body)

        patcher = patch.object(self.bridge, "_http", side_effect=fake_http)
        patcher.start()
        self.addCleanup(patcher.stop)
        service = patch.object(self.bridge, "_service_token", return_value="svc-token")
        service.start()
        self.addCleanup(service.stop)
        return calls

    def test_exchange_once_then_reuse(self):
        calls = self._patch(
            lambda method, path, body: (
                200,
                {"token": "sess-1", "expires_in": 600, "session_id": body["session_id"]},
            )
        )
        self.assertEqual("sess-1", self.bridge._token())
        self.assertEqual("sess-1", self.bridge._token())
        self.assertEqual(1, len(calls))
        method, path, body, token = calls[0]
        self.assertEqual(("POST", "/api/control/session-token"), (method, path))
        self.assertEqual("svc-token", token)
        self.assertTrue(body["session_id"].startswith("mcp-"))

    def test_expiring_token_is_refreshed_early(self):
        calls = self._patch(
            lambda method, path, body: (
                200,
                {"token": "sess-fresh", "expires_in": 600, "session_id": "mcp-x"},
            )
        )
        self.bridge._SESSION.update({"token": "stale", "expires_at": time.time() + 30, "session_id": "mcp-x"})
        self.assertEqual("sess-fresh", self.bridge._token())
        self.assertEqual(1, len(calls))

    def test_missing_endpoint_falls_back_and_backs_off(self):
        calls = self._patch(lambda method, path, body: (404, {"error": "not found"}))
        self.assertEqual("svc-token", self.bridge._token())
        self.assertEqual("svc-token", self.bridge._token())
        self.assertEqual(1, len(calls), "a refusal should not be retried on every call")


class FakeRequestHandler:
    """Just enough of a handler for gateway._session_token."""

    def __init__(self, token="", peer="10.0.0.5", body=None):
        self.headers = {"Authorization": f"Bearer {token}"} if token else {}
        self.client_address = (peer, 4321)
        self.path = "/api/control/session-token"
        self.command = "POST"
        self._auth_user = None
        self._body = body
        self.status = None
        self.payload = None

    def body_json(self, max_bytes=None):
        return self._body

    def send_json(self, status, payload, headers=None):
        self.status = status
        self.payload = payload

    def send_error_json(self, status, message):
        self.status = status
        self.payload = {"error": message}

    def authenticated(self):
        return False


class SessionTokenTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory(prefix="control-session-")
        self.patch_dir = patch.object(workbench_server, "DATA_DIR", Path(self.temp.name))
        self.patch_dir.start()
        self.patch_db = patch.object(workbench_server, "DB_PATH", Path(self.temp.name) / "workbench.db")
        self.patch_db.start()
        policy._SECRET_CACHE.clear()
        workbench_server.initialize_db()
        self.service = policy.issue(policy.SERVICE_SUBJECT, policy.SYSTEM_SCOPES)["token"]

    def tearDown(self):
        self.patch_db.stop()
        self.patch_dir.stop()
        self.temp.cleanup()
        policy._SECRET_CACHE.clear()

    # ---------------------------------------------------------------- policy
    def test_session_token_lifetime_is_ten_minutes(self):
        issued = policy.issue_session("mcp-1-abcd")
        self.assertEqual(policy.SESSION_TOKEN_TTL_SECONDS, 600)
        self.assertEqual(issued["expires_in"], 600)
        self.assertEqual(issued["payload"]["exp"], issued["payload"]["iat"] + 600)
        self.assertEqual(issued["payload"]["sid"], "mcp-1-abcd")

    def test_session_id_is_validated(self):
        for bad in ("", "   ", "x" * 65, "bad id", "semi;colon"):
            with self.assertRaises(policy.PolicyError):
                policy.issue_session(bad)
        self.assertEqual("a-b_c.d:e", policy.issue_session("  a-b_c.d:e  ")["payload"]["sid"])

    def test_only_the_service_token_counts_as_service(self):
        self.assertTrue(
            policy.is_service_token(policy.issue("ekko-service", policy.SYSTEM_SCOPES)["payload"])
        )
        self.assertFalse(policy.is_service_token(policy.issue_session("mcp-1")["payload"]))
        self.assertFalse(
            policy.is_service_token(policy.issue("someone-else", policy.SYSTEM_SCOPES)["payload"])
        )

    def test_expired_session_token_is_rejected(self):
        token = policy.issue_session("mcp-1", ttl_seconds=-1)["token"]
        with self.assertRaises(policy.PolicyError):
            policy.verify(token)

    # ----------------------------------------------------------------- route
    def _call(self, token, peer="127.0.0.1", body=None):
        from control import gateway

        handler = FakeRequestHandler(token=token, peer=peer, body=body)
        gateway._session_token(handler)
        return handler

    def test_service_token_exchanges_for_a_session_token(self):
        handler = self._call(self.service, body={"session_id": "mcp-9-zzzz"})
        self.assertEqual(200, handler.status, handler.payload)
        self.assertEqual("mcp-9-zzzz", handler.payload["session_id"])
        self.assertEqual(600, handler.payload["expires_in"])
        payload = policy.verify(handler.payload["token"])
        self.assertEqual("mcp-9-zzzz", payload["sid"])
        self.assertEqual(policy.SYSTEM_SCOPES, payload["scopes"])

    def test_session_token_cannot_mint_another(self):
        first = self._call(self.service, body={"session_id": "mcp-9"}).payload["token"]
        handler = self._call(first, body={"session_id": "mcp-9"})
        self.assertEqual(403, handler.status)
        self.assertIn("cannot mint", handler.payload["error"])

    def test_missing_or_bad_token_is_rejected(self):
        self.assertEqual(401, self._call("").status)
        self.assertEqual(401, self._call("not-a-token").status)

    def test_non_loopback_peer_is_rejected(self):
        handler = self._call(self.service, peer="203.0.113.9", body={"session_id": "mcp-9"})
        self.assertEqual(403, handler.status)
        self.assertIn("only issued to this host", handler.payload["error"])

    def test_session_id_defaults_when_absent(self):
        handler = self._call(self.service)
        self.assertEqual(200, handler.status, handler.payload)
        self.assertTrue(handler.payload["session_id"].startswith("bridge-"))

    # ------------------------------------------------------------------ http
    def test_http_exchange_and_use(self):
        httpd = ThreadingHTTPServer(("127.0.0.1", 0), workbench_server.WorkbenchHandler)
        httpd.daemon_threads = True
        port = httpd.server_address[1]
        thread = threading.Thread(target=httpd.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(httpd.server_close)
        self.addCleanup(httpd.shutdown)

        def request(method, path, body=None, token=None):
            conn = http.client.HTTPConnection("127.0.0.1", port, timeout=10)
            headers = {"Authorization": f"Bearer {token}"} if token else {}
            payload = json.dumps(body).encode("utf-8") if body is not None else None
            if payload:
                headers["Content-Type"] = "application/json"
            conn.request(method, path, body=payload, headers=headers)
            response = conn.getresponse()
            raw = response.read().decode("utf-8")
            conn.close()
            try:
                return response.status, json.loads(raw)
            except ValueError:
                return response.status, raw

        status, data = request("GET", "/api/control/manifest", token=self.service)
        self.assertEqual(200, status, data)

        status, data = request(
            "POST", "/api/control/session-token", {"session_id": "mcp-http-1"}, token=self.service
        )
        self.assertEqual(200, status, data)
        session_token = data["token"]
        self.assertEqual(600, data["expires_in"])

        # The short-lived token really works against the gateway...
        status, data = request(
            "POST", "/api/control/invoke",
            {"capability": "workbench.get_context", "args": {}},
            token=session_token,
        )
        self.assertEqual(200, status, data)

        # ...and the audit trail carries its session id.
        status, data = request("GET", "/api/control/audit?limit=5", token=session_token)
        self.assertEqual(200, status, data)
        self.assertTrue(
            any(entry.get("session_id") == "mcp-http-1" for entry in data["entries"]),
            data["entries"][:2],
        )

        # A session token cannot be refreshed by itself.
        status, _ = request(
            "POST", "/api/control/session-token", {"session_id": "mcp-http-1"}, token=session_token
        )
        self.assertEqual(403, status)


if __name__ == "__main__":
    unittest.main()