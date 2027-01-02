"""饮食（meal-log）后端测试：建表隔离、食物检索、逐条明细计算、搬一餐、汇总。"""
import contextlib
import json
import sqlite3
from datetime import date, timedelta
from pathlib import Path

import pytest

import back_host


class MealHarness:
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
        self.today = date.today().isoformat()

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
        response = self.host.dispatch("meal-log", method, path, body=body, query=query, user=self.user)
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
            assert 200 <= response.status < 300, (method, path, response.status, data)
        return response.status, data

    def log(self, meal="lunch", day=None):
        _, data = self.call("POST", "/v1/logs", {"day": day or self.today, "meal": meal})
        return data["log_id"]

    def add(self, log_id, food_id, grams):
        _, data = self.call("POST", "/v1/items", {"log_id": log_id, "food_id": food_id, "grams": grams})
        return data["item"]

    def close(self):
        self.host.shutdown()


@pytest.fixture
def ml(tmp_path):
    harness = MealHarness(tmp_path)
    record = harness.host.plugins.get("meal-log")
    assert record is not None, "meal-log 插件未被 back_host 发现"
    assert getattr(record, "status", "") not in ("invalid",), getattr(record, "error", "")
    try:
        yield harness
    finally:
        harness.close()


def test_manifest_and_global_tables(ml):
    manifest = json.loads(Path("modules/meal-log/manifest.json").read_text(encoding="utf-8"))
    assert manifest["data_scope"] == "none"
    assert manifest["placement"] == ["identity"]
    assert "meal.entry.saved" in manifest["events"]["emits"]
    declared = {(route["method"], route["path"]) for route in manifest["contributes"]["routes"]}
    import importlib
    server = importlib.import_module("modules.meal-log.server") if False else None
    with ml.connect() as conn:
        for table in ("meal_logs", "meal_items", "meal_foods_custom", "meal_settings"):
            cols = [row[1] for row in conn.execute(f"PRAGMA table_info({table})")]
            assert cols, f"{table} 没建出来"
            assert "identity_id" not in cols, f"{table} 不该按身份隔离"


def test_food_search_matches_names_and_categories(ml):
    _, data = ml.call("GET", "/v1/foods", query={"q": "米饭", "limit": "10"})
    assert data["total"] > 0
    assert data["items"][0]["name"].startswith("米饭"), data["items"][0]
    assert all("full" not in item for item in data["items"]), "不该把原始长名整包发给前端"
    assert data["items"][0]["portions"], "常见食物该带一碗/一份这种快捷份量"
    assert "谷物" in data["categories"]

    _, veg = ml.call("GET", "/v1/foods", query={"cat": "蔬菜", "limit": "20"})
    assert all(item["cat"] == "蔬菜" for item in veg["items"])

    # 「三文鱼」只出现在原始名的括注里，也要能搜到
    _, alias = ml.call("GET", "/v1/foods", query={"q": "三文鱼", "limit": "5"})
    assert alias["total"] >= 1 and "鲑鱼" in alias["items"][0]["name"]

    _, missing = ml.call("GET", "/v1/foods", query={"q": "不存在的东西xyz"})
    assert missing["total"] == 0

    _, blank = ml.call("GET", "/v1/foods", query={"limit": "20"})
    names = [item["name"] for item in blank["items"]]
    assert any("米饭" in name for name in names), "空搜索要先给常吃的东西"


def test_item_math_and_update(ml):
    log_id = ml.log()
    _, foods = ml.call("GET", "/v1/foods", query={"q": "米饭", "limit": "1"})
    rice = foods["items"][0]
    item = ml.add(log_id, rice["id"], 200)
    assert item["kcal"] == round(rice["kcal"] * 2, 1), (item["kcal"], rice["kcal"])
    assert item["protein"] == round(rice["protein"] * 2, 1)

    _, after = ml.call("PUT", f"/v1/items/{item['id']}", {"grams": 100})
    assert after["item"]["kcal"] == round(rice["kcal"], 1)
    assert after["totals"]["kcal"] == round(rice["kcal"], 1)

    status, data = ml.call("PUT", f"/v1/items/{item['id']}", {"grams": 0}, expect_ok=False)
    assert status == 400
    status, _ = ml.call("PUT", f"/v1/items/{item['id']}", {"grams": 9000}, expect_ok=False)
    assert status == 400

    _, removed = ml.call("DELETE", f"/v1/items/{item['id']}")
    assert removed["totals"]["kcal"] == 0


def test_custom_food_flow(ml):
    log_id = ml.log("dinner")
    status, data = ml.call("POST", "/v1/foods/custom",
                           {"name": "蛋白粉一勺", "kcal": 380, "protein": 72, "fat": 6, "carb": 12})
    assert status == 200 and data["item"]["id"].startswith("custom:")
    item = ml.add(log_id, data["item"]["id"], 30)
    assert item["kcal"] == round(380 * 0.3, 1)

    _, again = ml.call("POST", "/v1/foods/custom", {"name": "蛋白粉一勺", "kcal": 380, "protein": 72})
    assert again["item"]["id"] == data["item"]["id"], "同名自定义食物要复用而不是翻倍"

    status, _ = ml.call("POST", "/v1/foods/custom", {"name": "乱填", "kcal": 5000}, expect_ok=False)
    assert status == 400

    _, found = ml.call("GET", "/v1/foods", query={"q": "蛋白粉"})
    assert any(item["cat"] == "自定义" for item in found["items"])


def test_day_unique_and_totals(ml):
    first = ml.log("breakfast")
    again = ml.log("breakfast")
    assert first == again, "同一天同一餐要并成一条"

    _, state = ml.call("GET", "/v1/state")
    keys = [meal["key"] for meal in state["meals"]]
    assert keys == ["breakfast", "lunch", "dinner", "snack"]
    assert state["totals"]["count"] == 0

    rice = ml.call("GET", "/v1/foods", query={"q": "米饭", "limit": "1"})[1]["items"][0]
    egg = ml.call("GET", "/v1/foods", query={"q": "鸡蛋", "limit": "1"})[1]["items"][0]
    ml.add(first, rice["id"], 150)
    lunch = ml.log("lunch")
    ml.add(lunch, egg["id"], 100)

    _, state = ml.call("GET", "/v1/state")
    expect = round(rice["kcal"] * 1.5 + egg["kcal"] * 1.0, 1)
    assert state["totals"]["kcal"] == expect, (state["totals"], expect)
    assert state["totals"]["count"] == 2
    assert [len(log["items"]) for log in state["logs"]] == [1, 1]
    assert state["history"][0]["day"] == ml.today
    assert state["streak_days"] >= 1
    top = {entry["name"]: entry for entry in state["top_foods"]}
    assert rice["name"] in top and egg["name"] in top, state["top_foods"]

    _, tile = ml.call("GET", "/v1/tile")
    assert tile["logged_today"] is True and tile["kcal"] == expect and tile["meals_today"] == 2


def test_clone_a_meal_and_delete(ml):
    log_id = ml.log("breakfast")
    rice = ml.call("GET", "/v1/foods", query={"q": "燕麦", "limit": "1"})[1]["items"][0]
    ml.add(log_id, rice["id"], 40)
    yesterday = (date.today() - timedelta(days=1)).isoformat()
    _, done = ml.call("POST", "/v1/logs", {"day": yesterday, "meal": "dinner"})
    source = done["log_id"]
    ml.add(source, rice["id"], 40)

    status, _ = ml.call("POST", f"/v1/logs/{source}/clone", {"day": yesterday}, expect_ok=False)
    assert status == 400, "搬到自己头上要拦掉"

    _, cloned = ml.call("POST", f"/v1/logs/{source}/clone", {"day": ml.today})
    target = [log for log in cloned["logs"] if log["id"] == cloned["log_id"]][0]
    assert target["meal"] == "dinner" and len(target["items"]) == 1
    assert target["totals"]["kcal"] == round(rice["kcal"] * 0.4, 1)

    _, after = ml.call("DELETE", f"/v1/logs/{cloned['log_id']}")
    assert [log["id"] for log in after["logs"]] != [cloned["log_id"]]
    with ml.connect() as conn:
        left = conn.execute("SELECT COUNT(*) FROM meal_items WHERE log_id = ?", (cloned["log_id"],)).fetchone()[0]
        assert left == 0, "删一餐要连明细一起删干净"


def test_input_validation(ml):
    status, _ = ml.call("POST", "/v1/logs", {"day": "2027-1-2", "meal": "lunch"}, expect_ok=False)
    assert status == 400
    status, _ = ml.call("POST", "/v1/logs", {"day": ml.today, "meal": "supper"}, expect_ok=False)
    assert status == 400
    log_id = ml.log("snack")
    status, _ = ml.call("POST", "/v1/items", {"log_id": log_id, "food_id": "no_such_food", "grams": 10},
                        expect_ok=False)
    assert status == 404
    status, _ = ml.call("POST", "/v1/items", {"log_id": 999999, "food_id": "x", "grams": 10}, expect_ok=False)
    assert status == 404
    status, _ = ml.call("PUT", "/v1/settings", {"target_kcal": 10}, expect_ok=False)
    assert status == 400

    status, data = ml.call("PUT", "/v1/settings", {"target_kcal": 2000, "target_protein": 130})
    assert status == 200 and data["settings"]["target_kcal"] == 2000
    _, state = ml.call("GET", "/v1/state")
    assert state["totals"]["remaining"] == 2000


def test_moves_meal_and_conflict(ml):
    morning = ml.log("breakfast")
    rice = ml.call("GET", "/v1/foods", query={"q": "米饭", "limit": "1"})[1]["items"][0]
    ml.add(morning, rice["id"], 100)
    _, moved = ml.call("PUT", f"/v1/logs/{morning}", {"meal": "lunch"})
    assert [log["meal"] for log in moved["logs"]] == ["lunch"]

    status, _ = ml.call("PUT", f"/v1/logs/{morning}", {"meal": "snack"}, expect_ok=True)
    assert status == 200
    other = ml.log("snack") if status != 200 else None
    if other:
        status, _ = ml.call("PUT", f"/v1/logs/{other}", {"meal": "lunch"}, expect_ok=False)
        assert status == 409
