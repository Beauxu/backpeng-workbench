const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const source = fs.readFileSync(require('node:path').join(__dirname, '../static/app.js'), 'utf8');
const launchSource = source.match(/async function launchOpenList\(frame, target\) \{[\s\S]*?\n  \}/)[0];
function launchFixture({token='',fail=false}={}) {
  const events=[];let stored=token;let resolve;
  const pending=new Promise(r=>resolve=r);
  const ctx={state:{},AbortController,window:{setTimeout,clearTimeout},localStorage:{getItem:()=>stored,setItem:(k,v)=>{stored=v;events.push('token');}},fetch:async()=>{events.push('fetch');await pending;if(fail)throw Error('outage');return {ok:true,json:async()=>({data:{token:'wb-openlist-v1.new'}})};}};
  const frame={dataset:{},get src(){return '';},set src(v){events.push('navigate');}};
  vm.runInNewContext(launchSource,ctx);
  return {ctx,frame,events,resolve,stored:()=>stored};
}
test('cold launch prepares SSO once before navigation, including repeated clicks',async()=>{
 const f=launchFixture();const a=f.ctx.launchOpenList(f.frame,'target');const b=f.ctx.launchOpenList(f.frame,'target');
 assert.deepEqual(f.events,['fetch']);f.resolve();await Promise.all([a,b]);
 assert.deepEqual(f.events,['fetch','token','navigate']);
});
test('logout during preparation does not navigate or store a late alias',async()=>{
 const f=launchFixture();const p=f.ctx.launchOpenList(f.frame,'target');f.ctx.state.openlistLaunchGeneration=1;f.resolve();await p;
 assert.deepEqual(f.events,['fetch']);assert.equal(f.stored(),'');
});
test('outage falls back to original page and explicit vendor token is preserved',async()=>{
 const f=launchFixture({fail:true});const p=f.ctx.launchOpenList(f.frame,'target');f.resolve();await p;
 assert.deepEqual(f.events,['fetch','navigate']);
 const vendor=launchFixture({token:'vendor-token'});await vendor.ctx.launchOpenList(vendor.frame,'target');assert.deepEqual(vendor.events,['navigate']);assert.equal(vendor.stored(),'vendor-token');
});
const open = source.match(/function openOpenList\(\) \{[\s\S]*?\n  \}/)[0];
test('switching back during OpenList load preserves the in-flight navigation', () => {
  let writes = 0;
  let current = 'https://workbench.test/openlist/@manage/settings';
  const frame = {dataset: {}, get src(){return current;}, set src(v){writes++;current=v;}, addEventListener(){}};
  const status = {hidden: true};
  const elements = {'#openlistFrame':frame, '#openlistFrameStatus':status, '#globalSearchInput':{}, '#clearSearch':{}};
  const ctx = {state:{user:{role:"admin"}}, $:id=>elements[id], render(){},  openListDocumentReady:()=>false, URL, OPENLIST_URL:'/openlist/@manage/settings',window:{location:{origin:'https://workbench.test'}}};
  vm.runInNewContext(open+';openOpenList();',ctx);
  assert.equal(writes,0);
  assert.equal(status.hidden,false);
  frame.dataset.loaded='1';
  vm.runInNewContext('openOpenList();',ctx);
  assert.equal(writes,0);
  assert.equal(status.hidden,true);
});
test('OpenList live internal route is reused even when src differs from initial target',()=>{
 let navigations=0;
 const frame={dataset:{},get src(){return 'https://workbench.test/openlist/';},set src(v){navigations++;}};
 const elements={'#openlistFrame':frame,'#openlistFrameStatus':{},'#globalSearchInput':{},'#clearSearch':{}};
 const ctx={state:{user:{role:"admin"}},$:id=>elements[id],render(){},openListDocumentReady:()=>true,URL,OPENLIST_URL:'/openlist/@manage/settings',window:{location:{origin:'https://workbench.test'}}};
 vm.runInNewContext(open+';openOpenList();openOpenList();openOpenList();',ctx);
 assert.equal(navigations,0);assert.equal(elements['#openlistFrameStatus'].hidden,true);
});
test('OpenList readiness excludes login, initialization and other documents',()=>{
 const fn=source.match(/function openListDocumentReady\(frame\) \{[\s\S]*?\n  \}/)[0];
 const ctx={URL,window:{location:{origin:'https://workbench.test'}}};
 vm.runInNewContext(fn,ctx);
 const frame={contentDocument:{readyState:'complete',body:{},contentType:'text/html',getElementById:id=>id==='root'?{}:null},contentWindow:{location:{href:'https://workbench.test/openlist/@manage/storage'}}};
 assert.equal(ctx.openListDocumentReady(frame),true);
 for(const path of ['/openlist/@login','/openlist/@init','/','/ekko/']){
   frame.contentWindow.location.href='https://workbench.test'+path;
   assert.equal(ctx.openListDocumentReady(frame),false);
 }
});
test('returning from a different identity reuses Ekko without reload or src write',async()=>{
 const fn=source.match(/async function openHermesContext\(\) \{[\s\S]*?\n  \}/)[0];
 let navigations=0, renders=0;
 const frame={hidden:true, get src(){return 'https://workbench.test/ekko/';},set src(v){navigations++;},contentWindow:{location:{reload(){navigations++;}}}};
 const elements={'#hermesFrame':frame,'#hermesFrameStatus':{},'#hermesFrameRetry':{},'#globalSearchInput':{},'#clearSearch':{}};
 const state={user:{role:'admin'},route:{kind:'identity',id:2},hermesFrameURL:'https://workbench.test/ekko/',hermesFrameContextKey:'identity:1',hermesLoading:false};
 const ctx={state,$:id=>elements[id],identity:()=>({}),render(){renders++;},hermesContextKey:c=>'identity:'+c.identityId,hermesFrameDocumentReady:()=>true,clearHermesFrameWait(){}};
 vm.runInNewContext(fn,ctx);
 await ctx.openHermesContext();
 assert.equal(navigations,0);assert.equal(renders,1);assert.equal(frame.hidden,false);
 assert.equal(state.hermesFrameContextKey,'identity:2');
});
test('Ekko readiness accepts its live SPA but rejects a login redirect',()=>{
 const fn=source.match(/function hermesFrameDocumentReady\(frame\) \{[\s\S]*?\n  \}/)[0];
 const ctx={window:{location:{origin:'https://workbench.test'}},URL};
 vm.runInNewContext(fn,ctx);
 const frame={contentDocument:{readyState:'complete',body:{},contentType:'text/html',getElementById:id=>id==='app'?{hasAttribute:name=>name==='data-v-app'}:null},contentWindow:{location:{href:'https://workbench.test/ekko/'}}};
 assert.equal(ctx.hermesFrameDocumentReady(frame),true);
 frame.contentDocument.readyState='interactive';
 assert.equal(ctx.hermesFrameDocumentReady(frame),true,'mounted app must not wait for slow images');
 frame.contentDocument.getElementById=()=>({hasAttribute:()=>false});
 assert.equal(ctx.hermesFrameDocumentReady(frame),false,'unmounted loading shell is not ready');
 frame.contentDocument.getElementById=()=>({hasAttribute:()=>true});
 frame.contentWindow.location.href='https://workbench.test/';
 assert.equal(ctx.hermesFrameDocumentReady(frame),false);
});
