from __future__ import annotations

import json
import sys
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

import server as workbench_server  # noqa: E402
from services import settings as settings_service  # noqa: E402


class IdentityOrderHelperTest(unittest.TestCase):
    def test_saved_order_wins_and_new_ids_append(self):
        rows = [{"id": 3}, {"id": 1}, {"id": 2}]
        ordered = workbench_server.order_identity_rows(rows, "[2,3]")
        self.assertEqual([row["id"] for row in ordered], [2, 3, 1])

    def test_bad_or_deleted_ids_are_ignored(self):
        rows = [{"id": 1}, {"id": 2}]
        ordered = workbench_server.order_identity_rows(rows, json.dumps([99, "2", True, 1]))
        self.assertEqual([row["id"] for row in ordered], [2, 1])

    def test_identity_icon_accepts_slug_or_processed_image(self):
        self.assertEqual(workbench_server.normalize_identity_icon(" Book "), "book")
        image = "data:image/webp;base64,UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEAAUAmJQBOgCHwAP7+4AAAAA=="
        self.assertEqual(workbench_server.normalize_identity_icon(image), image)
        self.assertIsNone(workbench_server.normalize_identity_icon("book icon"))
        self.assertIsNone(workbench_server.normalize_identity_icon("<svg>"))
        self.assertIsNone(workbench_server.normalize_identity_icon("data:image/svg+xml;base64,PHN2Zz4="))
        self.assertIsNone(workbench_server.normalize_identity_icon("data:image/png;base64," + "A" * (512 * 1024)))


class IdentityOrderSettingsTest(unittest.TestCase):
    def test_identity_order_is_stored_as_json(self):
        updates = settings_service.clean({"identity_order": [3, 1, 2]}, languages={"zh-CN"})
        self.assertEqual(updates, {"identity_order": "[3,1,2]"})

    def test_identity_order_rejects_duplicates_and_non_integers(self):
        with self.assertRaises(ValueError):
            settings_service.clean({"identity_order": [1, 1]}, languages={"zh-CN"})
        with self.assertRaises(ValueError):
            settings_service.clean({"identity_order": [1, "two"]}, languages={"zh-CN"})
        with self.assertRaises(ValueError):
            settings_service.clean({"identity_order": "1,2"}, languages={"zh-CN"})


if __name__ == "__main__":
    unittest.main()
