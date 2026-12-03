"""Deribit 期权公开行情。

只读取公共接口，不接触账户、密钥或下单能力。前端用它选择到期/行权价，
策略盈亏在浏览器里即时计算，刷新行情只影响可选的合约和当前指数价。
"""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone

BASE = "https://www.deribit.com/api/v2/public"
UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
TIMEOUT = 15
CACHE_TTL = 25
ALLOWED = {"BTC", "ETH"}

_cache: dict[str, tuple[float, dict]] = {}
_cache_lock = threading.Lock()


def _get_json(path: str):
    req = urllib.request.Request(
        BASE + path,
        headers={"User-Agent": UA, "Accept": "application/json", "Accept-Encoding": "identity"},
    )
    last_error = None
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=TIMEOUT) as resp:
                payload = json.loads(resp.read().decode("utf-8", "replace"))
            if payload.get("error"):
                raise RuntimeError(payload["error"].get("message") or "Deribit API error")
            return payload.get("result")
        except (urllib.error.URLError, TimeoutError, ValueError, RuntimeError) as exc:
            last_error = exc
            if attempt < 2:
                time.sleep(1.0 * (attempt + 1))
    raise RuntimeError(str(last_error or "Deribit 行情请求失败"))


def _num(value, default=None):
    try:
        number = float(value)
        return number if number == number else default
    except (TypeError, ValueError):
        return default


def _fetch(currency: str) -> dict:
    instruments = _get_json(f"/get_instruments?currency={currency}&kind=option&expired=false") or []
    summaries = _get_json(f"/get_book_summary_by_currency?currency={currency}&kind=option") or []
    index_name = f"{currency.lower()}_usd"
    index_payload = _get_json(f"/get_index_price?index_name={index_name}") or {}
    index_price = _num(index_payload.get("index_price"), 0) or 0

    summary_by_name = {row.get("instrument_name"): row for row in summaries if row.get("instrument_name")}
    now_ms = time.time() * 1000
    expiries: dict[int, dict] = {}

    for item in instruments:
        name = item.get("instrument_name")
        if not name:
            continue
        expiry_ms = _num(item.get("expiration_timestamp"), 0)
        strike = _num(item.get("strike"), 0)
        option_type = item.get("option_type")
        if not expiry_ms or expiry_ms <= now_ms or not strike or option_type not in ("call", "put"):
            continue
        row = summary_by_name.get(name) or {}
        mark = _num(row.get("mark_price"))
        if mark is None or mark <= 0:
            continue
        bid = _num(row.get("bid_price"))
        ask = _num(row.get("ask_price"))
        mark_iv = _num(row.get("mark_iv"))
        underlying = _num(row.get("underlying_price"), index_price) or index_price
        min_trade = _num(item.get("min_trade_amount"), 0.1) or 0.1
        contract_size = _num(item.get("contract_size"), 1) or 1

        bucket = expiries.setdefault(int(expiry_ms), {
            "timestamp": int(expiry_ms),
            "date": datetime.fromtimestamp(expiry_ms / 1000, tz=timezone.utc).strftime("%Y-%m-%d"),
            "label": (datetime.fromtimestamp(expiry_ms / 1000, tz=timezone(timedelta(hours=8)))
                      .strftime("%m月%d日 %H:%M")),
            "dte_days": round(max(0.0, (expiry_ms - now_ms) / 86400000), 2),
            "instruments": [],
        })
        bucket["instruments"].append({
            "name": name,
            "strike": strike,
            "type": option_type,
            "mark": round(mark, 8),
            "mark_usd": round(mark * underlying, 2) if underlying else None,
            "bid": round(bid, 8) if bid is not None else None,
            "ask": round(ask, 8) if ask is not None else None,
            "iv": round(mark_iv, 2) if mark_iv is not None else None,
            "open_interest": _num(row.get("open_interest")),
            "volume_usd": _num(row.get("volume_usd")),
            "underlying": round(underlying, 2) if underlying else None,
            "min_trade_amount": min_trade,
            "contract_size": contract_size,
            "settlement_currency": item.get("settlement_currency") or currency,
        })

    if not expiries:
        raise RuntimeError("Deribit 没有返回可用的期权合约")

    ordered = []
    for expiry in sorted(expiries.values(), key=lambda row: row["timestamp"]):
        expiry["instruments"].sort(key=lambda row: (row["strike"], 0 if row["type"] == "call" else 1))
        ordered.append(expiry)

    if not index_price:
        # 极少数情况下指数接口短暂失败，用最近一个合约的标的价兜底。
        index_price = ordered[0]["instruments"][0].get("underlying") or 0

    return {
        "ok": True,
        "currency": currency,
        "index_price": round(index_price, 2),
        "updated_at": int(time.time()),
        "stale": False,
        "expiries": ordered,
    }


def market(currency: str = "BTC") -> dict:
    currency = (currency or "BTC").strip().upper()
    if currency not in ALLOWED:
        raise ValueError("只支持 BTC 或 ETH 期权")
    now = time.time()
    with _cache_lock:
        item = _cache.get(currency)
    if item and now - item[0] < CACHE_TTL:
        cached = dict(item[1])
        cached["stale"] = False
        return cached
    try:
        result = _fetch(currency)
        with _cache_lock:
            _cache[currency] = (now, result)
        return dict(result)
    except Exception as exc:
        if item:
            stale = dict(item[1])
            stale["stale"] = True
            stale["error"] = str(exc)[:240]
            return stale
        raise
