const test=require('node:test');
const assert=require('node:assert/strict');
const vm=require('node:vm');
const fs=require('node:fs');
const path=require('node:path');
const source=fs.readFileSync(path.join(__dirname,'../static/app.js'),'utf8');
const enter=source.match(/async function enterApp\(initialData\) \{[\s\S]*?\n  \}/)[0];
const active=source.match(/function startupStillActive\(generation\) \{[\s\S]*?\n  \}/)[0];
function fixture(){
 let resolve;
 const data=new Promise(r=>resolve=r);
 const events=[],timers=[];
 const elements={'#hermesNav':{},'#authScreen':{hidden:false},'#appShell':{hidden:true,dataset:{}}};
 const ctx={trustedUi:null,state:{},$:id=>elements[id],resetAiChat(){},api:async url=>{events.push(url);return data;},updateStaticCopy(){},render(){events.push('render');},window:{location:{search:''},setTimeout:fn=>timers.push(fn)},URLSearchParams,
 loadStartupDevice(){events.push('device');return new Promise(()=>{});},loadStartupModules(){events.push('modules');return new Promise(()=>{});},loadStartupAi(){events.push('ai');return new Promise(()=>{});},refreshNotifications:async()=>{},syncPushSubscription:async()=>{}};
 vm.runInNewContext(active+'\n'+enter,ctx);
 return {ctx,elements,events,timers,resolve};
}
test('bootstrap data renders without a second API request',async()=>{
 const f=fixture();await f.ctx.enterApp({tasks:[],identities:[],user:{role:'admin'}});
 assert.deepEqual(f.events,['render']);assert.equal(f.elements['#appShell'].hidden,false);
});
test('boot uses one request and falls back only for an old backend',async()=>{
 const boot=source.match(/async function boot\(\) \{[\s\S]*?\n  \}/)[0].replace("await import('/trusted-login.js')",'trustedUi');
 for(const mode of ['new','old','failure']){
  const calls=[];const data={identities:[],tasks:[]};
  const ctx={trustedUi:{initTrustedLogin(){}},api:async url=>{calls.push(url);if(url==='/api/bootstrap'&&mode!=='new')throw Object.assign(Error('test'),{status:mode==='old'?404:503});return {authenticated:true,needs_setup:false,data:mode==='new'?data:undefined};},enterApp:async value=>calls.push(value),showAuth:()=>calls.push('auth')};
  vm.runInNewContext(boot,ctx);await ctx.boot();
  if(mode==='new')assert.deepEqual(calls,['/api/bootstrap',data]);
  if(mode==='old')assert.deepEqual(calls,['/api/bootstrap','/api/status',undefined]);
  if(mode==='failure')assert.deepEqual(calls,['/api/bootstrap','auth']);
 }
});
test('core UI becomes interactive without waiting for device, AI or modules',async()=>{
 const f=fixture();const pending=f.ctx.enterApp();
 assert.equal(f.elements['#appShell'].hidden,true);
 assert.deepEqual(f.events,['/api/data']);
 f.resolve({tasks:[],identities:[],user:{role:'admin'}});await pending;
 assert.equal(f.elements['#appShell'].hidden,false);
 assert.equal(f.elements['#hermesNav'].disabled,false);
 assert.deepEqual(f.events,['/api/data','render']);
 f.timers[0]();
 assert.deepEqual(f.events,['/api/data','render','device','modules','ai']);
});
test('session invalidated while core loads cannot reveal shell',async()=>{
 const f=fixture();const pending=f.ctx.enterApp();f.ctx.state.bootGeneration++;
 f.resolve({tasks:[],identities:[],user:{role:'admin'}});await pending;
 assert.equal(f.elements['#appShell'].hidden,true);assert.equal(f.timers.length,0);
});
test('optional startup work is skipped after logout',async()=>{
 const f=fixture();const pending=f.ctx.enterApp();f.resolve({});await pending;
 f.ctx.state.bootGeneration++;f.timers[0]();
 assert.deepEqual(f.events,['/api/data','render']);
});
test('toolbox is not an eager HTML module',()=>{
 const html=fs.readFileSync(path.join(__dirname,'../static/index.html'),'utf8');
 assert.equal(/<script[^>]+src="\/toolbox.js"/.test(html),false);
});
test('background view refresh does not overwrite focused edits or modal',()=>{
 const fn=source.match(/function canRefreshStartupView\(\) \{[\s\S]*?\n  \}/)[0];
 const modal={firstElementChild:null};const input={matches:()=>true};
 const ctx={document:{activeElement:input},$:id=>id==='#modalRoot'?modal:{contains:()=>true}};
 vm.runInNewContext(fn,ctx);assert.equal(ctx.canRefreshStartupView(),false);
 ctx.document.activeElement=null;assert.equal(ctx.canRefreshStartupView(),true);
 modal.firstElementChild={};assert.equal(ctx.canRefreshStartupView(),false);
});
