import {mountCanvas} from '/canvas.js?v=20261217c';
import backKernel from '/back-core.js?v=20261217c';
 'use strict';

  const DEVICE_KEY = 'personal-workbench-device-id-v1';
  const TEXT_LIMIT = 1024 * 1024;
  const CLOUD_LIMIT = 50 * 1024 * 1024;
  const CLOUD_MAX = 25 * 1024 * 1024 * 1024;
  const DEVICE_PREVIEW_LIMIT = 5;
  let showAllDevices = false;
  const COPY = {
    'zh-CN': {
      tools:'工具箱', toolsSub:'按类别收纳工作台工具。', category:'设备协作', categorySub:'在已登录的设备之间安全传递文字和文件。',
      open:'打开工具', back:'返回工具箱', title:'设备协作', subtitle:'把内容投递到自己的其他设备；设备离线时也会保留在收件箱。',
      current:'当前设备', deviceName:'设备名称', saveName:'保存名称', deviceList:'已登录设备', online:'在线', offline:'离线', thisDevice:'此设备',
      sendTo:'接收设备', allDevices:'发送到全部设备', noDevices:'暂时还没有登记的设备。请先在另一台设备登录工作台。',
      textTab:'文字', fileTab:'文件', textLabel:'粘贴或输入文字', textHint:'最多 1 MB；内容仅在你选择设备后发送。', textPlaceholder:'在这里粘贴或输入要发送的内容…',
      fileHint:'文件通过 storage.to 云端链接发送，请先在服务端配置云端凭据。', chooseFile:'选择文件', noFile:'尚未选择文件', send:'发送到收件箱', sending:'正在发送…',
      fileHintCloud:'选择文件发送。文件经 storage.to 云端链接传输，超过 50 MB 自动分片，单个文件最大 25 GB；链接 3 天后过期，可直接转发给外部设备。',
      cloudLink:'云端链接', cloudProgress:'正在上传到云端 {percent}%', cloudDisabled:'云端链接未配置，暂时无法发送文件。', cloudTooLarge:'单个文件不能超过 25 GB。',
      copyLink:'复制链接', linkCopied:'链接已复制', openLink:'打开链接', cloudExpiry:'云端链接 · {days} 天后过期',
      inbox:'收件箱', sent:'最近发送', refresh:'刷新', emptyInbox:'收件箱还是空的。', emptySent:'还没有发送记录。',
      sender:'来自', sentAt:'发送时间', expires:'到期时间', status:'状态', unread:'未查看', seen:'已查看', delivered:'已送达，待查看',
      queued:'已暂存，设备离线', copy:'复制文字', download:'下载文件', delete:'删除', confirmDelete:'从这台设备的收件箱删除这项内容？',
      copied:'文字已复制', sentOk:'已发送，内容会保留 7 天。', deletedOk:'已从此设备收件箱删除。', saved:'设备名称已更新。',
      noTargets:'请选择至少一台接收设备。', emptyText:'请先输入要发送的文字。', textTooLong:'文字超过 1 MB 限制。', fileTooLong:'文件超过 100 MB 限制。',
      noFileSelected:'请先选择一个文件。', secureClipboard:'浏览器未允许复制，请检查站点剪贴板权限。', loadError:'无法读取设备或收件箱，请刷新后重试。',
      badge:'默认保留 7 天', size:'大小', targets:'接收设备', allSelected:'已选择全部设备', selected:'已选择 {count} 台设备',
      textItem:'文字', fileItem:'文件', removeError:'删除失败，请刷新后重试。', sendError:'发送失败，请检查网络后重试。', renameError:'设备名称保存失败。',
      showAllDevices:'显示全部 {count} 台设备', collapseDevices:'收起列表', removeDevice:'移除设备',
      removeDeviceConfirm:'把这台设备从列表移除？它的收件箱将不再接收新内容。', removedDevice:'设备已移除。', removeDeviceError:'移除设备失败，请刷新后重试。'
    },
    en: {
      tools:'Toolbox', toolsSub:'Tools organized by category.', category:'Device collaboration', categorySub:'Send text and files between your signed-in devices.',
      open:'Open tool', back:'Back to toolbox', title:'Device collaboration', subtitle:'Send items to your other devices. They stay in the inbox while a device is offline.',
      current:'This device', deviceName:'Device name', saveName:'Save name', deviceList:'Signed-in devices', online:'Online', offline:'Offline', thisDevice:'This device',
      sendTo:'Recipients', allDevices:'Send to all devices', noDevices:'No devices are registered yet. Sign in to the workbench on another device first.',
      textTab:'Text', fileTab:'File', textLabel:'Paste or type text', textHint:'Up to 1 MB. Text is sent only to the devices you choose.', textPlaceholder:'Paste or type the content to send…',
      fileHint:'Files are sent as storage.to cloud links; configure the cloud credentials on the server first.', chooseFile:'Choose file', noFile:'No file selected', send:'Send to inbox', sending:'Sending…',
      fileHintCloud:'Choose a file to send. Files travel as storage.to cloud links: anything over 50 MB is uploaded in parts, 25 GB maximum per file, and links expire in 3 days.',
      cloudLink:'Cloud link', cloudProgress:'Uploading to the cloud {percent}%', cloudDisabled:'Cloud links are not configured, sending files is unavailable.', cloudTooLarge:'A single file cannot exceed 25 GB.',
      copyLink:'Copy link', linkCopied:'Link copied', openLink:'Open link', cloudExpiry:'Cloud link · expires in {days} days',
      inbox:'Inbox', sent:'Recent sends', refresh:'Refresh', emptyInbox:'Your inbox is empty.', emptySent:'No sent items yet.',
      sender:'From', sentAt:'Sent', expires:'Expires', status:'Status', unread:'Not viewed', seen:'Viewed', delivered:'Delivered · not viewed',
      queued:'Stored · device offline', copy:'Copy text', download:'Download file', delete:'Delete', confirmDelete:'Delete this item from this device’s inbox?',
      copied:'Text copied', sentOk:'Sent. Items are kept for 7 days.', deletedOk:'Deleted from this device’s inbox.', saved:'Device name updated.',
      noTargets:'Choose at least one recipient device.', emptyText:'Enter some text first.', textTooLong:'Text exceeds the 1 MB limit.', fileTooLong:'File exceeds the 100 MB limit.',
      noFileSelected:'Choose a file first.', secureClipboard:'Clipboard access was denied. Check this site’s clipboard permission.', loadError:'Could not load devices or inbox. Refresh and try again.',
      badge:'Kept for 7 days by default', size:'Size', targets:'Recipients', allSelected:'All devices selected', selected:'{count} device(s) selected',
      textItem:'Text', fileItem:'File', removeError:'Could not delete the item. Refresh and try again.', sendError:'Could not send. Check your connection and try again.', renameError:'Could not save the device name.',
      showAllDevices:'Show all {count} devices', collapseDevices:'Collapse list', removeDevice:'Remove device',
      removeDeviceConfirm:'Remove this device from the list? Its inbox will no longer receive new items.', removedDevice:'Device removed.', removeDeviceError:'Could not remove the device. Refresh and try again.'
    }
  };
  const copyFor = language => COPY[language] || COPY['en'];
  const esc = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const deviceHeader = id => ({'X-Workbench-Device': id});

  function makeDeviceId() {
    if (globalThis.crypto?.randomUUID) return globalThis.crypto.randomUUID();
    const bytes = new Uint8Array(24);
    globalThis.crypto?.getRandomValues?.(bytes);
    if (bytes.some(Boolean)) return Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2)}_${Math.random().toString(36).slice(2)}`;
  }

  function deviceName() {
    const ua = navigator.userAgent || '';
    const platform = /iPhone|iPad|iPod/i.test(ua) ? 'iPhone/iPad' : /Android/i.test(ua) ? 'Android' : /Mac/i.test(navigator.platform || ua) ? 'Mac' : /Win/i.test(navigator.platform || ua) ? 'Windows' : 'Linux';
    const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return `${platform} · ${browser}`;
  }

  export async function ensureToolboxDevice() {
    let id = '';
    try { id = localStorage.getItem(DEVICE_KEY) || ''; } catch (_) {}
    if (!/^[A-Za-z0-9_-]{20,80}$/.test(id)) {
      id = makeDeviceId();
      try { localStorage.setItem(DEVICE_KEY, id); } catch (_) {}
    }
    const response = await fetch('/api/toolbox/devices', {
      method:'POST', credentials:'same-origin',
      headers:{'Accept':'application/json','Content-Type':'application/json'},
      body:JSON.stringify({device_id:id,name:deviceName()})
    });
    let payload = {};
    try { payload = await response.json(); } catch (_) {}
    if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
    return id;
  }

  function formatTime(value, language) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return value || '';
    return date.toLocaleString(language === 'zh-CN' ? 'zh-CN' : language || 'en');
  }
  function formatSize(bytes, language) {
    const unit = language === 'zh-CN' ? ['字节','KB','MB'] : ['B','KB','MB'];
    if (bytes < 1024) return `${bytes} ${unit[0]}`;
    if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} ${unit[1]}`;
    return `${(bytes / (1024 * 1024)).toFixed(1)} ${unit[2]}`;
  }
  function onlineLabel(device, c) { return device.online ? c.online : c.offline; }

  export function mountToolbox(root, context) {
    const language = context.language || 'zh-CN';
    const c = copyFor(language);
    let deviceId = context.deviceId || '';
    let devices = [];
    let inbox = [];
    let sent = [];
    let cloud = {configured:false, premium:false, single_limit:CLOUD_LIMIT};
    let selectedDeviceIds = null;
    let activeTab = 'inbox';
    let activeMode = 'text';
    let disposed = false;
    let canvasCleanup=null;
    let detailCleanup=null;
    let heartbeat = null;
    const t = (key, vars={}) => String(c[key] || key).replace(/\{(\w+)\}/g, (_, name) => String(vars[name] ?? ''));
    const ask = (message) => context.confirm
      ? context.confirm(message, t('delete'), {danger:true})
      : Promise.resolve(window.confirm(message));

    function shell(content) {
      canvasCleanup?.(); canvasCleanup=null;
      root.innerHTML = content;
    }
    function landing() {
      shell(`<div class="toolbox-page">
        <header class="toolbox-detail-head toolbox-page-head"><div class="toolbox-detail-emblem">${toolIcon('devices')}</div><div><h1 class="page-title">${esc(t('tools'))}</h1><p class="page-subtitle">${esc(t('toolsSub'))}</p></div><div class="toolbox-detail-slot" data-canvas-slot></div></header>
        <article class="toolbox-tool-launcher">
          <button type="button" class="toolbox-tool-card" data-action="open-device"><span class="toolbox-tool-icon">${toolIcon('transfer')}</span><span class="toolbox-tool-copy"><strong>${esc(t('title'))}</strong><small>${esc(t('subtitle'))}</small></span><span class="toolbox-open-link">${esc(t('open'))} ${toolIcon('arrow')}</span></button>
        </article>
      </div>`);
    }

    function mountToolCanvas(detail){
      const page=root.querySelector('.toolbox-page');
      const heading=page?.querySelector(detail?'.toolbox-detail-head':'.toolbox-page-head');
      if(!heading)return;
      const specs=detail?[['devices','.toolbox-device-panel'],['send','.toolbox-send-panel'],['history','.toolbox-history']]:[['collaboration','.toolbox-tool-launcher']];
      canvasCleanup=mountCanvas({moduleRoot:page,heading,cards:specs.map(([key,selector])=>({key,element:page.querySelector(selector)})),context:{api:context.api,locale:language,escape:esc,notify:context.notify,openTool:openToolModule},canvasId:detail?'tool-device':'toolbox'});
    }

    // Card modules surface as launchers; the full tool lives on its own page,
    // the same route shape device collaboration uses.
    async function openToolModule(meta){
      if(disposed||!meta?.entry)return;
      detailCleanup?.();detailCleanup=null;
      shell(`<div class="toolbox-page">
        <div class="toolbox-breadcrumb"><button type="button" class="toolbox-back" data-action="module-back">${toolIcon('arrow')} ${esc(t('back'))}</button><span>/</span><span>${esc(meta.name||'')}</span></div>
        <header class="toolbox-detail-head"><div class="toolbox-detail-emblem">${toolIcon('document')}</div><div><h1 class="page-title">${esc(meta.name||'')}</h1><p class="page-subtitle">${esc(meta.description||'')}</p></div></header>
        <section class="toolbox-module-detail card" data-module-detail></section>
      </div>`);
      root.querySelector('[data-action="module-back"]')?.addEventListener('click',()=>{detailCleanup?.();detailCleanup=null;context.navigate('');});
      const mount=root.querySelector('[data-module-detail]');
      if(!mount)return;
      try{
        const module=await import(meta.entry);
        if(disposed)return;
        const rawPlugin=module.default||module;
        const config=meta.config||{};
        const ctx={api:context.api,identity:null,instance:{instance_id:meta.instance_id,type_id:meta.type_id,config},config,settings:config.settings||{},locale:language,escape:esc,mode:'detail',
          dataUrl:`/api/overview/module-data/${encodeURIComponent(meta.instance_id)}`,toast:context.notify,icon:()=>'',
          updateSettings:patch=>{config.settings={...(config.settings||{}),...patch};}};
        const plugin=backKernel.resolveCard(rawPlugin,{api:context.api, locale:language, notify:context.notify})||rawPlugin;
        const element=(plugin.renderDetail||plugin.render)(ctx);
        if(!(element instanceof Element))throw new Error('模块渲染入口无效');
        mount.append(element);
        const mounted=plugin.mount?.(element,ctx);
        detailCleanup=typeof mounted==='function'?mounted:(typeof mounted?.destroy==='function'?()=>mounted.destroy():null);
      }catch(error){mount.innerHTML=`<p class="toolbox-empty">${esc(t('loadError'))} ${esc(error.message)}</p>`;}
    }

    function toolIcon(name) {
      const paths = {
        devices:'<rect x="3" y="4" width="12" height="15" rx="2"/><path d="M7 8h4M8 16h2M17 8h4v12h-4zM18.5 17h1"/>',
        transfer:'<path d="M4 7h13M13 3l4 4-4 4M20 17H7M11 13l-4 4 4 4"/>',
        document:'<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
        arrow:'<path d="M5 12h14M13 6l6 6-6 6"/>'
      };
      return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.transfer}</svg>`;
    }

    async function request(path, options={}) {
      const headers = {'Accept':'application/json', ...deviceHeader(deviceId), ...(options.headers || {})};
      const response = await fetch(path, {...options, credentials:'same-origin', headers});
      if (options.rawResponse) return response;
      let payload = {};
      try { payload = await response.json(); } catch (_) {}
      if (!response.ok) throw new Error(payload.error || `HTTP ${response.status}`);
      return payload;
    }

    async function loadData() {
      if (!deviceId) deviceId = await ensureToolboxDevice();
      const [deviceResult, inboxResult, sentResult, cloudResult] = await Promise.all([
        request('/api/toolbox/devices'), request('/api/toolbox/inbox'), request('/api/toolbox/sent'),
        request('/api/toolbox/cloud').catch(() => ({configured:false}))
      ]);
      cloud = {configured:false, premium:false, single_limit:CLOUD_LIMIT, ...(cloudResult || {})};
      devices = deviceResult.devices || [];
      if (selectedDeviceIds === null) selectedDeviceIds = devices.map(device => device.device_id);
      else selectedDeviceIds = selectedDeviceIds.filter(id => devices.some(device => device.device_id === id));
      inbox = inboxResult.items || [];
      sent = sentResult.items || [];
    }

    function deviceRows() {
      const visible = showAllDevices ? devices : devices.slice(0, DEVICE_PREVIEW_LIMIT);
      return visible.map(device => `<label class="toolbox-device-option"><input type="checkbox" value="${esc(device.device_id)}" data-recipient${selectedDeviceIds.includes(device.device_id) ? ' checked' : ''}><span class="toolbox-device-info"><strong>${esc(device.name)}${device.current ? ` · ${esc(t('thisDevice'))}` : ''}</strong><small>${esc(onlineLabel(device,c))}</small></span><i class="toolbox-online-dot ${device.online?'is-online':''}"></i>${device.current?'':`<button type="button" class="toolbox-device-remove" data-action="remove-device" data-device="${esc(device.device_id)}" aria-label="${esc(t('removeDevice'))}">×</button>`}</label>`).join('');
    }

    function deviceToggleRow() {
      if (devices.length <= DEVICE_PREVIEW_LIMIT) return '';
      return `<button type="button" class="toolbox-device-toggle" data-action="toggle-devices">${esc(showAllDevices ? t('collapseDevices') : t('showAllDevices',{count:devices.length}))}</button>`;
    }

    function recipientSummary(item) {
      return (item.recipients || []).map(recipient => `<span class="toolbox-recipient-pill"><i class="toolbox-online-dot ${recipient.online?'is-online':''}"></i>${esc(recipient.device_name)} · ${esc(recipient.seen_at ? t('seen') : recipient.online ? t('delivered') : t('queued'))}</span>`).join('');
    }

    function inboxCard(item) {
      const isText = item.kind === 'text';
      const isCloud = !isText && Boolean(item.external_url);
      const status = item.seen_at ? t('seen') : t('unread');
      const kindLabel = isText ? t('textItem') : isCloud ? t('cloudLink') : t('fileItem');
      const actions = isText
        ? `<button type="button" class="button small subtle" data-action="copy" data-id="${esc(item.item_id)}">${toolIcon('transfer')}${esc(t('copy'))}</button>`
        : isCloud
          ? `<button type="button" class="button small subtle" data-action="copy-link" data-id="${esc(item.item_id)}">${toolIcon('transfer')}${esc(t('copyLink'))}</button><button type="button" class="button small subtle" data-action="open-link" data-id="${esc(item.item_id)}">${toolIcon('arrow')}${esc(t('openLink'))}</button>`
          : `<button type="button" class="button small subtle" data-action="download" data-id="${esc(item.item_id)}">${toolIcon('arrow')}${esc(t('download'))}</button>`;
      return `<article class="toolbox-item-card card ${item.seen_at?'is-seen':''}">
        <div class="toolbox-item-top"><span class="toolbox-item-kind ${isText?'text-kind':'file-kind'}">${esc(kindLabel)}</span><span class="toolbox-status ${item.seen_at?'is-seen':''}">${esc(status)}</span></div>
        <strong class="toolbox-item-name">${esc(isText ? (item.text_preview || t('textItem')) : item.file_name)}</strong>
        ${isText && item.text_preview ? `<p class="toolbox-preview">${esc(item.text_preview)}</p>` : ''}
        ${isCloud ? `<p class="toolbox-preview toolbox-cloud-link">${esc(item.external_url)}</p>` : ''}
        <div class="toolbox-item-meta"><span>${esc(t('sender'))}: ${esc(item.sender_device_name)}</span><span>${esc(t('sentAt'))}: ${esc(formatTime(item.created_at,language))}</span><span>${esc(t('expires'))}: ${esc(formatTime(item.expires_at,language))}</span>${!isText?`<span>${esc(t('size'))}: ${esc(formatSize(item.file_size,language))}</span>`:''}</div>
        <div class="toolbox-item-actions">${actions}<button type="button" class="button small danger" data-action="delete" data-id="${esc(item.item_id)}">${toolIcon('trash')}${esc(t('delete'))}</button></div>
      </article>`;
    }

    function sentCard(item) {
      const isText = item.kind === 'text';
      return `<article class="toolbox-item-card card">
        <div class="toolbox-item-top"><span class="toolbox-item-kind ${isText?'text-kind':'file-kind'}">${esc(isText?t('textItem'):t('fileItem'))}</span><span class="toolbox-status">${esc(formatTime(item.created_at,language))}</span></div>
        <strong class="toolbox-item-name">${esc(isText?t('textItem'):item.file_name)}</strong>${!isText?`<p class="toolbox-preview">${esc(formatSize(item.file_size,language))}</p>`:''}
        <div class="toolbox-recipient-list"><span class="toolbox-meta-label">${esc(t('targets'))}</span>${recipientSummary(item)}</div>
        <div class="toolbox-item-meta"><span>${esc(t('expires'))}: ${esc(formatTime(item.expires_at,language))}</span></div>
      </article>`;
    }

    function renderDetail() {
      if (disposed) return;
      const current = devices.find(device => device.current);
      const selectedCount = selectedDeviceIds?.length || 0;
      const totalCount = devices.length;
      const allChecked = totalCount > 0 && selectedCount === totalCount;
      const list = activeTab === 'inbox' ? inbox : sent;
      shell(`<div class="toolbox-page toolbox-collaboration">
        <div class="toolbox-breadcrumb"><button type="button" class="toolbox-back" data-action="back">${toolIcon('arrow')} ${esc(t('back'))}</button><span>/</span><span>${esc(t('category'))}</span></div>
        <header class="toolbox-detail-head"><div class="toolbox-detail-emblem">${toolIcon('devices')}</div><div><h1 class="page-title">${esc(t('title'))}</h1><p class="page-subtitle">${esc(t('subtitle'))}</p></div><span class="toolbox-expiry-badge">${esc(t('badge'))}</span><div class="toolbox-detail-slot" data-canvas-slot></div></header>
        <section class="toolbox-device-panel card">
          <div class="toolbox-section-heading"><h2>${esc(t('current'))}</h2><span>${current && current.online ? esc(t('online')) : esc(t('offline'))}</span></div>
          <form id="toolboxDeviceForm" class="toolbox-device-form"><label class="toolbox-input-label" for="toolboxDeviceName">${esc(t('deviceName'))}</label><input id="toolboxDeviceName" class="text-input" maxlength="64" value="${esc(current?.name || '')}" required><button class="button small" type="submit">${esc(t('saveName'))}</button></form>
          <div class="toolbox-device-heading"><strong>${esc(t('deviceList'))}</strong><button type="button" class="toolbox-refresh" data-action="refresh" aria-label="${esc(t('refresh'))}" title="${esc(t('refresh'))}">${toolIcon('transfer')}</button></div>
          <div class="toolbox-recipient-select"><label class="toolbox-device-option toolbox-device-all"><input type="checkbox" id="toolboxAllDevices"${allChecked?' checked':''}><span class="toolbox-device-info"><strong>${esc(t('allDevices'))}</strong><small>${esc(allChecked?t('allSelected'):t('selected',{count:selectedCount}))}</small></span></label><div id="toolboxDeviceOptions">${devices.length?deviceRows()+deviceToggleRow():`<p class="toolbox-empty-hint">${esc(t('noDevices'))}</p>`}</div></div>
        </section>
        <section class="toolbox-send-panel card"><div class="toolbox-section-heading"><h2>${esc(t('send'))}</h2><span>${esc(t('badge'))}</span></div>
          <div class="toolbox-mode-tabs" role="tablist"><button type="button" class="toolbox-mode-tab ${activeMode==='text'?'active':''}" data-mode="text">${esc(t('textTab'))}</button><button type="button" class="toolbox-mode-tab ${activeMode==='file'?'active':''}" data-mode="file">${esc(t('fileTab'))}</button></div>
          ${activeMode==='text'?`<form id="toolboxTextForm"><label class="toolbox-input-label" for="toolboxText">${esc(t('textLabel'))}</label><textarea id="toolboxText" class="toolbox-textarea" rows="6" maxlength="1048576" placeholder="${esc(t('textPlaceholder'))}"></textarea><div class="toolbox-form-foot"><span>${esc(t('textHint'))}</span><span id="toolboxTextCount">0 B / 1 MB</span></div><button class="button primary" type="submit">${toolIcon('transfer')}${esc(t('send'))}</button></form>`:`<form id="toolboxFileForm"><p class="toolbox-file-hint">${esc(t(cloud.configured?'fileHintCloud':'fileHint'))}</p><label class="toolbox-file-picker"><input id="toolboxFile" type="file"><span class="button">${toolIcon('arrow')}${esc(t('chooseFile'))}</span><span id="toolboxFileName">${esc(t('noFile'))}</span></label><p id="toolboxFileSize" class="toolbox-file-size"></p><div class="toolbox-upload" id="toolboxUpload" hidden><div class="toolbox-upload-track"><i id="toolboxUploadBar"></i></div><span id="toolboxUploadText"></span></div><button class="button primary" type="submit">${toolIcon('transfer')}${esc(t('send'))}</button></form>`}
        </section>
        <section class="toolbox-history"><div class="toolbox-history-head"><div class="toolbox-mode-tabs" role="tablist"><button type="button" class="toolbox-mode-tab ${activeTab==='inbox'?'active':''}" data-tab="inbox">${esc(t('inbox'))}<span>${inbox.length}</span></button><button type="button" class="toolbox-mode-tab ${activeTab==='sent'?'active':''}" data-tab="sent">${esc(t('sent'))}<span>${sent.length}</span></button></div><button type="button" class="button small" data-action="refresh">${toolIcon('transfer')}${esc(t('refresh'))}</button></div>
          <div class="toolbox-items">${list.length?list.map(activeTab==='inbox'?inboxCard:sentCard).join(''):`<div class="toolbox-empty card">${esc(activeTab==='inbox'?t('emptyInbox'):t('emptySent'))}</div>`}</div>
        </section>
      </div>`);
      bindDetail();
      mountToolCanvas(true);
    }

    async function refresh(showError=true) {
      try { await loadData(); renderDetail(); }
      catch (error) {
        if (showError) context.notify?.(`${t('loadError')} ${error.message}`, 'error');
      }
    }

    function updateTargetsLabel() {
      const checkboxes = [...root.querySelectorAll('[data-recipient]')];
      const selectedCount = checkboxes.filter(input => input.checked).length;
      selectedDeviceIds = checkboxes.filter(input => input.checked).map(input => input.value);
      const all = root.querySelector('#toolboxAllDevices');
      if (all) all.checked = checkboxes.length > 0 && selectedCount === checkboxes.length;
      const small = root.querySelector('#toolboxAllDevices')?.closest('label')?.querySelector('small');
      if (small) small.textContent = all.checked ? t('allSelected') : t('selected',{count:selectedCount});
    }

    function bindDetail() {
      const all = root.querySelector('#toolboxAllDevices');
      all?.addEventListener('change', () => {
        root.querySelectorAll('[data-recipient]').forEach(input => { input.checked = all.checked; });
        updateTargetsLabel();
      });
      root.querySelectorAll('[data-recipient]').forEach(input => input.addEventListener('change', updateTargetsLabel));
      root.querySelectorAll('[data-mode]').forEach(button => button.addEventListener('click', () => { activeMode=button.dataset.mode; renderDetail(); }));
      root.querySelectorAll('[data-tab]').forEach(button => button.addEventListener('click', () => { activeTab=button.dataset.tab; renderDetail(); }));
      root.querySelectorAll('[data-action="refresh"]').forEach(button => button.addEventListener('click', () => refresh()));
      root.querySelector('[data-action="back"]')?.addEventListener('click', () => context.navigate(''));
      root.querySelector('#toolboxDeviceForm')?.addEventListener('submit', async event => {
        event.preventDefault();
        try {
          const name = root.querySelector('#toolboxDeviceName').value.trim();
          await request('/api/toolbox/devices/current', {method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({name})});
          context.notify?.(t('saved')); await refresh(false);
        } catch (error) { context.notify?.(`${t('renameError')} ${error.message}`,'error'); }
      });
      root.querySelector('#toolboxText')?.addEventListener('input', event => {
        const bytes = new TextEncoder().encode(event.currentTarget.value).length;
        const counter = root.querySelector('#toolboxTextCount');
        if (counter) { counter.textContent = `${formatSize(bytes,language)} / 1 MB`; counter.classList.toggle('is-over-limit',bytes>TEXT_LIMIT); }
      });
      root.querySelector('#toolboxFile')?.addEventListener('change', event => {
        const file = event.currentTarget.files?.[0];
        root.querySelector('#toolboxFileName').textContent = file?.name || t('noFile');
        root.querySelector('#toolboxFileSize').textContent = file ? formatSize(file.size,language) : '';
        root.querySelector('#toolboxFileSize').classList.toggle('is-over-limit',Boolean(file && file.size>(Number(cloud.max_limit)||CLOUD_MAX)));
      });
      root.querySelector('#toolboxTextForm')?.addEventListener('submit', submitText);
      root.querySelector('#toolboxFileForm')?.addEventListener('submit', submitFile);
      root.querySelectorAll('[data-action="copy"]').forEach(button => button.addEventListener('click', () => copyItem(button.dataset.id)));
      root.querySelectorAll('[data-action="download"]').forEach(button => button.addEventListener('click', () => downloadItem(button.dataset.id)));
      root.querySelectorAll('[data-action="copy-link"]').forEach(button => button.addEventListener('click', () => copyLink(button.dataset.id)));
      root.querySelectorAll('[data-action="open-link"]').forEach(button => button.addEventListener('click', () => openLink(button.dataset.id)));
      root.querySelectorAll('[data-action="delete"]').forEach(button => button.addEventListener('click', () => deleteItem(button.dataset.id)));
      root.querySelector('[data-action="toggle-devices"]')?.addEventListener('click', () => { showAllDevices = !showAllDevices; renderDetail(); });
      root.querySelectorAll('[data-action="remove-device"]').forEach(button => button.addEventListener('click', () => removeDevice(button.dataset.device)));
    }

    function selectedTargets() {
      return [...root.querySelectorAll('[data-recipient]:checked')].map(input => input.value);
    }
    async function submitText(event) {
      event.preventDefault();
      const text = root.querySelector('#toolboxText').value;
      const bytes = new TextEncoder().encode(text);
      const targets = selectedTargets();
      if (!text.trim()) { context.notify?.(t('emptyText'),'error'); return; }
      if (bytes.length > TEXT_LIMIT) { context.notify?.(t('textTooLong'),'error'); return; }
      if (!targets.length) { context.notify?.(t('noTargets'),'error'); return; }
      const button = event.currentTarget.querySelector('button[type="submit"]'); button.disabled=true; button.textContent=t('sending');
      try {
        const response = await request(`/api/toolbox/text?to=${encodeURIComponent(targets.join(','))}`, {method:'POST',headers:{'Content-Type':'text/plain; charset=utf-8'},body:bytes,rawResponse:true});
        const payload = await response.json().catch(()=>({}));
        if (!response.ok) throw new Error(payload.error || t('sendError'));
        context.notify?.(t('sentOk')); activeTab='sent'; await refresh(false);
      } catch (error) { root.querySelector('#toolboxUpload')?.setAttribute('hidden',''); context.notify?.(`${t('sendError')} ${error.message}`,'error'); button.disabled=false; button.textContent=t('send'); }
    }
    async function submitFile(event) {
      event.preventDefault();
      const file = root.querySelector('#toolboxFile').files?.[0];
      const targets = selectedTargets();
      if (!file) { context.notify?.(t('noFileSelected'),'error'); return; }
      if (!targets.length) { context.notify?.(t('noTargets'),'error'); return; }
      if (!cloud.configured) { context.notify?.(t('cloudDisabled'),'error'); return; }
      const limit = Number(cloud.max_limit) || CLOUD_MAX;
      if (file.size > limit) { context.notify?.(t('cloudTooLarge'),'error'); return; }
      const button = event.currentTarget.querySelector('button[type="submit"]'); button.disabled=true; button.textContent=t('sending');
      try {
        await sendFileViaCloud(file, targets, button);
        context.notify?.(t('sentOk')); activeTab='sent'; await refresh(false);
      } catch (error) { root.querySelector('#toolboxUpload')?.setAttribute('hidden',''); context.notify?.(`${t('sendError')} ${error.message}`,'error'); button.disabled=false; button.textContent=t('send'); }
    }
    function uploadUi(button) {
      const box = root.querySelector('#toolboxUpload');
      const bar = root.querySelector('#toolboxUploadBar');
      const label = root.querySelector('#toolboxUploadText');
      return {
        start() { box?.removeAttribute('hidden'); },
        set(percent) {
          const value = Math.max(0, Math.min(100, percent));
          if (bar) bar.style.width = `${value}%`;
          if (label) label.textContent = t('cloudProgress',{percent:Math.round(value)});
          button.textContent = t('cloudProgress',{percent:Math.round(value)});
        },
        end() { box?.setAttribute('hidden',''); button.textContent = t('sending'); },
      };
    }
    function putPart(url, blob, onProgress) {
      return new Promise((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('PUT', url, true);
        xhr.setRequestHeader('Content-Type','application/octet-stream');
        xhr.upload.onprogress = event => { if (event.lengthComputable) onProgress(event.loaded); };
        xhr.onload = () => {
          if (xhr.status < 200 || xhr.status >= 300) { reject(new Error(`HTTP ${xhr.status}`)); return; }
          const etag = (xhr.getResponseHeader('ETag') || xhr.getResponseHeader('etag') || '').trim();
          if (!etag) { reject(new Error(t('sendError'))); return; }
          resolve(etag);
        };
        xhr.onerror = () => reject(new Error(t('sendError')));
        xhr.send(blob);
      });
    }
    async function uploadMultipart(file, init, ui) {
      const partSize = Number(init.part_size) || CLOUD_LIMIT;
      const total = Number(init.total_parts) || Math.ceil(file.size / partSize);
      const batchSize = Math.max(1, Number(init.part_batch) || 8);
      const urls = Object.assign({}, init.part_urls || {});
      const pending = new Map();
      const etags = new Array(total + 1).fill('');
      const loaded = new Array(total + 1).fill(0);
      let cursor = 0;
      const report = () => {
        const sent = loaded.reduce((sum, value) => sum + value, 0);
        ui.set(file.size ? Math.min(100, (sent / file.size) * 100) : 0);
      };
      const urlFor = number => {
        if (urls[number]) return Promise.resolve(urls[number]);
        if (!pending.has(number)) {
          pending.set(number, (async () => {
            const batch = [];
            for (let index = number; index <= total && batch.length < batchSize; index += 1) {
              if (!urls[index]) batch.push(index);
            }
            const response = await request('/api/toolbox/cloud/parts',{
              method:'POST', headers:{'Content-Type':'application/json'},
              body:JSON.stringify({ticket:init.ticket, part_numbers:batch}), rawResponse:true,
            });
            const data = await response.json().catch(()=>({}));
            if (!response.ok) throw new Error(data.error || t('sendError'));
            Object.assign(urls, data.part_urls || {});
            return urls[number];
          })());
        }
        return pending.get(number);
      };
      const worker = async () => {
        for (;;) {
          const index = cursor;
          cursor += 1;
          if (index >= total) return;
          const number = index + 1;
          const from = index * partSize;
          const blob = file.slice(from, Math.min(from + partSize, file.size));
          const url = await urlFor(number);
          if (!url) throw new Error(t('sendError'));
          etags[number] = await putPart(url, blob, value => { loaded[number] = value; report(); });
          loaded[number] = blob.size;
          report();
        }
      };
      const concurrency = Math.max(1, Math.min(Number(init.concurrency) || 3, total));
      ui.set(0);
      await Promise.all(Array.from({length: concurrency}, worker));
      return etags.slice(1).map((etag, index) => ({partNumber: index + 1, etag}));
    }
    async function sendFileViaCloud(file, targets, button) {
      const query = `/api/toolbox/cloud/init?to=${encodeURIComponent(targets.join(','))}`
        + `&name=${encodeURIComponent(file.name)}&size=${file.size}&type=${encodeURIComponent(file.type || 'application/octet-stream')}`;
      const initResponse = await request(query,{method:'POST',rawResponse:true});
      const init = await initResponse.json().catch(()=>({}));
      if (!initResponse.ok || !init.ticket) throw new Error(init.error || t('sendError'));
      const ui = uploadUi(button);
      ui.start();
      const done = {ticket: init.ticket};
      if (init.mode === 'multipart') {
        // Bytes go straight from this browser to the storage edge in fixed-size
        // parts; the workbench only hands out short-lived presigned URLs.
        done.parts = await uploadMultipart(file, init, ui);
        ui.set(100);
      } else {
        if (!init.upload_url) throw new Error(t('sendError'));
        await new Promise((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('PUT', init.upload_url, true);
          Object.entries(init.headers || {}).forEach(([key, value]) => xhr.setRequestHeader(key, value));
          xhr.upload.onprogress = progress => {
            if (progress.lengthComputable) ui.set((progress.loaded / progress.total) * 100);
          };
          xhr.onload = () => (xhr.status >= 200 && xhr.status < 300) ? resolve() : reject(new Error(`HTTP ${xhr.status}`));
          xhr.onerror = () => reject(new Error(t('sendError')));
          xhr.send(file);
        });
        ui.set(100);
      }
      const doneResponse = await request('/api/toolbox/cloud/complete',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(done),rawResponse:true});
      const payload = await doneResponse.json().catch(()=>({}));
      if (!doneResponse.ok) throw new Error(payload.error || t('sendError'));
      ui.end();
      return payload;
    }
    async function markSeen(id) {
      await request(`/api/toolbox/items/${encodeURIComponent(id)}/seen`,{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify({seen:true})});
    }
    async function copyItem(id) {
      try {
        const response = await request(`/api/toolbox/items/${encodeURIComponent(id)}/content`,{rawResponse:true});
        if (!response.ok) throw new Error(t('loadError'));
        const text = await response.text();
        if (!navigator.clipboard?.writeText) throw new Error(t('secureClipboard'));
        await navigator.clipboard.writeText(text);
        await markSeen(id); context.notify?.(t('copied')); await refresh(false);
      } catch (error) { context.notify?.(`${t('secureClipboard')} ${error.message}`,'error'); }
    }
    async function downloadItem(id) {
      try {
        const response = await request(`/api/toolbox/items/${encodeURIComponent(id)}/download`,{rawResponse:true});
        if (!response.ok) { const data=await response.json().catch(()=>({})); throw new Error(data.error||t('loadError')); }
        const blob = await response.blob();
        const item = inbox.find(candidate => candidate.item_id === id);
        const anchor = document.createElement('a'); anchor.href=URL.createObjectURL(blob); anchor.download=item?.file_name||'download'; document.body.append(anchor); anchor.click(); anchor.remove(); setTimeout(()=>URL.revokeObjectURL(anchor.href),1000);
        await markSeen(id); await refresh(false);
      } catch (error) { context.notify?.(error.message,'error'); }
    }
    async function copyLink(id) {
      const url = inbox.find(item => item.item_id === id)?.external_url || '';
      if (!url) return;
      try {
        if (!navigator.clipboard?.writeText) throw new Error(t('secureClipboard'));
        await navigator.clipboard.writeText(url);
        await markSeen(id); context.notify?.(t('linkCopied')); await refresh(false);
      } catch (error) { context.notify?.(`${t('secureClipboard')} ${error.message}`,'error'); }
    }
    async function openLink(id) {
      const url = inbox.find(item => item.item_id === id)?.external_url || '';
      if (!url) return;
      window.open(url, '_blank', 'noopener');
      try { await markSeen(id); await refresh(false); } catch (_) {}
    }
    async function deleteItem(id) {
      if (!await ask(t('confirmDelete'))) return;
      try {
        const response = await request(`/api/toolbox/items/${encodeURIComponent(id)}`,{method:'DELETE',rawResponse:true});
        if (!response.ok) throw new Error(t('removeError'));
        context.notify?.(t('deletedOk')); await refresh(false);
      } catch (error) { context.notify?.(`${t('removeError')} ${error.message}`,'error'); }
    }
    async function removeDevice(targetId) {
      if (!targetId || !await ask(t('removeDeviceConfirm'))) return;
      try {
        await request(`/api/toolbox/devices/${encodeURIComponent(targetId)}`, {method:'DELETE'});
        await loadData(); renderDetail(); context.notify?.(t('removedDevice'));
      } catch (error) { context.notify?.(`${t('removeDeviceError')} ${error.message}`,'error'); }
    }

    async function initialize() {
      if (context.category !== 'device-collaboration') { landing(); mountToolCanvas(false); return; }
      shell(`<div class="toolbox-loading">${esc(t('loadError'))}</div>`);
      try {
        if (!deviceId) deviceId=await ensureToolboxDevice();
        await loadData();
        if (disposed) return;
        renderDetail();
        heartbeat = setInterval(async () => {
          if(disposed)return;
          try { await loadData(); if(disposed)return;
            const items=root.querySelector('.toolbox-items');
            const list=activeTab==='inbox'?inbox:sent;
            // Keep input/file nodes and canvas handles intact during background refresh.
            if(items && !root.querySelector('.canvas-editing')){items.innerHTML=list.length?list.map(activeTab==='inbox'?inboxCard:sentCard).join(''):`<div class="toolbox-empty card">${esc(activeTab==='inbox'?t('emptyInbox'):t('emptySent'))}</div>`;
              items.querySelectorAll('[data-action="copy"]').forEach(b=>b.onclick=()=>copyItem(b.dataset.id));
              items.querySelectorAll('[data-action="download"]').forEach(b=>b.onclick=()=>downloadItem(b.dataset.id));
              items.querySelectorAll('[data-action="copy-link"]').forEach(b=>b.onclick=()=>copyLink(b.dataset.id));
              items.querySelectorAll('[data-action="open-link"]').forEach(b=>b.onclick=()=>openLink(b.dataset.id));
              items.querySelectorAll('[data-action="delete"]').forEach(b=>b.onclick=()=>deleteItem(b.dataset.id));
            }
          }catch(_){}
        },45000);
      } catch (error) {
        shell(`<div class="toolbox-page"><button class="toolbox-back" data-action="back">${esc(t('back'))}</button><div class="toolbox-empty card">${esc(t('loadError'))}<br>${esc(error.message)}</div></div>`);
        root.querySelector('[data-action="back"]')?.addEventListener('click',()=>context.navigate(''));
      }
    }

    root.addEventListener('click', event => {
      const open = event.target.closest('[data-action="open-device"]');
      if (open) { context.navigate('device-collaboration'); return; }
      // The whole launcher strip is clickable, but canvas controls sit inside it.
      if (event.target.closest('.toolbox-tool-launcher') && !event.target.closest('.canvas-controls')) context.navigate('device-collaboration');
    });
    initialize();
    return () => { disposed=true; canvasCleanup?.(); detailCleanup?.(); if (heartbeat) clearInterval(heartbeat); root.replaceChildren(); };
  }
