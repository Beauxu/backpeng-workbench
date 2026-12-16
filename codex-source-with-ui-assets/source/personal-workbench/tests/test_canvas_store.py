import copy
import json
import sqlite3
import unittest
import canvas_store as cs

class CanvasTests(unittest.TestCase):
    def setUp(self):
        self.db=sqlite3.connect(':memory:')
        self.db.executescript("CREATE TABLE app_settings(key TEXT PRIMARY KEY,value TEXT);CREATE TABLE identities(id INTEGER,module_id TEXT,weekly_goal INTEGER);INSERT INTO identities VALUES(1,'learner',3),(2,'worker',3);")
    def tearDown(self):self.db.close()
    def test_defaults_and_empty_roundtrip(self):
        for surface in cs.DEFINITIONS:
            cid=surface if surface in ('overview','toolbox','tool-device') else 'identity-template:'+surface
            layout,_=cs.load(self.db,cid,'admin');cs.save(self.db,cid,layout,'admin')
        layout,_=cs.load(self.db,'overview','admin');layout['instances']=[]
        cs.save(self.db,'overview',layout,'admin')
        self.assertEqual(cs.load(self.db,'overview','admin')[0]['instances'],[])
    def test_new_identity_defaults_and_stays_independent(self):
        a,following=cs.load(self.db,'identity:2','admin')
        self.assertFalse(following)
        self.assertEqual([i['type_id'] for i in a['instances']],['identity.tasks'])
        cs.save(self.db,'identity:2',a,'admin')
        a['instances'][0]['config']['settings']['weeklyGoal']=7
        cs.save(self.db,'identity:2',a,'admin')
        again,_=cs.load(self.db,'identity:2','admin')
        self.assertEqual(again['instances'][0]['config']['settings']['weeklyGoal'],7)
        self.assertFalse(cs.load(self.db,'identity:2','admin')[0]['instances'][0].get('legacy'))
    def test_legacy_weekly_goal_is_injected_into_progress(self):
        a,_=cs.load(self.db,'identity:2','admin')
        item=a['instances'][0]
        item['type_id']='identity.progress'
        item['config']={'settings':{}}
        cs.save(self.db,'identity:2',a,'admin')
        again,_=cs.load(self.db,'identity:2','admin')
        self.assertEqual(again['instances'][0]['config']['settings']['weeklyGoal'],3)

    def test_overlap_and_mobile_validation(self):
        a,_=cs.load(self.db,'overview','admin')
        second=copy.deepcopy(a['instances'][0]);second['instance_id']='w_ov_notes';second['type_id']='overview.notes';second['config']={'settings':{}}
        a['instances'].append(second);a['instances'][1]['mobile']=copy.deepcopy(a['instances'][0]['mobile'])
        with self.assertRaises(ValueError):cs.save(self.db,'overview',a,'admin')
        a['canvas']['allow_overlap']=True;cs.save(self.db,'overview',a,'admin')
        a['instances'][0]['desktop']['w']=True
        with self.assertRaises(ValueError):cs.save(self.db,'overview',a,'admin')
    def test_wrong_target_and_unknown_identity_are_rejected(self):
        a,_=cs.load(self.db,'overview','admin')
        with self.assertRaises(ValueError):cs.save(self.db,'toolbox',a,'admin')
        with self.assertRaises(ValueError):cs.load(self.db,'identity:999','admin')
    def test_manifest_cards_are_cataloged_and_single_instance_is_enforced(self):
        items=cs.catalog('overview','admin')
        plans=next(item for item in items if item['key']=='plans')
        self.assertTrue(plans['entry'].startswith('/modules/plans/client.js'))
        self.assertFalse(plans['multiple'])
        layout,_=cs.load(self.db,'overview','admin')
        duplicate=copy.deepcopy(next(i for i in layout['instances'] if i['type_id']=='overview.plans'))
        duplicate['instance_id']='second'
        layout['instances'].append(duplicate)
        with self.assertRaises(ValueError): cs.save(self.db,'overview',layout,'admin')

    def test_legacy_migration_preserves_geometry(self):
        old={'version':2,'desktop':{'widgets':{'tasks':{'x':1,'y':8,'w':7,'h':11},'plans':{'x':8,'y':8,'w':5,'h':11},'ai-search':{'x':1,'y':1,'w':12,'h':7}}},'mobile':{'widgets':{}}}
        self.db.execute('INSERT INTO app_settings VALUES(?,?)',('module_layout:overview',json.dumps(old)))
        layout,_=cs.load(self.db,'overview','admin');tasks=next(i for i in layout['instances'] if i['type_id']=='overview.tasks')
        # 第 2 代网格：legacy y=8 (shift 3) -> 11，再按细网格 x2-1 放大 -> 21；w=7 -> 14
        self.assertEqual(layout['grid'],cs.GRID_GENERATION)
        self.assertEqual(tasks['desktop']['y'],21);self.assertEqual(tasks['desktop']['w'],14)
        cs.save(self.db,'overview',layout,'admin')

    def test_fine_grid_migration_is_idempotent(self):
        coarse={'version':3,'canvas':{'id':'overview','allow_overlap':False},'instances':[
            {'instance_id':'w_a','type_id':'overview.tasks','config':{},'desktop':{'x':1,'y':1,'w':7,'h':12,'z':1},'mobile':{'x':1,'y':1,'w':12,'h':12,'z':1}}]}
        self.db.execute('INSERT INTO app_settings VALUES(?,?)',('canvas:overview',json.dumps(coarse)))
        first,_=cs.load(self.db,'overview','admin')
        geo=first['instances'][0]['desktop']
        self.assertEqual((geo['x'],geo['y'],geo['w'],geo['h']),(1,1,14,24))
        cs.save(self.db,'overview',first,'admin')
        second,_=cs.load(self.db,'overview','admin')
        self.assertEqual(second['instances'][0]['desktop'],geo)

    def test_fine_grid_bounds_are_enforced(self):
        layout,_=cs.load(self.db,'overview','admin')
        single={'version':3,'grid':cs.GRID_GENERATION,'canvas':{'id':'overview','allow_overlap':True},
                'instances':[copy.deepcopy(layout['instances'][0])]}
        single['instances'][0]['desktop']={'x':2,'y':1,'w':cs.GRID_COLUMNS,'h':6,'z':0}
        with self.assertRaises(ValueError):cs.save(self.db,'overview',single,'admin')
        single['instances'][0]['desktop']={'x':1,'y':1,'w':cs.GRID_COLUMNS,'h':cs.GRID_MAX_HEIGHT+1,'z':0}
        with self.assertRaises(ValueError):cs.save(self.db,'overview',single,'admin')
        single['instances'][0]['desktop']={'x':1,'y':1,'w':cs.GRID_COLUMNS,'h':6,'z':0}
        cs.save(self.db,'overview',single,'admin')
