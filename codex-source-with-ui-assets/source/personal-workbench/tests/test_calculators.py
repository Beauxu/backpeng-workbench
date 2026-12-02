"""仓位 / 滚仓计算器的数值测试。"""
import unittest

from services import calculators


class PositionCalculatorTest(unittest.TestCase):
    def base(self, **overrides):
        payload = {
            "direction": "long",
            "symbol": "BTC",
            "balance": "10000",
            "maxLoss": "100",
            "entry": "27050",
            "stop": "26000",
            "target": "35000",
            "leverage": "1",
            "fee": "0.05",
            "discount": "0.04",
            "qtyPrecision": "4",
        }
        payload.update(overrides)
        return calculators.position(payload)

    def test_reference_case(self):
        result = self.base()
        self.assertTrue(result["ok"])
        self.assertEqual(result["qty"], "0.0928")
        self.assertEqual(result["notional"], "2510.24")
        self.assertEqual(result["margin"], "2510.24")
        self.assertEqual(result["fees"], "2.51024")
        self.assertEqual(result["loss"], "99.95024")
        self.assertEqual(result["profit"], "735.24976")
        self.assertAlmostEqual(float(result["rr"]), 7.356158024232858, places=12)
        self.assertEqual(result["riskPctActual"], "0.9995024")
        self.assertEqual(result["marginPct"], "25.1024")

    def test_short_direction_and_target(self):
        result = self.base(direction="short", entry="100", stop="110", target="80", leverage="5")
        self.assertTrue(result["ok"])
        self.assertGreater(float(result["profit"]), 0)
        self.assertGreater(float(result["rr"]), 0)

    def test_rejects_wrong_stop_side(self):
        result = self.base(stop="28000")
        self.assertFalse(result["ok"])
        self.assertTrue(any(item["field"] == "stop" for item in result["errors"]))

    def test_rejects_max_loss_over_balance(self):
        result = self.base(maxLoss="10001")
        self.assertFalse(result["ok"])
        self.assertTrue(any(item["field"] == "maxLoss" for item in result["errors"]))

    def test_rejects_zero_quantity_after_rounding(self):
        result = self.base(balance="10", maxLoss="0.00001", qtyPrecision="8")
        self.assertFalse(result["ok"])
        self.assertTrue(any(item["field"] == "qtyPrecision" for item in result["errors"]))

    def test_precision_above_symbol_default(self):
        result = self.base(symbol="ETH", qtyPrecision="3")
        self.assertTrue(result["ok"])
        self.assertEqual(result["qty"], "0.092")


class RollingCalculatorTest(unittest.TestCase):
    def base(self, **overrides):
        payload = {
            "mode": "usdt",
            "direction": "long",
            "exchange": "binance",
            "coin": "DOGE",
            "price": "0.1",
            "capital": "10000",
            "fee": "0.05",
            "discount": "0.04",
            "levels": [{"leverage": 25}, {"leverage": 20}, {"leverage": 20}],
        }
        payload.update(overrides)
        return calculators.rolling(payload)

    def test_usdt_long_reference(self):
        result = self.base()
        self.assertTrue(result["ok"])
        self.assertEqual(result["initialUsd"], "10000")
        self.assertEqual(result["finalUsd"], "80000")
        self.assertEqual(result["finalCapital"], "80000")
        self.assertEqual(result["finalTarget"], "0.11466")
        self.assertEqual(result["multiple"], "8")
        self.assertEqual(result["priceChangePct"], "14.66")
        self.assertEqual(result["totalFeeOriginal"], "1485")
        self.assertEqual(result["totalFeeDiscount"], "1188")
        self.assertEqual(result["netUsd"], "78812")
        self.assertEqual(result["rows"][0]["target"], "0.104")
        self.assertEqual(result["rows"][0]["notional"], "250000")
        self.assertEqual(result["rows"][0]["quantity"], "2500000")

    def test_coin_long_reference(self):
        result = self.base(mode="coin", levels=[{"leverage": 2}])
        self.assertTrue(result["ok"])
        self.assertEqual(result["initialUsd"], "1000")
        self.assertEqual(result["finalUsd"], "4000")
        self.assertEqual(result["finalCapital"], "20000")
        self.assertEqual(result["finalTarget"], "0.2")
        self.assertEqual(result["multiple"], "4")
        self.assertEqual(result["totalFeeOriginal"], "15")
        self.assertEqual(result["totalFeeDiscount"], "12")
        self.assertEqual(result["rows"][0]["pnl"], "10000")
        self.assertEqual(result["rows"][0]["quantity"], "20000")

    def test_usdt_short_reference(self):
        result = self.base(direction="short", levels=[{"leverage": 2}])
        self.assertTrue(result["ok"])
        self.assertEqual(result["finalTarget"], "0.05")
        self.assertEqual(result["multiple"], "2")

    def test_coin_long_one_x_is_rejected(self):
        result = self.base(mode="coin", levels=[{"leverage": 1}])
        self.assertFalse(result["ok"])
        self.assertTrue(result["errors"])

    def test_usdt_short_one_x_is_rejected(self):
        result = self.base(direction="short", levels=[{"leverage": 1}])
        self.assertFalse(result["ok"])
        self.assertTrue(result["errors"])

    def test_manual_entry_override(self):
        result = self.base(
            mode="coin",
            direction="short",
            price="1.5",
            capital="500",
            levels=[{"leverage": 1}, {"leverage": 3, "entry": "1.6"}],
        )
        self.assertTrue(result["ok"])
        self.assertEqual(result["rows"][1]["entry"], "1.6")
        self.assertTrue(result["rows"][1]["overridden"])
        self.assertAlmostEqual(float(result["finalTarget"]), 1.2, places=12)

    def test_rejects_bad_fee_order(self):
        result = self.base(discount="0.10")
        self.assertFalse(result["ok"])
        self.assertTrue(any(item["field"] == "discount" for item in result["errors"]))

    def test_decimal_has_no_binary_float_noise(self):
        result = self.base(
            mode="usdt",
            direction="long",
            price="0.1",
            capital="10000",
            levels=[{"leverage": 3}],
        )
        self.assertAlmostEqual(float(result["rows"][0]["target"]), 0.1333333333333333, places=15)
        self.assertEqual(result["finalUsd"], "20000")


if __name__ == "__main__":
    unittest.main()
