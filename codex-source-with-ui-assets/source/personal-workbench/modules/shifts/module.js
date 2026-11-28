/* 排班表模块：月历上点一天就标班，班种（名字+颜色）自己定。
 * 后端走 /api/shifts/*，按身份隔离。 */

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

/* 本地日期。原来用 toISOString()，在东八区晚上八点后会把"今天"算成前一天。 */
function localDay(d = new Date()) {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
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
          <button class="module-icon-button" type="button" data-shift-types title="管理班种">${ctx.icon('settings')}</button>
        </div>
      </div>
      <div class="shift-week">${WEEK.map((w) => `<span>${w}</span>`).join('')}</div>
      <div class="shift-grid" data-shift-grid></div>
      <div class="shift-legend" data-shift-legend></div>
      <div class="shift-picker" data-shift-picker hidden></div>`;
    return root;
  },

  mount(element, ctx) {
    const identityId = Number(ctx.identity.id);
    const grid = element.querySelector('[data-shift-grid]');
    const legend = element.querySelector('[data-shift-legend]');
    const picker = element.querySelector('[data-shift-picker]');
    const sub = element.querySelector('[data-shift-sub]');

    let types = [];
    let days = {};
    let viewYear, viewMonth;
    let disposed = false;
    const esc = ctx.escape;

    const now = new Date();
    viewYear = now.getFullYear();
    viewMonth = now.getMonth() + 1;

    async function load() {
      try {
        const [t, m] = await Promise.all([
          ctx.api(`/api/shifts/types?identity=${identityId}`),
          ctx.api(`/api/shifts/month?identity=${identityId}&year=${viewYear}&month=${viewMonth}`),
        ]);
        if (disposed) return;
        types = t.types || [];
        days = m.days || {};
        render();
        if (managing) renderTypeManage();
      } catch (err) { sub.textContent = '读取失败'; }
    }

    function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
    function firstWeekday(y, m) { return (new Date(y, m - 1, 1).getDay() + 6) % 7; } // 周一=0

    function render() {
      const monthName = `${viewYear}年${viewMonth}月`;
      const todayStr = localDay();
      const todayMarked = days[todayStr];
      const monthLabel = `${viewYear}年${viewMonth}月`;
      sub.innerHTML = `<strong class="shift-month">${esc(monthLabel)}</strong> · ${todayMarked ? `今天：${esc(todayMarked.name)}` : '今天没排班'}`;

      const total = daysInMonth(viewYear, viewMonth);
      const lead = firstWeekday(viewYear, viewMonth);
      let html = '';
      for (let i = 0; i < lead; i++) html += '<span class="shift-day empty"></span>';
      for (let d = 1; d <= total; d++) {
        const dateStr = `${viewYear}-${String(viewMonth).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
        const shift = days[dateStr];
        const isToday = dateStr === todayStr;
        html += `<button type="button" class="shift-day ${isToday ? 'today' : ''} ${shift ? 'marked' : ''}"
          data-shift-day="${dateStr}"${shift ? ` data-shift-color="${esc(shift.color)}"` : ''}>
          <span class="shift-num">${d}</span>
          ${shift ? `<span class="shift-tag">${esc(shift.name)}</span>` : ''}
        </button>`;
      }
      grid.innerHTML = html;
      /* 当月实际周数（4/5/6）交给 CSS 分配行高，模块多高日历就铺多高 */
      grid.style.setProperty('--shift-rows', String(Math.ceil((lead + total) / 7)));

      legend.innerHTML = types.map((t) => `
        <span class="shift-legend-item" data-shift-color="${esc(t.color)}">
          <i></i>${esc(t.name)}${t.note ? `<small class="shift-note">${esc(t.note)}</small>` : ''}</span>`).join('');
      paintColors(element);
    }

    /* CSP 的 style-src 不含 'unsafe-inline'：HTML 里的 style="..." 会被浏览器丢弃，
     * 只能通过 CSSOM 赋值。这里统一把 data-shift-color 落到元素样式上。 */
    function paintColors(scope) {
      scope.querySelectorAll('[data-shift-color]').forEach((el) => {
        const color = el.getAttribute('data-shift-color');
        if (!color) return;
        el.style.setProperty('--shift-color', color);
        if (el.classList.contains('shift-day')) {
          el.style.setProperty('background', color, 'important');
          el.style.setProperty('border-color', color, 'important');
          el.style.setProperty('color', '#fff', 'important');
        }
      });
    }

    /* 点一天 → 弹一个班种选择条 */
    grid.addEventListener('click', (event) => {
      const dayBtn = event.target.closest('[data-shift-day]');
      if (!dayBtn) return;
      const dateStr = dayBtn.dataset.shiftDay;
      const current = days[dateStr]?.type_id;
      picker.hidden = false;
      picker.innerHTML = `
        <div class="shift-picker-head">给 ${dateStr.slice(5)} 标班：</div>
        <div class="shift-picker-row">
          ${types.map((t) => `<button type="button" class="shift-type-pick ${current === t.id ? 'active' : ''}" data-shift-set="${t.id}" data-day="${dateStr}" data-shift-color="${esc(t.color)}"><i></i>${esc(t.name)}</button>`).join('')}
          <button type="button" class="shift-type-pick clear" data-shift-clear data-day="${dateStr}">清除</button>
        </div>`;
      paintColors(picker);
    });

    picker.addEventListener('click', async (event) => {
      const setBtn = event.target.closest('[data-shift-set]');
      const clearBtn = event.target.closest('[data-shift-clear]');
      if (!setBtn && !clearBtn) return;
      const day = (setBtn || clearBtn).dataset.day;
      const typeId = setBtn ? Number(setBtn.dataset.shiftSet) : null;
      try {
        await ctx.api('/api/shifts/day', 'PUT', { identity_id: identityId, day, type_id: typeId });
        picker.hidden = true;
        await load();
      } catch (err) { ctx.toast(err.message || '设置失败', 'error'); }
    });

    element.addEventListener('click', (event) => {
      if (event.target.closest('[data-shift-prev]')) { viewMonth -= 1; if (viewMonth < 1) { viewMonth = 12; viewYear -= 1; } load(); return; }
      if (event.target.closest('[data-shift-next]')) { viewMonth += 1; if (viewMonth > 12) { viewMonth = 1; viewYear += 1; } load(); return; }
      if (event.target.closest('[data-shift-today]')) { const n = new Date(); viewYear = n.getFullYear(); viewMonth = n.getMonth() + 1; load(); return; }
      if (event.target.closest('[data-shift-types]')) {
        if (managing) { managing = false; draft = null; element.classList.remove('is-managing'); render(); }
        else renderTypeManage();
        return;
      }
    });

    /* ---------- 班种管理 ---------- */
    let managing = false;
    let draft = null; // null = 新增；有 id = 正在编辑

    function renderTypeManage() {
      managing = true;
      picker.hidden = true;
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
              <span class="shift-set-name"><b>${esc(t.name)}</b>${t.note ? `<small>${esc(t.note)}</small>` : ''}</span>
              ${KIND_LABEL[t.work_kind] ? `<em class="shift-kind-tag">${KIND_LABEL[t.work_kind]}</em>` : ''}
              <span class="shift-set-ops">
                <button type="button" data-shift-edittype="${t.id}" title="编辑">${ctx.icon('penLine')}</button>
                <button type="button" data-shift-deltype="${t.id}" title="删除">${ctx.icon('trash2')}</button>
              </span>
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
    }

    grid.addEventListener('click', async (event) => {
      const delT = event.target.closest('[data-shift-deltype]');
      if (delT) {
        const id = Number(delT.dataset.shiftDeltype);
        try {
          await ctx.api(`/api/shifts/types/${id}`, 'DELETE');
          if (draft && draft.id === id) draft = null;
          await load();
        } catch (err) { ctx.toast(err.message || '删除失败', 'error'); }
        return;
      }
      const editT = event.target.closest('[data-shift-edittype]');
      if (editT) {
        const t = types.find((x) => x.id === Number(editT.dataset.shiftEdittype));
        if (!t) return;
        draft = { id: t.id, name: t.name, note: t.note || '', color: t.color, work_kind: t.work_kind === 'off' ? 'off' : 'work' };
        renderTypeManage();
        return;
      }
      if (event.target.closest('[data-shift-cancel]')) { draft = null; renderTypeManage(); return; }
      if (event.target.closest('[data-shift-back]')) { managing = false; draft = null; element.classList.remove('is-managing'); render(); }
    });

    grid.addEventListener('submit', async (event) => {
      const form = event.target.closest('[data-shift-typeform]');
      if (!form) return;
      event.preventDefault();
      const f = form.elements;
      const payload = { identity_id: identityId, name: f.name.value.trim(), color: f.color.value, note: f.note.value.trim(), work_kind: f.work_kind && f.work_kind.value === 'off' ? 'off' : 'work' };
      if (!payload.name) return;
      try {
        if (draft && draft.id) await ctx.api(`/api/shifts/types/${draft.id}`, 'PUT', payload);
        else await ctx.api('/api/shifts/types', 'POST', payload);
        draft = null;
        await load();
        ctx.toast?.('已保存');
      } catch (err) { ctx.toast(err.message || '保存失败', 'error'); }
    });

    load();
    return () => { disposed = true; };
  },
};
