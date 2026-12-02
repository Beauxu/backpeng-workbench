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


SPOT_NAMES = {
    "BTC": "Bitcoin", "ETH": "Ethereum", "SOL": "Solana", "BNB": "BNB", "XRP": "XRP",
    "DOGE": "Dogecoin", "ADA": "Cardano", "TRX": "TRON", "AVAX": "Avalanche", "LINK": "Chainlink",
    "DOT": "Polkadot", "SUI": "Sui", "LTC": "Litecoin", "BCH": "Bitcoin Cash", "HBAR": "Hedera",
    "TON": "Toncoin", "SHIB": "Shiba Inu", "PEPE": "Pepe", "UNI": "Uniswap", "AAVE": "Aave",
    "ETC": "Ethereum Classic", "XLM": "Stellar", "ARB": "Arbitrum", "OP": "Optimism",
    "NEAR": "NEAR", "APT": "Aptos", "FIL": "Filecoin", "ATOM": "Cosmos", "INJ": "Injective",
    "WLD": "Worldcoin", "OKB": "OKB", "ZEC": "Zcash", "HYPE": "Hyperliquid",
}


def _okx_spot_rows(limit: int = 40):
    """聚合站限流时的降级源：OKX 现货成交额榜，价格/24h/高低/成交额仍可用。"""
    raw = _shared("okx:spot:tickers", 15, lambda: _okx("/api/v5/market/tickers?instType=SPOT"))
    rows = []
    for item in raw:
        inst = str(item.get("instId") or "")
        if not inst.endswith("-USDT"):
            continue
        symbol = inst[:-5]
        if symbol in STABLE_SYMBOLS or symbol.startswith("USD") or symbol in STOCK_SYMBOLS:
            continue
        price = _num(item.get("last"))
        open24 = _num(item.get("open24h"))
        if not price or not open24:
            continue
        rows.append({
            "symbol": symbol, "name": SPOT_NAMES.get(symbol, ""), "rank": None,
            "price": price, "cap": None,
            "d1": (price / open24 - 1) * 100, "h1": None, "d7": None,
            "high": _num(item.get("high24h")), "low": _num(item.get("low24h")),
            "volCcy": _num(item.get("volCcy24h")),
        })
    rows.sort(key=lambda row: -(row.get("volCcy") or 0))
    return rows[:limit]


def fetch_market():
    """取前 120 个币种；CoinPaprika → CoinGecko → OKX 三级降级。"""
    try:
        rows = _coin_rows(120)
    except Exception:
        try:
            rows = _coingecko_rows(120)
        except Exception:
            rows = _okx_spot_rows(40)
    return [row for row in rows
            if row["symbol"] not in STABLE_SYMBOLS and not row["symbol"].startswith("USD")][:120]


def _okx_tick(inst_id: str):
    """单个合约/现货最新价，短 TTL 共享，供前端 2-3 秒级刷新。"""
    key = f"okx:tick:{inst_id}"
    rows = _shared(key, 3, lambda: _okx(f"/api/v5/market/ticker?instId={inst_id}"))
    row = rows[0] if rows else {}
    last = _num(row.get("last"))
    open24 = _num(row.get("open24h"))
    change = (last - open24) / open24 * 100 if last and open24 else None
    return {"inst": inst_id, "price": last, "d1": change,
            "high": _num(row.get("high24h")), "low": _num(row.get("low24h")),
            "vol": _num(row.get("vol24h")), "volCcy": _num(row.get("volCcy24h")),
            "ts": _num(row.get("ts"))}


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
    try:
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
        if found:
            return found[:12]
    except Exception:
        pass
    # 聚合站限流时从 OKX 现货全量交易对里按代号/名称匹配，保证还能自己选币。
    needle = q.lower()
    found = []
    for row in _okx_spot_rows(400):
        symbol = str(row.get("symbol") or "").upper()
        name = str(row.get("name") or "")
        if needle in symbol.lower() or needle in name.lower():
            found.append({"id": symbol, "symbol": symbol, "name": name or symbol, "rank": row.get("rank")})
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
    metrics = _market_cap_pulse()
    try:
        fng_rows = _shared("fng", 300,
                           lambda: (_get_json("https://api.alternative.me/fng/?limit=1") or {}).get("data") or [{}])
        fng_raw = fng_rows[0] if fng_rows else {}
        fng = {"value": int(fng_raw["value"]) if str(fng_raw.get("value", "")).isdigit() else None,
               "label": fng_raw.get("value_classification")}
    except Exception:
        fng = {"value": None, "label": None}
    return {**metrics, "fng": fng}


def _coingecko_markets(per_page: int = 25):
    return _shared("cg:markets:%d" % per_page, 60,
                   lambda: _get_json("https://api.coingecko.com/api/v3/coins/markets"
                                     f"?vs_currency=usd&order=market_cap_desc&per_page={per_page}&page=1"))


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
             (Market(), Pulse(), Macro(), Rotation())}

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
