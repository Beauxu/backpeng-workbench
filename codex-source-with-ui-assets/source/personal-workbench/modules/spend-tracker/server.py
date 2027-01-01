"""花销管家（spend-tracker）后端：全局账本 + 分类 + 预算模板/按月覆盖 + 汇率缓存。

数据全局共享一份（不按身份隔离）；金额一律以「分」存整数，避免浮点误差。
所有路由都要求已登录（manifest 里 auth: session）。
"""
import json
import re
import urllib.request
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation, ROUND_HALF_UP

import back_host

FX_ENDPOINT = "https://open.er-api.com/v6/latest/{base}"
FX_TTL_SECONDS = 6 * 3600
HTTP_UA = "Mozilla/5.0 (compatible; BackpengWorkbench/1.0)"
CURRENCY_RE = re.compile(r"^[A-Z]{3}$")
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MONTH_RE = re.compile(r"^\d{4}-\d{2}$")

DEFAULT_CATEGORIES = [
    ("餐饮", "food", "#f97316", 10),
    ("交通", "transport", "#38bdf8", 20),
    ("娱乐", "fun", "#a78bfa", 30),
    ("购物", "shop", "#f472b6", 40),
    ("订阅", "sub", "#34d399", 50),
    ("其他", "other", "#94a3b8", 60),
]

# 消费反思：每一笔支出都可以被归到这三类里，独立问卷里做，不干扰记账。
TIERS = [
    ("must", "必需", "维持基本生活，不花不行"),
    ("comfort", "优质生活", "改善体验，物有所值"),
    ("luxury", "奢侈享乐", "冲动或明显超出需要"),
]
TIER_KEYS = {key for key, _, _ in TIERS}
TIER_LABELS = {key: label for key, label, _ in TIERS}
REFLECT_WINDOW_DAYS = 30


# ------------------------------------------------------------------ 基础设施
def migrate(ctx, conn):
    ddl = """
        CREATE TABLE IF NOT EXISTS spend_settings (
            id INTEGER PRIMARY KEY CHECK (id = 1),
            currency TEXT NOT NULL DEFAULT 'CNY',
            gate_enabled INTEGER NOT NULL DEFAULT 0,
            gate_single_cents INTEGER NOT NULL DEFAULT 20000,
            gate_daily_enabled INTEGER NOT NULL DEFAULT 0,
            gate_daily_cents INTEGER NOT NULL DEFAULT 50000,
            streak_enabled INTEGER NOT NULL DEFAULT 1,
            weekly_review_enabled INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS spend_categories (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            kind TEXT NOT NULL DEFAULT 'other',
            color TEXT NOT NULL DEFAULT '#94a3b8',
            sort INTEGER NOT NULL DEFAULT 0,
            archived INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS spend_entries (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            amount_cents INTEGER NOT NULL,
            category_id INTEGER,
            note TEXT NOT NULL DEFAULT '',
            occurred_on TEXT NOT NULL,
            currency TEXT NOT NULL DEFAULT 'CNY',
            original_amount_cents INTEGER,
            fx_rate REAL,
            tier TEXT,
            tier_at TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_spend_entries_day ON spend_entries(occurred_on);
        CREATE INDEX IF NOT EXISTS idx_spend_entries_cat ON spend_entries(category_id);
        CREATE TABLE IF NOT EXISTS spend_budget_template (
            category_id INTEGER PRIMARY KEY,
            limit_cents INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS spend_budget_overrides (
            month TEXT NOT NULL,
            category_id INTEGER NOT NULL,
            limit_cents INTEGER NOT NULL DEFAULT 0,
            updated_at TEXT NOT NULL,
            PRIMARY KEY (month, category_id)
        );
        CREATE TABLE IF NOT EXISTS spend_skips (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            amount_cents INTEGER NOT NULL,
            category_id INTEGER,
            note TEXT NOT NULL DEFAULT '',
            occurred_on TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS spend_goals (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            target_cents INTEGER NOT NULL DEFAULT 0,
            saved_cents INTEGER NOT NULL DEFAULT 0,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS spend_fx_cache (
            base TEXT PRIMARY KEY,
            rates_json TEXT NOT NULL,
            fetched_at TEXT NOT NULL
        );
    """
    for stmt in ddl.split(";"):
        if stmt.strip():
            conn.execute(stmt)
    cols = {row[1] for row in conn.execute("PRAGMA table_info(spend_entries)")}
    if "tier" not in cols:
        conn.execute("ALTER TABLE spend_entries ADD COLUMN tier TEXT")
    if "tier_at" not in cols:
        conn.execute("ALTER TABLE spend_entries ADD COLUMN tier_at TEXT")
    now = _now_iso()
    row = conn.execute("SELECT COUNT(*) AS n FROM spend_categories").fetchone()
    if int(row[0] if row else 0) == 0:
        for name, kind, color, sort in DEFAULT_CATEGORIES:
            conn.execute(
                "INSERT INTO spend_categories(name,kind,color,sort,archived,created_at,updated_at)"
                " VALUES(?,?,?,?,0,?,?)",
                (name, kind, color, sort, now, now),
            )
    conn.execute(
        "INSERT OR IGNORE INTO spend_settings(id,currency,created_at,updated_at)"
        " VALUES(1,'CNY',?,?)",
        (now, now),
    )


def _now_iso():
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


def _db(ctx):
    db = ctx.back.get("db")
    if db is None:
        raise back_host.PluginHttpError(500, "数据库服务不可用。")
    return db


def _body(request):
    body = getattr(request, "body", None)
    if isinstance(body, dict):
        return body
    if isinstance(body, (str, bytes, bytearray)):
        try:
            data = json.loads(body)
        except ValueError:
            return {}
        return data if isinstance(data, dict) else {}
    return {}


def _query(request, key, default=None):
    q = getattr(request, "query", None)
    if not q:
        return default
    value = q.get(key, default)
    if isinstance(value, (list, tuple)):
        value = value[0] if value else default
    return value


def _int_param(raw, name):
    if raw is None or str(raw).strip() == "":
        raise back_host.PluginHttpError(400, f"{name} 不能为空。")
    try:
        return int(str(raw).strip())
    except ValueError:
        raise back_host.PluginHttpError(400, f"{name} 必须是整数。")


def _to_cents(raw, field="金额"):
    if raw is None or str(raw).strip() == "":
        raise back_host.PluginHttpError(400, f"{field}不能为空。")
    text = str(raw).strip().replace(",", "").replace("¥", "").replace("￥", "")
    try:
        value = Decimal(text)
    except (InvalidOperation, ValueError):
        raise back_host.PluginHttpError(400, f"{field}格式不对。")
    if value < 0:
        raise back_host.PluginHttpError(400, f"{field}不能为负数。")
    if value > Decimal("1000000000"):
        raise back_host.PluginHttpError(400, f"{field}太大了。")
    return int((value * 100).quantize(Decimal("1"), rounding=ROUND_HALF_UP))


def _clip(value, limit):
    text = str(value or "").strip()
    return text[:limit]


def _today_str(request):
    raw = _query(request, "today")
    if isinstance(raw, str) and DAY_RE.match(raw):
        try:
            date.fromisoformat(raw)
            return raw
        except ValueError:
            pass
    return date.today().isoformat()


def _month_str(request):
    raw = _query(request, "month")
    if isinstance(raw, str) and MONTH_RE.match(raw):
        return raw
    body = _body(request)
    raw = body.get("month")
    if isinstance(raw, str) and MONTH_RE.match(raw):
        return raw
    return date.today().isoformat()[:7]


def _month_bounds(month):
    year, mon = int(month[:4]), int(month[5:7])
    start = date(year, mon, 1)
    if mon == 12:
        nxt = date(year + 1, 1, 1)
    else:
        nxt = date(year, mon + 1, 1)
    return start, nxt, (nxt - start).days


def _color(value, default="#94a3b8"):
    text = str(value or "").strip()
    if re.fullmatch(r"#[0-9a-fA-F]{6}", text):
        return text.lower()
    return default


# ------------------------------------------------------------------ 设置 / 分类
def _settings(db):
    rows = db.query("SELECT * FROM spend_settings WHERE id=1")
    if not rows:
        now = _now_iso()
        db.execute("INSERT OR IGNORE INTO spend_settings(id,currency,created_at,updated_at) VALUES(1,'CNY',?,?)", (now, now))
        rows = db.query("SELECT * FROM spend_settings WHERE id=1")
    row = dict(rows[0])
    return {
        "currency": row["currency"] or "CNY",
        "gate_enabled": bool(row["gate_enabled"]),
        "gate_single_cents": int(row["gate_single_cents"] or 0),
        "gate_daily_enabled": bool(row["gate_daily_enabled"]),
        "gate_daily_cents": int(row["gate_daily_cents"] or 0),
        "streak_enabled": bool(row["streak_enabled"]),
        "weekly_review_enabled": bool(row["weekly_review_enabled"]),
    }


def _category_out(row):
    return {
        "id": int(row["id"]),
        "name": row["name"],
        "kind": row["kind"] or "other",
        "color": row["color"] or "#94a3b8",
        "sort": int(row["sort"] or 0),
        "archived": bool(row["archived"]),
    }


def _entry_out(row):
    return {
        "id": int(row["id"]),
        "amount_cents": int(row["amount_cents"]),
        "category_id": int(row["category_id"]) if row["category_id"] is not None else None,
        "note": row["note"] or "",
        "occurred_on": row["occurred_on"],
        "currency": row["currency"] or "CNY",
        "original_amount_cents": int(row["original_amount_cents"]) if row["original_amount_cents"] is not None else None,
        "fx_rate": float(row["fx_rate"]) if row["fx_rate"] is not None else None,
        "tier": row["tier"] if "tier" in row.keys() and row["tier"] in TIER_KEYS else None,
        "tier_at": (row["tier_at"] if "tier_at" in row.keys() else None),
        "created_at": row["created_at"],
    }


# ------------------------------------------------------------------ 汇率
def _fetch_rates(base):
    req = urllib.request.Request(FX_ENDPOINT.format(base=base), headers={"User-Agent": HTTP_UA})
    with urllib.request.urlopen(req, timeout=8) as resp:
        payload = json.loads(resp.read().decode("utf-8"))
    rates = payload.get("rates")
    if payload.get("result") != "success" or not isinstance(rates, dict):
        raise ValueError("汇率接口返回异常")
    return {str(k).upper(): float(v) for k, v in rates.items() if isinstance(v, (int, float))}


def _rates(db, base):
    base = base.upper()
    rows = db.query("SELECT * FROM spend_fx_cache WHERE base=?", (base,))
    cached = rows[0] if rows else None
    if cached:
        try:
            fetched = datetime.fromisoformat(cached["fetched_at"].replace("Z", "+00:00"))
            age = (datetime.now(timezone.utc) - fetched).total_seconds()
        except ValueError:
            age = FX_TTL_SECONDS + 1
        if age < FX_TTL_SECONDS:
            return {
                "base": base,
                "rates": json.loads(cached["rates_json"]),
                "fetched_at": cached["fetched_at"],
                "stale": False,
            }
    try:
        rates = _fetch_rates(base)
    except Exception as exc:  # 离线回退：有旧缓存就用旧缓存
        if cached:
            return {
                "base": base,
                "rates": json.loads(cached["rates_json"]),
                "fetched_at": cached["fetched_at"],
                "stale": True,
                "error": str(exc)[:120],
            }
        raise back_host.PluginHttpError(502, f"汇率获取失败：{str(exc)[:80]}")
    now = _now_iso()
    with db.connect() as conn:
        conn.execute(
            "INSERT INTO spend_fx_cache(base,rates_json,fetched_at) VALUES(?,?,?)"
            " ON CONFLICT(base) DO UPDATE SET rates_json=excluded.rates_json, fetched_at=excluded.fetched_at",
            (base, json.dumps(rates), now),
        )
        conn.commit()
    return {"base": base, "rates": rates, "fetched_at": now, "stale": False}


# ------------------------------------------------------------------ 汇总
def _budgets(db, month):
    template = {"total": 0, "categories": {}}
    for row in db.query("SELECT category_id, limit_cents FROM spend_budget_template"):
        cid = int(row["category_id"])
        if cid == 0:
            template["total"] = int(row["limit_cents"] or 0)
        else:
            template["categories"][str(cid)] = int(row["limit_cents"] or 0)
    overrides = {"total": None, "categories": {}}
    for row in db.query("SELECT category_id, limit_cents FROM spend_budget_overrides WHERE month=?", (month,)):
        cid = int(row["category_id"])
        if cid == 0:
            overrides["total"] = int(row["limit_cents"] or 0)
        else:
            overrides["categories"][str(cid)] = int(row["limit_cents"] or 0)
    effective = {
        "total": template["total"] if overrides["total"] is None else overrides["total"],
        "categories": dict(template["categories"]),
    }
    effective["categories"].update(overrides["categories"])
    return {
        "month": month,
        "template": template,
        "overrides": overrides,
        "effective": effective,
    }


def _streak_days(db, today):
    rows = db.query(
        "SELECT DISTINCT occurred_on FROM spend_entries WHERE occurred_on<=? ORDER BY occurred_on DESC LIMIT 500",
        (today,),
    )
    days = {r["occurred_on"] for r in rows}
    try:
        cur = date.fromisoformat(today)
    except ValueError:
        return 0
    if cur.isoformat() not in days:
        cur = cur - timedelta(days=1)
        if cur.isoformat() not in days:
            return 0
    count = 0
    while cur.isoformat() in days and count < 3660:
        count += 1
        cur = cur - timedelta(days=1)
    return count


def _summary(db, month, today):
    start, nxt, days_in_month = _month_bounds(month)
    start_s, end_s = start.isoformat(), nxt.isoformat()
    rows = db.query(
        "SELECT occurred_on, category_id, SUM(amount_cents) AS s, COUNT(*) AS n"
        " FROM spend_entries WHERE occurred_on>=? AND occurred_on<?"
        " GROUP BY occurred_on, category_id",
        (start_s, end_s),
    )
    daily_map = {}
    cat_map = {}
    total = 0
    entry_count = 0
    for row in rows:
        day = row["occurred_on"]
        cents = int(row["s"] or 0)
        daily_map[day] = daily_map.get(day, 0) + cents
        total += cents
        entry_count += int(row["n"] or 0)
        cid = row["category_id"]
        if cid is not None:
            cat_map[int(cid)] = cat_map.get(int(cid), 0) + cents

    budgets = _budgets(db, month)
    budget_total = int(budgets["effective"]["total"] or 0)

    categories = [_category_out(r) for r in db.query("SELECT * FROM spend_categories ORDER BY sort, id")]
    cat_by_id = {c["id"]: c for c in categories}

    sums_days = []
    for i in range(1, days_in_month + 1):
        day = date(start.year, start.month, i).isoformat()
        sums_days.append({"date": day, "cents": daily_map.get(day, 0)})

    by_category = []
    seen = set()
    for cid, spent in cat_map.items():
        seen.add(cid)
        cat = cat_by_id.get(cid)
        limit = int(budgets["effective"]["categories"].get(str(cid), 0) or 0)
        by_category.append({
            "category_id": cid,
            "name": cat["name"] if cat else "已删除分类",
            "color": cat["color"] if cat else "#94a3b8",
            "spent_cents": spent,
            "budget_cents": limit,
            "pct": round(spent * 100 / limit) if limit > 0 else None,
        })
    for key, limit in budgets["effective"]["categories"].items():
        cid = int(key)
        if cid in seen or int(limit or 0) <= 0:
            continue
        cat = cat_by_id.get(cid)
        if not cat or cat["archived"]:
            continue
        by_category.append({
            "category_id": cid,
            "name": cat["name"],
            "color": cat["color"],
            "spent_cents": 0,
            "budget_cents": int(limit),
            "pct": 0,
        })
    by_category.sort(key=lambda item: (-item["spent_cents"], item["name"]))

    today_cents = 0
    if today.startswith(month):
        today_cents = daily_map.get(today, 0)
    today_by_category = {}
    for row in db.query(
        "SELECT category_id, COALESCE(SUM(amount_cents),0) AS s FROM spend_entries"
        " WHERE occurred_on=? GROUP BY category_id",
        (today,),
    ):
        if row["category_id"] is not None:
            today_by_category[str(int(row["category_id"]))] = int(row["s"] or 0)
    if today < start_s:
        days_left = days_in_month
    elif today >= end_s:
        days_left = 0
    else:
        days_left = days_in_month - int(today[8:10]) + 1

    cutoff = start_s
    no_spend_days = 0
    if month == today[:7]:
        upto = int(today[8:10])
    elif month < today[:7]:
        upto = days_in_month
    else:
        upto = 0
    for i in range(1, upto + 1):
        if daily_map.get(date(start.year, start.month, i).isoformat(), 0) == 0:
            no_spend_days += 1

    skips = db.query(
        "SELECT COALESCE(SUM(amount_cents),0) AS s, COUNT(*) AS n FROM spend_skips"
        " WHERE occurred_on>=? AND occurred_on<?",
        (start_s, end_s),
    )
    saved_cents = int(skips[0]["s"] or 0) if skips else 0
    saved_count = int(skips[0]["n"] or 0) if skips else 0

    month_daily_cum = []
    acc = 0
    for item in sums_days:
        acc += item["cents"]
        month_daily_cum.append(acc)

    return {
        "month": month,
        "month_days": days_in_month,
        "today": today,
        "spent_cents": total,
        "budget_cents": budget_total,
        "left_cents": (budget_total - total) if budget_total > 0 else None,
        "pct": round(total * 100 / budget_total) if budget_total > 0 else None,
        "days_left": days_left,
        "today_cents": today_cents,
        "today_by_category": today_by_category,
        "entry_count": entry_count,
        "daily": sums_days,
        "cumulative": month_daily_cum,
        "by_category": by_category,
        "streak_days": _streak_days(db, today),
        "no_spend_days": no_spend_days,
        "saved_cents": saved_cents,
        "saved_count": saved_count,
    }


# ------------------------------------------------------------------ 路由：state
def get_state(ctx, request):
    db = _db(ctx)
    month = _month_str(request)
    today = _today_str(request)
    cutoff = (*_month_bounds(month)[:2],)
    start_s, end_s = cutoff[0].isoformat(), cutoff[1].isoformat()
    rows = db.query(
        "SELECT * FROM spend_entries WHERE occurred_on>=? AND occurred_on<? ORDER BY occurred_on DESC, id DESC",
        (start_s, end_s),
    )
    return {
        "ok": True,
        "month": month,
        "today": today,
        "settings": _settings(db),
        "categories": [_category_out(r) for r in db.query("SELECT * FROM spend_categories ORDER BY sort, id")],
        "budgets": _budgets(db, month),
        "summary": _summary(db, month, today),
        "entries": [_entry_out(r) for r in rows],
    }


def list_entries(ctx, request):
    db = _db(ctx)
    month = _month_str(request)
    start, nxt, _ = _month_bounds(month)
    rows = db.query(
        "SELECT * FROM spend_entries WHERE occurred_on>=? AND occurred_on<? ORDER BY occurred_on DESC, id DESC",
        (start.isoformat(), nxt.isoformat()),
    )
    return {"ok": True, "items": [_entry_out(r) for r in rows]}


def create_entry(ctx, request):
    db = _db(ctx)
    body = _body(request)
    cents = _to_cents(body.get("amount"))
    if cents <= 0:
        raise back_host.PluginHttpError(400, "金额必须大于 0。")
    settings = _settings(db)
    main = settings["currency"]
    currency = str(body.get("currency") or main).strip().upper()
    if not CURRENCY_RE.match(currency):
        raise back_host.PluginHttpError(400, "币种代码格式不对。")
    original = None
    fx_rate = None
    if currency == main:
        amount_cents = cents
    else:
        info = _rates(db, main)
        rate = info["rates"].get(currency)
        if not rate:
            raise back_host.PluginHttpError(400, f"没有 {currency} 的汇率数据。")
        fx_rate = 1.0 / float(rate)
        amount_cents = int((Decimal(cents) * Decimal(str(fx_rate))).quantize(Decimal("1"), rounding=ROUND_HALF_UP))
        original = cents
        if amount_cents <= 0:
            amount_cents = 1

    occurred_on = str(body.get("occurred_on") or "").strip() or _today_str(request)
    if not DAY_RE.match(occurred_on):
        raise back_host.PluginHttpError(400, "日期格式应为 YYYY-MM-DD。")
    try:
        date.fromisoformat(occurred_on)
    except ValueError:
        raise back_host.PluginHttpError(400, "日期不合法。")

    category_id = body.get("category_id")
    if category_id in (None, "", "null"):
        category_id = None
    else:
        category_id = _int_param(category_id, "category_id")
        exists = db.query("SELECT id FROM spend_categories WHERE id=?", (category_id,))
        if not exists:
            raise back_host.PluginHttpError(400, "分类不存在。")

    note = _clip(body.get("note"), 200)
    now = _now_iso()
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO spend_entries(amount_cents,category_id,note,occurred_on,currency,"
            "original_amount_cents,fx_rate,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,?)",
            (amount_cents, category_id, note, occurred_on, currency, original, fx_rate, now, now),
        )
        new_id = int(cur.lastrowid)
        conn.commit()
    row = db.query("SELECT * FROM spend_entries WHERE id=?", (new_id,))[0]
    return {"ok": True, "item": _entry_out(row)}


def update_entry(ctx, request):
    db = _db(ctx)
    body = _body(request)
    entry_id = _int_param(request.params.get("entry_id"), "entry_id")
    rows = db.query("SELECT * FROM spend_entries WHERE id=?", (entry_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "这笔记录不存在。")
    current = rows[0]
    fields = {}
    if "amount" in body:
        cents = _to_cents(body.get("amount"))
        if cents <= 0:
            raise back_host.PluginHttpError(400, "金额必须大于 0。")
        fields["amount_cents"] = cents
        if current["currency"] and current["currency"] == _settings(db)["currency"]:
            fields["original_amount_cents"] = None
            fields["fx_rate"] = None
    if "note" in body:
        fields["note"] = _clip(body.get("note"), 200)
    if "occurred_on" in body:
        day = str(body.get("occurred_on") or "").strip()
        if not DAY_RE.match(day):
            raise back_host.PluginHttpError(400, "日期格式应为 YYYY-MM-DD。")
        try:
            date.fromisoformat(day)
        except ValueError:
            raise back_host.PluginHttpError(400, "日期不合法。")
        fields["occurred_on"] = day
    if "category_id" in body:
        raw = body.get("category_id")
        if raw in (None, "", "null"):
            fields["category_id"] = None
        else:
            cid = _int_param(raw, "category_id")
            if not db.query("SELECT id FROM spend_categories WHERE id=?", (cid,)):
                raise back_host.PluginHttpError(400, "分类不存在。")
            fields["category_id"] = cid
    if not fields:
        return {"ok": True, "item": _entry_out(current)}
    fields["updated_at"] = _now_iso()
    keys = ", ".join(f"{k}=?" for k in fields)
    with db.connect() as conn:
        conn.execute(f"UPDATE spend_entries SET {keys} WHERE id=?", (*fields.values(), entry_id))
        conn.commit()
    row = db.query("SELECT * FROM spend_entries WHERE id=?", (entry_id,))[0]
    return {"ok": True, "item": _entry_out(row)}


def delete_entry(ctx, request):
    db = _db(ctx)
    entry_id = _int_param(request.params.get("entry_id"), "entry_id")
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM spend_entries WHERE id=?", (entry_id,))
        conn.commit()
    if cur.rowcount == 0:
        raise back_host.PluginHttpError(404, "这笔记录不存在。")
    return {"ok": True}


# ------------------------------------------------------------------ 路由：分类
def list_categories(ctx, request):
    db = _db(ctx)
    return {"ok": True, "items": [_category_out(r) for r in db.query("SELECT * FROM spend_categories ORDER BY sort, id")]}


def create_category(ctx, request):
    db = _db(ctx)
    body = _body(request)
    name = _clip(body.get("name"), 20)
    if not name:
        raise back_host.PluginHttpError(400, "分类名称不能为空。")
    dup = db.query("SELECT id FROM spend_categories WHERE lower(name)=lower(?)", (name,))
    if dup:
        raise back_host.PluginHttpError(409, "已经有同名分类了。")
    color = _color(body.get("color"), "#94a3b8")
    kind = _clip(body.get("kind"), 20) or "other"
    rows = db.query("SELECT COALESCE(MAX(sort),0) AS m FROM spend_categories")
    sort = int(rows[0]["m"] or 0) + 10
    now = _now_iso()
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO spend_categories(name,kind,color,sort,archived,created_at,updated_at) VALUES(?,?,?,?,0,?,?)",
            (name, kind, color, sort, now, now),
        )
        new_id = int(cur.lastrowid)
        conn.commit()
    row = db.query("SELECT * FROM spend_categories WHERE id=?", (new_id,))[0]
    return {"ok": True, "item": _category_out(row)}


def update_category(ctx, request):
    db = _db(ctx)
    body = _body(request)
    cat_id = _int_param(request.params.get("category_id"), "category_id")
    rows = db.query("SELECT * FROM spend_categories WHERE id=?", (cat_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "分类不存在。")
    current = rows[0]
    fields = {}
    if "name" in body:
        name = _clip(body.get("name"), 20)
        if not name:
            raise back_host.PluginHttpError(400, "分类名称不能为空。")
        dup = db.query("SELECT id FROM spend_categories WHERE lower(name)=lower(?) AND id<>?", (name, cat_id))
        if dup:
            raise back_host.PluginHttpError(409, "已经有同名分类了。")
        fields["name"] = name
    if "color" in body:
        fields["color"] = _color(body.get("color"), current["color"] or "#94a3b8")
    if "sort" in body:
        try:
            fields["sort"] = int(body.get("sort"))
        except (TypeError, ValueError):
            raise back_host.PluginHttpError(400, "排序值必须是整数。")
    if "archived" in body:
        fields["archived"] = 1 if body.get("archived") else 0
    if not fields:
        return {"ok": True, "item": _category_out(current)}
    fields["updated_at"] = _now_iso()
    keys = ", ".join(f"{k}=?" for k in fields)
    with db.connect() as conn:
        conn.execute(f"UPDATE spend_categories SET {keys} WHERE id=?", (*fields.values(), cat_id))
        conn.commit()
    row = db.query("SELECT * FROM spend_categories WHERE id=?", (cat_id,))[0]
    return {"ok": True, "item": _category_out(row)}


def delete_category(ctx, request):
    db = _db(ctx)
    cat_id = _int_param(request.params.get("category_id"), "category_id")
    rows = db.query("SELECT id FROM spend_categories WHERE id=?", (cat_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "分类不存在。")
    used = db.query("SELECT COUNT(*) AS n FROM spend_entries WHERE category_id=?", (cat_id,))
    count = int(used[0]["n"] or 0) if used else 0
    if count > 0:
        raise back_host.PluginHttpError(409, f"这个分类下还有 {count} 笔流水，删不掉，先归档吧。")
    with db.connect() as conn:
        conn.execute("DELETE FROM spend_budget_template WHERE category_id=?", (cat_id,))
        conn.execute("DELETE FROM spend_budget_overrides WHERE category_id=?", (cat_id,))
        conn.execute("DELETE FROM spend_categories WHERE id=?", (cat_id,))
        conn.commit()
    return {"ok": True}


# ------------------------------------------------------------------ 路由：预算
def get_budgets(ctx, request):
    db = _db(ctx)
    month = _month_str(request)
    return {"ok": True, "budgets": _budgets(db, month)}


def put_budgets(ctx, request):
    db = _db(ctx)
    body = _body(request)
    scope = str(body.get("scope") or "template").strip().lower()
    if scope not in ("template", "month"):
        raise back_host.PluginHttpError(400, "scope 只能是 template 或 month。")
    month = _month_str(request)
    raw_cat = body.get("category_id", 0)
    category_id = 0 if raw_cat in (None, "", "null", 0, "0") else _int_param(raw_cat, "category_id")
    if category_id != 0 and not db.query("SELECT id FROM spend_categories WHERE id=?", (category_id,)):
        raise back_host.PluginHttpError(400, "分类不存在。")
    raw_amount = body.get("amount")
    limit_cents = None
    if raw_amount is not None and str(raw_amount).strip() != "":
        limit_cents = _to_cents(raw_amount, "预算")
    now = _now_iso()
    with db.connect() as conn:
        if scope == "template":
            if limit_cents is None or limit_cents <= 0:
                conn.execute("DELETE FROM spend_budget_template WHERE category_id=?", (category_id,))
            else:
                conn.execute(
                    "INSERT INTO spend_budget_template(category_id,limit_cents,updated_at) VALUES(?,?,?)"
                    " ON CONFLICT(category_id) DO UPDATE SET limit_cents=excluded.limit_cents, updated_at=excluded.updated_at",
                    (category_id, limit_cents, now),
                )
        else:
            if limit_cents is None:
                conn.execute(
                    "DELETE FROM spend_budget_overrides WHERE month=? AND category_id=?",
                    (month, category_id),
                )
            else:
                conn.execute(
                    "INSERT INTO spend_budget_overrides(month,category_id,limit_cents,updated_at) VALUES(?,?,?,?)"
                    " ON CONFLICT(month,category_id) DO UPDATE SET limit_cents=excluded.limit_cents, updated_at=excluded.updated_at",
                    (month, category_id, limit_cents, now),
                )
        conn.commit()
    return {"ok": True, "budgets": _budgets(db, month)}


# ------------------------------------------------------------------ 路由：设置 / 汇率 / 放弃消费 / 总览砖
def get_settings(ctx, request):
    return {"ok": True, "settings": _settings(_db(ctx))}


def put_settings(ctx, request):
    db = _db(ctx)
    body = _body(request)
    current = _settings(db)
    fields = {}
    if "currency" in body:
        currency = str(body.get("currency") or "").strip().upper()
        if not CURRENCY_RE.match(currency):
            raise back_host.PluginHttpError(400, "币种代码格式不对。")
        fields["currency"] = currency
    if "gate_enabled" in body:
        fields["gate_enabled"] = 1 if body.get("gate_enabled") else 0
    if "gate_single" in body:
        fields["gate_single_cents"] = _to_cents(body.get("gate_single"), "提醒金额") if str(body.get("gate_single") or "").strip() else 0
    if "gate_daily_enabled" in body:
        fields["gate_daily_enabled"] = 1 if body.get("gate_daily_enabled") else 0
    if "gate_daily" in body:
        fields["gate_daily_cents"] = _to_cents(body.get("gate_daily"), "日累计提醒金额") if str(body.get("gate_daily") or "").strip() else 0
    if "streak_enabled" in body:
        fields["streak_enabled"] = 1 if body.get("streak_enabled") else 0
    if "weekly_review_enabled" in body:
        fields["weekly_review_enabled"] = 1 if body.get("weekly_review_enabled") else 0
    if fields:
        fields["updated_at"] = _now_iso()
        keys = ", ".join(f"{k}=?" for k in fields)
        with db.connect() as conn:
            conn.execute(f"UPDATE spend_settings SET {keys} WHERE id=1", tuple(fields.values()))
            conn.commit()
    return {"ok": True, "settings": _settings(db)}


def get_fx(ctx, request):
    db = _db(ctx)
    base = str(_query(request, "base") or _settings(db)["currency"]).strip().upper()
    if not CURRENCY_RE.match(base):
        raise back_host.PluginHttpError(400, "币种代码格式不对。")
    info = _rates(db, base)
    return {"ok": True, **info}


def create_skip(ctx, request):
    db = _db(ctx)
    body = _body(request)
    cents = _to_cents(body.get("amount"))
    if cents <= 0:
        raise back_host.PluginHttpError(400, "金额必须大于 0。")
    occurred_on = str(body.get("occurred_on") or "").strip() or _today_str(request)
    if not DAY_RE.match(occurred_on):
        raise back_host.PluginHttpError(400, "日期格式应为 YYYY-MM-DD。")
    now = _now_iso()
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO spend_skips(amount_cents,category_id,note,occurred_on,created_at) VALUES(?,?,?,?,?)",
            (cents, body.get("category_id") if body.get("category_id") not in ("", "null") else None,
             _clip(body.get("note"), 200), occurred_on, now),
        )
        new_id = int(cur.lastrowid)
        conn.commit()
    return {"ok": True, "id": new_id, "amount_cents": cents}


def get_tile(ctx, request):
    db = _db(ctx)
    month = _month_str(request)
    today = _today_str(request)
    summary = _summary(db, month, today)
    settings = _settings(db)
    first = db.query("SELECT MIN(occurred_on) AS d FROM spend_entries")
    return {
        "ok": True,
        "first_entry_on": (first[0]["d"] if first and first[0]["d"] else None),
        "month": summary["month"],
        "today": summary["today"],
        "currency": settings["currency"],
        "spent_cents": summary["spent_cents"],
        "budget_cents": summary["budget_cents"],
        "left_cents": summary["left_cents"],
        "pct": summary["pct"],
        "days_left": summary["days_left"],
        "today_cents": summary["today_cents"],
        "today_by_category": summary["today_by_category"],
        "entry_count": summary["entry_count"],
        "daily": summary["daily"],
        "by_category": summary["by_category"],
        "streak_days": summary["streak_days"],
        "no_spend_days": summary["no_spend_days"],
        "saved_cents": summary["saved_cents"],
        "saved_count": summary["saved_count"],
    }


# ------------------------------------------------------------------ 路由：每周复盘 / 订阅体检 / 目标 / 导出
def _week_bounds(today):
    cur = date.fromisoformat(today)
    monday = cur - timedelta(days=cur.weekday())
    return monday, monday + timedelta(days=7)


def get_weekly(ctx, request):
    db = _db(ctx)
    today = _today_str(request)
    monday, next_monday = _week_bounds(today)
    prev_monday = monday - timedelta(days=7)
    rows = db.query(
        "SELECT * FROM spend_entries WHERE occurred_on>=? AND occurred_on<? ORDER BY amount_cents DESC, id DESC",
        (monday.isoformat(), next_monday.isoformat()),
    )
    prev = db.query(
        "SELECT COALESCE(SUM(amount_cents),0) AS s FROM spend_entries WHERE occurred_on>=? AND occurred_on<?",
        (prev_monday.isoformat(), monday.isoformat()),
    )
    cats = {int(r["id"]): _category_out(r) for r in db.query("SELECT * FROM spend_categories")}
    daily = {}
    by_cat = {}
    for row in rows:
        cents = int(row["amount_cents"] or 0)
        daily[row["occurred_on"]] = daily.get(row["occurred_on"], 0) + cents
        cid = row["category_id"]
        if cid is not None:
            by_cat[int(cid)] = by_cat.get(int(cid), 0) + cents
    days = []
    for i in range(7):
        day = (monday + timedelta(days=i)).isoformat()
        days.append({"date": day, "cents": daily.get(day, 0), "future": day > today})
    top = [{
        "id": int(r["id"]),
        "amount_cents": int(r["amount_cents"] or 0),
        "note": r["note"] or "",
        "occurred_on": r["occurred_on"],
        "category_name": (cats.get(int(r["category_id"])) or {}).get("name", "未分类") if r["category_id"] is not None else "未分类",
        "color": (cats.get(int(r["category_id"])) or {}).get("color", "#94a3b8") if r["category_id"] is not None else "#94a3b8",
    } for r in rows[:3]]
    by_category = []
    for cid, spent in sorted(by_cat.items(), key=lambda kv: -kv[1]):
        cat = cats.get(cid)
        by_category.append({
            "category_id": cid,
            "name": cat["name"] if cat else "已删除分类",
            "color": cat["color"] if cat else "#94a3b8",
            "spent_cents": spent,
        })
    spent = sum(daily.values())
    return {
        "ok": True,
        "start": monday.isoformat(),
        "end": (next_monday - timedelta(days=1)).isoformat(),
        "today": today,
        "spent_cents": spent,
        "prev_spent_cents": int(prev[0]["s"] or 0) if prev else 0,
        "entry_count": len(rows),
        "days": days,
        "top_entries": top,
        "by_category": by_category,
    }


def list_goals(ctx, request):
    db = _db(ctx)
    rows = db.query("SELECT * FROM spend_goals ORDER BY id")
    return {"ok": True, "items": [{
        "id": int(r["id"]),
        "name": r["name"],
        "target_cents": int(r["target_cents"] or 0),
        "saved_cents": int(r["saved_cents"] or 0),
    } for r in rows]}


def create_goal(ctx, request):
    db = _db(ctx)
    body = _body(request)
    name = _clip(body.get("name"), 40)
    if not name:
        raise back_host.PluginHttpError(400, "目标名称不能为空。")
    target = _to_cents(body.get("target"), "目标金额")
    if target <= 0:
        raise back_host.PluginHttpError(400, "目标金额必须大于 0。")
    now = _now_iso()
    with db.connect() as conn:
        cur = conn.execute(
            "INSERT INTO spend_goals(name,target_cents,saved_cents,created_at,updated_at) VALUES(?,?,0,?,?)",
            (name, target, now, now),
        )
        new_id = int(cur.lastrowid)
        conn.commit()
    return {"ok": True, "id": new_id}


def add_goal_saving(ctx, request):
    db = _db(ctx)
    body = _body(request)
    goal_id = _int_param(request.params.get("goal_id"), "goal_id")
    rows = db.query("SELECT * FROM spend_goals WHERE id=?", (goal_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "目标不存在。")
    amount = _to_cents(body.get("amount"), "金额")
    if amount <= 0:
        raise back_host.PluginHttpError(400, "金额必须大于 0。")
    delta = -amount if body.get("take") else amount
    with db.connect() as conn:
        conn.execute(
            "UPDATE spend_goals SET saved_cents=MAX(0, saved_cents+?), updated_at=? WHERE id=?",
            (delta, _now_iso(), goal_id),
        )
        conn.commit()
    row = db.query("SELECT * FROM spend_goals WHERE id=?", (goal_id,))[0]
    return {"ok": True, "item": {
        "id": int(row["id"]), "name": row["name"],
        "target_cents": int(row["target_cents"] or 0),
        "saved_cents": int(row["saved_cents"] or 0),
    }}


def delete_goal(ctx, request):
    db = _db(ctx)
    goal_id = _int_param(request.params.get("goal_id"), "goal_id")
    with db.connect() as conn:
        cur = conn.execute("DELETE FROM spend_goals WHERE id=?", (goal_id,))
        conn.commit()
    if cur.rowcount == 0:
        raise back_host.PluginHttpError(404, "目标不存在。")
    return {"ok": True}


def get_subscriptions(ctx, request):
    """订阅体检：找最近 4 个月里、同备注同金额至少出现在 2 个月里的条目。"""
    db = _db(ctx)
    today = _today_str(request)
    cur = date.fromisoformat(today)
    months = []
    y, m = cur.year, cur.month
    for _ in range(4):
        months.append(f"{y:04d}-{m:02d}")
        m -= 1
        if m == 0:
            y -= 1
            m = 12
    since = f"{months[-1]}-01"
    rows = db.query(
        "SELECT occurred_on, category_id, COALESCE(SUM(amount_cents),0) AS s, COUNT(*) AS n,"
        " MIN(note) AS note FROM spend_entries WHERE occurred_on>=?"
        " GROUP BY substr(occurred_on,1,7), category_id, note, amount_cents",
        (since,),
    )
    buckets = {}
    for row in rows:
        key = (row["note"] or "", row["category_id"], int(row["s"] or 0))
        month = row["occurred_on"][:7]
        item = buckets.setdefault(key, {"note": row["note"] or "", "category_id": row["category_id"],
                                        "amount_cents": int(row["s"] or 0), "months": set(), "last": ""})
        item["months"].add(month)
        item["last"] = max(item["last"], row["occurred_on"])
    cats = {int(r["id"]): _category_out(r) for r in db.query("SELECT * FROM spend_categories")}
    items = []
    for key, item in buckets.items():
        if len(item["months"]) < 2:
            continue
        if item["amount_cents"] <= 0:
            continue
        cat = cats.get(int(item["category_id"])) if item["category_id"] is not None else None
        items.append({
            "note": item["note"],
            "category_id": item["category_id"],
            "category_name": cat["name"] if cat else "未分类",
            "color": cat["color"] if cat else "#94a3b8",
            "amount_cents": item["amount_cents"],
            "months": sorted(item["months"]),
            "last_on": item["last"],
        })
    items.sort(key=lambda x: -x["amount_cents"])
    monthly_total = sum(x["amount_cents"] for x in items)
    return {"ok": True, "items": items[:8], "monthly_total_cents": monthly_total}


def export_csv(ctx, request):
    db = _db(ctx)
    month = str(_query(request, "month") or "").strip()
    params = ()
    where = ""
    if MONTH_RE.match(month):
        start, nxt, _ = _month_bounds(month)
        where = " WHERE occurred_on>=? AND occurred_on<?"
        params = (start.isoformat(), nxt.isoformat())
    rows = db.query(f"SELECT * FROM spend_entries{where} ORDER BY occurred_on, id", params)
    cats = {int(r["id"]): _category_out(r) for r in db.query("SELECT * FROM spend_categories")}
    settings = _settings(db)
    lines = ["日期,分类,备注,金额(" + settings["currency"] + "),原币种,原币金额,汇率,消费层级"]
    for row in rows:
        cat = cats.get(int(row["category_id"])) if row["category_id"] is not None else None
        note = (row["note"] or "").replace('"', '""')
        lines.append(",".join([
            row["occurred_on"],
            (cat["name"] if cat else "未分类").replace('"', '""'),
            f'"{note}"' if note else "",
            f"{int(row['amount_cents'] or 0) / 100:.2f}",
            row["currency"] or "",
            (f"{int(row['original_amount_cents']) / 100:.2f}" if row["original_amount_cents"] is not None else ""),
            (f"{float(row['fx_rate']):.6f}" if row["fx_rate"] is not None else ""),
            TIER_LABELS.get(row["tier"] if "tier" in row.keys() else None, "未评"),
        ]))
    name = f"spend-{month}.csv" if month else "spend-all.csv"
    return {"ok": True, "filename": name, "csv": "\ufeff" + "\r\n".join(lines) + "\r\n"}


def get_linked(ctx, request):
    """与资产总览（finance-assets）联动：汇总各身份里资产卡片的账户合计（只读、不写）。"""
    db = _db(ctx)
    rows = db.query("SELECT value FROM app_settings WHERE key LIKE 'canvas:%'")
    instances = set()
    for row in rows:
        try:
            layout = json.loads(row["value"] or "{}")
        except (TypeError, ValueError):
            continue
        for item in (layout.get("instances") or []):
            if isinstance(item, dict) and item.get("type_id") == "identity.finance-assets":
                instances.add(str(item.get("instance_id") or ""))
    total = 0
    accounts = 0
    foreign = 0
    bases = set()
    if instances:
        tables = {r["name"] for r in db.query("SELECT name FROM sqlite_master WHERE type='table'")}
        if "module_data" in tables:
            marks = ",".join("?" for _ in instances)
            for row in db.query(
                f"SELECT data FROM module_data WHERE instance_id IN ({marks})",
                tuple(instances),
            ):
                try:
                    data = json.loads(row["data"] or "{}")
                except (TypeError, ValueError):
                    continue
                base = str(data.get("base") or "CNY").upper()
                bases.add(base)
                for acc in (data.get("accounts") or []):
                    if not isinstance(acc, dict):
                        continue
                    currency = str(acc.get("currency") or base).upper()
                    try:
                        amount = float(acc.get("amount") or 0)
                    except (TypeError, ValueError):
                        amount = 0.0
                    if currency != base:
                        foreign += 1
                        continue
                    total += int(round(amount * 100))
                    accounts += 1
    return {
        "ok": True,
        "assets_cents": total,
        "accounts": accounts,
        "foreign_skipped": foreign,
        "base": sorted(bases)[0] if bases else None,
    }


# ------------------------------------------------------------------ 消费反思
def _reflect_cutoff(today):
    return (date.fromisoformat(today) - timedelta(days=REFLECT_WINDOW_DAYS - 1)).isoformat()


def get_reflection(ctx, request):
    """待反思队列：窗口内（最近 30 天）所有还没评过的支出，逐笔进入，不随机抽。"""
    db = _db(ctx)
    today = _today_str(request)
    cutoff = _reflect_cutoff(today)
    pending_rows = db.query(
        "SELECT * FROM spend_entries WHERE occurred_on>=? AND tier IS NULL"
        " ORDER BY occurred_on DESC, id DESC",
        (cutoff,),
    )
    rated_rows = db.query(
        "SELECT * FROM spend_entries WHERE occurred_on>=? AND tier IS NOT NULL"
        " ORDER BY tier_at DESC, id DESC LIMIT 30",
        (cutoff,),
    )
    return {
        "ok": True,
        "today": today,
        "cutoff": cutoff,
        "pending": [_entry_out(r) for r in pending_rows],
        "pending_count": len(pending_rows),
        "rated_recent": [_entry_out(r) for r in rated_rows],
        "tiers": [{"key": k, "label": label, "hint": hint} for k, label, hint in TIERS],
    }


def answer_reflection(ctx, request):
    """给一笔支出评层级；tier 传空可撤销（回到待反思）。"""
    db = _db(ctx)
    body = _body(request)
    entry_id = _int_param(body.get("entry_id"), "entry_id")
    tier = body.get("tier")
    if tier in (None, "", "null"):
        tier = None
    else:
        tier = str(tier).strip()
        if tier not in TIER_KEYS:
            raise back_host.PluginHttpError(400, "层级只能是 must / comfort / luxury。")
    if not db.query("SELECT id FROM spend_entries WHERE id=?", (entry_id,)):
        raise back_host.PluginHttpError(404, "这笔记录不存在。")
    now = _now_iso()
    with db.connect() as conn:
        conn.execute(
            "UPDATE spend_entries SET tier=?, tier_at=?, updated_at=? WHERE id=?",
            (tier, now if tier else None, now, entry_id),
        )
        conn.commit()
    row = db.query("SELECT * FROM spend_entries WHERE id=?", (entry_id,))[0]
    return {"ok": True, "item": _entry_out(row)}


def get_reflection_stats(ctx, request):
    """月度三层消费占比 + 按分类拆分。"""
    db = _db(ctx)
    month = _month_str(request)
    start, nxt, _ = _month_bounds(month)
    rows = db.query(
        "SELECT e.*, c.name AS cat_name, c.color AS cat_color"
        " FROM spend_entries e LEFT JOIN spend_categories c ON c.id = e.category_id"
        " WHERE e.occurred_on>=? AND e.occurred_on<? ORDER BY e.occurred_on, e.id",
        (start.isoformat(), nxt.isoformat()),
    )
    keys = list(TIER_KEYS) + ["none"]
    bucket = {k: {"cents": 0, "count": 0} for k in keys}
    cats = {}
    total = 0
    for row in rows:
        cents = int(row["amount_cents"] or 0)
        total += cents
        tier = row["tier"] if row["tier"] in TIER_KEYS else "none"
        bucket[tier]["cents"] += cents
        bucket[tier]["count"] += 1
        cid = row["category_id"]
        slot = cats.get(cid)
        if slot is None:
            slot = {
                "category_id": int(cid) if cid is not None else None,
                "name": row["cat_name"] or "未分类",
                "color": row["cat_color"] or "#94a3b8",
                "total_cents": 0,
                "tiers": {k: 0 for k in keys},
            }
            cats[cid] = slot
        slot["total_cents"] += cents
        slot["tiers"][tier] += cents

    def pct(cents):
        return round(cents * 100 / total) if total > 0 else 0

    tiers = [
        {
            "key": k,
            "label": label,
            "hint": hint,
            "cents": bucket[k]["cents"],
            "count": bucket[k]["count"],
            "pct": pct(bucket[k]["cents"]),
        }
        for k, label, hint in TIERS
    ]
    tiers.append({
        "key": "none",
        "label": "未评",
        "hint": "还没做反思",
        "cents": bucket["none"]["cents"],
        "count": bucket["none"]["count"],
        "pct": pct(bucket["none"]["cents"]),
    })
    by_category = sorted(cats.values(), key=lambda item: (-item["total_cents"], item["name"]))
    rated_cents = total - bucket["none"]["cents"]
    return {
        "ok": True,
        "month": month,
        "total_cents": total,
        "rated_cents": rated_cents,
        "unrated_cents": bucket["none"]["cents"],
        "rated_count": sum(bucket[k]["count"] for k in TIER_KEYS),
        "unrated_count": bucket["none"]["count"],
        "tiers": tiers,
        "by_category": by_category,
    }


ROUTE_FUNCS = [
    ("GET", "/v1/state", get_state),
    ("GET", "/v1/entries", list_entries),
    ("POST", "/v1/entries", create_entry),
    ("PATCH", "/v1/entries/{entry_id}", update_entry),
    ("DELETE", "/v1/entries/{entry_id}", delete_entry),
    ("GET", "/v1/categories", list_categories),
    ("POST", "/v1/categories", create_category),
    ("PUT", "/v1/categories/{category_id}", update_category),
    ("DELETE", "/v1/categories/{category_id}", delete_category),
    ("GET", "/v1/budgets", get_budgets),
    ("PUT", "/v1/budgets", put_budgets),
    ("GET", "/v1/settings", get_settings),
    ("PUT", "/v1/settings", put_settings),
    ("GET", "/v1/fx", get_fx),
    ("POST", "/v1/skips", create_skip),
    ("GET", "/v1/tile", get_tile),
    ("GET", "/v1/weekly", get_weekly),
    ("GET", "/v1/goals", list_goals),
    ("POST", "/v1/goals", create_goal),
    ("POST", "/v1/goals/{goal_id}/saving", add_goal_saving),
    ("DELETE", "/v1/goals/{goal_id}", delete_goal),
    ("GET", "/v1/subscriptions", get_subscriptions),
    ("GET", "/v1/export", export_csv),
    ("GET", "/v1/linked", get_linked),
    ("GET", "/v1/reflection", get_reflection),
    ("POST", "/v1/reflection/answer", answer_reflection),
    ("GET", "/v1/reflection/stats", get_reflection_stats),
]


def register(ctx):
    for method, path, handler in ROUTE_FUNCS:
        ctx.route(method, path, handler)
