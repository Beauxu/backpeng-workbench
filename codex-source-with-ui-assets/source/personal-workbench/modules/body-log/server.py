"""身体数据（body-log）后端：晨起体重 + 体脂 / 围度，全局一份数据。

设计要点：
- 数据不按身份隔离（和花销管家一样），任何身份下的卡片读写同一份。
- 一天一条记录（day 唯一），重复提交同一天的数据视为修改。
- 体重趋势看「7 日均值」而不是某一天，单日数字会被水和盐骗。
"""
import json
import re
from datetime import date, datetime, timedelta, timezone

import back_host

DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
MEASURE_FIELDS = ("weight", "body_fat", "muscle", "waist", "hip", "chest", "arm", "thigh")
MEASURE_LABELS = {
    "weight": "体重", "body_fat": "体脂率", "muscle": "肌肉量",
    "waist": "腰围", "hip": "臀围", "chest": "胸围", "arm": "臂围", "thigh": "大腿围",
}
UNIT_BY_FIELD = {
    "weight": "kg", "muscle": "kg", "body_fat": "%",
    "waist": "cm", "hip": "cm", "chest": "cm", "arm": "cm", "thigh": "cm",
}


def migrate(ctx, conn):
    # 用 execute 逐条建表：executescript 会隐式 COMMIT，把 back_host 的 migrate savepoint 干掉。
    ddl = """
        CREATE TABLE IF NOT EXISTS body_entries(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            day TEXT NOT NULL UNIQUE,
            weight REAL,
            body_fat REAL,
            muscle REAL,
            waist REAL,
            hip REAL,
            chest REAL,
            arm REAL,
            thigh REAL,
            note TEXT,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_body_entries_day ON body_entries(day DESC);
        CREATE TABLE IF NOT EXISTS body_settings(
            id INTEGER PRIMARY KEY CHECK(id = 1),
            target_weight REAL,
            target_date TEXT,
            height_cm REAL,
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
    """
    for stmt in ddl.split(";"):
        if stmt.strip():
            conn.execute(stmt)
    now = _now_iso()
    conn.execute(
        "INSERT OR IGNORE INTO body_settings(id, created_at, updated_at) VALUES(1, ?, ?)",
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


def _num(value, field, allow_none=True):
    """把用户输入转成 float；空值按 allow_none 决定报错还是 None。"""
    if value is None or str(value).strip() == "":
        if allow_none:
            return None
        raise back_host.PluginHttpError(400, f"{MEASURE_LABELS[field]}不能为空。")
    try:
        number = float(str(value).strip())
    except ValueError:
        raise back_host.PluginHttpError(400, f"{MEASURE_LABELS[field]}必须是数字。")
    limits = {"weight": (20, 400), "body_fat": (2, 70), "muscle": (5, 90),
              "waist": (30, 250), "hip": (30, 250), "chest": (30, 250),
              "arm": (10, 100), "thigh": (15, 150)}
    low, high = limits[field]
    if not low <= number <= high:
        raise back_host.PluginHttpError(400, f"{MEASURE_LABELS[field]}要在 {low}~{high} 之间。")
    return round(number, 2)


def _round(value, digits=2):
    if value is None:
        return None
    return round(float(value), digits)


def _avg(values):
    values = [v for v in values if v is not None]
    if not values:
        return None
    return round(sum(values) / len(values), 2)


def _entries(db, since=None, until=None):
    sql = "SELECT * FROM body_entries"
    where, args = [], []
    if since:
        where.append("day >= ?")
        args.append(since)
    if until:
        where.append("day <= ?")
        args.append(until)
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY day ASC"
    return [dict(row) for row in db.query(sql, args)]


def _settings(db):
    rows = db.query("SELECT * FROM body_settings WHERE id = 1")
    if not rows:
        now = _now_iso()
        db.execute("INSERT INTO body_settings(id, created_at, updated_at) VALUES(1, ?, ?)", (now, now))
        rows = db.query("SELECT * FROM body_settings WHERE id = 1")
    row = rows[0]
    return {
        "target_weight": _round(row["target_weight"]),
        "target_date": row["target_date"],
        "height_cm": _round(row["height_cm"], 1),
    }


def _streak_days(entries, today):
    """从今天（或昨天）往回数，连续有记录的天数。"""
    days = {entry["day"] for entry in entries}
    if not days:
        return 0
    cursor = date.fromisoformat(today)
    if cursor.isoformat() not in days:
        cursor -= timedelta(days=1)
        if cursor.isoformat() not in days:
            return 0
    streak = 0
    while cursor.isoformat() in days:
        streak += 1
        cursor -= timedelta(days=1)
    return streak


def _window_avg(entries, field, end_day, days):
    start = (date.fromisoformat(end_day) - timedelta(days=days - 1)).isoformat()
    return _avg([e[field] for e in entries if start <= e["day"] <= end_day and e[field] is not None])


def _stats(entries, settings, today):
    weight_entries = [e for e in entries if e["weight"] is not None]
    latest = entries[-1] if entries else None
    stats = {
        "entry_count": len(entries),
        "weight_count": len(weight_entries),
        "first_weight": _round(weight_entries[0]["weight"]) if weight_entries else None,
        "latest_weight": _round(latest["weight"]) if latest and latest["weight"] is not None else None,
        "latest_day": latest["day"] if latest else None,
        "avg7": None, "avg30": None, "week_change": None, "month_change": None,
        "lost_total": None, "to_target": None, "streak_days": 0,
        "weekly_rate": None, "weeks_to_target": None, "bmi": None, "bmi_label": None,
        "projected_date": None,
    }
    stats["streak_days"] = _streak_days(entries, today)
    if not weight_entries:
        return stats
    anchor = latest["day"]
    stats["avg7"] = _window_avg(entries, "weight", anchor, 7)
    stats["avg30"] = _window_avg(entries, "weight", anchor, 30)
    prev_week_end = (date.fromisoformat(anchor) - timedelta(days=7)).isoformat()
    prev7 = _window_avg(entries, "weight", prev_week_end, 7)
    if stats["avg7"] is not None and prev7 is not None:
        stats["week_change"] = round(stats["avg7"] - prev7, 2)
    prev_month_end = (date.fromisoformat(anchor) - timedelta(days=30)).isoformat()
    prev30 = _window_avg(entries, "weight", prev_month_end, 30)
    if stats["avg30"] is not None and prev30 is not None:
        stats["month_change"] = round(stats["avg30"] - prev30, 2)
    stats["lost_total"] = round(weight_entries[0]["weight"] - latest["weight"], 2)

    # 近 28 天的移动速率（kg/周），只在确实下降时给预计完成日期
    early = _window_avg(entries, "weight", (date.fromisoformat(anchor) - timedelta(days=28)).isoformat(), 28)
    if stats["avg30"] is not None and early is not None:
        rate = round((stats["avg30"] - early) / 4, 3)
        stats["weekly_rate"] = rate
        target = settings.get("target_weight")
        if target is not None and rate < -0.005:
            gap = (stats["avg7"] if stats["avg7"] is not None else latest["weight"]) - target
            if gap > 0:
                weeks = int(round(gap / abs(rate)))
                stats["weeks_to_target"] = weeks
                stats["projected_date"] = (date.fromisoformat(anchor) + timedelta(weeks=weeks)).isoformat()
    target = settings.get("target_weight")
    shown = stats["avg7"] if stats["avg7"] is not None else stats["latest_weight"]
    if target is not None and shown is not None:
        stats["to_target"] = round(shown - target, 2)
    height = settings.get("height_cm")
    if height and shown:
        bmi = round(shown / ((height / 100) ** 2), 1)
        stats["bmi"] = bmi
        if bmi < 18.5:
            stats["bmi_label"] = "偏瘦"
        elif bmi < 24:
            stats["bmi_label"] = "正常"
        elif bmi < 28:
            stats["bmi_label"] = "超重"
        else:
            stats["bmi_label"] = "肥胖"
    return stats


def _entry_out(entry):
    out = {"id": entry["id"], "day": entry["day"], "note": entry.get("note") or ""}
    for field in MEASURE_FIELDS:
        out[field] = _round(entry.get(field))
    return out


# ------------------------------------------------------------------ 路由
def get_state(ctx, request):
    db = _db(ctx)
    today = _today(request)
    try:
        days = int(str(_query(request, "days", "90")))
    except ValueError:
        days = 90
    days = min(max(days, 7), 730)
    since = (date.fromisoformat(today) - timedelta(days=days - 1)).isoformat()
    all_entries = _entries(db)
    settings = _settings(db)
    chart = [e for e in all_entries if e["day"] >= since]
    recent = list(reversed(all_entries))[:40]
    return {
        "ok": True,
        "today": today,
        "days": days,
        "since": since,
        "settings": settings,
        "stats": _stats(all_entries, settings, today),
        "chart": [
            {
                "day": e["day"],
                "weight": _round(e["weight"]),
                "body_fat": _round(e["body_fat"]),
            }
            for e in chart
        ],
        "entries": [_entry_out(e) for e in recent],
        "fields": [
            {"key": key, "label": MEASURE_LABELS[key], "unit": UNIT_BY_FIELD[key]}
            for key in MEASURE_FIELDS
        ],
    }


def save_entry(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    day = str(payload.get("day") or "").strip()
    if not DAY_RE.match(day):
        raise back_host.PluginHttpError(400, "日期格式要像 2027-01-02。")
    values = {field: _num(payload.get(field), field) for field in MEASURE_FIELDS}
    if all(value is None for value in values.values()):
        raise back_host.PluginHttpError(400, "至少填一项数据（体重是最有用的那个）。")
    note = str(payload.get("note") or "").strip()[:200]
    now = _now_iso()
    existing = db.query("SELECT id FROM body_entries WHERE day = ?", (day,))
    if existing:
        sets = ", ".join(f"{field} = ?" for field in MEASURE_FIELDS)
        db.execute(
            f"UPDATE body_entries SET {sets}, note = ?, updated_at = ? WHERE id = ?",
            tuple(values[field] for field in MEASURE_FIELDS) + (note, now, existing[0]["id"]),
        )
        action = "updated"
    else:
        cols = ", ".join(("day",) + MEASURE_FIELDS)
        marks = ", ".join(["?"] * (len(MEASURE_FIELDS) + 1))
        db.execute(
            f"INSERT INTO body_entries({cols}, note, created_at, updated_at)"
            f" VALUES({marks}, ?, ?, ?)",
            (day,) + tuple(values[field] for field in MEASURE_FIELDS) + (note, now, now),
        )
        action = "created"
    # db 服务每次调用都是独立连接，last_insert_rowid() 不可靠；day 唯一，按 day 回读。
    entry = db.query("SELECT * FROM body_entries WHERE day = ?", (day,))[0]
    try:
        ctx.emit("body.entry.saved", {"day": day, "weight": values["weight"]})
    except Exception:
        pass
    return {"ok": True, "action": action, "item": _entry_out(dict(entry))}


def delete_entry(ctx, request):
    db = _db(ctx)
    entry_id = getattr(request, "params", {}).get("entry_id")
    db.execute("DELETE FROM body_entries WHERE id = ?", (entry_id,))
    return {"ok": True}


def put_settings(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    target = _num(payload.get("target_weight"), "weight", allow_none=True)
    height = None
    raw_height = payload.get("height_cm")
    if raw_height is None or str(raw_height).strip() == "":
        height = None
    else:
        try:
            height = round(float(str(raw_height).strip()), 1)
        except ValueError:
            raise back_host.PluginHttpError(400, "身高必须是数字（厘米）。")
        if not 80 <= height <= 250:
            raise back_host.PluginHttpError(400, "身高要在 80~250cm 之间。")
    raw_date = str(payload.get("target_date") or "").strip()
    if raw_date and not DAY_RE.match(raw_date):
        raise back_host.PluginHttpError(400, "目标日期格式要像 2027-06-30。")
    db.execute(
        "UPDATE body_settings SET target_weight = ?, target_date = ?, height_cm = ?, updated_at = ?"
        " WHERE id = 1",
        (target, raw_date or None, height, _now_iso()),
    )
    today = _today(request)
    settings = _settings(db)
    stats = _stats(_entries(db), settings, today)
    return {"ok": True, "settings": settings, "stats": stats}


def get_tile(ctx, request):
    """给「健康总览」砖块用的最小汇总（也方便以后别处引用）。"""
    db = _db(ctx)
    today = _today(request)
    all_entries = _entries(db)
    settings = _settings(db)
    stats = _stats(all_entries, settings, today)
    latest = all_entries[-1] if all_entries else None
    return {
        "ok": True,
        "logged_today": bool(latest and latest["day"] == today),
        "latest_day": stats["latest_day"],
        "latest_weight": stats["latest_weight"],
        "avg7": stats["avg7"],
        "week_change": stats["week_change"],
        "to_target": stats["to_target"],
        "target_weight": settings["target_weight"],
        "target_date": settings["target_date"],
        "streak_days": stats["streak_days"],
        "projected_date": stats["projected_date"],
    }


ROUTE_FUNCS = [
    ("GET", "/v1/state", get_state),
    ("POST", "/v1/entries", save_entry),
    ("DELETE", "/v1/entries/{entry_id}", delete_entry),
    ("PUT", "/v1/settings", put_settings),
    ("GET", "/v1/tile", get_tile),
]


def register(ctx):
    for method, path, handler in ROUTE_FUNCS:
        ctx.route(method, path, handler)
