/* 排班表模块：月历上点一天就标班，班种（名字+颜色）自己定。
 * 后端走 /api/shifts/*，按身份隔离。 */

const WEEK = ['一', '二', '三', '四', '五', '六', '日'];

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
      } catch (err) { sub.textContent = '读取失败'; }
    }

    function daysInMonth(y, m) { return new Date(y, m, 0).getDate(); }
    function firstWeekday(y, m) { return (new Date(y, m - 1, 1).getDay() + 6) % 7; } // 周一=0

    function render() {
      const monthName = `${viewYear}年${viewMonth}月`;
      const todayStr = new Date().toISOString().slice(0, 10);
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
      if (event.target.closest('[data-shift-types]')) { renderTypeManage(); return; }
    });

    /* ---------- 班种管理 ---------- */
    function renderTypeManage() {
      grid.innerHTML = '';
      picker.hidden = true;
      grid.innerHTML = `<div class="shift-manage">
        <p class="cust-fields-tip">班种就是「常班/夜班/休息」这些。颜色点一下选。</p>
        ${types.map((t) => `<div class="cust-field-row">
          <span class="cust-field-name"><i class="shift-dot" data-shift-color="${esc(t.color)}"></i>${esc(t.name)}</span>
          <span class="cust-field-ops">
            <button type="button" data-shift-edittype="${t.id}">${ctx.icon('penLine')}</button>
            <button type="button" data-shift-deltype="${t.id}">${ctx.icon('trash2')}</button>
          </span>
        </div>`).join('') || '<p class="module-empty">还没有班种，加一个（如 常班 / 夜班 / 休息）。</p>'}
        <form class="cust-form" data-shift-typeform>
          <label class="cust-field"><span>班种名</span><input class="module-input" name="name" placeholder="如 常班 / 夜班 / 休息" required></label>
          <label class="cust-field"><span>备注（如时间段）</span><input class="module-input" name="note" placeholder="如 8:00-17:00"></label>
          <label class="cust-field"><span>颜色</span><input class="module-input shift-color" name="color" type="color" value="#f99732"></label>
          <div class="cust-form-foot">
            <button class="button" type="button" data-shift-back>${ctx.icon('arrowLeft')} 返回</button>
            <button class="button primary" type="submit">${ctx.icon('plus')} 加班种</button>
          </div>
        </form>
      </div>`;
      paintColors(grid);
    }

    grid.addEventListener('click', async (event) => {
      const delT = event.target.closest('[data-shift-deltype]');
      if (delT) {
        try { await ctx.api(`/api/shifts/types/${delT.dataset.shiftDeltype}`, 'DELETE'); await load(); renderTypeManage(); }
        catch (err) { ctx.toast(err.message || '删除失败', 'error'); }
        return;
      }
      const editT = event.target.closest('[data-shift-edittype]');
      if (editT) {
        const t = types.find((x) => x.id === Number(editT.dataset.shiftEdittype));
        if (!t) return;
        const form = grid.querySelector('[data-shift-typeform]');
        form.elements.name.value = t.name;
        form.elements.color.value = t.color;
        form.elements.note.value = t.note || '';
        form.dataset.editId = t.id;
        form.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
      if (event.target.closest('[data-shift-back]')) { load(); }
    });

    grid.addEventListener('submit', async (event) => {
      const form = event.target.closest('[data-shift-typeform]');
      if (!form) return;
      event.preventDefault();
      const f = form.elements;
      const payload = { identity_id: identityId, name: f.name.value.trim(), color: f.color.value, note: f.note.value.trim() };
      if (!payload.name) return;
      try {
        if (form.dataset.editId) await ctx.api(`/api/shifts/types/${form.dataset.editId}`, 'PUT', payload);
        else await ctx.api('/api/shifts/types', 'POST', payload);
        await load();
        renderTypeManage();
      } catch (err) { ctx.toast(err.message || '保存失败', 'error'); }
    });

    load();
    return () => { disposed = true; };
  },
};
