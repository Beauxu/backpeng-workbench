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
        a,_=cs.load(self.db,'overview','admin');a['instances'][1]['mobile']=copy.deepcopy(a['instances'][0]['mobile'])
        with self.assertRaises(ValueError):cs.save(self.db,'overview',a,'admin')
        a['canvas']['allow_overlap']=True;cs.save(self.db,'overview',a,'admin')
        a['instances'][0]['desktop']['w']=True
        with self.assertRaises(ValueError):cs.save(self.db,'overview',a,'admin')
    def test_permissions_and_wrong_target(self):
        a,_=cs.load(self.db,'overview','admin')
        with self.assertRaises(ValueError):cs.save(self.db,'overview',a,'member')
        a,_=cs.load(self.db,'overview','member');self.assertEqual(len(a['instances']),3)
        with self.assertRaises(ValueError):cs.save(self.db,'toolbox',a,'admin')
        with self.assertRaises(ValueError):cs.load(self.db,'identity:999','admin')
    def test_registered_manifest_is_cataloged_and_multiple_instances_are_rejected(self):
        items=cs.catalog('overview','admin')
        note=next(item for item in items if item['key']=='overview-note')
        self.assertEqual(note['entry'],'/widgets/overview-note/module.js')
        layout,_=cs.load(self.db,'overview','admin'); item=copy.deepcopy(layout['instances'][0]); item['instance_id']='second'; layout['instances'].append(item)
        with self.assertRaises(ValueError): cs.save(self.db,'overview',layout,'admin')

    def test_legacy_migration_preserves_geometry(self):
        old={'version':2,'desktop':{'widgets':{'tasks':{'x':1,'y':8,'w':7,'h':11},'plans':{'x':8,'y':8,'w':5,'h':11},'ai-search':{'x':1,'y':1,'w':12,'h':7}}},'mobile':{'widgets':{}}}
        self.db.execute('INSERT INTO app_settings VALUES(?,?)',('module_layout:overview',json.dumps(old)))
        layout,_=cs.load(self.db,'overview','admin');tasks=next(i for i in layout['instances'] if i['type_id']=='overview.tasks')
        self.assertEqual(tasks['desktop']['y'],11);self.assertEqual(tasks['desktop']['w'],7)
        cs.save(self.db,'overview',layout,'admin')
