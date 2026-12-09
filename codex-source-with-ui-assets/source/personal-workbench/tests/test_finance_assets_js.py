from __future__ import annotations

import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
TEST = ROOT / "tests" / "finance_assets_pure.test.mjs"


class FinanceAssetsPureTest(unittest.TestCase):
    def test_interest_and_history_helpers(self):
        node = shutil.which("node")
        if not node:
            self.skipTest("Node.js is unavailable")
        result = subprocess.run(
            [node, "--experimental-default-type=module", str(TEST)],
            cwd=ROOT,
            text=True,
            capture_output=True,
            timeout=30,
        )
        self.assertEqual(result.returncode, 0, result.stderr or result.stdout)
        self.assertIn("finance-assets pure tests ok", result.stdout)


if __name__ == "__main__":
    unittest.main()
