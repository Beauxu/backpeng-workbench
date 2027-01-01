"""训练（workout）后端：动作库检索 + 训练模板 + 逐组记录 + 有氧 + 统计。

数据全局一份（不按身份隔离）。动作库来自 gym-exercise-guide（Unlicense），
以静态 JSON 随模块打包，离线可用；只把「筛选后的搜索结果」发给浏览器，
1.2MB 的完整库不进前端。
"""
import json
import re
import threading
from datetime import date, datetime, timedelta, timezone
from pathlib import Path

import back_host

DAY_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
LIBRARY_FILE = Path(__file__).with_name("exercises.json")
LIBRARY_LIMIT = 60
_library_lock = threading.Lock()
_library_cache = {"items": None, "by_id": None}


# ------------------------------------------------------------------ 建表
def migrate(ctx, conn):
    # 逐条 execute：executescript 会隐式 COMMIT，破坏 back_host 的 migrate savepoint。
    ddl = """
        CREATE TABLE IF NOT EXISTS workout_templates(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            note TEXT NOT NULL DEFAULT '',
            items_json TEXT NOT NULL DEFAULT '[]',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE TABLE IF NOT EXISTS workout_sessions(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            day TEXT NOT NULL,
            name TEXT NOT NULL DEFAULT '',
            template_id INTEGER,
            duration_min INTEGER NOT NULL DEFAULT 0,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL,
            updated_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_workout_sessions_day ON workout_sessions(day DESC);
        CREATE TABLE IF NOT EXISTS workout_sets(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            session_id INTEGER NOT NULL,
            exercise_id TEXT NOT NULL,
            position INTEGER NOT NULL DEFAULT 1,
            weight REAL,
            reps INTEGER,
            done INTEGER NOT NULL DEFAULT 1,
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_workout_sets_exercise ON workout_sets(exercise_id, id DESC);
        CREATE INDEX IF NOT EXISTS idx_workout_sets_session ON workout_sets(session_id);
        CREATE TABLE IF NOT EXISTS workout_cardio(
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            day TEXT NOT NULL,
            kind TEXT NOT NULL,
            minutes INTEGER NOT NULL DEFAULT 0,
            distance_km REAL,
            note TEXT NOT NULL DEFAULT '',
            created_at TEXT NOT NULL
        );
        CREATE INDEX IF NOT EXISTS idx_workout_cardio_day ON workout_cardio(day DESC);
        CREATE TABLE IF NOT EXISTS workout_draft(
            id INTEGER PRIMARY KEY CHECK(id = 1),
            template_id INTEGER,
            name TEXT NOT NULL DEFAULT '',
            day TEXT NOT NULL,
            started_at TEXT NOT NULL DEFAULT '',
            payload_json TEXT NOT NULL DEFAULT '[]',
            updated_at TEXT NOT NULL
        );
    """
    for stmt in ddl.split(";"):
        if stmt.strip():
            conn.execute(stmt)


# ------------------------------------------------------------------ 小工具
def _now_iso():
    # 精确到微秒：create_session / create_cardio 靠 created_at 回读刚插入的行，
    # 同一秒内连续两次保存会撞时间戳，把组挂到上一次的训练上。
    return datetime.now(timezone.utc).isoformat(timespec="microseconds").replace("+00:00", "Z")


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
    return raw if DAY_RE.match(raw) else date.today().isoformat()


def _library():
    with _library_lock:
        if _library_cache["items"] is None:
            try:
                items = json.loads(LIBRARY_FILE.read_text(encoding="utf-8"))
            except (OSError, ValueError):
                items = []
            _library_cache["items"] = items
            _library_cache["by_id"] = {item["id"]: item for item in items}
        return _library_cache["items"], _library_cache["by_id"]


def _brief(item):
    return {
        "id": item["id"],
        "name": item.get("name") or item["id"],
        "name_en": item.get("name_en", ""),
        "body_part": item.get("body_part", ""),
        "equipment": item.get("equipment", ""),
        "level": item.get("level", ""),
        "primary": item.get("primary") or [],
    }


def _names(by_id, ids):
    return [by_id[i]["name"] if i in by_id else i for i in ids]


def _num(value, field, allow_none=True):
    if value is None or str(value).strip() == "":
        if allow_none:
            return None
        raise back_host.PluginHttpError(400, f"{field}不能为空。")
    try:
        number = float(str(value).strip())
    except ValueError:
        raise back_host.PluginHttpError(400, f"{field}必须是数字。")
    return round(number, 2)


def _int(value, field, low=0, high=10 ** 6):
    if value is None or str(value).strip() == "":
        return None
    try:
        number = int(round(float(str(value).strip())))
    except ValueError:
        raise back_host.PluginHttpError(400, f"{field}必须是整数。")
    if not low <= number <= high:
        raise back_host.PluginHttpError(400, f"{field}要在 {low}~{high} 之间。")
    return number


def _clip(text, limit):
    return str(text or "").strip()[:limit]


def _week_start(day):
    d = date.fromisoformat(day)
    return (d - timedelta(days=d.weekday())).isoformat()


# ------------------------------------------------------------------ 统计
def _stats(db, today):
    week_start = _week_start(today)
    month_start = (date.fromisoformat(today).replace(day=1)).isoformat()
    week_rows = db.query(
        "SELECT COUNT(*) AS n FROM workout_sessions WHERE day >= ?", (week_start,))
    week_count = int(week_rows[0]["n"]) if week_rows else 0
    week_sets = db.query(
        "SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(s.weight,0) * COALESCE(s.reps,0)), 0) AS volume"
        " FROM workout_sets s JOIN workout_sessions w ON w.id = s.session_id"
        " WHERE w.day >= ? AND s.done = 1", (week_start,))
    cardio = db.query(
        "SELECT COALESCE(SUM(minutes),0) AS minutes, COUNT(*) AS n FROM workout_cardio WHERE day >= ?",
        (week_start,))
    month_rows = db.query("SELECT COUNT(*) AS n FROM workout_sessions WHERE day >= ?", (month_start,))
    recent = db.query("SELECT day FROM workout_sessions ORDER BY day DESC LIMIT 1")
    # 连续训练周数：从本周往回数，每周至少 1 次训练才算连续
    days = [row["day"] for row in db.query("SELECT DISTINCT day FROM workout_sessions ORDER BY day DESC LIMIT 400")]
    streak_weeks = 0
    cursor = date.fromisoformat(week_start)
    day_set = set(days)
    for _ in range(60):
        week_days = {(cursor + timedelta(days=offset)).isoformat() for offset in range(7)}
        if day_set & week_days:
            streak_weeks += 1
            cursor -= timedelta(days=7)
        else:
            break
    # 近 28 天各肌群训练组数（用动作库的 body_part 归类）
    _, by_id = _library()
    part_sets = {}
    since = (date.fromisoformat(today) - timedelta(days=27)).isoformat()
    for row in db.query(
        "SELECT s.exercise_id AS eid, COUNT(*) AS n FROM workout_sets s"
        " JOIN workout_sessions w ON w.id = s.session_id"
        " WHERE w.day >= ? AND s.done = 1 GROUP BY s.exercise_id", (since,)):
        item = by_id.get(row["eid"])
        part = item["body_part"] if item else "其他"
        part_sets[part] = part_sets.get(part, 0) + int(row["n"])
    body_parts = sorted(part_sets.items(), key=lambda kv: -kv[1])
    return {
        "week_start": week_start,
        "week_sessions": week_count,
        "week_volume": round(float(week_sets[0]["volume"]) if week_sets else 0, 1),
        "week_sets": int(week_sets[0]["n"]) if week_sets else 0,
        "week_cardio_minutes": int(cardio[0]["minutes"]) if cardio else 0,
        "week_cardio_count": int(cardio[0]["n"]) if cardio else 0,
        "month_sessions": int(month_rows[0]["n"]) if month_rows else 0,
        "total_sessions": int(db.query("SELECT COUNT(*) AS n FROM workout_sessions")[0]["n"]),
        "last_day": recent[0]["day"] if recent else None,
        "streak_weeks": streak_weeks,
        "body_parts": [{"part": part, "sets": count} for part, count in body_parts],
    }


def _session_rows(db, limit=30):
    sessions = db.query("SELECT * FROM workout_sessions ORDER BY day DESC, id DESC LIMIT ?", (limit,))
    _, by_id = _library()
    out = []
    for session in sessions:
        sets = db.query("SELECT * FROM workout_sets WHERE session_id = ? ORDER BY exercise_id, position", (session["id"],))
        grouped = {}
        for row in sets:
            grouped.setdefault(row["exercise_id"], []).append(row)
        items = []
        for exercise_id, rows in grouped.items():
            item = by_id.get(exercise_id)
            # 只统计勾了「完成」的组：没勾的算热身/没做完，不该污染容量
            total_volume = sum(float(r["weight"] or 0) * int(r["reps"] or 0) for r in rows if r["done"])
            items.append({
                "exercise_id": exercise_id,
                "name": item["name"] if item else exercise_id,
                "body_part": item["body_part"] if item else "",
                "sets": [{"weight": r["weight"], "reps": r["reps"], "done": bool(r["done"])} for r in rows],
                "top_weight": max((float(r["weight"]) for r in rows if r["weight"] is not None), default=None),
                "volume": round(total_volume, 1),
            })
        items.sort(key=lambda entry: -entry["volume"])
        out.append({
            "id": session["id"], "day": session["day"], "name": session["name"],
            "duration_min": session["duration_min"], "note": session["note"] or "",
            "template_id": session["template_id"],
            "volume": round(sum(entry["volume"] for entry in items), 1),
            "set_count": sum(len(entry["sets"]) for entry in items),
            "items": items,
        })
    return out


# ------------------------------------------------------------------ 路由
def get_library(ctx, request):
    items, _ = _library()
    keyword = str(_query(request, "q") or "").strip().lower()
    part = str(_query(request, "body_part") or "").strip()
    equipment = str(_query(request, "equipment") or "").strip()
    rows = items
    if part:
        rows = [item for item in rows if item.get("body_part") == part]
    if equipment:
        rows = [item for item in rows if item.get("equipment") == equipment]
    if keyword:
        def hit(item):
            return (keyword in str(item.get("name", "")).lower()
                    or keyword in str(item.get("name_en", "")).lower()
                    or any(keyword in str(muscle).lower() for muscle in (item.get("primary") or [])))
        rows = [item for item in rows if hit(item)]
    total = len(rows)
    try:
        limit = min(max(int(str(_query(request, "limit", str(LIBRARY_LIMIT)))), 1), 200)
    except ValueError:
        limit = LIBRARY_LIMIT
    return {
        "ok": True,
        "total": total,
        "items": [_brief(item) for item in rows[:limit]],
        "facets": {
            "body_part": sorted({item.get("body_part") for item in items if item.get("body_part")}),
            "equipment": sorted({item.get("equipment") for item in items if item.get("equipment")}),
        },
    }


def get_exercise(ctx, request):
    _, by_id = _library()
    exercise_id = str(getattr(request, "params", {}).get("exercise_id") or "").strip()
    item = by_id.get(exercise_id)
    if not item:
        raise back_host.PluginHttpError(404, "动作库里没有这个动作。")
    return {
        "ok": True,
        "item": {
            **_brief(item),
            "type_raw": item.get("type_raw", ""),
            "cues": item.get("cues") or [],
            "mistakes": item.get("mistakes") or [],
            "tip": re.sub(r"<[^>]+>", " ", str(item.get("tip") or ""))[:400],
        },
    }


def get_state(ctx, request):
    db = _db(ctx)
    today = _today(request)
    _, by_id = _library()
    templates = []
    for row in db.query("SELECT * FROM workout_templates ORDER BY id ASC"):
        try:
            items = json.loads(row["items_json"] or "[]")
        except ValueError:
            items = []
        for item in items:
            meta = by_id.get(item.get("exercise_id"))
            item["name"] = meta["name"] if meta else item.get("exercise_id", "")
            item["body_part"] = meta["body_part"] if meta else ""
        templates.append({
            "id": row["id"], "name": row["name"], "note": row["note"] or "",
            "items": items, "count": len(items),
        })
    draft = db.query("SELECT * FROM workout_draft WHERE id = 1")
    draft_out = None
    if draft and json.loads(draft[0]["payload_json"] or "[]"):
        row = draft[0]
        draft_out = {
            "template_id": row["template_id"], "name": row["name"], "day": row["day"],
            "started_at": row["started_at"], "items": json.loads(row["payload_json"] or "[]"),
            "updated_at": row["updated_at"],
        }
    return {
        "ok": True,
        "today": today,
        "templates": templates,
        "sessions": _session_rows(db, 20),
        "cardio": db.query("SELECT * FROM workout_cardio ORDER BY day DESC, id DESC LIMIT 20"),
        "stats": _stats(db, today),
        "draft": draft_out,
        "exercises_total": len(_library()[0]),
    }


def _validate_items(payload, by_id):
    raw_items = payload.get("items")
    if isinstance(raw_items, str):
        try:
            raw_items = json.loads(raw_items)
        except ValueError:
            raw_items = []
    if not isinstance(raw_items, list) or not raw_items:
        raise back_host.PluginHttpError(400, "模板里至少放一个动作。")
    if len(raw_items) > 30:
        raise back_host.PluginHttpError(400, "一次训练别塞超过 30 个动作，练不完也记不清。")
    items = []
    for index, raw in enumerate(raw_items[:30]):
        exercise_id = _clip((raw or {}).get("exercise_id"), 80)
        if not exercise_id:
            raise back_host.PluginHttpError(400, f"第 {index + 1} 个动作缺少动作库 ID。")
        if exercise_id not in by_id:
            raise back_host.PluginHttpError(400, f"动作 {exercise_id} 不在库里。")
        items.append({
            "exercise_id": exercise_id,
            "target_sets": _int((raw or {}).get("target_sets"), "目标组数", 1, 12) or 3,
            "target_reps": _clip((raw or {}).get("target_reps"), 20) or "8-12",
            "note": _clip((raw or {}).get("note"), 120),
        })
    return items


def create_template(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    _, by_id = _library()
    name = _clip(payload.get("name"), 40)
    if not name:
        raise back_host.PluginHttpError(400, "模板要有名字。")
    items = _validate_items(payload, by_id)
    now = _now_iso()
    db.execute(
        "INSERT INTO workout_templates(name, note, items_json, created_at, updated_at) VALUES(?,?,?,?,?)",
        (name, _clip(payload.get("note"), 200), json.dumps(items, ensure_ascii=False), now, now),
    )
    row = db.query("SELECT * FROM workout_templates WHERE name = ? AND created_at = ?", (name, now))
    return {"ok": True, "item": {"id": row[0]["id"] if row else None, "name": name, "items": items, "count": len(items)}}


def update_template(ctx, request):
    db = _db(ctx)
    template_id = getattr(request, "params", {}).get("template_id")
    if not db.query("SELECT id FROM workout_templates WHERE id = ?", (template_id,)):
        raise back_host.PluginHttpError(404, "模板不存在。")
    payload = _body(request)
    _, by_id = _library()
    name = _clip(payload.get("name"), 40) or "未命名模板"
    items = _validate_items(payload, by_id)
    db.execute("UPDATE workout_templates SET name = ?, note = ?, items_json = ?, updated_at = ? WHERE id = ?",
               (name, _clip(payload.get("note"), 200), json.dumps(items, ensure_ascii=False), _now_iso(), template_id))
    return {"ok": True}


def delete_template(ctx, request):
    db = _db(ctx)
    db.execute("DELETE FROM workout_templates WHERE id = ?", (getattr(request, "params", {}).get("template_id"),))
    return {"ok": True}


def _sets_from_payload(payload):
    raw = payload.get("sets")
    if isinstance(raw, str):
        try:
            raw = json.loads(raw)
        except ValueError:
            raw = []
    if not isinstance(raw, list):
        raise back_host.PluginHttpError(400, "组数据格式不对。")
    sets = []
    for index, row in enumerate(raw[:200]):
        row = row or {}
        exercise_id = _clip(row.get("exercise_id"), 80)
        if not exercise_id:
            raise back_host.PluginHttpError(400, f"第 {index + 1} 组缺少动作 ID。")
        weight = _num(row.get("weight"), "重量")
        reps = _int(row.get("reps"), "次数", 0, 500)
        if weight is None and not reps:
            continue
        if weight is not None and not 0 <= weight <= 1000:
            raise back_host.PluginHttpError(400, "重量要在 0~1000kg 之间。")
        sets.append({
            "exercise_id": exercise_id,
            "position": _int(row.get("position"), "组序", 1, 200) or (index + 1),
            "weight": weight,
            "reps": reps,
            "done": 0 if row.get("done") in (0, "0", False, "false") else 1,
        })
    return sets


def create_session(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    today = _today(request)
    day = _clip(payload.get("day"), 10) or today
    if not DAY_RE.match(day):
        raise back_host.PluginHttpError(400, "日期格式要像 2027-01-02。")
    sets = _sets_from_payload(payload)
    if not [row for row in sets if row["done"]]:
        raise back_host.PluginHttpError(400, "一组都没完成，就不用存了。")
    _, by_id = _library()
    name = _clip(payload.get("name"), 40) or "自由训练"
    template_id = _int(payload.get("template_id"), "模板 ID", 1, 10 ** 6)
    duration = _int(payload.get("duration_min"), "时长", 0, 1440) or 0
    now = _now_iso()
    db.execute(
        "INSERT INTO workout_sessions(day, name, template_id, duration_min, note, created_at, updated_at)"
        " VALUES(?,?,?,?,?,?,?)",
        (day, name, template_id, duration, _clip(payload.get("note"), 200), now, now),
    )
    rows = db.query("SELECT id FROM workout_sessions WHERE created_at = ? ORDER BY id DESC LIMIT 1", (now,))
    session_id = int(rows[0]["id"])
    for row in sets:
        db.execute(
            "INSERT INTO workout_sets(session_id, exercise_id, position, weight, reps, done, created_at)"
            " VALUES(?,?,?,?,?,?,?)",
            (session_id, row["exercise_id"], row["position"], row["weight"], row["reps"], row["done"], now),
        )
    db.execute("DELETE FROM workout_draft WHERE id = 1")
    try:
        ctx.emit("workout.session.saved", {
            "day": day, "name": name, "sets": len(sets),
            "exercise_ids": sorted({row["exercise_id"] for row in sets}),
            "volume": round(sum((row["weight"] or 0) * (row["reps"] or 0) for row in sets), 1),
        })
    except Exception:
        pass
    sessions = _session_rows(db, 1)
    return {"ok": True, "item": sessions[0] if sessions else None,
            "unknown": [row["exercise_id"] for row in sets if row["exercise_id"] not in by_id]}


def delete_session(ctx, request):
    db = _db(ctx)
    session_id = getattr(request, "params", {}).get("session_id")
    db.execute("DELETE FROM workout_sets WHERE session_id = ?", (session_id,))
    db.execute("DELETE FROM workout_sessions WHERE id = ?", (session_id,))
    return {"ok": True}


def get_last(ctx, request):
    """每个动作最近一次训练完成的组，用来提示「上次多少」。"""
    db = _db(ctx)
    _, by_id = _library()
    raw = str(_query(request, "ids") or "").strip()
    ids = [part for part in re.split(r"[,\s]+", raw) if part][:60]
    out = {}
    for exercise_id in ids:
        rows = db.query(
            "SELECT s.weight AS weight, s.reps AS reps, w.day AS day, w.id AS session_id"
            " FROM workout_sets s JOIN workout_sessions w ON w.id = s.session_id"
            " WHERE s.exercise_id = ? AND s.done = 1 ORDER BY w.day DESC, s.id DESC LIMIT 12",
            (exercise_id,))
        if not rows:
            continue
        latest_day = rows[0]["day"]
        same = [row for row in rows if row["day"] == latest_day]
        out[exercise_id] = {
            "day": latest_day,
            "sets": [{"weight": row["weight"], "reps": row["reps"]} for row in same],
            "top_weight": max((float(row["weight"]) for row in same if row["weight"] is not None), default=None),
            "total_reps": sum(int(row["reps"] or 0) for row in same),
            "name": by_id[exercise_id]["name"] if exercise_id in by_id else exercise_id,
        }
    return {"ok": True, "items": out}


def put_draft(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    today = _today(request)
    _, by_id = _library()
    raw_items = payload.get("items")
    if isinstance(raw_items, str):
        try:
            raw_items = json.loads(raw_items)
        except ValueError:
            raw_items = []
    items = []
    for row in (raw_items or [])[:30]:
        row = row or {}
        exercise_id = _clip(row.get("exercise_id"), 80)
        if exercise_id not in by_id:
            raise back_host.PluginHttpError(400, f"动作 {exercise_id} 不在库里。")
        sets = []
        for index, set_row in enumerate((row.get("sets") or [])[:40]):
            set_row = set_row or {}
            weight = _num(set_row.get("weight"), "重量")
            reps = _int(set_row.get("reps"), "次数", 0, 500)
            sets.append({
                "position": index + 1,
                "weight": weight,
                "reps": reps,
                "done": 0 if set_row.get("done") in (0, "0", False, "false") else 1,
            })
        items.append({"exercise_id": exercise_id, "name": by_id[exercise_id]["name"], "sets": sets})
    db.execute(
        "INSERT OR REPLACE INTO workout_draft(id, template_id, name, day, started_at, payload_json, updated_at)"
        " VALUES(1,?,?,?,?,?,?)",
        (_int(payload.get("template_id"), "模板 ID", 1, 10 ** 6), _clip(payload.get("name"), 40),
         _clip(payload.get("day"), 10) or today, _clip(payload.get("started_at"), 30),
         json.dumps(items, ensure_ascii=False), _now_iso()),
    )
    return {"ok": True, "count": sum(len(item["sets"]) for item in items)}


def get_draft(ctx, request):
    db = _db(ctx)
    row = db.query("SELECT * FROM workout_draft WHERE id = 1")
    if not row:
        return {"ok": True, "draft": None}
    items = json.loads(row[0]["payload_json"] or "[]")
    if not items:
        return {"ok": True, "draft": None}
    return {"ok": True, "draft": {
        "template_id": row[0]["template_id"], "name": row[0]["name"], "day": row[0]["day"],
        "started_at": row[0]["started_at"], "items": items, "updated_at": row[0]["updated_at"],
    }}


def clear_draft(ctx, request):
    db = _db(ctx)
    db.execute("DELETE FROM workout_draft WHERE id = 1")
    return {"ok": True}


def create_cardio(ctx, request):
    db = _db(ctx)
    payload = _body(request)
    today = _today(request)
    day = _clip(payload.get("day"), 10) or today
    if not DAY_RE.match(day):
        raise back_host.PluginHttpError(400, "日期格式要像 2027-01-02。")
    kind = _clip(payload.get("kind"), 20)
    if not kind:
        raise back_host.PluginHttpError(400, "选一种有氧（快走、跑步、骑车…）。")
    minutes = _int(payload.get("minutes"), "时长", 1, 600)
    distance = _num(payload.get("distance_km"), "距离")
    if not minutes and not distance:
        raise back_host.PluginHttpError(400, "至少填时长或距离。")
    now = _now_iso()
    db.execute(
        "INSERT INTO workout_cardio(day, kind, minutes, distance_km, note, created_at) VALUES(?,?,?,?,?,?)",
        (day, kind, minutes or 0, distance, _clip(payload.get("note"), 120), now),
    )
    try:
        ctx.emit("workout.cardio.saved", {"day": day, "kind": kind, "minutes": minutes or 0})
    except Exception:
        pass
    row = db.query("SELECT * FROM workout_cardio WHERE created_at = ? ORDER BY id DESC LIMIT 1", (now,))
    return {"ok": True, "item": dict(row[0]) if row else None}


def delete_cardio(ctx, request):
    db = _db(ctx)
    db.execute("DELETE FROM workout_cardio WHERE id = ?", (getattr(request, "params", {}).get("cardio_id"),))
    return {"ok": True}


def get_tile(ctx, request):
    db = _db(ctx)
    today = _today(request)
    stats = _stats(db, today)
    last = db.query("SELECT * FROM workout_sessions ORDER BY day DESC, id DESC LIMIT 1")
    return {
        "ok": True,
        "week_sessions": stats["week_sessions"],
        "week_volume": stats["week_volume"],
        "week_sets": stats["week_sets"],
        "week_cardio_minutes": stats["week_cardio_minutes"],
        "streak_weeks": stats["streak_weeks"],
        "last_day": stats["last_day"],
        "last_name": last[0]["name"] if last else None,
        "trained_today": bool(last and last[0]["day"] == today),
        "body_parts": stats["body_parts"][:6],
    }


ROUTE_FUNCS = [
    ("GET", "/v1/library", get_library),
    ("GET", "/v1/exercises/{exercise_id}", get_exercise),
    ("GET", "/v1/state", get_state),
    ("POST", "/v1/templates", create_template),
    ("PUT", "/v1/templates/{template_id}", update_template),
    ("DELETE", "/v1/templates/{template_id}", delete_template),
    ("POST", "/v1/sessions", create_session),
    ("GET", "/v1/sessions", lambda ctx, request: {"ok": True, "items": _session_rows(_db(ctx), 40)}),
    ("DELETE", "/v1/sessions/{session_id}", delete_session),
    ("GET", "/v1/last", get_last),
    ("GET", "/v1/draft", get_draft),
    ("PUT", "/v1/draft", put_draft),
    ("DELETE", "/v1/draft", clear_draft),
    ("POST", "/v1/cardio", create_cardio),
    ("DELETE", "/v1/cardio/{cardio_id}", delete_cardio),
    ("GET", "/v1/tile", get_tile),
]


def register(ctx):
    for method, path, handler in ROUTE_FUNCS:
        ctx.route(method, path, handler)
