import json
import unittest
from unittest import mock

from services import global_market


class Response:
    def __init__(self, payload):
        self.payload = payload

    def read(self):
        return json.dumps(self.payload).encode("utf-8")

    def __enter__(self):
        return self

    def __exit__(self, *args):
        return False


def chart_payload(symbol="AAPL", price=352.3, currency="USD"):
    return {
        "chart": {
            "result": [{
                "meta": {
                    "symbol": symbol,
                    "longName": "Apple Inc.",
                    "regularMarketPrice": price,
                    "chartPreviousClose": 354.05,
                    "regularMarketTime": 1796828033,
                    "currency": currency,
                    "fullExchangeName": "NasdaqGS",
                }
            }],
            "error": None,
        }
    }


class GlobalMarketTests(unittest.TestCase):
    def test_normalize_symbol(self):
        self.assertEqual(global_market.normalize_symbol(" aapl "), "AAPL")
        self.assertEqual(global_market.normalize_symbol("BRK.B"), "BRK-B")
        self.assertEqual(global_market.normalize_symbol("0700.HK"), "0700.HK")
        self.assertEqual(global_market.normalize_symbol("NASDAQ:MSFT"), "MSFT")
        self.assertEqual(global_market.normalize_symbol("bad/symbol"), "")

    def test_fetch_once_parses_quote(self):
        with mock.patch("urllib.request.urlopen", return_value=Response(chart_payload())):
            quote = global_market._fetch_once("AAPL", "https://example.test/")
        self.assertEqual(quote["symbol"], "AAPL")
        self.assertEqual(quote["price"], 352.3)
        self.assertAlmostEqual(quote["change"], -1.75, places=6)
        self.assertEqual(quote["currency"], "USD")
        self.assertEqual(quote["source"], "yahoo")

    def test_fetch_once_converts_lse_pence(self):
        with mock.patch("urllib.request.urlopen", return_value=Response(chart_payload("VOD.L", 123.4, "GBp"))):
            quote = global_market._fetch_once("VOD.L", "https://example.test/")
        self.assertAlmostEqual(quote["price"], 1.234, places=6)
        self.assertEqual(quote["currency"], "GBP")

    def test_force_refresh_bypasses_cache(self):
        calls = []

        def fake_fetch(symbol):
            calls.append(symbol)
            return {"symbol": symbol, "price": 1, "currency": "USD"}

        with mock.patch.object(global_market, "_fetch", side_effect=fake_fetch):
            global_market._cache.clear()
            global_market.quotes(["AAPL"])
            global_market.quotes(["AAPL"])
            global_market.quotes(["AAPL"], force=True)
        self.assertEqual(calls, ["AAPL", "AAPL"])

    def test_quotes_deduplicates_and_reports_errors(self):
        def fake_fetch(symbol):
            if symbol == "BAD":
                raise RuntimeError("no quote")
            return {"symbol": symbol, "price": 1, "currency": "USD"}

        with mock.patch.object(global_market, "_fetch", side_effect=fake_fetch):
            global_market._cache.clear()
            items = global_market.quotes(["AAPL", "AAPL", "BRK.B", "BAD"])
        self.assertEqual([item["symbol"] for item in items], ["AAPL", "BRK-B", "BAD"])
        self.assertIn("error", items[-1])


if __name__ == "__main__":
    unittest.main()
