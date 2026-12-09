"""Finance reference data: fiat FX rates and crypto USD prices.

The browser cannot call third-party APIs directly because the workbench CSP
limits `connect-src` to the app origin. This module keeps the outbound calls on
the server, caches them, and returns one compact USD-based table.

Sources:
- open.er-api.com: free, no-key fiat table (USD base).
- OKX public spot tickers: the production host can reach OKX; Binance is
  blocked from the Aliyun Hong Kong egress.
"""
from __future__ import annotations

import json
import threading
import time
import urllib.error
import urllib.request
from datetime import datetime, timezone

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
FIAT_URL = "https://open.er-api.com/v6/latest/USD"
CRYPTO_URL = "https://www.okx.com/api/v5/market/tickers?instType=SPOT"
CACHE_TTL = 600
REQUEST_TIMEOUT = 10

_cache_lock = threading.Lock()
_cache: dict = {"at": 0.0, "payload": None}


def _get_json(url: str):
    request = urllib.request.Request(
        url,
        headers={"User-Agent": UA, "Accept": "application/json", "Accept-Encoding": "identity"},
    )
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
        return json.loads(response.read().decode("utf-8", "replace"))


def normalize_fiat(payload) -> dict[str, float]:
    """Return {CODE: units-per-USD}; ignore malformed or non-positive rows."""
    if not isinstance(payload, dict):
        return {}
    raw = payload.get("rates")
    if not isinstance(raw, dict):
        return {}
    result = {}
    for code, value in raw.items():
        code = str(code or "").strip().upper()
        if not (2 <= len(code) <= 5 and code.isalpha()):
            continue
        try:
            number = float(value)
        except (TypeError, ValueError):
            continue
        if number > 0 and number == number and number != float("inf"):
            result[code] = number
    result.setdefault("USD", 1.0)
    return result


def normalize_crypto(payload) -> dict[str, float]:
    """Return {COIN: USD price} from OKX spot tickers quoted in USDT."""
    if isinstance(payload, dict):
        rows = payload.get("data")
    else:
        rows = payload
    if not isinstance(rows, list):
        return {}
    result: dict[str, float] = {}
    for row in rows:
        if not isinstance(row, dict):
            continue
        inst_id = str(row.get("instId") or "").strip().upper()
        if not inst_id.endswith("-USDT"):
            continue
        coin = inst_id[:-5]
        if not coin or not coin.replace("-", "").isalnum():
            continue
        try:
            price = float(row.get("last"))
        except (TypeError, ValueError):
            continue
        if price > 0 and price == price and price != float("inf"):
            result[coin] = price
    # Stablecoins are the quote unit; OKX has no USDT-USDT market.
    for stable in ("USDT", "USDC", "DAI", "TUSD", "FDUSD", "BUSD"):
        result.setdefault(stable, 1.0)
    return result


def _fetch_payload() -> dict:
    fiat = normalize_fiat(_get_json(FIAT_URL))
    crypto = normalize_crypto(_get_json(CRYPTO_URL))
    if not fiat and not crypto:
        raise RuntimeError("汇率数据为空")
    now = datetime.now(timezone.utc)
    return {
        "base": "USD",
        "fiat": fiat,
        "crypto": crypto,
        "fetched_at": now.isoformat().replace("+00:00", "Z"),
        "source": "open.er-api.com · OKX",
    }


def rates(force: bool = False) -> dict:
    """Cached USD table. On upstream failure, serve the last good table stale."""
    now = time.time()
    with _cache_lock:
        payload = _cache.get("payload")
        if not force and payload and now - float(_cache.get("at") or 0) < CACHE_TTL:
            return payload
        if not force:
            # Avoid a thundering herd: another request may already be refreshing.
            pass
    try:
        fresh = _fetch_payload()
    except Exception:
        with _cache_lock:
            fallback = _cache.get("payload")
        if fallback:
            result = dict(fallback)
            result["stale"] = True
            return result
        raise
    with _cache_lock:
        _cache["at"] = now
        _cache["payload"] = fresh
    return fresh


def reset_cache() -> None:
    with _cache_lock:
        _cache["at"] = 0.0
        _cache["payload"] = None
