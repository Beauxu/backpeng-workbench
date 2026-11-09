const VARIANTS = [
  ['soft', '柔和'],
  ['solid', '实色'],
  ['glass', '玻璃'],
  ['outline', '描边'],
];

const DEFAULTS = {
  label: '',
  variant: 'soft',
  accent: '',
  background: '',
  backgroundNight: '',
  radius: 18,
  opacity: 1,
  locked: false,
  lockedSize: false,
  hiddenDesktop: false,
  hiddenMobile: false,
};

function clone(value) {
  return JSON.parse(JSON.stringify(value ?? {}));
}

function normalizeAppearance(value) {
  const result = {
    variant: VARIANTS.some(([key]) => key === value.variant) ? value.variant : DEFAULTS.variant,
    radius: Number.isInteger(value.radius) ? Math.max(0, Math.min(40, value.radius)) : DEFAULTS.radius,
    opacity: typeof value.opacity === 'number' ? Math.max(.55, Math.min(1, value.opacity)) : DEFAULTS.opacity,
    locked: Boolean(value.locked),
    lockedSize: Boolean(value.lockedSize),
    hiddenDesktop: Boolean(value.hiddenDesktop),
    hiddenMobile: Boolean(value.hiddenMobile),
  };
  if (typeof value.label === 'string') result.label = value.label.slice(0, 80);
  for (const key of ['accent', 'background', 'backgroundNight']) {
    if (/^#[0-9a-fA-F]{6}$/.test(value[key] || '')) result[key] = value[key].toLowerCase();
  }
  return result;
}

function scheduleHtml(value, esc) {
  const schedule = value && typeof value === 'object' ? value : { kind: 'daily', days: [1, 2, 3, 4, 5, 6, 7] };
  const days = Array.isArray(schedule.days) && schedule.days.length ? schedule.days : [1, 2, 3, 4, 5, 6, 7];
  return `<div class="ms-schedule" data-schedule>
    <div class="ms-segmented">
      <button type="button" class="${schedule.kind === 'daily' ? 'active' : ''}" data-schedule-kind="daily">每天</button>
      <button type="button" class="${schedule.kind === 'weekly' ? 'active' : ''}" data-schedule-kind="weekly">每周</button>
    </div>
    <div class="ms-days">
      ${[1, 2, 3, 4, 5, 6, 7].map((day) => `<button type="button" class="${days.includes(day) ? 'active' : ''}" data-schedule-day="${day}">${['一', '二', '三', '四', '五', '六', '日'][day - 1]}</button>`).join('')}
    </div>
    <p class="ms-help">${esc('选中的星期会出现在打卡与连续天数计算中。')}</p>
  </div>`;
}

function fieldHtml(item, value, esc) {
  const id = `ms-${item.key}-${Math.random().toString(36).slice(2, 7)}`;
  const label = `<label class="ms-label" for="${id}">${esc(item.label || item.key)}</label>`;
  const hint = item.type === 'range' ? `<span class="ms-value" data-range-value>${esc(String(value))}</span>` : '';
  if (item.type === 'textarea') {
    return `<div class="ms-field">${label}<textarea class="ms-input" id="${id}" data-setting="${esc(item.key)}" rows="3" maxlength="${item.maxlength || 2000}">${esc(String(value ?? ''))}</textarea></div>`;
  }
  if (item.type === 'number' || item.type === 'range') {
    return `<div class="ms-field">${label}<div class="ms-range-row">${hint}<input class="ms-input ${item.type === 'range' ? 'ms-range' : ''}" id="${id}" type="${item.type}" data-setting="${esc(item.key)}" value="${Number(value) || 0}" min="${item.min ?? 0}" max="${item.max ?? 100}" step="${item.type === 'range' ? 1 : 1}"></div></div>`;
  }
  if (item.type === 'checkbox') {
    return `<label class="ms-check"><input type="checkbox" data-setting="${esc(item.key)}" ${value ? 'checked' : ''}> <span>${esc(item.label || item.key)}</span></label>`;
  }
  if (item.type === 'select') {
    return `<div class="ms-field">${label}<select class="ms-input" id="${id}" data-setting="${esc(item.key)}">${(item.options || []).map((option) => `<option value="${esc(option)}" ${option === value ? 'selected' : ''}>${esc(option)}</option>`).join('')}</select></div>`;
  }
  if (item.type === 'color') {
    return `<div class="ms-field">${label}<div class="ms-color-row"><input type="color" value="${/^#[0-9a-fA-F]{6}$/.test(value) ? value : '#f99732'}" data-setting="${esc(item.key)}"><input class="ms-input" data-setting-text="${esc(item.key)}" value="${esc(value || '')}" maxlength="7" placeholder="#f99732"></div></div>`;
  }
  if (item.type === 'multiselect') {
    return `<div class="ms-field"><span class="ms-label">${esc(item.label || item.key)}</span><div class="ms-checks">${(item.options || []).map((option) => `<label class="ms-check"><input type="checkbox" data-multi="${esc(item.key)}" value="${esc(option)}" ${Array.isArray(value) && value.includes(option) ? 'checked' : ''}> <span>${esc(option)}</span></label>`).join('')}</div></div>`;
  }
  if (item.type === 'order') {
    const order = Array.isArray(value) && value.length ? value.slice() : (item.options || []).slice();
    for (const option of item.options || []) if (!order.includes(option)) order.push(option);
    return `<div class="ms-field"><span class="ms-label">${esc(item.label || item.key)}</span><div class="ms-order-list" data-order="${esc(item.key)}">${order.map((option) => `<div class="ms-order-item" data-order-value="${esc(option)}" draggable="true"><span class="ms-order-grip">⠿</span><span>${esc(option)}</span><button type="button" data-order-up title="上移">↑</button><button type="button" data-order-down title="下移">↓</button></div>`).join('')}</div><p class="ms-help">拖动或点箭头调整显示顺序。</p></div>`;
  }
  if (item.type === 'schedule') {
    return `<div class="ms-field"><span class="ms-label">${esc(item.label || item.key)}</span>${scheduleHtml(value, esc)}</div>`;
  }
  if (item.type === 'time' || item.type === 'date') {
    return `<div class="ms-field">${label}<input class="ms-input" id="${id}" type="${item.type}" data-setting="${esc(item.key)}" value="${esc(value || '')}"></div>`;
  }
  return `<div class="ms-field">${label}<input class="ms-input" id="${id}" type="text" data-setting="${esc(item.key)}" value="${esc(value ?? '')}" maxlength="${item.maxlength || 200}"></div>`;
}

function collectSettings(dialog, schema) {
  const result = {};
  for (const item of schema) {
    const key = item.key;
    if (item.type === 'multiselect') {
      result[key] = [...dialog.querySelectorAll(`[data-multi="${CSS.escape(key)}"]:checked`)].map((input) => input.value);
    } else if (item.type === 'order') {
      result[key] = [...dialog.querySelectorAll(`[data-order="${CSS.escape(key)}"] [data-order-value]`)].map((node) => node.dataset.orderValue);
    } else if (item.type === 'schedule') {
      const root = dialog.querySelector('[data-schedule]');
      const active = root?.querySelector('[data-schedule-kind].active');
      const days = [...(root?.querySelectorAll('[data-schedule-day].active') || [])].map((node) => Number(node.dataset.scheduleDay));
      result[key] = { kind: active?.dataset.scheduleKind || 'daily', days: days.length ? days : [1, 2, 3, 4, 5, 6, 7] };
    } else if (item.type === 'checkbox') {
      result[key] = Boolean(dialog.querySelector(`[data-setting="${CSS.escape(key)}"]`)?.checked);
    } else {
      const input = dialog.querySelector(`[data-setting="${CSS.escape(key)}"]`);
      if (!input) continue;
      result[key] = item.type === 'number' || item.type === 'range' ? Number(input.value) : input.value.trim();
    }
  }
  return result;
}

export function openModuleSettingsDialog({ config, definition, onApply, onSave, onCancel, escape }) {
  const esc = escape || ((value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char])));
  const schema = definition.settings || [];
  let appearance = normalizeAppearance(config || {});
  let settings = clone((config || {}).settings || definition.settings_defaults || {});
  let tab = schema.length ? 'content' : 'appearance';
  let saved = false;

  const backdrop = document.createElement('div');
  backdrop.className = 'ms-backdrop';
  backdrop.innerHTML = `<div class="ms-dialog" role="dialog" aria-modal="true" aria-label="${esc(definition.name)}设置">
    <header class="ms-head">
      <div><h2>${esc(definition.name)}</h2><p>${esc(definition.description || '')}</p></div>
      <button class="ms-close" type="button" data-ms-close aria-label="关闭">×</button>
    </header>
    <nav class="ms-tabs">${schema.length ? '<button type="button" data-ms-tab="content" class="active">内容</button>' : ''}<button type="button" data-ms-tab="appearance" class="${schema.length ? '' : 'active'}">外观</button><button type="button" data-ms-tab="behavior">行为</button></nav>
    <div class="ms-body" data-ms-body></div>
    <footer class="ms-foot"><button type="button" class="ms-secondary" data-ms-close>取消</button><button type="button" class="ms-primary" data-ms-save>保存</button></footer>
  </div>`;
  document.body.appendChild(backdrop);

  const body = backdrop.querySelector('[data-ms-body]');

  function renderTab() {
    backdrop.querySelectorAll('[data-ms-tab]').forEach((button) => button.classList.toggle('active', button.dataset.msTab === tab));
    if (tab === 'content') {
      body.innerHTML = schema.length ? schema.map((item) => fieldHtml(item, settings[item.key] ?? item.default, esc)).join('') : '<p class="ms-help">这个模块没有内容设置。</p>';
    } else if (tab === 'appearance') {
      body.innerHTML = `
        <div class="ms-field"><label class="ms-label" for="ms-label">模块名称</label><input class="ms-input" id="ms-label" data-appearance="label" value="${esc(appearance.label || '')}" maxlength="80" placeholder="使用模块默认名称"></div>
        <div class="ms-field"><label class="ms-label" for="ms-variant">外壳</label><select class="ms-input" id="ms-variant" data-appearance="variant">${VARIANTS.map(([key, name]) => `<option value="${key}" ${appearance.variant === key ? 'selected' : ''}>${name}</option>`).join('')}</select></div>
        <div class="ms-field"><label class="ms-label">强调色</label><div class="ms-color-row"><input type="color" data-appearance="accent" value="${appearance.accent || '#f99732'}"><input class="ms-input" data-appearance-text="accent" value="${esc(appearance.accent || '')}" maxlength="7" placeholder="跟随主题"></div></div>
        <div class="ms-field"><label class="ms-label">浅色背景</label><div class="ms-color-row"><input type="color" data-appearance="background" value="${appearance.background || '#fffdf9'}"><input class="ms-input" data-appearance-text="background" value="${esc(appearance.background || '')}" maxlength="7" placeholder="默认"></div></div>
        <div class="ms-field"><label class="ms-label">夜间背景</label><div class="ms-color-row"><input type="color" data-appearance="backgroundNight" value="${appearance.backgroundNight || '#211d19'}"><input class="ms-input" data-appearance-text="backgroundNight" value="${esc(appearance.backgroundNight || '')}" maxlength="7" placeholder="默认"></div></div>
        <div class="ms-field"><label class="ms-label">圆角<span class="ms-value" data-range-label="radius">${appearance.radius}</span></label><input class="ms-range" type="range" min="0" max="40" value="${appearance.radius}" data-appearance="radius"></div>
        <div class="ms-field"><label class="ms-label">不透明度<span class="ms-value" data-range-label="opacity">${Math.round(appearance.opacity * 100)}%</span></label><input class="ms-range" type="range" min="55" max="100" value="${Math.round(appearance.opacity * 100)}" data-appearance="opacity"></div>`;
    } else {
      body.innerHTML = `
        <label class="ms-check"><input type="checkbox" data-appearance="locked" ${appearance.locked ? 'checked' : ''}> <span>锁定位置</span></label>
        <label class="ms-check"><input type="checkbox" data-appearance="lockedSize" ${appearance.lockedSize ? 'checked' : ''}> <span>锁定尺寸</span></label>
        <label class="ms-check"><input type="checkbox" data-appearance="hiddenDesktop" ${appearance.hiddenDesktop ? 'checked' : ''}> <span>桌面布局隐藏</span></label>
        <label class="ms-check"><input type="checkbox" data-appearance="hiddenMobile" ${appearance.hiddenMobile ? 'checked' : ''}> <span>手机布局隐藏</span></label>
        <p class="ms-help">隐藏只影响当前布局，不会删除模块或数据。</p>`;
    }
  }

  function readAppearance() {
    const result = { ...appearance };
    for (const input of body.querySelectorAll('[data-appearance]')) {
      const key = input.dataset.appearance;
      if (input.type === 'checkbox') result[key] = input.checked;
      else if (key === 'radius') result[key] = Number(input.value);
      else if (key === 'opacity') result[key] = Number(input.value) / 100;
      else result[key] = input.value.trim();
    }
    return normalizeAppearance(result);
  }

  function syncSettings() {
    if (tab !== 'content' || !schema.length) return;
    settings = collectSettings(body, schema);
  }

  function applyPreview() {
    if (tab !== 'appearance') return;
    const next = readAppearance();
    const radius = body.querySelector('[data-range-label="radius"]');
    const opacity = body.querySelector('[data-range-label="opacity"]');
    if (radius) radius.textContent = next.radius;
    if (opacity) opacity.textContent = `${Math.round(next.opacity * 100)}%`;
    onApply?.(next);
  }

  body.addEventListener('input', (event) => {
    if (event.target.matches('[data-setting],[data-multi]')) syncSettings();
    if (event.target.matches('[data-appearance]')) {
      appearance = readAppearance();
      applyPreview();
    }
    const textKey = event.target.dataset.appearanceText;
    if (textKey) {
      const picker = body.querySelector(`[data-appearance="${CSS.escape(textKey)}"]`);
      if (/^#[0-9a-fA-F]{6}$/.test(event.target.value) && picker) picker.value = event.target.value;
      appearance = readAppearance();
      applyPreview();
    }
    if (event.target.matches('[data-range-value]')) event.target.textContent = event.target.value;
    if (event.target.matches('.ms-range')) {
      const valueNode = event.target.closest('.ms-field')?.querySelector('[data-range-value]');
      if (valueNode) valueNode.textContent = event.target.value;
    }
  });

  body.addEventListener('click', (event) => {
    const kind = event.target.closest('[data-schedule-kind]');
    if (kind) {
      body.querySelectorAll('[data-schedule-kind]').forEach((button) => button.classList.toggle('active', button === kind));
      syncSettings();
      return;
    }
    const day = event.target.closest('[data-schedule-day]');
    if (day) {
      day.classList.toggle('active');
      syncSettings();
      return;
    }
    const up = event.target.closest('[data-order-up]');
    const down = event.target.closest('[data-order-down]');
    if (up || down) {
      const item = event.target.closest('[data-order-value]');
      if (down) item.parentNode.insertBefore(item.nextElementSibling, item);
      else item.parentNode.insertBefore(item, item.previousElementSibling);
      syncSettings();
    }
  });

  let dragItem = null;
  body.addEventListener('dragstart', (event) => {
    const item = event.target.closest('[data-order-value]');
    if (!item) return;
    dragItem = item;
    item.classList.add('is-dragging');
    event.dataTransfer.effectAllowed = 'move';
  });
  body.addEventListener('dragover', (event) => {
    if (!dragItem) return;
    event.preventDefault();
    const target = event.target.closest('[data-order-value]');
    if (!target || target === dragItem) return;
    const box = target.getBoundingClientRect();
    target.parentNode.insertBefore(dragItem, event.clientY > box.top + box.height / 2 ? target.nextSibling : target);
  });
  body.addEventListener('dragend', () => {
    dragItem?.classList.remove('is-dragging');
    dragItem = null;
    syncSettings();
  });

  function close(commit = false) {
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
    if (!commit && !saved) onCancel?.();
  }

  function onKey(event) {
    if (event.key === 'Escape') close();
  }

  backdrop.addEventListener('click', (event) => {
    if (event.target === backdrop || event.target.closest('[data-ms-close]')) close();
    const tabButton = event.target.closest('[data-ms-tab]');
    if (tabButton) {
      syncSettings();
      if (tab === 'appearance') appearance = readAppearance();
      tab = tabButton.dataset.msTab;
      renderTab();
    }
    if (event.target.closest('[data-ms-save]')) {
      syncSettings();
      if (tab === 'appearance') appearance = readAppearance();
      const merged = { ...config, ...schema.length ? { settings } : {}, ...appearance };
      saved = true;
      onSave?.(merged);
      close(true);
    }
  });
  document.addEventListener('keydown', onKey);
  renderTab();
  return { close };
}