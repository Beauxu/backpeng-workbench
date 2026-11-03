// Shared module canvas. State belongs to this mount, never to another account.
export function mountCanvas({moduleRoot,heading,cards,context,canvasId}) {
  let disposed=false,editing=false,layout=null,confirmed=null,widgets=[],following=false,busy=false,gesture=null,history=[],historyIndex=-1;
  let mobile=matchMedia('(max-width:760px)').matches;
  const profile=()=>mobile?'mobile':'desktop';
  const clone=x=>JSON.parse(JSON.stringify(x));
  const endpoint='/api/canvases/'+encodeURIComponent(canvasId);
  const api=context.api;
  const toolbar=document.createElement('div'); toolbar.className='canvas-toolbar';
  toolbar.innerHTML='<span data-canvas-profile></span><button type="button" data-canvas-action="edit">调整布局</button><button type="button" data-canvas-action="add">添加模块</button><button type="button" data-canvas-action="undo" disabled>撤销</button><button type="button" data-canvas-action="redo" disabled>重做</button><button type="button" data-canvas-action="reset">恢复默认</button><button type="button" data-canvas-action="retry" hidden>重试加载</button><label><input type="checkbox" data-canvas-overlap>允许重叠</label><span data-canvas-template></span><span role="status" data-canvas-status></span>';
  const grid=document.createElement('div');grid.className='canvas-grid';
  heading.after(toolbar,grid);
  const originalParents=new Set(cards.map(c=>c.element?.parentElement).filter(Boolean));
  const nodes=new Map();
  const configs=new Map();
  for(const card of cards){if(!card.element)continue;const tile=document.createElement('section');tile.className='canvas-tile';tile.hidden=true;tile.dataset.canvasKey=card.key;
    const controls=document.createElement('div');controls.className='canvas-controls';
    controls.innerHTML='<button type="button" data-canvas-drag aria-label="移动模块">⠿</button><span data-canvas-name></span><button type="button" data-canvas-up aria-label="模块置顶">置顶</button><button type="button" data-canvas-forward aria-label="上移一层">上移</button><button type="button" data-canvas-backward aria-label="下移一层">下移</button><button type="button" data-canvas-down aria-label="模块置底">置底</button><button type="button" data-canvas-config aria-label="模块设置">设置</button><button type="button" data-canvas-remove aria-label="移除模块">移除</button>';
    const body=document.createElement('div');body.className='canvas-body';body.append(card.element);tile.append(controls,body);
    const resize=document.createElement('button');resize.type='button';resize.className='canvas-resize';resize.dataset.canvasResize='';resize.setAttribute('aria-label','调整模块宽度和高度');resize.textContent='◢';tile.append(resize);
    nodes.set(card.key,tile);grid.append(tile);
  }
  for(const parent of originalParents)if(parent!==heading&&!parent.children.length&&!parent.textContent.trim())parent.remove();
  const status=toolbar.querySelector('[data-canvas-status]');
  const overlap=toolbar.querySelector('[data-canvas-overlap]');
  function snapshot(){return clone(layout);}
  function remember(){if(!layout)return;history=history.slice(0,historyIndex+1);history.push(snapshot());if(history.length>30)history.shift();historyIndex=history.length-1;updateHistoryButtons();}
  function updateHistoryButtons(){toolbar.querySelector('[data-canvas-action="undo"]').disabled=historyIndex<=0||busy;toolbar.querySelector('[data-canvas-action="redo"]').disabled=historyIndex<0||historyIndex>=history.length-1||busy;}
  function restoreHistory(index){if(index<0||index>=history.length)return;layout=clone(history[index]);historyIndex=index;render();persist();}
  const keyOf=item=>item.type_id.split('.').slice(1).join('.');
  const collide=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;
  function free(item,g,p=profile()){return layout.canvas.allow_overlap||layout.instances.every(other=>other===item||!collide(other[p],g));}
  function nearest(item,g,p=profile()){
    g={...g,x:Math.max(1,Math.min(13-g.w,g.x)),y:Math.max(1,Math.min(150,g.y))};
    if(free(item,g,p))return g;
    let best=null,score=Infinity;
    for(let y=1;y<=Math.min(150,181-g.h);y++)for(let x=1;x<=13-g.w;x++){
      const s=Math.abs(x-g.x)+Math.abs(y-g.y);if(s>=score)continue;
      const candidate={...g,x,y};if(free(item,candidate,p)){best=candidate;score=s;}
    }return best;
  }
  function render(){
    if(disposed||!layout)return;
    toolbar.querySelector('[data-canvas-profile]').textContent=mobile?'手机布局':'电脑布局';
    toolbar.querySelector('[data-canvas-action="edit"]').textContent=editing?'完成':'调整布局';
    toolbar.querySelector('[data-canvas-action="add"]').hidden=!editing;
    toolbar.querySelector('[data-canvas-action="reset"]').hidden=!editing;
    toolbar.querySelector('[data-canvas-action="retry"]').hidden=true;
    overlap.parentElement.hidden=!editing;overlap.checked=layout.canvas.allow_overlap;
    grid.classList.toggle('canvas-editing',editing);
    for(const node of nodes.values())node.hidden=true;
    for(const item of layout.instances){const node=nodes.get(keyOf(item));if(!node)continue;const g=item[profile()];node.hidden=false;node.dataset.instanceId=item.instance_id;const cfg=item.config||{};node.dataset.variant=cfg.variant||'solid';node.dataset.locked=String(Boolean(cfg.locked));node.dataset.hiddenDesktop=String(Boolean(cfg.hiddenDesktop));node.dataset.hiddenMobile=String(Boolean(cfg.hiddenMobile));node.style.setProperty('--module-accent',cfg.accent||'var(--wb-accent)');node.style.setProperty('--module-bg',cfg.background||'var(--wb-surface)');node.style.setProperty('--module-radius',`${Number.isInteger(cfg.radius)?cfg.radius:18}px`);node.style.setProperty('--module-opacity',String(cfg.opacity??1));node.style.gridColumn=`${g.x} / span ${g.w}`;node.style.gridRow=`${g.y} / span ${g.h}`;node.style.height=mobile?`${g.h*32+(g.h-1)*8}px`:'';node.style.zIndex=g.z;
      node.querySelector('[data-canvas-name]').textContent=item.config?.label||widgets.find(w=>w.type_id===item.type_id)?.name||keyOf(item);
      node.querySelector('[data-canvas-up]').hidden=!layout.canvas.allow_overlap;node.querySelector('[data-canvas-down]').hidden=!layout.canvas.allow_overlap;node.querySelector('[data-canvas-forward]').hidden=!layout.canvas.allow_overlap;node.querySelector('[data-canvas-backward]').hidden=!layout.canvas.allow_overlap;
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
    for(const button of toolbar.querySelectorAll('button,input'))if(!button.matches('[data-canvas-action="undo"],[data-canvas-action="redo"]'))button.disabled=busy;
    updateHistoryButtons();
  }
  async function persist(record=true){
    if(busy||disposed)return;if(record&&(!history.length||JSON.stringify(history[history.length-1])!==JSON.stringify(layout)))remember();busy=true;render();status.textContent='正在保存…';
    try{const result=await api(endpoint,'PUT',{layout:clone(layout)});if(disposed)return;confirmed=clone(result.layout);layout=clone(confirmed);following=false;status.textContent='已保存';}
    catch(error){if(disposed)return;layout=clone(confirmed);status.textContent='保存失败，已恢复上次布局：'+error.message;}
    finally{busy=false;render();}
  }
  async function addDefinition(def){
    if(!def.multiple&&layout.instances.some(i=>i.type_id===def.type_id)){status.textContent='该模块已添加';return;}
    if(!nodes.has(def.key)){
      if(!def.entry){status.textContent='该模块没有渲染入口';return;}
      try{
        const loaded=await import(def.entry);const plugin=loaded.default;
        const element=plugin?.render?.({locale:context.locale,escape:context.escape,api:context.api,canvasId});
        if(!(element instanceof Element)){status.textContent='模块渲染入口无效';return;}
        const tile=document.createElement('section');tile.className='canvas-tile';tile.hidden=true;tile.dataset.canvasKey=def.key;
        const controls=document.createElement('div');controls.className='canvas-controls';controls.innerHTML='<button type="button" data-canvas-drag aria-label="移动模块">⠿</button><span data-canvas-name></span><button type="button" data-canvas-config>设置</button><button type="button" data-canvas-remove>移除</button>';
        const body=document.createElement('div');body.className='canvas-body';body.append(element);tile.append(controls,body);const resize=document.createElement('button');resize.type='button';resize.className='canvas-resize';resize.dataset.canvasResize='';resize.textContent='◢';tile.append(resize);nodes.set(def.key,tile);grid.append(tile);
      }catch(error){status.textContent='模块加载失败：'+error.message;return;}
    }
    const item={instance_id:'w_'+crypto.randomUUID().replaceAll('-',''),type_id:def.type_id,config:{}};
    for(const p of ['desktop','mobile']){const candidate=nearest(item,{x:1,y:1,w:p==='mobile'?12:def.width,h:def.height,z:Math.min(1000,layout.instances.length)},p);if(!candidate){status.textContent='画布空间不足，请先整理模块。';return;}item[p]=candidate;}
    layout.instances.push(item);render();persist();
  }
  function picker(){
    const dialog=document.createElement('dialog');dialog.className='canvas-picker';
    const title=document.createElement('h2');title.textContent='添加模块';dialog.append(title);
    for(const def of widgets){if(!nodes.has(def.key))continue;const button=document.createElement('button');button.type='button';button.draggable=true;button.dataset.widgetType=def.type_id;const exists=layout.instances.some(i=>i.type_id===def.type_id);button.textContent=def.name+(exists&&!def.multiple?' · 已添加':'');button.disabled=exists&&!def.multiple;
      button.addEventListener('dragstart',event=>{event.dataTransfer?.setData('application/x-workbench-widget',def.type_id);event.dataTransfer?.setData('text/plain',def.type_id);});
      button.onclick=()=>{dialog.close();addDefinition(def);};dialog.append(button);
    }
    const close=document.createElement('button');close.type='button';close.textContent='关闭';close.onclick=()=>dialog.close();dialog.append(close);dialog.ondragover=event=>event.preventDefault();dialog.ondrop=event=>{event.preventDefault();const typeId=event.dataTransfer?.getData('application/x-workbench-widget')||event.dataTransfer?.getData('text/plain');const def=widgets.find(w=>w.type_id===typeId);if(def){dialog.close();addDefinition(def);}};dialog.onclose=()=>dialog.remove();moduleRoot.append(dialog);dialog.showModal();
  }
  async function action(event){
    const button=event.target.closest('[data-canvas-action]');if(!button||busy)return;
    const name=button.dataset.canvasAction;
    if(name==='retry'){load();return;}
    if(name==='undo'){if(historyIndex>0){historyIndex--;layout=clone(history[historyIndex]);persist(false);}return;}
    if(name==='redo'){if(historyIndex<history.length-1){historyIndex++;layout=clone(history[historyIndex]);persist(false);}return;}
    if(!layout)return;
    if(name==='reset'){
      if(!confirm('恢复当前页面的默认模块和布局？业务数据不会删除。'))return;
      busy=true;render();try{const result=await api(endpoint,'PUT',{reset:true});if(disposed)return;layout=result.layout;confirmed=clone(layout);following=false;status.textContent='已恢复默认';}catch(e){if(!disposed)status.textContent='恢复失败：'+e.message;}finally{busy=false;render();}return;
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
    if(event.target.closest('[data-canvas-remove]'))layout.instances=layout.instances.filter(i=>i!==item);
    else if(event.target.closest('[data-canvas-up]')){const sorted=layout.instances.filter(i=>i!==item).sort((a,b)=>a[profile()].z-b[profile()].z);sorted.push(item);sorted.forEach((i,n)=>i[profile()].z=n);}
    else if(event.target.closest('[data-canvas-down]')){const sorted=layout.instances.filter(i=>i!==item).sort((a,b)=>a[profile()].z-b[profile()].z);sorted.unshift(item);sorted.forEach((i,n)=>i[profile()].z=n);}
    else if(event.target.closest('[data-canvas-config]')){const dialog=document.createElement('dialog');dialog.className='canvas-config-dialog';const title=document.createElement('h2');title.textContent='模块设置';const label=document.createElement('label');label.textContent='模块实例名称';const input=document.createElement('input');input.className='text-input';input.maxLength=80;input.value=item.config?.label||'';label.append(input);const variant=document.createElement('select');variant.className='select-input';for(const value of ['solid','soft','glass','outline']){const option=document.createElement('option');option.value=value;option.textContent=value;option.selected=(item.config?.variant||'solid')===value;variant.append(option);}const variantLabel=document.createElement('label');variantLabel.textContent='模块外壳';variantLabel.append(variant);const accent=document.createElement('input');accent.type='color';accent.value=item.config?.accent||'#e1b36d';const bg=document.createElement('input');bg.type='color';bg.value=item.config?.background||'#ffffff';const radius=document.createElement('input');radius.type='number';radius.min=0;radius.max=40;radius.value=item.config?.radius??18;const opacity=document.createElement('input');opacity.type='range';opacity.min='.55';opacity.max='1';opacity.step='.05';opacity.value=item.config?.opacity??1;const locked=document.createElement('input');locked.type='checkbox';locked.checked=Boolean(item.config?.locked);const lockedLabel=document.createElement('label');lockedLabel.textContent='锁定位置';lockedLabel.append(locked);const save=document.createElement('button');save.type='button';save.textContent='保存设置';const close=document.createElement('button');close.type='button';close.textContent='关闭';dialog.append(title,label,variantLabel,document.createTextNode('强调色'),accent,document.createTextNode('背景色'),bg,document.createTextNode('圆角'),radius,document.createTextNode('透明度'),opacity,lockedLabel,save,close);save.onclick=()=>{item.config={...item.config,label:input.value.trim(),variant:variant.value,accent:accent.value,background:bg.value,radius:Number(radius.value),opacity:Number(opacity.value),locked:locked.checked};dialog.close();render();persist();};close.onclick=()=>dialog.close();dialog.ondragover=event=>event.preventDefault();dialog.ondrop=event=>{event.preventDefault();const typeId=event.dataTransfer?.getData('application/x-workbench-widget')||event.dataTransfer?.getData('text/plain');const def=widgets.find(w=>w.type_id===typeId);if(def){dialog.close();addDefinition(def);}};dialog.onclose=()=>dialog.remove();moduleRoot.append(dialog);dialog.showModal();}
    else if(event.target.closest('[data-canvas-forward],[data-canvas-backward]')){const sorted=[...layout.instances].sort((a,b)=>a[profile()].z-b[profile()].z);const from=sorted.indexOf(item),to=Math.max(0,Math.min(sorted.length-1,from+(event.target.closest('[data-canvas-forward]')?1:-1)));sorted.splice(from,1);sorted.splice(to,0,item);sorted.forEach((i,n)=>i[profile()].z=n);}
    else return;render();persist();};
  grid.onpointerdown=event=>{
    const handle=event.target.closest('[data-canvas-drag],[data-canvas-resize]');if(!handle||!editing||busy||gesture||event.button!==0)return;
    const tile=handle.closest('[data-instance-id]');const item=layout.instances.find(i=>i.instance_id===tile.dataset.instanceId);if(!item)return;
    event.preventDefault();const initial=clone(item[profile()]),p=profile(),x=event.clientX,y=event.clientY,resize=handle.hasAttribute('data-canvas-resize'),pid=event.pointerId;
    const css=getComputedStyle(grid),gap=parseFloat(css.columnGap)||12,pitch=(grid.clientWidth+gap)/12,rowPitch=(parseFloat(css.gridAutoRows)||32)+(parseFloat(css.rowGap)||12);
    const move=e=>{if(e.pointerId!==pid)return;const dx=Math.round((e.clientX-x)/pitch),dy=Math.round((e.clientY-y)/rowPitch);let g;
      if(resize){g={...initial,w:Math.max(1,Math.min(13-initial.x,initial.w+dx)),h:Math.max(3,Math.min(40,181-initial.y,initial.h+dy))};if(!free(item,g,p))return;}
      else g=nearest(item,{...initial,x:initial.x+dx,y:initial.y+dy},p);
      if(g){item[p]=g;render();}
    };
    const end=e=>{if(e&&e.pointerId!==pid)return;document.removeEventListener('pointermove',move);document.removeEventListener('pointerup',end);document.removeEventListener('pointercancel',cancel);gesture=null;if(!disposed&&JSON.stringify(initial)!==JSON.stringify(item[p]))persist();};
    const cancel=e=>{if(e&&e.pointerId!==pid)return;item[p]=initial;end(e);render();};
    gesture=()=>cancel();document.addEventListener('pointermove',move);document.addEventListener('pointerup',end);document.addEventListener('pointercancel',cancel);
  };
  grid.onkeydown=event=>{
    if(!editing||busy||!layout||!['ArrowLeft','ArrowRight','ArrowUp','ArrowDown'].includes(event.key))return;
    const handle=event.target.closest('[data-canvas-drag],[data-canvas-resize]');if(!handle)return;
    const item=layout.instances.find(i=>i.instance_id===handle.closest('[data-instance-id]').dataset.instanceId);if(!item)return;
    event.preventDefault();const p=profile(),old=item[p],step=event.shiftKey?3:1,dx=event.key==='ArrowRight'?step:event.key==='ArrowLeft'?-step:0,dy=event.key==='ArrowDown'?step:event.key==='ArrowUp'?-step:0;
    let candidate;
    if(handle.hasAttribute('data-canvas-resize')){candidate={...old,w:Math.max(1,Math.min(13-old.x,old.w+dx)),h:Math.max(3,Math.min(40,181-old.y,old.h+dy))};if(!free(item,candidate,p))return;}
    else candidate=nearest(item,{...old,x:old.x+dx,y:old.y+dy},p);
    if(candidate){item[p]=candidate;render();persist();}
  };
  const media=matchMedia('(max-width:760px)');const change=()=>{gesture?.();mobile=media.matches;render();};media.addEventListener('change',change);
  async function load(){status.textContent='正在读取布局…';try{const result=await api(endpoint);if(disposed)return;layout=result.layout;widgets=result.widgets;following=result.following_template;confirmed=clone(layout);history=[clone(layout)];historyIndex=0;status.textContent='';render();}catch(e){if(!disposed){status.textContent='布局读取失败：'+e.message;toolbar.querySelector('[data-canvas-action="retry"]').hidden=false;}}}
  load();
  return ()=>{disposed=true;gesture?.();media.removeEventListener('change',change);toolbar.removeEventListener('click',action);grid.onpointerdown=null;grid.onclick=null;grid.onkeydown=null;moduleRoot.querySelectorAll('.canvas-picker,.canvas-template-dialog').forEach(d=>d.remove());};
}
