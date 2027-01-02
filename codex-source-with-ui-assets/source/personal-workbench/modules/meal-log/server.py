"""饮食（meal-log）后端：按餐记录吃了什么，自动算热量与三大营养素。

设计要点：
- 和身体数据一样，数据全局一份，不按身份隔离；删身份/删卡片都不丢数据。
- 一餐一条 log（day+meal 唯一），一餐里可以有多条食物明细；加餐重复记都并进同一条。
- 营养按「每 100g」存进 `per100`，改克数时按同一份密度重算，自定义食物也不会算歪。
- 食物库 1643 条只在服务端读（`foods.json`，来源见 build_foods.py），前端只拿搜索结果。
"""
import json
import re
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import back_host

FOODS_FILE = Path(__file__).with_name("foods.json")
FOODS_LIMIT = 40
DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MEALS = ("breakfast", "lunch", "dinner", "snack")
MEAL_LABELS = {"breakfast": "早餐", "lunch": "午餐", "dinner": "晚餐", "snack": "加餐"}
MACROS = ("protein", "fat", "carb", "fiber")

# 常见食物的「一手/一碗」份量：录入时点一下就够，不用打字。按名字包含匹配。
PORTIONS = (
    ("米饭", (("一碗", 150), ("半碗", 75), ("大碗", 250))),
    ("粥", (("一碗", 300), ("小碗", 200))),
    ("馒头", (("一个", 100), ("半个", 50))),
    ("面包", (("一片", 35), ("两个", 70))),
    ("花卷", (("一个", 80),)),
    ("包子", (("一个", 100),)),
    ("饺子", (("十个", 200), ("六个", 120))),
    ("面条", (("一碗", 250),)),
    ("挂面", (("一人份", 100),)),
    ("燕麦", (("一份", 40),)),
    ("鸡蛋", (("一个", 50), ("两个", 100))),
    ("纯牛奶", (("一盒", 250), ("一杯", 200))),
    ("酸奶", (("一杯", 150), ("一盒", 100))),
    ("奶酪", (("一片", 20),)),
    ("苹果", (("一个", 200),)),
    ("香蕉", (("一根", 120),)),
    ("橙", (("一个", 200),)),
    ("梨", (("一个", 220),)),
    ("葡萄", (("一串", 150),)),
    ("鸡胸脯肉", (("一块", 120), ("半块", 60))),
    ("牛肉", (("一份", 100),)),
    ("猪肉", (("一份", 100),)),
    ("鱼", (("一份", 120),)),
    ("虾", (("一份", 100),)),
    ("豆腐", (("一块", 150), ("半块", 75))),
    ("红薯", (("一个", 200),)),
    ("土豆", (("一个", 150),)),
    ("玉米", (("一根", 200),)),
    ("生菜", (("一份", 100),)),
    ("西兰花", (("一份", 150),)),
    ("坚果", (("一小把", 25),)),
    ("花生", (("一小把", 25),)),
)

# 空搜索时先给用户看的常备主食（按名字包含匹配）
STAPLES = ("米饭", "馒头", "鸡蛋", "纯牛奶", "酸奶", "苹果", "香蕉", "鸡胸脯肉",
           "燕麦", "红薯", "土豆", "面条", "豆腐", "西兰花", "坚果", "牛肉")

_lock = threading.Lock()
_cache = {"items": None, "by_id": None, "cats": None}


def migrate(ctx, conn):
    # 逐条 execute：executescript 会隐式 COMMIT，把 back_host 的 migrate savepoint 干掉。
    ddl = """
        CREATE TABLE IF NOT EXISTS meal_logs(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            day TEXT NOT NULL,
            meal TEXT NOT NULL,
            note TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL,
            UNIQUE(day, meal)
        );
        CREATE INDEX IF NOT EXISTS idx_meal_logs_day ON meal_logs(day DESC);
        CREATE TABLE IF NOT EXISTS meal_items(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            log_id INTEGER NOT NULL,
            food_id TEXT,
            custom_id INTEGER,
            name TEXT NOT NULL,
            grams REAL NOT NULL,
            kcal REAL NOT NULL,
            protein REAL,
            fat REAL,
            carb REAL,
            fiber REAL,
            per100 TEXT NOT NULL,
            source TEXT NOT NULL DEFAULT 'library',
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_meal_items_log ON meal_items(log_id);
        CREATE INDEX IF NOT EXISTS idx_meal_items_day ON meal_items(created_at);
        CREATE TABLE IF NOT EXISTS meal_foods_custom(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL UNIQUE,
            per100 TEXT NOT NULL,
            created_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS meal_settings(
            id INTEGER PRIMARY KEY CHECK(id = 1),
            target_kcal REAL,
            target_protein REAL,
            target_carb REAL,
            target_fat REAL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
    """
    for stmt in ddl.split(";"):
        if stmt.strip():
            conn.execute(stmt)
    now = _now_iso()
    conn.execute(
        "INSERT OR IGNORE INTO meal_settings(id, created_at, updated_at) VALUES(1, ?, ?)",
        (now, now),
    )


# ------------------------------------------------------------------ 小工具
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


def _today(request):
    raw = str(_query(request, "today") or "").strip()
    if DAY_RE.match(raw):
        return raw
    return date.today().isoformat()


def _day(value, label="日期"):
    day = str(value or "").strip()
    if not DAY_RE.match(day):
        raise back_host.PluginHttpError(400, f"{label}格式要像 2027-01-02。")
    try:
        date.fromisoformat(day)
    except ValueError:
        raise back_host.PluginHttpError(400, f"{label}不是有效日期。")
    return day


def _meal(value):
    meal = str(value or "").strip().lower()
    if meal not in MEALS:
        raise back_host.PluginHttpError(400, "餐次只能是早餐/午餐/晚餐/加餐。")
    return meal


def _grams(value):
    try:
        grams = round(float(str(value).strip()), 1)
    except (TypeError, ValueError):
        raise back_host.PluginHttpError(400, "重量要填数字（克）。")
    if grams <= 0:
        raise back_host.PluginHttpError(400, "重量要大于 0 克。")
    if grams > 5000:
        raise back_host.PluginHttpError(400, "单条明细最多记 5000 克，分开记吧。")
    return grams


def _round(value, digits=1):
    if value is None:
        return None
    return round(float(value), digits)


def _per100(payload, fallback=None):
    raw = payload.get("per100")
    if raw is None and fallback is not None:
        return dict(fallback)
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            raw = {}
    if not isinstance(raw, dict):
        raw = {}
    out = {}
    kcal = raw.get("kcal", payload.get("kcal"))
    if kcal is None or str(kcal).strip() == "":
        raise back_host.PluginHttpError(400, "要填每 100g 的热量（大卡）。")
    try:
        kcal = float(kcal)
    except ValueError:
        raise back_host.PluginHttpError(400, "每 100g 热量必须是数字。")
    if not 0 < kcal <= 900:
        raise back_host.PluginHttpError(400, "每 100g 热量要在 0~900 大卡之间。")
    out["kcal"] = round(kcal, 1)
    for key in MACROS:
        val = raw.get(key, payload.get(key))
        if val is None or str(val).strip() == "":
            out[key] = 0.0
            continue
        try:
            number = float(val)
        except ValueError:
            raise back_host.PluginHttpError(400, f"每 100g {key} 必须是数字。")
        if not 0 <= number <= 100:
            raise back_host.PluginHttpError(400, f"每 100g {key} 要在 0~100 克之间。")
        out[key] = round(number, 1)
    return out


def _compute(per100, grams):
    ratio = grams / 100.0
    return {
        "kcal": round(per100["kcal"] * ratio, 1),
        "protein": round(per100["protein"] * ratio, 1),
        "fat": round(per100["fat"] * ratio, 1),
        "carb": round(per100["carb"] * ratio, 1),
        "fiber": round(per100["fiber"] * ratio, 1),
    }


def _foods():
    with _lock:
        if _cache["items"] is None:
            try:
                items = json.loads(FOODS_FILE.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                items = []
            _cache["items"] = items
            _cache["by_id"] = {item["id"]: item for item in items}
            _cache["cats"] = sorted({item["cat"] for item in items})
        return _cache["items"], _cache["by_id"], _cache["cats"]


def _portions(name, cat=""):
    """按名字给常见份量；单字关键词只认开头，免得「橙」命中「橙汁」这类误伤。"""
    out = []
    if cat == "油脂":
        out += [{"label": "一勺", "grams": 10}, {"label": "半勺", "grams": 5}]
    for keyword, pairs in PORTIONS:
        if pairs and not isinstance(pairs[0], tuple):
            pairs = (pairs,)  # 少写一个逗号的 ("一个", 100) 也别炸
        hit = name.startswith(keyword) if len(keyword) <= 1 else keyword in name
        if hit:
            out.extend({"label": label, "grams": grams} for label, grams in pairs)
    return out[:4]


def _custom_by_id(db, custom_id):
    rows = db.query("SELECT * FROM meal_foods_custom WHERE id = ?", (custom_id,))
    if not rows:
        raise back_host.PluginHttpError(404, "这个自定义食物不存在了。")
    row = dict(rows[0])
    per100 = json.loads(row["per100"] or "{}")
    return {"id": f"custom:{row['id']}", "name": row["name"], "cat": "自定义",
            "sub": "自己记的", "per100": per100, **per100}


def _usage(db, days=60):
    """最近用过哪些食物（次数 + 上次克数），用来把常吃的排前面。"""
    since = (date.today() - timedelta(days=days)).isoformat()
    rows = db.query(
        "SELECT food_id, custom_id, name, source, COUNT(*) AS times, MAX(id) AS last_id"
        " FROM meal_items WHERE created_at >= ? GROUP BY source, COALESCE(food_id, ''), COALESCE(custom_id, ''), name",
        (since,),
    )
    out = {}
    for row in rows:
        key = row["food_id"] or (f"custom:{row['custom_id']}" if row["custom_id"] else f"name:{row['name']}")
        out[key] = {"times": row["times"], "last_id": row["last_id"], "name": row["name"]}
    return out


# ------------------------------------------------------------------ 读
def _items_of(db, log_ids):
    if not log_ids:
        return {}
    marks = ", ".join(["?"] * len(log_ids))
    rows = db.query(f"SELECT * FROM meal_items WHERE log_id IN ({marks}) ORDER BY id ASC", tuple(log_ids))
    grouped = {}
    for row in rows:
        item = _item_out(dict(row))
        grouped.setdefault(row["log_id"], []).append(item)
    return grouped


def _item_out(row):
    per100 = {}
    try:
        per100 = json.loads(row.get("per100") or "{}")
    except ValueError:
        per100 = {}
    return {
        "id": row["id"], "log_id": row["log_id"], "name": row["name"],
        "grams": _round(row["grams"], 1), "kcal": _round(row["kcal"], 1),
        "protein": _round(row["protein"], 1), "fat": _round(row["fat"], 1),
        "carb": _round(row["carb"], 1), "fiber": _round(row["fiber"], 1),
        "food_id": row.get("food_id"), "custom_id": row.get("custom_id"),
        "source": row.get("source") or "library", "per100": per100,
    }


def _sum(items):
    totals = {"kcal": 0.0, "protein": 0.0, "fat": 0.0, "carb": 0.0, "fiber": 0.0, "count": len(items)}
    for item in items:
        for key in ("kcal", "protein", "fat", "carb", "fiber"):
            totals[key] += float(item.get(key) or 0)
    for key in ("kcal", "protein", "fat", "carb", "fiber"):
        totals[key] = round(totals[key], 1)
    return totals


def _settings(db):
    rows = db.query("SELECT * FROM meal_settings WHERE id = 1")
    if not rows:
        now = _now_iso()
        db.execute("INSERT INTO meal_settings(id, created_at, updated_at) VALUES(1, ?, ?)", (now, now))
        rows = db.query("SELECT * FROM meal_settings WHERE id = 1")
    row = dict(rows[0])
    return {key: _round(row.get(key), 0) if key == "target_kcal" else _round(row.get(key), 1)
            for key in ("target_kcal", "target_protein", "target_carb", "target_fat")}


def _day_logs(db, day):
    rows = db.query(
        "SELECT * FROM meal_logs WHERE day = ? ORDER BY CASE meal WHEN 'breakfast' THEN 0"
        " WHEN 'lunch' THEN 1 WHEN 'dinner' THEN 2 ELSE 3 END, id ASC",
        (day,),
    )
    logs = [dict(row) for row in rows]
    grouped = _items_of(db, [log["id"] for log in logs])
    out = []
    for log in logs:
        items = grouped.get(log["id"], [])
        out.append({"id": log["id"], "day": log["day"], "meal": log["meal"],
                    "meal_label": MEAL_LABELS.get(log["meal"], log["meal"]),
                    "note": log.get("note") or "", "items": items, "totals": _sum(items)})
    return out


def _day_totals(db, days=30):
    since = (date.today() - timedelta(days=days - 1)).isoformat()
    rows = db.query(
        "SELECT l.day AS day, COALESCE(SUM(i.kcal),0) AS kcal, COALESCE(SUM(i.protein),0) AS protein,"
        " COALESCE(SUM(i.carb),0) AS carb, COALESCE(SUM(i.fat),0) AS fat, COUNT(i.id) AS items"
        " FROM meal_logs l LEFT JOIN meal_items i ON i.log_id = l.id WHERE l.day >= ?"
        " GROUP BY l.day ORDER BY l.day DESC",
        (since,),
    )
    return [{"day": row["day"], "kcal": round(float(row["kcal"]), 1),
             "protein": round(float(row["protein"]), 1), "carb": round(float(row["carb"]), 1),
             "fat": round(float(row["fat"]), 1), "items": int(row["items"])} for row in rows]


def _streak(days_with_logs, today):
    if not days_with_logs:
        return 0
    cursor = date.fromisoformat(today)
    if cursor.isoformat() not in days_with_logs:
        cursor -= timedelta(days=1)
        if cursor.isoformat() not in days_with_logs:
            return 0
    streak = 0
    while cursor.isoformat() in days_with_logs:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def get_state(ctx, request):
    db = _db(ctx)
    today = _today(request)
    try:
        days = min(max(int(str(_query(request, "days", "14"))), 3), 60)
    except ValueError:
        days = 14
    logs = _day_logs(db, today)
    settings = _settings(db)
    totals = _sum([item for log in logs for item in log["items"]])
    history = _day_totals(db, days)
    logged_days = {row["day"] for row in history}
    recent7 = [row for row in history if row["items"] > 0][:7]
    avg7 = round(sum(row["kcal"] for row in recent7) / len(recent7), 1) if recent7 else None
    target = settings.get("target_kcal")
    return {
        "ok": True,
        "today": today,
        "days": days,
        "meals": [{"key": key, "label": MEAL_LABELS[key]} for key in MEALS],
        "settings": settings,
        "logs": logs,
        "totals": {**totals, "remaining": (round(target - totals["kcal"], 1) if target else None)},
        "history": history,
        "streak_days": _streak(logged_days, today),
        "avg_kcal_7": avg7,
        "top_foods": _top_foods(db),
        "categories": _foods()[2],
    }


def _top_foods(db, limit=10):
    since = (date.today() - timedelta(days=45)).isoformat()
    rows = db.query(
        "SELECT name, COALESCE(food_id,'') AS food_id, COALESCE(custom_id,0) AS custom_id,"
        " MAX(per100) AS per100, COUNT(*) AS times, MAX(grams) AS grams, MAX(id) AS last_id"
        " FROM meal_items WHERE created_at >= ?"
        " GROUP BY source, food_id, custom_id, name ORDER BY times DESC, last_id DESC LIMIT ?",
        (since, limit),
    )
    out = []
    for row in rows:
        try:
            per100 = json.loads(row["per100"] or "{}")
        except ValueError:
            per100 = {}
        if not per100.get("kcal"):
            continue
        out.append({
            "key": f"{row['food_id']}|{row['custom_id']}|{row['name']}",
            "name": row["name"], "food_id": row["food_id"] or None,
            "custom_id": row["custom_id"] or None,
            "grams": _round(row["grams"], 0), "times": int(row["times"]),
            "per100": per100, "kcal": _round(per100["kcal"] * float(row["grams"] or 0) / 100.0, 0),
            "portions": _portions(row["name"]),
        })
    return out


def get_day(ctx, request):
    db = _db(ctx)
    day = _day(_query(request, "date") or _today(request), "日期")
    logs = _day_logs(db, day)
    totals = _sum([item for log in logs for item in log["items"]])
    return {"ok": True, "day": day, "logs": logs, "totals": totals}


def get_tile(ctx, request):
    db = _db(ctx)
    today = _today(request)
    logs = _day_logs(db, today)
    totals = _sum([item for log in logs for item in log["items"]])
    settings = _settings(db)
    history = _day_totals(db, 7)
    logged = [row for row in history if row["items"] > 0]
    return {
        "ok": True,
        "logged_today": totals["count"] > 0,
        "meals_today": len([log for log in logs if log["items"]]),
        "kcal": totals["kcal"],
        "protein": totals["protein"],
        "carb": totals["carb"],
        "fat": totals["fat"],
        "target_kcal": settings.get("target_kcal"),
        "remaining": (round(settings["target_kcal"] - totals["kcal"], 1) if settings.get("target_kcal") else None),
        "avg_kcal_7": round(sum(row["kcal"] for row in logged) / len(logged), 1) if logged else None,
        "days_logged_7": len(logged),
        "streak_days": _streak({row["day"] for row in _day_totals(db, 30)}, today),
    }


# ------------------------------------------------------------------ 写
def save_log(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    day = _day(payload.get("day") or _today(request), "日期")
    meal = _meal(payload.get("meal"))
    note = str(payload.get("note") or "").strip()[:200]
    now = _now_iso()
    existing = db.query("SELECT * FROM meal_logs WHERE day = ? AND meal = ?", (day, meal))
    if existing:
        log_id = existing[0]["id"]
        if note:
            db.execute("UPDATE meal_logs SET note = ?, updated_at = ? WHERE id = ?", (note, now, log_id))
        action = "updated"
    else:
        db.execute(
            "INSERT INTO meal_logs(day, meal, note, created_at, updated_at) VALUES(?,?,?,?,?)",
            (day, meal, note or None, now, now),
        )
        log_id = db.query("SELECT id FROM meal_logs WHERE day = ? AND meal = ?", (day, meal))[0]["id"]
        action = "created"
    _emit(ctx, "meal.entry.saved", {"day": day, "meal": meal, "log_id": log_id})
    return {"ok": True, "action": action, "logs": _day_logs(db, day), "log_id": log_id,
            "totals": _sum([item for log in _day_logs(db, day) for item in log["items"]])}


def update_log(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    log_id = request.params.get("log_id")
    row = db.query("SELECT * FROM meal_logs WHERE id = ?", (log_id,))
    if not row:
        raise back_host.PluginHttpError(404, "这一餐不在了。")
    log = dict(row[0])
    note = str(payload.get("note") if "note" in payload else log.get("note") or "").strip()[:200]
    meal = _meal(payload.get("meal")) if payload.get("meal") else log["meal"]
    conflict = db.query("SELECT id FROM meal_logs WHERE day = ? AND meal = ? AND id <> ?", (log["day"], meal, log_id))
    if conflict:
        raise back_host.PluginHttpError(409, "这一天已经有这一餐了。")
    db.execute("UPDATE meal_logs SET meal = ?, note = ?, updated_at = ? WHERE id = ?",
               (meal, note or None, _now_iso(), log_id))
    return {"ok": True, "logs": _day_logs(db, log["day"])}


def delete_log(ctx, request):
    db = _db(ctx)
    log_id = request.params.get("log_id")
    row = db.query("SELECT * FROM meal_logs WHERE id = ?", (log_id,))
    if not row:
        return {"ok": True}
    day = row[0]["day"]
    db.execute("DELETE FROM meal_items WHERE log_id = ?", (log_id,))
    db.execute("DELETE FROM meal_logs WHERE id = ?", (log_id,))
    _emit(ctx, "meal.entry.deleted", {"day": day, "log_id": log_id})
    return {"ok": True, "logs": _day_logs(db, day)}


def clone_log(ctx, request):
    """把某一餐原样搬到另一天（吃Repeat 早餐最省事的用法）。"""
    db = _db(ctx)
    payload = _body(request)
    log_id = request.params.get("log_id")
    row = db.query("SELECT * FROM meal_logs WHERE id = ?", (log_id,))
    if not row:
        raise back_host.PluginHttpError(404, "这一餐不在了。")
    source = dict(row[0])
    day = _day(payload.get("day") or _today(request), "目标日期")
    if day == source["day"]:
        raise back_host.PluginHttpError(400, "目标日期就是这一天，已经在这餐里了。")
    items = db.query("SELECT * FROM meal_items WHERE log_id = ? ORDER BY id ASC", (log_id,))
    if not items:
        raise back_host.PluginHttpError(400, "这一餐还没有明细，没什么可搬的。")
    now = _now_iso()
    target = db.query("SELECT id FROM meal_logs WHERE day = ? AND meal = ?", (day, source["meal"]))
    if target:
        new_log_id = target[0]["id"]
    else:
        db.execute("INSERT INTO meal_logs(day, meal, note, created_at, updated_at) VALUES(?,?,?,?,?)",
                   (day, source["meal"], source.get("note"), now, now))
        new_log_id = db.query("SELECT id FROM meal_logs WHERE day = ? AND meal = ?",
                             (day, source["meal"]))[0]["id"]
    for item in items:
        db.execute(
            "INSERT INTO meal_items(log_id, food_id, custom_id, name, grams, kcal, protein, fat, carb,"
            " fiber, per100, source, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
            (new_log_id, item["food_id"], item["custom_id"], item["name"], item["grams"], item["kcal"],
             item["protein"], item["fat"], item["carb"], item["fiber"], item["per100"],
             item["source"], now),
        )
    _emit(ctx, "meal.entry.saved", {"day": day, "meal": source["meal"], "log_id": new_log_id, "cloned": True})
    return {"ok": True, "logs": _day_logs(db, day), "log_id": new_log_id}


def add_item(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    log_id = payload.get("log_id")
    row = db.query("SELECT * FROM meal_logs WHERE id = ?", (log_id,))
    if not row:
        raise back_host.PluginHttpError(404, "先选/建一餐再加食物。")
    log = dict(row[0])
    grams = _grams(payload.get("grams"))
    name = None
    food_id = None
    custom_id = None
    per100 = None
    source = "library"
    _, by_id, _cats = _foods()
    raw_food = str(payload.get("food_id") or "").strip()
    if raw_food.startswith("custom:"):
        food = _custom_by_id(db, int(raw_food.split(":", 1)[1]))
        custom_id = int(raw_food.split(":", 1)[1])
        name, per100, source = food["name"], food["per100"], "custom"
    elif raw_food and raw_food in by_id:
        food = by_id[raw_food]
        name, food_id = food["name"], food["id"]
        per100 = {key: float(food.get(key) or 0) for key in ("kcal",) + MACROS}
        if payload.get("grams") is None:
            raise back_host.PluginHttpError(400, "要填重量（克）。")
    elif raw_food:
        raise back_host.PluginHttpError(404, "食物库里没有这个东西。")
    else:
        name = str(payload.get("name") or "").strip()[:40]
        if not name:
            raise back_host.PluginHttpError(400, "要写食物名。")
        per100 = _per100(payload)
        source = "custom"
    if source == "custom" and not custom_id:
        custom_id = _remember_custom(db, name, per100)
    values = _compute(per100, grams)
    now = _now_iso()
    db.execute(
        "INSERT INTO meal_items(log_id, food_id, custom_id, name, grams, kcal, protein, fat, carb, fiber,"
        " per100, source, created_at) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)",
        (log_id, food_id, custom_id, name, grams, values["kcal"], values["protein"], values["fat"],
         values["carb"], values["fiber"], json.dumps(per100, ensure_ascii=False), source, now),
    )
    item = db.query("SELECT * FROM meal_items WHERE log_id = ? ORDER BY id DESC LIMIT 1", (log_id,))[0]
    db.execute("UPDATE meal_logs SET updated_at = ? WHERE id = ?", (now, log_id))
    _emit(ctx, "meal.entry.saved", {"day": log["day"], "meal": log["meal"], "kcal": values["kcal"]})
    return {"ok": True, "item": _item_out(dict(item)), "logs": _day_logs(db, log["day"]),
            "totals": _sum([i for lg in _day_logs(db, log["day"]) for i in lg["items"]])}


def _remember_custom(db, name, per100):
    """同名自定义食物只存一份，返回它的 id 好让明细直接复用。"""
    now = _now_iso()
    db.execute(
        "INSERT OR IGNORE INTO meal_foods_custom(name, per100, created_at) VALUES(?,?,?)",
        (name, json.dumps(per100, ensure_ascii=False), now),
    )
    row = db.query("SELECT id FROM meal_foods_custom WHERE name = ?", (name,))
    return row[0]["id"] if row else None


def update_item(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    item_id = request.params.get("item_id")
    row = db.query("SELECT * FROM meal_items WHERE id = ?", (item_id,))
    if not row:
        raise back_host.PluginHttpError(404, "这条明细不在了。")
    item = dict(row[0])
    try:
        per100 = json.loads(item["per100"] or "{}")
    except ValueError:
        per100 = {}
    if not per100.get("kcal"):
        raise back_host.PluginHttpError(400, "这条明细缺每 100g 营养，删掉重记吧。")
    grams = _grams(payload.get("grams")) if payload.get("grams") is not None else float(item["grams"])
    values = _compute(per100, grams)
    name = str(payload["name"]).strip()[:40] if payload.get("name") else item["name"]
    db.execute(
        "UPDATE meal_items SET grams = ?, kcal = ?, protein = ?, fat = ?, carb = ?, fiber = ?, name = ?"
        " WHERE id = ?",
        (grams, values["kcal"], values["protein"], values["fat"], values["carb"], values["fiber"],
         name, item_id),
    )
    day = db.query("SELECT day FROM meal_logs WHERE id = ?", (item["log_id"],))
    out = {"ok": True, "item": _item_out(dict(db.query("SELECT * FROM meal_items WHERE id = ?", (item_id,))[0]))}
    if day:
        out["logs"] = _day_logs(db, day[0]["day"])
        out["totals"] = _sum([i for lg in out["logs"] for i in lg["items"]])
    return out


def delete_item(ctx, request):
    db = _db(ctx)
    item_id = request.params.get("item_id")
    row = db.query("SELECT log_id FROM meal_items WHERE id = ?", (item_id,))
    if not row:
        return {"ok": True}
    log_id = row[0]["log_id"]
    db.execute("DELETE FROM meal_items WHERE id = ?", (item_id,))
    day = db.query("SELECT day FROM meal_logs WHERE id = ?", (log_id,))
    _emit(ctx, "meal.entry.deleted", {"day": day[0]["day"] if day else None, "item_id": item_id})
    out = {"ok": True}
    if day:
        out["logs"] = _day_logs(db, day[0]["day"])
        out["totals"] = _sum([i for lg in out["logs"] for i in lg["items"]])
    return out


def put_settings(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    values = {}
    limits = {"target_kcal": (500, 8000), "target_protein": (0, 400), "target_carb": (0, 800), "target_fat": (0, 400)}
    for key, (low, high) in limits.items():
        raw = payload.get(key)
        if key not in payload:
            continue
        if raw is None or str(raw).strip() == "":
            values[key] = None
            continue
        try:
            number = float(str(raw).strip())
        except ValueError:
            raise back_host.PluginHttpError(400, f"{key} 要填数字。")
        if not low <= number <= high:
            raise back_host.PluginHttpError(400, f"{key} 要在 {low}~{high} 之间。")
        values[key] = round(number, 1)
    if values:
        sets = ", ".join(f"{key} = ?" for key in values)
        db.execute(f"UPDATE meal_settings SET {sets}, updated_at = ? WHERE id = 1",
                   tuple(values.values()) + (_now_iso(),))
    return {"ok": True, "settings": _settings(db)}


# ------------------------------------------------------------------ 食物库
def get_foods(ctx, request):
    items, _by_id, cats = _foods()
    keyword = str(_query(request, "q") or "").strip().lower()
    cat = str(_query(request, "cat") or "").strip()
    db = _db(ctx)
    usage = _usage(db)
    try:
        limit = min(max(int(str(_query(request, "limit", str(FOODS_LIMIT)))), 1), 120)
    except ValueError:
        limit = FOODS_LIMIT
    rows = [item for item in items if not cat or item["cat"] == cat]
    custom_rows = [dict(row) for row in db.query(
        "SELECT * FROM meal_foods_custom ORDER BY id DESC LIMIT 200")]
    customs = []
    for row in custom_rows:
        per100 = json.loads(row["per100"] or "{}")
        customs.append({"id": f"custom:{row['id']}", "name": row["name"], "cat": "自定义",
                        "sub": "自己记的", "rep": 0, "kcal": per100.get("kcal", 0),
                        "protein": per100.get("protein", 0), "fat": per100.get("fat", 0),
                        "carb": per100.get("carb", 0), "fiber": per100.get("fiber", 0),
                        "edible": 100})
    pool = rows + ([c for c in customs if not cat or cat == "自定义"])
    if keyword:
        def rank(item):
            name = str(item.get("name", "")).lower()
            full = str(item.get("full", "")).lower()
            sub = str(item.get("sub", "")).lower()
            if name == keyword:
                return 0
            if name.startswith(keyword):
                return 1
            if keyword in name:
                return 2
            if keyword in full:
                return 3
            if keyword in sub:
                return 4
            return 9
        pool = [item for item in pool if rank(item) < 9]
        pool.sort(key=lambda item: (rank(item), -usage.get(item["id"], {}).get("times", 0),
                                    -int(item.get("rep") or 0), item["name"]))
    else:
        staples = {name: index for index, name in enumerate(STAPLES)}
        pool.sort(key=lambda item: (-usage.get(item["id"], {}).get("times", 0),
                                    min((staples[name] for name in staples
                                         if name in item["name"]), default=len(staples) + 1),
                                    -int(item.get("rep") or 0), item["name"]))
    return {
        "ok": True,
        "total": len(pool),
        "items": [_food_out(item, usage) for item in pool[:limit]],
        "categories": cats + ["自定义"],
        "used_only": [entry for entry in _top_foods(db, 12)],
    }


def _food_out(item, usage):
    hit = usage.get(item["id"], {})
    grams = 100
    return {
        "id": item["id"], "name": item["name"], "cat": item["cat"], "sub": item.get("sub", ""),
        "kcal": item.get("kcal"), "protein": item.get("protein"), "fat": item.get("fat"),
        "carb": item.get("carb"), "fiber": item.get("fiber", 0), "edible": item.get("edible", 100),
        "portions": _portions(item["name"], item.get("cat", "")), "used": int(hit.get("times") or 0),
        "default_grams": grams,
    }


def add_custom_food(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    name = str(payload.get("name") or "").strip()[:40]
    if not name:
        raise back_host.PluginHttpError(400, "要写食物名。")
    per100 = _per100(payload)
    now = _now_iso()
    db.execute("INSERT OR IGNORE INTO meal_foods_custom(name, per100, created_at) VALUES(?,?,?)",
               (name, json.dumps(per100, ensure_ascii=False), now))
    row = db.query("SELECT * FROM meal_foods_custom WHERE name = ?", (name,))[0]
    return {"ok": True, "item": _food_out({"id": f"custom:{row['id']}", "name": name, "cat": "自定义",
                                          "sub": "自己记的", "rep": 0, "edible": 100, **per100}, {})}


def delete_custom_food(ctx, request):
    db = _db(ctx)
    food_id = request.params.get("food_id")
    db.execute("DELETE FROM meal_foods_custom WHERE id = ?", (food_id,))
    return {"ok": True}


ROUTE_FUNCS = [
    ("GET", "/v1/state", get_state),
    ("GET", "/v1/day", get_day),
    ("GET", "/v1/tile", get_tile),
    ("GET", "/v1/foods", get_foods),
    ("POST", "/v1/foods/custom", add_custom_food),
    ("DELETE", "/v1/foods/custom/{food_id}", delete_custom_food),
    ("POST", "/v1/logs", save_log),
    ("PUT", "/v1/logs/{log_id}", update_log),
    ("DELETE", "/v1/logs/{log_id}", delete_log),
    ("POST", "/v1/logs/{log_id}/clone", clone_log),
    ("POST", "/v1/items", add_item),
    ("PUT", "/v1/items/{item_id}", update_item),
    ("DELETE", "/v1/items/{item_id}", delete_item),
    ("PUT", "/v1/settings", put_settings),
]


def _emit(ctx, name, payload):
    try:
        ctx.emit(name, payload)
    except Exception:
        pass


def register(ctx):
    for method, path, handler in ROUTE_FUNCS:
        ctx.route(method, path, handler)
