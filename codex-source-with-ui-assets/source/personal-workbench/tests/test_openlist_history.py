from __future__ import annotations

import shutil
import subprocess
import unittest
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


class OpenListHistoryCompatibilityTest(unittest.TestCase):
    @unittest.skipUnless(shutil.which("node"), "Node is optional for browser-helper tests")
    def test_scoped_history_navigation_and_router_resync(self):
        fixture = r"""
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const script = fs.readFileSync(process.argv[1], 'utf8');
function make(path='/openlist/@manage/settings') {
  const context = {URL, location:new URL('http://fixture.test'+path), queued:[], events:[]};
  context.window=context;
  context.queueMicrotask=fn=>context.queued.push(fn);
  context.PopStateEvent=class {constructor(type,options){this.type=type;this.state=options.state;}};
  context.dispatchEvent=event=>context.events.push(event);
  context.history={state:null,calls:[]};
  for(const name of ['pushState','replaceState']) context.history[name]=function(state,title,value){
    this.calls.push(name);
    if(value!==undefined && value!==null){
      const target=new URL(value,context.location.href);
      if(target.origin!==context.location.origin) throw Error('cross-origin');
      context.location=target;
    }
    this.state=state;
  };
  vm.createContext(context);vm.runInContext(script,context);return context;
}
const c=make();
for(const path of ['/@init','/@login?redirect=%2F%40manage%2Fsettings','/@manage/settings#security','/']) {
  const state={fixture:path};c.history.replaceState(state,'',path);
  assert.equal(c.location.pathname+c.location.search+c.location.hash,'/openlist'+path);
  assert.equal(c.history.state,state);
  assert.equal(c.queued.length,1);c.queued.shift()();
  assert.equal(c.events.at(-1).type,'popstate');
  assert.equal(c.events.at(-1).state,state);
}
c.history.pushState(null,'','/@init');assert.equal(c.history.calls.at(-1),'replaceState');c.queued.shift()();
c.history.pushState(null,'','/@login');assert.equal(c.history.calls.at(-1),'pushState');c.queued.shift()();
c.history.pushState(null,'','/openlist/@manage/settings');assert.equal(c.queued.length,0);
c.history.pushState(null,'','/api/data');assert.equal(c.location.pathname,'/api/data');assert.equal(c.queued.length,0);
c.history.pushState(null,'','/assets/app.js');assert.equal(c.location.pathname,'/assets/app.js');
assert.throws(()=>c.history.pushState(null,'','https://external.invalid/@login'),/cross-origin/);
const other=make('/');assert.equal(other.__workbenchOpenListHistory,undefined);
other.history.pushState(null,'','/@login');assert.equal(other.location.pathname,'/@login');
console.log('Scoped navigation compatibility passed');
"""
        result = subprocess.run([shutil.which("node"), "-e", fixture, str(ROOT / "static/openlist-history.js")],
                                capture_output=True, text=True, timeout=10)
        self.assertEqual(result.returncode, 0, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
