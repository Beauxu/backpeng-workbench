// Shared module canvas. State belongs to this mount, never to another account.
import {normalizeModuleConfig, applyModuleConfigStyles} from '/layout.js';
import {openModuleSettingsDialog} from '/module-settings.js';
import backKernel from '/back-core.js?v=20261217f';
const ASSET_VERSION='20261217f';
const withVersion=url=>url.includes('?v=')?url:`${url}${url.includes('?')?'&':'?'}v=${ASSET_VERSION}`;
const MODULE_STYLE_CACHE=new Set();
async function ensureModuleStyle(definition){
  if(!definition?.style||MODULE_STYLE_CACHE.has(definition.style))return;
  MODULE_STYLE_CACHE.add(definition.style);
  const link=document.createElement('link');link.rel='stylesheet';link.href=withVersion(definition.style);document.head.append(link);
}
const CANVAS_CONFIG_COPY={cfgTitle:'模块设置',cfgName:'名称',cfgAppearance:'外观',cfgShell:'外壳',cfgAccent:'强调色',cfgBackground:'背景色',cfgRadius:'圆角',cfgOpacity:'透明度',cfgBehavior:'行为',cfgLocked:'锁定位置',cfgLockedSize:'锁定尺寸',cfgNote:'只影响当前页面模块的显示与排布，不会修改业务数据。',cfgSave:'保存',cfgCancel:'取消',cfgReset:'重置此项',shellSolid:'实心',shellSoft:'柔和',shellGlass:'玻璃',shellOutline:'描边',cfgDay:'白天',cfgNight:'黑夜',cfgBackgroundNight:'黑夜背景色'};
const CANVAS_ICONS={plus:'<path d="M12 5v14M5 12h14"/>',block:'<rect x="4" y="4" width="16" height="16" rx="4"/><path d="M8 12h8"/>',close:'<path d="M6 6l12 12M18 6L6 18"/>',grip:'<circle cx="9" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',settings:'<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',close:'<path d="M18 6 6 18"/><path d="m6 6 12 12"/>'};
const escHtml=value=>String(value??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const canvasIcon=name=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${CANVAS_ICONS[name]||CANVAS_ICONS.settings}</svg>`;
const CANVAS_CONTROLS_HTML=`<button class="module-drag-handle" type="button" data-canvas-drag aria-label="移动模块" title="移动模块">${canvasIcon('grip')}</button><span class="module-tile-name" data-canvas-name></span><button class="module-tile-button" type="button" data-canvas-config aria-label="模块设置" title="模块设置">${canvasIcon('settings')}</button><button class="module-tile-button module-tile-button-danger" type="button" data-canvas-remove aria-label="移除模块" title="移除模块">${canvasIcon('close')}</button>`;
export function mountCanvas({moduleRoot,heading,cards,context,canvasId}) {
  let disposed=false,editing=false,layout=null,confirmed=null,widgets=[],following=false,busy=false,gesture=null,history=[],historyIndex=-1;
  let mobile=matchMedia('(max-width:760px)').matches;
  const profile=()=>mobile?'mobile':'desktop';
  const clone=x=>JSON.parse(JSON.stringify(x));
  const endpoint='/api/canvases/'+encodeURIComponent(canvasId);
  const api=context.api;
  const toolbar=document.createElement('div'); toolbar.className='canvas-toolbar wb-layout-bar';
  toolbar.innerHTML='<span class="wb-layout-scope" data-canvas-profile></span><button type="button" class="wb-layout-btn is-primary" data-canvas-action="edit" aria-pressed="false">调整布局</button><button type="button" class="wb-layout-btn" data-canvas-action="add" hidden>添加模块</button><button type="button" class="wb-layout-btn" data-canvas-action="undo" disabled>撤销</button><button type="button" class="wb-layout-btn" data-canvas-action="redo" disabled>重做</button><button type="button" class="wb-layout-btn is-ghost" data-canvas-action="reset" hidden>恢复默认</button><button type="button" class="wb-layout-btn" data-canvas-action="retry" hidden>重试加载</button><label class="wb-layout-check"><input type="checkbox" data-canvas-overlap>允许重叠</label><details class="wb-layout-more" hidden><summary aria-label="更多操作">⋯</summary><div class="wb-layout-more-menu" data-canvas-template></div></details><span class="wb-layout-status" role="status" data-canvas-status></span>';
  const grid=document.createElement('div');grid.className='canvas-grid';
  // The layout controls sit on the same row as the page heading when the page
  // provides a slot for them; otherwise they keep their own toolbar row.
  const slot=heading.querySelector?.('[data-canvas-slot]');
  if(slot)slot.append(toolbar);else heading.after(toolbar);
  heading.after(grid);
  const originalParents=new Set(cards.map(c=>c.element?.parentElement).filter(Boolean));
  const nodes=new Map();
  const dynamic=new Map();
  const configs=new Map();
  for(const card of cards){if(!card.element)continue;const tile=document.createElement('section');tile.className='canvas-tile module-tile';tile.hidden=true;tile.dataset.canvasKey=card.key;
    const controls=document.createElement('div');controls.className='canvas-controls module-tile-controls';
    controls.innerHTML=CANVAS_CONTROLS_HTML;
    const body=document.createElement('div');body.className='canvas-body module-tile-content';body.append(card.element);tile.append(controls,body);
    const resize=document.createElement('button');resize.type='button';resize.className='canvas-resize module-resize-handle';resize.dataset.canvasResize='';resize.setAttribute('aria-label','调整模块宽度和高度');resize.textContent='';tile.append(resize);
    nodes.set(card.key,tile);grid.append(tile);
  }
  for(const parent of originalParents)if(parent!==heading&&!parent.children.length&&!parent.textContent.trim())parent.remove();
  const status=toolbar.querySelector('[data-canvas-status]');
  const overlap=toolbar.querySelector('[data-canvas-overlap]');
  function snapshot(){return clone(layout);}
  function remember(){if(!layout)return;history=history.slice(0,historyIndex+1);history.push(snapshot());if(history.length>30)history.shift();historyIndex=history.length-1;updateHistoryButtons();}
  function updateHistoryButtons(){toolbar.querySelector('[data-canvas-action="undo"]').disabled=historyIndex<=0||busy;toolbar.querySelector('[data-canvas-action="redo"]').disabled=historyIndex<0||historyIndex>=history.length-1||busy;}
  async function restoreHistory(index){if(index<0||index>=history.length)return;layout=clone(history[index]);historyIndex=index;await ensureNodes();if(disposed)return;render();persist();}
  const keyOf=item=>item.type_id.split('.').slice(1).join('.');
  const defOf=item=>widgets.find(w=>w.type_id===item.type_id);
  const tileOf=item=>dynamic.get(item.instance_id)?.tile||nodes.get(keyOf(item));
  function updateInstance(item){const rec=dynamic.get(item.instance_id);if(!rec?.plugin?.update)return;try{rec.plugin.update(rec.element,item);}catch{}}
  const collide=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
  function free(item,g,p=profile()){return layout.canvas.allow_overlap||layout.instances.every(other=>other===item||!collide(other[p],g));}
  function nearest(item,g,p=profile()){
    g={...g,x:Math.max(1,Math.min(25-g.w,g.x)),y:Math.max(1,Math.min(300,g.y))};
    if(free(item,g,p))return g;
    let best=null,score=Infinity;
    for(let y=1;y<=Math.min(300,361-g.h);y++)for(let x=1;x<=25-g.w;x++){
      const s=Math.abs(x-g.x)+Math.abs(y-g.y);if(s>=score)continue;
      const candidate={...g,x,y};if(free(item,candidate,p)){best=candidate;score=s;}
    }return best;
  }
  function render(){
    if(disposed||!layout)return;
    toolbar.querySelector('[data-canvas-profile]').textContent=mobile?'手机布局':'电脑布局';
    toolbar.querySelector('[data-canvas-action="edit"]').textContent=editing?'完成':'调整布局';
    toolbar.querySelector('[data-canvas-action="edit"]').setAttribute('aria-pressed',String(editing));
    toolbar.querySelector('[data-canvas-action="add"]').hidden=!editing;
    toolbar.querySelector('[data-canvas-action="reset"]').hidden=!editing;
    toolbar.querySelector('[data-canvas-action="retry"]').hidden=true;
    overlap.parentElement.hidden=!editing;overlap.checked=layout.canvas.allow_overlap;
    grid.classList.toggle('canvas-editing',editing);
    for(const node of [...nodes.values(),...[...dynamic.values()].map(rec=>rec.tile)]){node.classList.toggle('is-editing',editing);node.hidden=true;}
    for(const item of layout.instances){const node=tileOf(item);if(!node)continue;const rec=dynamic.get(item.instance_id);if(rec&&rec.ctx.instance!==item){rec.ctx.instance=item;rec.ctx.config=item.config||{};rec.ctx.settings=item.config?.settings||{};}const g=item[profile()];node.hidden=false;node.dataset.instanceId=item.instance_id;const cfg=item.config||{};applyModuleConfigStyles(node,cfg);node.dataset.hiddenDesktop=String(Boolean(cfg.hiddenDesktop));node.dataset.hiddenMobile=String(Boolean(cfg.hiddenMobile));node.style.gridColumn=`${g.x} / span ${g.w}`;node.style.gridRow=`${g.y} / span ${g.h}`;node.style.height=(mobile&&editing)?`${g.h*32+(g.h-1)*8}px`:'';node.style.zIndex=g.z;
      node.querySelector('[data-canvas-name]').textContent=item.config?.label||defOf(item)?.name||keyOf(item);
      for(const selector of ['[data-canvas-up]','[data-canvas-down]','[data-canvas-forward]','[data-canvas-backward]']){const button=node.querySelector(selector);if(button)button.hidden=!layout.canvas.allow_overlap;}
    }
    grid.dataset.empty=String(!layout.instances.length);
    grid.ondragover=event=>{if(editing&&event.dataTransfer?.types.includes('application/x-workbench-widget')){event.preventDefault();grid.classList.add('canvas-drop-target');}};
    grid.ondragleave=()=>grid.classList.remove('canvas-drop-target');
    grid.ondrop=event=>{event.preventDefault();grid.classList.remove('canvas-drop-target');const typeId=event.dataTransfer?.getData('application/x-workbench-widget');const def=widgets.find(w=>w.type_id===typeId);if(def)addDefinition(def);};
    const template=toolbar.querySelector('[data-canvas-template]');
    template.replaceChildren();
    if(canvasId.startsWith('identity:')){
      const text=document.createElement('span');text.textContent=following?'跟随身份底板':'独立布局';template.append(text);
      const edit=document.createElement('button');edit.type='button';edit.textContent='编辑身份底板';edit.dataset.canvasAction='template';template.append(edit);
      if(!following){const follow=document.createElement('button');follow.type='button';follow.textContent='重新跟随底板';follow.dataset.canvasAction='follow';template.append(follow);}
    }
    template.closest('details').hidden=!template.children.length;
    for(const button of toolbar.querySelectorAll('button,input'))if(!button.matches('[data-canvas-action="undo"],[data-canvas-action="redo"]'))button.disabled=busy;
    updateHistoryButtons();
  }
  async function persist(record=true){
    if(busy||disposed)return;if(record&&(!history.length||JSON.stringify(history[history.length-1])!==JSON.stringify(layout)))remember();busy=true;render();status.textContent='正在保存…';
    try{const result=await api(endpoint,'PUT',{layout:clone(layout)});if(disposed)return;confirmed=clone(result.layout);layout=clone(confirmed);following=false;status.textContent='已保存';}
    catch(error){if(disposed)return;layout=clone(confirmed);status.textContent='保存失败，已恢复上次布局：'+error.message;}
    finally{busy=false;render();}
  }
  async function createDynamicNode(item){
    const def=defOf(item);
    if(!def?.entry)throw new Error('该模块没有渲染入口');
    await ensureModuleStyle(def);
    const loaded=await import(withVersion(def.entry));
    const rawPlugin=loaded.default||loaded;
    const plugin=backKernel.resolveCard(rawPlugin,{api, locale:context.locale||'zh-CN', notify:context.notify})||rawPlugin;
    if(!plugin?.render)throw new Error('模块入口无效');
    const tile=document.createElement('section');tile.className='canvas-tile module-tile';tile.hidden=true;tile.dataset.canvasKey=def.key;tile.dataset.instanceId=item.instance_id;
    const controls=document.createElement('div');controls.className='canvas-controls module-tile-controls';controls.innerHTML=CANVAS_CONTROLS_HTML;
    const body=document.createElement('div');body.className='canvas-body module-tile-content';
    const resize=document.createElement('button');resize.type='button';resize.className='canvas-resize module-resize-handle';resize.dataset.canvasResize='';resize.setAttribute('aria-label','调整模块宽度和高度');resize.textContent='';
    tile.append(controls,body,resize);
    const ctx={
      api,
      identity:null,
      locale:context.locale||'zh-CN',
      escape:escHtml,
      instance:item,
      config:item.config||{},
      settings:item.config?.settings||{},
      dataUrl:`/api/overview/module-data/${encodeURIComponent(item.instance_id)}`,
      toast:context.notify,
      icon:name=>canvasIcon(name),
      updateSettings:patch=>{item.config={...item.config,settings:{...(item.config?.settings||{}),...patch}};render();},
      openDetail:()=>context.openTool?.({type_id:item.type_id,instance_id:item.instance_id,name:def.name,description:def.description,entry:def.entry,config:item.config||{}}),
    };
    const element=await plugin.render(ctx);
    if(!(element instanceof Element))throw new Error('模块渲染入口无效');
    body.append(element);
    let cleanup=null;
    if(plugin.mount){const mounted=await plugin.mount(element,ctx);cleanup=typeof mounted==='function'?mounted:(typeof mounted?.destroy==='function'?()=>mounted.destroy():null);}
    grid.append(tile);
    dynamic.set(item.instance_id,{tile,cleanup,plugin,element,def,ctx});
    return tile;
  }
  function disposeDynamic(item){
    const rec=dynamic.get(item.instance_id);if(!rec)return;
    try{rec.cleanup?.();}catch{}
    rec.tile.remove();dynamic.delete(item.instance_id);
  }
  function pruneDynamic(){
    for(const instanceId of [...dynamic.keys()]){
      if(layout.instances.some(item=>item.instance_id===instanceId))continue;
      const rec=dynamic.get(instanceId);try{rec.cleanup?.();}catch{}rec.tile.remove();dynamic.delete(instanceId);
    }
  }
  async function ensureNodes(){
    for(const item of layout.instances){
      if(tileOf(item))continue;
      if(!defOf(item)?.entry)continue;
      try{await createDynamicNode(item);}catch(error){status.textContent='模块加载失败：'+error.message;}
    }
  }
  async function addDefinition(def){
    if(!def.multiple&&layout.instances.some(i=>i.type_id===def.type_id)){status.textContent='该模块已添加';return;}
    const item={instance_id:'w_'+crypto.randomUUID().replaceAll('-',''),type_id:def.type_id,config:{}};
    for(const p of ['desktop','mobile']){const candidate=nearest(item,{x:1,y:1,w:p==='mobile'?24:(def.width||12),h:def.height||20,z:Math.min(1000,layout.instances.length)},p);if(!candidate){status.textContent='画布空间不足，请先整理模块。';return;}item[p]=candidate;}
    layout.instances.push(item);
    if(def.entry){
      try{await createDynamicNode(item);}
      catch(error){layout.instances=layout.instances.filter(i=>i!==item);status.textContent='模块加载失败：'+error.message;render();return;}
    }
    render();persist();
  }
  function picker(){
    const overlay=document.createElement('div');overlay.className='mcp-overlay';
    const cards=widgets.filter(def=>(def.entry||nodes.has(def.key))&&(!Array.isArray(def.placement)||def.placement.includes('toolbox')));
    overlay.innerHTML=`<div class="mcp-card">
      <header class="mcp-head">
        <span class="mcp-head-icon">${canvasIcon('plus')}</span>
        <div class="mcp-head-copy"><h3>添加模块</h3><p>把需要的能力放进这个工具箱，同一模块可以加多个。</p></div>
        <button type="button" class="mcp-close" data-picker-close aria-label="关闭">${canvasIcon('close')}</button>
      </header>
      <div class="mcp-list">${cards.map(def=>{const used=!def.multiple&&layout.instances.some(i=>i.type_id===def.type_id);
        return `<button type="button" class="mcp-item" data-widget-type="${escHtml(def.type_id)}" draggable="true" ${used?'disabled':''}>
          <span class="mcp-item-icon">${canvasIcon('block')}</span>
          <span class="mcp-item-copy"><strong>${escHtml(def.name)}</strong><small>${escHtml(def.description||'')}</small></span>
          <span class="mcp-item-action">${used?'已添加':canvasIcon('plus')+'添加'}</span>
        </button>`;}).join('')||'<p class="module-empty">没有可用的模块。</p>'}</div>
    </div>`;
    moduleRoot.append(overlay);
    const close=()=>overlay.remove();
    overlay.addEventListener('dragstart',event=>{const button=event.target.closest('[data-widget-type]');if(!button)return;event.dataTransfer?.setData('application/x-workbench-widget',button.dataset.widgetType);event.dataTransfer?.setData('text/plain',button.dataset.widgetType);});
    overlay.addEventListener('click',event=>{
      if(event.target===overlay||event.target.closest('[data-picker-close]'))return close();
      const button=event.target.closest('[data-widget-type]');if(!button||button.disabled)return;
      const def=widgets.find(w=>w.type_id===button.dataset.widgetType);close();if(def)addDefinition(def);
    });
    return close;
  }
  async function action(event){
    const button=event.target.closest('[data-canvas-action]');if(!button||busy)return;
    const name=button.dataset.canvasAction;
    if(name==='retry'){load();return;}
    if(name==='undo'){await restoreHistory(historyIndex-1);return;}
    if(name==='redo'){await restoreHistory(historyIndex+1);return;}
    if(!layout)return;
    if(name==='reset'){
      if(!confirm('恢复当前页面的默认模块和布局？业务数据不会删除。'))return;
      busy=true;render();try{const result=await api(endpoint,'PUT',{reset:true});if(disposed)return;layout=result.layout;for(const instance of layout.instances||[])instance.config=normalizeModuleConfig(instance.config);confirmed=clone(layout);following=false;status.textContent='已恢复默认';await ensureNodes();pruneDynamic();}catch(e){if(!disposed)status.textContent='恢复失败：'+e.message;}finally{busy=false;render();}return;
    }
    if(name==='edit'){editing=!editing;render();}
    if(name==='add'){editing=true;render();picker();}
    if(name==='follow'){
      busy=true;render();try{const result=await api(endpoint,'PUT',{follow_template:true});if(disposed)return;layout=result.layout;confirmed=clone(layout);following=true;status.textContent='已重新跟随底板';}catch(e){status.textContent=e.message;}finally{busy=false;render();}
    }
    if(name==='template'){
      const surface=layout.instances[0]?.type_id.split('.')[0]||context.identity?.module_id||'identity';
      const templateId='identity-template:'+surface;
      const dialog=document.createElement('dialog');dialog.className='canvas-template-dialog';
      const h=document.createElement('h2');h.textContent='身份底板';dialog.append(h);
      const note=document.createElement('p');note.textContent='修改底板只影响仍跟随它的身份。这里显示模块预览，不修改业务数据。';dialog.append(note);
      const previewCards=cards.filter(c=>c.element).map(c=>{const preview=document.createElement('div');preview.className='canvas-template-preview';preview.textContent=widgets.find(w=>w.key===c.key)?.name||c.key;dialog.append(preview);return {key:c.key,element:preview};});
      const close=document.createElement('button');close.textContent='关闭底板';close.type='button';dialog.append(close);moduleRoot.append(dialog);
      const cleanup=mountCanvas({moduleRoot:dialog,heading:note,cards:previewCards,context:{...context,identity:null},canvasId:templateId});
      close.onclick=()=>dialog.close();dialog.onclose=()=>{cleanup();dialog.remove();if(following)load();};dialog.showModal();
    }
  }
  toolbar.addEventListener('click',action);
  overlap.onchange=()=>{if(busy)return;const before=clone(layout);layout.canvas.allow_overlap=overlap.checked;
    if(!overlap.checked)for(const p of ['desktop','mobile'])for(const item of layout.instances){const g=nearest(item,item[p],p);if(!g){layout=before;render();status.textContent='无法消除重叠，请先移动模块。';return;}item[p]=g;}
    render();persist();};
  grid.onclick=event=>{if(!editing||busy||!layout)return;const tile=event.target.closest('[data-instance-id]');const item=layout.instances.find(i=>i.instance_id===tile?.dataset.instanceId);if(!item)return;
    if(event.target.closest('[data-canvas-remove]')){layout.instances=layout.instances.filter(i=>i!==item);disposeDynamic(item);}
    else if(event.target.closest('[data-canvas-up]')){const sorted=layout.instances.filter(i=>i!==item).sort((a,b)=>a[profile()].z-b[profile()].z);sorted.push(item);sorted.forEach((i,n)=>i[profile()].z=n);}
    else if(event.target.closest('[data-canvas-down]')){const sorted=layout.instances.filter(i=>i!==item).sort((a,b)=>a[profile()].z-b[profile()].z);sorted.unshift(item);sorted.forEach((i,n)=>i[profile()].z=n);}
    else if(event.target.closest('[data-canvas-config]')){{const def=widgets.find(w=>w.type_id===item.type_id)||{};
      openModuleSettingsDialog({config:item.config,definition:{name:item.config?.label||def.name||keyOf(item),description:def.description||'',settings:def.settings||[],settings_defaults:def.settings_defaults},
        escape:context?.escape,
        onApply:preview=>{item.config={...item.config,...preview};updateInstance(item);render();},
        onSave:saved=>{item.config={...saved};updateInstance(item);render();persist('设置已保存');}});}}
    else if(event.target.closest('[data-canvas-forward],[data-canvas-backward]')){const sorted=[...layout.instances].sort((a,b)=>a[profile()].z-b[profile()].z);const from=sorted.indexOf(item),to=Math.max(0,Math.min(sorted.length-1,from+(event.target.closest('[data-canvas-forward]')?1:-1)));sorted.splice(from,1);sorted.splice(to,0,item);sorted.forEach((i,n)=>i[profile()].z=n);}
    else return;render();persist();};
  grid.onpointerdown=event=>{
    const handle=event.target.closest('[data-canvas-drag],[data-canvas-resize]');if(!handle||!editing||busy||gesture||event.button!==0)return;
    const tile=handle.closest('[data-instance-id]');const item=layout.instances.find(i=>i.instance_id===tile.dataset.instanceId);if(!item)return;
    const gestureCfg=item.config||{};const resizeHandle=handle.hasAttribute('data-canvas-resize');
    if(resizeHandle?gestureCfg.lockedSize:gestureCfg.locked)return;
    event.preventDefault();const initial=clone(item[profile()]),p=profile(),x=event.clientX,y=event.clientY,resize=resizeHandle,pid=event.pointerId;
    const css=getComputedStyle(grid),gap=parseFloat(css.columnGap)||6,pitch=(grid.clientWidth+gap)/24,rowPitch=(parseFloat(css.gridAutoRows)||17)+(parseFloat(css.rowGap)||6);
    // 指针靠近视口上下边缘时自动滚动整页（和总览页 module-canvas 一致的体验）。
    // 位移统一用“文档坐标”算：clientY + scrollY，页面滚了多少，模块在文档里也跟多少。
    const SCROLL_EDGE=72,SCROLL_MAX=28,startScrollY=window.scrollY;
    let lastPointer={clientX:x,clientY:y},scrollRaf=0;
    const apply=(clientX,clientY)=>{const dx=Math.round((clientX-x)/pitch),dy=Math.round((clientY+window.scrollY-(y+startScrollY))/rowPitch);let g;
      if(resize){g={...initial,w:Math.max(2,Math.min(25-initial.x,initial.w+dx)),h:Math.max(6,Math.min(80,361-initial.y,initial.h+dy))};if(!free(item,g,p))return;}
      else g=nearest(item,{...initial,x:initial.x+dx,y:initial.y+dy},p);
      if(g){const cur=item[p];if(cur.x!==g.x||cur.y!==g.y||cur.w!==g.w||cur.h!==g.h){item[p]=g;render();}}
    };
    const scrollVelocity=clientY=>{
      const topDist=clientY,bottomDist=window.innerHeight-clientY;
      if(topDist<SCROLL_EDGE)return -SCROLL_MAX*Math.min(1,(SCROLL_EDGE-topDist)/SCROLL_EDGE)**1.4;
      if(bottomDist<SCROLL_EDGE)return SCROLL_MAX*Math.min(1,(SCROLL_EDGE-bottomDist)/SCROLL_EDGE)**1.4;
      return 0;
    };
    const scrollTick=()=>{scrollRaf=0;if(disposed)return;const v=scrollVelocity(lastPointer.clientY);if(!v)return;
      const before=window.scrollY;window.scrollBy(0,v);
      apply(lastPointer.clientX,lastPointer.clientY);
      scrollRaf=requestAnimationFrame(scrollTick);
    };
    const move=e=>{if(e.pointerId!==pid)return;lastPointer={clientX:e.clientX,clientY:e.clientY};apply(e.clientX,e.clientY);if(!scrollRaf)scrollRaf=requestAnimationFrame(scrollTick);};
    const end=e=>{if(e&&e.pointerId!==pid)return;if(scrollRaf){cancelAnimationFrame(scrollRaf);scrollRaf=0;}document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',cancel);gesture=null;if(!disposed&&JSON.stringify(initial)!==JSON.stringify(item[p]))persist();};
    const cancel=e=>{if(e&&e.pointerId!==pid)return;if(scrollRaf){cancelAnimationFrame(scrollRaf);scrollRaf=0;}item[p]=initial;end(e);render();};
    gesture=()=>cancel();document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',cancel);
  };
  grid.onkeydown=event=>{
    if(!editing||busy||!layout||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
    const handle=event.target.closest('[data-canvas-drag],[data-canvas-resize]');if(!handle)return;
    const item=layout.instances.find(i=>i.instance_id===handle.closest('[data-instance-id]').dataset.instanceId);if(!item)return;
    event.preventDefault();const p=profile(),old=item[p],step=event.shiftKey?6:2,dx=event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0,dy=event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0;
    let candidate;
    if(handle.hasAttribute('data-canvas-resize')){candidate={...old,w:Math.max(2,Math.min(25-old.x,old.w+dx)),h:Math.max(6,Math.min(80,361-old.y,old.h+dy))};if(!free(item,candidate,p))return;}
    else candidate=nearest(item,{...old,x:old.x+dx,y:old.y+dy},p);
    if(candidate){item[p]=candidate;render();persist();}
  };
  const media=matchMedia('(max-width:760px)');const change=()=>{gesture?.();mobile=media.matches;render();};media.addEventListener('change',change);
  const onTheme=()=>{if(!disposed&&!busy)render();};window.addEventListener('wb-theme-applied',onTheme);
  async function load(){status.textContent='正在读取布局…';try{const result=await api(endpoint);if(disposed)return;layout=result.layout;widgets=result.widgets;for(const instance of layout.instances||[])instance.config=normalizeModuleConfig(instance.config);
    // Launcher cards are entry points, not content panels. Clamp a stale tall
    // geometry left over from an earlier inline build back to the card height.
    let normalized=false;
    for(const item of layout.instances){const def=widgets.find(w=>w.type_id===item.type_id);if(!def?.launcher||!def.height)continue;for(const p of ['desktop','mobile']){const g=item[p];if(g&&g.h>=def.height*2){g.h=def.height;normalized=true;}}}
    following=result.following_template;confirmed=clone(layout);history=[clone(layout)];historyIndex=0;status.textContent='';await ensureNodes();if(disposed)return;render();if(normalized)persist(false);}catch(e){if(!disposed){status.textContent='布局读取失败：'+e.message;toolbar.querySelector('[data-canvas-action="retry"]').hidden=false;}}}
  load();
  return ()=>{disposed=true;gesture?.();for(const rec of dynamic.values()){try{rec.cleanup?.();}catch{}rec.tile.remove();}dynamic.clear();window.removeEventListener('wb-theme-applied',onTheme);media.removeEventListener('change',change);toolbar.removeEventListener('click',action);grid.onpointerdown=null;grid.onclick=null;grid.onkeydown=null;moduleRoot.querySelectorAll('.canvas-picker,.canvas-template-dialog,.mcp-overlay').forEach(d=>d.remove());};
}
