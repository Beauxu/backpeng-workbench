"""国内行情数据线：A 股 / ETF / 指数报价、基金净值与代码搜索。

数据源（均为公开只读接口，不接券商账户）：
- qt.gtimg.cn：腾讯行情，批量股票/ETF/指数报价，以及开放式基金最新净值；
- smartbox.gtimg.cn：腾讯代码搜索，返回股票、ETF、LOF、开放式基金；
- api.fund.eastmoney.com：天天基金历史净值，作为基金净值的补充/回退。

服务端做缓存与字段归一化，前端只拿稳定的 JSON 结构。
本模块不读取任何账户、持仓或交易权限。
"""
from __future__ import annotations

import json
import re
import threading
import time
import urllib.parse
import urllib.request

from services import quote_health

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)
QUOTE_URL = "https://qt.gtimg.cn/q="
SEARCH_URL = "https://smartbox.gtimg.cn/s3/"
FUND_HISTORY_URL = "https://api.fund.eastmoney.com/f10/lsjz"
REQUEST_TIMEOUT = 12
QUOTE_TTL = 8
FUND_TTL = 300
SEARCH_TTL = 600

_cache: dict = {}
_cache_lock = threading.Lock()


def _get_text(url: str, *, encoding: str = "gbk", referer: str = "https://gu.qq.com/") -> str:
    request = urllib.request.Request(
        url,
        headers={
            "User-Agent": UA,
            "Referer": referer,
            "Accept": "*/*",
            "Accept-Encoding": "identity",
        },
    )
    with urllib.request.urlopen(request, timeout=REQUEST_TIMEOUT) as response:
        return response.read().decode(encoding, "replace")


def _cached(key: str, ttl: int, fetch, *, force: bool = False):
    now = time.time()
    with _cache_lock:
        item = _cache.get(key)
        if not force and item and now - item[0] < ttl:
            return item[1]
    value = fetch()
    with _cache_lock:
        _cache[key] = (time.time(), value)
    return value


def _num(value):
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    if number != number or number in (float("inf"), float("-inf")):
        return None
    return number


def _decode_hint(value: str) -> str:
    """腾讯搜索把中文写成 \\uXXXX；json 解码一次即可。"""
    try:
        return json.loads(f'"{value}"')
    except Exception:
        return value


def _tencent_time(value: str) -> str:
    value = str(value or "").strip()
    if re.fullmatch(r"\d{14}", value):
        return f"{value[:4]}-{value[4:6]}-{value[6:8]} {value[8:10]}:{value[10:12]}:{value[12:]}"
    return value


def normalize_symbol(raw) -> str:
    """把 600519 / sh600519 / 000001 归一成腾讯行情代码。"""
    value = str(raw or "").strip().lower()
    if re.fullmatch(r"(sh|sz|bj)\d{6}", value):
        return value
    if not re.fullmatch(r"\d{6}", value):
        return ""
    if value[0] in "569":
        return "sh" + value
    if value[0] in "0123":
        return "sz" + value
    if value[0] in "48":
        return "bj" + value
    return ""


def normalize_fund_code(raw) -> str:
    value = str(raw or "").strip().lower()
    value = re.sub(r"^(jj|sh|sz|of)", "", value)
    return value if re.fullmatch(r"\d{6}", value) else ""


def _kind(type_label: str) -> str:
    label = str(type_label or "").upper()
    if label.startswith("GP"):
        return "stock"
    return {
        "ETF": "etf",
        "ZS": "index",
        "LOF": "lof",
        "KJ": "fund",
    }.get(label, "other")


def parse_quotes(raw: str) -> list[dict]:
    """解析腾讯 v_sh600519="..." 批量行情。"""
    items = []
    for match in re.finditer(r'v_((?:sh|sz|bj)\d{6})="([^"]*)";', raw or ""):
        fields = match.group(2).split("~")
        if len(fields) < 35:
            continue
        price = _num(fields[3])
        if price is None:
            continue
        type_label = fields[61] if len(fields) > 61 else ""
        items.append({
            "symbol": match.group(1),
            "code": fields[2],
            "name": fields[1],
            "market": match.group(1)[:2],
            "kind": _kind(type_label),
            "type": type_label,
            "currency": "CNY",
            "price": price,
            "prev_close": _num(fields[4]),
            "open": _num(fields[5]),
            "change": _num(fields[31]),
            "change_pct": _num(fields[32]),
            "high": _num(fields[33]),
            "low": _num(fields[34]),
            "volume_lots": _num(fields[36]),
            "amount_wan": _num(fields[37]),
            "turnover_pct": _num(fields[38]),
            "pe": _num(fields[39]),
            "as_of": _tencent_time(fields[30]),
            "source": "tencent",
        })
    return items


def quotes(symbols, *, force: bool = False) -> list[dict]:
    normalized = []
    for raw in symbols or []:
        symbol = normalize_symbol(raw)
        if symbol and symbol not in normalized:
            normalized.append(symbol)
    if not normalized:
        return []
    normalized = normalized[:40]
    key = "quotes:" + ",".join(normalized)
    try:
        raw = _cached(key, QUOTE_TTL, lambda: _get_text(QUOTE_URL + ",".join(normalized)), force=force)
    except Exception as exc:
        quote_health.record("tencent", False, str(exc))
        raise
    quote_health.record("tencent", True)
    return parse_quotes(raw)


def parse_funds(raw: str) -> list[dict]:
    """解析腾讯 v_jj161725="代码~名称~...~单位净值~累计净值~日涨跌~日期";"""
    items = []
    for match in re.finditer(r'v_jj(\d{6})="([^"]*)";', raw or ""):
        fields = match.group(2).split("~")
        if len(fields) < 9:
            continue
        nav = _num(fields[5])
        if nav is None or nav <= 0:
            continue
        items.append({
            "symbol": "jj" + match.group(1),
            "code": match.group(1),
            "name": fields[1],
            "market": "fund",
            "kind": "fund",
            "type": "KJ",
            "currency": "CNY",
            "nav": nav,
            "accumulated_nav": _num(fields[6]),
            "change_pct": _num(fields[7]),
            "date": fields[8],
            "source": "tencent",
        })
    return items


def _eastmoney_latest(code: str) -> dict | None:
    payload = json.loads(_get_text(
        f"{FUND_HISTORY_URL}?fundCode={urllib.parse.quote(code)}&pageIndex=1&pageSize=1",
        encoding="utf-8",
        referer="https://fund.eastmoney.com/",
    ))
    rows = ((payload.get("Data") or {}).get("LSJZList") or []) if isinstance(payload, dict) else []
    if not rows:
        return None
    row = rows[0]
    nav = _num(row.get("DWJZ"))
    if nav is None:
        return None
    return {
        "symbol": "jj" + code,
        "code": code,
        "name": "",
        "market": "fund",
        "kind": "fund",
        "type": "KJ",
        "currency": "CNY",
        "nav": nav,
        "accumulated_nav": _num(row.get("LJJZ")),
        "change_pct": _num(row.get("JZZZL")),
        "date": str(row.get("FSRQ") or ""),
        "source": "eastmoney",
    }


def funds(codes, *, force: bool = False) -> list[dict]:
    normalized = []
    for raw in codes or []:
        code = normalize_fund_code(raw)
        if code and code not in normalized:
            normalized.append(code)
    if not normalized:
        return []
    normalized = normalized[:40]
    key = "funds:" + ",".join(normalized)
    try:
        raw = _cached(key, FUND_TTL, lambda: _get_text(QUOTE_URL + ",".join("jj" + code for code in normalized)), force=force)
    except Exception as exc:
        quote_health.record("tencent", False, str(exc))
        raise
    quote_health.record("tencent", True)
    items = parse_funds(raw)
    seen = {item["code"] for item in items}
    for code in normalized:
        if code in seen:
            continue
        try:
            item = _eastmoney_latest(code)
        except Exception:
            item = None
        if item:
            items.append(item)
    return items


def fund_history(code, limit=30) -> list[dict]:
    fund_code = normalize_fund_code(code)
    if not fund_code:
        return []
    try:
        size = max(1, min(120, int(limit)))
    except (TypeError, ValueError):
        size = 30
    key = f"fund-history:{fund_code}:{size}"
    def fetch():
        payload = json.loads(_get_text(
            f"{FUND_HISTORY_URL}?fundCode={urllib.parse.quote(fund_code)}&pageIndex=1&pageSize={size}",
            encoding="utf-8",
            referer="https://fund.eastmoney.com/",
        ))
        rows = ((payload.get("Data") or {}).get("LSJZList") or []) if isinstance(payload, dict) else []
        result = []
        for row in rows:
            nav = _num(row.get("DWJZ"))
            if nav is None:
                continue
            result.append({
                "date": str(row.get("FSRQ") or ""),
                "nav": nav,
                "accumulated_nav": _num(row.get("LJJZ")),
                "change_pct": _num(row.get("JZZZL")),
            })
        return result
    return _cached(key, FUND_TTL, fetch)


def parse_search(raw: str) -> list[dict]:
    """解析腾讯 v_hint="sh~600519~贵州茅台~gzmt~GP-A^..."。"""
    match = re.search(r'v_hint="(.*)"\s*;?\s*$', raw or "", re.S)
    if not match:
        return []
    items = []
    for row in match.group(1).split("^"):
        fields = row.split("~")
        if len(fields) < 5:
            continue
        market, code, name, pinyin, type_label = fields[:5]
        if market not in {"sh", "sz", "bj", "jj"} or not re.fullmatch(r"\d{6}", code):
            continue
        kind = _kind(type_label)
        items.append({
            "symbol": market + code,
            "code": code,
            "name": _decode_hint(name),
            "pinyin": pinyin,
            "market": market,
            "kind": kind,
            "type": type_label,
        })
    return items[:20]


def _eastmoney_search(query: str) -> list[dict]:
    payload = json.loads(_get_text(
        "https://fundsuggest.eastmoney.com/FundSearch/api/FundSearchAPI.ashx?m=1&key="
        + urllib.parse.quote(query),
        encoding="utf-8",
        referer="https://fund.eastmoney.com/",
    ))
    rows = payload.get("Datas") if isinstance(payload, dict) else []
    result = []
    for row in rows or []:
        code = str(row.get("CODE") or "").strip()
        if not re.fullmatch(r"\d{6}", code):
            continue
        base = row.get("FundBaseInfo") or {}
        if not isinstance(base, dict) or not base:
            continue
        item = {
            "symbol": "jj" + code,
            "code": code,
            "name": str(row.get("NAME") or base.get("SHORTNAME") or code),
            "pinyin": str(row.get("JP") or ""),
            "market": "jj",
            "kind": "fund",
            "type": "KJ",
            "category": str(row.get("CATEGORYDESC") or "基金"),
        }
        nav = _num(base.get("DWJZ"))
        if nav is not None:
            item["nav"] = nav
            item["date"] = str(base.get("FSRQ") or "")
        result.append(item)
    return result


def search(query: str) -> list[dict]:
    q = str(query or "").strip()
    if not q:
        return []

    def fetch():
        items = []
        try:
            items.extend(parse_search(_get_text(
                SEARCH_URL + "?q=" + urllib.parse.quote(q) + "&t=all"
            )))
        except Exception:
            pass
        try:
            items.extend(_eastmoney_search(q))
        except Exception:
            pass
        seen = set()
        unique = []
        for item in items:
            if item["symbol"] in seen:
                continue
            seen.add(item["symbol"])
            unique.append(item)
        return unique[:20]

    return _cached("search:" + q.lower(), SEARCH_TTL, fetch)


def reset_cache() -> None:
    with _cache_lock:
        _cache.clear()
