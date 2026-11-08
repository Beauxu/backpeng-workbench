// Trusted browsers use revocable server credentials, never a fingerprint as a key.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const label = () => {
  const ua=navigator.userAgent;
  const os=/Android/.test(ua)?'Android':/iPhone|iPad/.test(ua)?'iOS':/Windows/.test(ua)?'Windows':/Mac/.test(ua)?'macOS':'Linux';
  const browser=/Edg\//.test(ua)?'Edge':/Firefox\//.test(ua)?'Firefox':/Chrome\//.test(ua)?'Chrome':'Safari';
  return os+' · '+browser;
};
const expiry = value => value ? new Date(value*1000).toLocaleString() : '长期信任 · 可随时撤销';
let api, onApproved, pairTimer, pairGeneration=0;
export function stopTrustedPair(){pairGeneration++;clearTimeout(pairTimer);}
export function initTrustedLogin(options){
  api=options.api;onApproved=options.onApproved;
  const form=document.querySelector('#authForm');
  if(document.querySelector('#authUsername'))return;
  form.insertAdjacentHTML('afterbegin','<label class="field-label" for="authUsername">账号</label><input id="authUsername" class="text-input" autocomplete="username" maxlength="40" value="Backpeng" required>');
  const extras=document.createElement('div');extras.className='trusted-login-options';
  extras.innerHTML=`<label class="field-label" for="authDeviceLabel">此浏览器名称</label><input id="authDeviceLabel" class="text-input" maxlength="80" value="${esc(label())}"><label class="field-label" for="authTrustDays">普通账号信任期限</label><select id="authTrustDays" class="select-input"><option value="0">仅本次（最长8小时）</option><option value="1">1天</option><option value="7" selected>7天</option><option value="30">30天</option></select><p class="field-hint">管理员成功登录后自动长期信任。普通账号按所选期限；退出登录会撤销当前信任。</p>`;
  form.insertBefore(extras,document.querySelector('#authError'));
  const pair=document.createElement('div');pair.className='trusted-pair';
  pair.innerHTML='<button type="button" class="button wide" id="trustedPairRequest">请管理员授权此浏览器</button><p id="trustedPairStatus" role="status"></p>';
  form.after(pair);
  document.querySelector('#trustedPairRequest').addEventListener('click',async()=>{
    stopTrustedPair();const generation=pairGeneration;const button=document.querySelector('#trustedPairRequest'),status=document.querySelector('#trustedPairStatus');button.disabled=true;
    try{
      const request=await api('/api/auth/pair/request','POST',{label:document.querySelector('#authDeviceLabel').value});
      if(generation!==pairGeneration)return;
      status.textContent='授权码：'+request.code+'。5分钟有效，请让管理员在“账号与设备”中批准。不要转发陌生人的授权码。';
      const poll=async()=>{
        if(generation!==pairGeneration)return;
        if(Date.now()/1000>=request.expires_at){status.textContent='授权码已过期，请重新申请。';button.disabled=false;return;}
        try{
          const result=await api('/api/auth/pair/poll','POST',{secret:request.secret});
          if(generation!==pairGeneration)return;
          if(result.status==='approved'){stopTrustedPair();button.disabled=false;status.textContent='授权成功';await onApproved();return;}
        }catch(error){status.textContent=error.message;button.disabled=false;return;}
        pairTimer=setTimeout(poll,2000);
      };
      pairTimer=setTimeout(poll,2000);
    }catch(error){status.textContent=error.message;button.disabled=false;}
  });
  window.addEventListener('pagehide',stopTrustedPair);
}
export function refreshTrustedDevice({user}){
  let root=document.querySelector('#trustedCurrentDevice');
  if(!root){root=document.createElement('div');root.id='trustedCurrentDevice';document.querySelector('.sidebar-bottom').prepend(root);}
  if(!user){root.replaceChildren();document.querySelector('#trustedManager')?.remove();return;}
  root.innerHTML=`<strong>${esc(user.username)} · ${user.role==='admin'?'管理员':'普通账号'}</strong><span>${esc(user.device_label||label())}</span><small>${esc(expiry(user.expires_at))}</small><button type="button" class="button small">账号与设备</button>`;
  root.querySelector('button').onclick=()=>openManager(user);
}
export async function openManager(user){
  document.querySelector('#trustedManager')?.remove();
  const modal=document.createElement('div');modal.id='trustedManager';modal.className='modal-backdrop';
  modal.innerHTML='<section class="modal-card wide-modal" role="dialog" aria-modal="true" aria-label="账号与可信浏览器"><div class="modal-header"><h2>账号与可信浏览器</h2><button class="modal-close" aria-label="关闭">×</button></div><div class="trusted-content">正在读取…</div><p class="trusted-error" role="alert"></p></section>';
  document.body.append(modal);modal.querySelector('.modal-close').onclick=()=>modal.remove();
  const content=modal.querySelector('.trusted-content'),error=modal.querySelector('.trusted-error');
  const run=async fn=>{error.textContent='';try{await fn();}catch(e){error.textContent=e.message;}};
  const load=async()=>{
    const {devices}=await api('/api/auth/devices');
    const accounts=user.role==='admin'?(await api('/api/auth/accounts')).accounts:[];
    if(!modal.isConnected)return;
    content.innerHTML=`<p>信任的是当前浏览器配置文件。清理站点数据、换浏览器需要重新验证。</p><h3>可信浏览器</h3><div class="trusted-devices">${devices.map(d=>`<article class="trusted-device"><strong>${esc(d.device_label)}${d.current?'（当前）':''}</strong><small>${esc(d.username)} · ${esc(expiry(d.expires_at))}</small><small>最近使用：${esc(new Date(d.last_seen*1000).toLocaleString())}</small><div><button class="button small" data-rename="${esc(d.id)}">重命名</button> <button class="button small danger" data-revoke="${esc(d.id)}">撤销信任</button></div></article>`).join('')||'暂无可信浏览器'}</div>
    ${user.role==='admin'?`<h3>账号管理</h3><div>${accounts.map(a=>`<p>${esc(a.username)} · ${a.role==='admin'?'管理员':'普通账号'} · ${esc(a.status)} ${a.role!=='admin'&&a.status==='active'?`<button type="button" class="button small danger" data-disable="${a.id}">禁用</button>`:''}</p>`).join('')}</div><form id="trustedCreate"><input class="text-input" name="username" placeholder="新账号" autocomplete="off" required maxlength="40"><input class="text-input" name="password" type="password" placeholder="初始密码（至少8位）" autocomplete="new-password" required minlength="8" maxlength="200"><button class="button">创建普通账号</button></form><h3>批准新浏览器</h3><form id="trustedApprove"><p>仅批准你认识并确认用途的设备。管理员账号将获得长期访问权限。</p><input class="text-input" name="code" placeholder="10位授权码" maxlength="10" required><select class="select-input" name="user_id">${accounts.filter(a=>a.status==='active').map(a=>`<option value="${a.id}">${esc(a.username)} · ${esc(a.role)}</option>`).join('')}</select><select class="select-input" name="trust_days"><option value="0">仅本次</option><option value="1">1天</option><option value="7">7天</option><option value="30">30天</option></select><button class="button primary">确认批准</button></form>`:''}
    <h3>修改密码</h3><form id="trustedPassword"><input class="text-input" name="current_password" type="password" placeholder="当前密码" autocomplete="current-password" required><input class="text-input" name="new_password" type="password" placeholder="新密码（至少8位）" autocomplete="new-password" minlength="8" maxlength="200" required><p>修改后撤销此账号所有浏览器信任，需要重新登录。</p><button class="button">修改密码并退出</button></form>`;
    content.querySelectorAll('[data-rename]').forEach(b=>b.onclick=()=>{const value=prompt('新的浏览器名称');if(value!==null)run(async()=>{await api('/api/auth/devices/rename','POST',{id:b.dataset.rename,label:value});await load();});});
    content.querySelectorAll('[data-revoke]').forEach(b=>b.onclick=()=>{if(confirm('撤销该浏览器信任？'))run(async()=>{await api('/api/auth/devices/revoke','POST',{id:b.dataset.revoke});if(b.dataset.revoke===user.device_id)location.reload();else await load();});});
    content.querySelectorAll('[data-disable]').forEach(b=>b.onclick=()=>{if(confirm('禁用此账号并撤销其设备信任？'))run(async()=>{await api('/api/auth/accounts/disable','POST',{id:Number(b.dataset.disable)});await load();});});
    for(const [id,endpoint] of [['trustedCreate','accounts/create'],['trustedApprove','pair/approve'],['trustedPassword','password']]){
      const form=content.querySelector('#'+id);if(!form)continue;
      form.onsubmit=e=>{e.preventDefault();const data=Object.fromEntries(new FormData(form));run(async()=>{await api('/api/auth/'+endpoint,'POST',data);form.reset();if(id==='trustedPassword')location.reload();else{await load();error.textContent=id==='trustedApprove'?'已批准，请回到新浏览器等待连接。':'账号已创建。';}});};
    }
  };
  await run(load);
}
