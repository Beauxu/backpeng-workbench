import http.client
import json
import os
import socket
import subprocess
import sys
import tempfile
import time
import unittest
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]

class TrustedHttpTests(unittest.TestCase):
    def setUp(self):
        self.tmp=tempfile.TemporaryDirectory()
        with socket.socket() as s:s.bind(('127.0.0.1',0));self.port=s.getsockname()[1]
        self.env={**os.environ,'WORKBENCH_DATA_DIR':self.tmp.name,'PORT':str(self.port),'WORKBENCH_HOST':'127.0.0.1','WORKBENCH_COOKIE_SECURE':'0','WORKBENCH_TRUSTED_PROXIES':''}
        self.start()
        st,_,_=self.req('/api/setup','POST',{'password':'admin-password'})
        self.assertEqual(st,200)
        st,h,b=self.req('/api/login','POST',{'username':'Backpeng','password':'admin-password','trust_days':0})
        self.assertEqual(st,200,b);self.admin=h['Set-Cookie'].split(';')[0]
        st,_,b=self.req('/api/auth/accounts/create','POST',{'username':'member','password':'member-password'},self.admin)
        self.assertEqual(st,201,b)
        st,h,b=self.req('/api/login','POST',{'username':'member','password':'member-password','trust_days':7})
        self.assertEqual(st,200,b);self.member=h['Set-Cookie'].split(';')[0]
    def start(self):
        self.log=open(Path(self.tmp.name)/'log','ab')
        self.proc=subprocess.Popen([sys.executable,str(ROOT/'server.py')],cwd=ROOT,env=self.env,stdin=subprocess.DEVNULL,stdout=self.log,stderr=self.log)
        for _ in range(60):
            try:
                if self.req('/health')[0]==200:return
            except OSError:pass
            if self.proc.poll() is not None:break
            time.sleep(.1)
        raise RuntimeError((Path(self.tmp.name)/'log').read_text())
    def stop(self):
        self.proc.terminate();self.proc.wait(timeout=10);self.log.close()
    def tearDown(self):self.stop();self.tmp.cleanup()
    def req(self,path,method='GET',data=None,cookie='',origin=True):
        c=http.client.HTTPConnection('127.0.0.1',self.port,timeout=10)
        headers={'Content-Type':'application/json'}
        if origin:headers['Origin']=f'http://127.0.0.1:{self.port}'
        if cookie:headers['Cookie']=cookie
        try:
            c.request(method,path,body=json.dumps(data) if data is not None else None,headers=headers)
            r=c.getresponse();raw=r.read()
            try:b=json.loads(raw)
            except ValueError:b=raw[:100].decode(errors='replace')
            return r.status,dict(r.getheaders()),b
        finally:c.close()
    def test_isolation_permissions_persistence_and_revoke(self):
        # app_settings now only carries the shared UI language; the workspace
        # name is fixed branding and no longer writable through /api/settings.
        st,_,_=self.req('/api/settings','PUT',{'app_name':'Private Admin'},self.admin);self.assertEqual(st,400)
        st,_,_=self.req('/api/settings','PUT',{'language':'en'},self.admin);self.assertEqual(st,200)
        st,_,b=self.req('/api/data',cookie=self.member);self.assertEqual(st,200,b)
        for path in ['/ekko/','/openlist/','/api/ekko/sso-token','/api/hermes/context','/api/auth/accounts']:
            self.assertEqual(self.req(path,cookie=self.member)[0],403,path)
        self.assertEqual(self.req('/api/auth/accounts/create','POST',{'username':'intruder','password':'long-password'},self.member)[0],403)
        self.assertEqual(self.req('/api/login','POST',{'username':'Backpeng','password':'admin-password'},origin=False)[0],403)
        self.stop();self.start()
        st,_,b=self.req('/api/bootstrap',cookie=self.admin);self.assertEqual(st,200,b);self.assertTrue(b['authenticated']);self.assertEqual(b['data']['language'],'en')
        st,_,b=self.req('/api/bootstrap',cookie=self.member);self.assertTrue(b['authenticated'])
        self.req('/api/logout','POST',{},self.member)
        self.assertEqual(self.req('/api/data',cookie=self.member)[0],401)
    def test_parallel_account_reads_never_share_database_context(self):
        from concurrent.futures import ThreadPoolExecutor
        for cookie, lang in [(self.admin, 'en'), (self.member, 'ja')]:
            self.assertEqual(self.req('/api/settings','PUT',{'language':lang},cookie)[0],200)
        def check(i):
            cookie, expected = (self.admin,'en') if i%2==0 else (self.member,'ja')
            st,_,body=self.req('/api/data',cookie=cookie)
            return st==200 and body['language']==expected
        with ThreadPoolExecutor(max_workers=12) as pool:
            self.assertTrue(all(pool.map(check,range(36))))
        st,_,data=self.req('/api/data',cookie=self.admin)
        admin_identity=data['identities'][0]['id']
        st,_,task=self.req('/api/tasks','POST',{'identity_id':admin_identity,'title':'admin-private-task','due_at':''},self.admin)
        self.assertEqual(st,201,task)
        st,_,member=self.req('/api/data',cookie=self.member)
        self.assertNotIn('admin-private-task',str(member))

    def test_device_revoke_is_immediate_and_only_owner_or_admin(self):
        st,_,body=self.req('/api/auth/devices',cookie=self.member)
        self.assertTrue(all(d['username']=='member' for d in body['devices']))
        member_id=body['devices'][0]['id']
        st,_,body=self.req('/api/auth/devices',cookie=self.admin)
        admin_id=next(d['id'] for d in body['devices'] if d['current'])
        self.assertEqual(self.req('/api/auth/devices/revoke','POST',{'id':admin_id},self.member)[0],403)
        self.assertEqual(self.req('/api/auth/devices/revoke','POST',{'id':member_id},self.admin)[0],200)
        self.assertEqual(self.req('/api/data',cookie=self.member)[0],401)

    def test_pair_approval_and_cookie(self):
        st,_,pair=self.req('/api/auth/pair/request','POST',{'label':'test device'});self.assertEqual(st,200)
        st,_,pending=self.req('/api/auth/pair/poll','POST',{'secret':pair['secret']});self.assertEqual(pending['status'],'pending')
        st,_,accounts=self.req('/api/auth/accounts',cookie=self.admin)
        uid=next(a['id'] for a in accounts['accounts'] if a['username']=='member')
        st,_,b=self.req('/api/auth/pair/approve','POST',{'code':pair['code'],'user_id':uid,'trust_days':7},self.admin);self.assertEqual(st,200,b)
        st,h,b=self.req('/api/auth/pair/poll','POST',{'secret':pair['secret']});self.assertEqual(st,200,b)
        self.assertIn('HttpOnly',h['Set-Cookie']);self.assertNotIn('token',b)
        st,_,b=self.req('/api/bootstrap',cookie=h['Set-Cookie'].split(';')[0]);self.assertEqual(b['user']['username'],'member')
        self.assertEqual(self.req('/api/auth/pair/poll','POST',{'secret':pair['secret']})[0],400)
