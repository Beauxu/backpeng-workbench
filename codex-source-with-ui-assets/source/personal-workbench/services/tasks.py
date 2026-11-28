"""Task read/write logic shared by the UI routes and the capability handlers.

Before this module existed the two callers each had their own copy: the UI
rejected titles longer than 120 chars, the agent did not; the UI never wrote a
`task.deleted` event, the agent did. Everything user-visible about a task now
lives here.
"""
from __future__ import annotations

import json
import math
from datetime import date, datetime, time as dtime, timedelta, timezone

from control import events
from services import clock

TITLE_MAX = 120
DEFAULT_LIMIT = 50
LIMIT_MAX = 200
COLUMNS = "id,identity_id,title,due_at,done,created_at,updated_at,repeat_kind,repeat_config,start_day"
EDITABLE = ("title", "due_at", "done", "identity_id", "repeat_kind")
REPEAT_KINDS = ("none", "daily", "workday", "shift", "weekly", "interval")
REPEAT_LABELS = {"none": "不重复", "daily": "每天", "workday": "每个工作日", "shift": "按排班", "weekly": "每周指定", "interval": "按间隔"}
# interval 的分钟数上下限：低于 5 分钟提醒没有意义，高于一天就不是"间隔"了
INTERVAL_MIN_MINUTES = 5
INTERVAL_MAX_MINUTES = 1440
# 窗口跨度上限：超过一个月就不是"一段时间内提醒"了
INTERVAL_MAX_SPAN_DAYS = 30


def utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def clean_title(value) -> str:
    title = str(value if value is not None else "").strip()
    if not title:
        raise ValueError("Task title is required.")
    if len(title) > TITLE_MAX:
        raise ValueError(f"Task title must be 1–{TITLE_MAX} characters.")
    return title


def clean_due_at(value) -> str:
    due_at = str(value if value is not None else "").strip()
    if due_at:
        try:
            datetime.fromisoformat(due_at)
        except ValueError:
            raise ValueError("Enter a valid date and time.") from None
    return due_at


def _parse_interval_point(value, fallback_day=None):
    """解析 interval 窗口端点：本地 "YYYY-MM-DDTHH:MM"；兼容旧的裸 "HH:MM"。

    返回 naive 本地 datetime（时区由调用方用 _to_local 补），坏值返回 None。
    """
    text = str(value or "").strip()
    if not text:
        return None
    parts = text.split(":")
    if len(parts) == 2 and all(part.isdigit() for part in parts):
        # 旧配置只存了时刻：锚到当天，跨天由 interval_window 顺延
        try:
            return datetime.combine(fallback_day or clock.today(), dtime(int(parts[0]), int(parts[1])))
        except ValueError:
            return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    if parsed.tzinfo is not None:
        parsed = parsed.astimezone(clock.TZ) if clock.TZ else parsed.astimezone()
        parsed = parsed.replace(tzinfo=None)
    return parsed.replace(second=0, microsecond=0)


def _clean_interval_point(value):
    point = _parse_interval_point(value)
    if point is None:
        raise ValueError("Pick both the start and the end of the interval window.")
    return point


def _clean_interval_minutes(value) -> int:
    """minutes 必须是 5..1440 的整数；JS 传来的 20.0 这类整值 float 放行。"""
    if isinstance(value, bool):
        value = None
    elif isinstance(value, float) and value.is_integer():
        value = int(value)
    elif isinstance(value, str) and value.strip().isdigit():
        value = int(value.strip())
    if not isinstance(value, int) or not (INTERVAL_MIN_MINUTES <= value <= INTERVAL_MAX_MINUTES):
        raise ValueError(
            f"Interval minutes must be an integer {INTERVAL_MIN_MINUTES}–{INTERVAL_MAX_MINUTES}."
        )
    return value


def clean_interval_config(config) -> str:
    """interval 的 repeat_config：{"minutes": 20, "start": "2026-11-27T09:00", "end": "2026-11-27T18:00"}。

    开始/结束是本地时间（前端 datetime-local），必须成对给出、结束晚于开始，
    跨度不超过 INTERVAL_MAX_SPAN_DAYS 天。提醒只发生在窗口内、窗口过后自动停。
    """
    if isinstance(config, str):
        try:
            config = json.loads(config or "{}")
        except ValueError:
            config = None
    if not isinstance(config, dict):
        raise ValueError("Interval config must be an object.")
    minutes = _clean_interval_minutes(config.get("minutes"))
    start = _clean_interval_point(config.get("start"))
    end = _clean_interval_point(config.get("end"))
    if end <= start:
        raise ValueError("Interval end must be later than start.")
    if end - start > timedelta(days=INTERVAL_MAX_SPAN_DAYS):
        raise ValueError(f"Interval window must be at most {INTERVAL_MAX_SPAN_DAYS} days.")
    return json.dumps(
        {"minutes": minutes, "start": start.isoformat(timespec="minutes"), "end": end.isoformat(timespec="minutes")},
        ensure_ascii=False,
    )


def clean_repeat(kind, config=None) -> tuple[str, str]:
    """返回 (kind, config_json)。weekly 保存星期几；interval 保存分钟与窗口。"""
    kind = str(kind or "none").strip().lower()
    if kind not in REPEAT_KINDS:
        raise ValueError("Unsupported repeat rule.")
    if kind == "interval":
        return kind, clean_interval_config(config)
    if kind != "weekly":
        return kind, "{}"
    days = config
    if isinstance(days, str):
        try:
            days = json.loads(days or "[]")
        except ValueError:
            days = []
    if isinstance(days, dict):
        days = days.get("weekdays") or []
    try:
        weekdays = sorted({int(item) for item in (days or [])})
    except (TypeError, ValueError):
        raise ValueError("Weekdays must be numbers 1-7.") from None
    if not weekdays or any(day < 1 or day > 7 for day in weekdays):
        raise ValueError("Pick at least one weekday.")
    return kind, json.dumps({"weekdays": weekdays}, ensure_ascii=False)


def repeat_config_dict(task: dict) -> dict:
    try:
        data = json.loads(task.get("repeat_config") or "{}")
    except (TypeError, ValueError):
        data = {}
    return data if isinstance(data, dict) else {}


def is_repeating(task: dict) -> bool:
    return (task.get("repeat_kind") or "none") != "none"


def repeats_on(task: dict, day: date, workday: bool = True) -> bool:
    """这条任务在某天是否该做。普通任务恒为真，由调用方决定要不要问。

    ``workday`` 是「按身份排班算出来这天算不算工作日」——只有 ``shift``
    （按排班）用它；``workday`` （每个工作日）固定认周一到周五，不读日历。
    """

    kind = task.get("repeat_kind") or "none"
    if kind == "none":
        return True
    start = str(task.get("start_day") or "")[:10]
    if start and day.isoformat() < start:
        return False
    if kind in ("daily", "interval"):
        # interval 的节奏由 start/end 窗口决定，按天粒度一律出现，
        # 提醒是否该发由 due_reminder 按窗口判断
        return True
    if kind == "workday":
        return day.isoweekday() <= 5
    if kind == "shift":
        return bool(workday)
    if kind == "weekly":
        return day.isoweekday() in (repeat_config_dict(task).get("weekdays") or [])
    return False


def missed_day(task: dict, today: date, marked, workday_for, lookback: int = 7) -> str:
    """最近一个该做却没勾的日子（不含今天），用来提示补登。"""
    for offset in range(1, lookback + 1):
        day = clock.shift_day(today, -offset)
        if not repeats_on(task, day, workday_for(day)):
            continue
        if day.isoformat() not in marked:
            return day.isoformat()
    return ""

def _to_local(value) -> datetime | None:
    """把 ISO 串/datetime 统一成本地时区 aware datetime；naive 视为本地时间。

    提醒相关的时间比较全部走 clock 口径：库里可能混着 UTC('Z') 与本地串，
    直接拿字符串比会差 8 小时。
    """
    if value is None:
        return None
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return None
        try:
            value = datetime.fromisoformat(text.replace("Z", "+00:00"))
        except ValueError:
            return None
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is None:
        return value.replace(tzinfo=clock.TZ) if clock.TZ else value.astimezone()
    return value.astimezone(clock.TZ) if clock.TZ else value.astimezone()


def interval_window(task: dict) -> tuple[datetime | None, datetime | None]:
    """interval 任务的提醒窗口（本地 aware datetime）；配置无效返回 (None, None)。"""
    cfg = repeat_config_dict(task)
    start = _parse_interval_point(cfg.get("start"))
    end = _parse_interval_point(cfg.get("end"))
    if start is None or end is None:
        return None, None
    if end <= start:
        # 旧配置只存了时刻（如 22:00–02:00），结束落在次日
        end += timedelta(days=1)
    start_local, end_local = _to_local(start), _to_local(end)
    if start_local is None or end_local is None:
        return None, None
    return start_local, end_local


def interval_minutes(task: dict) -> int:
    """interval 任务的间隔分钟数；配置无效返回 0（调用方视为不提醒）。"""
    try:
        minutes = int(repeat_config_dict(task).get("minutes"))
    except (TypeError, ValueError):
        return 0
    return minutes if minutes >= 1 else 0


def _interval_quiet(task: dict) -> bool:
    """这条 interval 任务当前是否不该再提醒：行 done、当天勾了 done 或标了 skip。"""
    if task.get("done") or task.get("effective_done"):
        return True
    return (task.get("today_state") or "") in ("done", "skip")


def mark_reminded(conn, task_id: int, when) -> None:
    """记下 interval 任务本次提醒时间（本地 ISO 串）。

    对 tasks 的写操作统一走服务层（契约测试禁止 server.py 直写 task SQL）；
    提醒不是用户编辑，不动 updated_at、不记 task.updated 事件。
    """
    if isinstance(when, datetime):
        when = when.isoformat()
    conn.execute("UPDATE tasks SET last_reminded_at=? WHERE id=?", (str(when), int(task_id)))


def due_reminder(task: dict, now_local: datetime, last_reminded_at=None) -> datetime | None:
    """interval 任务此刻该不该提醒；该提醒返回本次提醒时间点，否则 None。

    条件：kind=interval、未勾完成、本地时间在 [start, end] 窗口内、
    距 last_reminded_at >= minutes（从未提醒过视为到期）。
    窗口是用户设的绝对时间段（可跨天）；窗口没开始、或已结束，都不提醒。
    """
    if (task.get("repeat_kind") or "none") != "interval":
        return None
    if _interval_quiet(task):
        return None
    minutes = interval_minutes(task)
    if minutes <= 0:
        return None
    now = _to_local(now_local)
    if now is None:
        return None
    start, end = interval_window(task)
    if start is None or now < start or now > end:
        return None
    last = _to_local(last_reminded_at if last_reminded_at is not None else task.get("last_reminded_at"))
    if last is not None and now - last < timedelta(minutes=minutes):
        return None
    return now


def next_reminder_time(task: dict, now_local=None, last_reminded_at=None) -> str | None:
    """interval 任务下次提醒时间（本地 ISO 串）；非 interval、窗口已过返回 None。

    窗口没开始 -> start；窗口内 -> max(现在, 上次+minutes)，若超过 end 则 None。
    """
    if (task.get("repeat_kind") or "none") != "interval":
        return None
    minutes = interval_minutes(task)
    if minutes <= 0:
        return None
    now = _to_local(now_local) or _to_local(clock.now())
    if now is None:
        return None
    start, end = interval_window(task)
    if start is None:
        return None
    if _interval_quiet(task):
        return None
    if now < start:
        return start.isoformat(timespec="minutes")
    if now > end:
        return None
    last = _to_local(last_reminded_at if last_reminded_at is not None else task.get("last_reminded_at"))
    candidate = now if last is None else max(now, last + timedelta(minutes=minutes))
    if candidate > end:
        return None
    return candidate.isoformat(timespec="minutes")


def resolve_identity(conn, identity_id) -> int:
    """Validate that the identity exists; raises LookupError when it does not."""
    try:
        identity_id = int(identity_id)
    except (TypeError, ValueError):
        raise ValueError("Choose an identity.") from None
    if not conn.execute("SELECT 1 FROM identities WHERE id=?", (identity_id,)).fetchone():
        raise LookupError("Identity not found.")
    return identity_id


def default_identity(conn) -> int:
    """The identity the user most recently filed a task under, else the first one.

    Picking "first identity" alone dumped AI-created tasks into 学习者 while the
    human was working in 工作者.
    """
    row = conn.execute(
        "SELECT identity_id FROM tasks ORDER BY created_at DESC, id DESC LIMIT 1"
    ).fetchone()
    if row is None:
        row = conn.execute("SELECT id AS identity_id FROM identities ORDER BY id LIMIT 1").fetchone()
    if row is None:
        raise LookupError("No identity exists yet.")
    return int(row["identity_id"])


def get(conn, task_id: int) -> dict | None:
    row = conn.execute(f"SELECT {COLUMNS} FROM tasks WHERE id=?", (int(task_id),)).fetchone()
    return dict(row) if row else None


def list_tasks(conn, *, identity_id=None, done=None, limit=DEFAULT_LIMIT):
    """Filtered listing for agents: newest-first inside a due-date bucket."""
    clauses, params = [], []
    if identity_id:
        clauses.append("identity_id = ?")
        params.append(int(identity_id))
    if done is not None:
        clauses.append("done = ?")
        params.append(1 if done else 0)
    where = (" WHERE " + " AND ".join(clauses)) if clauses else ""
    limit = max(1, min(int(limit or DEFAULT_LIMIT), LIMIT_MAX))
    rows = conn.execute(
        f"SELECT {COLUMNS} FROM tasks{where} "
        # A freshly created task with no due date used to sort last and fall
        # outside the LIMIT window.
        "ORDER BY done, (due_at = ''), due_at, id DESC LIMIT ?",
        (*params, limit),
    ).fetchall()
    total = conn.execute(f"SELECT COUNT(*) FROM tasks{where}", tuple(params)).fetchone()[0]
    return [dict(row) for row in rows], int(total)


def create(conn, *, identity_id, title, due_at="", repeat_kind="none", repeat_config=None,
           start_day=None, source="ui", actor="owner", ts=None) -> dict:
    identity_id = resolve_identity(conn, identity_id)
    title = clean_title(title)
    due_at = clean_due_at(due_at)
    repeat_kind, repeat_config = clean_repeat(repeat_kind, repeat_config)
    if repeat_kind != "none":
        # 重复任务没有单一截止日，免得两条时间轴互相打架
        due_at = ""
    start_day = str(start_day or "").strip()[:10]
    if repeat_kind != "none" and not start_day:
        start_day = clock.day_str()
    if start_day:
        try:
            clock.parse_day(start_day)
        except ValueError:
            raise ValueError("Invalid start day.") from None
    now = ts or utc_now()
    cur = conn.execute(
        "INSERT INTO tasks(identity_id,title,due_at,done,created_at,updated_at,"
        "repeat_kind,repeat_config,start_day) VALUES(?,?,?,0,?,?,?,?,?)",
        (identity_id, title, due_at, now, now, repeat_kind, repeat_config, start_day),
    )
    task = get(conn, cur.lastrowid)
    events.record(
        conn,
        events.KIND_TASK_CREATED,
        ts=now,
        entity="task",
        entity_id=task["id"],
        source=source,
        actor=actor,
        payload={"title": task["title"], "identity_id": task["identity_id"],
                 "due_at": task["due_at"], "repeat_kind": task["repeat_kind"]},
    )
    return task


def update(conn, task_id: int, changes: dict, *, source="ui", actor="owner", ts=None) -> dict:
    """Apply an edit. Returns {"task", "before", "changed"}.

    `before` carries only the fields that changed, which is exactly what the
    undo path needs to restore them.
    """
    before = get(conn, task_id)
    if before is None:
        raise LookupError("Task not found.")

    clean: dict = {}
    if changes.get("title") is not None:
        clean["title"] = clean_title(changes["title"])
    if changes.get("due_at") is not None:
        clean["due_at"] = clean_due_at(changes["due_at"])
    if changes.get("done") is not None:
        clean["done"] = 1 if changes["done"] else 0
    # Moving a task between identities. Validated here so the UI can offer a
    # one-click "move to identity" action from the task row.
    if changes.get("identity_id") is not None:
        clean["identity_id"] = resolve_identity(conn, changes["identity_id"])
    # 切换重复规则：weekly 需要星期几；切成重复后清空截止日与完成态，
    # 因为"完成"改成按天记录，模板行本身不再代表某一次。
    if changes.get("repeat_kind") is not None:
        kind, cfg = clean_repeat(changes["repeat_kind"], changes.get("repeat_config"))
        clean["repeat_kind"] = kind
        clean["repeat_config"] = cfg
        if kind != "none":
            clean["due_at"] = ""
            clean["done"] = 0
            if not str(before.get("start_day") or "").strip():
                clean["start_day"] = clock.day_str()
    elif changes.get("repeat_config") is not None and (before.get("repeat_kind") or "none") == "interval":
        # interval 允许只调分钟/窗口而不换规则；weekly 的配置仍随 repeat_kind 一起改
        clean["repeat_config"] = clean_interval_config(changes["repeat_config"])
    if not clean:
        raise ValueError("No editable fields supplied.")

    now = ts or utc_now()
    assignments = ",".join(f"{key}=?" for key in clean)
    conn.execute(
        f"UPDATE tasks SET {assignments}, updated_at=? WHERE id=?",
        (*clean.values(), now, task_id),
    )
    changed = sorted(clean)
    events.record(
        conn,
        events.KIND_TASK_UPDATED,
        ts=now,
        entity="task",
        entity_id=int(task_id),
        source=source,
        actor=actor,
        payload={"changed": changed, "after": dict(clean)},
    )
    return {
        "task": get(conn, task_id),
        "changed": changed,
        "before": {key: before[key] for key in changed},
    }


def delete(conn, task_id: int, *, source="ui", actor="owner", ts=None) -> dict:
    task = get(conn, task_id)
    if task is None:
        raise LookupError("Task not found.")
    conn.execute("DELETE FROM tasks WHERE id=?", (int(task_id),))
    events.record(
        conn,
        events.KIND_TASK_DELETED,
        ts=ts or utc_now(),
        entity="task",
        entity_id=int(task_id),
        source=source,
        actor=actor,
        payload={"title": task.get("title")},
    )
    return task


def annotate_today(conn, tasks, today: date | None = None, workday_for=None, now_local=None) -> list[dict]:
    """给每条任务补上"今天该不该做、今天勾没勾、有没有漏登"。

    `workday_for(day)` 由调用方提供（按身份查排班）；缺省视为工作日。
    `now_local` 只用于 interval 任务的下次提醒时间；缺省取 clock.now()。
    """
    today = today or clock.today()
    now_local = _to_local(now_local) or _to_local(clock.now())
    since = clock.shift_day(today, -(HABIT_WINDOW + 1)).isoformat()
    marks: dict[int, dict[str, str]] = {}
    for row in conn.execute(
        "SELECT task_id, day, state FROM task_day_state WHERE day>=?", (since,)
    ):
        marks.setdefault(int(row["task_id"]), {})[row["day"]] = row["state"]

    def workday(day):
        return True if workday_for is None else bool(workday_for(day))

    today_key = today.isoformat()
    for task in tasks:
        task["is_repeat"] = is_repeating(task)
        task_id = int(task["id"])
        if not task["is_repeat"]:
            task["applies_today"] = True
            task["today_state"] = ""
            task["effective_done"] = bool(task["done"])
            task["missed_day"] = ""
            task["habit_candidate"] = False
            task["habit_stats"] = None
            continue
        mine = marks.get(task_id, {})
        task["applies_today"] = repeats_on(task, today, workday(today))
        task["today_state"] = mine.get(today_key, "")
        task["effective_done"] = task["today_state"] == "done"
        task["missed_day"] = "" if task["effective_done"] else missed_day(task, today, set(mine), workday)
        stats = habit_stats(task, today, mine, workday)
        task["habit_stats"] = stats
        task["habit_candidate"] = bool(stats["candidate"])
        # interval 任务补下次提醒时间（本地 ISO），供 UI 显示"下次提醒 HH:MM"；
        # 放在最后是因为它依赖上面算好的 today_state / effective_done
        if (task.get("repeat_kind") or "none") == "interval":
            task["next_reminder_at"] = next_reminder_time(task, now_local) or ""
    return tasks


def set_day_state(conn, task_id: int, day, state: str, *, source="ui", actor="owner", ts=None) -> dict:
    """重复任务按天勾选：done / skip 写入，其它值视为撤销当天记录。"""
    task = get(conn, task_id)
    if task is None:
        raise LookupError("Task not found.")
    if not is_repeating(task):
        raise ValueError("Only repeating tasks track per-day state.")
    try:
        day_key = clock.parse_day(day).isoformat() if day else clock.day_str()
    except ValueError:
        raise ValueError("Invalid day.") from None
    now = ts or utc_now()
    if state in ("done", "skip"):
        conn.execute(
            "INSERT INTO task_day_state(task_id,day,state,at) VALUES(?,?,?,?) "
            "ON CONFLICT(task_id,day) DO UPDATE SET state=excluded.state, at=excluded.at",
            (int(task_id), day_key, state, now),
        )
    else:
        conn.execute("DELETE FROM task_day_state WHERE task_id=? AND day=?", (int(task_id), day_key))
    events.record(
        conn,
        events.KIND_TASK_UPDATED,
        ts=now,
        entity="task",
        entity_id=int(task_id),
        source=source,
        actor=actor,
        payload={"changed": ["day_state"], "day": day_key, "state": state},
    )
    return {"task": get(conn, task_id), "day": day_key, "state": state}


def defer(conn, task_id: int, *, day=None, source="ui", actor="owner", ts=None) -> dict:
    """把逾期任务顺延到指定日期（默认今天）。只改 due_at，不新建条目。"""
    task = get(conn, task_id)
    if task is None:
        raise LookupError("Task not found.")
    if is_repeating(task):
        raise ValueError("Repeating tasks use day state instead of due dates.")
    if task["done"]:
        raise ValueError("Completed tasks cannot be deferred.")
    try:
        target = clock.parse_day(day).isoformat() if day else clock.day_str()
    except ValueError:
        raise ValueError("Invalid day.") from None
    due = str(task.get("due_at") or "")
    # 保留原时间部分，只换日期
    suffix = due[10:] if len(due) > 10 else ""
    return update(conn, task_id, {"due_at": target + suffix}, source=source, actor=actor, ts=ts)


def wilson_lower(done: int, total: int, z: float = 1.96) -> float:
    """Wilson 95% 置信下界。比"完成率"更抗小样本：
    3 天全中不该和 30 天全中一样被当成习惯。"""
    if total <= 0:
        return 0.0
    p = done / total
    denom = 1 + z * z / total
    centre = p + z * z / (2 * total)
    margin = z * math.sqrt(p * (1 - p) / total + z * z / (4 * total * total))
    return max(0.0, (centre - margin) / denom)


def habit_schedule(task: dict) -> dict:
    """把待办的重复规则翻成习惯模块认识的 weekly days（1=周一）。"""
    kind = task.get("repeat_kind") or "none"
    if kind == "daily":
        days = [1, 2, 3, 4, 5, 6, 7]
    elif kind == "weekly":
        days = sorted({int(d) for d in (repeat_config_dict(task).get("weekdays") or [])}) or [1, 2, 3, 4, 5, 6, 7]
    else:
        # 工作日：习惯模块只认星期，就按周一到周五；排班自定义的部分靠待办管
        days = [1, 2, 3, 4, 5]
    return {"kind": "weekly", "days": [d for d in days if 1 <= d <= 7]}


HABIT_WINDOW = 180        # 只看最近半年
HABIT_MIN_DAYS = 14       # 样本太少不下结论
HABIT_MIN_WILSON = 0.75
HABIT_MIN_RATE = 0.85
HABIT_MIN_RECENT = 0.80   # 近 14 天
HABIT_MAX_MISS_STREAK = 2


def habit_stats(task: dict, today: date, marked: dict, workday_for) -> dict:
    """判断一条重复任务是不是已经变成习惯了。

    只统计"过去应该做的日子"（不含今天，否则每天早起都算一次缺席）。
    主动 skip 的日子从分母里剔除，也不打断连续。
    """
    try:
        start = clock.parse_day(task.get("start_day")) if task.get("start_day") else None
    except ValueError:
        start = None
    begin = start or clock.shift_day(today, -HABIT_WINDOW)
    floor = clock.shift_day(today, -HABIT_WINDOW)
    if begin < floor:
        begin = floor
    end = clock.shift_day(today, -1)

    days = done = 0
    recent_days = recent_done = 0
    recent_floor = clock.shift_day(today, -14)
    streak = max_streak = 0
    day = begin
    while day <= end:
        if repeats_on(task, day, workday_for(day)):
            state = marked.get(day.isoformat(), "")
            if state == "skip":
                day = clock.shift_day(day, 1)
                continue
            days += 1
            ok = state == "done"
            if ok:
                done += 1
                streak = 0
            else:
                streak += 1
                max_streak = max(max_streak, streak)
            if day >= recent_floor:
                recent_days += 1
                if ok:
                    recent_done += 1
        day = clock.shift_day(day, 1)

    rate = done / days if days else 0.0
    recent_rate = recent_done / recent_days if recent_days else 0.0
    wilson = wilson_lower(done, days)
    candidate = (
        days >= HABIT_MIN_DAYS
        and wilson >= HABIT_MIN_WILSON
        and rate >= HABIT_MIN_RATE
        and recent_rate >= HABIT_MIN_RECENT
        and max_streak <= HABIT_MAX_MISS_STREAK
    )
    return {
        "days": days,
        "done": done,
        "rate": round(rate, 3),
        "recent_rate": round(recent_rate, 3),
        "wilson": round(wilson, 3),
        "max_miss": max_streak,
        "candidate": candidate,
    }
