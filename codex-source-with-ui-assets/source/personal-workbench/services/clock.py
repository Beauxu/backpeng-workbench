"""本地日期：全站"今天"的唯一来源。

服务器时区可能是 UTC，而用户在中国；直接用 date.today() 会在早上八点前
把"今天"算成前一天，重复任务投影和补登都会错位一天。
"""

from __future__ import annotations

import os
from datetime import date, datetime, timedelta
from zoneinfo import ZoneInfo

try:
    TZ = ZoneInfo(os.environ.get("WORKBENCH_TZ") or "Asia/Shanghai")
except Exception:  # pragma: no cover - 时区库缺失时退回系统时区
    TZ = None


def now() -> datetime:
    return datetime.now(TZ) if TZ else datetime.now().astimezone()


def today() -> date:
    return now().date()


def day_str(value: date | None = None) -> str:
    return (value or today()).isoformat()


def parse_day(value) -> date:
    """接受 'YYYY-MM-DD' 或带时间的 ISO 串，取日期部分。"""
    return date.fromisoformat(str(value or "").strip()[:10])


def shift_day(value: date, offset: int) -> date:
    return value + timedelta(days=offset)
