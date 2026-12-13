"""Task read/write logic shared by the UI routes and the capability handlers.

Before this module existed the two callers each had their own copy: the UI
rejected titles longer than 120 chars, the agent did not; the UI never wrote a
`task.deleted` event, the agent did. Everything user-visible about a task now
lives here.
"""
from __future__ import annotations

import json
import math
import re
from datetime import date, datetime, time as dtime, timedelta, timezone

from control import events
from services import clock

TITLE_MAX = 120
DEFAULT_LIMIT = 50
LIMIT_MAX = 200
COLUMNS = ("id,identity_id,title,due_at,done,created_at,updated_at,repeat_kind,repeat_config,"
           "start_day,interval_config,last_reminded_at,attachments")
EDITABLE = ("title", "due_at", "done", "identity_id", "repeat_kind", "interval_config", "attachments")
REPEAT_KINDS = ("none", "daily", "workday", "shift", "weekly")
REPEAT_LABELS = {"none": "不重复", "daily": "每天", "workday": "每个工作日", "shift": "按排班", "weekly": "每周指定"}
# 间隔提醒是叠在重复规则之上的一层，不是一个重复规则：
# 规则决定"哪天要做"，间隔决定"那天窗口内多久催一次"。所以它低一级、可以和
# 按排班/工作日/每周同时存在，也可以挂给一次性任务（只在自己那天提醒）。
INTERVAL_MIN_MINUTES = 5
INTERVAL_MAX_MINUTES = 1440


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


TIME_RE = re.compile(r"^(\d{1,2}):(\d{2})$")


def _parse_clock_time(value) -> dtime | None:
    """解析 "HH:MM"；兼容旧的 datetime-local（"2026-11-27T09:00"）与 ISO，只取钟面。"""
    text = str(value or "").strip()
    if not text:
        return None
    match = TIME_RE.match(text)
    if match:
        hour, minute = int(match.group(1)), int(match.group(2))
        if 0 <= hour <= 23 and 0 <= minute <= 59:
            return dtime(hour, minute)
        return None
    try:
        parsed = datetime.fromisoformat(text.replace("Z", "+00:00"))
    except ValueError:
        return None
    # 只取字面钟面、不做时区换算：用户填的是"几点提醒"，不是某个时刻点
    return dtime(parsed.hour, parsed.minute)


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
    """间隔提醒层：{"minutes": 20, "start": "09:00", "end": "18:00"}。

    它不决定哪天做，只决定"该做的那些天里，这段时间内每 N 分钟提醒一次"，
    所以能和任意重复规则叠加，也能给一次性任务用。end <= start 表示跨午夜。
    传空（None / "" / {}）表示关掉这一层，返回 ""。
    """
    if config is None:
        return ""
    if isinstance(config, str):
        text = config.strip()
        if not text:
            return ""
        try:
            config = json.loads(text)
        except ValueError:
            raise ValueError("Interval config must be an object.") from None
    if not isinstance(config, dict):
        raise ValueError("Interval config must be an object.")
    if not config.get("minutes") and not config.get("start") and not config.get("end"):
        return ""
    minutes = _clean_interval_minutes(config.get("minutes"))
    start = _parse_clock_time(config.get("start"))
    end = _parse_clock_time(config.get("end"))
    if start is None or end is None:
        raise ValueError("Pick both the start and the end of the reminder window.")
    if start == end:
        raise ValueError("The reminder window cannot be empty.")
    return json.dumps(
        {"minutes": minutes, "start": start.strftime("%H:%M"), "end": end.strftime("%H:%M")},
        ensure_ascii=False,
    )


ATTACH_MAX = 8
ATTACH_URL_MAX = 2048
ATTACH_LABEL_MAX = 80
_FILE_ID_RE = re.compile(r"^[a-f0-9]{32}$")


def clean_attachments(value) -> str:
    """附件层：[{"type":"link","url","label"} | {"type":"file","id","name","size","mime"}]。

    链接只收 http(s) 网址（事项常要在指定网站操作）；文件引用上传端点发的 32 位 id，
    名称/大小/类型以服务端 task_attachments 表为准，这里只做格式校验。返回 JSON 串。
    """
    if value is None:
        return "[]"
    if isinstance(value, str):
        text = value.strip()
        if not text:
            return "[]"
        try:
            value = json.loads(text)
        except ValueError:
            raise ValueError("Attachments must be a list.") from None
    if not isinstance(value, list):
        raise ValueError("Attachments must be a list.")
    if len(value) > ATTACH_MAX:
        raise ValueError(f"At most {ATTACH_MAX} attachments per task.")
    out = []
    for item in value:
        if not isinstance(item, dict):
            raise ValueError("Invalid attachment.")
        kind = str(item.get("type") or "").strip().lower()
        if kind == "link":
            url = str(item.get("url") or "").strip()
            if not (url.startswith("http://") or url.startswith("https://")):
                raise ValueError("Link must start with http:// or https://.")
            if len(url) > ATTACH_URL_MAX:
                raise ValueError("Link is too long.")
            label = str(item.get("label") or "").strip()[:ATTACH_LABEL_MAX]
            out.append({"type": "link", "url": url, "label": label})
        elif kind == "file":
            fid = str(item.get("id") or "").strip()
            if not _FILE_ID_RE.match(fid):
                raise ValueError("Invalid file attachment.")
            name = str(item.get("name") or "").strip()[:240] or "附件"
            try:
                size = max(0, int(item.get("size") or 0))
            except (TypeError, ValueError):
                size = 0
            mime = str(item.get("mime") or "").strip()[:120]
            out.append({"type": "file", "id": fid, "name": name, "size": size, "mime": mime})
        else:
            raise ValueError("Attachment type must be link or file.")
    return json.dumps(out, ensure_ascii=False)


def attachments_list(task: dict) -> list:
    try:
        data = json.loads(task.get("attachments") or "[]")
    except (ValueError, TypeError):
        return []
    return data if isinstance(data, list) else []


def clean_repeat(kind, config=None) -> tuple[str, str]:
    """返回 (kind, config_json)。weekly 保存星期几；interval 保存分钟与窗口。"""
    kind = str(kind or "none").strip().lower()
    if kind == "interval":
        # 旧客户端仍把"按间隔"当重复规则传；它现在是独立的一层
        raise ValueError("Interval is a reminder layer, not a repeat rule.")
    if kind not in REPEAT_KINDS:
        raise ValueError("Unsupported repeat rule.")
    if kind == "shift":
        if isinstance(config, str):
            text = config.strip()
            try:
                config = json.loads(text) if text else {}
            except ValueError:
                raise ValueError("Shift config must be an object.") from None
        raw = config.get("shift_type_ids") if isinstance(config, dict) else config
        if raw is None:
            raw = []
        try:
            ids = sorted({int(item) for item in (raw or [])})
        except (TypeError, ValueError):
            raise ValueError("Shift types must be numbers.") from None
        if any(item <= 0 for item in ids):
            raise ValueError("Shift types must be positive ids.")
        return kind, (json.dumps({"shift_type_ids": ids}, ensure_ascii=False) if ids else "{}")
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


def shift_filter_ids(task: dict) -> set[int]:
    """按排班模式下用户选中的班种；空集合表示沿用原来的"所有上班日"。"""
    raw = repeat_config_dict(task).get("shift_type_ids") or []
    if not isinstance(raw, list):
        return set()
    ids = set()
    for item in raw:
        try:
            value = int(item)
        except (TypeError, ValueError):
            continue
        if value > 0:
            ids.add(value)
    return ids


def repeats_on(task: dict, day: date, workday: bool = True, day_shift_ids=()) -> bool:
    """这条任务在某天是否该做。普通任务恒为真，由调用方决定要不要问。

    ``workday`` 是「按身份排班算出来这天算不算工作日」——只有 ``shift``
    （按排班）用它；``workday`` （每个工作日）固定认周一到周五，不读日历。
    ``day_shift_ids`` 是当天排到的班种 id；按排班任务如果指定了班种，就只认
    这些班种（休息日也能被选中），否则仍按工作日规则。
    """

    kind = task.get("repeat_kind") or "none"
    if kind == "none":
        return True
    start = str(task.get("start_day") or "")[:10]
    if start and day.isoformat() < start:
        return False
    if kind == "daily":
        return True
    if kind == "workday":
        return day.isoweekday() <= 5
    if kind == "shift":
        selected = shift_filter_ids(task)
        if selected:
            return bool(selected.intersection(day_shift_ids or ()))
        return bool(workday)
    if kind == "weekly":
        return day.isoweekday() in (repeat_config_dict(task).get("weekdays") or [])
    return False


def missed_day(task: dict, today: date, marked, workday_for, shift_for=None, lookback: int = 7) -> str:
    """最近一个该做却没勾的日子（不含今天），用来提示补登。"""
    for offset in range(1, lookback + 1):
        day = clock.shift_day(today, -offset)
        day_shift_ids = () if shift_for is None else shift_for(day)
        if not repeats_on(task, day, workday_for(day), day_shift_ids):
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


def interval_config_dict(task: dict) -> dict:
    try:
        data = json.loads(task.get("interval_config") or "{}")
    except (TypeError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def interval_minutes(task: dict) -> int:
    """间隔分钟数；没配或配置无效返回 0（调用方视为不提醒）。"""
    try:
        minutes = int(interval_config_dict(task).get("minutes"))
    except (TypeError, ValueError):
        return 0
    return minutes if INTERVAL_MIN_MINUTES <= minutes <= INTERVAL_MAX_MINUTES else 0


def interval_times(task: dict) -> tuple[dtime, dtime] | None:
    """窗口的两个钟点；配置无效返回 None。"""
    cfg = interval_config_dict(task)
    start = _parse_clock_time(cfg.get("start"))
    end = _parse_clock_time(cfg.get("end"))
    if start is None or end is None or start == end:
        return None
    return start, end


def interval_window(task: dict, now_local=None) -> tuple[datetime | None, datetime | None]:
    """now 所在的那一轮提醒窗口（本地 aware）；不在窗口里返回 (None, None)。

    窗口按每天的钟点重复；end <= start 视为跨午夜，此时凌晨可能还落在
    前一天开始的那一轮里。
    """
    times = interval_times(task)
    now = _to_local(now_local) or _to_local(clock.now())
    if times is None or now is None:
        return None, None
    start_t, end_t = times
    start = now.replace(hour=start_t.hour, minute=start_t.minute, second=0, microsecond=0)
    end = now.replace(hour=end_t.hour, minute=end_t.minute, second=0, microsecond=0)
    if end <= start:
        end += timedelta(days=1)
    if now < start:
        prev_start = start - timedelta(days=1)
        prev_end = end - timedelta(days=1)
        if prev_start <= now <= prev_end:
            return prev_start, prev_end
        return None, None
    if now > end:
        return None, None
    return start, end


def occurs_on(task: dict, day: date, workday: bool = True, day_shift_ids=()) -> bool:
    """这条任务在某天是否真的要做。

    重复任务交给 ``repeats_on``；一次性任务按截止日（没填就按创建日）算——
    否则给它挂一个间隔提醒就会天天响。
    """
    if (task.get("repeat_kind") or "none") != "none":
        return repeats_on(task, day, workday, day_shift_ids)
    base = str(task.get("due_at") or task.get("created_at") or "")[:10]
    return not base or base == day.isoformat()


def _interval_quiet(task: dict) -> bool:
    """这条任务当前是否不该再提醒：行 done、当天勾了 done 或标了 skip。"""
    if task.get("done") or task.get("effective_done"):
        return True
    return (task.get("today_state") or "") in ("done", "skip")


def mark_reminded(conn, task_id: int, when) -> None:
    """记下本次提醒时间（本地 ISO 串）。

    对 tasks 的写操作统一走服务层（契约测试禁止 server.py 直写 task SQL）；
    提醒不是用户编辑，不动 updated_at、不记 task.updated 事件。
    """
    if isinstance(when, datetime):
        when = when.isoformat()
    conn.execute("UPDATE tasks SET last_reminded_at=? WHERE id=?", (str(when), int(task_id)))


def due_reminder(task: dict, now_local, last_reminded_at=None, workday_for=None, shift_for=None) -> datetime | None:
    """间隔提醒此刻该不该发；该发返回本次时间点，否则 None。

    条件：配了间隔、未勾完成/跳过、now 落在某一轮窗口里、那一轮开始那天
    确实要做这条任务（按排班/工作日/每周在这一层生效）、距上次提醒满 minutes。
    进入新一轮窗口时立刻重来，不受上一轮的时间戳影响。
    """
    minutes = interval_minutes(task)
    if minutes <= 0 or _interval_quiet(task):
        return None
    now = _to_local(now_local)
    if now is None:
        return None
    start, _end = interval_window(task, now)
    if start is None:
        return None
    day = start.date()
    day_shift_ids = () if shift_for is None else shift_for(day)
    if not occurs_on(task, day, True if workday_for is None else bool(workday_for(day)), day_shift_ids):
        return None
    last = _to_local(last_reminded_at if last_reminded_at is not None else task.get("last_reminded_at"))
    if last is not None and last >= start and now - last < timedelta(minutes=minutes):
        return None
    return now


def next_reminder_time(task: dict, now_local=None, last_reminded_at=None, workday_for=None, shift_for=None) -> str | None:
    """下一次会响的时刻（本地 ISO 串）；未来 8 天内都不会响返回 None。

    窗口前 -> 本轮开始时间；窗口内 -> max(现在, 上次+minutes)；
    本轮已过 -> 找下一个该做的日子（受排班/星期限制）。
    """
    minutes = interval_minutes(task)
    times = interval_times(task)
    now = _to_local(now_local) or _to_local(clock.now())
    if minutes <= 0 or times is None or now is None or _interval_quiet(task):
        return None
    start_t, end_t = times
    last = _to_local(last_reminded_at if last_reminded_at is not None else task.get("last_reminded_at"))
    for offset in range(-1, 8):
        day = (now + timedelta(days=offset)).date()
        day_shift_ids = () if shift_for is None else shift_for(day)
        if not occurs_on(task, day, True if workday_for is None else bool(workday_for(day)), day_shift_ids):
            continue
        start = datetime.combine(day, start_t).replace(tzinfo=now.tzinfo)
        end = datetime.combine(day, end_t).replace(tzinfo=now.tzinfo)
        if end <= start:
            end += timedelta(days=1)
        if end < now:
            continue
        candidate = start if now <= start else now
        if last is not None and last >= start:
            candidate = max(candidate, last + timedelta(minutes=minutes))
        if candidate <= end:
            return candidate.isoformat(timespec="minutes")
    return None


def migrate_interval(conn) -> int:
    """旧数据迁移：repeat_kind='interval' 的独立类型 -> 每天 + 间隔层。幂等。

    旧配置的 start/end 是绝对日期时间，只取钟面；读不出来就退化成"每天"，
    不丢任务。返回迁移条数。
    """
    moved = 0
    for task_id, raw in conn.execute("SELECT id,repeat_config FROM tasks WHERE repeat_kind='interval'"):
        try:
            cfg = json.loads(raw or "{}")
        except (TypeError, ValueError):
            cfg = {}
        if not isinstance(cfg, dict):
            cfg = {}
        start = _parse_clock_time(cfg.get("start"))
        end = _parse_clock_time(cfg.get("end"))
        if start is None or end is None or start == end:
            interval = ""
        else:
            try:
                minutes = _clean_interval_minutes(cfg.get("minutes"))
            except ValueError:
                minutes = 30
            interval = json.dumps(
                {"minutes": minutes, "start": start.strftime("%H:%M"), "end": end.strftime("%H:%M")},
                ensure_ascii=False,
            )
        conn.execute(
            "UPDATE tasks SET repeat_kind='daily', repeat_config='{}', interval_config=?,"
            " last_reminded_at='' WHERE id=?",
            (interval, int(task_id)),
        )
        moved += 1
    return moved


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
           start_day=None, interval_config=None, attachments=None, source="ui", actor="owner", ts=None) -> dict:
    identity_id = resolve_identity(conn, identity_id)
    title = clean_title(title)
    due_at = clean_due_at(due_at)
    repeat_kind, repeat_config = clean_repeat(repeat_kind, repeat_config)
    interval_config = clean_interval_config(interval_config)
    attachments = clean_attachments(attachments)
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
        "repeat_kind,repeat_config,start_day,interval_config,attachments) VALUES(?,?,?,0,?,?,?,?,?,?,?)",
        (identity_id, title, due_at, now, now, repeat_kind, repeat_config, start_day, interval_config, attachments),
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
    # 间隔提醒是独立的一层：随时开关或改节奏，不牵扯重复规则。
    # 改了配置就清掉上次提醒时间，避免还在沿用上一轮的节流时间戳。
    if changes.get("interval_config") is not None:
        clean["interval_config"] = clean_interval_config(changes["interval_config"])
        clean["last_reminded_at"] = ""
    if changes.get("attachments") is not None:
        clean["attachments"] = clean_attachments(changes["attachments"])
    if not clean:
        raise ValueError("No editable fields supplied.")

    now = ts or utc_now()
    assignments = ",".join(f"{key}=?" for key in clean)
    conn.execute(
        f"UPDATE tasks SET {assignments}, updated_at=? WHERE id=?",
        (*clean.values(), now, task_id),
    )
    # last_reminded_at 是内部节流时间戳，不算用户改动（undo 也不需要它）
    changed = sorted(key for key in clean if key != "last_reminded_at")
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


def annotate_today(conn, tasks, today: date | None = None, workday_for=None, now_local=None, shift_for=None) -> list[dict]:
    """给每条任务补上"今天该不该做、今天勾没勾、有没有漏登"。

    `workday_for(day)` 由调用方提供（按身份查排班）；缺省视为工作日。
    `shift_for(day)` 返回当天的班种 id 集合，按排班任务指定班种时用来过滤。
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

    def day_shift_ids(day):
        return () if shift_for is None else tuple(shift_for(day) or ())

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
        task["applies_today"] = repeats_on(task, today, workday(today), day_shift_ids(today))
        task["today_state"] = mine.get(today_key, "")
        task["effective_done"] = task["today_state"] == "done"
        task["missed_day"] = "" if task["effective_done"] else missed_day(task, today, set(mine), workday, day_shift_ids)
        stats = habit_stats(task, today, mine, workday, day_shift_ids)
        task["habit_stats"] = stats
        task["habit_candidate"] = bool(stats["candidate"])
        # 配了间隔层的任务补"下次提醒"（本地 ISO），供 UI 显示；放在最后是因为
        # 它依赖上面算好的 today_state / effective_done，以及按排班算出的工作日
        if task.get("applies_today") and interval_minutes(task) > 0:
            task["next_reminder_at"] = next_reminder_time(
                task, now_local, workday_for=workday, shift_for=day_shift_ids
            ) or ""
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


def habit_stats(task: dict, today: date, marked: dict, workday_for, shift_for=None) -> dict:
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
        if repeats_on(task, day, workday_for(day), () if shift_for is None else shift_for(day)):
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
