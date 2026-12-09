"""汇率表归一化与缓存回退测试（不访问外网）。"""
import unittest
from unittest import mock

from services import finance


class FinanceNormalizeTest(unittest.TestCase):
    def test_fiat_uppercases_and_filters_bad_rows(self):
        payload = {
            "rates": {
                "cny": "7.12",
                "USD": 1,
                "eur": 0,
                "x": 3,
                "BAD CODE": 4,
                "jpy": "not-a-number",
            }
        }
        result = finance.normalize_fiat(payload)
        self.assertEqual(result, {"CNY": 7.12, "USD": 1.0})

    def test_crypto_parses_usdt_pairs_and_stablecoins(self):
        payload = {
            "data": [
                {"instId": "BTC-USDT", "last": "67000.5"},
                {"instId": "ETH-USDT", "last": "3200"},
                {"instId": "BTC-USD", "last": "1"},
                {"instId": "DOGE-USDT", "last": "0"},
            ]
        }
        result = finance.normalize_crypto(payload)
        self.assertEqual(result["BTC"], 67000.5)
        self.assertEqual(result["ETH"], 3200.0)
        self.assertEqual(result["USDT"], 1.0)
        self.assertEqual(result["USDC"], 1.0)
        self.assertNotIn("DOGE", result)

    def test_rates_returns_stale_cache_on_upstream_failure(self):
        finance.reset_cache()
        stale = {"base": "USD", "fiat": {"CNY": 7.1}, "crypto": {}, "fetched_at": "x"}
        finance._cache["payload"] = stale
        finance._cache["at"] = 1.0
        with mock.patch.object(finance, "_fetch_payload", side_effect=RuntimeError("down")):
            result = finance.rates(force=True)
        self.assertTrue(result.get("stale"))
        self.assertEqual(result["fiat"], {"CNY": 7.1})
        finance.reset_cache()


if __name__ == "__main__":
    unittest.main()
