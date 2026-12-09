from __future__ import annotations

import unittest

from services import quote_health


class QuoteHealthTest(unittest.TestCase):
    def setUp(self):
        quote_health._states.clear()

    def test_success_clears_backoff_and_failure_records_error(self):
        quote_health.record("demo", False, "timeout")
        state = quote_health.snapshot()["providers"][0]
        self.assertFalse(state["ok"])
        self.assertEqual(state["failures"], 1)
        self.assertEqual(state["last_error"], "timeout")
        self.assertGreater(state["backoff_remaining"], 0)
        self.assertFalse(quote_health.available("demo"))

        quote_health.record("demo", True)
        state = quote_health.snapshot()["providers"][0]
        self.assertTrue(state["ok"])
        self.assertEqual(state["failures"], 0)
        self.assertEqual(state["backoff_remaining"], 0)
        self.assertTrue(quote_health.available("demo"))

    def test_backoff_is_capped(self):
        for _ in range(20):
            quote_health.record("demo", False, "down")
        state = quote_health.snapshot()["providers"][0]
        self.assertGreaterEqual(state["failures"], 20)
        self.assertLessEqual(state["backoff_remaining"], 300)


if __name__ == "__main__":
    unittest.main()
