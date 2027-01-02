import { applyModuleConfigStyles, normalizeModuleConfig } from '/layout.js';
import { openModuleSettingsDialog } from '/module-settings.js';
import backKernel from '/back-core.js?v=20270102a';

const MODULE_STYLE_CACHE = new Set();
// 模块清单的 entry/style 已由后端带上 manifest 版本号（?v=<version>），内容变了 URL 就变。
// 这里只对“裸”URL（画布文件自身等）追加一次应用版本，且绝不重复追加。
const ASSET_VERSION = '20270102a';
const withVersion = url => (url.includes('?v=') ? url : `${url}${url.includes('?') ? '&' : '?'}v=${ASSET_VERSION}`);

function clone(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function configOf(value) {
  const appearance = normalizeModuleConfig(value || {});
  if (value && typeof value.settings === 'object' && value.settings !== null) {
    appearance.settings = clone(value.settings);
  }
  return appearance;
}

// 画布逻辑网格：24 列 × 17px 行 + 6px 间距。
// 渲染时横向再拆成 48 个半列（列宽约 23px），这样编辑态点阵是 23×23 的方格，
// 拖动也按半列吸附；逻辑坐标仍以 24 列为准，允许 .5 步长，旧布局无需迁移。
const GRID_COLUMNS = 24;
const DISPLAY_COLUMNS = 48;
const GRID_ROWS = 360;
const GRID_MAX_HEIGHT = 80;
const GRID_MIN_HEIGHT = 6;

function instanceId() {
  return `w_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
}

function confirmAction(message, confirmLabel = '确定', options = {}) {
  return new Promise((resolve) => {
    const backdrop = document.createElement('div');
    backdrop.className = 'ms-backdrop mc-confirm';
    const dialog = document.createElement('div');
    dialog.className = 'ms-dialog';
    dialog.setAttribute('role', 'alertdialog');
    dialog.setAttribute('aria-modal', 'true');
    const body = document.createElement('div');
    body.className = 'mc-confirm-body';
    const text = document.createElement('p');
    text.textContent = message;
    const actions = document.createElement('div');
    actions.className = 'mc-confirm-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.className = 'ms-secondary';
    cancel.textContent = '取消';
    const ok = document.createElement('button');
    ok.type = 'button';
    ok.className = options.danger ? 'ms-danger' : 'ms-primary';
    ok.textContent = confirmLabel;
    actions.append(cancel, ok);
    body.append(text, actions);
    dialog.append(body);
    backdrop.append(dialog);

    const close = (value) => {
      document.removeEventListener('keydown', onKey);
      backdrop.remove();
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') close(false);
      if (event.key === 'Enter') close(true);
    };
    cancel.addEventListener('click', () => close(false));
    ok.addEventListener('click', () => close(true));
    backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(false); });
    document.addEventListener('keydown', onKey);
    document.body.append(backdrop);
    ok.focus();
  });
}

const MC_ICONS = {
  plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
  settings: '<path d="M12.22 2h-.44a2 2 0 0 0-2 2v.18a2 2 0 0 1-1 1.73l-.43.25a2 2 0 0 1-2 0l-.15-.08a2 2 0 0 0-2.73.73l-.22.38a2 2 0 0 0 .73 2.73l.15.1a2 2 0 0 1 1 1.72v.51a2 2 0 0 1-1 1.74l-.15.09a2 2 0 0 0-.73 2.73l.22.38a2 2 0 0 0 2.73.73l.15-.08a2 2 0 0 1 2 0l.43.25a2 2 0 0 1 1 1.73V20a2 2 0 0 0 2 2h.44a2 2 0 0 0 2-2v-.18a2 2 0 0 1 1-1.73l.43-.25a2 2 0 0 1 2 0l.15.08a2 2 0 0 0 2.73-.73l.22-.39a2 2 0 0 0-.73-2.73l-.15-.08a2 2 0 0 1-1-1.74v-.5a2 2 0 0 1 1-1.74l.15-.09a2 2 0 0 0 .73-2.73l-.22-.38a2 2 0 0 0-2.73-.73l-.15.08a2 2 0 0 1-2 0l-.43-.25a2 2 0 0 1-1-1.73V4a2 2 0 0 0-2-2z"/><circle cx="12" cy="12" r="3"/>',
  close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
  grip: '<circle cx="9" cy="6" r="1.2"/><circle cx="9" cy="12" r="1.2"/><circle cx="9" cy="18" r="1.2"/><circle cx="15" cy="6" r="1.2"/><circle cx="15" cy="12" r="1.2"/><circle cx="15" cy="18" r="1.2"/>',
  layout: '<rect width="18" height="18" x="3" y="3" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/>',
  reset: '<path d="M3 12a9 9 0 1 0 3-6.7"/><path d="M3 4v5h5"/>',
  tasks: '<path d="M8 6h13"/><path d="M8 12h13"/><path d="M8 18h13"/><path d="m3 6 1 1 2-2"/><path d="m3 12 1 1 2-2"/><path d="m3 18 1 1 2-2"/>',
  progress: '<path d="M3 3v18h18"/><path d="m7 14 4-4 3 3 5-6"/>',
  habits: '<path d="M8 2v4"/><path d="M16 2v4"/><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M3 10h18"/><path d="m9 16 2 2 4-4"/>',
  materials: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
  shortcuts: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>',
  identity: '<circle cx="12" cy="8" r="4"/><path d="M4 21c0-4 3.6-6.5 8-6.5s8 2.5 8 6.5"/>',
  layerUp: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 14l9 5 9-5"/>',
  layerDown: '<path d="M12 3l9 5-9 5-9-5 9-5z"/><path d="M3 10l9 5 9-5"/>',
  plans: '<path d="M3 3v18h18"/><path d="M7 14l4-4 4 3 5-6"/>',
  mail: '<rect width="20" height="16" x="2" y="4" rx="2"/><path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7"/>',
  refreshCw: '<path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/>',
  penLine: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
  arrowLeft: '<path d="M19 12H5"/><path d="m12 19-7-7 7-7"/>',
  trash2: '<path d="M3 6h18"/><path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6"/><path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2"/><line x1="10" y1="11" x2="10" y2="17"/><line x1="14" y1="11" x2="14" y2="17"/>',
  paperclip: '<path d="m21.44 11.05-9.19 9.19a6 6 0 0 1-8.49-8.49l8.57-8.57A4 4 0 1 1 18 8.84l-8.59 8.57a2 2 0 0 1-2.83-2.83l8.49-8.48"/>',
  folderPlus: '<path d="M12 10v6"/><path d="M9 13h6"/><path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
  sparkles: '<path d="M9.937 15.5A2 2 0 0 0 8.5 14.063l-6.135-1.582a.5.5 0 0 1 0-.962L8.5 9.936A2 2 0 0 0 9.937 8.5l1.582-6.135a.5.5 0 0 1 .963 0L12.63 8.5a2 2 0 0 0 1.436 1.437l6.135 1.582a.5.5 0 0 1 0 .963L14.063 14.063a2 2 0 0 0-1.437 1.437l-1.582 6.135a.5.5 0 0 1-.963 0z"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  market: '<path d="M3 17l5-5 3 3 4-6 6 4"/><path d="M3 21h18"/>',
  contracts: '<path d="M7 4v4"/><path d="M7 16v4"/><rect x="4" y="8" width="6" height="8" rx="1"/><path d="M17 4v4"/><path d="M17 16v4"/><rect x="14" y="8" width="6" height="8" rx="1"/>',
  meals: '<path d="M4 12h16a8 8 0 0 1-16 0Z"/><path d="M9.5 3.5c-.8 1.2-.8 2.3 0 3.5"/><path d="M14 3.5c-.8 1.2-.8 2.3 0 3.5"/>',
  pulse: '<path d="M3 12h4l2-6 4 12 2-6h6"/>',
  calculator: '<rect x="5" y="2" width="14" height="20" rx="2"/><path d="M8 6h8"/><path d="M8 10h.01"/><path d="M12 10h.01"/><path d="M16 10h.01"/><path d="M8 14h.01"/><path d="M12 14h.01"/><path d="M16 14h.01"/><path d="M8 18h4"/>',
  rolling: '<path d="M3 17l5-5 3 3 4-7 6 4"/><path d="M3 21h18"/><path d="M16 8h5v5"/>',
  video: '<rect x="2" y="5" width="14" height="14" rx="2"/><path d="m22 8-6 4 6 4V8z"/>',
  spend: '<path d="M19 7V5a1 1 0 0 0-1-1H5a2 2 0 0 0 0 4h14a1 1 0 0 1 1 1v3"/><path d="M3 7v11a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-6a2 2 0 0 0-2-2H5"/><circle cx="16.5" cy="14.5" r="1.2" fill="currentColor"/>',
  spendOverview: '<rect x="3" y="4" width="18" height="17" rx="2"/><path d="M3 9h18"/><path d="m7 17 3-3 2 2 4-5"/>',
};
function mcIcon(name) {
  const body = MC_ICONS[name] || MC_ICONS.identity;
  return `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
}
function moduleIconName(definition) {
  if (definition?.icon && MC_ICONS[definition.icon]) return definition.icon;
  const typeId = String(definition?.type_id || definition?.id || '');
  const suffix = typeId.split('.').pop();
  if (MC_ICONS[suffix]) return suffix;
  const stripped = suffix.replace(/^trading-/, '');
  return MC_ICONS[stripped] ? stripped : 'identity';
}

function profile() {
  return matchMedia('(max-width: 760px)').matches ? 'mobile' : 'desktop';
}

export function mountModuleCanvas({ root, context, canvasId, headerActions }) {
  const options = { headerActions };
  const api = context.api;
  const escape = context.escape || ((value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])));
  // Overview 等非身份画布没有 identity；模块取数据一律用 ctx.dataUrl（见 mountContent）。
  const identityId = context.identity ? Number(context.identity.id) : null;
  const emptyTitle = options.emptyTitle || '这个身份还是空的';
  const emptyCopy = options.emptyCopy || '添加待办、习惯或周进度，按你喜欢的方式摆放。';
  const endpoint = `/api/canvases/${encodeURIComponent(canvasId)}`;

  function moduleDataUrl(instanceId) {
    return context.identity
      ? `/api/identities/${Number(context.identity.id)}/module-data/${encodeURIComponent(instanceId)}`
      : `/api/overview/module-data/${encodeURIComponent(instanceId)}`;
  }

  let archives = [];
  let archivesReady = false;
  let archivesPromise = null;

  function refreshArchives() {
    if (archivesPromise) return archivesPromise;
    archivesPromise = api('/api/module-archives')
      .then((result) => { archives = Array.isArray(result?.archives) ? result.archives : []; archivesReady = true; })
      .catch(() => { archivesReady = true; })
      .finally(() => { archivesPromise = null; });
    return archivesPromise;
  }

  const actionsHtml = `
      <button class="canvas-button" type="button" data-mc-add>${mcIcon('plus')}<span>添加模块</span></button>
      <button class="canvas-button" type="button" data-mc-edit>${mcIcon('layout')}<span>调整布局</span></button>
      <button class="canvas-button canvas-button-quiet mc-overlap-toggle" type="button" data-mc-overlap aria-pressed="false" title="开启后模块可以自由重叠，用层级按钮决定谁压谁">${mcIcon('layerUp')}<span>自由重叠</span></button>
      <button class="canvas-button canvas-button-quiet" type="button" data-mc-reset>${mcIcon('reset')}<span>恢复默认</span></button>`;
  const useHeader = Boolean(options.headerActions);
  root.innerHTML = `
    ${useHeader ? '' : `<div class="module-canvas-bar">
      <div class="module-canvas-actions">${actionsHtml}</div>
      <span class="module-canvas-status" data-mc-status></span>
    </div>`}
    <div class="module-canvas-grid" data-mc-grid></div>
    <div class="module-canvas-empty" data-mc-empty hidden>
      <div class="module-canvas-empty-inner">
        <span class="module-canvas-empty-icon">${mcIcon('plus')}</span>
        <h3>${escape(emptyTitle)}</h3>
        <p>${escape(emptyCopy)}</p>
        <button class="canvas-button" type="button" data-mc-empty-add>添加第一个模块</button>
      </div>
    </div>`;

  const toolbar = useHeader ? headerActions : root.querySelector('.module-canvas-bar');
  if (useHeader && headerActions) {
    headerActions.classList.add('module-canvas-actions', 'module-canvas-actions-inline');
    headerActions.innerHTML = `${actionsHtml}<span class="module-canvas-status" data-mc-status></span>`;
  }
  const grid = root.querySelector('[data-mc-grid]');
  if (grid) grid.dataset.mcVersion = ASSET_VERSION;
  const status = (useHeader ? headerActions : root).querySelector('[data-mc-status]');
  const empty = root.querySelector('[data-mc-empty]');

  let layout = null;
  let savedLayout = null;
  let defs = new Map();
  let editing = false;
  let disposed = false;
  let busy = false;
  let queuedSave = null;
  let gestureCancel = null;
  let nodes = new Map();

  function setStatus(message, isError = false) {
    status.textContent = message || '';
    status.classList.toggle('is-error', Boolean(isError));
    if (message) {
      clearTimeout(setStatus.timer);
      setStatus.timer = setTimeout(() => { if (!disposed) status.textContent = ''; }, 3600);
    }
  }

  function definitionFor(typeId) {
    return defs.get(typeId);
  }

  function moduleContext(definition, item) {
    const instanceId = item.instance_id;
    return {
      api,
      identity: context.identity,
      instance: item,
      config: item.config,
      settings: item.config?.settings || {},
      locale: context.locale || 'zh-CN',
      escape,
      toast: context.notify,
      dataUrl: moduleDataUrl(instanceId),
      icon: (name) => mcIcon(name),
      updateSettings: (patch) => updateSettings(instanceId, patch),
    };
  }

  async function ensureStyle(definition) {
    if (!definition?.style || MODULE_STYLE_CACHE.has(definition.style)) return;
    MODULE_STYLE_CACHE.add(definition.style);
    const link = document.createElement('link');
    link.rel = 'stylesheet';
    link.href = withVersion(definition.style);
    document.head.appendChild(link);
  }

  function tileHtml(item, definition) {
    return `<div class="module-tile-controls">
        <button class="module-drag-handle" type="button" data-mc-drag title="拖动" aria-label="拖动">${mcIcon('grip')}</button>
        <span class="module-tile-icon">${mcIcon(moduleIconName(definition))}</span>
        <span class="module-tile-name">${escape(item.config?.label || definition?.name || '模块')}</span>
        <button class="module-tile-button mc-edit-only" type="button" data-mc-layer="up" title="上移一层" aria-label="上移一层">${mcIcon('layerUp')}</button>
        <button class="module-tile-button mc-edit-only" type="button" data-mc-layer="down" title="下移一层" aria-label="下移一层">${mcIcon('layerDown')}</button>
        <button class="module-tile-button" type="button" data-mc-settings title="设置" aria-label="设置">${mcIcon('settings')}</button>
        <button class="module-tile-button module-tile-button-danger" type="button" data-mc-remove title="移除" aria-label="移除">${mcIcon('close')}</button>
      </div>
      <div class="module-tile-content" data-mc-content></div>
      <button class="module-resize-handle" type="button" data-mc-resize title="调整尺寸" aria-label="调整尺寸"></button>`;
  }

  function ensureTile(item) {
    let node = nodes.get(item.instance_id);
    if (node) return node;
    const definition = definitionFor(item.type_id);
    const tile = document.createElement('section');
    tile.className = 'module-tile';
    tile.dataset.instanceId = item.instance_id;
    tile.innerHTML = tileHtml(item, definition);
    grid.appendChild(tile);
    node = { item, tile, definition, cleanup: null, plugin: null, card: null, element: null, loading: false };
    nodes.set(item.instance_id, node);
    return node;
  }

  async function mountContent(node) {
    if (node.loading || node.element) return;
    node.loading = true;
    const content = node.tile.querySelector('[data-mc-content]');
    try {
      await ensureStyle(node.definition);
      if (definitionFor(node.item.type_id)?.entry) {
        const module = await import(withVersion(node.definition.entry));
        const rawPlugin = module.default || module;
        const ctx = moduleContext(node.definition, node.item);
        const plugin = backKernel.resolveCard(rawPlugin, {api:ctx.api, locale:ctx.locale, notify:ctx.toast}) || rawPlugin;
        if (typeof plugin.render !== 'function') throw new Error('模块入口缺少 render');
        // 通用实例数据的读写地址由运行时算好，模块不要自己拼 URL：
        // 身份画布 → 身份作用域；总览等无身份画布 → overview 作用域。
        // 卡片生命周期交给 BACK 内核，卸载时自动回收 ctx 作用域。
        const card = backKernel.mountCard(node.definition.id, plugin, ctx);
        if (card.element) {
          content.replaceChildren(card.element);
          node.element = card.element;
        }
        node.plugin = plugin;
        node.card = card;
        node.cleanup = () => card.dispose();
        const mounted = card.mounted;
        if (mounted && typeof mounted === 'object' && typeof mounted.setEditing === 'function') node.setEditing = mounted.setEditing;
        if (node.setEditing) node.setEditing(editing);
      } else {
        content.innerHTML = `<div class="module-unsupported"><p>这个模块是旧版固定卡片，不能单独渲染。</p><button type="button" class="canvas-button" data-mc-legacy-remove>移除并换新模块</button></div>`;
        content.querySelector('[data-mc-legacy-remove]').addEventListener('click', () => removeInstance(node.item.instance_id));
      }
    } catch (error) {
      content.innerHTML = `<div class="module-unsupported"><p>模块加载失败：${escape(error.message || '未知错误')}</p></div>`;
    } finally {
      node.loading = false;
    }
  }

  function destroyNode(node) {
    try { if (node.card) node.card.dispose(); else node.cleanup?.(); } catch {}
    node.tile.remove();
    nodes.delete(node.item.instance_id);
  }

  function visible(item) {
    const p = profile();
    if (p === 'mobile' && item.config?.hiddenMobile) return false;
    if (p === 'desktop' && item.config?.hiddenDesktop) return false;
    return true;
  }

  function applyGeo(tile, geo, p) {
    // 24 列逻辑坐标 -> 48 列显示坐标；手机端把半列四舍五入，保持原来的
    // 14px 点距和整列吸附，桌面端保留半列（23px）精度。
    const x = p === 'mobile' ? Math.floor(geo.x) : geo.x;
    let w = p === 'mobile' ? Math.max(1, Math.round(geo.w)) : geo.w;
    if (p === 'mobile') w = Math.min(w, GRID_COLUMNS + 1 - x);
    tile.style.gridColumn = `${Math.round((x - 1) * 2 + 1)} / span ${Math.max(1, Math.round(w * 2))}`;
    tile.style.gridRow = `${geo.y} / span ${geo.h}`;
  }

  function render() {
    if (!layout) return;
    const p = profile();
    // 层级按钮的可达边界：最高层禁上移、最底层禁下移（按当前 profile 的 z 求极值）
    const zValues = layout.instances.map((entry) => entry[p]).filter(Boolean).map((geo) => geo.z || 0);
    const maxZ = zValues.length ? Math.max(...zValues) : 0;
    const minZ = zValues.length ? Math.min(...zValues) : 0;
    for (const item of layout.instances) {
      const node = ensureTile(item);
      node.definition = definitionFor(item.type_id);
      node.item = item;
      applyModuleConfigStyles(node.tile, item.config || {});
      const geo = item[p];
      applyGeo(node.tile, geo, p);
      node.tile.style.zIndex = String(geo.z || 0);
      node.tile.hidden = !visible(item);
      node.tile.classList.toggle('is-editing', editing);
      node.tile.classList.toggle('is-locked', Boolean(item.config?.locked));
      const name = node.tile.querySelector('.module-tile-name');
      if (name) name.textContent = item.config?.label || node.definition?.name || '模块';
      const upButton = node.tile.querySelector('[data-mc-layer="up"]');
      const downButton = node.tile.querySelector('[data-mc-layer="down"]');
      if (upButton && downButton) {
        upButton.disabled = (geo.z || 0) >= maxZ;
        downButton.disabled = (geo.z || 0) <= minZ;
      }
    }
    for (const [id, node] of [...nodes]) {
      if (!layout.instances.some((item) => item.instance_id === id)) destroyNode(node);
    }
    for (const item of layout.instances) {
      const node = nodes.get(item.instance_id);
      if (node && !node.element && !node.loading) mountContent(node);
    }
    const count = layout.instances.filter(visible).length;
    empty.hidden = count > 0;
    grid.hidden = count === 0;
    grid.classList.toggle('is-editing', editing);
    root.classList.toggle('is-editing', editing);
    syncGridPattern();
    const overlapToggle = root.querySelector('[data-mc-overlap]') || (useHeader && headerActions?.querySelector('[data-mc-overlap]'));
    if (overlapToggle && layout?.canvas) {
      const on = Boolean(layout.canvas.allow_overlap);
      overlapToggle.setAttribute('aria-pressed', on ? 'true' : 'false');
      overlapToggle.classList.toggle('is-on', on);
    }
    const editButton = toolbar.querySelector('[data-mc-edit]');
    const editLabel = editButton?.querySelector('span');
    if (editLabel) editLabel.textContent = editing ? '完成调整' : '调整布局';
  }

  // 编辑态的点阵背景要和真实网格对齐，所以间距由列宽算出来写进 CSS 变量。
  function syncGridPattern() {
    if (!editing || !grid.clientWidth) {
      grid.style.removeProperty('--mc-dot-x');
      grid.style.removeProperty('--mc-dot-y');
      return;
    }
    const css = getComputedStyle(grid);
    const gap = parseFloat(css.columnGap) || 6;
    const pitch = (grid.clientWidth + gap) / DISPLAY_COLUMNS;
    // 桌面端每个半列都是吸附点，所以点距就是列宽（约 23px），横竖相同；
    // 手机端按 2 个半列（约 14px）取点，和原来 24 列的吸附节奏一致。
    const dotPitch = profile() === 'mobile' ? pitch * 2 : pitch;
    const rowPitch = (parseFloat(css.gridAutoRows) || 17) + (parseFloat(css.rowGap) || 6);
    grid.style.setProperty('--mc-dot-x', `${dotPitch.toFixed(2)}px`);
    grid.style.setProperty('--mc-dot-y', `${rowPitch.toFixed(2)}px`);
  }

  function ctxNodeUpdate(instanceId, geo) {
    // 拖动中只动被拖的那一块，不全量 render() —— 否则每次移动都重排所有模块，越拖越卡
    const node = nodes.get(instanceId);
    if (!node) return;
    applyGeo(node.tile, geo, profile());
  }

  function nearest(item, candidate, p) {
    let best = null;
    let bestDistance = Infinity;
    const xStep = p === 'desktop' ? 0.5 : 1;
    for (let y = 1; y <= GRID_ROWS - candidate.h + 1; y += 1) {
      for (let x = 1; x <= GRID_COLUMNS + 1 - candidate.w; x += xStep) {
        const geo = { ...candidate, x, y };
        if (!free(item, geo, p)) continue;
        const distance = Math.abs(x - candidate.x) + Math.abs(y - candidate.y);
        if (distance < bestDistance) { best = geo; bestDistance = distance; }
      }
      if (best && y > candidate.y + GRID_MIN_HEIGHT) break;
    }
    return best;
  }

  function free(item, geo, p) {
    return !layout.instances.some((other) => other.instance_id !== item.instance_id && visible(other) && other[p] &&
      geo.x < other[p].x + other[p].w && other[p].x < geo.x + geo.w && geo.y < other[p].y + other[p].h && other[p].y < geo.y + geo.h);
  }

  async function persist(message, options = {}) {
    const deferRender = Boolean(options.deferRender);
    if (busy) { queuedSave = message || queuedSave || '已保存'; return false; }
    busy = true;
    setStatus('正在保存…');
    try {
      const sent = JSON.stringify(layout);
      const result = await api(endpoint, 'PUT', { layout });
      const changedWhileSaving = JSON.stringify(layout) !== sent;
      const returned = result.layout;
      savedLayout = clone(returned);
      for (const item of returned.instances) item.config = configOf(item.config);
      // Do not clobber edits made while the request was in flight; the queued
      // save below will send the newer layout.
      if (!changedWhileSaving) layout = returned;
      setStatus(message || '已保存');
      if (!deferRender) render();
      return true;
    } catch (error) {
      if (savedLayout) {
        layout = clone(savedLayout);
        for (const item of layout.instances) item.config = configOf(item.config);
      }
      setStatus(error.message || '保存失败', true);
      render();
      return false;
    } finally {
      busy = false;
      if (queuedSave && !disposed) {
        const next = queuedSave;
        queuedSave = null;
        persist(next);
      }
    }
  }

  function hasStoredData(value) {
    if (value === null || value === undefined) return false;
    if (Array.isArray(value)) return value.length > 0;
    if (typeof value === 'object') return Object.keys(value).length > 0;
    return true;
  }

  async function readModuleData(node) {
    if (typeof node.plugin?.exportData === 'function') {
      return await node.plugin.exportData(backKernel.context(moduleContext(node.definition, node.item), { pluginId: node.definition.id }));
    }
    const result = await api(moduleDataUrl(node.item.instance_id));
    return result?.data ?? null;
  }

  async function clearModuleData(node) {
    const jobs = [api(moduleDataUrl(node.item.instance_id), 'DELETE')];
    if (typeof node.plugin?.clearData === 'function') {
      jobs.push(node.plugin.clearData(backKernel.context(moduleContext(node.definition, node.item), { pluginId: node.definition.id })));
    }
    await Promise.all(jobs);
  }

  async function restoreModuleData(definition, item, data) {
    if (definition?.data_scope !== 'instance') return;
    const module = await import(withVersion(definition.entry));
    const rawPlugin = module.default || module;
    const plugin = backKernel.resolveCard(rawPlugin, {api, locale:state.data?.language||'zh-CN'}) || rawPlugin;
    if (typeof plugin.importData === 'function') {
      await plugin.importData(backKernel.context(moduleContext(definition, item), { pluginId: definition.id }), data);
      return;
    }
    await api(moduleDataUrl(item.instance_id), 'PUT', { data });
  }

  function archiveDate(value) {
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '';
    return date.toLocaleString('zh-CN', { month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' });
  }

  function removeModuleDialog(label, hasData, suggestedName, dataScope = 'instance') {
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'ms-backdrop mc-confirm';
      const dialog = document.createElement('div');
      dialog.className = 'ms-dialog mc-archive-dialog';
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');
      const body = document.createElement('div');
      body.className = 'mc-confirm-body mc-archive-body';
      const title = document.createElement('h3');
      title.className = 'mc-archive-title';
      title.textContent = `移除「${label}」`;
      const note = document.createElement('p');
      note.className = 'mc-archive-note';
      const canArchive = dataScope === 'instance' && hasData;
      note.textContent = dataScope === 'identity'
        ? '这个模块直接使用身份数据，移除模块不会删除数据，重新添加后仍会读回。'
        : dataScope === 'none'
          ? '这个模块是只读视图，没有需要保留的数据，移除后不会影响其它模块。'
          : hasData
            ? '这份模块有数据。你可以先保存一份带名字的副本，之后添加模块时载入；也可以直接清空。'
            : '这个模块还没有实例数据，移除后没有可恢复的内容。';
      body.append(title, note);

      let keepRadio = null;
      let clearRadio = null;
      let nameInput = null;
      if (canArchive) {
        const options = document.createElement('div');
        options.className = 'mc-archive-options';
        const radioName = `mc-archive-mode-${Date.now()}`;

        const keep = document.createElement('label');
        keep.className = 'mc-archive-option is-on';
        keepRadio = document.createElement('input');
        keepRadio.type = 'radio';
        keepRadio.name = radioName;
        keepRadio.value = 'keep';
        keepRadio.checked = true;
        const keepCopy = document.createElement('span');
        keepCopy.className = 'mc-archive-option-copy';
        const keepTitle = document.createElement('strong');
        keepTitle.textContent = '保留数据';
        const keepHint = document.createElement('small');
        keepHint.textContent = '保存一份副本，重新添加这个模块时可以载入。';
        const field = document.createElement('span');
        field.className = 'mc-archive-name-field';
        nameInput = document.createElement('input');
        nameInput.type = 'text';
        nameInput.maxLength = 60;
        nameInput.value = suggestedName;
        nameInput.setAttribute('aria-label', '保留数据的名字');
        nameInput.placeholder = '给这份数据取个名字';
        field.append(nameInput);
        keepCopy.append(keepTitle, keepHint, field);
        keep.append(keepRadio, keepCopy);

        const clear = document.createElement('label');
        clear.className = 'mc-archive-option';
        clearRadio = document.createElement('input');
        clearRadio.type = 'radio';
        clearRadio.name = radioName;
        clearRadio.value = 'clear';
        const clearCopy = document.createElement('span');
        clearCopy.className = 'mc-archive-option-copy';
        const clearTitle = document.createElement('strong');
        clearTitle.textContent = '清空数据';
        const clearHint = document.createElement('small');
        clearHint.textContent = '移除模块并删除这份数据，无法恢复。';
        clearCopy.append(clearTitle, clearHint);
        clear.append(clearRadio, clearCopy);

        const sync = () => {
          const keeping = keepRadio.checked;
          keep.classList.toggle('is-on', keeping);
          clear.classList.toggle('is-on', !keeping);
          nameInput.disabled = !keeping;
          nameInput.classList.remove('is-error');
        };
        keepRadio.addEventListener('change', sync);
        clearRadio.addEventListener('change', sync);
        options.append(keep, clear);
        body.append(options);
      }

      const actions = document.createElement('div');
      actions.className = 'mc-confirm-actions mc-archive-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'ms-secondary';
      cancel.textContent = '取消';
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = canArchive ? 'ms-primary' : 'ms-danger';
      ok.textContent = canArchive ? '移除模块' : '移除';
      actions.append(cancel, ok);
      body.append(actions);
      dialog.append(body);
      backdrop.append(dialog);

      const close = (value, focusBack = false) => {
        document.removeEventListener('keydown', onKey);
        backdrop.remove();
        resolve(value);
        if (focusBack) setTimeout(() => nameInput?.focus(), 0);
      };
      const submit = () => {
        if (canArchive && keepRadio.checked) {
          const name = nameInput.value.trim();
          if (!name) {
            nameInput.classList.add('is-error');
            nameInput.focus();
            return;
          }
          close({ mode: 'keep', name });
          return;
        }
        close(canArchive ? { mode: 'clear' } : { mode: 'remove' });
      };
      const onKey = (event) => {
        if (event.key === 'Escape') close(null);
        else if (event.key === 'Enter' && event.target !== nameInput) submit();
      };
      cancel.addEventListener('click', () => close(null));
      ok.addEventListener('click', submit);
      nameInput?.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); submit(); }
      });
      backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(null); });
      document.addEventListener('keydown', onKey);
      document.body.append(backdrop);
      setTimeout(() => { if (canArchive) nameInput.focus(); else ok.focus(); }, 30);
    });
  }

  function renameArchiveDialog(item) {
    return new Promise((resolve) => {
      const backdrop = document.createElement('div');
      backdrop.className = 'ms-backdrop mc-confirm';
      const dialog = document.createElement('div');
      dialog.className = 'ms-dialog mc-archive-dialog';
      dialog.setAttribute('role', 'alertdialog');
      dialog.setAttribute('aria-modal', 'true');
      const body = document.createElement('div');
      body.className = 'mc-confirm-body mc-archive-body';
      const title = document.createElement('h3');
      title.className = 'mc-archive-title';
      title.textContent = '重命名保留数据';
      const note = document.createElement('p');
      note.className = 'mc-archive-note';
      note.textContent = `给「${item.name}」换一个名字，不影响已保存的内容。`;
      const field = document.createElement('span');
      field.className = 'mc-archive-name-field';
      const input = document.createElement('input');
      input.type = 'text';
      input.maxLength = 60;
      input.value = item.name;
      input.setAttribute('aria-label', '保留数据的新名字');
      field.append(input);
      body.append(title, note, field);

      const actions = document.createElement('div');
      actions.className = 'mc-confirm-actions mc-archive-actions';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.className = 'ms-secondary';
      cancel.textContent = '取消';
      const ok = document.createElement('button');
      ok.type = 'button';
      ok.className = 'ms-primary';
      ok.textContent = '保存名称';
      actions.append(cancel, ok);
      body.append(actions);
      dialog.append(body);
      backdrop.append(dialog);

      const close = (value) => {
        document.removeEventListener('keydown', onKey);
        backdrop.remove();
        resolve(value);
      };
      const submit = () => {
        const name = input.value.trim();
        if (!name) {
          input.classList.add('is-error');
          input.focus();
          return;
        }
        close(name);
      };
      const onKey = (event) => {
        if (event.key === 'Escape') close(null);
      };
      cancel.addEventListener('click', () => close(null));
      ok.addEventListener('click', submit);
      input.addEventListener('keydown', (event) => {
        if (event.key === 'Enter') { event.preventDefault(); submit(); }
      });
      backdrop.addEventListener('click', (event) => { if (event.target === backdrop) close(null); });
      document.addEventListener('keydown', onKey);
      document.body.append(backdrop);
      setTimeout(() => { input.focus(); input.select(); }, 30);
    });
  }

  function chooseArchiveDialog(definition, items, options = {}) {
    return new Promise((resolve) => {
      const manageOnly = Boolean(options.manageOnly);
      const overlay = document.createElement('div');
      overlay.className = 'mcp-overlay';
      const card = document.createElement('div');
      card.className = 'mcp-card mc-archive-picker';
      card.setAttribute('role', 'dialog');
      card.setAttribute('aria-modal', 'true');
      let current = items.slice();
      let busy = false;
      card.innerHTML = `<header class="mcp-head">
          <span class="mcp-head-icon">${mcIcon('materials')}</span>
          <div class="mcp-head-copy"><h3>${manageOnly ? '管理保留数据' : `添加「${escape(definition.name)}」`}</h3><p data-archive-hint></p></div>
          <button type="button" class="mcp-close" data-archive-close aria-label="关闭">${mcIcon('close')}</button>
        </header>
        <div class="mc-archive-list" data-archive-list></div>
        <footer class="mc-archive-footer"><button type="button" class="ms-secondary" data-archive-close>${manageOnly ? '关闭' : '取消'}</button></footer>`;
      overlay.append(card);

      const hint = card.querySelector('[data-archive-hint]');
      const list = card.querySelector('[data-archive-list]');
      const archiveRow = (item) => {
        const moduleName = manageOnly ? (definitionFor(item.module_type)?.name || item.module_type) : '';
        const content = manageOnly
          ? `<span class="mc-archive-choice is-static">
              <span class="mc-archive-choice-icon">${mcIcon('materials')}</span>
              <span class="mc-archive-choice-copy"><strong>${escape(item.name)}</strong><small>${escape(moduleName)} · ${escape(archiveDate(item.created_at))} 保留</small></span>
            </span>`
          : `<button type="button" class="mc-archive-choice" data-archive-choice="${escape(item.id)}">
              <span class="mc-archive-choice-icon">${mcIcon('materials')}</span>
              <span class="mc-archive-choice-copy"><strong>${escape(item.name)}</strong><small>${escape(archiveDate(item.created_at))} 保留</small></span>
              <span class="mc-archive-choice-action">载入</span>
            </button>`;
        return `<div class="mc-archive-row">
          ${content}
          <span class="mc-archive-row-actions">
            <button type="button" class="mc-archive-icon-button" data-archive-rename="${escape(item.id)}" title="重命名" aria-label="重命名「${escape(item.name)}」">${mcIcon('penLine')}</button>
            <button type="button" class="mc-archive-icon-button is-danger" data-archive-delete="${escape(item.id)}" title="删除" aria-label="删除「${escape(item.name)}」">${mcIcon('trash2')}</button>
          </span>
        </div>`;
      };
      const render = () => {
        hint.textContent = manageOnly
          ? (current.length ? '重命名或删除已保存的副本，不会影响已添加的模块。' : '还没有保留数据。')
          : (current.length ? '有一份或多份保留数据，选择从哪份开始，或先管理副本。' : '保留数据已清空，可以从空白模块开始。');
        const blank = manageOnly ? '' : `<button type="button" class="mc-archive-choice is-blank" data-archive-choice="blank">
            <span class="mc-archive-choice-icon">${mcIcon('plus')}</span>
            <span class="mc-archive-choice-copy"><strong>新建空白模块</strong><small>从零开始录入，不载入保留数据。</small></span>
            <span class="mc-archive-choice-action">新建</span>
          </button>`;
        const empty = current.length ? '' : `<p class="mc-archive-empty">${manageOnly
          ? '移除带数据的模块并选择“保留数据”后，副本会出现在这里。'
          : '没有保留数据了。删除副本不会影响已添加的模块。'}</p>`;
        list.innerHTML = blank + current.map(archiveRow).join('') + empty;
      };
      render();

      const close = (value) => {
        document.removeEventListener('keydown', onKey);
        overlay.remove();
        resolve(value);
      };
      const onKey = (event) => { if (event.key === 'Escape' && !busy) close(null); };
      card.addEventListener('click', async (event) => {
        if (event.target.closest('[data-archive-close]')) { if (!busy) close(null); return; }
        if (busy) return;

        const renameButton = event.target.closest('[data-archive-rename]');
        if (renameButton) {
          event.preventDefault();
          event.stopPropagation();
          const item = current.find((entry) => entry.id === renameButton.dataset.archiveRename);
          if (!item) return;
          busy = true;
          const name = await renameArchiveDialog(item);
          if (!name || name === item.name) { busy = false; return; }
          try {
            const result = await api(`/api/module-archives/${encodeURIComponent(item.id)}`, 'PUT', { name });
            item.name = result?.archive?.name || name;
            const saved = archives.find((entry) => entry.id === item.id);
            if (saved) saved.name = item.name;
            setStatus(`已重命名保留数据「${item.name}」`);
            render();
          } catch (error) {
            setStatus(`重命名失败：${error.message || '请稍后重试'}`, true);
          } finally {
            busy = false;
          }
          return;
        }

        const deleteButton = event.target.closest('[data-archive-delete]');
        if (deleteButton) {
          event.preventDefault();
          event.stopPropagation();
          const item = current.find((entry) => entry.id === deleteButton.dataset.archiveDelete);
          if (!item) return;
          busy = true;
          const confirmed = await confirmAction(`删除保留数据「${item.name}」？删除后无法恢复。`, '删除', { danger: true });
          if (!confirmed) { busy = false; return; }
          try {
            await api(`/api/module-archives/${encodeURIComponent(item.id)}`, 'DELETE');
            current = current.filter((entry) => entry.id !== item.id);
            archives = archives.filter((entry) => entry.id !== item.id);
            setStatus(`已删除保留数据「${item.name}」`);
            render();
          } catch (error) {
            setStatus(`删除失败：${error.message || '请稍后重试'}`, true);
          } finally {
            busy = false;
          }
          return;
        }

        if (manageOnly) return;
        const button = event.target.closest('[data-archive-choice]');
        if (!button) return;
        close(button.dataset.archiveChoice === 'blank' ? { archiveId: null } : { archiveId: button.dataset.archiveChoice });
      });
      overlay.addEventListener('click', (event) => { if (event.target === overlay && !busy) close(null); });
      document.addEventListener('keydown', onKey);
      document.body.append(overlay);
      setTimeout(() => card.querySelector(manageOnly ? '[data-archive-close]' : '[data-archive-choice]')?.focus(), 30);
    });
  }

  async function addWithArchiveChoice(definition) {
    if (!archivesReady) await refreshArchives();
    const available = definition.data_scope === 'instance'
      ? archives.filter((item) => item.module_type === definition.type_id)
      : [];
    if (!available.length) { await addDefinition(definition); return; }
    const picked = await chooseArchiveDialog(definition, available);
    if (!picked) return;
    await addDefinition(definition, picked.archiveId || null);
  }

  async function manageArchives() {
    if (!archivesReady) await refreshArchives();
    await chooseArchiveDialog(null, archives.slice(), { manageOnly: true });
  }

  async function addDefinition(definition, archiveId = null) {
    if (!definition || definition.legacy || !definition.entry) {
      setStatus('这个模块不支持直接添加。', true);
      return;
    }
    if (!definition.multiple && layout.instances.some((item) => item.type_id === definition.type_id)) {
      setStatus('这个模块只能添加一个。', true);
      return;
    }
    const p = profile();
    const w = Math.max(2, Math.min(GRID_COLUMNS, definition.width || 12));
    const h = Math.max(GRID_MIN_HEIGHT, Math.min(GRID_MAX_HEIGHT, definition.height || 20));
    const item = {
      instance_id: instanceId(),
      type_id: definition.type_id,
      config: { settings: clone(definition.settings_defaults || {}) },
      desktop: { x: 1, y: 1, w, h, z: 0 },
      mobile: { x: 1, y: 1, w: GRID_COLUMNS, h, z: 0 },
    };
    const placed = nearest(item, { ...item[p], x: 1, y: 1 }, p);
    item[p] = placed || { ...item[p], y: 1 };
    if (p === 'desktop') {
      const mobileBottom = layout.instances.reduce((bottom, other) => Math.max(bottom, (other.mobile?.y || 1) + (other.mobile?.h || 0)), 1);
      item.mobile = { x: 1, y: mobileBottom, w: GRID_COLUMNS, h, z: 0 };
    }
    layout.instances.push(item);
    // Persist before mounting: modules such as habits read their instance from
    // the server on mount, so an early render would race the save request.
    // When restoring saved data, wait until the row is copied before mounting,
    // otherwise the module could read an empty instance and overwrite it.
    const saved = await persist('已添加', { deferRender: Boolean(archiveId) });
    if (!saved) return;
    if (archiveId && definition.data_scope === 'instance') {
      try {
        const result = await api(`/api/module-archives/${encodeURIComponent(archiveId)}`);
        const archive = result?.archive;
        if (!archive) throw new Error('保留数据不存在');
        await restoreModuleData(definition, item, archive.data);
        setStatus(`已添加并载入「${archive.name}」`);
      } catch (error) {
        setStatus(`已添加，但保留数据载入失败：${error.message || '请稍后重试'}`, true);
      }
    }
    render();
  }

  function picker() {
    const placement = context.identity ? 'identity' : 'overview';
    const cards = [...defs.values()].filter((definition) => definition.entry && !definition.legacy
      && (Array.isArray(definition.placement) ? definition.placement.includes(placement) : definition.type_id.startsWith(`${placement}.`)));
    const CATEGORY_ORDER = ['交易', '效率', '资料', '工具', '其他'];
    const categoryOf = (definition) => String(definition?.category || '其他').trim() || '其他';
    const usedCategories = [...new Set(cards.map(categoryOf))];
    const categories = CATEGORY_ORDER.filter((name) => usedCategories.includes(name))
      .concat(usedCategories.filter((name) => !CATEGORY_ORDER.includes(name)).sort());
    let activeCategory = '';
    let query = '';
    const uid = `mc-picker-${Date.now()}`;
    const dialog = document.createElement('div');
    dialog.className = 'mcp-overlay';
    dialog.id = uid;
    const chips = categories.map((name) => {
      const count = cards.filter((definition) => categoryOf(definition) === name).length;
      return `<button type="button" class="mcp-cat" data-cat="${escape(name)}" role="tab">${escape(name)}<i>${count}</i></button>`;
    }).join('');
    dialog.innerHTML = `<div class="mcp-card" role="dialog" aria-modal="true" aria-label="添加模块">
      <header class="mcp-head">
        <span class="mcp-head-icon">${mcIcon('plus')}</span>
        <div class="mcp-head-copy"><h3>添加模块</h3><p>${placement === 'identity' ? '把需要的能力放进这个身份，同一模块可以加多个。' : '把需要的数据与视图放进个人总览，操作留在各身份里。'}</p></div>
        <button type="button" class="mcp-close" data-picker-close aria-label="关闭">${mcIcon('close')}</button>
      </header>
      <div class="mcp-tools">
        <label class="mcp-search">
          <span class="mcp-search-icon">${mcIcon('search')}</span>
          <input type="search" data-picker-search placeholder="搜索模块名或用途" autocomplete="off" spellcheck="false" aria-label="搜索模块">
        </label>
        <div class="mcp-cats" data-picker-cats role="tablist" aria-label="模块分类">
          <button type="button" class="mcp-cat is-on" data-cat="" role="tab" aria-selected="true">全部<i>${cards.length}</i></button>${chips}
        </div>
      </div>
      <div class="mcp-list" data-picker-list></div>
      <footer class="mcp-footer">
        <button type="button" class="mcp-archives-link" data-picker-archives>${mcIcon('materials')}<span data-picker-archive-label>管理保留数据</span></button>
      </footer>
    </div>`;
    root.appendChild(dialog);

    const list = dialog.querySelector('[data-picker-list]');
    const search = dialog.querySelector('[data-picker-search]');
    const catBar = dialog.querySelector('[data-picker-cats]');
    const archiveLink = dialog.querySelector('[data-picker-archive-label]');

    function matches(definition) {
      if (activeCategory && categoryOf(definition) !== activeCategory) return false;
      if (!query) return true;
      const hay = [definition.name, definition.description, definition.type_id, categoryOf(definition)]
        .filter(Boolean).join(' ').toLowerCase();
      return hay.includes(query);
    }

    function renderList() {
      if (archiveLink) archiveLink.textContent = archives.length ? `管理保留数据 (${archives.length})` : '管理保留数据';
      const rows = cards.filter(matches);
      list.innerHTML = rows.map((definition) => {
        const used = !definition.multiple && layout.instances.some((item) => item.type_id === definition.type_id);
        const saved = archives.filter((archive) => archive.module_type === definition.type_id).length;
        const hint = [definition.description || '', saved ? `保留数据 ${saved} 份` : ''].filter(Boolean).join(' · ');
        return `<button type="button" class="mcp-item" data-add="${escape(definition.type_id)}" ${used ? 'disabled' : ''}>
          <span class="mcp-item-icon">${mcIcon(moduleIconName(definition))}</span>
          <span class="mcp-item-copy"><strong>${escape(definition.name)}<em class="mcp-item-tag">${escape(categoryOf(definition))}</em></strong><small>${escape(hint)}</small></span>
          <span class="mcp-item-action">${used ? '已添加' : mcIcon('plus') + '添加'}</span>
        </button>`;
      }).join('') || `<p class="mcp-empty">${query ? `没有找到「${escape(query)}」相关的模块` : '这个分类下还没有模块'}</p>`;
    }

    function setCategory(name) {
      activeCategory = name;
      catBar.querySelectorAll('[data-cat]').forEach((button) => {
        const on = button.dataset.cat === name;
        button.classList.toggle('is-on', on);
        button.setAttribute('aria-selected', on ? 'true' : 'false');
      });
      renderList();
    }

    renderList();
    refreshArchives().then(() => { if (dialog.isConnected) renderList(); });
    search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); renderList(); });
    catBar.addEventListener('click', (event) => {
      const button = event.target.closest('[data-cat]');
      if (button) setCategory(button.dataset.cat);
    });

    const close = () => {
      document.removeEventListener('keydown', onKey);
      dialog.remove();
    };
    const onKey = (event) => {
      if (event.key === 'Escape') close();
      if (event.key === 'Enter' && document.activeElement === search) {
        const first = list.querySelector('[data-add]:not([disabled])');
        if (first) first.click();
      }
    };
    document.addEventListener('keydown', onKey);
    dialog.addEventListener('click', (event) => {
      if (event.target === dialog || event.target.closest('[data-picker-close]')) close();
      if (event.target.closest('[data-picker-archives]')) { close(); manageArchives(); return; }
      const button = event.target.closest('[data-add]');
      if (button && !button.disabled) {
        const definition = definitionFor(button.dataset.add);
        close();
        if (definition) addWithArchiveChoice(definition);
      }
    });
    setTimeout(() => search.focus(), 30);
    return close;
  }

  async function removeInstance(id) {
    const node = nodes.get(id);
    if (!node) return;
    const label = node.item.config?.label || node.definition?.name || '这个模块';
    const dataScope = node.definition?.data_scope || 'instance';
    let stored = null;
    if (dataScope === 'instance') {
      try {
        stored = await readModuleData(node);
      } catch (error) {
        setStatus(`读取模块数据失败：${error.message || '请稍后重试'}`, true);
        return;
      }
    }
    const canPreserve = dataScope === 'instance' && hasStoredData(stored);
    const now = new Date();
    const dateLabel = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    const choice = await removeModuleDialog(label, canPreserve, `${label} · ${dateLabel}`, dataScope);
    if (!choice) return;

    let createdArchive = null;
    if (choice.mode === 'keep') {
      try {
        const result = await api('/api/module-archives', 'POST', {
          module_type: node.item.type_id,
          name: choice.name,
          source_instance_id: id,
          identity_id: context.identity ? Number(context.identity.id) : null,
          data: stored,
        });
        createdArchive = result?.archive || null;
        if (createdArchive) {
          archives = [createdArchive, ...archives.filter((item) => item.id !== createdArchive.id)];
          archivesReady = true;
        }
      } catch (error) {
        setStatus(`保留数据失败：${error.message || '请稍后重试'}`, true);
        return;
      }
    } else if (choice.mode === 'clear' && canPreserve) {
      try {
        await clearModuleData(node);
      } catch (error) {
        setStatus(`清空数据失败：${error.message || '请稍后重试'}`, true);
        return;
      }
    }

    destroyNode(node);
    layout.instances = layout.instances.filter((item) => item.instance_id !== id);
    render();
    const saved = await persist('已移除');
    if (!saved && createdArchive) {
      api(`/api/module-archives/${encodeURIComponent(createdArchive.id)}`, 'DELETE').catch(() => {});
      archives = archives.filter((item) => item.id !== createdArchive.id);
    }
    if (saved) {
      setStatus(choice.mode === 'keep' ? `已移除，数据保存为「${choice.name}」` : '已移除，数据已清空');
    }
  }

  function openSettings(id) {
    const node = nodes.get(id);
    if (!node) return;
    const original = clone(node.item.config);
    const definition = node.definition;
    openModuleSettingsDialog({
      config: node.item.config,
      definition,
      escape,
      onApply: (appearance) => {
        node.item.config = { ...node.item.config, ...appearance };
        applyModuleConfigStyles(node.tile, node.item.config);
      },
      onSave: (config) => {
        node.item.config = configOf(config);
        applyModuleConfigStyles(node.tile, node.item.config);
        remount(node);
        persist('设置已保存');
      },
      onCancel: () => {
        node.item.config = original;
        applyModuleConfigStyles(node.tile, node.item.config);
      },
    });
  }

  function remount(node) {
    const content = node.tile.querySelector('[data-mc-content]');
    try { node.cleanup?.(); } catch {}
    node.plugin?.destroy?.();
    node.element = null;
    node.cleanup = null;
    node.plugin = null;
    node.setEditing = null;
    content.replaceChildren();
    mountContent(node);
  }

  function updateSettings(id, patch) {
    const node = nodes.get(id);
    if (!node) return;
    if (!node.item.config.settings) node.item.config.settings = {};
    Object.assign(node.item.config.settings, patch || {});
    persist('已更新');
    // The module already reflects the new order locally; avoid remounting mid-gesture.
    node.plugin?.update?.(node.element, { ...node.item, settings: node.item.config.settings });
  }

  function beginGesture(event) {
    const handle = event.target.closest('[data-mc-drag],[data-mc-resize]');
    if (!handle || !editing || busy || event.button !== 0) return;
    const tile = handle.closest('[data-instance-id]');
    const item = layout.instances.find((entry) => entry.instance_id === tile.dataset.instanceId);
    if (!item || item.config?.locked) return;
    if (handle.hasAttribute('data-mc-resize') && item.config?.lockedSize) return;
    event.preventDefault();
    const p = profile();
    const initial = clone(item[p]);
    const x = event.clientX;
    const y = event.clientY;
    const resize = handle.hasAttribute('data-mc-resize');
    const pid = event.pointerId;
    const css = getComputedStyle(grid);
    const gap = parseFloat(css.columnGap) || 6;
    const pitch = (grid.clientWidth + gap) / DISPLAY_COLUMNS;
    const rowPitch = (parseFloat(css.gridAutoRows) || 17) + (parseFloat(css.rowGap) || 6);
    // 桌面端 1 个显示列 = 0.5 个逻辑列（约 23px）；手机端 2 个显示列 = 1 个逻辑列（约 14px）。
    const displayStep = p === 'desktop' ? 1 : 2;
    const clampX = (value, width) => Math.max(1, Math.min(GRID_COLUMNS + 1 - width, value));
    const clampY = (value, height) => Math.max(1, Math.min(GRID_ROWS + 1 - height, value));
    // 拖动（非缩放）：先用 transform 连续跟手，松手才落到最近合法格子。
    // 旧实现每 pointermove 就把坐标 round 到整格，所以视觉上是一格一格地跳。
    let pending = null;
    // 指针拖到视口上下边缘时自动滚动整页：把指针留在边缘，页面持续滚动，
    // 拖动的模块也随之下移（或上移），不必先松手滚动再重新拖。
    const SCROLL_EDGE = 72;
    const SCROLL_MAX = 28;
    // 指针在“文档坐标系”里的位置 = 视口坐标 + 起始滚动量。
    // 页面自动滚动时，同一个视口位置对应的文档坐标其实在变，所以统一换算成
    // 文档坐标后再算位移，模块在文档里才会跟着指针走，而不是停住。
    const startScrollY = window.scrollY;
    let lastPointer = { clientX: event.clientX, clientY: event.clientY };
    let scrollRaf = 0;

    const applyMove = (clientX, clientY) => {
      const rawDx = clientX - x;
      const rawDy = (clientY + window.scrollY) - (y + startScrollY);
      const dx = Math.round(rawDx / pitch / displayStep) * displayStep;
      const dy = Math.round(rawDy / rowPitch);
      if (!resize) {
        tile.style.transform = `translate3d(${rawDx}px, ${rawDy}px, 0)`;
        tile.classList.add('is-dragging');
        const target = { ...initial, x: clampX(initial.x + dx / 2, initial.w), y: clampY(initial.y + dy, initial.h) };
        pending = layout.canvas?.allow_overlap ? target : nearest(item, target, p);
        tile.classList.toggle('is-blocked', !pending);
        return;
      }
      const candidate = { ...initial, w: Math.max(2, Math.min(GRID_COLUMNS + 1 - initial.x, initial.w + dx / 2)), h: Math.max(GRID_MIN_HEIGHT, Math.min(GRID_MAX_HEIGHT, GRID_ROWS + 1 - initial.y, initial.h + dy)) };
      if (!layout.canvas?.allow_overlap && !free(item, candidate, p)) return;
      const current = item[p];
      // 格子没变就不碰 DOM（pointermove 触发频率远高于格子变化）
      if (current.x !== candidate.x || current.y !== candidate.y || current.w !== candidate.w || current.h !== candidate.h) {
        item[p] = candidate;
        ctxNodeUpdate(item.instance_id, candidate);
      }
    };

    const scrollVelocity = (clientY) => {
      const soft = p === 'desktop' ? 18 : 24;
      const topDist = clientY;
      const bottomDist = window.innerHeight - clientY;
      if (topDist < SCROLL_EDGE) return -SCROLL_MAX * Math.min(1, (SCROLL_EDGE - topDist) / SCROLL_EDGE) ** 1.4;
      if (bottomDist < SCROLL_EDGE) return SCROLL_MAX * Math.min(1, (SCROLL_EDGE - bottomDist) / SCROLL_EDGE) ** 1.4;
      return 0;
    };

    const scrollTick = () => {
      scrollRaf = 0;
      if (disposed) return;
      const v = scrollVelocity(lastPointer.clientY);
      if (!v) return;
      const before = window.scrollY;
      window.scrollBy(0, v);
      const actual = window.scrollY - before;
      if (actual) {
        // 页面滚了多少，模块在文档里就等距补回多少，保持跟手
        applyMove(lastPointer.clientX, lastPointer.clientY);
        scrollRaf = requestAnimationFrame(scrollTick);
      } else {
        // 已经滚到尽头，仍要按当前指针位置结算一次（网格本身已经动了）
        applyMove(lastPointer.clientX, lastPointer.clientY);
      }
    };

    const move = (moveEvent) => {
      if (moveEvent.pointerId !== pid) return;
      lastPointer = { clientX: moveEvent.clientX, clientY: moveEvent.clientY };
      applyMove(moveEvent.clientX, moveEvent.clientY);
      if (!scrollRaf) scrollRaf = requestAnimationFrame(scrollTick);
    };
    const end = (endEvent) => {
      if (endEvent && endEvent.pointerId !== pid) return;
      if (scrollRaf) { cancelAnimationFrame(scrollRaf); scrollRaf = 0; }
      document.removeEventListener('pointermove', move);
      document.removeEventListener('pointerup', end);
      document.removeEventListener('pointercancel', cancel);
      gestureCancel = null;
      tile.style.transform = '';
      tile.classList.remove('is-dragging', 'is-blocked');
      if (!resize && pending) {
        item[p] = pending;
        ctxNodeUpdate(item.instance_id, pending);
      }
      if (!disposed && JSON.stringify(initial) !== JSON.stringify(item[p])) persist();
    };
    const cancel = (cancelEvent) => {
      if (cancelEvent && cancelEvent.pointerId !== pid) return;
      item[p] = initial;
      end(cancelEvent);
      render();
    };
    gestureCancel = () => cancel();
    document.addEventListener('pointermove', move);
    document.addEventListener('pointerup', end);
    document.addEventListener('pointercancel', cancel);
  }

  async function action(event) {
    if (event.target.closest('[data-mc-add]') || event.target.closest('[data-mc-empty-add]')) { picker(); return; }
    if (event.target.closest('[data-mc-edit]')) {
      editing = !editing;
      for (const node of nodes.values()) node.setEditing?.(editing);
      render();
      return;
    }
    if (event.target.closest('[data-mc-reset]')) {
      if (!await confirmAction('恢复默认只会重置这张画布的模块位置和配置，不会删除习惯打卡等数据。继续？', '恢复默认')) return;
      reset();
      return;
    }
    if (event.target.closest('[data-mc-overlap]')) {
      if (!layout) return;
      layout.canvas.allow_overlap = !layout.canvas.allow_overlap;
      persist(layout.canvas.allow_overlap ? '已开启自由重叠：拖动可叠放，用层级按钮调整压盖' : '已关闭自由重叠');
      return;
    }
    const settingsButton = event.target.closest('[data-mc-settings]');
    if (settingsButton) {
      try { openSettings(settingsButton.closest('[data-instance-id]').dataset.instanceId); }
      catch (error) { console.error('Module settings failed:', error); setStatus(`设置打开失败：${error.message || '未知错误'}`, true); }
      return;
    }
    const removeButton = event.target.closest('[data-mc-remove]');
    if (removeButton) { removeInstance(removeButton.closest('[data-instance-id]').dataset.instanceId); return; }
    const layerButton = event.target.closest('[data-mc-layer]');
    if (layerButton) {
      if (!editing) return;
      adjustLayer(layerButton.closest('[data-instance-id]').dataset.instanceId, layerButton.dataset.mcLayer);
      return;
    }
  }

  // Photoshop 式层级：z 只表达相对顺序。每次操作先把所有 z 归一化为 1..n
  // （保持现有视觉顺序），再与相邻层交换，然后走 persist 统一保存。
  function adjustLayer(instanceId, direction) {
    const item = layout?.instances.find((entry) => entry.instance_id === instanceId);
    if (!item) return;
    const p = profile();
    const geos = layout.instances.map((entry) => entry[p]).filter(Boolean);
    geos.sort((a, b) => a.z - b.z);
    geos.forEach((geo, index) => { geo.z = index + 1; });
    const mine = item[p];
    const index = geos.indexOf(mine);
    const neighbor = direction === 'up' ? geos[index + 1] : geos[index - 1];
    if (!neighbor) { setStatus(direction === 'up' ? '已经在最上层' : '已经在最下层'); return; }
    const swap = mine.z; mine.z = neighbor.z; neighbor.z = swap;
    persist(direction === 'up' ? '已上移一层' : '已下移一层');
  }

  async function reset() {
    try {
      const result = await api(endpoint, 'PUT', { reset: true });
      for (const node of [...nodes.values()]) destroyNode(node);
      layout = result.layout;
      savedLayout = clone(layout);
      for (const item of layout.instances) item.config = configOf(item.config);
      render();
      setStatus('已恢复默认');
    } catch (error) {
      setStatus(error.message || '恢复失败', true);
    }
  }

  grid.addEventListener('pointerdown', beginGesture);
  grid.addEventListener('keydown', (event) => {
    if (!editing || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const handle = event.target.closest('[data-mc-drag],[data-mc-resize]');
    if (!handle) return;
    const item = layout.instances.find((entry) => entry.instance_id === handle.closest('[data-instance-id]').dataset.instanceId);
    if (!item) return;
    const p = profile();
    const old = item[p];
    const step = p === 'desktop' ? (event.shiftKey ? 2 : 0.5) : (event.shiftKey ? 4 : 1);
    const dx = event.key === 'ArrowRight' ? step : event.key === 'ArrowLeft' ? -step : 0;
    const dy = event.key === 'ArrowDown' ? step : event.key === 'ArrowUp' ? -step : 0;
    const candidate = handle.hasAttribute('data-mc-resize')
      ? { ...old, w: Math.max(2, Math.min(GRID_COLUMNS + 1 - old.x, old.w + dx)), h: Math.max(GRID_MIN_HEIGHT, Math.min(GRID_MAX_HEIGHT, GRID_ROWS + 1 - old.y, old.h + dy)) }
      : nearest(item, { ...old, x: old.x + dx, y: old.y + dy }, p);
    event.preventDefault();
    if (candidate && (handle.hasAttribute('data-mc-resize') ? free(item, candidate, p) : true)) {
      item[p] = candidate;
      render();
      persist();
    }
  });
  toolbar.addEventListener('click', action);
  grid.addEventListener('click', action);
  empty.addEventListener('click', action);

  async function load() {
    setStatus('正在读取布局…');
    try {
      const result = await api(endpoint);
      if (disposed) return;
      layout = result.layout;
      if (!layout.grid) layout.grid = 2;
      defs = new Map((result.widgets || []).map((definition) => [definition.type_id, definition]));
      for (const item of layout.instances) item.config = configOf(item.config);
      savedLayout = clone(layout);
      setStatus('');
      render();
    } catch (error) {
      setStatus(error.message || '布局读取失败', true);
    }
  }

  const media = matchMedia('(max-width: 760px)');
  const onProfile = () => { gestureCancel?.(); render(); };
  media.addEventListener('change', onProfile);
  const onResize = () => syncGridPattern();
  window.addEventListener('resize', onResize);
  // 模块背景色是按主题写进内联变量的；主题切换后必须重算，
  // 否则从黑夜切回白天会留下深色卡片和深色文字。
  const onTheme = () => { if (!disposed) render(); };
  window.addEventListener('wb-theme-applied', onTheme);
  load();

  return () => {
    disposed = true;
    gestureCancel?.();
    media.removeEventListener('change', onProfile);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('wb-theme-applied', onTheme);
    toolbar.removeEventListener('click', action);
    grid.removeEventListener('click', action);
    grid.removeEventListener('pointerdown', beginGesture);
    for (const node of nodes.values()) {
      try { node.cleanup?.(); } catch {}
      node.plugin?.destroy?.();
    }
    nodes = new Map();
  };
}