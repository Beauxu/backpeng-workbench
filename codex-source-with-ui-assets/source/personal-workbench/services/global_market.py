"""海外股票行情：Yahoo Finance chart 接口（免密钥，带短缓存）。

只做个人工作台需要的报价读取，不承担交易或历史行情职责。
Yahoo 的 chart 接口是公开但非正式文档化的接口，可能限流；缓存 20 秒，
批量请求最多 4 个并发，失败时返回单条 error，不拖垮整个资产总览。
"""
from __future__ import annotations

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
import json
import re
import threading
import time
import urllib.error
import urllib.parse
import urllib.request

from services import quote_health

CACHE_TTL_SECONDS = 20
MAX_SYMBOLS = 40
USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
_BASE_URLS = (
    "https://query1.finance.yahoo.com/v8/finance/chart/",
    "https://query2.finance.yahoo.com/v8/finance/chart/",
)
_cache: dict[str, dict] = {}
_cache_lock = threading.Lock()


def normalize_symbol(raw: object) -> str:
    """把用户输入的海外代码归一成 Yahoo 风格。

    支持 AAPL、BRK.B、0700.HK、7203.T、SAP.DE；去掉 NASDAQ: 之类前缀。
    单字母股份类别（BRK.B）转成 Yahoo 的 BRK-B，交易所后缀（.HK/.T/.DE）保留。
    """
    value = str(raw or "").strip().upper().replace(" ", "")
    value = re.sub(r"^(NASDAQ|NYSE|AMEX|HKEX|TSE|LSE|XETRA|FRA):", "", value)
    if not re.fullmatch(r"[A-Z0-9^][A-Z0-9.\-]{0,19}", value):
        return ""
    if re.fullmatch(r"[A-Z]{1,6}\.[A-Z]", value):
        value = f"{value[:-2]}-{value[-1]}"
    return value


def _number(value):
    try:
        parsed = float(value)
    except (TypeError, ValueError):
        return None
    return parsed if parsed == parsed and parsed not in (float("inf"), float("-inf")) else None


def _fetch_once(symbol: str, base_url: str) -> dict:
    url = f"{base_url}{urllib.parse.quote(symbol, safe='')}?range=1d&interval=1m&includePrePost=false"
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": "application/json,text/plain,*/*",
            "Accept-Language": "en-US,en;q=0.8",
        },
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        payload = json.loads(response.read().decode("utf-8", "replace"))
    chart = payload.get("chart") or {}
    if chart.get("error"):
        error = chart["error"]
        raise RuntimeError(str(error.get("description") or error.get("code") or "行情返回错误"))
    results = chart.get("result") or []
    if not results:
        raise RuntimeError("行情为空")
    result = results[0]
    meta = result.get("meta") or {}
    price = _number(meta.get("regularMarketPrice"))
    if price is None:
        closes = ((result.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
        price = next((_number(item) for item in reversed(closes) if _number(item) is not None), None)
    if not price or price <= 0:
        raise RuntimeError("行情没有有效价格")
    previous = _number(meta.get("chartPreviousClose"))
    if previous is None:
        previous = _number(meta.get("previousClose"))
    timestamp = _number(meta.get("regularMarketTime"))
    as_of = ""
    if timestamp:
        as_of = datetime.fromtimestamp(timestamp, tz=timezone.utc).isoformat()
    currency = str(meta.get("currency") or "USD").upper()
    if currency == "GBP" and str(meta.get("currency") or "") == "GBp":
        price = price / 100
        previous = previous / 100 if previous is not None else None
        currency = "GBP"
    change = price - previous if previous is not None else None
    change_pct = (change / previous * 100) if change is not None and previous else None
    return {
        "symbol": symbol,
        "name": meta.get("longName") or meta.get("shortName") or symbol,
        "price": price,
        "previous_close": previous,
        "change": change,
        "change_pct": change_pct,
        "currency": currency,
        "exchange": meta.get("fullExchangeName") or meta.get("exchangeName") or "",
        "as_of": as_of,
        "source": "yahoo",
    }


def _fetch(symbol: str) -> dict:
    last_error = None
    for base_url in _BASE_URLS:
        try:
            item = _fetch_once(symbol, base_url)
            quote_health.record("yahoo", True)
            return item
        except Exception as exc:  # noqa: BLE001 - 每个源都可能限流/超时
            last_error = exc
    quote_health.record("yahoo", False, str(last_error or "行情暂不可用"))
    raise RuntimeError(str(last_error or "行情暂不可用")[:240])


def quotes(symbols: list[str], *, force: bool = False) -> list[dict]:
    wanted: list[str] = []
    seen = set()
    for raw in symbols[:MAX_SYMBOLS]:
        symbol = normalize_symbol(raw)
        if symbol and symbol not in seen:
            wanted.append(symbol)
            seen.add(symbol)
    if not wanted:
        return []
    now = time.time()
    output: dict[str, dict] = {}
    missing: list[str] = []
    with _cache_lock:
        for symbol in wanted:
            cached = _cache.get(symbol)
            if not force and cached and now - cached.get("_cached_at", 0) < CACHE_TTL_SECONDS:
                output[symbol] = {key: value for key, value in cached.items() if key != "_cached_at"}
            else:
                missing.append(symbol)
    if missing:
        with ThreadPoolExecutor(max_workers=min(4, len(missing))) as pool:
            fetched = list(pool.map(_fetch_one_safe, missing))
        with _cache_lock:
            for symbol, item in zip(missing, fetched):
                _cache[symbol] = {**item, "_cached_at": now}
                output[symbol] = item
    return [output[symbol] for symbol in wanted]


def _fetch_one_safe(symbol: str) -> dict:
    try:
        return _fetch(symbol)
    except Exception as exc:  # noqa: BLE001 - 单条失败不影响其他持仓
        return {"symbol": symbol, "error": str(exc)[:240]}
