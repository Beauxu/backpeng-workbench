from __future__ import annotations

import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class OpenListSessionBrowserTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node is optional for browser-helper tests")
    def test_migration_is_scoped_race_safe_and_never_destroys_login_on_outage(self):
        fixture = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const script = fs.readFileSync(process.argv[1], 'utf8');
function make({path='/openlist/@manage/settings',token='old-login-token',status=200,alias='wb-openlist-v1.fixture',outage=false,race=false}={}) {
  const values=new Map(token?[['token',token]]:[]);
  const context={calls:[],reloads:0,location:{pathname:path},localStorage:{
    getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v),removeItem:k=>values.delete(k)
  }};
  context.location.reload=()=>context.reloads++;
  context.fetch=(url,opts)=>{
    context.calls.push({url,opts});
    if(race) values.set('token','newer-login-token');
    if(outage) return Promise.reject(Error('network outage'));
    if(url.endsWith('/sso')) return Promise.resolve({ok:true,status:200,json:async()=>({data:{token:alias}})});
    return Promise.resolve({ok:status===200,status,json:async()=>({data:{token:alias}})});
  };
  vm.createContext(context);vm.runInContext(script,context);return context;
}
const flush=()=>new Promise(resolve=>setImmediate(resolve));
(async()=>{
  const migrated=make();await flush();
  assert.equal(migrated.calls[0].url,'/openlist/_workbench/session');
  assert.equal(migrated.calls[0].opts.method,'POST');
  assert.equal(migrated.calls[0].opts.credentials,'same-origin');
  assert.equal(migrated.calls[0].opts.headers.Authorization,'old-login-token');
  assert.equal(migrated.localStorage.getItem('token'),'wb-openlist-v1.fixture');
  assert.equal(migrated.reloads,1);
  const existing=make({token:'wb-openlist-v1.fixture'});await flush();assert.equal(existing.reloads,0);
  const expired=make({token:'wb-openlist-v1.expired',status:401});await flush();
  assert.equal(expired.localStorage.getItem('token'),'wb-openlist-v1.fixture');assert.equal(expired.reloads,1);
  assert.equal(expired.calls[1].url,'/openlist/_workbench/sso');
  for(const status of [403,502]) {
    const failed=make({status});await flush();assert.equal(failed.localStorage.getItem('token'),'old-login-token');assert.equal(failed.reloads,0);
  }
  const outage=make({outage:true});await flush();assert.equal(outage.localStorage.getItem('token'),'old-login-token');assert.equal(outage.reloads,0);
  const race=make({race:true});await flush();assert.equal(race.localStorage.getItem('token'),'newer-login-token');assert.equal(race.reloads,0);
  const root=make({path:'/'});await flush();assert.equal(root.calls.length,0);
  const unlogged=make({token:null});await flush();assert.equal(unlogged.calls.length,0);
  console.log('OpenList session migration browser checks passed');
})().catch(error=>{console.error(error);process.exitCode=1;});
"""
        result = subprocess.run([shutil.which("node"), "-e", fixture, str(ROOT / "static/openlist-session.js")],
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
