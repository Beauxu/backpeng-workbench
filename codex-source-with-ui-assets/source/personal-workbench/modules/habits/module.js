const WEEKDAYS = ['一', '二', '三', '四', '五', '六', '日'];

function isoDate(date) {
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const day = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function parseDate(value) {
  const [year, month, day] = value.split('-').map(Number);
  return new Date(year, month - 1, day);
}

function scheduleLabel(schedule) {
  if (!schedule || schedule.kind !== 'weekly' || !Array.isArray(schedule.days) || schedule.days.length === 7) return '每天';
  if (schedule.days.length === 5 && [1, 2, 3, 4, 5].every((day) => schedule.days.includes(day))) return '工作日';
  return schedule.days.slice().sort((a, b) => a - b).map((day) => `周${WEEKDAYS[day - 1]}`).join('、');
}

function isScheduled(date, schedule) {
  const days = schedule?.days?.length ? schedule.days : [1, 2, 3, 4, 5, 6, 7];
  return days.includes(date.getDay() === 0 ? 7 : date.getDay());
}

function habitEndpoint(ctx) {
  return `/api/identities/${Number(ctx.identity.id)}/habits/${encodeURIComponent(ctx.instance.instance_id)}`;
}

export default {
  id: 'habits',
  apiVersion: 2,

  render(ctx) {
    const settings = ctx.settings || {};
    const article = document.createElement('article');
    article.className = 'module-card identity-habit-card';
    article.dataset.instance = ctx.instance.instance_id;
    article.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title" data-habit-title>${ctx.escape(settings.habitName || '新习惯')}</h3>
          <p class="module-card-sub" data-habit-sub>${ctx.escape(scheduleLabel(settings.schedule))}</p>
        </div>
        <span class="habit-today-pill" data-habit-today hidden>今日已完成</span>
      </div>
      <div class="habit-blocks" data-habit-blocks><p class="module-empty">读取中…</p></div>`;
    return article;
  },

  mount(root, ctx) {
    let disposed = false;
    let payload = null;
    let editing = false;
    const settings = ctx.settings || {};
    const SPEND_SOURCE_MAP = { '花销-今天记了账': 'recorded', '花销-今天无支出': 'nospend' };
    const spendSource = SPEND_SOURCE_MAP[settings.spendSource] || '';
    const order = Array.isArray(settings.blockOrder) && settings.blockOrder.length ? settings.blockOrder : ['checkin', 'streak', 'heatmap'];
    const views = new Set(Array.isArray(settings.views) ? settings.views : order);
    const blocksHost = root.querySelector('[data-habit-blocks]');
    const today = new Date();
    const todayKey = isoDate(today);
    const endpoint = habitEndpoint(ctx);

    function recentDays(count) {
      return Array.from({ length: count }, (_, index) => {
        const date = new Date(today);
        date.setDate(date.getDate() - (count - 1 - index));
        return date;
      });
    }

    function blockHtml(key) {
      if (!payload) return '';
      const logs = payload.logs || {};
      const stats = payload.stats || {};
      const doneToday = Number(logs[todayKey]?.value) === 1;
      if (key === 'checkin') {
        const week = recentDays(7);
        return `<section class="habit-block" data-habit-block="checkin">
          <div class="habit-block-head">
            <span class="habit-block-title">今日打卡</span>
            ${editing ? '<button class="habit-drag-handle" type="button" data-habit-drag aria-label="拖动调整顺序">⠿</button>' : ''}
          </div>
          <div class="habit-checkin-row">
            <button class="habit-check-button ${doneToday ? 'is-done' : ''}" type="button" data-habit-check ${(isScheduled(today, settings.schedule) && !spendSource) ? '' : 'disabled'}>
              <span class="habit-check-mark">${doneToday ? '✓' : '＋'}</span>
              <span>${spendSource ? (isScheduled(today, settings.schedule) ? (doneToday ? '花销条件已满足' : (spendSource === 'recorded' ? '今天还没记账' : '今天已经花钱了')) : '今天休息') : (isScheduled(today, settings.schedule) ? (doneToday ? '已完成，点击撤销' : '完成今天的习惯') : '今天休息')}</span>
            </button>
            <div class="habit-week-dots" aria-label="最近七天">
              ${week.map((date) => {
                const key = isoDate(date);
                const value = Number(logs[key]?.value) === 1;
                const scheduled = isScheduled(date, settings.schedule);
                return `<span class="habit-dot ${value ? 'is-done' : ''} ${scheduled ? '' : 'is-off'} ${key === todayKey ? 'is-today' : ''}" title="${key}${value ? ' 已完成' : ''}">${value ? '✓' : date.getDate()}</span>`;
              }).join('')}
            </div>
          </div>
        </section>`;
      }
      if (key === 'streak') {
        return `<section class="habit-block" data-habit-block="streak">
          <div class="habit-block-head">
            <span class="habit-block-title">连续天数</span>
            ${editing ? '<button class="habit-drag-handle" type="button" data-habit-drag aria-label="拖动调整顺序">⠿</button>' : ''}
          </div>
          <div class="habit-streak-row">
            <div class="habit-streak-main"><strong>${Number(stats.current) || 0}</strong><span>当前连续</span></div>
            <div class="habit-streak-side"><strong>${Number(stats.best) || 0}</strong><span>最长</span></div>
            <div class="habit-streak-side"><strong>${Number(stats.rate30) || 0}%</strong><span>近 30 天</span></div>
          </div>
        </section>`;
      }
      if (key === 'heatmap') {
        const start = new Date(today);
        start.setDate(start.getDate() - 83);
        start.setDate(start.getDate() - ((start.getDay() + 6) % 7));
        const cells = Array.from({ length: 84 }, (_, index) => {
          const date = new Date(start);
          date.setDate(start.getDate() + index);
          const key = isoDate(date);
          const value = Number(logs[key]?.value) === 1;
          const future = date > today;
          return `<span class="habit-cell ${value ? 'is-done' : ''} ${future ? 'is-future' : ''} ${isScheduled(date, settings.schedule) ? '' : 'is-off'}" title="${key}${value ? ' 已完成' : ''}"></span>`;
        });
        return `<section class="habit-block" data-habit-block="heatmap">
          <div class="habit-block-head">
            <span class="habit-block-title">最近 12 周</span>
            ${editing ? '<button class="habit-drag-handle" type="button" data-habit-drag aria-label="拖动调整顺序">⠿</button>' : ''}
          </div>
          <div class="habit-heatmap">${cells.join('')}</div>
          <div class="habit-heatmap-legend"><span>少</span><i></i><i class="is-done"></i><span>多</span></div>
        </section>`;
      }
      return '';
    }

    function renderBlocks() {
      const visible = order.filter((key) => views.has(key));
      if (!payload) {
        blocksHost.innerHTML = '<p class="module-empty">读取中…</p>';
        return;
      }
      root.querySelector('[data-habit-today]').hidden = Number(payload.logs?.[todayKey]?.value) !== 1;
      root.querySelector('[data-habit-title]').textContent = settings.habitName || '新习惯';
      root.querySelector('[data-habit-sub]').textContent = scheduleLabel(settings.schedule) + (spendSource ? (spendSource === 'recorded' ? ' · 来自花销记账' : ' · 来自花销无支出') : '');
      if (!visible.length) {
        blocksHost.innerHTML = '<p class="module-empty">还没有显示块。打开设置，勾选今日打卡、连续天数或热力图。</p>';
        return;
      }
      blocksHost.innerHTML = visible.map(blockHtml).join('');
    }

    function isoDateOf(date) {
      return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
    }

    function deriveStats(logs) {
      const keys = Object.keys(logs).sort();
      const start = keys.length ? parseDate(keys[0]) : new Date(today);
      let best = 0;
      let run = 0;
      let scheduled30 = 0;
      let done30 = 0;
      const thirty = new Date(today);
      thirty.setDate(thirty.getDate() - 29);
      const cur = new Date(start);
      while (cur <= today) {
        if (isScheduled(cur, settings.schedule)) {
          const done = Number(logs[isoDateOf(cur)]?.value) === 1;
          run = done ? run + 1 : 0;
          if (run > best) best = run;
          if (cur >= thirty) { scheduled30 += 1; if (done) done30 += 1; }
        }
        cur.setDate(cur.getDate() + 1);
      }
      let current = 0;
      const back = new Date(today);
      while (back >= start) {
        if (isScheduled(back, settings.schedule)) {
          if (Number(logs[isoDateOf(back)]?.value) === 1) current += 1; else break;
        }
        back.setDate(back.getDate() - 1);
      }
      return { current, best, rate30: scheduled30 ? Math.round((done30 * 100) / scheduled30) : 0 };
    }

    async function applySpendSource() {
      const logs = { ...(payload?.logs || {}) };
      const months = new Set();
      const base = new Date(today);
      for (let i = 0; i < 90; i += 1) {
        const d = new Date(base);
        d.setDate(base.getDate() - i);
        months.add(isoDateOf(d).slice(0, 7));
      }
      const dayMap = new Map();
      let firstOn = '';
      await Promise.all([...months].map(async (month) => {
        try {
          const tile = await ctx.api(`/api/plugins/spend-tracker/v1/tile?month=${month}&today=${todayKey}`);
          if (tile.first_entry_on && (!firstOn || tile.first_entry_on < firstOn)) firstOn = tile.first_entry_on;
          (tile.daily || []).forEach((item) => dayMap.set(item.date, Number(item.cents) || 0));
        } catch (_) { /* 没装花销模块就当成没花 */ }
      }));
      dayMap.forEach((cents, date) => {
        if (date > todayKey) return;
        // 「无支出」只在有记账历史之后才算，不能把没数据的老日子也算成省钱
        const done = spendSource === 'recorded' ? cents > 0 : (cents === 0 && (!firstOn || date >= firstOn));
        logs[date] = { value: done ? 1 : 0 };
      });
      payload = { ...payload, logs, stats: deriveStats(logs) };
    }

    async function load() {
      try {
        payload = await ctx.api(endpoint);
        if (spendSource) await applySpendSource();
        if (!disposed) renderBlocks();
      } catch (error) {
        if (!disposed) blocksHost.innerHTML = `<p class="module-empty">${ctx.escape(error.message || '读取失败')}</p>`;
      }
    }

    async function toggleToday() {
      if (!payload || spendSource) return;
      const done = Number(payload.logs?.[todayKey]?.value) === 1;
      try {
        payload = await ctx.api(`${endpoint}/check`, 'POST', { date: todayKey, value: done ? 0 : 1 });
        renderBlocks();
      } catch (error) {
        ctx.toast?.(error.message || '打卡失败');
      }
    }

    root.addEventListener('click', (event) => {
      if (event.target.closest('[data-habit-check]')) toggleToday();
    });

    let dragging = null;
    let startY = 0;

    root.addEventListener('pointerdown', (event) => {
      const handle = event.target.closest('[data-habit-drag]');
      if (!editing || !handle || event.button !== 0) return;
      dragging = handle.closest('[data-habit-block]');
      if (!dragging) return;
      event.preventDefault();
      startY = event.clientY;
      dragging.classList.add('is-dragging');
      handle.setPointerCapture?.(event.pointerId);
    });

    root.addEventListener('pointermove', (event) => {
      if (!dragging) return;
      event.preventDefault();
      const blocks = [...blocksHost.querySelectorAll('[data-habit-block]')];
      const target = blocks.find((block) => {
        if (block === dragging) return false;
        const box = block.getBoundingClientRect();
        return event.clientY > box.top && event.clientY < box.bottom;
      });
      if (!target) return;
      const targetBox = target.getBoundingClientRect();
      const after = event.clientY > targetBox.top + targetBox.height / 2;
      blocksHost.insertBefore(dragging, after ? target.nextSibling : target);
    });

    function finishDrag() {
      if (!dragging) return;
      dragging.classList.remove('is-dragging');
      dragging = null;
      const nextOrder = [...blocksHost.querySelectorAll('[data-habit-block]')].map((block) => block.dataset.habitBlock);
      if (nextOrder.length && nextOrder.join(',') !== order.join(',')) {
        order.splice(0, order.length, ...nextOrder);
        ctx.updateSettings?.({ blockOrder: nextOrder });
      }
    }

    root.addEventListener('pointerup', finishDrag);
    root.addEventListener('pointercancel', finishDrag);

    load();
    return {
      setEditing(value) {
        editing = Boolean(value);
        root.classList.toggle('is-editing', editing);
        renderBlocks();
      },
      destroy() { disposed = true; },
    };
  },

  async exportData(ctx) {
    const payload = await ctx.api(habitEndpoint(ctx));
    const logs = payload?.logs || {};
    return Object.keys(logs).length ? { logs } : null;
  },

  async importData(ctx, data) {
    const logs = data?.logs;
    if (!logs || typeof logs !== 'object' || !Object.keys(logs).length) return;
    await ctx.api(habitEndpoint(ctx), 'PUT', { logs });
  },

  async clearData(ctx) {
    await ctx.api(habitEndpoint(ctx), 'DELETE');
  },
};