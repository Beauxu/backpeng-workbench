/* 事项程序指引：分类库、版本化流程、图片附件和办理记录。
 *
 * 数据不在画布实例的 KV 里，而是工作台全局的事项库：
 * - 每次保存都会给事项追加一个完整版本；
 * - 办理记录固定引用当时的 version_id，后续改流程不会改旧记录；
 * - 图片只接受手动粘贴的 https 地址，服务端只存 URL，不抓取、不转存。
 */

const MODULE_NAME = '事项程序指引';
const MODULE_HINT = '办理事项、准备材料、步骤和提醒，集中成一份能照着做的清单。';
const SVG = {
  arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
  back: '<path d="M19 12H5M11 18l-6-6 6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="10.5" cy="10.5" r="6.5"/><path d="m16 16 4.5 4.5"/>',
  folder: '<path d="M3 7a2 2 0 0 1 2-2h5l2 2h7a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
  file: '<path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/>',
  clock: '<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
  pin: '<path d="M12 21s6-5.2 6-11a6 6 0 1 0-12 0c0 5.8 6 11 6 11z"/><circle cx="12" cy="10" r="2"/>',
  image: '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9" r="1.5"/><path d="m21 15-5-5L5 20"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
  history: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/>',
  close: '<path d="M18 6 6 18M6 6l12 12"/>',
  trash: '<path d="M4 7h16M10 11v6M14 11v6M6 7l1 14h10l1-14M9 7V4h6v3"/>',
  up: '<path d="m6 15 6-6 6 6"/>',
  down: '<path d="m6 9 6 6 6-6"/>',
  link: '<path d="M10 13a5 5 0 0 0 7.1.1l2-2a5 5 0 0 0-7.1-7.1l-1.2 1.2"/><path d="M14 11a5 5 0 0 0-7.1-.1l-2 2A5 5 0 0 0 12 20l1.2-1.2"/>',
  spark: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.6 5.6l2.1 2.1M16.3 16.3l2.1 2.1M18.4 5.6l-2.1 2.1M7.7 16.3l-2.1 2.1"/>',
  play: '<path d="M8 5v14l11-7z"/>',
  checkCircle: '<circle cx="12" cy="12" r="9"/><path d="m8 12 2.6 2.6L16 9"/>',
  alert: '<path d="M12 3 2.8 20h18.4z"/><path d="M12 9v4M12 17h.01"/>',
};

let ctx = null;
let root = null;
let disposed = false;
let modal = null;
let confirmModal = null;

const state = {
  view: 'library',
  categories: [],
  guides: [],
  stats: {},
  filter: 'all',
  query: '',
  detail: null,
  run: null,
  draft: null,
  runMode: 'wizard',
  wizardStepId: null,
  wizardTrail: [],
  wizardBusy: false,
  wizardFinished: false,
  wizardOverview: false,
  wizardChoice: null,
  runSaveChain: Promise.resolve(),
  runSaveTimer: 0,
};

const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (ch) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[ch]));

function icon(name, size = 18) {
  const path = SVG[name] || SVG.file;
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${path}</svg>`;
}

function clone(value) {
  return JSON.parse(JSON.stringify(value ?? null));
}

function fmtDate(iso, withTime = false) {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return String(iso).slice(0, 10);
  const pad = (n) => String(n).padStart(2, '0');
  const base = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
  return withTime ? `${base} ${pad(date.getHours())}:${pad(date.getMinutes())}` : base;
}

function statusLabel(status) {
  return ({ active: '办理中', completed: '已完成', cancelled: '已取消' })[status] || status;
}

function categoryName(id) {
  return state.categories.find((item) => Number(item.id) === Number(id))?.name || '未分类';
}

function categoryById(id) {
  return state.categories.find((item) => Number(item.id) === Number(id)) || null;
}

function categoryParentId(cat) {
  const p = cat?.parent_id;
  return p === null || p === undefined || p === '' ? null : Number(p);
}

function categoryPath(id) {
  const names = [];
  let cur = categoryById(id);
  const seen = new Set();
  while (cur && !seen.has(Number(cur.id))) {
    seen.add(Number(cur.id));
    names.unshift(cur.name);
    const pid = categoryParentId(cur);
    cur = pid === null ? null : categoryById(pid);
  }
  return names;
}

function categoryFullName(id) {
  const path = categoryPath(id);
  return path.length ? path.join(' / ') : '未分类';
}

function descendantIds(id) {
  const out = new Set([Number(id)]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const cat of state.categories) {
      const pid = categoryParentId(cat);
      if (pid !== null && out.has(pid) && !out.has(Number(cat.id))) {
        out.add(Number(cat.id));
        changed = true;
      }
    }
  }
  return out;
}

function hasChildren(id) {
  const target = Number(id);
  return state.categories.some((cat) => categoryParentId(cat) === target);
}

function subtreeCount(id) {
  const ids = descendantIds(id);
  return state.categories
    .filter((cat) => ids.has(Number(cat.id)))
    .reduce((sum, cat) => sum + (Number(cat.count) || 0), 0);
}

function orderedCategories() {
  const byParent = new Map();
  for (const cat of state.categories) {
    const pid = categoryParentId(cat);
    const key = pid === null ? 'root' : pid;
    if (!byParent.has(key)) byParent.set(key, []);
    byParent.get(key).push(cat);
  }
  const out = [];
  const seen = new Set();
  const walk = (key, depth) => {
    const list = (byParent.get(key) || []).slice().sort((a, b) => (a.sort - b.sort) || (a.id - b.id));
    for (const cat of list) {
      if (seen.has(Number(cat.id))) continue;
      seen.add(Number(cat.id));
      out.push({ ...cat, depth });
      walk(Number(cat.id), depth + 1);
    }
  };
  walk('root', 0);
  for (const cat of state.categories) {
    if (!seen.has(Number(cat.id))) {
      seen.add(Number(cat.id));
      out.push({ ...cat, depth: 0 });
    }
  }
  return out;
}

function parentOptions(selfId, selectedParent) {
  const exclude = selfId === null || selfId === undefined ? new Set() : descendantIds(selfId);
  const sel = selectedParent === null || selectedParent === undefined ? '' : String(selectedParent);
  const opts = [`<option value="" ${sel === '' ? 'selected' : ''}>顶级分类</option>`];
  for (const cat of orderedCategories()) {
    if (exclude.has(Number(cat.id))) continue;
    opts.push(`<option value="${cat.id}" ${String(cat.id) === sel ? 'selected' : ''}>${esc('\u3000'.repeat(cat.depth) + categoryFullName(cat.id))}</option>`);
  }
  return opts.join('');
}

function newStep() {
  return {
    id: 's_' + (globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 16) || Math.random().toString(36).slice(2, 14)),
    title: '',
    description: '',
    materials: [],
    materials_a: [],
    materials_b: [],
    tips: [],
    duration_minutes: 0,
    next_id: '',
    branches: [],
  };
}

function newBranch(targetId = '') {
  return {
    id: 'b_' + (globalThis.crypto?.randomUUID?.().replace(/-/g, '').slice(0, 16) || Math.random().toString(36).slice(2, 14)),
    label: '新分支',
    hint: '',
    target_id: targetId,
  };
}

function defaultNextId(step, index, draft) {
  if (step.next_id) return step.next_id;
  return draft.steps[index + 1]?.id || '';
}

function stepOptionsMarkup(currentId, selectedId, draft) {
  return draft.steps
    .filter((step) => step.id !== currentId)
    .map((step) => {
      const index = draft.steps.findIndex((item) => item.id === step.id);
      return `<option value="${esc(step.id)}" ${step.id === selectedId ? 'selected' : ''}>${String(index + 1).padStart(2, '0')} · ${esc(step.title || '未命名步骤')}</option>`;
    }).join('');
}

function isValidHttps(value) {
  try {
    return new URL(String(value)).protocol === 'https:';
  } catch {
    return false;
  }
}

function toast(message, type = '') {
  if (typeof ctx?.toast === 'function') {
    ctx.toast(message, type);
    return;
  }
  const host = document.getElementById('toast-root');
  if (!host) return;
  const node = document.createElement('div');
  node.className = `toast ${type || ''}`.trim();
  node.textContent = message;
  host.append(node);
  setTimeout(() => node.remove(), 3600);
}

function api(path, options = {}) {
  const headers = { Accept: 'application/json', ...(options.headers || {}) };
  if (options.body && !headers['Content-Type']) headers['Content-Type'] = 'application/json';
  return fetch(path, { credentials: 'same-origin', ...options, headers }).then(async (response) => {
    let payload = {};
    try { payload = await response.json(); } catch (_) {}
    if (!response.ok) {
      const error = new Error(payload.error || `HTTP ${response.status}`);
      error.status = response.status;
      throw error;
    }
    return payload;
  });
}

/* ---------- mount ---------- */

export default {
  id: 'procedures',
  apiVersion: 2,

  // 身份页内容型模块：添加后直接渲染内容（事项库），不用启动卡二次点击。
  render(context) {
    ctx = context;
    const element = document.createElement('article');
    element.className = 'proc-page';
    element.innerHTML = `<div class="proc-root" data-proc-root>${loadingMarkup()}</div>`;
    return element;
  },

  mount(element, context) {
    ctx = context;
    disposed = false;
    root = element.querySelector('[data-proc-root]');
    if (!root) return;
    bindRoot();
    loadLibrary().catch((error) => showFatal(error));
    return () => {
      disposed = true;
      closeModal();
      closeConfirm(false);
      clearTimeout(state.runSaveTimer);
    };
  },
};

function bindRoot() {
  root.addEventListener('click', onClick);
  root.addEventListener('input', onInput);
  root.addEventListener('change', onChange);
  root.addEventListener('submit', onSubmit);
  root.addEventListener('keydown', onKeydown);
  root.addEventListener('error', (event) => {
    if (event.target instanceof HTMLImageElement) {
      event.target.closest('.proc-shot')?.classList.add('is-broken');
    }
  }, true);
}

/* ---------- library ---------- */

async function loadLibrary() {
  const data = await api('/api/procedures');
  state.categories = data.categories || [];
  state.guides = data.guides || [];
  state.stats = data.stats || {};
  state.view = 'library';
  renderLibrary();
}

function render() {
  if (disposed) return;
  if (state.view === 'detail') renderDetail();
  else if (state.view === 'editor') renderEditor();
  else if (state.view === 'run') renderRun();
  else renderLibrary();
}

function loadingMarkup() {
  return `<div class="proc-loading">
    <div class="proc-skeleton proc-skeleton-title"></div>
    <div class="proc-skeleton proc-skeleton-line"></div>
    <div class="proc-skeleton-grid"><div class="proc-skeleton-card"></div><div class="proc-skeleton-card"></div><div class="proc-skeleton-card"></div></div>
  </div>`;
}

function showFatal(error) {
  if (!root) return;
  root.innerHTML = `<div class="proc-fatal">
    <div class="proc-fatal-icon">${icon('alert', 26)}</div>
    <h2>事项库没有加载出来</h2>
    <p>${esc(error?.message || '请稍后重试。')}</p>
    <button type="button" class="proc-btn primary" data-proc-action="retry">重新加载</button>
  </div>`;
}

function filteredGuides() {
  const query = state.query.trim().toLowerCase();
  const filterIds = state.filter === 'all' ? null : descendantIds(state.filter);
  return state.guides.filter((guide) => {
    if (filterIds && !filterIds.has(Number(guide.category_id))) return false;
    if (!query) return true;
    return `${guide.title} ${guide.summary} ${guide.category_name}`.toLowerCase().includes(query);
  });
}

function renderLibrary() {
  const filtered = filteredGuides();
  const actions = `<button type="button" class="proc-btn ghost" data-proc-action="open-runs">${icon('history', 16)} 办理记录</button>
          <button type="button" class="proc-btn primary" data-proc-action="new-guide">${icon('plus', 16)} 新增事项</button>`;
  const heading = ctx?.mode === 'detail'
    ? `<div class="proc-library-actions">${actions}</div>`
    : `<header class="proc-head">
        <div class="proc-head-copy">
          <h1>${esc(MODULE_NAME)}</h1>
          <p>先把流程整理清楚，真到办理那天就照着清单走。每次保存都会留一个版本。</p>
        </div>
        <div class="proc-head-actions">${actions}</div>
      </header>`;
  root.innerHTML = `
    <div class="proc-shell">
      ${heading}

      <div class="proc-statline">
        ${statBlock(state.stats.guides || 0, '个事项')}
        ${statBlock(state.categories.length, '个分类')}
        ${statBlock(state.stats.active_runs || 0, '次办理中')}
        ${statBlock(state.stats.completed_runs || 0, '次已完成')}
      </div>

      <div class="proc-layout">
        <aside class="proc-side">
          <label class="proc-search">
            ${icon('search', 17)}
            <input type="search" data-proc-search value="${esc(state.query)}" placeholder="搜索事项、材料或分类" autocomplete="off">
          </label>
          <div class="proc-side-label">分类</div>
          <nav class="proc-cats" aria-label="事项分类">
            <button type="button" class="proc-cat is-root is-all ${state.filter === 'all' ? 'active' : ''}" data-category-filter="all">
              <span class="proc-cat-label">全部事项</span><b>${state.guides.length}</b>
            </button>
            ${orderedCategories().map((category) => `
              <button type="button" class="proc-cat ${category.depth > 0 ? 'is-child' : 'is-root'} ${Number(state.filter) === Number(category.id) ? 'active' : ''}" data-category-filter="${category.id}" style="--cat-depth:${category.depth}" title="${esc(categoryFullName(category.id))}">
                <span class="proc-cat-label">${category.depth > 0 ? '<i class="proc-cat-twig" aria-hidden="true"></i>' : ''}${esc(category.name)}</span><b>${subtreeCount(category.id)}</b>
              </button>`).join('')}
          </nav>
          <button type="button" class="proc-side-manage" data-proc-action="manage-categories">${icon('edit', 15)} 管理分类</button>
        </aside>

        <main class="proc-main">
          <div class="proc-list-head">
            <div>
              <h2 data-proc-list-title>${state.filter === 'all' ? '全部事项' : esc(categoryFullName(state.filter))}</h2>
              <p data-proc-list-count>${listCountText(filtered.length)}</p>
            </div>
            ${state.guides.length ? `<button type="button" class="proc-text-btn" data-proc-action="new-guide">${icon('plus', 15)} 新增</button>` : ''}
          </div>
          <div data-proc-list>${guideListMarkup(filtered)}</div>
        </main>
      </div>
    </div>`;
}

function statBlock(value, label) {
  return `<div class="proc-stat"><strong>${value}</strong><span>${esc(label)}</span></div>`;
}

function listCountText(count) {
  return count ? `共 ${count} 个事项` : '还没有事项';
}

function guideListMarkup(guides) {
  if (!guides.length) {
    if (state.guides.length) {
      return `<div class="proc-empty">
        <div class="proc-empty-icon">${icon('search', 28)}</div>
        <h3>没有匹配的事项</h3>
        <p>换个关键词，或者切回全部事项。</p>
        <button type="button" class="proc-btn ghost" data-proc-action="clear-filter">清除筛选</button>
      </div>`;
    }
    return `<div class="proc-empty proc-empty-first">
      <div class="proc-empty-icon">${icon('file', 30)}</div>
      <h3>先放一份能照着做的流程</h3>
      <p>把办理步骤、材料和提醒整理清楚，真到办理那天就照着清单走。</p>
      <div class="proc-empty-actions">
        <button type="button" class="proc-btn primary" data-proc-action="new-guide">${icon('plus', 16)} 新增事项</button>
      </div>
    </div>`;
  }
  return `<div class="proc-grid">${guides.map(guideCardMarkup).join('')}</div>`;
}

function guideCardMarkup(guide) {
  return `<button type="button" class="proc-guide-card" data-guide-id="${guide.id}">
    <div class="proc-guide-top">
      <span class="proc-chip">${esc(guide.category_name)}</span>
      <span class="proc-version">v${guide.current_version_no}</span>
    </div>
    <h3>${esc(guide.title)}</h3>
    <p>${esc(guide.summary || '还没有写一句话说明。')}</p>
    <div class="proc-guide-meta">
      <span>${icon('file', 14)} ${guide.step_count} 步</span>
      <span>${icon('image', 14)} ${guide.attachment_count} 图</span>
      <span class="proc-guide-date">${fmtDate(guide.updated_at)} 更新</span>
    </div>
  </button>`;
}

function renderList() {
  const list = root.querySelector('[data-proc-list]');
  if (!list) return;
  const filtered = filteredGuides();
  list.innerHTML = guideListMarkup(filtered);
  const count = root.querySelector('[data-proc-list-count]');
  if (count) count.textContent = listCountText(filtered.length);
  const title = root.querySelector('[data-proc-list-title]');
  if (title) title.textContent = state.filter === 'all' ? '全部事项' : categoryFullName(state.filter);
}

/* ---------- detail ---------- */

async function openGuide(id) {
  root.innerHTML = loadingMarkup();
  try {
    state.detail = await api(`/api/procedures/${encodeURIComponent(id)}`);
    state.view = 'detail';
    renderDetail();
  } catch (error) {
    toast(error.message, 'error');
    await loadLibrary();
  }
}

function renderDetail() {
  const detail = state.detail;
  if (!detail?.guide) {
    state.view = 'library';
    renderLibrary();
    return;
  }
  const guide = detail.guide;
  const current = detail.current || { steps: [], attachments: [] };
  const attachments = current.attachments || [];
  const activeRun = detail.active_run;
  const guideShots = attachments.filter((item) => !item.step_id);
  const totalMinutes = (current.steps || []).reduce((sum, step) => sum + (Number(step.duration_minutes) || 0), 0);
  root.innerHTML = `
    <div class="proc-detail-page">
      <div class="proc-detail-top">
        <button type="button" class="proc-back" data-proc-action="back-library">${icon('back', 16)} 全部事项</button>
        <div class="proc-detail-actions">
          <button type="button" class="proc-btn ghost small" data-proc-action="open-versions">${icon('history', 15)} 版本记录</button>
          <button type="button" class="proc-btn ghost small" data-proc-action="edit-guide">${icon('edit', 15)} 编辑</button>
          ${activeRun
            ? `<button type="button" class="proc-btn primary small" data-proc-action="continue-run">${icon('play', 15)} 继续办理 ${activeRun.done_steps}/${activeRun.total_steps}</button>`
            : `<button type="button" class="proc-btn primary small" data-proc-action="start-run">${icon('play', 15)} 开始办理</button>`}
        </div>
      </div>

      <section class="proc-hero">
        <div class="proc-hero-main">
          <div class="proc-hero-top">
            <span class="proc-chip">${esc(guide.category_name)}</span>
            <span class="proc-version">第 ${guide.current_version_no} 版</span>
            ${activeRun ? `<span class="proc-status-dot">办理中</span>` : ''}
          </div>
          <h1>${esc(guide.title)}</h1>
          <p class="proc-hero-summary">${esc(current.summary || guide.summary || '还没有写一句话说明。')}</p>
          <div class="proc-hero-meta">
            <span>${icon('file', 15)} ${current.steps.length} 个步骤</span>
            <span>${icon('clock', 15)} 约 ${formatMinutes(totalMinutes)}</span>
            <span>${icon('image', 15)} ${attachments.length} 张附件</span>
            <span>${fmtDate(guide.updated_at, true)} 更新</span>
          </div>
        </div>
        ${activeRun ? `<div class="proc-hero-run">
          <div class="proc-progress-ring" style="--proc-progress:${activeRun.progress}%">
            <strong>${activeRun.progress}%</strong><span>完成</span>
          </div>
          <small>上次停在：${fmtDate(activeRun.updated_at, true)}</small>
        </div>` : ''}
      </section>

      ${aggregateHasMaterials(current.steps) ? `<section class="proc-overall-materials">
        <div class="proc-section-head"><h2>${icon('checkCircle', 16)} 总体备齐 · 出发前核对</h2><span>已自动汇总各步材料并去重，按双方分好</span></div>
        ${materialsGroupsMarkup(current.steps, partyLabels(current), { check: true })}
      </section>` : ''}

      <div class="proc-detail-grid">
        <main class="proc-steps">
          <div class="proc-section-head">
            <h2>办理步骤</h2>
            <span>照顺序做，不赶时间</span>
          </div>
          ${current.steps.length ? current.steps.map((step, index) => stepMarkup(step, index, attachments)).join('') : `<div class="proc-empty">还没有步骤，点右上角编辑补上。</div>`}
        </main>

        <aside class="proc-aside">
          ${activeRun ? `<section class="proc-aside-card proc-aside-run">
            <div class="proc-aside-run-head"><span>本次办理</span><b>${activeRun.done_steps}/${activeRun.total_steps}</b></div>
            <div class="proc-progress"><i style="width:${activeRun.progress}%"></i></div>
            <p>当前版本：第 ${activeRun.version_no} 版<br>开始于 ${fmtDate(activeRun.started_at, true)}</p>
            <button type="button" class="proc-btn primary wide" data-proc-action="continue-run">${icon('play', 15)} 继续办理</button>
          </section>` : `<section class="proc-aside-card proc-aside-start">
            <h3>准备开始？</h3>
            <p>勾选步骤、写办理备注；流程以后改了，这次记录仍会保留现在这一版。</p>
            <button type="button" class="proc-btn primary wide" data-proc-action="start-run">${icon('play', 15)} 开始办理</button>
          </section>`}

          ${guideShots.length ? `<section class="proc-aside-card">
            <h3>整体参考图</h3>
            <div class="proc-shot-grid proc-shot-grid-aside">${guideShots.map(shotMarkup).join('')}</div>
          </section>` : ''}

          <section class="proc-aside-card">
            <h3>官方来源</h3>
            ${guide.source_url ? `<a class="proc-source-link" href="${esc(guide.source_url)}" target="_blank" rel="noopener noreferrer">${icon('link', 15)} 打开官方说明</a>` : `<p class="proc-muted">还没有填官方来源。</p>`}
            <p class="proc-muted">办理前以官方最新要求为准。</p>
          </section>

          <section class="proc-aside-card">
            <div class="proc-aside-title-row"><h3>最近办理</h3><button type="button" class="proc-text-btn" data-proc-action="open-runs">全部</button></div>
            ${(detail.runs || []).length ? `<div class="proc-run-list">${detail.runs.slice(0, 5).map(runRowMarkup).join('')}</div>` : `<p class="proc-muted">还没有办理记录。</p>`}
          </section>
        </aside>
      </div>
    </div>`;
}

function formatMinutes(minutes) {
  if (!minutes) return '时间未填';
  if (minutes < 60) return `${minutes} 分钟`;
  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} 小时 ${rest} 分钟` : `${hours} 小时`;
}

function partyLabels(source) {
  return {
    a: (source && source.party_a) || '办理方',
    b: (source && source.party_b) || '需要办理方',
  };
}

function aggregateMaterials(steps) {
  const dedup = (arr) => {
    const seen = new Set(); const out = [];
    for (const s of arr) { const t = String(s ?? '').trim(); if (t && !seen.has(t)) { seen.add(t); out.push(t); } }
    return out;
  };
  const list = steps || [];
  return {
    general: dedup(list.flatMap((s) => s.materials || [])),
    a: dedup(list.flatMap((s) => s.materials_a || [])),
    b: dedup(list.flatMap((s) => s.materials_b || [])),
  };
}

function stepHasMaterials(step) {
  return Boolean(step.materials?.length || step.materials_a?.length || step.materials_b?.length);
}

function aggregateHasMaterials(steps) {
  const agg = aggregateMaterials(steps);
  return Boolean(agg.general.length || agg.a.length || agg.b.length);
}

function materialsGroupsMarkup(steps, labels, opts = {}) {
  const agg = aggregateMaterials(steps);
  const groups = [];
  if (agg.general.length) groups.push({ label: '通用（双方都要）', items: agg.general, kind: 'general' });
  if (agg.a.length) groups.push({ label: labels.a, items: agg.a, kind: 'a' });
  if (agg.b.length) groups.push({ label: labels.b, items: agg.b, kind: 'b' });
  if (!groups.length) return '';
  const check = opts.check ? `<span class="proc-mat-check">${icon('check', 13)}</span>` : '';
  return `<div class="proc-mat-groups">
    ${groups.map((g) => `<section class="proc-mat-group is-${g.kind}">
      <h4>${esc(g.label)}</h4>
      <ul>${g.items.map((item) => `<li>${check}${esc(item)}</li>`).join('')}</ul>
    </section>`).join('')}
  </div>`;
}

function stepMarkup(step, index, attachments) {
  const shots = (attachments || []).filter((item) => item.step_id === step.id);
  return `<article class="proc-step">
    <div class="proc-step-rail"><span>${String(index + 1).padStart(2, '0')}</span><i></i></div>
    <div class="proc-step-card">
      <div class="proc-step-head">
        <h3>${esc(step.title)}</h3>
        ${step.duration_minutes ? `<span class="proc-duration">${icon('clock', 14)} ${formatMinutes(step.duration_minutes)}</span>` : ''}
      </div>
      ${step.description ? `<p class="proc-step-desc">${esc(step.description)}</p>` : ''}
      ${stepHasMaterials(step) ? `<div class="proc-info-block">
        <strong>${icon('checkCircle', 15)} 准备材料</strong>
        ${materialsGroupsMarkup([step], partyLabels(state.detail?.current))}
      </div>` : ''}
      ${step.tips?.length ? `<div class="proc-tip-block">
        <strong>${icon('alert', 15)} 提醒</strong>
        <ul>${step.tips.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
      </div>` : ''}
      ${shots.length ? `<div class="proc-shot-grid">${shots.map(shotMarkup).join('')}</div>` : ''}
      ${(step.branches || []).length ? `<div class="proc-branch-preview">
        <strong>${icon('link', 14)} 遇到不同情况</strong>
        <div>${(step.branches || []).map((branch) => `<span class="proc-branch-chip">${esc(branch.label)}${branch.hint ? ` · ${esc(branch.hint)}` : ''} <b>→ ${esc(branchTargetTitle(branch.target_id, attachments))}</b></span>`).join('')}</div>
      </div>` : ''}
    </div>
  </article>`;
}

function branchTargetTitle(stepId, attachments) {
  const steps = state.detail?.current?.steps || [];
  return steps.find((step) => step.id === stepId)?.title || '未连接步骤';
}

function shotMarkup(shot) {
  return `<figure class="proc-shot">
    <button type="button" class="proc-shot-btn" data-image-url="${esc(shot.url)}" data-image-caption="${esc(shot.caption || '')}" aria-label="查看附件大图">
      <img src="${esc(shot.url)}" alt="${esc(shot.caption || '办理附件')}" loading="lazy" referrerpolicy="no-referrer">
      <span class="proc-shot-fallback">${icon('image', 22)} 图片无法加载<br><small>点此打开原图</small></span>
    </button>
    ${shot.caption ? `<figcaption>${esc(shot.caption)}</figcaption>` : ''}
  </figure>`;
}

function runRowMarkup(run) {
  return `<button type="button" class="proc-run-row" data-run-record="${run.id}">
    <span class="proc-run-dot ${esc(run.status)}"></span>
    <span class="proc-run-row-main">
      <b>${esc(statusLabel(run.status))}</b>
      <small>第 ${run.version_no} 版 · ${fmtDate(run.started_at, true)}</small>
    </span>
    <span class="proc-run-row-progress">${run.done_steps}/${run.total_steps}</span>
  </button>`;
}

/* ---------- create / edit ---------- */

function startNewGuide() {
  const preferred = state.filter !== 'all' ? Number(state.filter) : null;
  const category = state.categories.find((item) => Number(item.id) === preferred) || state.categories[0];
  state.draft = {
    id: null,
    category_id: category?.id || '',
    title: '',
    summary: '',
    source_url: '',
    party_a: '办理方',
    party_b: '需要办理方',
    steps: [newStep()],
    attachments: [],
    base_version: null,
    change_note: '初稿',
    isNew: true,
  };
  state.view = 'editor';
  renderEditor();
  root.querySelector('[data-draft-field="title"]')?.focus();
}

function startEditGuide() {
  if (!state.detail?.guide || !state.detail?.current) return;
  const guide = state.detail.guide;
  const current = state.detail.current;
  state.draft = {
    id: guide.id,
    category_id: guide.category_id,
    title: current.title,
    summary: current.summary,
    source_url: current.source_url,
    party_a: current.party_a || '办理方',
    party_b: current.party_b || '需要办理方',
    steps: clone(current.steps || []),
    attachments: clone(current.attachments || []),
    base_version: guide.current_version_no,
    change_note: '',
    isNew: false,
  };
  state.view = 'editor';
  renderEditor();
}

function renderEditor() {
  const draft = state.draft;
  if (!draft) {
    state.view = 'library';
    renderLibrary();
    return;
  }
  root.innerHTML = `
    <form class="proc-editor" data-edit-form autocomplete="off">
      <div class="proc-detail-top">
        <button type="button" class="proc-back" data-proc-action="cancel-edit">${icon('back', 16)} ${draft.isNew ? '全部事项' : '返回事项'}</button>
        <div class="proc-detail-actions">
          <span class="proc-save-status" data-edit-status></span>
          <button type="submit" class="proc-btn primary" data-save-draft>${icon('check', 16)} 保存并发布</button>
        </div>
      </div>

      <header class="proc-editor-head">
        <span class="proc-eyebrow">${draft.isNew ? '新增事项' : `编辑第 ${draft.base_version + 1} 版`}</span>
        <h1>${draft.isNew ? '把这件事写清楚' : '改完保存，会生成新版本'}</h1>
        <p>${draft.isNew ? '先写事项和步骤，材料与提醒可以留空。' : '旧版本会保留，正在办理的记录仍引用旧版本。'}</p>
      </header>

      <section class="proc-form-card">
        <div class="proc-form-grid">
          <label class="proc-field">
            <span>事项名称</span>
            <input type="text" data-draft-field="title" value="${esc(draft.title)}" maxlength="80" placeholder="例如：社保卡首次申领" required>
          </label>
          <label class="proc-field">
            <span>分类</span>
            <select data-draft-field="category_id" required>
              <option value="">选择分类</option>
              ${orderedCategories().map((category) => `<option value="${category.id}" ${Number(draft.category_id) === Number(category.id) ? 'selected' : ''}>${esc('\u3000'.repeat(category.depth) + categoryFullName(category.id))}</option>`).join('')}
            </select>
          </label>
        </div>
        <label class="proc-field">
          <span>一句话说明</span>
          <textarea data-draft-field="summary" rows="2" maxlength="1000" placeholder="谁、带什么、去哪里、大概多久">${esc(draft.summary)}</textarea>
        </label>
        <label class="proc-field">
          <span>官方来源 <small>选填，只支持 https</small></span>
          <input type="url" data-draft-field="source_url" value="${esc(draft.source_url)}" maxlength="2048" placeholder="https://…">
        </label>
        <div class="proc-form-grid proc-party-labels">
          <label class="proc-field">
            <span>材料归属 · 甲方名称</span>
            <input type="text" data-draft-field="party_a" value="${esc(draft.party_a || '办理方')}" maxlength="24" placeholder="办理方">
          </label>
          <label class="proc-field">
            <span>材料归属 · 乙方名称</span>
            <input type="text" data-draft-field="party_b" value="${esc(draft.party_b || '需要办理方')}" maxlength="24" placeholder="需要办理方">
          </label>
        </div>
        <p class="proc-party-hint">${icon('spark', 13)} 办理是双方的事：每一步可分别填两方各自要准备的材料；开始办理时会自动汇总成「总体备齐」清单。</p>
      </section>

      <div class="proc-editor-section-head">
        <div><h2>办理步骤</h2><p>每一步都能单独列材料、提醒和参考图。</p></div>
        <span class="proc-version">共 ${draft.steps.length} 步</span>
      </div>
      <div class="proc-edit-steps" data-edit-steps>
        ${draft.steps.map((step, index) => editStepMarkup(step, index, draft)).join('')}
      </div>
      <button type="button" class="proc-add-step" data-proc-action="add-step">${icon('plus', 17)} 添加一个步骤</button>

      <section class="proc-form-card proc-form-card-attachments">
        <div class="proc-form-card-head">
          <div><h2>整体参考图</h2><p>不绑定某一步的示意图、材料清单照片放这里。</p></div>
          <button type="button" class="proc-btn ghost small" data-proc-action="add-attachment" data-step-id="">${icon('plus', 14)} 添加图片</button>
        </div>
        ${draftAttachmentsMarkup(draft, '') || `<p class="proc-muted">还没有整体参考图。</p>`}
      </section>

      <section class="proc-form-card proc-form-card-note">
        <label class="proc-field">
          <span>这次改了什么 <small>选填，写进版本记录</small></span>
          <input type="text" data-draft-field="change_note" value="${esc(draft.change_note)}" maxlength="200" placeholder="例如：补充居住证材料">
        </label>
        <p class="proc-save-note">保存后会生成第 ${draft.isNew ? 1 : draft.base_version + 1} 版，旧版本和办理记录都会保留。</p>
      </section>

      ${draft.isNew ? '' : `<section class="proc-danger-zone">
        <div><h3>删除这个事项</h3><p>事项会从列表移除，已有办理记录仍可从后台数据中保留。</p></div>
        <button type="button" class="proc-btn danger small" data-proc-action="delete-guide">${icon('trash', 15)} 删除事项</button>
      </section>`}
    </form>`;
}

function editStepMarkup(step, index, draft) {
  const shots = (draft.attachments || []).filter((item) => item.step_id === step.id);
  return `<section class="proc-edit-step" data-edit-step data-step-id="${esc(step.id)}">
    <header class="proc-edit-step-head">
      <div><span class="proc-step-index">${String(index + 1).padStart(2, '0')}</span><strong>步骤 ${index + 1}</strong></div>
      <div class="proc-step-tools">
        <button type="button" class="proc-icon-btn" data-proc-action="move-step" data-direction="-1" ${index === 0 ? 'disabled' : ''} aria-label="上移步骤">${icon('up', 15)}</button>
        <button type="button" class="proc-icon-btn" data-proc-action="move-step" data-direction="1" ${index === draft.steps.length - 1 ? 'disabled' : ''} aria-label="下移步骤">${icon('down', 15)}</button>
        <button type="button" class="proc-icon-btn danger" data-proc-action="remove-step" aria-label="删除步骤" ${draft.steps.length <= 1 ? 'disabled' : ''}>${icon('trash', 15)}</button>
      </div>
    </header>
    <label class="proc-field">
      <span>步骤标题</span>
      <input type="text" data-field="title" value="${esc(step.title)}" maxlength="120" placeholder="例如：到窗口提交材料" required>
    </label>
    <label class="proc-field">
      <span>具体做什么</span>
      <textarea data-field="description" rows="3" maxlength="4000" placeholder="写清楚地点、窗口、动作和要核对的东西">${esc(step.description)}</textarea>
    </label>
    <div class="proc-form-grid">
      <label class="proc-field">
        <span>通用材料 <small>双方都要，每行一项，选填</small></span>
        <textarea data-field="materials" rows="2" placeholder="身份证&#10;户口簿">${esc((step.materials || []).join('\n'))}</textarea>
      </label>
      <label class="proc-field">
        <span>提醒 <small>每行一项</small></span>
        <textarea data-field="tips" rows="2" placeholder="提前预约&#10;不要穿浅色上衣">${esc((step.tips || []).join('\n'))}</textarea>
      </label>
    </div>
    <div class="proc-form-grid proc-party-materials">
      <label class="proc-field">
        <span>${esc(draft.party_a || '办理方')} · 需准备 <small>每行一项</small></span>
        <textarea data-field="materials_a" rows="3" placeholder="例如：申请表&#10;盖章文件">${esc((step.materials_a || []).join('\n'))}</textarea>
      </label>
      <label class="proc-field">
        <span>${esc(draft.party_b || '需要办理方')} · 需准备 <small>每行一项</small></span>
        <textarea data-field="materials_b" rows="3" placeholder="例如：身份证&#10;房产证">${esc((step.materials_b || []).join('\n'))}</textarea>
      </label>
    </div>
    <div class="proc-form-grid proc-form-grid-narrow">
      <label class="proc-field">
        <span>预计用时（分钟）</span>
        <input type="number" data-field="duration_minutes" value="${Number(step.duration_minutes) || 0}" min="0" max="10080" step="5">
      </label>
      <div class="proc-field proc-field-attach">
        <span>这一步的参考图</span>
        <button type="button" class="proc-btn ghost small" data-proc-action="add-attachment" data-step-id="${esc(step.id)}">${icon('plus', 14)} 添加图片</button>
      </div>
    </div>
    ${draftAttachmentsMarkup(draft, step.id)}
    <div class="proc-flow-editor">
      <div class="proc-flow-editor-head">
        <div><strong>${icon('link', 15)} 分支与下一步</strong><span>遇到不同情况时，让这一步跳到对应节点；后面的公共步骤不用重复做。</span></div>
        <div class="proc-flow-actions">
          <button type="button" class="proc-btn ghost small" data-proc-action="add-branch" data-step-id="${esc(step.id)}">${icon('plus', 14)} 连接分支</button>
          <button type="button" class="proc-btn ghost small" data-proc-action="add-branch-step" data-step-id="${esc(step.id)}">${icon('spark', 14)} 新建分支步骤</button>
        </div>
      </div>
      <label class="proc-field proc-flow-next">
        <span>默认下一步 <small>不选则按列表顺序</small></span>
        <select data-field="next_id">
          <option value="">按顺序：${esc(draft.steps[index + 1]?.title || '结束本次办理')}</option>
          ${stepOptionsMarkup(step.id, step.next_id || '', draft)}
        </select>
      </label>
      ${(step.branches || []).length ? `<div class="proc-branch-list">
        ${(step.branches || []).map((branch, branchIndex) => `<div class="proc-branch-row" data-branch-row data-branch-id="${esc(branch.id)}">
          <div class="proc-branch-number">${String(branchIndex + 1).padStart(2, '0')}</div>
          <label class="proc-field"><span>情况名称</span><input type="text" data-branch-field="label" value="${esc(branch.label)}" maxlength="80" placeholder="例如：一方是港澳台居民"></label>
          <label class="proc-field"><span>补充说明 <small>选填</small></span><input type="text" data-branch-field="hint" value="${esc(branch.hint || '')}" maxlength="300" placeholder="出现这个情况时怎么判断"></label>
          <label class="proc-field"><span>跳到</span><select data-branch-field="target_id">${stepOptionsMarkup(step.id, branch.target_id, draft)}</select></label>
          <button type="button" class="proc-icon-btn danger" data-proc-action="remove-branch" data-step-id="${esc(step.id)}" data-branch-id="${esc(branch.id)}" aria-label="删除这个分支">${icon('trash', 15)}</button>
        </div>`).join('')}
      </div>` : `<p class="proc-flow-empty">还没有分支。遇到“如果…就…”的情况时，加一个分支；以后在引导模式里点它就会跳到对应步骤。</p>`}
    </div>
  </section>`;
}

function draftAttachmentsMarkup(draft, stepId) {
  const rows = (draft.attachments || []).map((item, index) => ({ item, index })).filter(({ item }) => (item.step_id || '') === stepId);
  if (!rows.length) return '';
  return `<div class="proc-att-editor-list">
    ${rows.map(({ item, index }) => `<div class="proc-att-editor" data-attachment-row data-step-id="${esc(item.step_id || '')}" data-attachment-index="${index}">
      <div class="proc-att-thumb">${item.url ? `<img src="${esc(item.url)}" alt="" loading="lazy" referrerpolicy="no-referrer">` : icon('image', 20)}</div>
      <div class="proc-att-fields">
        <input type="url" data-att-field="url" value="${esc(item.url)}" maxlength="2048" placeholder="https:// 图片地址">
        <input type="text" data-att-field="caption" value="${esc(item.caption || '')}" maxlength="160" placeholder="图片说明（选填）">
      </div>
      <button type="button" class="proc-icon-btn danger" data-proc-action="remove-attachment" data-attachment-index="${index}" aria-label="移除这张图片">${icon('trash', 15)}</button>
    </div>`).join('')}
  </div>`;
}

function collectDraftFromDOM() {
  if (!state.draft || state.view !== 'editor') return;
  const draft = state.draft;
  for (const field of ['title', 'summary', 'source_url', 'change_note', 'party_a', 'party_b']) {
    const input = root.querySelector(`[data-draft-field="${field}"]`);
    if (input) draft[field] = input.value;
  }
  const category = root.querySelector('[data-draft-field="category_id"]');
  if (category) draft.category_id = category.value;
  const steps = [];
  const attachments = [];
  root.querySelectorAll('[data-edit-step]').forEach((section) => {
    const value = (name) => section.querySelector(`[data-field="${name}"]`)?.value || '';
    const branches = [];
    section.querySelectorAll('[data-branch-row]').forEach((row) => {
      const branchValue = (name) => row.querySelector(`[data-branch-field="${name}"]`)?.value || '';
      branches.push({
        id: row.dataset.branchId,
        label: branchValue('label').trim(),
        hint: branchValue('hint').trim(),
        target_id: branchValue('target_id'),
      });
    });
    steps.push({
      id: section.dataset.stepId,
      title: value('title').trim(),
      description: value('description').trim(),
      materials: splitLines(value('materials')),
      materials_a: splitLines(value('materials_a')),
      materials_b: splitLines(value('materials_b')),
      tips: splitLines(value('tips')),
      duration_minutes: Number(value('duration_minutes')) || 0,
      next_id: value('next_id'),
      branches,
    });
  });
  root.querySelectorAll('[data-attachment-row]').forEach((row) => {
    attachments.push({
      step_id: row.dataset.stepId || '',
      url: row.querySelector('[data-att-field="url"]')?.value.trim() || '',
      caption: row.querySelector('[data-att-field="caption"]')?.value.trim() || '',
    });
  });
  draft.steps = steps;
  draft.attachments = attachments.filter((item) => item.url || item.caption);
}

function splitLines(value) {
  return String(value || '').split(/\r?\n/).map((item) => item.trim()).filter(Boolean);
}

function renderEditorWithDraft() {
  collectDraftFromDOM();
  renderEditor();
}

async function saveDraft() {
  collectDraftFromDOM();
  const draft = state.draft;
  const status = root.querySelector('[data-edit-status]');
  const fail = (message) => {
    if (status) { status.textContent = message; status.dataset.kind = 'error'; }
    toast(message, 'error');
    return false;
  };
  if (!draft.title.trim()) return fail('先填事项名称。');
  if (!draft.category_id) return fail('先选一个分类。');
  if (!draft.steps.length) return fail('至少保留一个步骤。');
  for (const [index, step] of draft.steps.entries()) {
    if (!step.title.trim()) return fail(`第 ${index + 1} 步还没有标题。`);
    for (const [branchIndex, branch] of (step.branches || []).entries()) {
      if (!branch.label.trim()) return fail(`第 ${index + 1} 步的第 ${branchIndex + 1} 个分支还没有情况名称。`);
      if (!branch.target_id) return fail(`第 ${index + 1} 步的第 ${branchIndex + 1} 个分支还没有选择去向。`);
    }
  }
  if (draft.source_url && !isValidHttps(draft.source_url)) return fail('官方来源只支持 https 地址。');
  for (const attachment of draft.attachments) {
    if (attachment.url && !isValidHttps(attachment.url)) return fail('图片地址只支持 https 链接。');
  }
  const payload = {
    category_id: Number(draft.category_id),
    title: draft.title.trim(),
    summary: draft.summary.trim(),
    source_url: draft.source_url.trim(),
    party_a: (draft.party_a || '办理方').trim(),
    party_b: (draft.party_b || '需要办理方').trim(),
    steps: draft.steps.map((step) => ({
      id: step.id,
      title: step.title.trim(),
      description: step.description.trim(),
      materials: step.materials,
      materials_a: step.materials_a || [],
      materials_b: step.materials_b || [],
      tips: step.tips,
      duration_minutes: Number(step.duration_minutes) || 0,
      next_id: step.next_id || '',
      branches: (step.branches || []).map((branch) => ({
        id: branch.id,
        label: branch.label,
        hint: branch.hint || '',
        target_id: branch.target_id,
      })),
    })),
    attachments: draft.attachments.filter((item) => item.url).map((item) => ({
      step_id: item.step_id || '',
      url: item.url.trim(),
      caption: item.caption || '',
    })),
    change_note: draft.change_note.trim(),
  };
  const button = root.querySelector('[data-save-draft]');
  if (button) button.disabled = true;
  if (status) { status.textContent = '正在保存…'; status.dataset.kind = ''; }
  try {
    const data = draft.isNew
      ? await api('/api/procedures', { method: 'POST', body: JSON.stringify(payload) })
      : await api(`/api/procedures/${draft.id}`, { method: 'PUT', body: JSON.stringify({ ...payload, base_version: draft.base_version }) });
    state.detail = data;
    state.view = 'detail';
    renderDetail();
    toast(`已保存第 ${data.guide.current_version_no} 版`, 'success');
  } catch (error) {
    if (button) button.disabled = false;
    if (status) { status.textContent = error.message; status.dataset.kind = 'error'; }
    toast(error.message, 'error');
  }
}

async function deleteGuide() {
  const draft = state.draft;
  if (!draft || draft.isNew) return;
  const yes = await confirmDialog('删除这个事项？事项会从列表移除，已有办理记录仍保留在数据库里。', '删除', true);
  if (!yes) return;
  try {
    await api(`/api/procedures/${draft.id}`, { method: 'DELETE' });
    state.detail = null;
    state.view = 'library';
    await loadLibrary();
    toast('事项已删除', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ---------- run ---------- */

async function startRun() {
  if (!state.detail?.guide) return;
  try {
    const data = await api(`/api/procedures/${state.detail.guide.id}/runs`, { method: 'POST', body: '{}' });
    state.run = data.run;
    state.view = 'run';
    state.runMode = 'wizard';
    initWizard();
    initWizardPath();
    state.wizardOverview = !data.existing;
    renderRun();
    if (data.existing) toast('继续上次没办完的记录', 'success');
  } catch (error) {
    toast(error.message, 'error');
  }
}

async function continueRun() {
  const active = state.detail?.active_run;
  if (active) {
    await openRunRecord(active.id, true);
    return;
  }
  await startRun();
}

async function openRunRecord(id, resume = false) {
  try {
    const data = await api(`/api/procedure-runs/${encodeURIComponent(id)}`);
    const run = data.run;
    if (resume && run.status === 'active') {
      if (!state.detail || Number(state.detail.guide.id) !== Number(run.guide_id)) {
        state.detail = await api(`/api/procedures/${run.guide_id}`);
      }
      closeModal();
      state.run = run;
      state.view = 'run';
      state.runMode = 'wizard';
      initWizard();
      renderRun();
      return;
    }
    showRunRecord(run);
    return run;
  } catch (error) {
    toast(error.message, 'error');
  }
}

function initWizard() {
  const run = state.run;
  state.wizardBusy = false;
  state.wizardFinished = false;
  state.wizardChoice = null;
  state.wizardOverview = false;
  const steps = run?.version?.steps || [];
  if (!steps.length) { state.wizardStepId = null; state.wizardTrail = []; return; }
  const known = new Set(steps.map((step) => step.id));
  const path = (run.path || []).filter((id) => known.has(id));
  if (path.length) {
    state.wizardStepId = path[path.length - 1];
    state.wizardTrail = path.slice(0, -1);
    return;
  }
  const states = new Map((run.steps || []).map((item) => [item.step_id, item]));
  const firstUndone = steps.find((step) => !states.get(step.id)?.done) || steps[0];
  state.wizardStepId = firstUndone.id;
  state.wizardTrail = [];
}

function currentWizardStep() {
  const steps = state.run?.version?.steps || [];
  return steps.find((step) => step.id === state.wizardStepId) || null;
}

function wizardDefaultTarget(step) {
  const steps = state.run?.version?.steps || [];
  if (!step) return null;
  if (step.next_id && steps.some((item) => item.id === step.next_id)) return step.next_id;
  const index = steps.findIndex((item) => item.id === step.id);
  return steps[index + 1]?.id || null;
}

function wizardPathWithCurrent(extraId = null) {
  const run = state.run;
  const known = new Set((run?.version?.steps || []).map((step) => step.id));
  let path = (run?.path || []).filter((id) => known.has(id));
  if (state.wizardStepId && known.has(state.wizardStepId) && !path.includes(state.wizardStepId)) path.push(state.wizardStepId);
  if (extraId && known.has(extraId)) {
    const existing = path.indexOf(extraId);
    if (existing >= 0) {
      path = path.slice(0, existing + 1);
    } else {
      const current = path.indexOf(state.wizardStepId);
      if (current >= 0) path = path.slice(0, current + 1);
      path.push(extraId);
    }
  }
  return path;
}

function wizardStepIndex(stepId) {
  return (state.run?.version?.steps || []).findIndex((step) => step.id === stepId);
}

function wizardTargetLabel(stepId) {
  const steps = state.run?.version?.steps || [];
  const step = steps.find((item) => item.id === stepId);
  if (!step) return '结束本次办理';
  return `${String(steps.indexOf(step) + 1).padStart(2, '0')} · ${step.title}`;
}

function initWizardPath() {
  if (!state.run?.id || state.run.status !== 'active') return;
  if ((state.run.path || []).length) return;
  if (!state.wizardStepId) return;
  const path = [state.wizardStepId];
  queueRunSave({ path });
}

async function advanceWizard(targetId, noteOverride) {
  const step = currentWizardStep();
  if (!step || state.wizardBusy) return;
  const note = noteOverride !== undefined ? noteOverride : (root.querySelector('[data-run-note]')?.value || '');
  state.wizardChoice = null;
  const path = wizardPathWithCurrent(targetId);
  const button = root.querySelector('[data-wizard-next]');
  if (button) button.disabled = true;
  state.wizardBusy = true;
  try {
    await state.runSaveChain.catch(() => {});
    const data = await api(`/api/procedure-runs/${state.run.id}`, {
      method: 'PUT',
      body: JSON.stringify({
        path,
        steps: [{ step_id: step.id, done: true, note }],
      }),
    });
    state.run = data.run;
    state.wizardTrail = targetId ? path.slice(0, -1) : path;
    state.wizardStepId = targetId || null;
    state.wizardFinished = !targetId;
    state.wizardBusy = false;
    renderRun();
  } catch (error) {
    state.wizardBusy = false;
    if (button) button.disabled = false;
    toast(error.message, 'error');
  }
}

function wizardBack() {
  if (!state.wizardTrail.length) return;
  const trail = [...state.wizardTrail];
  const previous = trail.pop();
  state.wizardTrail = trail;
  state.wizardStepId = previous;
  state.wizardFinished = false;
  renderRun();
}

function renderWizardOverview() {
  const run = state.run;
  const version = run.version;
  const steps = version.steps || [];
  const labels = partyLabels(version);
  const totalMinutes = steps.reduce((sum, item) => sum + (Number(item.duration_minutes) || 0), 0);
  root.innerHTML = `
    <div class="proc-run-page proc-wizard-page">
      <div class="proc-detail-top">
        <button type="button" class="proc-back" data-proc-action="back-detail">${icon('back', 16)} ${esc(run.title)}</button>
        <div class="proc-detail-actions">
          <div class="proc-mode-switch" role="tablist" aria-label="办理视图">
            <button type="button" class="active" data-run-mode="wizard">逐步引导</button>
            <button type="button" data-run-mode="list">清单</button>
          </div>
          <button type="button" class="proc-btn ghost small" data-proc-action="cancel-run">取消本次</button>
        </div>
      </div>
      <section class="proc-wizard-overview">
        <span class="proc-eyebrow">开始办理前</span>
        <h1>总体备齐 · 出发前核对</h1>
        <p class="proc-wizard-overview-sub">已把各步材料自动汇总去重、按双方分好。共 ${steps.length} 步 · 约 ${formatMinutes(totalMinutes)}。</p>
        ${aggregateHasMaterials(steps) ? materialsGroupsMarkup(steps, labels, { check: true }) : `<p class="proc-muted">这个事项还没有列材料，直接按步骤办理即可。</p>`}
        <div class="proc-wizard-overview-actions">
          <button type="button" class="proc-btn primary" data-wizard-begin>${icon('play', 16)} 开始逐步办理</button>
          <button type="button" class="proc-btn ghost" data-run-mode="list">查看清单</button>
        </div>
      </section>
    </div>`;
}

function renderWizardChoice(step) {
  const run = state.run;
  const normalTarget = wizardDefaultTarget(step);
  const branches = step.branches || [];
  root.innerHTML = `
    <div class="proc-run-page proc-wizard-page">
      <div class="proc-detail-top">
        <button type="button" class="proc-back" data-proc-action="back-detail">${icon('back', 16)} ${esc(run.title)}</button>
        <div class="proc-detail-actions">
          <span class="proc-save-status" data-run-save></span>
          <button type="button" class="proc-btn ghost small" data-proc-action="cancel-run">取消本次</button>
        </div>
      </div>
      <section class="proc-wizard-choice">
        <span class="proc-eyebrow">「${esc(step.title)}」已完成</span>
        <h1>接下来怎么走？</h1>
        <p class="proc-wizard-choice-sub">选择正常流程，或命中某种情况走分支流程。</p>
        <div class="proc-wizard-choice-grid">
          <button type="button" class="proc-wizard-choice-opt is-normal" data-wizard-choice="${esc(normalTarget || '')}">
            <span class="proc-wizard-choice-tag">${icon('checkCircle', 16)} 正常流程</span>
            <b>${normalTarget ? esc(wizardTargetLabel(normalTarget)) : '结束本次办理'}</b>
            <small>${normalTarget ? '没有特殊情况，继续默认下一步' : '这是最后一个节点'}</small>
          </button>
          ${branches.map((branch) => `<button type="button" class="proc-wizard-choice-opt is-branch" data-wizard-choice="${esc(branch.target_id)}">
            <span class="proc-wizard-choice-tag">${icon('link', 16)} 分支流程</span>
            <b>${esc(branch.label)}</b>
            <small>${branch.hint ? esc(branch.hint) + ' · ' : ''}→ ${esc(wizardTargetLabel(branch.target_id))}</small>
          </button>`).join('')}
        </div>
        <div class="proc-wizard-choice-actions">
          <button type="button" class="proc-btn ghost" data-wizard-choice-back>${icon('back', 15)} 返回修改本步</button>
          <button type="button" class="proc-btn ghost small" data-proc-action="wizard-add-branch">${icon('plus', 14)} 添加分支</button>
        </div>
      </section>
    </div>`;
}

function renderWizardComplete() {
  const run = state.run;
  const active = run.status === 'active';
  const steps = run.version?.steps || [];
  const path = run.path || [];
  const pathSteps = path.map((id) => steps.find((step) => step.id === id)).filter(Boolean);
  root.innerHTML = `
    <div class="proc-run-page proc-wizard-page">
      <div class="proc-detail-top">
        <button type="button" class="proc-back" data-proc-action="back-detail">${icon('back', 16)} ${esc(run.title)}</button>
        <div class="proc-detail-actions">
          <div class="proc-mode-switch" role="tablist" aria-label="办理视图">
            <button type="button" data-run-mode="wizard">逐步引导</button>
            <button type="button" class="active" data-run-mode="list">清单</button>
          </div>
          <span class="proc-save-status" data-run-save></span>
          ${active ? `<button type="button" class="proc-btn ghost small" data-proc-action="cancel-run">取消本次</button>` : ''}
        </div>
      </div>
      <section class="proc-wizard-complete">
        <div class="proc-wizard-complete-mark">${icon('checkCircle', 42)}</div>
        <span class="proc-eyebrow">路径已走完</span>
        <h1>${run.status === 'completed' ? '这次办理已经完成' : '所有步骤都走完了'}</h1>
        <p>本次沿着 ${pathSteps.length} 个节点办理，记录会固定保留第 ${run.version_no} 版的内容。</p>
        <div class="proc-wizard-path">
          ${pathSteps.map((step) => `<span class="proc-path-chip done">${icon('check', 13)} ${esc(step.title)}</span>`).join('')}
        </div>
        ${active ? `<label class="proc-field proc-wizard-final-note"><span>最后记一笔 <small>选填</small></span><textarea data-run-overall rows="3" maxlength="2000" placeholder="例如：窗口只收现金、下次要带复印件">${esc(run.note || '')}</textarea></label>
        <div class="proc-wizard-actions center">
          <button type="button" class="proc-btn ghost" data-run-mode="list">查看清单</button>
          <button type="button" class="proc-btn primary" data-proc-action="finish-run">${icon('checkCircle', 17)} 完成本次办理</button>
        </div>` : `<div class="proc-wizard-actions center">
          <button type="button" class="proc-btn primary" data-proc-action="back-detail">返回事项</button>
          <button type="button" class="proc-btn ghost" data-proc-action="open-runs">查看办理记录</button>
        </div>`}
      </section>
    </div>`;
}

function renderWizardRun() {
  const run = state.run;
  const step = currentWizardStep();
  if (!step) { renderWizardComplete(); return; }
  if (state.wizardChoice && state.wizardChoice.stepId === step.id) { renderWizardChoice(step); return; }
  const version = run.version;
  const active = run.status === 'active';
  if (!active) { state.runMode = 'list'; renderRun(); return; }
  const index = wizardStepIndex(step.id);
  const path = wizardPathWithCurrent();
  const states = new Map((run.steps || []).map((item) => [item.step_id, item]));
  const shots = (version.attachments || []).filter((item) => item.step_id === step.id);
  const stepState = states.get(step.id);
  const nextTarget = wizardDefaultTarget(step);
  const doneOnPath = path.filter((id) => states.get(id)?.done).length;
  const pathSteps = path.map((id) => version.steps.find((item) => item.id === id)).filter(Boolean);
  root.innerHTML = `
    <div class="proc-run-page proc-wizard-page">
      <div class="proc-detail-top">
        <button type="button" class="proc-back" data-proc-action="back-detail">${icon('back', 16)} ${esc(run.title)}</button>
        <div class="proc-detail-actions">
          <div class="proc-mode-switch" role="tablist" aria-label="办理视图">
            <button type="button" class="active" data-run-mode="wizard">逐步引导</button>
            <button type="button" data-run-mode="list">清单</button>
          </div>
          <span class="proc-save-status" data-run-save></span>
          <button type="button" class="proc-btn ghost small" data-proc-action="wizard-overview">${icon('checkCircle', 14)} 总体备齐</button>
          <button type="button" class="proc-btn ghost small" data-proc-action="cancel-run">取消本次</button>
        </div>
      </div>

      <div class="proc-wizard-rail">
        <div class="proc-wizard-rail-copy"><span>办理路径</span><b>已完成 ${doneOnPath} 步</b></div>
        <div class="proc-wizard-rail-line">
          ${pathSteps.map((item, i) => `<span class="proc-rail-node ${states.get(item.id)?.done ? 'done' : ''} ${item.id === step.id ? 'current' : ''}" ${item.id === step.id ? 'aria-current="step"' : ''} title="${esc(item.title)}">${states.get(item.id)?.done ? icon('check', 11) : String(i + 1).padStart(2, '0')}</span>`).join('')}
          <span class="proc-rail-node next">${nextTarget ? icon('arrow', 12) : icon('check', 12)}</span>
        </div>
      </div>

      <section class="proc-wizard-stage">
        <div class="proc-wizard-stepno"><span>STEP</span><b>${String(state.wizardTrail.length + 1).padStart(2, '0')}</b><i></i></div>
        <div class="proc-wizard-content">
          <div class="proc-wizard-title-row">
            <div>
              <span class="proc-eyebrow">${stepState?.done ? '这一步已完成，可回看或继续' : '当前步骤'}</span>
              <h1>${esc(step.title)}</h1>
            </div>
            <div class="proc-wizard-meta">
              <span>节点 ${String(index + 1).padStart(2, '0')}</span>
              ${step.duration_minutes ? `<span>${icon('clock', 14)} ${formatMinutes(step.duration_minutes)}</span>` : ''}
            </div>
          </div>
          ${step.description ? `<p class="proc-wizard-desc">${esc(step.description)}</p>` : ''}

          <div class="proc-wizard-columns">
            <div class="proc-wizard-main ${!stepHasMaterials(step) && !step.tips?.length && !shots.length ? 'is-empty' : ''}">
              ${stepHasMaterials(step) ? `<section class="proc-wizard-block materials">
                <div class="proc-wizard-block-head"><span class="proc-wizard-block-icon">${icon('checkCircle', 18)}</span><div><h3>先备齐这些</h3><p>缺一项就先别出门</p></div></div>
                ${materialsGroupsMarkup([step], partyLabels(version), { check: true })}
              </section>` : ''}
              ${step.tips?.length ? `<section class="proc-wizard-block tips">
                <div class="proc-wizard-block-head"><span class="proc-wizard-block-icon">${icon('alert', 18)}</span><div><h3>现场提醒</h3><p>容易白跑一趟的地方</p></div></div>
                <ul class="proc-wizard-tips">${step.tips.map((item) => `<li>${esc(item)}</li>`).join('')}</ul>
              </section>` : ''}
              ${shots.length ? `<section class="proc-wizard-block"><div class="proc-wizard-block-head"><span class="proc-wizard-block-icon">${icon('image', 18)}</span><div><h3>参考图</h3><p>点开可以放大核对</p></div></div><div class="proc-shot-grid">${shots.map(shotMarkup).join('')}</div></section>` : ''}
              ${!stepHasMaterials(step) && !step.tips?.length && !shots.length ? `<section class="proc-wizard-block proc-wizard-empty"><div class="proc-wizard-block-head"><span class="proc-wizard-block-icon">${icon('spark', 18)}</span><div><h3>按说明办理即可</h3><p>这一步没有单独列材料和提醒</p></div></div></section>` : ''}
            </div>
            <aside class="proc-wizard-side">
              <section class="proc-wizard-note-card">
                <div class="proc-wizard-block-head"><span class="proc-wizard-block-icon">${icon('edit', 17)}</span><div><h3>这一步的备注</h3><p>现场情况、窗口电话、下次要补的材料</p></div></div>
                <textarea data-run-note="${esc(step.id)}" maxlength="2000" placeholder="边办边记，完成本步时会一起保存">${esc(stepState?.note || '')}</textarea>
              </section>
              <div class="proc-wizard-tip-line">${icon('spark', 14)} 做完这一步，才会进入下一步。</div>
            </aside>
          </div>

          ${(step.branches || []).length ? `<section class="proc-wizard-branches has-branches">
            <div class="proc-wizard-branches-head">
              <span>${icon('link', 16)} 这一步有 ${step.branches.length} 种分支情况</span>
              <p>完成本步后，会让你在「正常流程」和这些分支之间选择去向。</p>
              <button type="button" class="proc-btn ghost small proc-wizard-add-branch" data-proc-action="wizard-add-branch">${icon('plus', 14)} 添加分支</button>
            </div>
            <div class="proc-wizard-branch-tags">
              ${(step.branches || []).map((branch) => `<span class="proc-wizard-branch-tag">${esc(branch.label)}${branch.hint ? ` · ${esc(branch.hint)}` : ''}</span>`).join('')}
            </div>
          </section>` : `<section class="proc-wizard-branches">
            <div class="proc-wizard-branches-head">
              <span>${icon('link', 16)} 分支</span>
              <p>这一步还没有分支。遇到新情况？点「添加分支」补一条，保存后立即用于本次办理。</p>
              <button type="button" class="proc-btn ghost small proc-wizard-add-branch" data-proc-action="wizard-add-branch">${icon('plus', 14)} 添加分支</button>
            </div>
          </section>`}

          <div class="proc-wizard-actions">
            <button type="button" class="proc-btn ghost" data-wizard-back ${state.wizardTrail.length ? '' : 'disabled'}>${icon('back', 15)} 上一步</button>
            <div class="proc-wizard-next-wrap">
              <span>${(step.branches || []).length ? '完成后选择去向' : (nextTarget ? `下一步：${esc(wizardTargetLabel(nextTarget))}` : '这是最后一个节点')}</span>
              <button type="button" class="proc-btn primary" data-wizard-next>${icon('checkCircle', 17)} ${(step.branches || []).length ? '完成本步，选择去向' : (nextTarget ? '完成本步，继续' : '完成本步，结束')}</button>
            </div>
          </div>
        </div>
      </section>
    </div>`;
}

/* ---------- 办理时补充分支 ---------- */

async function openWizardBranch() {
  const step = currentWizardStep();
  const run = state.run;
  if (!step || !run?.version) return;
  const others = (run.version.steps || []).filter((item) => item.id !== step.id);
  const content = `
    ${modalHead('添加分支', `在「${esc(step.title)}」这一步补充一种情况：保存后立即用于本次办理，也会永久留在事项里。`)}
    <form class="proc-wizard-branch-form" data-wizard-branch-form>
      <label class="proc-field"><span>情况名称 <small>必填</small></span>
        <input type="text" name="label" maxlength="40" placeholder="例如：只收现金 / 材料不齐" autocomplete="off" required></label>
      <label class="proc-field"><span>提示 <small>选填</small></span>
        <input type="text" name="hint" maxlength="80" placeholder="例如：窗口只收现金，记得带零钱" autocomplete="off"></label>
      <label class="proc-field"><span>办完这种情况，去哪一步</span>
        <select name="target_id">
          ${others.map((item) => `<option value="${esc(item.id)}">${esc(item.title)}</option>`).join('')}
          <option value="__new__">＋ 新建分支步骤（办完自动回到原下一步）</option>
        </select></label>
      <div class="proc-wizard-branch-new" data-new-step-fields hidden>
        <label class="proc-field"><span>新步骤标题 <small>必填</small></span>
          <input type="text" name="new_title" maxlength="60" placeholder="例如：去旁边银行取现金" autocomplete="off"></label>
        <label class="proc-field"><span>新步骤说明 <small>选填</small></span>
          <textarea name="new_desc" rows="2" maxlength="500" placeholder="补充这一步怎么做"></textarea></label>
      </div>
      <p class="proc-modal-status" data-wizard-branch-status></p>
      <div class="proc-modal-footer">
        <button type="button" class="proc-btn ghost" data-modal-close>取消</button>
        <button type="submit" class="proc-btn primary" data-wizard-branch-save>${icon('plus', 15)} 保存并用于本次</button>
      </div>
    </form>`;
  const handle = openModal(content);
  const form = handle.el.querySelector('[data-wizard-branch-form]');
  const status = handle.el.querySelector('[data-wizard-branch-status]');
  const newFields = handle.el.querySelector('[data-new-step-fields]');
  const targetSelect = form.querySelector('[name="target_id"]');
  const syncNew = () => { newFields.hidden = targetSelect.value !== '__new__'; };
  targetSelect.addEventListener('change', syncNew);
  syncNew();
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const label = form.querySelector('[name="label"]').value.trim();
    const hint = form.querySelector('[name="hint"]').value.trim();
    const target = targetSelect.value;
    const newTitle = form.querySelector('[name="new_title"]').value.trim();
    const newDesc = form.querySelector('[name="new_desc"]').value.trim();
    const fail = (message) => { status.textContent = message; status.dataset.kind = 'error'; };
    if (!label) return fail('先填情况名称。');
    if (target === '__new__' && !newTitle) return fail('先填新步骤标题。');
    const saveBtn = form.querySelector('[data-wizard-branch-save]');
    saveBtn.disabled = true;
    status.textContent = '正在保存…';
    status.dataset.kind = '';
    try {
      await saveWizardBranch({ stepId: step.id, label, hint, target, newTitle, newDesc });
      closeModal();
      toast('分支已添加，本次办理立即可用', 'success');
    } catch (error) {
      fail(error.message);
      saveBtn.disabled = false;
    }
  });
}

async function saveWizardBranch({ stepId, label, hint, target, newTitle, newDesc }) {
  const run = state.run;
  const guideId = run.guide_id;
  const detail = await api(`/api/procedures/${guideId}`);
  const guide = detail.guide;
  const current = detail.current;
  if (!guide || !current) throw new Error('事项内容加载失败。');
  const steps = (current.steps || []).map((item) => ({
    ...item,
    materials: [...(item.materials || [])],
    tips: [...(item.tips || [])],
    branches: (item.branches || []).map((branch) => ({ ...branch })),
  }));
  const index = steps.findIndex((item) => item.id === stepId);
  if (index < 0) throw new Error('当前步骤在最新流程里已不存在，请到编辑器补充分支。');
  const step = steps[index];
  let targetId = target;
  if (target === '__new__') {
    const inheritedNext = defaultNextId(step, index, { steps });
    const fresh = newStep();
    fresh.title = newTitle;
    fresh.description = newDesc || '';
    fresh.next_id = inheritedNext;
    if (!step.next_id) step.next_id = inheritedNext;
    steps.splice(index + 1, 0, fresh);
    targetId = fresh.id;
  }
  if (!step.branches) step.branches = [];
  step.branches.push({ ...newBranch(targetId), label, hint: hint || '' });
  const payload = {
    category_id: Number(guide.category_id),
    title: current.title,
    summary: current.summary || '',
    source_url: current.source_url || '',
    party_a: current.party_a || '办理方',
    party_b: current.party_b || '需要办理方',
    steps: steps.map((item) => ({
      id: item.id,
      title: item.title,
      description: item.description || '',
      materials: item.materials || [],
      materials_a: item.materials_a || [],
      materials_b: item.materials_b || [],
      tips: item.tips || [],
      duration_minutes: Number(item.duration_minutes) || 0,
      next_id: item.next_id || '',
      branches: (item.branches || []).map((branch) => ({
        id: branch.id, label: branch.label, hint: branch.hint || '', target_id: branch.target_id,
      })),
    })),
    attachments: (current.attachments || []).filter((item) => item.url).map((item) => ({
      step_id: item.step_id || '', url: item.url, caption: item.caption || '',
    })),
    change_note: '办理时补充分支',
    base_version: guide.current_version_no,
  };
  const saved = await api(`/api/procedures/${guideId}`, { method: 'PUT', body: JSON.stringify(payload) });
  const newVersion = saved.guide?.current_version_no;
  if (!newVersion) throw new Error('保存后未返回新版本号。');
  const updated = await api(`/api/procedure-runs/${run.id}`, { method: 'PUT', body: JSON.stringify({ version_no: newVersion }) });
  state.run = updated.run;
  state.wizardStepId = stepId;
  state.wizardFinished = false;
  renderRun();
}

function renderRun() {
  const run = state.run;
  if (!run?.version) {
    state.view = 'detail';
    renderDetail();
    return;
  }
  const version = run.version;
  if (state.runMode === 'wizard') {
    if (!state.wizardStepId && !state.wizardFinished) initWizard();
    if (state.wizardFinished || run.status !== 'active') { renderWizardComplete(); return; }
    if (state.wizardOverview) { renderWizardOverview(); return; }
    renderWizardRun();
    return;
  }
  const states = new Map((run.steps || []).map((item) => [item.step_id, item]));
  const active = run.status === 'active';
  const shotsByStep = new Map();
  for (const shot of version.attachments || []) {
    if (!shotsByStep.has(shot.step_id)) shotsByStep.set(shot.step_id, []);
    shotsByStep.get(shot.step_id).push(shot);
  }
  root.innerHTML = `
    <div class="proc-run-page">
      <div class="proc-detail-top">
        <button type="button" class="proc-back" data-proc-action="back-detail">${icon('back', 16)} ${esc(run.title)}</button>
        <div class="proc-detail-actions">
          <div class="proc-mode-switch" role="tablist" aria-label="办理视图">
            <button type="button" data-run-mode="wizard">逐步引导</button>
            <button type="button" class="active" data-run-mode="list">清单</button>
          </div>
          <span class="proc-save-status" data-run-save></span>
          ${active ? `<button type="button" class="proc-btn ghost small" data-proc-action="cancel-run">取消本次</button>` : ''}
        </div>
      </div>

      <header class="proc-run-head">
        <div>
          <span class="proc-eyebrow">${active ? '正在办理' : (run.status === 'completed' ? '本次已完成' : '本次已取消')}</span>
          <h1>${esc(run.title)}</h1>
          <p>第 ${run.version_no} 版 · 开始于 ${fmtDate(run.started_at, true)}${run.completed_at ? ` · 结束于 ${fmtDate(run.completed_at, true)}` : ''}</p>
        </div>
        <div class="proc-run-progress-card">
          <strong data-run-percent>${run.progress}%</strong>
          <div class="proc-progress"><i data-run-progress style="width:${run.progress}%"></i></div>
          <span data-run-count>${run.done_steps}/${run.total_steps} 步完成</span>
        </div>
      </header>

      ${active ? `<div class="proc-run-tip">${icon('spark', 16)} 勾选完成的步骤会立即保存。流程以后更新，也不会影响这次记录。</div>` : run.status === 'completed' ? `<div class="proc-run-done-banner">${icon('checkCircle', 20)} 这次办理已经完成，记录会保留第 ${run.version_no} 版的全部内容。</div>` : `<div class="proc-run-cancel-banner">${icon('alert', 20)} 这次办理已取消。</div>`}

      <div class="proc-run-steps">
        ${version.steps.map((step, index) => runStepMarkup(step, index, states.get(step.id), shotsByStep.get(step.id) || [], active)).join('')}
      </div>

      <section class="proc-form-card proc-run-note-card">
        <label class="proc-field">
          <span>本次办理备注 <small>选填，会留在记录里</small></span>
          <textarea data-run-overall rows="3" maxlength="2000" placeholder="例如：窗口只收现金、下次要带复印件" ${active ? '' : 'disabled'}>${esc(run.note || '')}</textarea>
        </label>
      </section>

      ${active ? `<div class="proc-run-actions">
        <button type="button" class="proc-btn primary" data-proc-action="finish-run">${icon('checkCircle', 16)} 完成本次办理</button>
        <span>还剩 <b data-run-remaining>${run.total_steps - run.done_steps}</b> 步</span>
      </div>` : `<div class="proc-run-actions">
        <button type="button" class="proc-btn primary" data-proc-action="back-detail">返回事项</button>
        <button type="button" class="proc-btn ghost" data-proc-action="open-runs">查看全部办理记录</button>
      </div>`}
    </div>`;
}

function runStepMarkup(step, index, stateInfo, shots, active) {
  const done = Boolean(stateInfo?.done);
  return `<article class="proc-run-step ${done ? 'done' : ''}" data-run-card="${esc(step.id)}">
    <div class="proc-run-check">
      <input type="checkbox" id="proc-run-${index}" data-run-step="${esc(step.id)}" ${done ? 'checked' : ''} ${active ? '' : 'disabled'}>
      <label for="proc-run-${index}" aria-label="标记第 ${index + 1} 步完成">${icon('check', 15)}</label>
    </div>
    <div class="proc-run-step-body">
      <div class="proc-run-step-head">
        <div><span class="proc-step-index">${String(index + 1).padStart(2, '0')}</span><h3>${esc(step.title)}</h3></div>
        ${step.duration_minutes ? `<span class="proc-duration">${formatMinutes(step.duration_minutes)}</span>` : ''}
      </div>
      ${step.description ? `<p class="proc-step-desc">${esc(step.description)}</p>` : ''}
      ${step.materials?.length ? `<div class="proc-info-block"><strong>${icon('checkCircle', 15)} 材料</strong><ul class="proc-material-list">${step.materials.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>` : ''}
      ${step.tips?.length ? `<div class="proc-tip-block"><strong>${icon('alert', 15)} 提醒</strong><ul>${step.tips.map((item) => `<li>${esc(item)}</li>`).join('')}</ul></div>` : ''}
      ${shots.length ? `<div class="proc-shot-grid">${shots.map(shotMarkup).join('')}</div>` : ''}
      <details class="proc-run-note" ${stateInfo?.note ? 'open' : ''}>
        <summary>${icon('edit', 14)} 办理备注${stateInfo?.note ? '（已记）' : ''}</summary>
        <textarea data-run-note="${esc(step.id)}" maxlength="2000" placeholder="这一步的现场情况、窗口电话、下次要补的材料" ${active ? '' : 'disabled'}>${esc(stateInfo?.note || '')}</textarea>
      </details>
    </div>
  </article>`;
}

function collectRunSteps() {
  const states = new Map((state.run?.steps || []).map((item) => [item.step_id, item]));
  const cards = [...root.querySelectorAll('[data-run-card]')];
  if (!cards.length) return (state.run?.steps || []).map((item) => ({ step_id: item.step_id, done: Boolean(item.done), note: item.note || '' }));
  return cards.map((card) => {
    const stepId = card.dataset.runCard;
    const done = Boolean(card.querySelector('[data-run-step]')?.checked);
    const note = card.querySelector('[data-run-note]')?.value ?? states.get(stepId)?.note ?? '';
    return { step_id: stepId, done, note };
  });
}

function updateRunProgressUI() {
  if (!state.run || state.view !== 'run') return;
  const steps = collectRunSteps();
  const done = steps.filter((item) => item.done).length;
  const total = steps.length;
  const progress = total ? Math.round(done * 100 / total) : 0;
  state.run.steps = steps.map((item) => ({ ...item, updated_at: '' }));
  state.run.done_steps = done;
  state.run.total_steps = total;
  state.run.progress = progress;
  const percent = root.querySelector('[data-run-percent]');
  const bar = root.querySelector('[data-run-progress]');
  const count = root.querySelector('[data-run-count]');
  const remaining = root.querySelector('[data-run-remaining]');
  if (percent) percent.textContent = `${progress}%`;
  if (bar) bar.style.width = `${progress}%`;
  if (count) count.textContent = `${done}/${total} 步完成`;
  if (remaining) remaining.textContent = String(total - done);
}

function setRunSaveState(text, kind = '') {
  const node = root.querySelector('[data-run-save]');
  if (!node) return;
  node.textContent = text;
  node.dataset.kind = kind;
}

function queueRunSave(payload) {
  const runId = state.run?.id;
  if (!runId) return;
  setRunSaveState('保存中…');
  state.runSaveChain = state.runSaveChain.catch(() => {}).then(async () => {
    const data = await api(`/api/procedure-runs/${runId}`, { method: 'PUT', body: JSON.stringify(payload) });
    if (state.run?.id === runId) {
      state.run = { ...state.run, ...data.run };
      setRunSaveState('已保存', 'ok');
      if (payload.status === 'completed' || payload.status === 'cancelled') {
        state.view = 'run';
        renderRun();
      }
    }
  }).catch((error) => {
    setRunSaveState('保存失败', 'error');
    toast(error.message, 'error');
  });
}

async function finishRun() {
  const steps = collectRunSteps();
  const pathSet = new Set(state.run?.path || []);
  const relevant = pathSet.size ? steps.filter((item) => pathSet.has(item.step_id)) : steps;
  const remaining = relevant.filter((item) => !item.done).length;
  if (remaining) {
    const yes = await confirmDialog(`还有 ${remaining} 步没有勾选，仍然标记为完成？`, '仍然完成', false);
    if (!yes) return;
  }
  const note = root.querySelector('[data-run-overall]')?.value || '';
  try {
    await state.runSaveChain.catch(() => {});
    setRunSaveState('正在完成…');
    const data = await api(`/api/procedure-runs/${state.run.id}`, {
      method: 'PUT',
      body: JSON.stringify({ status: 'completed', steps, note }),
    });
    state.run = data.run;
    renderRun();
    toast('本次办理已完成', 'success');
  } catch (error) {
    setRunSaveState('操作失败', 'error');
    toast(error.message, 'error');
  }
}

async function cancelRun() {
  const yes = await confirmDialog('取消这次办理？已勾选的步骤和备注会保留在记录里。', '取消本次', true);
  if (!yes) return;
  try {
    await state.runSaveChain.catch(() => {});
    const data = await api(`/api/procedure-runs/${state.run.id}`, { method: 'PUT', body: JSON.stringify({ status: 'cancelled' }) });
    state.run = data.run;
    renderRun();
    toast('本次办理已取消');
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ---------- versions ---------- */

function openVersions() {
  if (!state.detail) return;
  const detail = state.detail;
  const currentNo = detail.guide.current_version_no;
  const content = `
    ${modalHead('版本记录', `${detail.guide.title} · 当前第 ${currentNo} 版`)}
    <div class="proc-version-list">
      ${detail.versions.map((version) => `<button type="button" class="proc-version-row ${version.version_no === currentNo ? 'current' : ''}" data-version-no="${version.version_no}">
        <span class="proc-version-badge">v${version.version_no}</span>
        <span class="proc-version-main">
          <b>${esc(version.note || (version.version_no === 1 ? '初始版本' : '更新内容'))}</b>
          <small>${fmtDate(version.created_at, true)} · ${version.step_count} 步 · ${version.attachment_count} 图</small>
        </span>
        ${version.version_no === currentNo ? '<span class="proc-current-pill">当前</span>' : icon('arrow', 16)}
      </button>`).join('')}
    </div>`;
  const handle = openModal(content, { wide: true });
  handle.el.querySelectorAll('[data-version-no]').forEach((button) => {
    button.addEventListener('click', () => showVersion(Number(button.dataset.versionNo)));
  });
}

async function showVersion(versionNo) {
  try {
    const data = await api(`/api/procedures/${state.detail.guide.id}/versions/${versionNo}`);
    const version = data.version;
    const currentNo = state.detail.guide.current_version_no;
    const content = `
      ${modalHead(`第 ${version.version_no} 版`, `${fmtDate(version.created_at, true)} · ${version.note || '没有版本说明'}`)}
      <div class="proc-version-reader">
        <h2>${esc(version.title)}</h2>
        <p>${esc(version.summary || '没有一句话说明。')}</p>
        ${version.source_url ? `<a class="proc-source-link" href="${esc(version.source_url)}" target="_blank" rel="noopener noreferrer">${icon('link', 15)} 官方来源</a>` : ''}
        ${version.steps.map((step, index) => `<article class="proc-reader-step">
          <div class="proc-step-index">${String(index + 1).padStart(2, '0')}</div>
          <div><h3>${esc(step.title)}</h3>${step.description ? `<p>${esc(step.description)}</p>` : ''}
          ${step.materials?.length ? `<div class="proc-reader-label">材料：${step.materials.map(esc).join('、')}</div>` : ''}
          ${step.tips?.length ? `<div class="proc-reader-label">提醒：${step.tips.map(esc).join('；')}</div>` : ''}
          ${(version.attachments || []).filter((item) => item.step_id === step.id).length ? `<div class="proc-shot-grid">${version.attachments.filter((item) => item.step_id === step.id).map(shotMarkup).join('')}</div>` : ''}</div>
        </article>`).join('')}
      </div>
      <div class="proc-modal-footer">
        <button type="button" class="proc-btn ghost" data-version-back>${icon('back', 15)} 版本列表</button>
        ${version.version_no === currentNo ? '' : `<button type="button" class="proc-btn primary" data-restore-version="${version.version_no}">${icon('history', 15)} 以此版另存为新版</button>`}
      </div>`;
    const handle = openModal(content, { wide: true });
    handle.el.querySelector('[data-version-back]')?.addEventListener('click', openVersions);
    handle.el.querySelector('[data-restore-version]')?.addEventListener('click', () => restoreVersion(version));
  } catch (error) {
    toast(error.message, 'error');
  }
}

function restoreVersion(version) {
  closeModal();
  const guide = state.detail.guide;
  state.draft = {
    id: guide.id,
    category_id: guide.category_id,
    title: version.title,
    summary: version.summary,
    source_url: version.source_url,
    party_a: version.party_a || '办理方',
    party_b: version.party_b || '需要办理方',
    steps: clone(version.steps || []),
    attachments: clone(version.attachments || []),
    base_version: guide.current_version_no,
    change_note: `从第 ${version.version_no} 版恢复`,
    isNew: false,
  };
  state.view = 'editor';
  renderEditor();
  toast(`已把第 ${version.version_no} 版内容放进编辑器，保存后才会生效`);
}

/* ---------- runs modal ---------- */

async function openAllRuns() {
  try {
    const data = await api('/api/procedure-runs');
    const runs = data.runs || [];
    const content = `
      ${modalHead('办理记录', '每次办理都固定引用当时的版本')}
      ${runs.length ? `<div class="proc-run-list proc-run-list-modal">
        ${runs.map((run) => `<button type="button" class="proc-run-row" data-run-record="${run.id}">
          <span class="proc-run-dot ${esc(run.status)}"></span>
          <span class="proc-run-row-main"><b>${esc(run.guide_title || run.title)}</b><small>${statusLabel(run.status)} · 第 ${run.version_no} 版 · ${fmtDate(run.started_at, true)}</small></span>
          <span class="proc-run-row-progress">${run.done_steps}/${run.total_steps}</span>
        </button>`).join('')}
      </div>` : `<div class="proc-empty"><div class="proc-empty-icon">${icon('history', 28)}</div><h3>还没有办理记录</h3><p>打开一个事项，点“开始办理”就会生成记录。</p></div>`}`;
    const handle = openModal(content, { wide: true });
    handle.el.querySelectorAll('[data-run-record]').forEach((button) => {
      button.addEventListener('click', () => openRunRecord(Number(button.dataset.runRecord)));
    });
  } catch (error) {
    toast(error.message, 'error');
  }
}

function showRunRecord(run) {
  const version = run.version;
  if (!version) return;
  const states = new Map((run.steps || []).map((item) => [item.step_id, item]));
  const stepMap = new Map(version.steps.map((step) => [step.id, step]));
  const visitedIds = (run.path || []).map((stepId) => String(stepId));
  const shownSteps = visitedIds.length
    ? visitedIds.map((stepId) => stepMap.get(stepId)).filter(Boolean)
    : version.steps;
  const content = `
    ${modalHead(run.title, `${statusLabel(run.status)} · 第 ${run.version_no} 版 · ${fmtDate(run.started_at, true)}`)}
    <div class="proc-record-summary">
      <div><span>进度</span><strong>${run.done_steps}/${run.total_steps}</strong></div>
      <div><span>版本</span><strong>v${run.version_no}</strong></div>
      <div><span>状态</span><strong>${esc(statusLabel(run.status))}</strong></div>
    </div>
    ${run.note ? `<div class="proc-record-note"><b>本次备注</b><p>${esc(run.note)}</p></div>` : ''}
    <div class="proc-version-reader">
      ${shownSteps.map((step, index) => {
        const info = states.get(step.id);
        return `<article class="proc-reader-step ${info?.done ? 'done' : ''}">
          <div class="proc-step-index">${info?.done ? icon('check', 15) : String(index + 1).padStart(2, '0')}</div>
          <div><h3>${esc(step.title)}</h3>${step.description ? `<p>${esc(step.description)}</p>` : ''}
          ${info?.note ? `<div class="proc-reader-label">备注：${esc(info.note)}</div>` : ''}
          </div>
        </article>`;
      }).join('')}
    </div>
    <div class="proc-modal-footer">
      <button type="button" class="proc-btn ghost" data-modal-close>关闭</button>
      ${run.status === 'active' ? `<button type="button" class="proc-btn primary" data-resume-run>${icon('play', 15)} 继续办理</button>` : ''}
    </div>`;
  const handle = openModal(content, { wide: true });
  handle.el.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
  handle.el.querySelector('[data-resume-run]')?.addEventListener('click', () => openRunRecord(run.id, true));
}

/* ---------- category manager ---------- */

async function openCategoryManager() {
  try {
    const data = await api('/api/procedures');
    state.categories = data.categories || [];
    state.guides = data.guides || [];
    state.stats = data.stats || {};
    if (state.view === 'library') renderLibrary();
    const content = `
      ${modalHead('管理分类', '分类支持多级：添加或编辑时可选择上级分类；有事项或子分类的分类不能直接删除。')}
      <form class="proc-cat-add" data-cat-add>
        <input type="text" name="name" maxlength="24" placeholder="新分类名称" autocomplete="off" required>
        <select name="parent_id" class="proc-cat-parent" aria-label="上级分类">${parentOptions(null, null)}</select>
        <button type="submit" class="proc-btn primary small">${icon('plus', 15)} 添加</button>
      </form>
      <div class="proc-cat-manage-list">
        ${orderedCategories().map((category) => `<form class="proc-cat-manage-row" data-cat-row data-id="${category.id}" style="margin-left:${category.depth * 14}px">
          <input type="text" name="name" value="${esc(category.name)}" maxlength="24" required>
          <select name="parent_id" class="proc-cat-parent" aria-label="上级分类">${parentOptions(category.id, categoryParentId(category))}</select>
          <span class="proc-cat-count">${category.count || 0} 个事项</span>
          <button type="submit" class="proc-btn ghost small">保存</button>
          <button type="button" class="proc-icon-btn danger" data-cat-delete="${category.id}" aria-label="删除分类" ${(category.count || hasChildren(category.id)) ? 'disabled title="分类里还有事项或子分类"' : ''}>${icon('trash', 15)}</button>
        </form>`).join('')}
      </div>
      <p class="proc-modal-status" data-cat-status></p>`;
    const handle = openModal(content);
    const status = handle.el.querySelector('[data-cat-status]');
    const setStatus = (text, kind = '') => { status.textContent = text; status.dataset.kind = kind; };
    handle.el.querySelector('[data-cat-add]')?.addEventListener('submit', async (event) => {
      event.preventDefault();
      const addForm = event.currentTarget;
      const name = addForm.querySelector('input[name="name"]').value.trim();
      const parent_id = addForm.querySelector('select[name="parent_id"]').value || null;
      if (!name) return;
      try {
        await api('/api/procedures/categories', { method: 'POST', body: JSON.stringify({ name, parent_id }) });
        toast('分类已添加', 'success');
        closeModal();
        await openCategoryManager();
      } catch (error) {
        setStatus(error.message, 'error');
      }
    });
    handle.el.querySelectorAll('[data-cat-row]').forEach((form) => {
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const name = form.querySelector('input[name="name"]').value.trim();
        const parent_id = form.querySelector('select[name="parent_id"]').value || null;
        try {
          await api(`/api/procedures/categories/${form.dataset.id}`, { method: 'PUT', body: JSON.stringify({ name, parent_id }) });
          toast('分类已更新', 'success');
          closeModal();
          await openCategoryManager();
        } catch (error) {
          setStatus(error.message, 'error');
        }
      });
    });
    handle.el.querySelectorAll('[data-cat-delete]').forEach((button) => {
      button.addEventListener('click', async () => {
        const yes = await confirmDialog('删除这个空分类？', '删除', true);
        if (!yes) return;
        try {
          await api(`/api/procedures/categories/${button.dataset.catDelete}`, { method: 'DELETE' });
          toast('分类已删除', 'success');
          closeModal();
          await openCategoryManager();
        } catch (error) {
          setStatus(error.message, 'error');
        }
      });
    });
  } catch (error) {
    toast(error.message, 'error');
  }
}

/* ---------- modal / confirm ---------- */

function modalHead(title, subtitle = '') {
  return `<div class="proc-modal-head">
    <div><h2>${esc(title)}</h2>${subtitle ? `<p>${esc(subtitle)}</p>` : ''}</div>
    <button type="button" class="proc-modal-close" data-modal-close aria-label="关闭">${icon('close', 18)}</button>
  </div>`;
}

function openModal(content, options = {}) {
  closeModal();
  const overlay = document.createElement('div');
  overlay.className = 'proc-overlay';
  overlay.innerHTML = `<div class="proc-modal ${options.wide ? 'wide' : ''}" role="dialog" aria-modal="true">${content}</div>`;
  document.body.append(overlay);
  const close = () => closeModal();
  overlay.addEventListener('click', (event) => {
    if (event.target === overlay) close();
    if (event.target.closest('[data-modal-close]')) close();
  });
  const onKey = (event) => { if (event.key === 'Escape') { event.preventDefault(); close(); } };
  document.addEventListener('keydown', onKey);
  setTimeout(() => overlay.querySelector('[data-modal-close]')?.focus(), 0);
  modal = {
    overlay,
    el: overlay.querySelector('.proc-modal'),
    close() {
      document.removeEventListener('keydown', onKey);
      overlay.remove();
      if (modal?.overlay === overlay) modal = null;
    },
  };
  return modal;
}

function closeModal() {
  modal?.close?.();
  modal = null;
}

function confirmDialog(message, okLabel = '确定', danger = false) {
  closeConfirm(false);
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'proc-overlay proc-confirm-overlay';
    overlay.innerHTML = `<div class="proc-confirm" role="alertdialog" aria-modal="true">
      <div class="proc-confirm-icon ${danger ? 'danger' : ''}">${icon(danger ? 'alert' : 'checkCircle', 22)}</div>
      <h3>${esc(danger ? '确认操作' : '请确认')}</h3>
      <p>${esc(message)}</p>
      <div class="proc-confirm-actions">
        <button type="button" class="proc-btn ghost" data-confirm-no>取消</button>
        <button type="button" class="proc-btn ${danger ? 'danger' : 'primary'}" data-confirm-yes>${esc(okLabel)}</button>
      </div>
    </div>`;
    document.body.append(overlay);
    const finish = (value) => {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
      confirmModal = null;
      resolve(value);
    };
    const onKey = (event) => {
      if (event.key === 'Escape') { event.preventDefault(); finish(false); }
      if (event.key === 'Enter') { event.preventDefault(); finish(true); }
    };
    overlay.addEventListener('click', (event) => {
      if (event.target === overlay) finish(false);
      if (event.target.closest('[data-confirm-no]')) finish(false);
      if (event.target.closest('[data-confirm-yes]')) finish(true);
    });
    document.addEventListener('keydown', onKey);
    confirmModal = { overlay, finish };
    setTimeout(() => overlay.querySelector('[data-confirm-yes]')?.focus(), 0);
  });
}

function closeConfirm(value) {
  if (confirmModal) confirmModal.finish(value);
}

function openImage(url, caption) {
  if (!isValidHttps(url)) { toast('图片地址不是 https 链接', 'error'); return; }
  const content = `<div class="proc-lightbox-head"><span>${esc(caption || '附件原图')}</span><button type="button" class="proc-modal-close" data-modal-close aria-label="关闭">${icon('close', 18)}</button></div>
    <div class="proc-lightbox"><img src="${esc(url)}" alt="${esc(caption || '附件原图')}" referrerpolicy="no-referrer"></div>
    <div class="proc-modal-footer"><a class="proc-btn ghost" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${icon('link', 15)} 在新标签打开原图</a></div>`;
  const handle = openModal(content, { wide: true });
  handle.el.classList.add('proc-lightbox-modal');
  handle.el.querySelector('[data-modal-close]')?.addEventListener('click', closeModal);
}

/* ---------- events ---------- */

function onClick(event) {
  const modeEl = event.target.closest('[data-run-mode]');
  if (modeEl) {
    state.runMode = modeEl.dataset.runMode === 'wizard' ? 'wizard' : 'list';
    state.wizardFinished = false;
    if (state.runMode === 'wizard') { initWizard(); initWizardPath(); }
    renderRun();
    return;
  }
  const nextEl = event.target.closest('[data-wizard-next]');
  if (nextEl) {
    const step = currentWizardStep();
    if (step && (step.branches || []).length) {
      const note = root.querySelector('[data-run-note]')?.value || '';
      state.wizardChoice = { stepId: step.id, note };
      renderRun();
    } else {
      advanceWizard(wizardDefaultTarget(step));
    }
    return;
  }
  const choiceEl = event.target.closest('[data-wizard-choice]');
  if (choiceEl) {
    const target = choiceEl.dataset.wizardChoice || '';
    advanceWizard(target || null, state.wizardChoice?.note);
    return;
  }
  const choiceBackEl = event.target.closest('[data-wizard-choice-back]');
  if (choiceBackEl) { state.wizardChoice = null; renderRun(); return; }
  const beginEl = event.target.closest('[data-wizard-begin]');
  if (beginEl) { state.wizardOverview = false; renderRun(); return; }
  const backEl = event.target.closest('[data-wizard-back]');
  if (backEl) { wizardBack(); return; }
  const branchEl = event.target.closest('[data-wizard-branch]');
  if (branchEl) {
    const step = currentWizardStep();
    const branch = (step?.branches || []).find((item) => item.id === branchEl.dataset.wizardBranch);
    if (branch) advanceWizard(branch.target_id);
    return;
  }
  const actionEl = event.target.closest('[data-proc-action]');
  if (actionEl) {
    const action = actionEl.dataset.procAction;
    if (action === 'retry') loadLibrary().catch(showFatal);
    else if (action === 'new-guide') startNewGuide();
    else if (action === 'clear-filter') { state.filter = 'all'; state.query = ''; renderLibrary(); }
    else if (action === 'manage-categories') openCategoryManager();
    else if (action === 'open-runs') openAllRuns();
    else if (action === 'back-library') { state.detail = null; state.view = 'library'; loadLibrary().catch(showFatal); }
    else if (action === 'start-run') startRun();
    else if (action === 'continue-run') continueRun();
    else if (action === 'edit-guide') startEditGuide();
    else if (action === 'open-versions') openVersions();
    else if (action === 'cancel-edit') cancelEdit();
    else if (action === 'add-step') { collectDraftFromDOM(); state.draft.steps.push(newStep()); renderEditor(); }
    else if (action === 'add-branch') addBranch(actionEl.dataset.stepId);
    else if (action === 'add-branch-step') addBranchStep(actionEl.dataset.stepId);
    else if (action === 'wizard-add-branch') openWizardBranch();
    else if (action === 'wizard-overview') { state.wizardOverview = true; renderRun(); }
    else if (action === 'remove-branch') removeBranch(actionEl.dataset.stepId, actionEl.dataset.branchId);
    else if (action === 'remove-step') removeStep(actionEl);
    else if (action === 'move-step') moveStep(actionEl);
    else if (action === 'add-attachment') addAttachment(actionEl.dataset.stepId || '');
    else if (action === 'remove-attachment') removeAttachment(Number(actionEl.dataset.attachmentIndex));
    else if (action === 'delete-guide') deleteGuide();
    else if (action === 'finish-run') finishRun();
    else if (action === 'cancel-run') cancelRun();
    else if (action === 'back-detail') { state.view = 'detail'; renderDetail(); }
    return;
  }
  const categoryEl = event.target.closest('[data-category-filter]');
  if (categoryEl) {
    state.filter = categoryEl.dataset.categoryFilter === 'all' ? 'all' : Number(categoryEl.dataset.categoryFilter);
    renderLibrary();
    return;
  }
  const guideEl = event.target.closest('[data-guide-id]');
  if (guideEl) { openGuide(guideEl.dataset.guideId); return; }
  const imageEl = event.target.closest('[data-image-url]');
  if (imageEl) { openImage(imageEl.dataset.imageUrl, imageEl.dataset.imageCaption); return; }
  const runEl = event.target.closest('[data-run-record]');
  if (runEl) { openRunRecord(Number(runEl.dataset.runRecord)); return; }
}

function onInput(event) {
  const search = event.target.closest('[data-proc-search]');
  if (search) { state.query = search.value; renderList(); return; }
  const attUrl = event.target.closest('[data-att-field="url"]');
  if (attUrl) {
    const thumb = attUrl.closest('[data-attachment-row]')?.querySelector('.proc-att-thumb');
    if (thumb) {
      const url = attUrl.value.trim();
      thumb.innerHTML = isValidHttps(url) ? `<img src="${esc(url)}" alt="" referrerpolicy="no-referrer">` : icon('image', 20);
    }
  }
}

function onChange(event) {
  const box = event.target.closest('[data-run-step]');
  if (box) {
    const card = box.closest('[data-run-card]');
    card?.classList.toggle('done', box.checked);
    updateRunProgressUI();
    queueRunSave({ steps: [{ step_id: box.dataset.runStep, done: box.checked }] });
    return;
  }
  const note = event.target.closest('[data-run-note]');
  if (note) {
    const card = note.closest('[data-run-card]');
    const done = Boolean(card?.querySelector('[data-run-step]')?.checked);
    queueRunSave({ steps: [{ step_id: note.dataset.runNote, done, note: note.value }] });
    return;
  }
  const overall = event.target.closest('[data-run-overall]');
  if (overall) queueRunSave({ note: overall.value });
}

function onSubmit(event) {
  if (event.target.closest('[data-edit-form]')) {
    event.preventDefault();
    saveDraft();
  }
}

function onKeydown(event) {
  if ((event.metaKey || event.ctrlKey) && event.key === 'Enter' && state.view === 'editor') {
    event.preventDefault();
    saveDraft();
  }
}

function cancelEdit() {
  if (state.draft?.isNew) {
    state.view = 'library';
    renderLibrary();
  } else {
    state.view = 'detail';
    renderDetail();
  }
}

function removeStep(button) {
  if (!state.draft || state.draft.steps.length <= 1) return;
  collectDraftFromDOM();
  const section = button.closest('[data-edit-step]');
  const removed = section?.dataset.stepId;
  const index = state.draft.steps.findIndex((step) => step.id === removed);
  if (index < 0) return;
  state.draft.steps.splice(index, 1);
  for (const step of state.draft.steps) {
    if (step.next_id === removed) step.next_id = '';
    step.branches = (step.branches || []).filter((branch) => branch.target_id !== removed);
  }
  state.draft.attachments = state.draft.attachments.filter((item) => state.draft.steps.some((step) => step.id === item.step_id) || !item.step_id);
  renderEditor();
}

function addBranch(stepId) {
  if (!state.draft) return;
  collectDraftFromDOM();
  const index = state.draft.steps.findIndex((step) => step.id === stepId);
  if (index < 0) return;
  const step = state.draft.steps[index];
  const fallback = state.draft.steps.find((item) => item.id !== step.id)?.id || '';
  const target = defaultNextId(step, index, state.draft) || fallback;
  if (!target) { toast('先有另一个步骤，才能连接分支。'); return; }
  if (!step.branches) step.branches = [];
  step.branches.push(newBranch(target));
  renderEditor();
  const row = root.querySelector(`[data-edit-step][data-step-id="${CSS.escape(step.id)}"] [data-branch-row]:last-child`);
  row?.querySelector('[data-branch-field="label"]')?.focus();
  row?.scrollIntoView({ block: 'center', behavior: 'smooth' });
}

function addBranchStep(stepId) {
  if (!state.draft) return;
  collectDraftFromDOM();
  const index = state.draft.steps.findIndex((step) => step.id === stepId);
  if (index < 0) return;
  const step = state.draft.steps[index];
  const inheritedNext = defaultNextId(step, index, state.draft);
  const fresh = newStep();
  fresh.title = '新分支步骤';
  fresh.next_id = inheritedNext;
  if (!step.next_id) step.next_id = inheritedNext;
  state.draft.steps.splice(index + 1, 0, fresh);
  if (!step.branches) step.branches = [];
  step.branches.push({ ...newBranch(fresh.id), label: '新分支' });
  renderEditor();
  const section = root.querySelector(`[data-edit-step][data-step-id="${CSS.escape(fresh.id)}"]`);
  section?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  section?.querySelector('[data-field="title"]')?.focus();
  toast('已插入分支步骤，并保留原来的默认下一步。');
}

function removeBranch(stepId, branchId) {
  if (!state.draft) return;
  collectDraftFromDOM();
  const step = state.draft.steps.find((item) => item.id === stepId);
  if (!step) return;
  step.branches = (step.branches || []).filter((branch) => branch.id !== branchId);
  renderEditor();
}

function moveStep(button) {
  if (!state.draft) return;
  collectDraftFromDOM();
  const section = button.closest('[data-edit-step]');
  const index = state.draft.steps.findIndex((step) => step.id === section?.dataset.stepId);
  const direction = Number(button.dataset.direction);
  const target = index + direction;
  if (index < 0 || target < 0 || target >= state.draft.steps.length) return;
  const [step] = state.draft.steps.splice(index, 1);
  state.draft.steps.splice(target, 0, step);
  renderEditor();
}

function addAttachment(stepId) {
  collectDraftFromDOM();
  state.draft.attachments.push({ step_id: stepId || '', url: '', caption: '' });
  renderEditor();
  const rows = root.querySelectorAll(`[data-attachment-row][data-step-id="${CSS.escape(stepId || '')}"]`);
  rows[rows.length - 1]?.querySelector('[data-att-field="url"]')?.focus();
}

function removeAttachment(index) {
  collectDraftFromDOM();
  if (Number.isInteger(index) && index >= 0) state.draft.attachments.splice(index, 1);
  renderEditor();
}


