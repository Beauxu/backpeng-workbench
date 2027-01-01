"""训练（workout）后端测试：动作库检索、模板、草稿、逐组记录、有氧、统计。"""
import contextlib
import json
import sqlite3
from pathlib import Path

import pytest

import back_host


class WorkoutHarness:
    def __init__(self, tmp_path):
        self.root = Path(tmp_path)
        self.ws = self.root / "ws"
        self.ws.mkdir(parents=True, exist_ok=True)
        self.db_path = self.ws / "workbench.db"
        with self.connect() as conn:
            conn.execute(
                "CREATE TABLE IF NOT EXISTS identities(id INTEGER PRIMARY KEY AUTOINCREMENT, "
                "name TEXT NOT NULL, description TEXT NOT NULL DEFAULT '', icon TEXT NOT NULL DEFAULT 'spark', "
                "color TEXT NOT NULL DEFAULT 'violet', weekly_goal INTEGER NOT NULL DEFAULT 3, "
                "module_id TEXT NOT NULL DEFAULT 'identity', created_at TEXT NOT NULL)"
            )
        self.host = back_host.BackPluginHost(Path("modules"), self.connect, workspace_dir=lambda: self.ws)
        self.host.start()
        self.user = {"id": 1, "username": "tester", "role": "admin"}

    @contextlib.contextmanager
    def connect(self):
        conn = sqlite3.connect(str(self.db_path), timeout=8)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys=ON")
        try:
            yield conn
            conn.commit()
        except Exception:
            conn.rollback()
            raise
        finally:
            conn.close()

    def call(self, method, path, body=None, query=None, expect_ok=True):
        response = self.host.dispatch("workout", method, path, body=body, query=query, user=self.user)
        raw = response.body
        if isinstance(raw, (dict, list)):
            data = raw
        elif isinstance(raw, (str, bytes, bytearray)):
            try:
                data = json.loads(raw)
            except ValueError:
                data = {"text": str(raw)[:200]}
        else:
            data = {"text": str(raw)[:200]}
        if expect_ok:
            assert 200 <= response.status < 300, (response.status, data)
        return response.status, data

    def close(self):
        self.host.shutdown()


@pytest.fixture
def wto(tmp_path):
    harness = WorkoutHarness(tmp_path)
    record = harness.host.plugins.get("workout")
    assert record is not None, "workout 插件未被 back_host 发现"
    assert getattr(record, "status", "") not in ("invalid",), getattr(record, "error", "")
    try:
        yield harness
    finally:
        harness.close()


def test_manifest_and_global_tables(wto):
    manifest = json.loads(Path("modules/workout/manifest.json").read_text(encoding="utf-8"))
    assert manifest["data_scope"] == "none"
    assert manifest["placement"] == ["identity"]
    assert "workout.session.saved" in manifest["events"]["emits"]
    with wto.connect() as conn:
        for table in ("workout_templates", "workout_sessions", "workout_sets", "workout_cardio", "workout_draft"):
            cols = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
            assert "identity_id" not in cols, f"{table} 不该按身份隔离"


def test_library_search_and_detail(wto):
    status, data = wto.call("GET", "/v1/library", query={"q": "卧推", "limit": "10"})
    assert status == 200 and data["total"] > 0
    assert len(data["items"]) <= 10
    assert all("cues" not in item for item in data["items"]), "列表不该把动作要点全发出去"
    assert "胸" in data["facets"]["body_part"] and "杠铃" in data["facets"]["equipment"]

    _, filtered = wto.call("GET", "/v1/library", query={"body_part": "腿臀", "limit": "20"})
    assert all(item["body_part"] == "腿臀" for item in filtered["items"])
    assert filtered["total"] >= 100

    _, english = wto.call("GET", "/v1/library", query={"q": "squat", "limit": "5"})
    assert english["total"] > 0 and any("squat" in item["name_en"].lower() for item in english["items"])

    exercise_id = english["items"][0]["id"]
    _, detail = wto.call("GET", f"/v1/exercises/{exercise_id}")
    assert detail["item"]["id"] == exercise_id
    assert detail["item"]["cues"], "动作要点应随库带过来"
    assert "<" not in detail["item"]["tip"], "提示文案要清掉 HTML 标签"

    status, data = wto.call("GET", "/v1/exercises/NoSuch_Exercise", expect_ok=False)
    assert status == 404


def test_template_lifecycle(wto):
    _, lib = wto.call("GET", "/v1/library", query={"q": "深蹲", "limit": "3"})
    ids = [item["id"] for item in lib["items"]][:2]
    status, data = wto.call("POST", "/v1/templates", body={"name": "腿日", "items": [
        {"exercise_id": ids[0], "target_sets": "4", "target_reps": "5"},
        {"exercise_id": ids[1], "target_sets": 3, "target_reps": "10-12"},
    ]})
    assert status == 200 and data["item"]["count"] == 2
    template_id = data["item"]["id"]

    _, state = wto.call("GET", "/v1/state", query={"today": "2027-01-02"})
    tpl = state["templates"][0]
    assert tpl["name"] == "腿日" and tpl["count"] == 2
    assert tpl["items"][0]["name"], "模板项应该带上中文动作名"

    status, data = wto.call("POST", "/v1/templates", body={"name": "", "items": [{"exercise_id": ids[0]}]}, expect_ok=False)
    assert status == 400
    status, data = wto.call("POST", "/v1/templates", body={"name": "坏", "items": []}, expect_ok=False)
    assert status == 400
    status, data = wto.call("POST", "/v1/templates", body={"name": "坏", "items": [{"exercise_id": "Nope"}]}, expect_ok=False)
    assert status == 400 and "不在库里" in data["error"]

    wto.call("PUT", f"/v1/templates/{template_id}", body={"name": "腿日 A", "items": [
        {"exercise_id": ids[0], "target_sets": 5, "target_reps": "3"}]})
    _, state = wto.call("GET", "/v1/state", query={"today": "2027-01-02"})
    assert state["templates"][0]["name"] == "腿日 A" and state["templates"][0]["count"] == 1

    wto.call("DELETE", f"/v1/templates/{template_id}")
    _, state = wto.call("GET", "/v1/state", query={"today": "2027-01-02"})
    assert state["templates"] == []


def test_draft_roundtrip(wto):
    _, lib = wto.call("GET", "/v1/library", query={"q": "卧推", "limit": "2"})
    exercise_id = lib["items"][0]["id"]
    _, empty = wto.call("GET", "/v1/draft")
    assert empty["draft"] is None

    wto.call("PUT", "/v1/draft", body={"name": "推日", "day": "2027-01-02", "started_at": "2027-01-02T09:00:00Z",
                                       "items": [{"exercise_id": exercise_id, "sets": [
                                           {"weight": "80", "reps": "5", "done": True},
                                           {"weight": 80, "reps": 5, "done": False}]}]})
    _, draft = wto.call("GET", "/v1/draft")
    assert draft["draft"]["name"] == "推日"
    assert draft["draft"]["items"][0]["sets"][0]["done"] == 1
    assert draft["draft"]["items"][0]["name"]

    status, data = wto.call("PUT", "/v1/draft", body={"items": [{"exercise_id": "Ghost", "sets": []}]}, expect_ok=False)
    assert status == 400

    wto.call("DELETE", "/v1/draft")
    _, draft = wto.call("GET", "/v1/draft")
    assert draft["draft"] is None


def test_session_sets_and_stats(wto):
    _, lib = wto.call("GET", "/v1/library", query={"body_part": "胸", "limit": "2"})
    bench = lib["items"][0]["id"]
    _, lib2 = wto.call("GET", "/v1/library", query={"body_part": "腿臀", "limit": "2"})
    squat = lib2["items"][0]["id"]

    status, data = wto.call("POST", "/v1/sessions", body={"day": "2026-12-29", "name": "推",
        "sets": [{"exercise_id": bench, "weight": "80", "reps": "5", "done": 0}]}, expect_ok=False)
    assert status == 400 and "一组都没完成" in data["error"]

    _, saved = wto.call("POST", "/v1/sessions", body={"day": "2026-12-29", "name": "推", "duration_min": 55,
        "sets": [{"exercise_id": bench, "position": 1, "weight": "80", "reps": "5", "done": 1},
                 {"exercise_id": bench, "position": 2, "weight": "82.5", "reps": "4", "done": 1},
                 {"exercise_id": bench, "position": 3, "weight": "82.5", "reps": "3", "done": 0}]})
    assert saved["item"]["set_count"] == 3
    assert saved["item"]["volume"] == 80 * 5 + 82.5 * 4  # 未勾完成的组不计入容量
    assert saved["unknown"] == []

    wto.call("POST", "/v1/sessions", body={"day": "2027-01-02", "name": "腿", "sets": [
        {"exercise_id": squat, "position": 1, "weight": "120", "reps": "5", "done": 1}]}, query={"today": "2027-01-02"})

    _, state = wto.call("GET", "/v1/state", query={"today": "2027-01-02"})
    stats = state["stats"]
    # 12-29（周二）和 01-02（周六）都在 12-28 开始的这一周里
    assert stats["week_start"] == "2026-12-28"
    assert stats["week_sessions"] == 2
    assert stats["total_sessions"] == 2
    assert stats["week_volume"] == 730.0 + 600.0
    assert stats["week_sets"] == 3
    assert stats["last_day"] == "2027-01-02"
    assert stats["streak_weeks"] >= 1
    parts = {row["part"]: row["sets"] for row in stats["body_parts"]}
    assert parts.get("腿臀") == 1 and parts.get("胸") == 2
    assert state["sessions"][0]["items"][0]["name"]

    _, last = wto.call("GET", "/v1/last", query={"ids": f"{bench},{squat}"})
    assert last["items"][bench]["day"] == "2026-12-29"
    assert len(last["items"][bench]["sets"]) == 2, "同一次训练的多组应一起带出"
    assert last["items"][bench]["top_weight"] == 82.5
    assert last["items"][squat]["total_reps"] == 5

    _, tile = wto.call("GET", "/v1/tile", query={"today": "2027-01-02"})
    assert tile["trained_today"] is True and tile["last_name"] == "腿"
    assert tile["week_sessions"] == 2

    session_id = saved["item"]["id"]
    wto.call("DELETE", f"/v1/sessions/{session_id}")
    with wto.connect() as conn:
        assert conn.execute("SELECT COUNT(*) FROM workout_sets WHERE session_id = ?", (session_id,)).fetchone()[0] == 0
    _, state = wto.call("GET", "/v1/state", query={"today": "2027-01-02"})
    assert state["stats"]["total_sessions"] == 1


def test_session_clears_draft(wto):
    _, lib = wto.call("GET", "/v1/library", query={"q": "硬拉", "limit": "1"})
    exercise_id = lib["items"][0]["id"]
    wto.call("PUT", "/v1/draft", body={"items": [{"exercise_id": exercise_id, "sets": [{"weight": 100, "reps": 3, "done": True}]}]})
    _, draft = wto.call("GET", "/v1/draft")
    assert draft["draft"] is not None
    wto.call("POST", "/v1/sessions", body={"day": "2027-01-02", "name": "拉", "sets": [
        {"exercise_id": exercise_id, "weight": "100", "reps": "3", "done": 1}]})
    _, draft = wto.call("GET", "/v1/draft")
    assert draft["draft"] is None


def test_cardio(wto):
    status, data = wto.call("POST", "/v1/cardio", body={"day": "2027-01-02", "kind": "跑步"}, expect_ok=False)
    assert status == 400, "时长和距离都没填应该报错"
    status, data = wto.call("POST", "/v1/cardio", body={"day": "2027/01/02", "kind": "跑步", "minutes": 30}, expect_ok=False)
    assert status == 400
    _, created = wto.call("POST", "/v1/cardio", body={"day": "2027-01-02", "kind": "跑步", "minutes": "35", "distance_km": "5.4"})
    assert created["item"]["minutes"] == 35
    _, state = wto.call("GET", "/v1/state", query={"today": "2027-01-02"})
    assert state["stats"]["week_cardio_minutes"] == 35
    assert state["cardio"][0]["kind"] == "跑步"
    wto.call("DELETE", f"/v1/cardio/{created['item']['id']}")
    _, state = wto.call("GET", "/v1/state", query={"today": "2027-01-02"})
    assert state["cardio"] == [] and state["stats"]["week_cardio_minutes"] == 0
