const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function weekBounds() {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const next = new Date(monday);
  next.setDate(next.getDate() + 7);
  return { monday, next };
}

function isThisWeek(value) {
  if (!value) return false;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return false;
  const { monday, next } = weekBounds();
  return date >= monday && date < next;
}

/* 本地日期：后端按 Asia/Shanghai 算"今天"，前端也要同一口径，
 * 否则晚上八点后两边的"今天"会差一天。 */
function localDay(value = new Date()) {
  const d = value instanceof Date ? value : new Date(value);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const REPEAT_OPTIONS = [
  { value: 'none', label: '不重复' },
  { value: 'daily', label: '每天' },
  { value: 'workday', label: '每个工作日' },
  { value: 'shift', label: '按排班' },
  { value: 'weekly', label: '每周指定' },
];

function repeatWeekdays(task) {
  try {
    const cfg = JSON.parse(task.repeat_config || '{}');
    return Array.isArray(cfg.weekdays) ? cfg.weekdays.map(Number) : [];
  } catch (error) {
    return [];
  }
}

function repeatShiftIds(task) {
  try {
    const cfg = JSON.parse(task.repeat_config || '{}');
    return Array.isArray(cfg.shift_type_ids) ? cfg.shift_type_ids.map(Number).filter((id) => id > 0) : [];
  } catch (error) {
    return [];
  }
}

/* 间隔提醒是独立的一层，存在 task.interval_config 里，与重复规则正交 */
function intervalConfig(task) {
  try {
    const cfg = JSON.parse(task.interval_config || '{}');
    return {
      minutes: Number(cfg.minutes) || 0,
      start: typeof cfg.start === 'string' ? cfg.start.slice(0, 5) : '',
      end: typeof cfg.end === 'string' ? cfg.end.slice(0, 5) : '',
    };
  } catch (error) {
    return { minutes: 0, start: '', end: '' };
  }
}

function hasInterval(task) {
  return intervalConfig(task).minutes > 0;
}

/* 默认窗口：上班时段 09:00–18:00（跨天窗口由 end <= start 表达） */
function defaultIntervalWindow() {
  return { start: '09:00', end: '18:00' };
}

/* 窗口标签：结束早于开始就是跨午夜 */
function intervalSpanLabel(cfg) {
  if (!cfg.start || !cfg.end) return '';
  return `${cfg.start}–${cfg.end}`;
}

function intervalLabel(task) {
  const cfg = intervalConfig(task);
  if (!cfg.minutes) return '';
  const span = intervalSpanLabel(cfg);
  return span ? `每 ${cfg.minutes} 分钟 ${span}` : `每 ${cfg.minutes} 分钟`;
}

/* 下次提醒只显示 HH:MM；后端给的是本地 ISO 时间（可能带时区偏移） */
function reminderTime(value) {
  if (!value) return '';
  // 提醒时间按服务器本地时钟显示：后端给的就是 "2026-11-27T23:04+08:00"，
  // 直接取钟面时间，避免浏览器时区不同时显示成别的时刻。
  const match = /^\d{4}-\d{2}-\d{2}[T ](\d{2}:\d{2})/.exec(String(value));
  if (match) return match[1];
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
}

function repeatLabel(task, shiftNames = []) {
  if (!task.is_repeat) return '';
  if (task.repeat_kind === 'daily') return '每天';
  if (task.repeat_kind === 'workday') return '工作日';
  if (task.repeat_kind === 'shift') {
    const ids = repeatShiftIds(task);
    if (!ids.length) return '按排班';
    return shiftNames.length ? `按排班 · ${shiftNames.join('·')}` : `按排班 · ${ids.length} 种班`;
  }
  if (task.repeat_kind === 'weekly') {
    const days = repeatWeekdays(task).map((d) => WEEKDAYS[d % 7]).join('·');
    return days ? `周${days}` : '每周';
  }
  return '';
}

function dueLabel(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const now = new Date();
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return '今天';
  return `${date.getMonth() + 1}月${date.getDate()}日 周${WEEKDAYS[date.getDay()]}`;
}

export default {
  id: 'tasks',
  apiVersion: 2,

  render(ctx) {
    // 双模式：身份页只看本身份；总览页（ctx.identity 为空）看全部身份，
    // 多一行身份筛选，添加时需要选择归属身份。
    const isOverview = !ctx.identity;
    const settings = ctx.settings || {};
    const title = ctx.config?.label || (isOverview ? '待处理事项' : '待办');
    const article = document.createElement('article');
    article.className = 'module-card identity-tasks-card';
    article.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">${ctx.escape(title)}</h3>
          <p class="module-card-sub" data-task-sub>读取中…</p>
        </div>
        <button class="module-icon-button" type="button" data-tt-refresh title="刷新">↻</button>
      </div>
      <div class="task-progress" data-task-progress ${isOverview || settings.showProgress === false ? 'hidden' : ''}>
        <div class="task-progress-top">
          <span data-progress-label>本周进度</span>
          <strong data-progress-value>0 / 0</strong>
        </div>
        <div class="task-progress-track"><span data-progress-bar></span></div>
        <div class="task-progress-foot">
          <span data-progress-open>0 项未完成</span>
          <span data-progress-goal>目标 ${Number(settings.weeklyGoal) || 3} 项</span>
        </div>
      </div>
      <div class="task-filter-row">
        <button class="filter-pill active" type="button" data-tt-filter="open">未完成</button>
        <button class="filter-pill" type="button" data-tt-filter="all">全部</button>
        ${settings.showCompleted ? '<button class="filter-pill" type="button" data-tt-filter="done">已完成</button>' : ''}
      </div>
      ${isOverview ? '<div class="task-filter-row" data-tt-identity-row hidden></div>' : ''}
      <div class="module-task-list" data-task-list><p class="module-empty">读取中…</p></div>
      <form class="module-task-add" data-task-form>
        <div class="task-edit-banner" data-tt-edit-banner hidden>
          <span>正在编辑：<strong data-tt-edit-name></strong></span>
          <button type="button" class="task-row-action" data-tt-edit-cancel>取消</button>
        </div>
        ${isOverview ? '<select class="module-input" name="identity_id" required aria-label="归属身份"></select>' : ''}
        <input class="module-input" name="title" maxlength="120" placeholder="添加一项待办…" autocomplete="off" required>
        <select class="module-input module-select task-repeat-select" name="repeat_kind" aria-label="重复方式">
          ${REPEAT_OPTIONS.map((item) => `<option value="${item.value}">${item.label}</option>`).join('')}
        </select>
        <input class="module-input module-date" name="due_at" type="date" aria-label="截止日期">
        <button class="module-primary-button" type="submit" data-tt-submit>添加</button>
        <div class="task-repeat-days" data-tt-repeat-days hidden>
          ${[1, 2, 3, 4, 5, 6, 7].map((day) => `<button type="button" class="task-weekday" data-tt-weekday="${day}">${WEEKDAYS[day % 7]}</button>`).join('')}
        </div>
        <div class="task-shift-types" data-tt-shift-types hidden>
          <div class="task-shift-head">
            <span class="task-shift-title">只在哪些班种出现</span>
            <span class="task-shift-hint">可多选；不选＝全部上班班种</span>
          </div>
          <div class="task-shift-options" data-tt-shift-options></div>
        </div>
        <div class="task-interval-row" data-tt-interval>
          <label class="task-interval-toggle">
            <input type="checkbox" name="interval_on"> 间隔提醒
          </label>
          <div class="task-interval-body" data-tt-interval-body hidden>
            <label class="task-interval-field">每
              <input class="module-input task-interval-minutes" type="number" name="interval_minutes" min="5" max="1440" step="5" value="30" inputmode="numeric" aria-label="间隔分钟数">
              分钟</label>
            <div class="task-interval-presets" role="group" aria-label="常用间隔">
              <button type="button" class="task-interval-preset" data-tt-minutes="20">20 分</button>
              <button type="button" class="task-interval-preset" data-tt-minutes="30">30 分</button>
              <button type="button" class="task-interval-preset" data-tt-minutes="60">60 分</button>
            </div>
            <div class="task-interval-window">
              <input class="module-input" type="time" name="interval_start" aria-label="提醒开始时间">
              <span class="task-interval-sep">至</span>
              <input class="module-input" type="time" name="interval_end" aria-label="提醒结束时间">
            </div>
            <p class="task-interval-hint">在这条任务该做的日子（含按排班）里，这段时间内每 N 分钟提醒一次</p>
          </div>
        </div>
        <div class="task-attach" data-tt-attach>
          <div class="task-attach-chips" data-tt-attach-list></div>
          <div class="task-attach-actions">
            <button type="button" class="task-attach-btn" data-tt-add-link>${ctx.icon('shortcuts')} 链接</button>
            <label class="task-attach-btn task-attach-file">${ctx.icon('paperclip')} 文件<input type="file" data-tt-file hidden></label>
          </div>
          <div class="task-attach-linkrow" data-tt-link-row hidden>
            <input class="module-input" type="url" name="attach_url" placeholder="https://…" autocomplete="off">
            <input class="module-input task-attach-label" name="attach_label" placeholder="名称（可选）" maxlength="80" autocomplete="off">
            <button type="button" class="task-attach-btn" data-tt-link-confirm>添加</button>
          </div>
        </div>
      </form>`;
    return article;
  },

  mount(root, ctx) {
    const isOverview = !ctx.identity;
    let tasks = [];
    let identities = [];
    let filter = 'open';
    let identityFilter = 'all';
    let disposed = false;
    let busy = false;
    // 编辑态：同一个表单在"添加"和"编辑"之间切换，避免再维护一份重复的表单
    let editingId = null;

    const list = root.querySelector('[data-task-list]');
    const sub = root.querySelector('[data-task-sub]');
    const form = root.querySelector('[data-task-form]');
    const identityRow = root.querySelector('[data-tt-identity-row]');
    const settings = ctx.settings || {};
    const repeatSelect = form.elements.repeat_kind;
    const repeatDays = root.querySelector('[data-tt-repeat-days]');
    const shiftBox = root.querySelector('[data-tt-shift-types]');
    const shiftOptions = root.querySelector('[data-tt-shift-options]');
    const shiftTypesByIdentity = new Map();
    const shiftTypeRequests = new Map();
    const shiftTypeErrors = new Set();
    let selectedShiftIds = new Set();
    const intervalRow = root.querySelector('[data-tt-interval]');
    const intervalBody = root.querySelector('[data-tt-interval-body]');
    const intervalOn = form.elements.interval_on;
    const intervalMinutes = form.elements.interval_minutes;
    const editBanner = root.querySelector('[data-tt-edit-banner]');
    const editName = root.querySelector('[data-tt-edit-name]');
    const submitButton = root.querySelector('[data-tt-submit]');
    const attachBox = root.querySelector('[data-tt-attach]');
    const attachList = root.querySelector('[data-tt-attach-list]');
    const attachFile = root.querySelector('[data-tt-file]');
    const attachLinkRow = root.querySelector('[data-tt-link-row]');
    let pendingAttachments = [];
    let attachBusy = false;

    function renderAttachChips() {
      if (!attachList) return;
      attachList.innerHTML = pendingAttachments.map((a, i) => {
        const label = a.type === 'link' ? (a.label || a.url) : a.name;
        const icon = ctx.icon(a.type === 'link' ? 'shortcuts' : 'paperclip');
        const tip = a.type === 'link' ? a.url : a.name;
        return `<span class="task-attach-chip ${a.type === 'link' ? 'is-link' : 'is-file'}" title="${ctx.escape(tip)}">${icon}<span class="task-attach-chip-name">${ctx.escape(label)}</span><button type="button" class="task-attach-chip-x" data-tt-attach-remove="${i}" aria-label="移除附件">${ctx.icon('close')}</button></span>`;
      }).join('');
    }

    async function uploadAttachFile(file) {
      if (!file) return;
      if (file.size > 25 * 1024 * 1024) { ctx.toast?.('文件不能超过 25 MB'); return; }
      if (pendingAttachments.length >= 8) { ctx.toast?.('每条待办最多 8 个附件'); return; }
      attachBusy = true;
      try {
        const url = `/api/tasks/attachment?name=${encodeURIComponent(file.name)}&mime=${encodeURIComponent(file.type || '')}`;
        const resp = await fetch(url, { method: 'POST', credentials: 'same-origin', body: file, headers: { 'Content-Type': 'application/octet-stream' } });
        let payload = {}; try { payload = await resp.json(); } catch (_) {}
        if (!resp.ok) throw new Error(payload.error || `HTTP ${resp.status}`);
        pendingAttachments.push(payload.attachment);
        renderAttachChips();
      } catch (error) {
        ctx.toast?.(error.message || '上传失败');
      } finally {
        attachBusy = false;
        if (attachFile) attachFile.value = '';
      }
    }

    function syncPresetActive() {
      if (!intervalRow) return;
      intervalRow.querySelectorAll('[data-tt-minutes]').forEach((button) =>
        button.classList.toggle('active', !!intervalMinutes && String(intervalMinutes.value) === button.dataset.ttMinutes));
    }

    function fillIntervalWindow() {
      const startInput = form.elements.interval_start;
      const endInput = form.elements.interval_end;
      if (!startInput || !endInput) return;
      if (startInput.value && endInput.value) return;
      const defaults = defaultIntervalWindow();
      if (!startInput.value) startInput.value = defaults.start;
      if (!endInput.value) endInput.value = defaults.end;
    }

    function formIdentityId() {
      return isOverview ? Number(form.elements.identity_id?.value || 0) : Number(ctx.identity?.id || 0);
    }

    function shiftTypesFor(identityId) {
      return shiftTypesByIdentity.get(Number(identityId)) || [];
    }

    function shiftNamesForTask(task) {
      const types = shiftTypesFor(task.identity_id);
      return repeatShiftIds(task)
        .map((id) => types.find((type) => Number(type.id) === Number(id))?.name)
        .filter(Boolean);
    }

    async function loadShiftTypes(identityId) {
      const id = Number(identityId);
      if (!id) return [];
      if (shiftTypesByIdentity.has(id)) return shiftTypesByIdentity.get(id);
      if (shiftTypeRequests.has(id)) return shiftTypeRequests.get(id);
      const request = ctx.api(`/api/shifts/types?identity=${id}`)
        .then((data) => {
          const types = Array.isArray(data?.types) ? data.types : [];
          shiftTypesByIdentity.set(id, types);
          shiftTypeErrors.delete(id);
          return types;
        })
        .catch(() => {
          shiftTypesByIdentity.set(id, []);
          shiftTypeErrors.add(id);
          return [];
        })
        .finally(() => shiftTypeRequests.delete(id));
      shiftTypeRequests.set(id, request);
      return request;
    }

    function renderShiftOptions() {
      if (!shiftOptions) return;
      const identityId = formIdentityId();
      if (!identityId) {
        shiftOptions.innerHTML = '<span class="task-shift-empty">先选择归属身份</span>';
        return;
      }
      if (!shiftTypesByIdentity.has(identityId)) {
        shiftOptions.innerHTML = '<span class="task-shift-empty">读取班种…</span>';
        return;
      }
      if (shiftTypeErrors.has(identityId)) {
        shiftOptions.innerHTML = '<span class="task-shift-empty">班种读取失败，刷新后再试</span>';
        return;
      }
      const types = shiftTypesFor(identityId);
      if (!types.length) {
        shiftOptions.innerHTML = '<span class="task-shift-empty">这个身份还没有班种，先去日历里建一个</span>';
        return;
      }
      const valid = new Set(types.map((type) => Number(type.id)));
      selectedShiftIds.forEach((id) => { if (!valid.has(Number(id))) selectedShiftIds.delete(id); });
      shiftOptions.innerHTML = types.map((type) => {
        const id = Number(type.id);
        const active = selectedShiftIds.has(id);
        const color = /^#[0-9a-f]{3,8}$/i.test(String(type.color || '')) ? type.color : '#8a94a6';
        return `<button type="button" class="task-shift-type ${active ? 'active' : ''}" data-tt-shift-type="${id}" aria-pressed="${active}" style="--shift-dot:${ctx.escape(color)}">
          <span class="task-shift-dot" aria-hidden="true"></span>${ctx.escape(type.name)}
        </button>`;
      }).join('');
    }

    async function ensureShiftTypes() {
      if (!shiftBox || shiftBox.hidden) return;
      const identityId = formIdentityId();
      renderShiftOptions();
      if (!identityId) return;
      await loadShiftTypes(identityId);
      if (shiftBox && !shiftBox.hidden) renderShiftOptions();
    }

    function syncRepeatUi() {
      const kind = repeatSelect ? repeatSelect.value : 'none';
      form.elements.due_at.hidden = kind !== 'none';
      if (repeatDays) repeatDays.hidden = kind !== 'weekly';
      if (shiftBox) {
        shiftBox.hidden = kind !== 'shift';
        if (kind === 'shift') void ensureShiftTypes();
      }
      // 间隔提醒是叠在重复规则上的一层：不随重复方式出现/消失，只看自己的开关
      const on = !!(intervalOn && intervalOn.checked);
      if (intervalBody) intervalBody.hidden = !on;
      if (on) fillIntervalWindow();
    }

    /* 把一条已有任务填进表单，进入"编辑"态；保存走 PUT，规则/间隔/归属都能改 */
    function fillEditForm(task) {
      editingId = Number(task.id);
      form.elements.title.value = task.title || '';
      pendingAttachments = Array.isArray(task.attachments) ? task.attachments.map((a) => ({ ...a })) : [];
      renderAttachChips();
      if (attachLinkRow) attachLinkRow.hidden = true;
      if (isOverview && form.elements.identity_id) form.elements.identity_id.value = String(task.identity_id);
      const kind = task.repeat_kind || 'none';
      if (repeatSelect) repeatSelect.value = REPEAT_OPTIONS.some((option) => option.value === kind) ? kind : 'none';
      const weekdays = repeatWeekdays(task);
      repeatDays?.querySelectorAll('[data-tt-weekday]').forEach((el) => {
        el.classList.toggle('active', weekdays.includes(Number(el.dataset.ttWeekday)));
      });
      selectedShiftIds = new Set(kind === 'shift' ? repeatShiftIds(task) : []);
      form.elements.due_at.value = kind === 'none' ? String(task.due_at || '').slice(0, 10) : '';
      const cfg = intervalConfig(task);
      const on = cfg.minutes > 0;
      if (intervalOn) intervalOn.checked = on;
      if (intervalMinutes) intervalMinutes.value = on ? cfg.minutes : 30;
      if (form.elements.interval_start) form.elements.interval_start.value = on ? cfg.start : '';
      if (form.elements.interval_end) form.elements.interval_end.value = on ? cfg.end : '';
      syncRepeatUi();
      syncPresetActive();
      if (editBanner) editBanner.hidden = false;
      if (editName) editName.textContent = task.title || '';
      if (submitButton) submitButton.textContent = '保存';
      form.classList.add('is-editing');
      form.elements.title.focus();
      form.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }

    /* 退出编辑态并清空表单，回到"添加" */
    function exitEdit() {
      editingId = null;
      form.reset();
      pendingAttachments = [];
      renderAttachChips();
      if (attachLinkRow) attachLinkRow.hidden = true;
      repeatDays?.querySelectorAll('.task-weekday.active').forEach((el) => el.classList.remove('active'));
      selectedShiftIds = new Set();
      renderShiftOptions();
      if (editBanner) editBanner.hidden = true;
      if (submitButton) submitButton.textContent = '添加';
      form.classList.remove('is-editing');
      syncRepeatUi();
      syncPresetActive();
    }

    repeatSelect?.addEventListener('change', syncRepeatUi);
    repeatDays?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tt-weekday]');
      if (button) button.classList.toggle('active');
    });
    shiftOptions?.addEventListener('click', (event) => {
      const button = event.target.closest('[data-tt-shift-type]');
      if (!button) return;
      const id = Number(button.dataset.ttShiftType);
      if (!id) return;
      if (selectedShiftIds.has(id)) selectedShiftIds.delete(id);
      else selectedShiftIds.add(id);
      const active = selectedShiftIds.has(id);
      button.classList.toggle('active', active);
      button.setAttribute('aria-pressed', String(active));
    });
    form.elements.identity_id?.addEventListener('change', () => {
      selectedShiftIds = new Set();
      if (repeatSelect?.value === 'shift') {
        renderShiftOptions();
        void ensureShiftTypes();
      }
    });
    intervalRow?.addEventListener('click', (event) => {
      const preset = event.target.closest('[data-tt-minutes]');
      if (!preset || !intervalMinutes) return;
      intervalMinutes.value = preset.dataset.ttMinutes;
      syncPresetActive();
    });
    intervalMinutes?.addEventListener('input', syncPresetActive);
    intervalOn?.addEventListener('change', syncRepeatUi);
    attachBox?.addEventListener('click', (event) => {
      const removeBtn = event.target.closest('[data-tt-attach-remove]');
      if (removeBtn) {
        pendingAttachments.splice(Number(removeBtn.dataset.ttAttachRemove), 1);
        renderAttachChips();
        return;
      }
      if (event.target.closest('[data-tt-add-link]')) {
        if (attachLinkRow) {
          attachLinkRow.hidden = !attachLinkRow.hidden;
          if (!attachLinkRow.hidden) form.elements.attach_url?.focus();
        }
        return;
      }
      if (event.target.closest('[data-tt-link-confirm]')) {
        const url = (form.elements.attach_url?.value || '').trim();
        const label = (form.elements.attach_label?.value || '').trim();
        if (!/^https?:\/\//i.test(url)) { ctx.toast?.('链接要以 http:// 或 https:// 开头'); return; }
        if (pendingAttachments.length >= 8) { ctx.toast?.('每条待办最多 8 个附件'); return; }
        pendingAttachments.push({ type: 'link', url, label });
        if (form.elements.attach_url) form.elements.attach_url.value = '';
        if (form.elements.attach_label) form.elements.attach_label.value = '';
        if (attachLinkRow) attachLinkRow.hidden = true;
        renderAttachChips();
      }
    });
    attachFile?.addEventListener('change', () => { void uploadAttachFile(attachFile.files?.[0]); });
    syncRepeatUi();
    syncPresetActive();

    function weeklyStats() {
      const { monday, next } = weekBounds();
      // 周目标只算一次性任务：重复任务一天一条，算进来会被"每天喝水"刷满。
      const weekly = tasks.filter((task) => {
        if (task.is_repeat) return false;
        const date = new Date(task.due_at || task.created_at);
        return !Number.isNaN(date.getTime()) && date >= monday && date < next;
      });
      const done = weekly.filter((task) => task.done).length;
      const goal = Math.max(1, Number(settings.weeklyGoal) || 3);
      return { done, goal, open: weekly.filter((task) => !task.done).length, percent: Math.min(100, Math.round((done / goal) * 100)) };
    }

    function renderProgress() {
      if (isOverview) return;
      const stats = weeklyStats();
      root.querySelector('[data-progress-label]').textContent = '本周进度';
      root.querySelector('[data-progress-value]').textContent = `${stats.done} / ${stats.goal}`;
      root.querySelector('[data-progress-bar]').style.width = `${stats.percent}%`;
      root.querySelector('[data-progress-open]').textContent = `${stats.open} 项未完成`;
      root.querySelector('[data-progress-goal]').textContent = `目标 ${stats.goal} 项`;
    }

    function identityName(id) {
      const found = identities.find((item) => Number(item.id) === Number(id));
      return found ? found.name : '';
    }

    function renderIdentityFilters() {
      if (!isOverview || !identityRow) return;
      const open = tasks.filter((task) => !task.done);
      const pills = [{ id: 'all', label: '全部', count: open.length }]
        .concat(identities.map((item) => ({ id: String(item.id), label: item.name, count: open.filter((task) => Number(task.identity_id) === Number(item.id)).length })));
      identityRow.hidden = pills.length <= 2;
      identityRow.innerHTML = pills.map((pill) =>
        `<button class="filter-pill ${identityFilter === pill.id ? 'active' : ''}" type="button" data-tt-identity="${ctx.escape(pill.id)}">${ctx.escape(pill.label)} ${pill.count}</button>`
      ).join('');
      // 同步添加表单的身份下拉
      const select = form.elements.identity_id;
      if (select) {
        const previous = select.value;
        select.innerHTML = identities.map((item) =>
          `<option value="${Number(item.id)}">${ctx.escape(item.name)}</option>`).join('');
        if (previous && identities.some((item) => String(item.id) === previous)) select.value = previous;
      }
    }

    function taskDone(task) {
      return task.is_repeat ? !!task.effective_done : !!task.done;
    }

    function shortDay(value) {
      const date = new Date(value);
      if (Number.isNaN(date.getTime())) return '';
      return `${date.getMonth() + 1}月${date.getDate()}日`;
    }

    function visibleTasks() {
      let rows = tasks.slice();
      if (filter === 'done') rows = rows.filter((task) => taskDone(task));
      else if (filter !== 'all') rows = rows.filter((task) => !taskDone(task));
      // "今天"视图只留今天该做的；看全部时把不适用的重复任务也列出来（灰行），
      // 否则用户找不到那条任务的删除入口。
      if (filter !== 'all') rows = rows.filter((task) => !task.is_repeat || task.applies_today);
      if (isOverview && identityFilter !== 'all') rows = rows.filter((task) => String(task.identity_id) === identityFilter);
      return rows.sort((a, b) => Number(taskDone(a)) - Number(taskDone(b)) || Number(b.id) - Number(a.id));
    }

    function renderList() {
      const live = tasks.filter((task) => !task.is_repeat || task.applies_today);
      const open = live.filter((task) => !taskDone(task)).length;
      const done = live.length - open;
      sub.textContent = tasks.length ? `${open} 项未完成 · ${done} 项已完成` : '还没有待办';
      renderIdentityFilters();
      const rows = visibleTasks();
      if (!rows.length) {
        list.innerHTML = `<p class="module-empty">${tasks.length ? '这一栏是空的' : '添加第一项待办，或从设置里调整周目标。'}</p>`;
        return;
      }
      const todayStr = localDay();
      list.innerHTML = rows.map((task) => {
        const done = taskDone(task);
        const isRepeat = !!task.is_repeat;
        const idle = isRepeat && !task.applies_today;
        const due = isRepeat ? '' : dueLabel(task.due_at);
        const late = !isRepeat && !done && !!task.due_at && localDay(task.due_at) < todayStr;
        const badge = isOverview
          ? `<button class="module-task-identity" type="button" data-open-identity="${Number(task.identity_id)}">${ctx.escape(identityName(task.identity_id))}</button>`
          : '';
        const repeatBadge = isRepeat ? `<span class="task-repeat-badge">${ctx.escape(repeatLabel(task, shiftNamesForTask(task)))}</span>` : '';
        const idleBadge = idle ? '<span class="task-repeat-badge is-muted">今天不做</span>' : '';
        // 带间隔提醒的卡片不提供"补登"：它是同一天内反复催的节奏，补登某天没意义
        const isInterval = hasInterval(task);
        const reminderAt = isInterval && !done && task.applies_today ? reminderTime(task.next_reminder_at) : '';
        const intervalBadge = isInterval ? `<span class="task-repeat-badge is-interval">${ctx.escape(intervalLabel(task))}</span>` : '';
        const reminderBadge = reminderAt ? `<span class="task-reminder-badge">下次提醒 ${ctx.escape(reminderAt)}</span>` : '';
        const backfill = isRepeat && !isInterval && !done && task.missed_day
          ? `<button class="task-row-action" type="button" data-tt-backfill="${Number(task.id)}" data-tt-day="${ctx.escape(task.missed_day)}">补登 ${ctx.escape(shortDay(task.missed_day))}</button>`
          : '';
        const defer = late
          ? `<button class="task-row-action" type="button" data-tt-defer="${Number(task.id)}">顺延到今天</button>`
          : '';
        // 连续足够多天都做到了，说明它已经是习惯，提示搬去习惯模块
        const habitHint = isRepeat && task.habit_candidate
          ? `<button class="task-row-action is-strong" type="button" data-tt-to-habit="${Number(task.id)}" title="${ctx.escape(habitTitle(task))}">转成习惯</button>`
          : '';
        const attachChips = (Array.isArray(task.attachments) ? task.attachments : []).map((a) => {
          if (a.type === 'link') {
            return `<a class="task-attach-chip is-link" href="${ctx.escape(a.url)}" target="_blank" rel="noopener noreferrer" title="${ctx.escape(a.url)}">${ctx.icon('shortcuts')}<span class="task-attach-chip-name">${ctx.escape(a.label || a.url)}</span></a>`;
          }
          const kb = Math.max(1, Math.round((Number(a.size) || 0) / 1024));
          return `<a class="task-attach-chip is-file" href="/api/tasks/attachment/${ctx.escape(a.id)}" download="${ctx.escape(a.name)}" title="${ctx.escape(a.name)}（${kb} KB）">${ctx.icon('paperclip')}<span class="task-attach-chip-name">${ctx.escape(a.name)}</span></a>`;
        }).join('');
        return `<div class="module-task-row ${done ? 'is-done' : ''} ${idle ? 'is-idle' : ''}" data-task-id="${Number(task.id)}">
          <button class="task-check ${done ? 'checked' : ''}" type="button" data-tt-toggle aria-label="${done ? '标记为未完成' : '标记为完成'}">${done ? '✓' : ''}</button>
          <div class="module-task-copy">
            <span class="module-task-title">${ctx.escape(task.title)}</span>
            <span class="module-task-meta">
              ${repeatBadge}${intervalBadge}${idleBadge}${reminderBadge}
              ${due ? `<span class="module-task-due ${late ? 'is-late' : ''}">${ctx.escape(due)}</span>` : ''}
              ${backfill}${defer}${habitHint}
            </span>
            ${attachChips ? `<span class="module-task-attach">${attachChips}</span>` : ''}
          </div>
          ${badge}
          <button class="module-icon-button module-task-edit" type="button" data-tt-edit title="编辑" aria-label="编辑">✎</button>
          <button class="module-icon-button module-task-remove" type="button" data-tt-delete title="删除">×</button>
        </div>`;
      }).join('');
    }

    async function load() {
      try {
        const data = await ctx.api('/api/data');
        if (disposed) return;
        identities = data.identities || [];
        tasks = (data.tasks || []).filter((task) => isOverview || Number(task.identity_id) === Number(ctx.identity.id));
        const shiftIdentityIds = new Set(
          tasks
            .filter((task) => task.repeat_kind === 'shift' && repeatShiftIds(task).length)
            .map((task) => Number(task.identity_id))
            .filter(Boolean)
        );
        await Promise.all([...shiftIdentityIds].map(loadShiftTypes));
        if (disposed) return;
        renderProgress();
        renderList();
      } catch (error) {
        if (!disposed) {
          sub.textContent = '读取失败';
          list.innerHTML = `<p class="module-empty">${ctx.escape(error.message || '读取失败')}</p>`;
        }
      }
    }

    async function toggle(id) {
      if (busy) return;
      const task = tasks.find((item) => Number(item.id) === Number(id));
      if (!task) return;
      busy = true;
      try {
        if (task.is_repeat) {
          // 重复任务勾的是"今天"，模板行本身不变
          const next = task.effective_done ? 'clear' : 'done';
          await ctx.api(`/api/tasks/${Number(id)}/day`, 'POST', { state: next });
          task.effective_done = next === 'done';
          task.today_state = next === 'done' ? 'done' : '';
          if (next === 'done') task.missed_day = '';
        } else {
          await ctx.api(`/api/tasks/${Number(id)}`, 'PUT', { done: !task.done });
          task.done = task.done ? 0 : 1;
        }
        renderProgress();
        renderList();
      } catch (error) {
        ctx.toast?.(error.message || '更新失败');
      } finally {
        busy = false;
      }
    }

    async function backfill(id, day) {
      if (busy || !day) return;
      busy = true;
      try {
        await ctx.api(`/api/tasks/${Number(id)}/day`, 'POST', { day, state: 'done' });
        await load();
        ctx.toast?.(`已补登 ${shortDay(day)}`);
      } catch (error) {
        ctx.toast?.(error.message || '补登失败');
      } finally {
        busy = false;
      }
    }

    function habitTitle(task) {
      const stats = task.habit_stats;
      if (!stats) return '';
      return `${stats.days} 天里完成 ${stats.done} 天，近两周 ${Math.round(stats.recent_rate * 100)}%，最长中断 ${stats.max_miss} 天`;
    }

    async function convertToHabit(id) {
      if (busy) return;
      const task = tasks.find((item) => Number(item.id) === Number(id));
      if (!task) return;
      const ok = window.confirm(`把「${task.title}」转成习惯？\n历史打卡会一起搬过去，这条待办会被移除。`);
      if (!ok) return;
      busy = true;
      try {
        const result = await ctx.api(`/api/tasks/${Number(id)}/to-habit`, 'POST', {});
        ctx.toast?.(`已转成习惯，回填 ${result.backfilled || 0} 天记录`);
        setTimeout(() => window.location.reload(), 900);
      } catch (error) {
        ctx.toast?.(error.message || '转换失败');
      } finally {
        busy = false;
      }
    }

    async function deferToToday(id) {
      if (busy) return;
      busy = true;
      try {
        const result = await ctx.api(`/api/tasks/${Number(id)}/defer`, 'POST', {});
        const task = tasks.find((item) => Number(item.id) === Number(id));
        if (task && result.task) task.due_at = result.task.due_at;
        renderList();
      } catch (error) {
        ctx.toast?.(error.message || '顺延失败');
      } finally {
        busy = false;
      }
    }

    async function remove(id) {
      if (busy) return;
      busy = true;
      try {
        await ctx.api(`/api/tasks/${Number(id)}`, 'DELETE');
        if (editingId !== null && Number(editingId) === Number(id)) exitEdit();
        tasks = tasks.filter((item) => Number(item.id) !== Number(id));
        renderProgress();
        renderList();
      } catch (error) {
        ctx.toast?.(error.message || '删除失败');
      } finally {
        busy = false;
      }
    }

    root.addEventListener('click', (event) => {
      const filterButton = event.target.closest('[data-tt-filter]');
      if (filterButton) {
        filter = filterButton.dataset.ttFilter;
        root.querySelectorAll('[data-tt-filter]').forEach((button) => button.classList.toggle('active', button === filterButton));
        renderList();
        return;
      }
      const identityButton = event.target.closest('[data-tt-identity]');
      if (identityButton) {
        identityFilter = identityButton.dataset.ttIdentity;
        renderList();
        return;
      }
      const backfillButton = event.target.closest('[data-tt-backfill]');
      if (backfillButton) {
        backfill(backfillButton.dataset.ttBackfill, backfillButton.dataset.ttDay);
        return;
      }
      const habitButton = event.target.closest('[data-tt-to-habit]');
      if (habitButton) {
        convertToHabit(habitButton.dataset.ttToHabit);
        return;
      }
      const deferButton = event.target.closest('[data-tt-defer]');
      if (deferButton) {
        deferToToday(deferButton.dataset.ttDefer);
        return;
      }
      const toggleButton = event.target.closest('[data-tt-toggle]');
      if (toggleButton) {
        toggle(Number(toggleButton.closest('[data-task-id]').dataset.taskId));
        return;
      }
      if (event.target.closest('[data-tt-edit-cancel]')) {
        exitEdit();
        return;
      }
      const editButton = event.target.closest('[data-tt-edit]');
      if (editButton) {
        const id = Number(editButton.closest('[data-task-id]').dataset.taskId);
        const task = tasks.find((item) => Number(item.id) === id);
        if (task) fillEditForm(task);
        return;
      }
      const deleteButton = event.target.closest('[data-tt-delete]');
      if (deleteButton) {
        remove(Number(deleteButton.closest('[data-task-id]').dataset.taskId));
        return;
      }
      if (event.target.closest('[data-tt-refresh]')) load();
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (busy || attachBusy) return;
      const title = form.elements.title.value.trim();
      if (!title) return;
      const identityId = isOverview ? Number(form.elements.identity_id.value) : Number(ctx.identity.id);
      if (!identityId) { ctx.toast?.('请选择归属身份'); return; }
      const repeatKind = repeatSelect ? repeatSelect.value : 'none';
      const weekdays = [...(repeatDays ? repeatDays.querySelectorAll('.task-weekday.active') : [])].map((el) => Number(el.dataset.ttWeekday));
      if (repeatKind === 'weekly' && !weekdays.length) { ctx.toast?.('选一下每周哪几天'); return; }
      // 前端先拦一道，后端 clean_repeat 还会再校验一次
      // 间隔提醒独立于重复方式：勾了就校验，因此能和"按排班/每个工作日"叠加
      let intervalCfg = null;
      if (intervalOn && intervalOn.checked) {
        const minutes = Number(form.elements.interval_minutes.value);
        if (!Number.isInteger(minutes) || minutes < 5 || minutes > 1440) { ctx.toast?.('间隔分钟数需为 5–1440 的整数'); return; }
        const start = form.elements.interval_start.value || '';
        const end = form.elements.interval_end.value || '';
        if (!start || !end) { ctx.toast?.('设置提醒的开始和结束时间'); return; }
        if (start === end) { ctx.toast?.('开始和结束时间不能相同'); return; }
        intervalCfg = { minutes, start, end };
      }
      busy = true;
      try {
        const payload = {
          identity_id: identityId,
          title,
          due_at: repeatKind === 'none' ? (form.elements.due_at.value || '') : '',
          repeat_kind: repeatKind,
        };
        payload.attachments = pendingAttachments;
        if (repeatKind === 'weekly') payload.repeat_config = { weekdays };
        if (repeatKind === 'shift' && selectedShiftIds.size) {
          payload.repeat_config = { shift_type_ids: [...selectedShiftIds].sort((a, b) => a - b) };
        }
        // 总是发：取消勾选时传 {} 才会把这一层关掉
        payload.interval_config = intervalCfg || {};
        const wasEditing = editingId;
        if (wasEditing) {
          await ctx.api(`/api/tasks/${Number(wasEditing)}`, 'PUT', payload);
          exitEdit();
          await load();
          ctx.toast?.('已保存');
        } else {
          await ctx.api('/api/tasks', 'POST', payload);
          form.reset();
          pendingAttachments = [];
          renderAttachChips();
          if (attachLinkRow) attachLinkRow.hidden = true;
          repeatDays?.querySelectorAll('.task-weekday.active').forEach((el) => el.classList.remove('active'));
          selectedShiftIds = new Set();
          renderShiftOptions();
          syncRepeatUi();
          syncPresetActive();
          await load();
          form.elements.title.focus();
        }
      } catch (error) {
        ctx.toast?.(error.message || '添加失败');
      } finally {
        busy = false;
      }
    });

    load();
    return () => { disposed = true; };
  },
};
