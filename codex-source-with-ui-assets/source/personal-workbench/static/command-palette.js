// Command palette (⌘K / Ctrl+K).
// Navigation entries reuse the existing sidebar buttons so no routing logic
// is duplicated here; tasks come in through the getTasks callback.

const COPY = {
  'zh-CN': {
    placeholder: '搜索页面、任务或动作…',
    noResults: '没有匹配的内容',
    nav: '前往',
    task: '任务',
    action: '动作',
    newTask: '新建任务',
    theme: '切换主题',
    current: '当前',
    hintSelect: '↑↓ 选择',
    hintOpen: '↵ 打开',
    hintClose: 'esc 关闭',
  },
  'en-US': {
    placeholder: 'Search pages, tasks or actions…',
    noResults: 'Nothing matches',
    nav: 'Go to',
    task: 'Task',
    action: 'Action',
    newTask: 'New task',
    theme: 'Switch theme',
    current: 'Current',
    hintSelect: '↑↓ select',
    hintOpen: '↵ open',
    hintClose: 'esc close',
  },
};

const NAV_TARGETS = [
  ['overviewNav', { 'zh-CN': '个人总览', 'en-US': 'Overview' }, 'home zonglan overview'],
  ['toolboxNav', { 'zh-CN': '工具箱', 'en-US': 'Toolbox' }, 'tool gongjuxiang'],
  ['controlNav', { 'zh-CN': 'AI 动作', 'en-US': 'AI actions' }, 'ai control dongzuo'],
  ['searchNav', { 'zh-CN': '全局搜索', 'en-US': 'Search' }, 'search sousuo find'],
  ['openlistNav', { 'zh-CN': '网盘管理', 'en-US': 'Cloud drive' }, 'drive openlist wangpan'],
  ['notificationsNav', { 'zh-CN': '通知', 'en-US': 'Notifications' }, 'notice tongzhi'],
  ['settingsNav', { 'zh-CN': '设置', 'en-US': 'Settings' }, 'settings shezhi preferences'],
];

export function mountCommandPalette({ locale = 'zh-CN', getTasks } = {}) {
  const L = COPY[locale] || COPY['zh-CN'];
  let overlay = null;
  let inputEl = null;
  let listEl = null;
  let entries = [];
  let visible = [];
  let active = 0;
  let open = false;

  function collect() {
    const items = [];
    const activeNavId = document.querySelector('#sideNav .nav-item.active')?.id || '';

    NAV_TARGETS.forEach(([id, label, keywords]) => {
      const el = document.getElementById(id);
      if (!el) return;
      // A nav button that is display:none (e.g. openlist for non-admins)
      // should not show up as a destination.
      if (el.closest('[hidden]') || el.offsetParent === null) return;
      const text = label[locale] || label['zh-CN'];
      items.push({
        group: L.nav,
        label: text,
        id,
        current: id === activeNavId,
        keywords: `${keywords} ${text}`.toLowerCase(),
        run: () => { close(); el.click(); },
      });
    });

    items.push({
      group: L.action,
      label: L.newTask,
      keywords: 'new task add xinjian renwu',
      run: () => { close(); document.getElementById('quickAddBtn')?.click(); },
    });

    items.push({
      group: L.action,
      label: L.theme,
      keywords: 'theme dark light auto zhuti',
      run: () => {
        close();
        const order = ['auto', 'light', 'night'];
        const current = document.documentElement.dataset.wbThemePreference || 'auto';
        const next = order[(order.indexOf(current) + 1) % order.length];
        const btn = document.querySelector(`[data-workbench-theme="${next}"]`);
        if (btn) btn.click();
      },
    });

    let tasks = [];
    try { tasks = getTasks?.() || []; } catch { tasks = []; }
    tasks.slice(0, 6).forEach((task) => {
      const title = task.title || task.content || '';
      if (!title) return;
      items.push({
        group: L.task,
        label: title,
        hint: task.done || task.completed ? '✓' : '',
        keywords: title.toLowerCase(),
        run: () => {
          close();
          document.getElementById('overviewNav')?.click();
        },
      });
    });

    return items;
  }

  function renderList() {
    if (!listEl) return;
    if (!visible.length) {
      listEl.innerHTML = `<div class="cmdk-empty">${L.noResults}</div>`;
      return;
    }
    let html = '';
    let lastGroup = '';
    visible.forEach((item, index) => {
      if (item.group !== lastGroup) {
        lastGroup = item.group;
        html += `<div class="cmdk-group">${item.group}</div>`;
      }
      const tail = item.current
        ? `<span class="cmdk-badge">${L.current}</span>`
        : (item.hint ? `<span class="cmdk-hint">${escapeHtml(item.hint)}</span>` : '');
      html += `<div class="cmdk-item" data-index="${index}" data-active="${index === active}">`
        + `<span class="cmdk-label">${escapeHtml(item.label)}</span>${tail}</div>`;
    });
    listEl.innerHTML = html;
  }

  function filter(query) {
    const q = query.trim().toLowerCase();
    visible = q
      ? entries.filter((item) => item.keywords.includes(q) || item.label.toLowerCase().includes(q))
      : entries.slice();
    active = 0;
    renderList();
  }

  function move(delta) {
    if (!visible.length) return;
    active = (active + delta + visible.length) % visible.length;
    renderList();
    listEl?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: 'nearest' });
  }

  function runActive() {
    const item = visible[active];
    if (!item) return;
    item.run();
  }

  function buildOverlay() {
    overlay = document.createElement('div');
    overlay.className = 'cmdk-overlay';
    overlay.hidden = true;
    overlay.innerHTML = `
      <div class="cmdk-panel" role="dialog" aria-modal="true">
        <input class="cmdk-input" type="text" autocomplete="off" spellcheck="false" placeholder="${L.placeholder}" />
        <div class="cmdk-list" role="listbox"></div>
        <div class="cmdk-foot">
          <span>${L.hintSelect}</span><span>${L.hintOpen}</span><span>${L.hintClose}</span>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    inputEl = overlay.querySelector('.cmdk-input');
    listEl = overlay.querySelector('.cmdk-list');

    inputEl.addEventListener('input', () => filter(inputEl.value));
    inputEl.addEventListener('keydown', (event) => {
      if (event.key === 'ArrowDown') { event.preventDefault(); move(1); }
      else if (event.key === 'ArrowUp') { event.preventDefault(); move(-1); }
      else if (event.key === 'Enter') { event.preventDefault(); runActive(); }
    });
    overlay.addEventListener('mousedown', (event) => {
      if (event.target === overlay) close();
    });
    listEl.addEventListener('click', (event) => {
      const row = event.target.closest('.cmdk-item');
      if (!row) return;
      active = Number(row.dataset.index);
      runActive();
    });
  }

  function openPalette() {
    if (!overlay) buildOverlay();
    entries = collect();
    open = true;
    overlay.hidden = false;
    inputEl.value = '';
    filter('');
    requestAnimationFrame(() => inputEl.focus());
  }

  function close() {
    if (!overlay) return;
    open = false;
    overlay.hidden = true;
  }

  const trigger = document.getElementById('cmdkTrigger');
  if (trigger) {
    const isMac = /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);
    trigger.textContent = isMac ? '⌘K' : 'Ctrl K';
    trigger.addEventListener('click', () => { if (open) close(); else openPalette(); });
  }

  document.addEventListener('keydown', (event) => {
    const key = event.key.toLowerCase();
    if ((event.metaKey || event.ctrlKey) && key === 'k') {
      event.preventDefault();
      if (open) close(); else openPalette();
      return;
    }
    if (key === 'escape' && open) close();
  });

  return { open: openPalette, close };
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[ch]));
}
// --- Global keyboard shortcuts (g-prefixed sequences, plus n / / / ?) ---

const SHORTCUT_COPY = {
  'zh-CN': {
    helpTitle: '键盘快捷键',
    helpCopy: '不离开键盘就能跑完日常工作。',
    seqHint: '先按 g，再按第二个键',
    rows: [
      ['g o', '个人总览'],
      ['g t', '工具箱'],
      ['g i', '第一个身份'],
      ['g c', 'AI 动作'],
      ['g n', '通知'],
      ['g s', '设置'],
      ['n', '新建任务'],
      ['/', '全局搜索'],
      ['Ctrl / ⌘ K', '命令面板'],
      ['?', '显示这个面板'],
      ['esc', '关闭弹层'],
    ],
  },
  'en-US': {
    helpTitle: 'Keyboard shortcuts',
    helpCopy: 'Run the day without leaving the keyboard.',
    seqHint: 'Press g, then the second key',
    rows: [
      ['g o', 'Overview'],
      ['g t', 'Toolbox'],
      ['g i', 'First identity'],
      ['g c', 'AI actions'],
      ['g n', 'Notifications'],
      ['g s', 'Settings'],
      ['n', 'New task'],
      ['/', 'Global search'],
      ['Ctrl / ⌘ K', 'Command palette'],
      ['?', 'Show this panel'],
      ['esc', 'Close overlays'],
    ],
  },
};

export function mountShortcuts({ locale = 'zh-CN' } = {}) {
  const L = SHORTCUT_COPY[locale] || SHORTCUT_COPY['zh-CN'];
  const SEQ = { o: 'overviewNav', t: 'toolboxNav', c: 'controlNav', n: 'notificationsNav', s: 'settingsNav' };
  let pendingG = false;
  let gTimer = 0;

  function showHelp() {
    const el = document.createElement('div');
    el.className = 'modal-backdrop';
    el.innerHTML = `
      <div class="modal-card" role="dialog" aria-modal="true">
        <div class="modal-header">
          <div><h2>${L.helpTitle}</h2><p>${L.helpCopy}</p></div>
          <button class="modal-close" type="button" aria-label="Close">×</button>
        </div>
        <div class="shortcut-list">
          <p class="shortcut-hint">${L.seqHint}</p>
          ${L.rows.map(([key, label]) => `<div class="shortcut-row"><kbd class="shortcut-key">${key}</kbd><span>${label}</span></div>`).join('')}
        </div>
      </div>`;
    const close = () => { el.remove(); document.removeEventListener('keydown', onEsc); };
    const onEsc = (event) => { if (event.key === 'Escape') { event.stopPropagation(); close(); } };
    el.addEventListener('click', (event) => {
      if (event.target === el || event.target.closest('.modal-close')) close();
    });
    document.addEventListener('keydown', onEsc);
    document.body.appendChild(el);
    void close;
  }

  document.addEventListener('keydown', (event) => {
    if (event.metaKey || event.ctrlKey || event.altKey) return;
    const target = event.target;
    const typing = target && (
      target.tagName === 'INPUT' || target.tagName === 'TEXTAREA'
      || target.tagName === 'SELECT' || target.isContentEditable
    );
    if (typing) return;
    // Let an open palette/overlay swallow keys first.
    if (document.querySelector('.cmdk-overlay:not([hidden])') || document.querySelector('.modal-backdrop')) return;

    const key = event.key.toLowerCase();
    if (key === '/' ) {
      event.preventDefault();
      document.getElementById('searchNav')?.click();
      window.setTimeout(() => document.getElementById('globalSearchInput')?.focus(), 60);
      return;
    }
    if (event.key === '?') {
      event.preventDefault();
      showHelp();
      return;
    }
    if (key === 'n') {
      event.preventDefault();
      document.getElementById('quickAddBtn')?.click();
      return;
    }
    if (key === 'g') {
      pendingG = true;
      window.clearTimeout(gTimer);
      gTimer = window.setTimeout(() => { pendingG = false; }, 900);
      return;
    }
    if (!pendingG) return;
    pendingG = false;
    window.clearTimeout(gTimer);
    if (key === 'i') {
      document.querySelector('#identityNav .nav-item')?.click();
      return;
    }
    const id = SEQ[key];
    if (id) document.getElementById(id)?.click();
  });
}
