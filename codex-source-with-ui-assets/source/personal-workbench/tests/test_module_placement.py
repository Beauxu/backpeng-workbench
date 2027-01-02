import json
import pathlib
import sqlite3
import unittest

import canvas_store as cs

MODULES = pathlib.Path(__file__).resolve().parents[1] / 'modules'
EXPECTED = {
    'body-log': ['identity'],
    'customers': ['identity'],
    'finance-assets': ['identity'],
    'fitness-overview': ['overview'],
    'habits': ['identity'],
    'mail': ['identity'],
    'materials': ['identity'],
    'meal-log': ['identity'],
    'notes': ['overview', 'identity'],
    'options-builder': ['identity'],
    'plans': ['overview'],
    'procedures': ['identity'],
    'progress': ['identity'],
    'remittance': ['toolbox'],
    'shifts': ['identity'],
    'spend-overview': ['overview'],
    'spend-tracker': ['identity'],
    'shortcuts': ['identity'],
    'study-exam': ['identity'],
    'study-memorize': ['identity'],
    'study-practice': ['identity'],
    'tasks': ['identity'],
    'trading-brief': ['overview'],
    'trading-market': ['identity'],
    'trading-position': ['identity'],
    'trading-rolling': ['identity'],
    'video': ['identity'],
    'workout': ['identity'],
    'x-feed': ['identity'],
}
EXPECTED_SCOPE = {
    'body-log': 'none',
    'customers': 'identity',
    'finance-assets': 'instance',
    'fitness-overview': 'none',
    'habits': 'instance',
    'mail': 'identity',
    'materials': 'identity',
    'meal-log': 'none',
    'notes': 'instance',
    'options-builder': 'instance',
    'plans': 'none',
    'procedures': 'none',
    'progress': 'none',
    'remittance': 'instance',
    'shifts': 'identity',
    'spend-overview': 'none',
    'spend-tracker': 'none',
    'shortcuts': 'identity',
    'study-exam': 'identity',
    'study-memorize': 'identity',
    'study-practice': 'identity',
    'tasks': 'identity',
    'trading-brief': 'none',
    'trading-market': 'none',
    'trading-position': 'none',
    'trading-rolling': 'none',
    'video': 'instance',
    'workout': 'none',
    'x-feed': 'instance',
}


class PlacementTests(unittest.TestCase):
    def test_overview_rejects_new_operation(self):
        db = sqlite3.connect(':memory:')
        db.executescript("CREATE TABLE app_settings(key TEXT PRIMARY KEY,value TEXT);"
                         "CREATE TABLE identities(id INTEGER,module_id TEXT,weekly_goal INTEGER);")
        layout, _ = cs.load(db, 'overview', 'admin')
        layout['instances'].append({
            'instance_id': 'w_new_mail', 'type_id': 'overview.mail', 'config': {},
            'desktop': {'x': 1, 'y': 30, 'w': 12, 'h': 20, 'z': 2},
            'mobile': {'x': 1, 'y': 30, 'w': 24, 'h': 20, 'z': 2},
        })
        with self.assertRaises(ValueError):
            cs.save(db, 'overview', layout, 'admin')
        db.close()

    def test_every_card_declares_one_strict_placement(self):
        actual = {}
        for path in sorted(MODULES.glob('*/manifest.json')):
            spec = json.loads(path.read_text(encoding='utf-8'))
            if spec.get('kind') != 'card':
                continue
            self.assertIn('placement', spec, path)
            self.assertIsInstance(spec['placement'], list, path)
            self.assertTrue(spec['placement'], path)
            self.assertTrue(set(spec['placement']) <= set(spec['surface']), path)
            actual[spec['id']] = spec['placement']
        self.assertEqual(actual, EXPECTED)

    def test_every_card_declares_data_scope(self):
        actual = {}
        for path in sorted(MODULES.glob('*/manifest.json')):
            spec = json.loads(path.read_text(encoding='utf-8'))
            if spec.get('kind') != 'card':
                continue
            self.assertIn(spec.get('data_scope'), ('instance', 'identity', 'none'), path)
            actual[spec['id']] = spec['data_scope']
        self.assertEqual(actual, EXPECTED_SCOPE)

    def test_catalog_exposes_data_scope(self):
        cards = {item['key']: item for item in cs.registered_cards('overview', 'admin')}
        self.assertEqual(cards['notes']['data_scope'], 'instance')
        self.assertEqual(cards['tasks']['data_scope'], 'identity')
        self.assertEqual(cards['trading-brief']['data_scope'], 'none')

    def test_overview_keeps_legacy_but_hides_operations_from_picker(self):
        cards = {item['key']: item for item in cs.registered_cards('overview', 'admin')}
        self.assertEqual(cards['notes']['placement'], ['overview', 'identity'])
        self.assertEqual(cards['mail']['placement'], ['identity'])
        self.assertEqual(cards['tasks']['placement'], ['identity'])
        self.assertEqual(cards['options-builder']['placement'], ['identity'])
        self.assertNotIn('x-feed', cards)
        self.assertNotIn('remittance', cards)

    def test_toolbox_contains_only_tools(self):
        cards = {item['key']: item for item in cs.registered_cards('toolbox', 'admin')}
        self.assertIn('remittance', cards)
        self.assertNotIn('procedures', cards)
        self.assertNotIn('x-feed', cards)
        self.assertNotIn('notes', cards)
        self.assertNotIn('mail', cards)

    def test_identity_contains_procedures(self):
        cards = {item['key']: item for item in cs.registered_cards('identity', 'admin')}
        self.assertIn('procedures', cards)
        self.assertEqual(cards['procedures']['placement'], ['identity'])


    def test_all_modules_use_back3_client_entry(self):
        root = pathlib.Path(__file__).resolve().parents[1]
        for path in sorted((root / "modules").glob("*/manifest.json")):
            manifest = json.loads(path.read_text())
            mid = manifest["id"]
            self.assertEqual(manifest.get("protocol"), "back/3", mid)
            self.assertEqual(manifest.get("api_version"), 3, mid)
            self.assertEqual(manifest.get("entry"), "client.js", mid)
            client = path.parent / "client.js"
            self.assertTrue(client.is_file(), mid)
            source = client.read_text()
            if manifest.get("kind") == "card":
                self.assertIn("ctx.slot('canvas.tile'", source, mid)
                self.assertIn("./module.js?v=", source, mid)

if __name__ == '__main__':
    unittest.main()
