/* 排班表模块：月历上点一天就标班，班种（名字+颜色）自己定。
 * 后端走 /api/shifts/*，按身份隔离。
 *
 * 交互约定：
 * - 单击一天：日期旁弹出选择器，选完立即落色，不再整月重拉。
 * - 批量：点「批量」进入画笔模式，桌面可拖过多天，手机连续点选；
 *   松手/停顿后一次批量保存，底部可撤销。
 * - 选择器在桌面是锚定浮层，窄屏是底部抽屉；点外部、Esc、翻月都会关闭。
 */

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];
const WEEK_LONG = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'];

/* 本地日期。原来用 toISOString()，在东八区晚上八点后会把"今天"算成前一天。 */
function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function parseDay(key) {
  const [y, m, d] = String(key || '').split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1);
}

function monthOf(key) {
  return String(key || '').slice(0, 7);
}

function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
function firstWeekday(y, m) { return (new Date(y, m - 1, 1).getDay() + 6) % 7; } // 周一=0
function weekdayLong(key) { return WEEK_LONG[parseDay(key).getDay()] || ''; }
function clamp(value, min, max) { return Math.min(max, Math.max(min, value)); }

/* 浅色班种自动用深色字，避免白字贴在浅黄/浅粉上看不清。 */
function inkForColor(color) {
  const raw = String(color || '').trim();
  const match = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.exec(raw);
  let r = 249;
  let g = 151;
  let b = 50;
  if (match) {
    let hex = match[1];
    if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
    r = parseInt(hex.slice(0, 2), 16);
    g = parseInt(hex.slice(2, 4), 16);
    b = parseInt(hex.slice(4, 6), 16);
  }
  const luminance = (r * 299 + g * 587 + b * 114) / 1000;
  return luminance > 160 ? '#2a2119' : '#fff';
}

/* 只有「算休息」需要显式标出来。历史上的 auto 与 work 判定完全相同，
 * 都算上班，所以这里不再区分，列表里也不打标签（不打标签 = 算上班）。 */
const KIND_LABEL = { auto: '', work: '', off: '算休息' };

export default {
  id: 'shifts',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('article');
    root.className = 'module-card shift-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">${ctx.escape(ctx.config?.label || '日历')}</h3>
          <p class="module-card-sub" data-shift-sub></p>
        </div>
        <div class="cust-actions">
          <button class="module-icon-button" type="button" data-shift-prev title="上个月">‹</button>
          <button class="button small shift-today-btn" type="button" data-shift-today>今天</button>
          <button class="module-icon-button" type="button" data-shift-next title="下个月">›</button>
          <button class="button small shift-batch-btn" type="button" data-shift-batch title="批量标班">批量</button>
          <button class="module-icon-button" type="button" data-shift-types title="管理班种">${ctx.icon('settings')}</button>
        </div>
      </div>
      <div class="shift-week">${WEEK.map((w) => `<span>${w}</span>`).join('')}</div>
      <div class="shift-brushbar" data-shift-brushbar hidden></div>
      <div class="shift-calendar">
        <div class="shift-grid" data-shift-grid role="group" aria-label="月历"></div>
        <div class="shift-state" data-shift-state hidden></div>
      </div>
      <div class="shift-legend" data-shift-legend></div>
      <div class="shift-undo" data-shift-undo-bar hidden>
        <span data-shift-undo-text></span>
        <button type="button" data-shift-undo>撤销</button>
      </div>
      <div class="shift-sr" role="status" aria-live="polite" data-shift-status></div>`;
    return root;
  },

  mount(element, ctx) {
    const identityId = Number(ctx.identity.id);
    const grid = element.querySelector('[data-shift-grid]');
    const legend = element.querySelector('[data-shift-legend]');
    const sub = element.querySelector('[data-shift-sub]');
    const stateEl = element.querySelector('[data-shift-state]');
    const brushbar = element.querySelector('[data-shift-brushbar]');
    const undoBar = element.querySelector('[data-shift-undo-bar]');
    const undoText = element.querySelector('[data-shift-undo-text]');
    const status = element.querySelector('[data-shift-status]');
    const batchBtn = element.querySelector('[data-shift-batch]');
    const esc = ctx.escape;

    let types = [];
    let days = {};
    let notes = {};
    let viewYear;
    let viewMonth;
    let selectedDate = localDay();
    let loading = false;
    let loadSeq = 0;
    let loadError = '';
    let disposed = false;
    let managing = false;
    let draft = null; // null = 新增；有 id = 正在编辑
    let deleteId = null; // 正在确认删除的班种
    let batchMode = false;
    let brushTypeId = null;
    let brushClear = false;
    let lastTypeId = null;
    let pending = new Map(); // day -> 操作前的 type_id
    let flushTimer = null;
    let flushing = false;
    let undoState = null;
    let undoTimer = null;
    let dragState = null;
    let batchClickGuardUntil = 0;
    let picker = null;
    let focusAfterLoad = '';

    const now = new Date();
    viewYear = now.getFullYear();
    viewMonth = now.getMonth() + 1;

    /* 让 data URL 里的颜色落到 CSS 变量上；CSP 不允许 HTML 里的 style=""。 */
    function paintColors(scope) {
      const nodes = [];
      if (scope.matches?.('[data-shift-color]')) nodes.push(scope);
      nodes.push(...scope.querySelectorAll('[data-shift-color]'));
      nodes.forEach((el) => {
        const color = el.getAttribute('data-shift-color');
        if (!color) return;
        el.style.setProperty('--shift-color', color);
        el.style.setProperty('--shift-ink', inkForColor(color));
      });
    }

    function isInView(day) {
      return monthOf(day) === `${viewYear}-${String(viewMonth).padStart(2, '0')}`;
    }

    function typeById(id) {
      return types.find((t) => Number(t.id) === Number(id)) || null;
    }

    function findType(id) {
      return typeById(id);
    }

    function setStatus(text) {
      if (!status) return;
      status.textContent = text;
      window.setTimeout(() => {
        if (status.textContent === text) status.textContent = '';
      }, 2200);
    }

    function showToast(message, kind = 'error') {
      try { ctx.toast?.(message, kind); } catch (_) { /* 没有 toast 的宿主忽略 */ }
    }

    function hideUndo() {
      if (undoTimer) window.clearTimeout(undoTimer);
      undoTimer = null;
      undoState = null;
      if (undoBar) undoBar.hidden = true;
    }

    function showUndo(label, entries) {
      if (!entries.length) return;
      if (undoTimer) window.clearTimeout(undoTimer);
      undoState = { entries };
      undoText.textContent = label;
      undoBar.hidden = false;
      undoTimer = window.setTimeout(hideUndo, 6000);
    }

    function updateBatchButton() {
      if (!batchBtn) return;
      batchBtn.textContent = batchMode ? '退出' : '批量';
      batchBtn.classList.toggle('is-active', batchMode);
      element.classList.toggle('is-batching', batchMode);
    }

    function updateMeta() {
      if (managing) return;
      const monthLabel = `${viewYear}年${viewMonth}月`;
      const today = localDay();
      const todayMarked = days[today];
      const count = Object.keys(days).length;
      const inThisMonth = monthOf(today) === `${viewYear}-${String(viewMonth).padStart(2, '0')}`;
      let tail;
      if (loading) tail = '读取中…';
      else if (loadError) tail = '读取失败';
      else if (count === 0) tail = '这个月还没排班';
      else if (inThisMonth) tail = todayMarked ? `今天：${todayMarked.name}` : '今天没排班';
      else tail = `${count} 天已排`;
      sub.innerHTML = `<strong class="shift-month">${esc(monthLabel)}</strong><span class="shift-sub-tail"> · ${esc(tail)}</span>`;
      sub.title = tail;
    }

    function updateState() {
      if (!stateEl) return;
      if (loading) {
        stateEl.hidden = false;
        stateEl.className = 'shift-state is-loading';
        stateEl.innerHTML = '<span class="shift-spinner" aria-hidden="true"></span><span>读取中…</span>';
        return;
      }
      if (loadError) {
        stateEl.hidden = false;
        stateEl.className = 'shift-state is-error';
        stateEl.innerHTML = `<span>${esc(loadError)}</span><button type="button" class="button small" data-shift-retry>重试</button>`;
        return;
      }
      stateEl.hidden = true;
      stateEl.innerHTML = '';
      stateEl.className = 'shift-state';
    }

    function dayLabel(day, shift, note) {
      const date = parseDay(day);
      const today = day === localDay();
      return `${date.getMonth() + 1}月${date.getDate()}日 ${weekdayLong(day)}${today ? '，今天' : ''}，${shift ? `班次：${shift.name}` : '未排班'}${note ? `，备注：${note}` : ''}`;
    }

    function dayButtonHtml(day, d) {
      const shift = days[day];
      const isToday = day === localDay();
      const isSelected = day === selectedDate;
      const date = parseDay(day);
      const weekend = date.getDay() === 0 || date.getDay() === 6;
      return `<button type="button" class="shift-day ${isToday ? 'today' : ''} ${shift ? 'marked' : ''} ${isSelected ? 'is-selected' : ''} ${weekend ? 'weekend' : ''} ${notes[day] ? 'has-note' : ''}"
        role="button" data-shift-day="${day}"${shift ? ` data-shift-color="${esc(shift.color)}"` : ''}
        aria-label="${esc(dayLabel(day, shift, notes[day]))}"${isToday ? ' aria-current="date"' : ''} aria-selected="${isSelected ? 'true' : 'false'}"
        tabindex="${isSelected ? '0' : '-1'}">
        <span class="shift-num">${d}</span>
        ${shift ? `<span class="shift-tag">${esc(shift.name)}</span>` : ''}
        ${notes[day] ? '<span class="shift-note-dot" aria-hidden="true"></span>' : ''}
      </button>`;
    }

    function updateDayCell(day) {
      const btn = grid.querySelector(`[data-shift-day="${day}"]`);
      if (!btn) return;
      const shift = days[day];
      btn.classList.toggle('marked', Boolean(shift));
      btn.classList.toggle('is-selected', day === selectedDate);
      btn.classList.toggle('has-note', Boolean(notes[day]));
      let dot = btn.querySelector('.shift-note-dot');
      if (notes[day]) {
        if (!dot) {
          dot = document.createElement('span');
          dot.className = 'shift-note-dot';
          dot.setAttribute('aria-hidden', 'true');
          btn.appendChild(dot);
        }
      } else {
        dot?.remove();
      }
      if (shift) {
        btn.dataset.shiftColor = shift.color;
        let tag = btn.querySelector('.shift-tag');
        if (!tag) {
          tag = document.createElement('span');
          tag.className = 'shift-tag';
          btn.appendChild(tag);
        }
        tag.textContent = shift.name;
      } else {
        delete btn.dataset.shiftColor;
        btn.querySelector('.shift-tag')?.remove();
        btn.style.removeProperty('--shift-color');
        btn.style.removeProperty('--shift-ink');
      }
      btn.setAttribute('aria-label', dayLabel(day, shift, notes[day]));
      btn.setAttribute('aria-selected', day === selectedDate ? 'true' : 'false');
      btn.tabIndex = day === selectedDate ? 0 : -1;
      paintColors(btn);
    }

    function updateSelection() {
      grid.querySelectorAll('[data-shift-day]').forEach((btn) => {
        const on = btn.dataset.shiftDay === selectedDate;
        btn.classList.toggle('is-selected', on);
        btn.setAttribute('aria-selected', on ? 'true' : 'false');
        btn.tabIndex = on ? 0 : -1;
      });
    }

    function renderGrid() {
      const total = daysInMonth(viewYear, viewMonth);
      const lead = firstWeekday(viewYear, viewMonth);
      const monthPrefix = `${viewYear}-${String(viewMonth).padStart(2, '0')}-`;
      if (!isInView(selectedDate)) {
        const today = localDay();
        selectedDate = monthOf(today) === monthPrefix.slice(0, 7) ? today : `${monthPrefix}01`;
      }
      let html = '';
      for (let i = 0; i < lead; i++) html += '<span class="shift-day empty" aria-hidden="true"></span>';
      for (let d = 1; d <= total; d++) {
        const dateStr = `${monthPrefix}${String(d).padStart(2, '0')}`;
        html += dayButtonHtml(dateStr, d);
      }
      grid.innerHTML = html;
      grid.style.setProperty('--shift-rows', String(Math.ceil((lead + total) / 7)));
      paintColors(grid);
    }

    function renderLegend() {
      legend.innerHTML = types.map((t) => `
        <button type="button" class="shift-legend-item" data-shift-brush-type="${t.id}" data-shift-color="${esc(t.color)}"
          title="批量标：${esc(t.name)}"><i aria-hidden="true"></i>${esc(t.name)}${t.note ? `<small class="shift-note">${esc(t.note)}</small>` : ''}</button>`).join('')
        || '<span class="shift-legend-empty">还没有班种</span>';
      paintColors(legend);
    }

    function renderBrushbar() {
      if (!brushbar) return;
      if (!batchMode) {
        brushbar.hidden = true;
        brushbar.innerHTML = '';
        return;
      }
      brushbar.hidden = false;
      const active = brushClear ? '' : String(brushTypeId ?? '');
      brushbar.innerHTML = `
        <span class="shift-brush-label">批量</span>
        <div class="shift-brush-types">
          ${types.map((t) => `<button type="button" class="shift-brush-type${active === String(t.id) ? ' active' : ''}"
            data-shift-brush="${t.id}" data-shift-color="${esc(t.color)}"><i aria-hidden="true"></i>${esc(t.name)}</button>`).join('')}
          <button type="button" class="shift-brush-type is-clear${brushClear ? ' active' : ''}" data-shift-brush-clear>清除</button>
          ${types.length ? '' : '<span class="shift-brush-empty">先添加班种</span>'}
        </div>
        <button type="button" class="shift-brush-done" data-shift-batch-done>完成</button>`;
      paintColors(brushbar);
      if (types.length && !brushClear && !typeById(brushTypeId)) {
        brushTypeId = types[0].id;
      }
    }

    function render() {
      if (managing) return;
      renderGrid();
      renderLegend();
      renderBrushbar();
      updateBatchButton();
      updateMeta();
      updateState();
    }

    function focusDay(day) {
      const btn = grid.querySelector(`[data-shift-day="${day}"]`);
      if (btn) {
        try { btn.focus({ preventScroll: true }); } catch (_) { btn.focus(); }
      }
    }

    async function loadTypes() {
      try {
        const result = await ctx.api(`/api/shifts/types?identity=${identityId}`);
        if (disposed) return;
        types = result.types || [];
        if (brushTypeId && !typeById(brushTypeId)) {
          brushTypeId = types[0]?.id ?? null;
          if (!types.length) brushClear = true;
        }
        if (lastTypeId && !typeById(lastTypeId)) lastTypeId = null;
        if (!managing) {
          renderLegend();
          renderBrushbar();
        }
      } catch (err) {
        if (!disposed) showToast(err.message || '班种读取失败');
      }
    }

    async function loadMonth() {
      const seq = ++loadSeq;
      loading = true;
      loadError = '';
      updateMeta();
      updateState();
      try {
        const result = await ctx.api(`/api/shifts/month?identity=${identityId}&year=${viewYear}&month=${viewMonth}`);
        if (disposed || seq !== loadSeq) return;
        days = result.days || {};
        notes = result.notes || {};
        loading = false;
        render();
        updateState();
        if (focusAfterLoad) {
          const target = focusAfterLoad;
          focusAfterLoad = '';
          focusDay(target);
        }
      } catch (err) {
        if (disposed || seq !== loadSeq) return;
        loading = false;
        loadError = err.message || '读取失败';
        updateMeta();
        updateState();
      }
    }

    function applyLocal(day, typeId) {
      if (typeId == null) {
        delete days[day];
      } else {
        const type = findType(typeId);
        if (!type) return;
        days[day] = { type_id: Number(type.id), name: type.name, color: type.color };
      }
      updateDayCell(day);
      updateMeta();
    }

    function scheduleFlush(delay = 420) {
      if (flushTimer) window.clearTimeout(flushTimer);
      flushTimer = window.setTimeout(flushPending, delay);
    }

    async function saveEntries(entries) {
      if (!entries.length) return { ok: true };
      try {
        return await ctx.api('/api/shifts/days', 'PUT', { identity_id: identityId, entries });
      } catch (err) {
        const message = String(err?.message || '');
        if (!/404|not found/i.test(message)) throw err;
        // 兼容尚未重载的旧服务：退回单天接口，保证预览不中断。
        for (const entry of entries) {
          await ctx.api('/api/shifts/day', 'PUT', { identity_id: identityId, day: entry.day, type_id: entry.type_id });
        }
        return { ok: true, fallback: true };
      }
    }

    async function flushPending() {
      if (flushTimer) {
        window.clearTimeout(flushTimer);
        flushTimer = null;
      }
      if (!pending.size) return;
      if (flushing) {
        scheduleFlush(120);
        return;
      }
      flushing = true;
      const group = [...pending.entries()].map(([day, prev]) => ({
        day,
        prev,
        type_id: days[day]?.type_id ?? null,
      }));
      pending.clear();
      try {
        await saveEntries(group.map(({ day, type_id }) => ({ day, type_id })));
        if (disposed) return;
        const changed = group.length;
        const cleared = group.every((g) => g.type_id == null);
        showUndo(cleared ? `已清除 ${changed} 天` : `已标 ${changed} 天`, group.map(({ day, prev }) => ({ day, type_id: prev })));
        setStatus(cleared ? '已清除' : `已标 ${changed} 天`);
      } catch (err) {
        if (!disposed) {
          group.forEach(({ day, prev }) => applyLocal(day, prev));
          showToast(err.message || '保存失败');
        }
      } finally {
        flushing = false;
        if (pending.size && !disposed) scheduleFlush(120);
      }
    }

    function queueDay(day, typeId) {
      if (!pending.has(day)) pending.set(day, days[day]?.type_id ?? null);
      applyLocal(day, typeId);
      scheduleFlush(420);
    }

    async function applySingle(day, typeId) {
      const prev = days[day]?.type_id ?? null;
      closePicker();
      if (prev === (typeId == null ? null : Number(typeId))) {
        setStatus('没有变化');
        return;
      }
      applyLocal(day, typeId);
      if (typeId != null) lastTypeId = Number(typeId);
      try {
        await saveEntries([{ day, type_id: typeId == null ? null : Number(typeId) }]);
        if (disposed) return;
        showUndo(typeId == null ? `已清除 ${day.slice(5)}` : `已标 ${day.slice(5)}`, [{ day, type_id: prev }]);
        setStatus(typeId == null ? '已清除' : '已标班');
      } catch (err) {
        if (!disposed) {
          applyLocal(day, prev);
          showToast(err.message || '保存失败');
        }
      }
    }

    function enterBatch(typeId = null) {
      if (managing) return;
      if (!types.length) {
        showToast('先添加一个班种');
        openTypeManage();
        return;
      }
      closePicker();
      batchMode = true;
      brushClear = false;
      const preferred = typeId != null ? Number(typeId) : (lastTypeId ?? types[0].id);
      brushTypeId = typeById(preferred) ? Number(preferred) : Number(types[0].id);
      lastTypeId = brushTypeId;
      renderBrushbar();
      updateBatchButton();
      setStatus('批量模式：拖过或点选日期');
      focusDay(selectedDate);
    }

    function exitBatch() {
      if (!batchMode) return;
      flushPending();
      batchMode = false;
      brushClear = false;
      brushTypeId = null;
      dragState = null;
      renderBrushbar();
      updateBatchButton();
    }

    function setBrush(typeId) {
      if (!batchMode) enterBatch(typeId);
      brushClear = false;
      brushTypeId = Number(typeId);
      lastTypeId = brushTypeId;
      renderBrushbar();
      setStatus(`当前画笔：${typeById(brushTypeId)?.name || ''}`);
      focusDay(selectedDate);
    }

    function setBrushClear() {
      if (!batchMode) enterBatch();
      brushClear = true;
      brushTypeId = null;
      renderBrushbar();
      setStatus('当前画笔：清除');
      focusDay(selectedDate);
    }

    /* ---------- 日期选择器：桌面锚定浮层 / 手机底部抽屉 ---------- */
    function closePicker(restoreFocus = false) {
      if (!picker) return;
      const anchor = picker.anchor;
      window.removeEventListener('resize', positionPicker);
      document.removeEventListener('pointerdown', onOutsidePointer, true);
      document.removeEventListener('keydown', onPickerKey, true);
      document.removeEventListener('scroll', onPickerScroll, true);
      picker.el.remove();
      picker.backdrop?.remove();
      anchor?.classList.remove('is-picker-open');
      picker = null;
      if (restoreFocus && anchor) {
        try { anchor.focus({ preventScroll: true }); } catch (_) { anchor.focus(); }
      }
    }

    function positionPicker() {
      if (!picker || picker.mobile) return;
      const rect = picker.anchor.getBoundingClientRect();
      const width = picker.el.offsetWidth;
      const height = picker.el.offsetHeight;
      let left = clamp(rect.left + rect.width / 2 - width / 2, 8, window.innerWidth - width - 8);
      let top = rect.bottom + 6;
      if (top + height > window.innerHeight - 8) top = rect.top - height - 6;
      picker.el.style.left = `${left}px`;
      picker.el.style.top = `${Math.max(8, top)}px`;
    }

    function onOutsidePointer(event) {
      if (!picker) return;
      if (picker.el.contains(event.target) || picker.anchor?.contains(event.target)) return;
      closePicker();
    }

    function onPickerKey(event) {
      if (event.key === 'Escape') {
        event.preventDefault();
        closePicker(true);
      }
    }

    function onPickerScroll(event) {
      if (!picker || picker.mobile) return;
      if (picker.el.contains(event.target)) return;
      // 页面/画布滚动时跟着日期走，别把刚打开的浮层直接关掉。
      positionPicker();
    }

    function openPicker(day, anchor) {
      closePicker();
      selectedDate = day;
      updateSelection();
      const shift = days[day];
      const current = shift?.type_id ?? null;
      const mobile = window.matchMedia('(max-width: 640px)').matches;
      const el = document.createElement('div');
      el.className = `shift-popover${mobile ? ' is-sheet' : ''}`;
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-label', `${day} 选择班种`);
      el.innerHTML = `
        <div class="shift-popover-head">
          <div><b>${parseDay(day).getMonth() + 1}月${parseDay(day).getDate()}日</b><small>${esc(weekdayLong(day))}${day === localDay() ? ' · 今天' : ''}</small></div>
          <button type="button" class="shift-popover-close" data-shift-pop-close aria-label="关闭">×</button>
        </div>
        <div class="shift-popover-list">
          ${types.map((t) => `<button type="button" class="shift-pop-option${current === t.id ? ' active' : ''}"
            data-shift-pick="${t.id}" data-shift-color="${esc(t.color)}"><i aria-hidden="true"></i><span>${esc(t.name)}</span>${t.note ? `<small>${esc(t.note)}</small>` : ''}</button>`).join('')
            || '<p class="shift-pop-empty">还没有班种，先添加一个。</p>'}
        </div>
        <div class="shift-popover-note">
          <label class="shift-pop-note-label">当天备注</label>
          <textarea class="module-input shift-pop-note" data-shift-note rows="2" maxlength="200" placeholder="给这一天写点备注，鼠标移上来就能看到">${esc(notes[day] || '')}</textarea>
          <button type="button" class="shift-pop-note-save" data-shift-note-save>保存备注</button>
        </div>
        <div class="shift-popover-foot">
          <button type="button" class="shift-pop-clear" data-shift-clear>清除这一天</button>
          <button type="button" class="shift-pop-manage" data-shift-manage>管理班种</button>
        </div>`;
      document.body.appendChild(el);
      paintColors(el);
      const backdrop = mobile ? document.createElement('div') : null;
      if (backdrop) {
        backdrop.className = 'shift-popover-backdrop';
        document.body.appendChild(backdrop);
      }
      picker = { day, anchor, el, backdrop, mobile };
      anchor?.classList.add('is-picker-open');
      if (!mobile) positionPicker();
      window.addEventListener('resize', positionPicker);
      document.addEventListener('pointerdown', onOutsidePointer, true);
      document.addEventListener('keydown', onPickerKey, true);
      document.addEventListener('scroll', onPickerScroll, true);
      const first = el.querySelector('.shift-pop-option.active') || el.querySelector('.shift-pop-option');
      (first || el.querySelector('[data-shift-pop-close]'))?.focus({ preventScroll: true });

      el.addEventListener('click', (event) => {
        if (event.target.closest('[data-shift-pop-close]')) { closePicker(true); return; }
        if (event.target.closest('[data-shift-manage]')) { closePicker(); openTypeManage(); return; }
        if (event.target.closest('[data-shift-clear]')) { applySingle(day, null); return; }
        if (event.target.closest('[data-shift-note-save]')) { saveDayNote(day, el.querySelector('[data-shift-note]')?.value || ''); return; }
        const pick = event.target.closest('[data-shift-pick]');
        if (pick) applySingle(day, Number(pick.dataset.shiftPick));
      });
      backdrop?.addEventListener('click', () => closePicker(true));
    }

    /* ---------- 月历事件 ---------- */
    function moveFocus(day, key) {
      const date = parseDay(day);
      if (key === 'ArrowLeft') date.setDate(date.getDate() - 1);
      if (key === 'ArrowRight') date.setDate(date.getDate() + 1);
      if (key === 'ArrowUp') date.setDate(date.getDate() - 7);
      if (key === 'ArrowDown') date.setDate(date.getDate() + 7);
      const target = localDay(date);
      selectedDate = target;
      if (!isInView(target)) {
        const next = parseDay(target);
        viewYear = next.getFullYear();
        viewMonth = next.getMonth() + 1;
        days = {};
        notes = {};
        focusAfterLoad = target;
        render();
        loadMonth();
        return;
      }
      updateSelection();
      focusDay(target);
    }

    function changeMonth(delta) {
      closePicker();
      if (batchMode) exitBatch();
      let next = viewMonth + delta;
      let year = viewYear;
      if (next < 1) { next = 12; year -= 1; }
      if (next > 12) { next = 1; year += 1; }
      viewYear = year;
      viewMonth = next;
      selectedDate = `${viewYear}-${String(viewMonth).padStart(2, '0')}-01`;
      days = {};
      notes = {};
      loadSeq += 1;
      render();
      loadMonth();
    }

    function goToday() {
      const today = localDay();
      const next = parseDay(today);
      closePicker();
      if (batchMode) exitBatch();
      viewYear = next.getFullYear();
      viewMonth = next.getMonth() + 1;
      selectedDate = today;
      focusAfterLoad = today;
      days = {};
      notes = {};
      loadSeq += 1;
      render();
      loadMonth();
    }

    /* ---------- 单天备注 hover 提示 ---------- */
    let tipEl = null;
    function hideTip() { if (tipEl) { tipEl.remove(); tipEl = null; } }
    function showTip(day, anchor) {
      const note = notes[day];
      const shift = days[day];
      if (!note && !shift) { hideTip(); return; }
      if (tipEl && tipEl.dataset.day === day) return;
      hideTip();
      tipEl = document.createElement('div');
      tipEl.className = 'shift-tip';
      tipEl.dataset.day = day;
      tipEl.setAttribute('role', 'tooltip');
      tipEl.innerHTML = `<b>${parseDay(day).getMonth() + 1}月${parseDay(day).getDate()}日${shift ? ` · ${esc(shift.name)}` : ''}</b>${note ? `<p>${esc(note)}</p>` : ''}`;
      document.body.appendChild(tipEl);
      const rect = anchor.getBoundingClientRect();
      const w = tipEl.offsetWidth; const h = tipEl.offsetHeight;
      let left = rect.left + rect.width / 2 - w / 2;
      left = Math.max(8, Math.min(left, window.innerWidth - w - 8));
      let top = rect.top - h - 8;
      if (top < 8) top = rect.bottom + 8;
      tipEl.style.left = `${left}px`;
      tipEl.style.top = `${top}px`;
    }
    grid.addEventListener('mouseover', (event) => {
      if (batchMode || dragState) return;
      const dayBtn = event.target.closest('[data-shift-day]');
      if (!dayBtn) return;
      showTip(dayBtn.dataset.shiftDay, dayBtn);
    });
    grid.addEventListener('mouseout', (event) => {
      const dayBtn = event.target.closest('[data-shift-day]');
      if (!dayBtn) return;
      if (event.relatedTarget && dayBtn.contains(event.relatedTarget)) return;
      hideTip();
    });
    grid.addEventListener('pointerdown', hideTip);
    window.addEventListener('scroll', hideTip, true);

    async function saveDayNote(day, value) {
      const note = String(value || '').trim();
      try {
        await ctx.api('/api/shifts/day-note', 'PUT', { identity_id: identityId, day, note });
        if (note) notes[day] = note; else delete notes[day];
        updateDayCell(day);
        showToast(note ? '备注已保存' : '备注已清除', 'success');
      } catch (err) {
        showToast(err.message || '保存失败');
      }
    }

    grid.addEventListener('click', (event) => {
      const dayBtn = event.target.closest('[data-shift-day]');
      if (!dayBtn) return;
      const day = dayBtn.dataset.shiftDay;
      if (batchMode) {
        // pointerdown 已经处理过这一下；别让随后的 click 再写一遍。
        if (performance.now() < batchClickGuardUntil) return;
        queueDay(day, brushClear ? null : brushTypeId);
        return;
      }
      openPicker(day, dayBtn);
    });

    grid.addEventListener('pointerdown', (event) => {
      if (!batchMode || event.button !== 0) return;
      const dayBtn = event.target.closest('[data-shift-day]');
      if (!dayBtn) return;
      const day = dayBtn.dataset.shiftDay;
      batchClickGuardUntil = performance.now() + 700;
      if (event.pointerType === 'touch' || event.pointerType === 'pen') {
        event.preventDefault();
        queueDay(day, brushClear ? null : brushTypeId);
        return;
      }
      event.preventDefault();
      dragState = { pointerId: event.pointerId, visited: new Set([day]) };
      queueDay(day, brushClear ? null : brushTypeId);
      try { grid.setPointerCapture(event.pointerId); } catch (_) { /* ignore */ }
    });

    grid.addEventListener('pointermove', (event) => {
      if (!dragState || dragState.pointerId !== event.pointerId) return;
      event.preventDefault();
      const node = document.elementFromPoint(event.clientX, event.clientY)?.closest?.('[data-shift-day]');
      if (!node || !grid.contains(node)) return;
      const day = node.dataset.shiftDay;
      if (dragState.visited.has(day)) return;
      dragState.visited.add(day);
      queueDay(day, brushClear ? null : brushTypeId);
    });

    function endDrag(event) {
      if (!dragState || dragState.pointerId !== event.pointerId) return;
      dragState = null;
      flushPending();
    }
    window.addEventListener('pointerup', endDrag);
    window.addEventListener('pointercancel', endDrag);

    grid.addEventListener('keydown', (event) => {
      if (event.target.closest('[data-shift-brush]') || event.target.closest('[data-shift-brush-clear]')) return;
      const dayBtn = event.target.closest('[data-shift-day]');
      if (!dayBtn) return;
      const day = dayBtn.dataset.shiftDay;
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        if (batchMode) queueDay(day, brushClear ? null : brushTypeId);
        else openPicker(day, dayBtn);
        return;
      }
      if (event.key === 'Escape') {
        if (picker) { event.preventDefault(); closePicker(true); }
        else if (batchMode) { event.preventDefault(); exitBatch(); }
        return;
      }
      if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) {
        event.preventDefault();
        moveFocus(day, event.key);
        return;
      }
      if (event.key === 'PageUp' || event.key === 'PageDown') {
        event.preventDefault();
        changeMonth(event.key === 'PageUp' ? -1 : 1);
        return;
      }
      if (event.key === 'Home') {
        event.preventDefault();
        goToday();
        return;
      }
      if (event.key === 'Backspace' || event.key === 'Delete') {
        event.preventDefault();
        queueDay(day, null);
        return;
      }
      if (/^[1-9]$/.test(event.key) && types[Number(event.key) - 1]) {
        event.preventDefault();
        const type = types[Number(event.key) - 1];
        if (batchMode) {
          brushClear = false;
          brushTypeId = type.id;
          lastTypeId = type.id;
          renderBrushbar();
        } else {
          closePicker();
          applySingle(day, type.id);
        }
      }
    });

    element.addEventListener('click', (event) => {
      if (event.target.closest('[data-shift-prev]')) { changeMonth(-1); return; }
      if (event.target.closest('[data-shift-next]')) { changeMonth(1); return; }
      if (event.target.closest('[data-shift-today]')) { goToday(); return; }
      if (event.target.closest('[data-shift-batch]')) {
        if (batchMode) exitBatch();
        else enterBatch();
        return;
      }
      if (event.target.closest('[data-shift-batch-done]')) { exitBatch(); return; }
      if (event.target.closest('[data-shift-retry]')) { loadMonth(); return; }
      if (event.target.closest('[data-shift-undo]')) { undoLast(); return; }
      const brush = event.target.closest('[data-shift-brush]');
      if (brush) { setBrush(Number(brush.dataset.shiftBrush)); return; }
      if (event.target.closest('[data-shift-brush-clear]')) { setBrushClear(); return; }
      const legendBrush = event.target.closest('[data-shift-brush-type]');
      if (legendBrush) { setBrush(Number(legendBrush.dataset.shiftBrushType)); return; }
      if (event.target.closest('[data-shift-types]')) {
        if (managing) { managing = false; draft = null; deleteId = null; element.classList.remove('is-managing'); render(); }
        else openTypeManage();
      }
    });

    async function undoLast() {
      if (!undoState) return;
      const entries = undoState.entries;
      hideUndo();
      entries.forEach(({ day, type_id }) => applyLocal(day, type_id));
      try {
        await saveEntries(entries);
        setStatus('已撤销');
      } catch (err) {
        showToast(err.message || '撤销失败');
        loadMonth();
      }
    }

    /* ---------- 班种管理 ---------- */
    function openTypeManage() {
      // 列表先用缓存立即打开；删除确认前再刷新一次影响天数，避免异步回写把正在填的表单冲掉。
      renderTypeManage();
    }

    function renderTypeManage() {
      managing = true;
      closePicker();
      if (batchMode) { batchMode = false; dragState = null; updateBatchButton(); renderBrushbar(); }
      element.classList.add('is-managing');
      const editing = Boolean(draft && draft.id);
      const val = (key, fallback) => (draft ? draft[key] ?? fallback : fallback);
      grid.innerHTML = `<div class="shift-set">
        <div class="shift-set-head">
          <div>
            <h4 class="shift-set-title">班种管理</h4>
            <p class="shift-set-tip">班种就是「常班 / 夜班 / 休息」。只有标成「算休息」的班种会跳过当天所有「每个工作日」待办，其余都算上班。</p>
          </div>
          <button class="button small" type="button" data-shift-back>${ctx.icon('arrowLeft')} 返回</button>
        </div>
        <div class="shift-set-list">
          ${types.map((t) => `
            <div class="shift-set-row${draft && draft.id === t.id ? ' is-editing' : ''}">
              <i class="shift-set-dot" data-shift-color="${esc(t.color)}"></i>
              <span class="shift-set-name"><b>${esc(t.name)}</b>${t.note ? `<small>${esc(t.note)}</small>` : ''}${t.usage_count ? `<small class="shift-set-usage">${t.usage_count} 天</small>` : ''}</span>
              ${KIND_LABEL[t.work_kind] ? `<em class="shift-kind-tag">${KIND_LABEL[t.work_kind]}</em>` : ''}
              ${deleteId === t.id
                ? `<span class="shift-del-confirm"><span>清空 ${Number(t.usage_count) || 0} 天？</span><button type="button" data-shift-delconfirm="${t.id}">删除</button><button type="button" data-shift-delcancel>取消</button></span>`
                : `<span class="shift-set-ops">
                    <button type="button" data-shift-edittype="${t.id}" title="编辑">${ctx.icon('penLine')}</button>
                    <button type="button" data-shift-deltype="${t.id}" title="删除">${ctx.icon('trash2')}</button>
                  </span>`}
            </div>`).join('') || '<p class="shift-set-empty">还没有班种，下面加一个（如 常班 / 夜班 / 休息）。</p>'}
        </div>
        <form class="shift-set-form" data-shift-typeform>
          <div class="shift-set-fields">
            <label class="shift-set-field"><span>班种名</span>
              <input class="module-input" name="name" placeholder="如 常班 / 夜班" value="${esc(val('name', ''))}" required></label>
            <label class="shift-set-field"><span>颜色</span>
              <input class="module-input shift-color" name="color" type="color" value="${esc(val('color', '#f99732'))}"></label>
            <label class="shift-set-field is-wide"><span>备注（如时间段）</span>
              <input class="module-input" name="note" placeholder="如 8:00-17:00" value="${esc(val('note', ''))}"></label>
            <label class="shift-set-field is-wide"><span>这天算上班吗</span>
              <select class="module-input" name="work_kind">
                <option value="work"${val('work_kind', 'work') === 'work' ? ' selected' : ''}>算上班（这天出「每个工作日」待办）</option>
                <option value="off"${val('work_kind', 'work') === 'off' ? ' selected' : ''}>算休息（这天跳过「每个工作日」待办）</option>
              </select></label>
          </div>
          <div class="shift-set-foot">
            ${editing ? '<button class="button" type="button" data-shift-cancel>取消</button>' : ''}
            <button class="button primary" type="submit">${editing ? '保存修改' : `${ctx.icon('plus')} 加班种`}</button>
          </div>
        </form>
      </div>`;
      paintColors(grid);
      sub.innerHTML = `<strong class="shift-month">班种设置</strong> · 共 ${types.length} 个班种`;
      if (editing) grid.querySelector('input[name="name"]')?.focus();
      else if (deleteId) grid.querySelector('[data-shift-delconfirm]')?.focus();
    }

    async function refreshAll() {
      await loadTypes();
      await loadMonth();
      if (managing) renderTypeManage();
    }

    grid.addEventListener('click', async (event) => {
      const delT = event.target.closest('[data-shift-deltype]');
      if (delT) {
        const id = Number(delT.dataset.shiftDeltype);
        await loadTypes();
        if (!managing) return;
        deleteId = id;
        renderTypeManage();
        return;
      }
      if (event.target.closest('[data-shift-delcancel]')) {
        deleteId = null;
        renderTypeManage();
        return;
      }
      const delConfirm = event.target.closest('[data-shift-delconfirm]');
      if (delConfirm) {
        const id = Number(delConfirm.dataset.shiftDelconfirm);
        const type = findType(id);
        if (!type) return;
        try {
          await ctx.api(`/api/shifts/types/${id}`, 'DELETE');
          if (draft?.id === id) draft = null;
          deleteId = null;
          hideUndo();
          await refreshAll();
          showToast('已删除班种');
        } catch (err) { showToast(err.message || '删除失败'); }
        return;
      }
      const editT = event.target.closest('[data-shift-edittype]');
      if (editT) {
        const t = findType(Number(editT.dataset.shiftEdittype));
        if (!t) return;
        deleteId = null;
        draft = { id: t.id, name: t.name, note: t.note || '', color: t.color, work_kind: t.work_kind === 'off' ? 'off' : 'work' };
        renderTypeManage();
        return;
      }
      if (event.target.closest('[data-shift-cancel]')) { draft = null; renderTypeManage(); return; }
      if (event.target.closest('[data-shift-back]')) {
        managing = false;
        draft = null;
        deleteId = null;
        element.classList.remove('is-managing');
        render();
      }
    });

    grid.addEventListener('submit', async (event) => {
      const form = event.target.closest('[data-shift-typeform]');
      if (!form) return;
      event.preventDefault();
      const f = form.elements;
      const payload = {
        identity_id: identityId,
        name: f.name.value.trim(),
        color: f.color.value,
        note: f.note.value.trim(),
        work_kind: f.work_kind && f.work_kind.value === 'off' ? 'off' : 'work',
      };
      if (!payload.name) return;
      try {
        if (draft?.id) await ctx.api(`/api/shifts/types/${draft.id}`, 'PUT', payload);
        else await ctx.api('/api/shifts/types', 'POST', payload);
        draft = null;
        deleteId = null;
        hideUndo();
        await refreshAll();
        showToast('已保存');
      } catch (err) { showToast(err.message || '保存失败'); }
    });

    render();
    loadTypes();
    loadMonth();

    return () => {
      disposed = true;
      closePicker();
      if (flushTimer) window.clearTimeout(flushTimer);
      if (undoTimer) window.clearTimeout(undoTimer);
      window.removeEventListener('pointerup', endDrag);
      window.removeEventListener('pointercancel', endDrag);
    };
  },
};
