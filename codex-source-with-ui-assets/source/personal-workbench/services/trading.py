"""交易数据层：行情 / 合约 / 市场脉搏。

数据源按生产可达性选择（阿里云香港出口）：
- OKX 公共 API：币安在本机 451、Bybit CloudFront 403，OKX 200 可用；
- CoinGecko：市值/涨跌/总量；
- alternative.me：加密恐慌贪婪；
- TradingView scanner：宏观与板块 RS（curl POST，带 Origin）。

各 provider 独立线程、独立 TTL，失败保留上一次数据并标记 stale。
前端统一读 /api/trading，按 slice 取用。
"""
from __future__ import annotations

import json
import subprocess
import threading
import time
import urllib.parse
import urllib.request
from concurrent.futures import ThreadPoolExecutor

UA = ("Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
      "(KHTML, like Gecko) Chrome/124.0 Safari/537.36")
OKX = "https://www.okx.com"
FAPI_TIMEOUT = 12


def _get_json(url: str, timeout: int = FAPI_TIMEOUT, retries: int = 2):
    req = urllib.request.Request(url, headers={
        "User-Agent": UA, "Accept": "application/json", "Accept-Encoding": "identity"})
    for attempt in range(retries + 1):
        try:
            with urllib.request.urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8", "replace"))
        except urllib.error.HTTPError as exc:
            # CoinGecko 免费额度会瞬时限流，退避后重试
            if exc.code in (429, 500, 502, 503) and attempt < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError) as exc:
            if attempt < retries:
                time.sleep(1.5 * (attempt + 1))
                continue
            raise
    raise RuntimeError("unreachable")


_cache = {}
_cache_lock = threading.Lock()


def _shared(key: str, ttl: int, fetch):
    """跨 provider 共享抓取结果；失败时退回上一次缓存，避免整块空白。"""
    now = time.time()
    with _cache_lock:
        item = _cache.get(key)
        if item and item[1] is not None and now - item[0] < ttl:
            return item[1]
    try:
        value = fetch()
    except Exception:
        with _cache_lock:
            item = _cache.get(key)
        if item and item[1] is not None:
            return item[1]
        raise
    with _cache_lock:
        _cache[key] = (now, value)
    return value


def _okx(path: str):
    payload = _get_json(OKX + path)
    if payload.get("code") != "0":
        raise RuntimeError(f"OKX {path}: {payload.get('msg') or payload.get('code')}")
    return payload.get("data") or []


def _curl_json(args, timeout: int = 25):
    result = subprocess.run(["curl", "-sS", "--max-time", str(timeout), *args],
                            capture_output=True, text=True)
    if result.returncode != 0:
        raise RuntimeError(f"curl exit {result.returncode}")
    return json.loads(result.stdout)


def _num(value, default=None):
    try:
        return float(value)
    except (TypeError, ValueError):
        return default


# ---------------------------------------------------------------- 行情 / 宏观

TOP_N = 10
STABLE_SYMBOLS = {"USDT", "USDC", "USDE", "DAI", "FDUSD", "TUSD", "USDS",
                  "PYUSD", "BUSD", "USDT0", "USDD", "USDF", "RLUSD"}
# OKX 的币股合约（代币化美股）不算加密异动，剔除
STOCK_SYMBOLS = {"AAPL", "MSFT", "NVDA", "AMZN", "GOOGL", "META", "MU", "MSTR", "AVGO",
                 "NBIS", "COIN", "TSLA", "AMD", "PLTR", "ORCL", "CRM", "WAT", "MA", "PDD",
                 "HCC", "NBR", "GRBK", "INTC", "SNDK", "SPY", "QQQ",
                 "SOXL", "TQQQ", "SQQQ", "SPXL", "SPXS", "TSLL", "NVDL", "MSTX", "CONL"}


def _paprika_tickers(limit: int = 15):
    return _shared(f"paprika:tickers:{limit}", 45,
                   lambda: _get_json("https://api.coinpaprika.com/v1/tickers?limit=%d" % limit))


def _coin_rows(limit: int = 15):
    """CoinPaprika 一次拿全：rank/价格/市值/1h/24h/7d 涨跌。"""
    rows = []
    for item in _paprika_tickers(limit):
        quote = (item.get("quotes") or {}).get("USD") or {}
        price = _num(quote.get("price"))
        if not price:
            continue
        rows.append({
            "symbol": str(item.get("symbol", "")).upper(),
            "name": item.get("name"),
            "rank": item.get("rank"),
            "price": price,
            "cap": _num(quote.get("market_cap")),
            "d1": _num(quote.get("percent_change_24h")),
            "h1": _num(quote.get("percent_change_1h")),
            "d7": _num(quote.get("percent_change_7d")),
        })
    return rows


def _coingecko_rows(limit: int = 15):
    """备用源：CoinGecko 限流时顶上。"""
    rows = []
    for market in _coingecko_markets(25)[:limit]:
        symbol = str(market.get("symbol", "")).upper()
        if symbol in STABLE_SYMBOLS:
            continue
        rows.append({"symbol": symbol, "name": market.get("name"),
                     "rank": market.get("market_cap_rank"),
                     "price": _num(market.get("current_price")),
                     "cap": _num(market.get("market_cap")),
                     "d1": _num(market.get("price_change_percentage_24h")),
                     "h1": None, "d7": None})
    return rows


def fetch_market():
    """取前 120 个币种，前端按每个模块自己关注的标的过滤，不用回源。"""
    try:
        rows = _coin_rows(120)
    except Exception:
        rows = _coingecko_rows(120)
    return [row for row in rows
            if row["symbol"] not in STABLE_SYMBOLS and not row["symbol"].startswith("USD")][:120]


def _okx_tick(inst_id: str):
    """单个合约/现货最新价，短 TTL 共享，供前端 2-3 秒级刷新。"""
    key = f"okx:tick:{inst_id}"
    rows = _shared(key, 2, lambda: _okx(f"/api/v5/market/ticker?instId={inst_id}"))
    row = rows[0] if rows else {}
    last = _num(row.get("last"))
    open24 = _num(row.get("open24h"))
    change = (last - open24) / open24 * 100 if last and open24 else None
    return {"inst": inst_id, "price": last, "d1": change,
            "high": _num(row.get("high24h")), "low": _num(row.get("low24h")),
            "vol": _num(row.get("vol24h")), "ts": _num(row.get("ts"))}


def quotes(symbols, market: str = "spot"):
    """批量取最新报价；symbols 为币种代号，market=swap 时取永续。"""
    def suffix():
        return "-USDT-SWAP" if market == "swap" else "-USDT"

    def one(symbol):
        try:
            return {"symbol": symbol, **_okx_tick(f"{symbol}{suffix()}")}
        except Exception as exc:
            return {"symbol": symbol, "error": f"{type(exc).__name__}: {exc}"[:120]}

    symbols = [s for s in symbols if s][:20]
    if not symbols:
        return []
    with ThreadPoolExecutor(max_workers=8) as pool:
        return list(pool.map(one, symbols))


def search_coins(query: str):
    """按名称/代号搜币，返回 CoinPaprika 的 id（加自选时前端只存 symbol）。"""
    q = (query or "").strip()
    if not q:
        return []
    key = f"paprika:search:{q.lower()}"
    rows = _shared(key, 600,
                   lambda: _get_json("https://api.coinpaprika.com/v1/search?q=%s&c=currencies&limit=15"
                                     % urllib.parse.quote(q)))
    if isinstance(rows, dict):
        rows = rows.get("currencies") or []
    found = []
    for item in rows or []:
        if item.get("is_active") is False:
            continue
        symbol = str(item.get("symbol") or "").upper()
        if not symbol:
            continue
        found.append({"id": item.get("id"), "symbol": symbol,
                      "name": item.get("name"), "rank": item.get("rank")})
    return found[:12]


def _market_cap_pulse():
    try:
        global_data = _shared("paprika:global", 120,
                              lambda: _get_json("https://api.coinpaprika.com/v1/global"))
        return {"total_cap": _num(global_data.get("market_cap_usd")),
                "total_d1": _num(global_data.get("market_cap_change_24h")),
                "btc_dominance": _num(global_data.get("bitcoin_dominance_percentage")),
                "source": "coinpaprika"}
    except Exception:
        data = (_shared("cg:global", 300,
                        lambda: (_get_json("https://api.coingecko.com/api/v3/global") or {}).get("data") or {}))
        return {"total_cap": _num((data.get("total_market_cap") or {}).get("usd")),
                "total_d1": _num(data.get("market_cap_change_percentage_24h_usd")),
                "btc_dominance": _num((data.get("market_cap_percentage") or {}).get("btc")),
                "source": "coingecko"}


def fetch_pulse():
    try:
        rows = _coin_rows(5)
    except Exception:
        rows = _coingecko_rows(5)
    metrics = _market_cap_pulse()
    btc = next((row for row in rows if row["symbol"] == "BTC"), {})
    eth = next((row for row in rows if row["symbol"] == "ETH"), {})
    try:
        fng_rows = _shared("fng", 300,
                           lambda: (_get_json("https://api.alternative.me/fng/?limit=1") or {}).get("data") or [{}])
        fng_raw = fng_rows[0] if fng_rows else {}
        fng = {"value": int(fng_raw["value"]) if str(fng_raw.get("value", "")).isdigit() else None,
               "label": fng_raw.get("value_classification")}
    except Exception:
        fng = {"value": None, "label": None}
    return {
        "btc": {"price": btc.get("price"), "d1": btc.get("d1"), "h1": btc.get("h1"),
                "cap": btc.get("cap")},
        "eth": {"price": eth.get("price"), "d1": eth.get("d1"), "h1": eth.get("h1")},
        **metrics,
        "fng": fng,
    }


def _coingecko_markets(per_page: int = 25):
    return _shared("cg:markets:%d" % per_page, 60,
                   lambda: _get_json("https://api.coingecko.com/api/v3/coins/markets"
                                     f"?vs_currency=usd&order=market_cap_desc&per_page={per_page}&page=1"))


def _okx_tickers():
    rows = _shared("okx:tickers", 15, lambda: _okx("/api/v5/market/tickers?instType=SWAP"))
    return {row["instId"]: row for row in rows}


def _h1_change(inst_id: str):
    rows = _okx(f"/api/v5/market/candles?instId={inst_id}&bar=1H&limit=2")
    if not rows:
        return None
    open_px, close_px = _num(rows[0][1]), _num(rows[0][4])
    if not open_px or close_px is None:
        return None
    return (close_px / open_px - 1) * 100


def _safe_h1(inst_id):
    try:
        return _h1_change(inst_id)
    except Exception:
        return None


SECTORS = [("港股", "TVC:HSI"), ("原油", "ICEEUR:BRN1!"), ("A股", "SSE:000300"),
           ("贵金属", "TVC:GOLD"), ("美股", "NASDAQ:NDX")]
MACRO = [("美元指数", "TVC:DXY"), ("美债10Y", "TVC:US10Y"),
         ("离岸人民币", "FX_IDC:USDCNH"), ("VIX", "TVC:VIX")]
SCAN_COLS = ["close", "change", "Perf.W", "Perf.1M", "Perf.3M"]


def _tv_scan(tickers):
    body = {"symbols": {"tickers": tickers, "query": {"types": []}}, "columns": SCAN_COLS}
    payload = _curl_json(["-X", "POST", "-H", "Content-Type: application/json",
                          "-H", "Origin: https://www.tradingview.com",
                          "-H", "User-Agent: " + UA, "-d", json.dumps(body),
                          "https://scanner.tradingview.com/global/scan"])
    out = {}
    for row in payload.get("data", []):
        values = row["d"]
        out[row["s"]] = {"last": values[0], "d1": values[1], "d7": values[2],
                         "d30": values[3], "d90": values[4]}
    return out


def fetch_macro():
    raw = _tv_scan([ticker for _, ticker in MACRO])
    return {name: raw.get(ticker, {}) for name, ticker in MACRO}


def fetch_rotation():
    data = _tv_scan([ticker for _, ticker in SECTORS])
    rows = [dict(data.get(ticker) or {}, name=name) for name, ticker in SECTORS]
    btc = _okx("/api/v5/market/candles?instId=BTC-USDT-SWAP&bar=1D&limit=100")
    closes = [_num(row[4]) for row in reversed(btc)]
    closes = [c for c in closes if c]
    if closes:
        def ret(n):
            return (closes[-1] / closes[-1 - n] - 1) * 100 if len(closes) > n else None
        rows.append({"name": "加密货币", "last": closes[-1], "d1": ret(1), "d7": ret(7),
                     "d30": ret(30), "d90": ret(90)})
    good = [row for row in rows if row.get("d1") is not None]
    values = [0.4 * (row.get("d30") or 0) + 0.4 * (row.get("d7") or 0) + 0.2 * (row.get("d1") or 0)
              for row in good]
    low, high = (min(values), max(values)) if values else (0, 0)
    for row, value in zip(good, values):
        row["rs"] = round(20 + 80 * (value - low) / (high - low)) if high > low else 60
        row["composite"] = round(value, 2)
    for row in rows:
        if row.get("d1") is None:
            row["rs"] = None
    rows.sort(key=lambda item: -(item["rs"] if item["rs"] is not None else -1))
    return rows


_oi_cache = {"ts": 0, "map": {}}


def _oi_1h_map(ccys):
    """rubik 的 OI 历史只能按币种查；6 个主流币够用，90 秒共享一次。"""
    now = time.time()
    if now - _oi_cache["ts"] < 90:
        return _oi_cache["map"]
    result = {}

    def one(ccy):
        try:
            rows = _okx(f"/api/v5/rubik/stat/contracts/open-interest-volume?ccy={ccy}&period=1H")
            if len(rows) >= 2:
                latest, prev = _num(rows[0][1]), _num(rows[1][1])
                if latest and prev:
                    return ccy, (latest / prev - 1) * 100
        except Exception:
            return None
        return None

    with ThreadPoolExecutor(max_workers=6) as pool:
        for item in pool.map(one, ccys):
            if item:
                result[item[0]] = item[1]
    _oi_cache.update({"ts": now, "map": result})
    return result


def _long_short(ccy):
    rows = _okx(f"/api/v5/rubik/stat/contracts/long-short-account-ratio?ccy={ccy}&period=1H&limit=1")
    if not rows:
        return None
    ratio = _num(rows[0][1])
    if not ratio:
        return None
    return {"ratio": round(ratio, 3), "longPct": round(ratio / (1 + ratio) * 100, 1)}


def fetch_contracts():
    tickers = [row for row in _okx_tickers().values()
               if row["instId"].endswith("-USDT-SWAP")
               and row["instId"].split("-")[0] not in STOCK_SYMBOLS]
    for row in tickers:
        row["quoteVol"] = (_num(row.get("volCcy24h")) or 0) * (_num(row.get("last")) or 0)
    top = sorted(tickers, key=lambda row: -(row["quoteVol"] or 0))[:20]
    majors = top
    base_ccys = [row["instId"].split("-")[0] for row in majors[:6]]
    oi_map = _oi_1h_map(base_ccys)

    def detail(row):
        inst = row["instId"]
        price = _num(row.get("last"))
        result = {"symbol": inst.split("-")[0], "price": price,
                  "d1": None, "h1": None, "vol": row["quoteVol"], "vr": None,
                  "funding": None, "oi1h": None, "tags": [], "score": 0}
        open24 = _num(row.get("open24h"))
        if open24 and price:
            result["d1"] = (price / open24 - 1) * 100
        try:
            candles = _okx(f"/api/v5/market/candles?instId={inst}&bar=1H&limit=25")
        except Exception:
            candles = []
        if candles:
            last = candles[0]
            open_px, close_px = _num(last[1]), _num(last[4])
            if open_px and close_px:
                result["h1"] = (close_px / open_px - 1) * 100
            quote_vols = [(_num(c[6]) or 0) * (_num(c[4]) or 0) for c in candles]
            if len(quote_vols) > 1:
                prev = quote_vols[1:]
                avg = sum(prev) / len(prev)
                if avg:
                    result["vr"] = quote_vols[0] / avg
        try:
            funding_rows = _okx(f"/api/v5/public/funding-rate?instId={inst}")
            if funding_rows:
                result["funding"] = (_num(funding_rows[0].get("fundingRate")) or 0) * 100
        except Exception:
            pass
        result["oi1h"] = oi_map.get(result["symbol"])
        return result

    with ThreadPoolExecutor(max_workers=8) as pool:
        rows = list(pool.map(detail, majors))

    for row in rows:
        tags = []
        h1 = row.get("h1")
        if h1 is not None and h1 >= 3:
            tags.append("急涨")
        if h1 is not None and h1 <= -3:
            tags.append("急跌")
        if (row.get("vr") or 0) >= 2.5:
            tags.append("量能放大")
        if (row.get("funding") or 0) >= 0.1:
            tags.append("多头拥挤")
        if (row.get("funding") or 0) <= -0.1:
            tags.append("空头拥挤")
        if (row.get("oi1h") or 0) >= 5:
            tags.append("OI激增")
        if (row.get("oi1h") or 0) > 1 and (h1 or 0) > 0:
            tags.append("新多进场")
        if (row.get("oi1h") or 0) > 1 and (h1 or 0) < 0:
            tags.append("新空进场")
        row["tags"] = tags
        row["score"] = min(99, round(abs(h1 or 0) * 2.2 + min(row.get("vr") or 0, 8) * 4
                                     + abs(row.get("funding") or 0) * 60
                                     + min(abs(row.get("oi1h") or 0), 20) * 0.8))
    rows.sort(key=lambda row: -row["score"])
    rows = rows[:8]

    longshort = {}
    for ccy in ("BTC", "ETH"):
        try:
            longshort[ccy] = _long_short(ccy)
        except Exception:
            longshort[ccy] = None

    liquidation = {"long": 0.0, "short": 0.0, "window": 3600}
    now_ms = time.time() * 1000
    for uly in ("BTC-USDT", "ETH-USDT", "SOL-USDT"):
        try:
            groups = _okx(f"/api/v5/public/liquidation-orders?instType=SWAP&uly={uly}&state=filled")
        except Exception:
            continue
        for group in groups:
            for item in group.get("details") or []:
                ts = _num(item.get("ts")) or 0
                if now_ms - ts > liquidation["window"] * 1000:
                    continue
                size = (_num(item.get("sz")) or 0) * (_num(item.get("bkPx")) or 0)
                side = item.get("posSide") or ("long" if item.get("side") == "sell" else "short")
                if side in liquidation:
                    liquidation[side] += size

    return {"rows": rows[:12], "longshort": longshort, "liquidation": liquidation}


# --------------------------------------------------------------------- 引擎

class Provider:
    name = ""
    ttl = 60

    def __init__(self):
        self.data = None
        self.ts = 0.0
        self.error = None
        self.lock = threading.Lock()
        self.thread = None

    def fetch(self):
        raise NotImplementedError

    def refresh(self):
        try:
            data = self.fetch()
            with self.lock:
                self.data = data
                self.ts = time.time()
                self.error = None
        except Exception as exc:  # 保留旧数据，标记错误
            with self.lock:
                self.error = f"{type(exc).__name__}: {exc}"[:200]

    def loop(self):
        while True:
            self.refresh()
            time.sleep(self.ttl)

    def snapshot(self):
        with self.lock:
            age = int(time.time() - self.ts) if self.ts else None
            return {"data": self.data, "age": age,
                    "stale": bool(self.error) or age is None or age > self.ttl * 3,
                    "error": self.error}

    def start(self):
        if self.thread and self.thread.is_alive():
            return
        self.thread = threading.Thread(target=self.loop, name=f"trading-{self.name}", daemon=True)
        self.thread.start()


class Market(Provider):
    name, ttl = "market", 30
    def fetch(self):
        return fetch_market()


class Contracts(Provider):
    name, ttl = "contracts", 60
    def fetch(self):
        return fetch_contracts()


class Pulse(Provider):
    name, ttl = "pulse", 60
    def fetch(self):
        return fetch_pulse()


class Macro(Provider):
    name, ttl = "macro", 300
    def fetch(self):
        return fetch_macro()


class Rotation(Provider):
    name, ttl = "rotation", 300
    def fetch(self):
        return fetch_rotation()


PROVIDERS = {provider.name: provider for provider in
             (Market(), Contracts(), Pulse(), Macro(), Rotation())}

_started = False
_start_lock = threading.Lock()


def start():
    """幂等启动；WORKBENCH_TRADING=0 可关。"""
    import os
    global _started
    if os.environ.get("WORKBENCH_TRADING", "1").strip() != "1":
        return
    with _start_lock:
        if _started:
            return
        _started = True
        for provider in PROVIDERS.values():
            provider.start()


def snapshot():
    return {name: provider.snapshot() for name, provider in PROVIDERS.items()}
