"""行情数据源健康状态：成功/失败、最近错误与指数退避。"""
from __future__ import annotations

import threading
import time

_lock = threading.Lock()
_states: dict[str, dict] = {}


def record(name: str, ok: bool, error: str = "") -> None:
    key = str(name or "unknown")
    now = time.time()
    with _lock:
        state = _states.setdefault(key, {
            "name": key,
            "ok": True,
            "failures": 0,
            "last_success": None,
            "last_failure": None,
            "last_error": "",
            "backoff_until": 0,
        })
        if ok:
            state.update(ok=True, failures=0, last_success=now, last_error="", backoff_until=0)
            return
        failures = int(state.get("failures") or 0) + 1
        backoff = min(300, 5 * (2 ** min(failures, 6)))
        state.update(
            ok=False,
            failures=failures,
            last_failure=now,
            last_error=str(error or "")[:240],
            backoff_until=now + backoff,
        )


def available(name: str) -> bool:
    with _lock:
        state = _states.get(str(name or "unknown"))
        return not state or float(state.get("backoff_until") or 0) <= time.time()


def snapshot() -> dict:
    now = time.time()
    with _lock:
        providers = []
        for state in _states.values():
            item = dict(state)
            item["backoff_remaining"] = max(0, round(float(item.get("backoff_until") or 0) - now, 1))
            providers.append(item)
    return {"ok": True, "providers": providers}
