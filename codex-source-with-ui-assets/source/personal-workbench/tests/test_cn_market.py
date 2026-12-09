"""国内行情解析测试（不访问外网）。"""
import json
import unittest
from unittest import mock

from services import cn_market


def stock_line():
    fields = [""] * 88
    fields[1] = "贵州茅台"
    fields[2] = "600519"
    fields[3] = "1523.00"
    fields[4] = "1502.00"
    fields[5] = "1510.00"
    fields[30] = "20261209161449"
    fields[31] = "21.00"
    fields[32] = "1.40"
    fields[33] = "1529.50"
    fields[34] = "1503.10"
    fields[36] = "31394"
    fields[37] = "476774"
    fields[38] = "0.25"
    fields[39] = "23.17"
    fields[61] = "GP-A"
    return 'v_sh600519="' + "~".join(fields) + '";'


class CnMarketParseTest(unittest.TestCase):
    def test_normalize_symbol(self):
        self.assertEqual(cn_market.normalize_symbol("600519"), "sh600519")
        self.assertEqual(cn_market.normalize_symbol("000001"), "sz000001")
        self.assertEqual(cn_market.normalize_symbol("510300"), "sh510300")
        self.assertEqual(cn_market.normalize_symbol("430047"), "bj430047")
        self.assertEqual(cn_market.normalize_symbol("sh000001"), "sh000001")
        self.assertEqual(cn_market.normalize_symbol("AAPL"), "")

    def test_normalize_fund_code(self):
        self.assertEqual(cn_market.normalize_fund_code("161725"), "161725")
        self.assertEqual(cn_market.normalize_fund_code("jj161725"), "161725")
        self.assertEqual(cn_market.normalize_fund_code("sz161725"), "161725")
        self.assertEqual(cn_market.normalize_fund_code("abc"), "")

    def test_force_refresh_bypasses_quote_cache(self):
        cn_market.reset_cache()
        calls = []

        def fake_get(url, **kwargs):
            calls.append(url)
            return stock_line()

        with mock.patch.object(cn_market, "_get_text", side_effect=fake_get):
            first = cn_market.quotes(["600519"])
            second = cn_market.quotes(["600519"])
            third = cn_market.quotes(["600519"], force=True)
        self.assertEqual(first[0]["price"], 1523.0)
        self.assertEqual(second[0]["price"], 1523.0)
        self.assertEqual(third[0]["price"], 1523.0)
        self.assertEqual(len(calls), 2)

    def test_parse_stock_quote(self):
        items = cn_market.parse_quotes(stock_line())
        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["symbol"], "sh600519")
        self.assertEqual(item["name"], "贵州茅台")
        self.assertEqual(item["kind"], "stock")
        self.assertEqual(item["price"], 1523.0)
        self.assertEqual(item["change_pct"], 1.4)
        self.assertEqual(item["as_of"], "2026-12-09 16:14:49")

    def test_parse_fund_nav(self):
        raw = 'v_jj161725="161725~招商中证白酒指数A~0.0000~0.0000~~0.6180~2.3341~-0.3065~2026-12-09~";'
        items = cn_market.parse_funds(raw)
        self.assertEqual(len(items), 1)
        item = items[0]
        self.assertEqual(item["code"], "161725")
        self.assertEqual(item["nav"], 0.618)
        self.assertEqual(item["change_pct"], -0.3065)

    def test_parse_search_escaped_name_and_domestic_only(self):
        raw = (
            r'v_hint="sh~600519~\u8d35\u5dde\u8305\u53f0~gzmt~GP-A'
            r'^hk~03189~\u6613\u65b9\u8fbe\u767d\u9152~yfdbj~GP'
            r'^jj~161725~\u62db\u5546\u4e2d\u8bc1\u767d\u9152\u6307\u6570A~zszzbjzsa~KJ"'
        )
        items = cn_market.parse_search(raw)
        self.assertEqual([item["symbol"] for item in items], ["sh600519", "jj161725"])
        self.assertEqual(items[0]["name"], "贵州茅台")
        self.assertEqual(items[0]["kind"], "stock")
        self.assertEqual(items[1]["kind"], "fund")

    def test_fund_history_parsing(self):
        payload = {"Data": {"LSJZList": [
            {"FSRQ": "2026-12-09", "DWJZ": "0.6180", "LJJZ": "2.3341", "JZZZL": "-0.31"},
        ]}}
        cn_market.reset_cache()
        with mock.patch.object(cn_market, "_get_text", return_value=json.dumps(payload)):
            rows = cn_market.fund_history("161725", 1)
        self.assertEqual(rows, [{
            "date": "2026-12-09", "nav": 0.618,
            "accumulated_nav": 2.3341, "change_pct": -0.31,
        }])


if __name__ == "__main__":
    unittest.main()
