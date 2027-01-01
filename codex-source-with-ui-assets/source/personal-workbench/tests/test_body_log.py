"""身体数据（body-log）后端测试：全局一份数据、按天 upsert、趋势与目标推算。"""
import contextlib
import json
import sqlite3
from pathlib import Path

import pytest

import back_host


class BodyHarness:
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
            for name in ("学习者", "工作者"):
                conn.execute("INSERT INTO identities(name, created_at) VALUES(?, '2027-01-01T00:00:00Z')", (name,))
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
        response = self.host.dispatch("body-log", method, path, body=body, query=query, user=self.user)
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
def body(tmp_path):
    harness = BodyHarness(tmp_path)
    record = harness.host.plugins.get("body-log")
    assert record is not None, "body-log 插件未被 back_host 发现"
    assert getattr(record, "status", "") not in ("invalid",), getattr(record, "error", "")
    try:
        yield harness
    finally:
        harness.close()


def test_manifest_is_global_scope(body):
    manifest = json.loads(Path("modules/body-log/manifest.json").read_text(encoding="utf-8"))
    assert manifest["data_scope"] == "none", "身体数据必须全局共享，不按身份隔离"
    assert manifest["placement"] == ["identity"]
    with body.connect() as conn:
        for table in ("body_entries", "body_settings"):
            cols = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
            assert "identity_id" not in cols, f"{table} 不该有 identity_id"
        assert conn.execute("SELECT COUNT(*) FROM body_entries").fetchone()[0] == 0


def test_empty_state_shape(body):
    _, data = body.call("GET", "/v1/state", query={"today": "2027-01-02", "days": "30"})
    assert data["ok"] is True
    stats = data["stats"]
    assert stats["weight_count"] == 0 and stats["latest_weight"] is None
    assert stats["streak_days"] == 0 and stats["to_target"] is None
    assert [field["key"] for field in data["fields"]][0] == "weight"
    assert data["settings"] == {"target_weight": None, "target_date": None, "height_cm": None}


def test_upsert_same_day_updates_one_row(body):
    _, first = body.call("POST", "/v1/entries", body={"day": "2027-01-02", "weight": "79.4"})
    assert first["action"] == "created" and first["item"]["weight"] == 79.4
    _, again = body.call("POST", "/v1/entries", body={"day": "2027-01-02", "weight": "78.9", "note": "空腹"})
    assert again["action"] == "updated"
    assert again["item"]["id"] == first["item"]["id"]
    assert again["item"]["weight"] == 78.9 and again["item"]["note"] == "空腹"
    _, state = body.call("GET", "/v1/state", query={"today": "2027-01-02"})
    assert state["stats"]["weight_count"] == 1
    assert len(state["entries"]) == 1


def test_input_validation(body):
    status, data = body.call("POST", "/v1/entries", body={"day": "2027-1-2", "weight": "70"}, expect_ok=False)
    assert status == 400, data
    status, data = body.call("POST", "/v1/entries", body={"day": "2027-01-02", "weight": "700"}, expect_ok=False)
    assert status == 400 and "体重" in data["error"]
    status, data = body.call("POST", "/v1/entries", body={"day": "2027-01-02"}, expect_ok=False)
    assert status == 400
    status, data = body.call("POST", "/v1/entries", body={"day": "2027-01-02", "body_fat": "90"}, expect_ok=False)
    assert status == 400 and "体脂率" in data["error"]


def test_trend_stats_and_target(body):
    # 4 周记录：每周降 0.7kg 左右，最后一条 2027-01-02
    series = [
        ("2026-12-05", 82.6), ("2026-12-06", 82.4), ("2026-12-07", 82.5),
        ("2026-12-12", 81.9), ("2026-12-13", 81.8), ("2026-12-14", 82.0),
        ("2026-12-19", 81.2), ("2026-12-20", 81.3), ("2026-12-21", 81.1),
        ("2026-12-26", 80.6), ("2026-12-27", 80.5), ("2026-12-28", 80.7),
        ("2027-01-01", 80.1), ("2027-01-02", 80.0),
    ]
    for day, weight in series:
        body.call("POST", "/v1/entries", body={"day": day, "weight": str(weight)})
    _, settings = body.call("PUT", "/v1/settings", body={
        "target_weight": "76.0", "target_date": "2027-04-01", "height_cm": "172",
    }, query={"today": "2027-01-02"})
    assert settings["settings"]["target_weight"] == 76.0
    assert settings["settings"]["height_cm"] == 172.0
    stats = settings["stats"]
    assert stats["weight_count"] == len(series)
    assert stats["latest_weight"] == 80.0
    assert stats["lost_total"] == 2.6
    assert stats["avg7"] is not None and stats["avg7"] < 80.6
    assert stats["week_change"] is not None and stats["week_change"] < 0
    assert stats["to_target"] is not None and stats["to_target"] > 0
    assert stats["weekly_rate"] is not None and stats["weekly_rate"] < 0
    assert stats["weeks_to_target"] and stats["projected_date"] > "2027-01-02"
    assert stats["bmi"] and abs(stats["bmi"] - round(79.9 / (1.72 ** 2), 1)) < 0.3
    assert stats["bmi_label"] == "超重"
    assert stats["streak_days"] == 2  # 12-28 之后有断档，只剩 01-01、01-02

    _, tile = body.call("GET", "/v1/tile", query={"today": "2027-01-02"})
    assert tile["logged_today"] is True
    assert tile["latest_weight"] == 80.0
    assert tile["target_weight"] == 76.0
    assert tile["streak_days"] == 2


def test_goal_cleared_and_bmi_without_height(body):
    body.call("POST", "/v1/entries", body={"day": "2027-01-02", "weight": "70"})
    _, cleared = body.call("PUT", "/v1/settings", body={"target_weight": "", "target_date": "", "height_cm": ""})
    assert cleared["settings"] == {"target_weight": None, "target_date": None, "height_cm": None}
    assert cleared["stats"]["to_target"] is None and cleared["stats"]["bmi"] is None


def test_delete_entry(body):
    _, created = body.call("POST", "/v1/entries", body={"day": "2027-01-02", "weight": "75.5"})
    entry_id = created["item"]["id"]
    body.call("DELETE", f"/v1/entries/{entry_id}")
    _, state = body.call("GET", "/v1/state", query={"today": "2027-01-02"})
    assert state["entries"] == [] and state["stats"]["weight_count"] == 0


def test_measurements_other_than_weight(body):
    _, created = body.call("POST", "/v1/entries", body={
        "day": "2027-01-02", "body_fat": "18.5", "waist": "88", "arm": "34.5",
    })
    assert created["item"]["weight"] is None
    assert created["item"]["body_fat"] == 18.5 and created["item"]["waist"] == 88.0
    _, state = body.call("GET", "/v1/state", query={"today": "2027-01-02"})
    # 只有围度没有体重时，体重趋势仍然为空，但记录存在
    assert state["stats"]["weight_count"] == 0
    assert state["stats"]["entry_count"] == 1
    assert len(state["chart"]) == 0 or all(row["weight"] is None for row in state["chart"])
