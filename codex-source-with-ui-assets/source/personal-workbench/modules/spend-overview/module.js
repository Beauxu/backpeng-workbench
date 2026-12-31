// 花销总览（总览面只读看板）：本月已花/剩余 + 累积消耗曲线（canvas）+ 日历热力格（CSS grid）。
const API = '/api/plugins/spend-tracker/v1';
const SYMBOL = { CNY: '¥', USD: '$', HKD: 'HK$', EUR: '€', JPY: '¥', GBP: '£', TWD: 'NT$', KRW: '₩', SGD: 'S$', AUD: 'A$', CAD: 'C$', THB: '฿', MYR: 'RM' };
const WEEK_HEAD = ['一', '二', '三', '四', '五', '六', '日'];

function pad2(n) { return String(n).padStart(2, '0'); }
function sym(code) { return SYMBOL[code] || (code ? `${code} ` : '¥'); }
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function currentMonth() { return todayISO().slice(0, 7); }
function monthLabel(ym) { const [y, m] = String(ym).split('-'); return `${y} 年 ${Number(m)} 月`; }
function shiftMonth(ym, delta) {
  const [y, m] = String(ym).split('-').map(Number);
  const d = new Date(y, m - 1 + delta, 1);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}`;
}
function fmtMoney(cents, code, withSymbol = true) {
  const v = Number(cents || 0) / 100;
  const text = v.toLocaleString('zh-CN', { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 });
  return withSymbol ? `${sym(code)}${text}` : text;
}

function withAlpha(color, alpha) {
  const c = String(color || '').trim();
  if (c.startsWith('#')) {
    const hex = c.length === 4 ? `#${c[1]}${c[1]}${c[2]}${c[2]}${c[3]}${c[3]}` : c;
    const r = parseInt(hex.slice(1, 3), 16);
    const g = parseInt(hex.slice(3, 5), 16);
    const b = parseInt(hex.slice(5, 7), 16);
    if (Number.isFinite(r) && Number.isFinite(g) && Number.isFinite(b)) return `rgba(${r},${g},${b},${alpha})`;
  }
  const m = c.match(/rgba?\(([^)]+)\)/);
  if (m) {
    const parts = m[1].split(/[,\s/]+/).map(Number);
    return `rgba(${parts[0]},${parts[1]},${parts[2]},${alpha})`;
  }
  return `rgba(217,164,65,${alpha})`;
}

function drawCurve(canvas, data, cur) {
  const cssW = Math.max(200, Math.round(canvas.clientWidth || 0));
  const cssH = Math.max(64, Math.round(canvas.clientHeight || 0));
  const dpr = Math.min(2, window.devicePixelRatio || 1);
  canvas.width = Math.round(cssW * dpr);
  canvas.height = Math.round(cssH * dpr);
  const g = canvas.getContext('2d');
  if (!g) return;
  g.setTransform(dpr, 0, 0, dpr, 0, 0);
  g.clearRect(0, 0, cssW, cssH);

  const cs = getComputedStyle(canvas);
  const accent = (cs.getPropertyValue('--back-color-accent-primary') || '').trim() || '#d9a441';
  const danger = (cs.getPropertyValue('--back-color-feedback-danger') || '').trim() || '#e05252';
  const mute = (cs.getPropertyValue('--back-color-ink-muted') || '').trim() || '#94a3b8';
  const line = (cs.getPropertyValue('--back-color-line-base') || '').trim() || 'rgba(148,163,184,.28)';

  const daily = Array.isArray(data.daily) ? data.daily : [];
  const N = daily.length || 1;
  const today = data.today || todayISO();
  const monthNow = today.slice(0, 7);
  let lastDay = N;
  if (data.month === monthNow) lastDay = Math.min(N, Number(today.slice(8, 10)));
  else if (data.month > monthNow) lastDay = 0;

  const budget = Math.max(0, Number(data.budget_cents) || 0);
  const cum = [];
  let acc = 0;
  for (let i = 0; i < N; i += 1) { acc += Number(daily[i] && daily[i].cents) || 0; cum.push(acc); }
  const actualTop = lastDay > 0 ? cum[lastDay - 1] : 0;
  const maxVal = Math.max(budget, actualTop, 1);

  const padL = 4;
  const padR = 8;
  const padT = 12;
  const padB = 14;
  const w = Math.max(10, cssW - padL - padR);
  const h = Math.max(10, cssH - padT - padB);
  const xOf = (day) => padL + ((day - 1) / Math.max(1, N - 1)) * w;
  const yOf = (val) => padT + h - Math.min(1, val / maxVal) * h;

  // 基线
  g.strokeStyle = line;
  g.lineWidth = 1;
  g.beginPath();
  g.moveTo(padL, padT + h + 0.5);
  g.lineTo(cssW - padR, padT + h + 0.5);
  g.stroke();

  // 理想节奏（预算 / 天数 匀速直线）
  if (budget > 0) {
    g.save();
    g.setLineDash([4, 4]);
    g.strokeStyle = withAlpha(mute, 0.72);
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(xOf(1), yOf(0));
    g.lineTo(xOf(N), yOf(budget));
    g.stroke();
    g.restore();
  }

  // 实际累积曲线
  if (lastDay > 0) {
    const pts = [];
    for (let d = 1; d <= lastDay; d += 1) pts.push([xOf(d), yOf(cum[d - 1] || 0)]);
    const overBudget = budget > 0 && actualTop > budget;
    const stroke = overBudget ? danger : accent;

    // 面积
    const grad = g.createLinearGradient(0, padT, 0, padT + h);
    grad.addColorStop(0, withAlpha(stroke, 0.26));
    grad.addColorStop(1, withAlpha(stroke, 0));
    g.beginPath();
    g.moveTo(pts[0][0], padT + h);
    pts.forEach((p) => g.lineTo(p[0], p[1]));
    g.lineTo(pts[pts.length - 1][0], padT + h);
    g.closePath();
    g.fillStyle = grad;
    g.fill();

    // 折线
    g.beginPath();
    pts.forEach((p, i) => (i === 0 ? g.moveTo(p[0], p[1]) : g.lineTo(p[0], p[1])));
    g.strokeStyle = stroke;
    g.lineWidth = 1.8;
    g.lineJoin = 'round';
    g.lineCap = 'round';
    g.stroke();

    // 今日点
    const last = pts[pts.length - 1];
    g.beginPath();
    g.arc(last[0], last[1], 3.2, 0, Math.PI * 2);
    g.fillStyle = stroke;
    g.fill();
    g.beginPath();
    g.arc(last[0], last[1], 6, 0, Math.PI * 2);
    g.fillStyle = withAlpha(stroke, 0.18);
    g.fill();
  }
}

export default {
  id: 'spend-overview',
  apiVersion: 3,

  render(ctx) {
    const settings = ctx.settings || {};
    const article = document.createElement('article');
    article.className = 'module-card spend-ov-card';
    article.innerHTML = `
      <div class="module-card-head spend-ov-head">
        <div class="spend-ov-head-main">
          <h3 class="module-card-title">${ctx.escape(ctx.config?.label || settings.title || '花销总览')}</h3>
          <p class="module-card-sub" data-ov-sub>读取中…</p>
        </div>
        <div class="spend-ov-head-actions">
          <button class="spend-ov-ghost" type="button" data-ov-month="-1" aria-label="上个月">‹</button>
          <span class="spend-ov-month" data-ov-month-label>—</span>
          <button class="spend-ov-ghost" type="button" data-ov-month="1" aria-label="下个月">›</button>
        </div>
      </div>
      <div class="spend-ov-hero" data-ov-hero></div>
      <div class="spend-ov-chart">
        <canvas class="spend-ov-canvas" data-ov-canvas></canvas>
        <div class="spend-ov-legend"><span><i class="spend-ov-key is-actual"></i>实际累积</span><span><i class="spend-ov-key is-ideal"></i>理想节奏</span></div>
      </div>
      <div class="spend-ov-heat" data-ov-heat></div>
      <div class="spend-ov-foot" data-ov-foot></div>`;
    return article;
  },

  mount(root, ctx) {
    const els = {
      sub: root.querySelector('[data-ov-sub]'),
      month: root.querySelector('[data-ov-month-label]'),
      hero: root.querySelector('[data-ov-hero]'),
      canvas: root.querySelector('[data-ov-canvas]'),
      heat: root.querySelector('[data-ov-heat]'),
      foot: root.querySelector('[data-ov-foot]'),
    };
    const state = { month: currentMonth(), data: null, linked: null, disposed: false };
    const snap = (v) => ctx.escape(v == null ? '' : v);

    async function load() {
      try {
        const [data, linked] = await Promise.all([
          ctx.api(`${API}/tile?month=${encodeURIComponent(state.month)}&today=${todayISO()}`),
          ctx.api(`${API}/linked`).catch(() => null),
        ]);
        if (state.disposed) return;
        state.data = data;
        state.linked = linked;
        render();
      } catch (error) {
        if (state.disposed) return;
        els.sub.textContent = '读取失败';
        els.hero.innerHTML = `<p class="module-empty">${snap(error.message || '读取失败')}</p>`;
      }
    }

    function render() {
      const d = state.data;
      if (!d) return;
      const cur = d.currency || 'CNY';
      els.month.textContent = monthLabel(state.month);
      els.sub.textContent = `${monthLabel(state.month)} · ${d.entry_count} 笔`;
      const budget = Number(d.budget_cents) || 0;
      const spent = Number(d.spent_cents) || 0;
      const pct = d.pct == null ? null : Number(d.pct);
      let tone = 'none';
      if (budget > 0) tone = spent > budget ? 'over' : (pct >= 75 ? 'warn' : 'ok');
      let pill = '未设预算';
      if (tone === 'over') pill = `超支 ${fmtMoney(Math.abs(d.left_cents || 0), cur)}`;
      else if (tone === 'ok' || tone === 'warn') pill = `还剩 ${fmtMoney(d.left_cents || 0, cur)}`;
      els.hero.innerHTML = `
        <div class="spend-ov-hero-top">
          <div class="spend-ov-amount">
            <span class="spend-ov-cur">${snap(sym(cur))}</span>
            <strong>${snap(fmtMoney(spent, cur, false))}</strong>
            ${budget > 0 ? `<span class="spend-ov-of">/ ${snap(fmtMoney(budget, cur))}</span>` : ''}
          </div>
          <span class="spend-ov-pill is-${tone}">${snap(pill)}</span>
        </div>
        <div class="spend-ov-hero-meta">
          <span>${d.days_left > 0 ? `本月还有 ${d.days_left} 天` : '本月已结束'}</span>
          <span>今日 ${snap(fmtMoney(d.today_cents, cur))}</span>
          ${budget > 0 && d.days_left > 0 && (d.left_cents || 0) > 0 ? `<span>日均可用 ${snap(fmtMoney(Math.floor(d.left_cents / d.days_left), cur))}</span>` : ''}
        </div>
        ${budget > 0 ? `<div class="spend-ov-bar"><span class="spend-ov-bar-fill is-${tone}" data-ov-pct="${Math.min(100, pct || 0)}"></span></div>` : ''}`;
      const fill = els.hero.querySelector('[data-ov-pct]');
      if (fill) fill.style.setProperty('width', `${Number(fill.getAttribute('data-ov-pct')) || 0}%`);
      renderHeat(d);
      drawCurve(els.canvas, d, cur);
      const chips = [];
      if (d.streak_days > 0) chips.push(`<span class="spend-ov-chip">连续记账 <b>${d.streak_days}</b> 天</span>`);
      if (d.no_spend_days > 0) chips.push(`<span class="spend-ov-chip">无支出日 <b>${d.no_spend_days}</b> 天</span>`);
      if (d.saved_cents > 0) chips.push(`<span class="spend-ov-chip is-good">拦下 <b>${d.saved_count}</b> 次 · 省下 <b>${snap(fmtMoney(d.saved_cents, cur))}</b></span>`);
      const linked = state.linked;
      if (linked && linked.accounts > 0) chips.push(`<span class="spend-ov-chip">资产账户 <b>${linked.accounts}</b> 个 · 合计 <b>${snap(fmtMoney(linked.assets_cents, linked.base || cur))}</b></span>`);
      if (!chips.length) chips.push('<span class="spend-ov-chip is-muted">记一笔就会出现在这里</span>');
      els.foot.innerHTML = chips.join('');
    }

    function renderHeat(d) {
      const cur = d.currency || 'CNY';
      const days = Array.isArray(d.daily) ? d.daily : [];
      if (!days.length) { els.heat.innerHTML = ''; return; }
      const first = new Date(`${days[0].date}T00:00:00`);
      const offset = (first.getDay() + 6) % 7; // 周一开头
      const max = Math.max(...days.map((x) => Number(x.cents) || 0), 1);
      const monthNow = todayISO().slice(0, 7);
      const cells = WEEK_HEAD.map((w) => `<span class="spend-ov-wd">${w}</span>`).join('');
      const blanks = Array.from({ length: offset }, () => '<span class="spend-ov-cell is-blank"></span>').join('');
      const items = days.map((item) => {
        const cents = Number(item.cents) || 0;
        const level = cents <= 0 ? 0 : Math.min(4, 1 + Math.floor((cents / max) * 3.999));
        const isToday = item.date === d.today;
        const future = d.month === monthNow ? Number(item.date.slice(8, 10)) > Number(d.today.slice(8, 10)) : d.month > monthNow;
        const cls = ['spend-ov-cell', `is-l${level}`, isToday ? 'is-today' : '', future ? 'is-future' : ''].filter(Boolean).join(' ');
        return `<span class="${cls}" title="${snap(item.date)} ${snap(fmtMoney(cents, cur))}"></span>`;
      }).join('');
      els.heat.innerHTML = `<div class="spend-ov-heat-grid">${cells}${blanks}${items}</div>`;
    }

    const onRootClick = (event) => {
      const btn = event.target.closest('[data-ov-month]');
      if (!btn) return;
      state.month = shiftMonth(state.month, Number(btn.getAttribute('data-ov-month')));
      load();
    };

    let ro = null;
    const redraw = () => { if (state.data) drawCurve(els.canvas, state.data, state.data.currency || 'CNY'); };
    if (typeof ResizeObserver === 'function') {
      ro = new ResizeObserver(() => redraw());
      ro.observe(els.canvas);
    }
    window.addEventListener('resize', redraw);
    root.addEventListener('click', onRootClick);

    load();

    return () => {
      state.disposed = true;
      if (ro) ro.disconnect();
      window.removeEventListener('resize', redraw);
      root.removeEventListener('click', onRootClick);
    };
  },
};
