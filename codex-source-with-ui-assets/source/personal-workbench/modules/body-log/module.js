// 身体数据（body-log）：每天一条体重/体脂/围度，看 7 日均值趋势与目标进度。
// 数据全局一份（不按身份隔离），删除身份或卡片都不会丢数据。
const API = '/api/plugins/body-log/v1';
const RANGES = [[7, '7 天'], [30, '30 天'], [90, '90 天'], [365, '一年']];
const EXTRA_FIELDS = [
  ['body_fat', '体脂率', '%'], ['muscle', '肌肉量', 'kg'], ['waist', '腰围', 'cm'],
  ['hip', '臀围', 'cm'], ['chest', '胸围', 'cm'], ['arm', '臂围', 'cm'], ['thigh', '大腿围', 'cm'],
];

function pad2(n) { return String(n).padStart(2, '0'); }
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function dayLabel(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const week = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return `${sameYear ? '' : `${y} 年`}${m} 月 ${d} 日 周${week}`;
}
function kg(value, digits = 1) {
  return value == null ? '—' : Number(value).toFixed(digits);
}
function signed(value, digits = 1, unit = 'kg') {
  if (value == null) return '—';
  const n = Number(value);
  const abs = Math.abs(n).toFixed(digits);
  if (Math.abs(n) < 0.05) return `持平${unit ? ` ${unit}` : ''}`;
  return `${n < 0 ? '↓' : '↑'} ${abs}${unit}`;
}

export default {
  id: 'body-log',
  apiVersion: 3,

  render(ctx) {
    const esc = ctx.escape;
    const article = document.createElement('article');
    article.className = 'module-card body-card';
    article.innerHTML = `
      <header class="module-card-head body-head">
        <span class="module-card-title">身体数据</span>
        <span class="body-head-hint" data-body-hint>数据全局共享</span>
        <button class="body-ghost-btn" type="button" data-body-goal>${esc('目标设置')}</button>
      </header>
      <div class="body-hero" data-body-hero></div>
      <div class="body-quick">
        <input class="body-input body-day" type="date" data-body-day aria-label="记录日期">
        <label class="body-weight-field">
          <input class="body-input body-weight" data-body-weight inputmode="decimal" placeholder="体重" aria-label="体重">
          <span class="body-unit">kg</span>
        </label>
        <button class="body-ghost-btn" type="button" data-body-more aria-expanded="false">更多</button>
        <button class="body-save-btn" type="button" data-body-save>记录</button>
      </div>
      <div class="body-advanced" data-body-advanced hidden></div>
      <div class="body-scroll">
        <div class="body-ranges" data-body-ranges></div>
        <div class="body-chart" data-body-chart></div>
        <div class="body-list" data-body-list></div>
      </div>
      <dialog class="body-dialog" data-body-goal-dialog>
        <form method="dialog" class="body-dialog-inner">
          <header class="body-dialog-head">
            <h3>目标设置</h3>
            <button class="body-ghost-btn" type="button" data-body-goal-close aria-label="关闭">✕</button>
          </header>
          <div class="body-dialog-body">
            <label class="body-field"><span>目标体重（kg）</span><input class="body-input" data-goal-weight inputmode="decimal"></label>
            <label class="body-field"><span>希望达成日期</span><input class="body-input" type="date" data-goal-date></label>
            <label class="body-field"><span>身高（cm，用来算 BMI）</span><input class="body-input" data-goal-height inputmode="decimal"></label>
            <p class="body-hint">目标留空就是不设目标。BMI 只是粗参考，看围度和体脂更准。</p>
          </div>
          <footer class="body-dialog-foot">
            <button class="body-ghost-btn" type="button" data-body-goal-cancel>取消</button>
            <button class="body-save-btn" type="button" data-body-goal-save>保存</button>
          </footer>
        </form>
      </dialog>
      <p class="body-toast" data-body-toast hidden></p>
    `;
    return article;
  },

  mount(element, ctx) {
    const esc = ctx.escape;
    const els = {
      hint: element.querySelector('[data-body-hint]'),
      hero: element.querySelector('[data-body-hero]'),
      day: element.querySelector('[data-body-day]'),
      weight: element.querySelector('[data-body-weight]'),
      more: element.querySelector('[data-body-more]'),
      save: element.querySelector('[data-body-save]'),
      advanced: element.querySelector('[data-body-advanced]'),
      ranges: element.querySelector('[data-body-ranges]'),
      chart: element.querySelector('[data-body-chart]'),
      list: element.querySelector('[data-body-list]'),
      toast: element.querySelector('[data-body-toast]'),
      goalBtn: element.querySelector('[data-body-goal]'),
      goalDialog: element.querySelector('[data-body-goal-dialog]'),
      goalClose: element.querySelector('[data-body-goal-close]'),
      goalCancel: element.querySelector('[data-body-goal-cancel]'),
      goalSave: element.querySelector('[data-body-goal-save]'),
      goalWeight: element.querySelector('[data-goal-weight]'),
      goalDate: element.querySelector('[data-goal-date]'),
      goalHeight: element.querySelector('[data-goal-height]'),
    };
    const state = {
      data: null,
      days: 30,
      advanced: false,
      disposed: false,
      toastTimer: 0,
    };
    els.day.value = todayISO();

    const api = (path, method = 'GET', body) => ctx.api(`${API}${path}`, method, body);

    function toast(message, isError) {
      els.toast.textContent = message;
      els.toast.classList.toggle('is-error', Boolean(isError));
      els.toast.hidden = false;
      els.toast.classList.add('is-show');
      window.clearTimeout(state.toastTimer);
      state.toastTimer = window.setTimeout(() => {
        els.toast.classList.remove('is-show');
        els.toast.hidden = true;
      }, 2200);
    }

    function heroChips(stats, settings) {
      const chips = [
        { label: '最新', value: `${kg(stats.latest_weight)} kg`, hint: stats.latest_day ? dayLabel(stats.latest_day) : '还没有记录' },
        { label: '7 日均值', value: stats.avg7 == null ? '—' : `${kg(stats.avg7)} kg`, hint: stats.week_change == null ? '再记几天就能看周变化' : `周变化 ${signed(stats.week_change)}` },
        { label: '距目标', value: stats.to_target == null ? '未设目标' : `${kg(Math.abs(stats.to_target))} kg`, hint: stats.to_target == null ? '点右上角「目标设置」' : (stats.to_target > 0 ? '还要往下减' : '已达到目标') },
        { label: '连续记录', value: `${stats.streak_days} 天`, hint: stats.projected_date ? `按近期速率约 ${dayLabel(stats.projected_date)}` : '连续天数从今天往前数' },
      ];
      if (stats.bmi != null) {
        chips.push({ label: 'BMI', value: stats.bmi.toFixed(1), hint: stats.bmi_label || '' });
      }
      return chips.map((chip) => `
        <div class="body-chip">
          <span class="body-chip-label">${esc(chip.label)}</span>
          <strong class="body-chip-value">${esc(chip.value)}</strong>
          <span class="body-chip-hint">${esc(chip.hint)}</span>
        </div>`).join('');
    }

    function chartSVG(rows, target) {
      const pts = rows.filter((row) => row.weight != null);
      if (pts.length < 2) {
        return '<p class="body-empty">再记两天体重，这里就会画出曲线（单日数字会被水和盐骗，曲线看的是趋势）。</p>';
      }
      const w = 300;
      const h = 120;
      const pad = 10;
      const values = pts.map((row) => row.weight);
      let low = Math.min(...values);
      let high = Math.max(...values);
      if (target != null) { low = Math.min(low, target); high = Math.max(high, target); }
      if (high - low < 1) { high += 0.5; low -= 0.5; }
      const span = high - low;
      const x = (i) => pad + (i * (w - pad * 2)) / (pts.length - 1);
      const y = (v) => pad + ((high - v) * (h - pad * 2)) / span;
      const line = pts.map((row, i) => `${x(i).toFixed(1)},${y(row.weight).toFixed(1)}`).join(' ');
      const last = pts[pts.length - 1];
      const targetLine = target == null ? '' :
        `<line class="body-target-line" x1="${pad}" y1="${y(target).toFixed(1)}" x2="${w - pad}" y2="${y(target).toFixed(1)}"></line>`;
      const labels = [
        { row: pts[0], text: dayLabel(pts[0].day), cls: 'is-start' },
        { row: last, text: dayLabel(last.day), cls: 'is-end' },
      ];
      return `
        <svg class="body-svg" viewBox="0 0 ${w} ${h}" role="img" aria-label="体重趋势">
          ${targetLine}
          <polyline class="body-line" points="${line}"></polyline>
          <circle class="body-dot" cx="${x(pts.length - 1).toFixed(1)}" cy="${y(last.weight).toFixed(1)}" r="3.5"></circle>
        </svg>
        <div class="body-svg-foot">
          <span>${esc(labels[0].text)}</span>
          <span class="body-svg-now">${esc(labels[1].text)} · ${kg(last.weight)} kg${target == null ? '' : ` · 目标 ${kg(target)} kg`}</span>
        </div>`;
    }

    function listHTML(entries) {
      if (!entries.length) {
        return '<p class="body-empty">还没有记录。填个体重，点「记录」就有了。</p>';
      }
      const rows = entries.map((entry, index) => {
        const older = entries[index + 1];
        const diff = older && older.weight != null && entry.weight != null
          ? Number((entry.weight - older.weight).toFixed(2)) : null;
        const extras = [];
        if (entry.body_fat != null) extras.push(`体脂 ${Number(entry.body_fat).toFixed(1)}%`);
        if (entry.waist != null) extras.push(`腰 ${Number(entry.waist).toFixed(1)}`);
        if (entry.hip != null) extras.push(`臀 ${Number(entry.hip).toFixed(1)}`);
        if (entry.chest != null) extras.push(`胸 ${Number(entry.chest).toFixed(1)}`);
        if (entry.arm != null) extras.push(`臂 ${Number(entry.arm).toFixed(1)}`);
        if (entry.thigh != null) extras.push(`腿 ${Number(entry.thigh).toFixed(1)}`);
        if (entry.muscle != null) extras.push(`肌肉 ${Number(entry.muscle).toFixed(1)}`);
        const isToday = entry.day === (state.data && state.data.today);
        return `
          <div class="body-row" data-day="${esc(entry.day)}">
            <div class="body-row-main">
              <strong class="body-row-weight">${kg(entry.weight)}</strong>
              <span class="body-row-unit">kg</span>
              <span class="body-row-diff ${diff == null ? '' : diff < -0.04 ? 'is-down' : diff > 0.04 ? 'is-up' : 'is-flat'}">${diff == null ? '' : signed(diff)}</span>
            </div>
            <div class="body-row-side">
              <span class="body-row-day">${esc(dayLabel(entry.day))}${isToday ? ' · 今' : ''}</span>
              ${extras.length ? `<span class="body-row-extra">${esc(extras.join(' · '))}</span>` : ''}
              ${entry.note ? `<span class="body-row-note">${esc(entry.note)}</span>` : ''}
            </div>
            <button class="body-del-btn" type="button" data-del="${esc(entry.id)}" aria-label="删除这条记录">删除</button>
          </div>`;
      });
      return `<div class="body-rows">${rows.join('')}</div>`;
    }

    function advancedHTML() {
      const inputs = EXTRA_FIELDS.map(([key, label, unit]) => `
        <label class="body-field body-field-tight">
          <span>${esc(label)}</span>
          <span class="body-weight-field">
            <input class="body-input" data-extra="${key}" inputmode="decimal" placeholder="—">
            <span class="body-unit">${esc(unit)}</span>
          </span>
        </label>`).join('');
      return `
        ${inputs}
        <label class="body-field body-field-wide"><span>备注</span>
          <input class="body-input" data-extra="note" maxlength="200" placeholder="比如：昨天吃咸了，今早重 0.6">
        </label>`;
    }

    function paint() {
      if (state.disposed || !state.data) return;
      const { stats, settings, chart, entries, today } = state.data;
      els.hero.innerHTML = heroChips(stats, settings);
      els.ranges.innerHTML = RANGES.map(([days, label]) =>
        `<button class="body-range ${days === state.days ? 'is-active' : ''}" type="button" data-range="${days}">${esc(label)}</button>`).join('');
      els.chart.innerHTML = chartSVG(chart, settings.target_weight);
      els.list.innerHTML = listHTML(entries);
      els.hint.textContent = stats.weight_count ? `共 ${stats.weight_count} 条体重记录` : '数据全局共享';
      if (!els.day.value) els.day.value = today || todayISO();
      const latest = entries.find((entry) => entry.weight != null);
      if (latest) {
        els.day.value = latest.day === today ? today : today;
      }
    }

    async function load() {
      try {
        state.data = await api(`/state?days=${state.days}`);
        paint();
      } catch (error) {
        toast(error && error.message ? error.message : '读取失败', true);
      }
    }

    function collect() {
      const payload = { day: els.day.value || todayISO() };
      if (els.weight.value.trim()) payload.weight = els.weight.value.trim();
      els.advanced.querySelectorAll('[data-extra]').forEach((input) => {
        const key = input.getAttribute('data-extra');
        const value = input.value.trim();
        if (value) payload[key] = value;
      });
      return payload;
    }

    async function save() {
      const payload = collect();
      if (!payload.weight && !Object.keys(payload).some((key) => key !== 'day')) {
        toast('先填个体重', true);
        els.weight.focus();
        return;
      }
      els.save.disabled = true;
      try {
        const result = await api('/entries', 'POST', payload);
        toast(result.action === 'updated' ? '已更新当天的记录' : `已记录 ${payload.weight || ''} kg`.trim());
        els.weight.value = '';
        els.advanced.querySelectorAll('[data-extra]').forEach((input) => { input.value = ''; });
        await load();
      } catch (error) {
        toast(error && error.message ? error.message : '保存失败', true);
      } finally {
        els.save.disabled = false;
      }
    }

    function openGoal() {
      const settings = (state.data && state.data.settings) || {};
      els.goalWeight.value = settings.target_weight == null ? '' : settings.target_weight;
      els.goalDate.value = settings.target_date || '';
      els.goalHeight.value = settings.height_cm == null ? '' : settings.height_cm;
      els.goalDialog.showModal();
    }

    async function saveGoal() {
      els.goalSave.disabled = true;
      try {
        const result = await api('/settings', 'PUT', {
          target_weight: els.goalWeight.value.trim(),
          target_date: els.goalDate.value,
          height_cm: els.goalHeight.value.trim(),
        });
        if (state.data) {
          state.data.settings = result.settings;
          state.data.stats = result.stats;
        }
        paint();
        els.goalDialog.close();
        toast('目标已更新');
      } catch (error) {
        toast(error && error.message ? error.message : '保存失败', true);
      } finally {
        els.goalSave.disabled = false;
      }
    }

    function onClick(event) {
      const target = event.target instanceof Element ? event.target.closest('button, [data-range]') : null;
      if (!target) return;
      if (target === els.save) { save(); return; }
      if (target === els.more) {
        state.advanced = !state.advanced;
        els.advanced.hidden = !state.advanced;
        target.setAttribute('aria-expanded', String(state.advanced));
        target.classList.toggle('is-active', state.advanced);
        return;
      }
      if (target === els.goalBtn) { openGoal(); return; }
      if (target === els.goalClose || target === els.goalCancel) { els.goalDialog.close(); return; }
      if (target === els.goalSave) { saveGoal(); return; }
      const range = target.getAttribute('data-range');
      if (range) { state.days = Number(range); load(); return; }
      const del = target.getAttribute('data-del');
      if (del) {
        const row = target.closest('.body-row');
        const label = row ? row.querySelector('.body-row-day')?.textContent || '' : '';
        if (!window.confirm(`删除 ${label} 这条记录？`)) return;
        api(`/entries/${del}`, 'DELETE').then(load).catch((error) => toast(error.message || '删除失败', true));
      }
    }

    function onKeydown(event) {
      if (event.key === 'Enter' && (event.target === els.weight || event.target === els.day)) {
        event.preventDefault();
        save();
      }
    }

    if (!els.advanced.innerHTML) els.advanced.innerHTML = advancedHTML();
    element.addEventListener('click', onClick);
    element.addEventListener('keydown', onKeydown);
    load();

    return () => {
      state.disposed = true;
      window.clearTimeout(state.toastTimer);
      element.removeEventListener('click', onClick);
      element.removeEventListener('keydown', onKeydown);
      if (els.goalDialog.open) els.goalDialog.close();
    };
  },
};
