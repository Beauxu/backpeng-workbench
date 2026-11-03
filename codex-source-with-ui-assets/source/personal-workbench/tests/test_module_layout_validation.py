from __future__ import annotations

import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
import server as workbench_server


class ModuleLayoutValidationTest(unittest.TestCase):
    def setUp(self):
        self.layout = {
            "version": 2,
            "desktop": {"widgets": {
                "summary": {"x": 1, "y": 1, "w": 12, "h": 5},
                "tasks": {"x": 1, "y": 7, "w": 8, "h": 14},
                "plan": {"x": 9, "y": 7, "w": 4, "h": 12},
            }},
            "mobile": {"widgets": {
                "summary": {"order": 1, "height": None},
                "tasks": {"order": 2, "height": 420},
                "plan": {"order": 3, "height": None},
            }},
        }

    def test_valid_module_layout_is_normalized_without_losing_profiles(self):
        self.assertEqual(workbench_server.validate_module_layout(self.layout), self.layout)

    def test_overlapping_desktop_widgets_are_rejected(self):
        self.layout["desktop"]["widgets"]["plan"]["x"] = 8
        with self.assertRaises(ValueError):
            workbench_server.validate_module_layout(self.layout)

    def test_duplicate_mobile_order_is_rejected(self):
        self.layout["mobile"]["widgets"]["plan"]["order"] = 2
        with self.assertRaises(ValueError):
            workbench_server.validate_module_layout(self.layout)

    def test_profiles_must_have_the_same_widget_set(self):
        del self.layout["mobile"]["widgets"]["plan"]
        with self.assertRaises(ValueError):
            workbench_server.validate_module_layout(self.layout)


if __name__ == "__main__":
    unittest.main()
