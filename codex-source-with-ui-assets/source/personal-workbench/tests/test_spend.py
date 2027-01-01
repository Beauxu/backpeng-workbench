import contextlib
import json
import sqlite3
from pathlib import Path

import pytest

import back_host


class SpendHarness:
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
        response = self.host.dispatch("spend-tracker", method, path, body=body, query=query, user=self.user)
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
def spend(tmp_path):
    harness = SpendHarness(tmp_path)
    record = harness.host.plugins.get("spend-tracker")
    assert record is not None, "spend-tracker 插件未被 back_host 发现"
    assert getattr(record, "status", "") not in ("invalid",), getattr(record, "error", "")
    harness.server = record.module
    try:
        yield harness
    finally:
        harness.close()


def test_manifest_and_seed(spend):
    status, data = spend.call("GET", "/v1/state", query={"month": "2026-07", "today": "2026-07-10"})
    assert status == 200 and data["ok"] is True
    assert data["settings"]["currency"] == "CNY"
    names = [c["name"] for c in data["categories"]]
    assert names == ["餐饮", "交通", "娱乐", "购物", "订阅", "其他"]
    assert data["summary"]["spent_cents"] == 0
    assert data["summary"]["days_left"] == 22
    assert data["budgets"]["effective"]["total"] == 0


def test_entry_lifecycle_and_summary(spend):
    cat_id = spend.call("GET", "/v1/categories")[1]["items"][0]["id"]
    status, data = spend.call("POST", "/v1/entries", body={
        "amount": "38.5", "note": "午饭", "category_id": cat_id, "occurred_on": "2026-07-10",
    })
    assert status == 200
    entry_id = data["item"]["id"]
    assert data["item"]["amount_cents"] == 3850

    _, state = spend.call("GET", "/v1/state", query={"month": "2026-07", "today": "2026-07-10"})
    summary = state["summary"]
    assert summary["spent_cents"] == 3850
    assert summary["entry_count"] == 1
    assert summary["today_cents"] == 3850
    assert summary["by_category"][0]["spent_cents"] == 3850
    assert len(state["entries"]) == 1

    # PATCH 金额
    _, patched = spend.call("PATCH", f"/v1/entries/{entry_id}", body={"amount": "40"})
    assert patched["item"]["amount_cents"] == 4000

    # 生日之外的月份看不到
    _, other = spend.call("GET", "/v1/state", query={"month": "2026-08", "today": "2026-08-01"})
    assert other["summary"]["spent_cents"] == 0

    # 删除
    spend.call("DELETE", f"/v1/entries/{entry_id}")
    _, after = spend.call("GET", "/v1/state", query={"month": "2026-07", "today": "2026-07-10"})
    assert after["summary"]["spent_cents"] == 0


def test_entry_rejects_bad_input(spend):
    status, _ = spend.call("POST", "/v1/entries", body={"amount": "abc"}, expect_ok=False)
    assert status == 400
    status, _ = spend.call("POST", "/v1/entries", body={"amount": "0"}, expect_ok=False)
    assert status == 400
    status, _ = spend.call("POST", "/v1/entries", body={"amount": "12", "occurred_on": "2026/07/10"}, expect_ok=False)
    assert status == 400
    status, _ = spend.call("POST", "/v1/entries", body={"amount": "12", "category_id": 99999}, expect_ok=False)
    assert status == 400


def test_budget_template_and_month_override(spend):
    spend.call("PUT", "/v1/budgets", body={"scope": "template", "category_id": 0, "amount": "3000"})
    cat_id = spend.call("GET", "/v1/categories")[1]["items"][0]["id"]
    spend.call("PUT", "/v1/budgets", body={"scope": "template", "category_id": cat_id, "amount": "800"})

    _, b7 = spend.call("GET", "/v1/budgets", query={"month": "2026-07"})
    assert b7["budgets"]["effective"]["total"] == 300000
    assert b7["budgets"]["effective"]["categories"][str(cat_id)] == 80000

    # 7 月单独覆盖总预算
    spend.call("PUT", "/v1/budgets", body={"scope": "month", "month": "2026-07", "category_id": 0, "amount": "2000"})
    _, b7 = spend.call("GET", "/v1/budgets", query={"month": "2026-07"})
    assert b7["budgets"]["effective"]["total"] == 200000
    assert b7["budgets"]["overrides"]["total"] == 200000
    assert b7["budgets"]["template"]["total"] == 300000

    # 8 月仍走模板
    _, b8 = spend.call("GET", "/v1/budgets", query={"month": "2026-08"})
    assert b8["budgets"]["effective"]["total"] == 300000

    # 清掉 7 月覆盖 → 回到模板
    spend.call("PUT", "/v1/budgets", body={"scope": "month", "month": "2026-07", "category_id": 0, "amount": ""})
    _, b7 = spend.call("GET", "/v1/budgets", query={"month": "2026-07"})
    assert b7["budgets"]["effective"]["total"] == 300000
    assert b7["budgets"]["overrides"]["total"] is None


def test_budget_summary_pct_and_left(spend):
    spend.call("PUT", "/v1/budgets", body={"scope": "template", "category_id": 0, "amount": "100"})
    spend.call("POST", "/v1/entries", body={"amount": "120", "occurred_on": "2026-07-03"})
    _, state = spend.call("GET", "/v1/state", query={"month": "2026-07", "today": "2026-07-10"})
    summary = state["summary"]
    assert summary["spent_cents"] == 12000
    assert summary["budget_cents"] == 10000
    assert summary["left_cents"] == -2000
    assert summary["pct"] == 120


def test_category_crud_archive_and_delete_guard(spend):
    _, created = spend.call("POST", "/v1/categories", body={"name": "咖啡", "color": "#123456"})
    cid = created["item"]["id"]
    assert created["item"]["color"] == "#123456"

    status, _ = spend.call("POST", "/v1/categories", body={"name": "咖啡"}, expect_ok=False)
    assert status == 409

    _, renamed = spend.call("PUT", f"/v1/categories/{cid}", body={"name": "咖啡奶茶"})
    assert renamed["item"]["name"] == "咖啡奶茶"

    _, archived = spend.call("PUT", f"/v1/categories/{cid}", body={"archived": True})
    assert archived["item"]["archived"] is True

    # 有流水的分类不能删
    spend.call("POST", "/v1/entries", body={"amount": "9", "category_id": cid, "occurred_on": "2026-07-10"})
    status, data = spend.call("DELETE", f"/v1/categories/{cid}", expect_ok=False)
    assert status == 409 and "归档" in data.get("error", "") + data.get("message", "")

    # 删掉那笔后可以删分类
    _, state = spend.call("GET", "/v1/state", query={"month": "2026-07", "today": "2026-07-10"})
    entry_id = state["entries"][0]["id"]
    spend.call("DELETE", f"/v1/entries/{entry_id}")
    spend.call("DELETE", f"/v1/categories/{cid}")
    _, cats = spend.call("GET", "/v1/categories")
    assert all(c["id"] != cid for c in cats["items"])


def test_foreign_currency_converts_with_fx_snapshot(spend, monkeypatch):
    monkeypatch.setattr(spend.server, "_fetch_rates", lambda base: {"USD": 0.14, "CNY": 1.0})
    _, data = spend.call("POST", "/v1/entries", body={"amount": "10", "currency": "USD", "note": "app", "occurred_on": "2026-07-10"})
    item = data["item"]
    assert item["currency"] == "USD"
    assert item["original_amount_cents"] == 1000
    assert item["amount_cents"] == 7143
    assert abs(item["fx_rate"] - (1 / 0.14)) < 1e-6

    # 汇率有缓存（第二次不会再请求）
    calls = []
    monkeypatch.setattr(spend.server, "_fetch_rates", lambda base: calls.append(base) or {"USD": 0.5})
    spend.call("POST", "/v1/entries", body={"amount": "2", "currency": "USD", "occurred_on": "2026-07-10"})
    assert calls == []

    _, fx = spend.call("GET", "/v1/fx", query={"base": "CNY"})
    assert fx["base"] == "CNY" and fx["rates"]["USD"] == 0.14

    # 改成主币种 USD：历史账不重算
    _, st = spend.call("PUT", "/v1/settings", body={"currency": "USD"})
    assert st["settings"]["currency"] == "USD"
    _, state = spend.call("GET", "/v1/state", query={"month": "2026-07", "today": "2026-07-10"})
    assert state["summary"]["spent_cents"] == 7143 + 1429

    status, _ = spend.call("PUT", "/v1/settings", body={"currency": "RMB1"}, expect_ok=False)
    assert status == 400


def test_settings_threshold_and_skips_tile(spend):
    _, st = spend.call("PUT", "/v1/settings", body={
        "gate_enabled": True, "gate_single": "150", "streak_enabled": False,
    })
    assert st["settings"]["gate_enabled"] is True
    assert st["settings"]["gate_single_cents"] == 15000
    assert st["settings"]["streak_enabled"] is False

    spend.call("POST", "/v1/skips", body={"amount": "120", "note": "忍住了", "occurred_on": "2026-07-10"})
    _, tile = spend.call("GET", "/v1/tile", query={"month": "2026-07", "today": "2026-07-10"})
    assert tile["saved_cents"] == 12000
    assert tile["saved_count"] == 1
    assert len(tile["daily"]) == 31
    assert tile["month"] == "2026-07"
    assert tile["days_left"] == 22


def test_streak_no_spend_days_and_tile_matches_state(spend):
    for day in ("2026-07-08", "2026-07-09", "2026-07-10"):
        spend.call("POST", "/v1/entries", body={"amount": "20", "occurred_on": day})
    _, state = spend.call("GET", "/v1/state", query={"month": "2026-07", "today": "2026-07-10"})
    summary = state["summary"]
    assert summary["streak_days"] == 3
    assert summary["no_spend_days"] == 7  # 1~10 号里 3 天有记录
    assert summary["cumulative"][-1] == 6000

    _, tile = spend.call("GET", "/v1/tile", query={"month": "2026-07", "today": "2026-07-10"})
    assert tile["spent_cents"] == summary["spent_cents"]
    assert tile["streak_days"] == summary["streak_days"]
    assert tile["no_spend_days"] == summary["no_spend_days"]
    assert tile["daily"] == summary["daily"]


def test_weekly_review_payload(spend):
    cat_id = spend.call("GET", "/v1/categories")[1]["items"][0]["id"]
    spend.call("POST", "/v1/entries", body={"amount": "100", "occurred_on": "2026-07-07"})
    spend.call("POST", "/v1/entries", body={"amount": "250", "note": "大餐", "category_id": cat_id, "occurred_on": "2026-07-09"})
    spend.call("POST", "/v1/entries", body={"amount": "50", "occurred_on": "2026-07-01"})
    _, w = spend.call("GET", "/v1/weekly", query={"today": "2026-07-09"})
    assert w["start"] == "2026-07-06" and w["end"] == "2026-07-12"
    assert w["spent_cents"] == 35000
    assert w["prev_spent_cents"] == 5000
    assert w["entry_count"] == 2
    assert len(w["days"]) == 7
    assert w["top_entries"][0]["amount_cents"] == 25000
    assert w["top_entries"][0]["note"] == "大餐"
    # 今天各分类小计
    _, state = spend.call("GET", "/v1/state", query={"month": "2026-07", "today": "2026-07-09"})
    assert state["summary"]["today_cents"] == 25000
    assert state["summary"]["today_by_category"] == {str(cat_id): 25000}


def test_goals_crud_and_saving(spend):
    _, created = spend.call("POST", "/v1/goals", body={"name": "换手机", "target": "5000"})
    gid = created["id"]
    _, saved = spend.call("POST", f"/v1/goals/{gid}/saving", body={"amount": "200"})
    assert saved["item"]["saved_cents"] == 20000
    _, took = spend.call("POST", f"/v1/goals/{gid}/saving", body={"amount": "50", "take": True})
    assert took["item"]["saved_cents"] == 15000
    # 取超了不能为负
    _, took2 = spend.call("POST", f"/v1/goals/{gid}/saving", body={"amount": "999", "take": True})
    assert took2["item"]["saved_cents"] == 0
    _, goals = spend.call("GET", "/v1/goals")
    assert len(goals["items"]) == 1 and goals["items"][0]["name"] == "换手机"
    spend.call("DELETE", f"/v1/goals/{gid}")
    _, goals = spend.call("GET", "/v1/goals")
    assert goals["items"] == []
    status, _ = spend.call("POST", "/v1/goals", body={"name": "", "target": "10"}, expect_ok=False)
    assert status == 400


def test_subscriptions_detects_recurring(spend):
    for day in ("2026-05-05", "2026-06-05", "2026-07-05"):
        spend.call("POST", "/v1/entries", body={"amount": "25", "note": "Netflix", "occurred_on": day})
    spend.call("POST", "/v1/entries", body={"amount": "99", "note": "买书", "occurred_on": "2026-07-06"})
    _, subs = spend.call("GET", "/v1/subscriptions", query={"today": "2026-07-09"})
    notes = [it["note"] for it in subs["items"]]
    assert "Netflix" in notes and "买书" not in notes
    item = [it for it in subs["items"] if it["note"] == "Netflix"][0]
    assert item["amount_cents"] == 2500 and len(item["months"]) == 3
    assert subs["monthly_total_cents"] == 2500


def test_export_csv(spend):
    cat_id = spend.call("GET", "/v1/categories")[1]["items"][0]["id"]
    spend.call("POST", "/v1/entries", body={
        "amount": "38.5", "note": "午饭", "category_id": cat_id, "occurred_on": "2026-07-10",
    })
    _, data = spend.call("GET", "/v1/export", query={"month": "2026-07"})
    assert data["filename"] == "spend-2026-07.csv"
    text = data["csv"]
    assert "日期,分类,备注" in text
    assert "2026-07-10" in text and "38.50" in text and "午饭" in text


def test_linked_assets_from_finance_assets(spend):
    with spend.connect() as conn:
        conn.execute("CREATE TABLE IF NOT EXISTS app_settings(key TEXT PRIMARY KEY, value TEXT)")
        conn.execute("CREATE TABLE IF NOT EXISTS module_data(instance_id TEXT PRIMARY KEY, identity_id INTEGER, data TEXT, updated_at TEXT)")
        layout = {"instances": [{"instance_id": "w_fa_1", "type_id": "identity.finance-assets"}]}
        conn.execute("INSERT OR REPLACE INTO app_settings(key,value) VALUES('canvas:identity:1', ?)", (json.dumps(layout),))
        data = {"base": "CNY", "accounts": [
            {"id": "a", "name": "招行", "currency": "CNY", "amount": 12345.67},
            {"id": "b", "name": "美元账户", "currency": "USD", "amount": 100},
        ]}
        conn.execute(
            "INSERT OR REPLACE INTO module_data(instance_id, identity_id, data, updated_at) VALUES('w_fa_1', 1, ?, '2026-07-10T00:00:00Z')",
            (json.dumps(data),),
        )
    _, linked = spend.call("GET", "/v1/linked")
    assert linked["accounts"] == 1
    assert linked["assets_cents"] == 1234567
    assert linked["foreign_skipped"] == 1
    assert linked["base"] == "CNY"

    # 没有任何资产卡片时也不炸
    with spend.connect() as conn:
        conn.execute("DELETE FROM app_settings")
        conn.execute("DELETE FROM module_data")
    _, empty = spend.call("GET", "/v1/linked")
    assert empty["accounts"] == 0 and empty["assets_cents"] == 0


def test_reflection_queue_covers_every_entry(spend):
    cat_id = spend.call("GET", "/v1/categories")[1]["items"][0]["id"]
    for amt, note, day in [("38", "午饭", "2026-07-10"), ("120", "晚饭", "2026-07-05"), ("9", "旧账", "2026-06-01")]:
        spend.call("POST", "/v1/entries", body={
            "amount": amt, "note": note, "category_id": cat_id, "occurred_on": day,
        })
    _, refl = spend.call("GET", "/v1/reflection", query={"today": "2026-07-10"})
    assert refl["pending_count"] == 2
    assert [e["note"] for e in refl["pending"]] == ["午饭", "晚饭"]
    assert all(e["tier"] is None for e in refl["pending"])
    # 30 天窗口外的旧账不进待反思
    assert all(e["occurred_on"] >= "2026-06-11" for e in refl["pending"])

    # 新记一笔会自动进入待反思队列（不随机抽、不漏）
    spend.call("POST", "/v1/entries", body={
        "amount": "5", "note": "矿泉水", "category_id": cat_id, "occurred_on": "2026-07-10",
    })
    _, refl2 = spend.call("GET", "/v1/reflection", query={"today": "2026-07-10"})
    assert refl2["pending_count"] == 3
    assert "矿泉水" in [e["note"] for e in refl2["pending"]]


def test_reflection_answer_clear_and_stats(spend):
    cat_id = spend.call("GET", "/v1/categories")[1]["items"][0]["id"]
    ids = {}
    for amt, note, day in [("100", "房租", "2026-07-10"), ("60", "火锅", "2026-07-09"), ("300", "球鞋", "2026-07-08")]:
        _, created = spend.call("POST", "/v1/entries", body={
            "amount": amt, "note": note, "category_id": cat_id, "occurred_on": day,
        })
        ids[note] = created["item"]["id"]

    _, ans = spend.call("POST", "/v1/reflection/answer", body={"entry_id": ids["房租"], "tier": "must"})
    assert ans["item"]["tier"] == "must"
    spend.call("POST", "/v1/reflection/answer", body={"entry_id": ids["火锅"], "tier": "comfort"})
    spend.call("POST", "/v1/reflection/answer", body={"entry_id": ids["球鞋"], "tier": "luxury"})

    _, refl = spend.call("GET", "/v1/reflection", query={"today": "2026-07-10"})
    assert refl["pending_count"] == 0
    assert len(refl["rated_recent"]) == 3

    _, stats = spend.call("GET", "/v1/reflection/stats", query={"month": "2026-07"})
    assert stats["total_cents"] == 46000
    assert stats["rated_count"] == 3 and stats["unrated_count"] == 0
    by_key = {t["key"]: t for t in stats["tiers"]}
    assert by_key["must"]["cents"] == 10000 and by_key["must"]["count"] == 1
    assert by_key["comfort"]["cents"] == 6000
    assert by_key["luxury"]["cents"] == 30000
    assert by_key["must"]["pct"] == round(10000 * 100 / 46000)
    assert sum(t["pct"] for t in stats["tiers"]) in (99, 100, 101)
    assert stats["by_category"][0]["name"] == "餐饮"
    assert stats["by_category"][0]["tiers"]["luxury"] == 30000

    # 改判：从 luxury 改到 comfort，统计跟着变
    spend.call("POST", "/v1/reflection/answer", body={"entry_id": ids["球鞋"], "tier": "comfort"})
    _, stats2 = spend.call("GET", "/v1/reflection/stats", query={"month": "2026-07"})
    by_key2 = {t["key"]: t for t in stats2["tiers"]}
    assert by_key2["luxury"]["cents"] == 0
    assert by_key2["comfort"]["cents"] == 36000

    # 传空撤销评级 -> 回到待反思
    spend.call("POST", "/v1/reflection/answer", body={"entry_id": ids["房租"], "tier": None})
    _, refl2 = spend.call("GET", "/v1/reflection", query={"today": "2026-07-10"})
    assert refl2["pending_count"] == 1 and refl2["pending"][0]["note"] == "房租"

    # 非法层级 / 不存在的条目
    status, _ = spend.call("POST", "/v1/reflection/answer", body={"entry_id": ids["房租"], "tier": "nope"}, expect_ok=False)
    assert status == 400
    status, _ = spend.call("POST", "/v1/reflection/answer", body={"entry_id": 999999, "tier": "must"}, expect_ok=False)
    assert status == 404


def test_export_csv_includes_tier_column(spend):
    cat_id = spend.call("GET", "/v1/categories")[1]["items"][0]["id"]
    _, created = spend.call("POST", "/v1/entries", body={
        "amount": "38.5", "note": "午饭", "category_id": cat_id, "occurred_on": "2026-07-10",
    })
    spend.call("POST", "/v1/reflection/answer", body={"entry_id": created["item"]["id"], "tier": "comfort"})
    _, data = spend.call("GET", "/v1/export", query={"month": "2026-07"})
    assert "消费层级" in data["csv"].splitlines()[0]
    assert "优质生活" in data["csv"]
