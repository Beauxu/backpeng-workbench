// 健康总览（总览面只读砖块）：把身体数据 + 训练的关键状态浓缩成一块。
// 自己不存数据，只读两个模块的 tile/state 接口，所以删掉砖块不会丢任何东西。
const BODY = '/api/plugins/body-log/v1';
const WORKOUT = '/api/plugins/workout/v1';
const MEAL = '/api/plugins/meal-log/v1';
const PART_COLORS = { 胸: '#a78bfa', 背: '#38bdf8', 肩: '#818cf8', 手臂: '#f472b6', 腿臀: '#34d399', 核心: '#fbbf24', 全身: '#94a3b8' };

function pad2(n) { return String(n).padStart(2, '0'); }
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function dayLabel(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return `${m} 月 ${d} 日 周${'日一二三四五六'[date.getDay()]}`;
}
function fmt(value, digits = 1) { return value == null ? '—' : Number(value).toFixed(digits); }
function signed(value) {
  if (value == null) return '—';
  const n = Number(value);
  if (Math.abs(n) < 0.05) return '持平';
  return `${n < 0 ? '↓' : '↑'} ${Math.abs(n).toFixed(1)}`;
}

function sparkline(rows, target) {
  const pts = rows.filter((row) => row.weight != null);
  if (pts.length < 2) return '<p class="fov-hint">再记两天体重，这里就有曲线。</p>';
  const w = 160; const h = 46; const pad = 5;
  const values = pts.map((row) => row.weight);
  let low = Math.min(...values); let high = Math.max(...values);
  if (target != null) { low = Math.min(low, target); high = Math.max(high, target); }
  if (high - low < 1) { high += 0.5; low -= 0.5; }
  const x = (i) => pad + (i * (w - pad * 2)) / (pts.length - 1);
  const y = (v) => pad + ((high - v) * (h - pad * 2)) / (high - low);
  const line = pts.map((row, i) => `${x(i).toFixed(1)},${y(row.weight).toFixed(1)}`).join(' ');
  const targetLine = target == null ? '' :
    `<line class="fov-target" x1="${pad}" y1="${y(target).toFixed(1)}" x2="${w - pad}" y2="${y(target).toFixed(1)}"></line>`;
  return `<svg class="fov-spark" viewBox="0 0 ${w} ${h}" role="img" aria-label="体重趋势">
      ${targetLine}
      <polyline class="fov-line" points="${line}"></polyline>
      <circle class="fov-dot" cx="${x(pts.length - 1).toFixed(1)}" cy="${y(pts[pts.length - 1].weight).toFixed(1)}" r="2.6"></circle>
    </svg>`;
}

function partBars(parts) {
  if (!parts || !parts.length) return '<p class="fov-hint">这周还没有训练组数。</p>';
  const max = Math.max(...parts.map((row) => row.sets), 1);
  const h = 12;
  const w = 160;
  const bars = parts.slice(0, 6).map((row, index) => {
    const y = index * 16 + 4;
    const width = Math.max(2, row.sets / max * (w - 54));
    return `<text x="0" y="${y + 8}" class="fov-bar-label">${row.part}</text>
            <rect x="40" y="${y}" width="${width.toFixed(1)}" height="${h}" rx="3"
                  fill="${PART_COLORS[row.part] || '#94a3b8'}"></rect>
            <text x="${(42 + width).toFixed(1)}" y="${y + 8}" class="fov-bar-value">${row.sets}</text>`;
  }).join('');
  return `<svg class="fov-parts" viewBox="0 0 ${w} ${(Math.min(parts.length, 6) * 16) + 8}" role="img" aria-label="肌群组数">${bars}</svg>`;
}

export default {
  id: 'fitness-overview',
  apiVersion: 3,

  render(ctx) {
    const article = document.createElement('article');
    article.className = 'module-card fov-card';
    article.innerHTML = `
      <header class="module-card-head fov-head">
        <span class="module-card-title">健康总览</span>
        <span class="fov-date" data-fov-date></span>
      </header>
      <div class="fov-status" data-fov-status></div>
      <div class="fov-grid">
        <section class="fov-panel"><h4>身体</h4><div data-fov-weight></div></section>
        <section class="fov-panel"><h4>本周训练</h4><div data-fov-train></div></section>
        <section class="fov-panel"><h4>今日摄入</h4><div data-fov-intake></div></section>
        <section class="fov-panel"><h4>近 28 天肌群组数</h4><div data-fov-parts></div></section>
      </div>
      <p class="fov-hint" data-fov-hint hidden></p>
    `;
    return article;
  },

  mount(element, ctx) {
    const esc = ctx.escape;
    const els = {
      date: element.querySelector('[data-fov-date]'),
      status: element.querySelector('[data-fov-status]'),
      weight: element.querySelector('[data-fov-weight]'),
      train: element.querySelector('[data-fov-train]'),
      intake: element.querySelector('[data-fov-intake]'),
      parts: element.querySelector('[data-fov-parts]'),
      hint: element.querySelector('[data-fov-hint]'),
    };
    const state = { disposed: false, timer: 0 };
    const get = (path) => fetch(path, { credentials: 'same-origin' }).then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    });

    function statusPills(body, workout) {
      const pills = [
        { on: Boolean(body && body.logged_today), label: body && body.logged_today ? '今天已称重' : `还没称重${body && body.latest_day ? `（${dayLabel(body.latest_day)}）` : ''}` },
        { on: Boolean(workout && workout.trained_today), label: workout && workout.trained_today ? '今天已训练' : `今天没练${workout && workout.last_day ? `（上次 ${dayLabel(workout.last_day)}）` : ''}` },
      ];
      return pills.map((pill) => `<span class="fov-pill ${pill.on ? 'is-on' : ''}">${pill.on ? '✓' : '○'} ${esc(pill.label)}</span>`).join('');
    }

    function weightPanel(body, bodyState) {
      if (!body || !body.latest_weight) return '<p class="fov-hint">还没有身体数据。去身份页加「身体数据」卡片，每天早上称一次。</p>';
      const stats = (bodyState && bodyState.stats) || {};
      const target = body.target_weight;
      return `
        <div class="fov-nums">
          <div><strong>${fmt(body.latest_weight)} kg</strong><span>${esc(dayLabel(body.latest_day))}</span></div>
          <div><strong>${fmt(body.avg7)} kg</strong><span>7 日均值</span></div>
          <div><strong>${body.to_target == null ? '—' : `${fmt(Math.abs(body.to_target))} kg`}</strong>
               <span>${body.to_target == null ? '未设目标' : (body.to_target > 0 ? '距目标还要减' : '已达目标')}</span></div>
          <div><strong>${esc(signed(body.week_change))}</strong><span>周变化</span></div>
        </div>
        ${sparkline(bodyState ? bodyState.chart : [], target)}
        <p class="fov-sub">${body.projected_date ? `按近期速率约 ${esc(dayLabel(body.projected_date))} 达到 ${fmt(target)} kg` : '设了目标体重后，这里会按近期速率推算达标日期'}${stats.streak_days ? ` · 连续记录 ${stats.streak_days} 天` : ''}</p>`;
    }

    function intakePanel(meal) {
      if (!meal) return '<p class="fov-hint">还没有饮食数据。去身份页加「饮食」卡片，搜食物点份量就能记。</p>';
      const target = meal.target_kcal;
      const remaining = meal.remaining;
      const over = remaining != null && remaining < 0;
      return `
        <div class="fov-nums">
          <div><strong>${fmt(meal.kcal, 0)}</strong><span>今日大卡</span></div>
          <div><strong>${target == null ? '—' : (over ? `超 ${fmt(Math.abs(remaining), 0)}` : `剩 ${fmt(remaining, 0)}`)}</strong>
               <span>${target == null ? '未设热量目标' : '距目标'}</span></div>
          <div><strong>${fmt(meal.protein, 0)} g</strong><span>蛋白质</span></div>
          <div><strong>${fmt(meal.avg_kcal_7, 0)}</strong><span>7 日均值</span></div>
        </div>
        <p class="fov-sub">${meal.logged_today ? `今天记了 ${meal.meals_today} 餐` : '今天还没记吃的'}${meal.streak_days > 1 ? ` · 连续 ${meal.streak_days} 天` : ''}</p>`;
    }

    function trainPanel(workout) {
      if (!workout) return '<p class="fov-hint">还没有训练数据。去身份页加「训练」卡片。</p>';
      return `
        <div class="fov-nums">
          <div><strong>${workout.week_sessions} 次</strong><span>本周训练</span></div>
          <div><strong>${fmt(workout.week_volume, 0)}</strong><span>本周容量</span></div>
          <div><strong>${workout.streak_weeks} 周</strong><span>连续周数</span></div>
          <div><strong>${workout.week_cardio_minutes} 分</strong><span>本周有氧</span></div>
        </div>
        <p class="fov-sub">${workout.last_name ? `上次：${esc(workout.last_name)}（${esc(dayLabel(workout.last_day))}）` : '还没有训练记录'} · 本周 ${workout.week_sets} 组</p>`;
    }

    async function load() {
      const results = await Promise.allSettled([
        get(`${BODY}/tile`), get(`${BODY}/state?days=45`), get(`${WORKOUT}/tile`), get(`${MEAL}/tile`),
      ]);
      if (state.disposed) return;
      const pick = (index) => (results[index].status === 'fulfilled' ? results[index].value : null);
      const body = pick(0);
      const bodyState = pick(1);
      const workout = pick(2);
      const meal = pick(3);
      els.date.textContent = dayLabel(todayISO());
      els.status.innerHTML = statusPills(body, workout);
      els.weight.innerHTML = weightPanel(body, bodyState);
      els.train.innerHTML = trainPanel(workout);
      els.intake.innerHTML = intakePanel(meal);
      els.parts.innerHTML = partBars(workout && workout.body_parts);
      const missing = !body && !workout;
      els.hint.hidden = !missing;
      if (missing) els.hint.textContent = '读不到身体数据/训练模块：确认这两个卡片已装到某个身份页面（数据是全局共享的，跟身份无关）。';
    }

    const abort = new AbortController();
    window.addEventListener('wb:meal-changed', () => { if (!state.disposed) load(); }, { signal: abort.signal });
    load();
    state.timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden') load();
    }, 90000);

    return () => {
      state.disposed = true;
      abort.abort();
      window.clearInterval(state.timer);
    };
  },
};
