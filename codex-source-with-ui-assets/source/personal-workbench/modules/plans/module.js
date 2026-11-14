/* 身份计划（总览页）：列出所有身份的本周进度摘要。
 * 数据走 /api/data（identities + tasks），点击卡片跳转对应身份
 * （data-open-identity 由 app.js 的全局委托处理，模块直接用即可）。 */

function weekBounds() {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const next = new Date(monday);
  next.setDate(next.getDate() + 7);
  return { monday, next };
}

function statsFor(identity, tasks) {
  const mine = tasks.filter((task) => Number(task.identity_id) === Number(identity.id));
  const { monday, next } = weekBounds();
  const weekly = mine.filter((task) => {
    const date = new Date(task.due_at || task.created_at);
    return !Number.isNaN(date.getTime()) && date >= monday && date < next;
  });
  const completed = weekly.filter((task) => task.done).length;
  const open = weekly.filter((task) => !task.done).length;
  const goal = Number(identity.weekly_goal) || 3;
  return { weekly: weekly.length, completed, open, goal, progress: Math.min(100, Math.round((completed / goal) * 100)) };
}

export default {
  id: 'plans',
  apiVersion: 2,

  render(ctx) {
    const settings = ctx.settings || {};
    const article = document.createElement('article');
    article.className = 'module-card plans-card';
    article.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">${ctx.escape(ctx.config?.label || settings.title || '身份计划')}</h3>
          <p class="module-card-sub" data-plans-sub>读取中…</p>
        </div>
        <button class="module-icon-button" type="button" data-plans-refresh title="刷新">↻</button>
      </div>
      <div class="plans-list" data-plans-list><p class="module-empty">读取中…</p></div>`;
    return article;
  },

  mount(root, ctx) {
    let disposed = false;
    const list = root.querySelector('[data-plans-list]');
    const sub = root.querySelector('[data-plans-sub]');

    async function load() {
      try {
        const data = await ctx.api('/api/data');
        if (disposed) return;
        const identities = data.identities || [];
        const tasks = data.tasks || [];
        sub.textContent = identities.length ? `${identities.length} 个身份` : '还没有身份';
        if (!identities.length) {
          list.innerHTML = '<p class="module-empty">先创建一个身份，这里会显示它的本周进度。</p>';
          return;
        }
        list.innerHTML = identities.map((item) => {
          const s = statsFor(item, tasks);
          const color = /^#[0-9a-fA-F]{6}$/.test(item.color || '') ? item.color : '';
          const colorStyle = color ? ` data-plan-accent="${ctx.escape(color)}"` : '';
          return `<article class="plan-row" data-open-identity="${Number(item.id)}" tabindex="0" role="button" aria-label="打开身份：${ctx.escape(item.name)}"${colorStyle}>
            <div class="plan-row-top">
              <span class="plan-row-dot"></span>
              <span class="plan-row-name">${ctx.escape(item.name)}</span>
              <span class="plan-row-percent">${s.progress}%</span>
            </div>
            <div class="plan-row-meta">本周 ${s.weekly} 项 · 已完成 ${s.completed} · 剩余 ${s.open}</div>
            <div class="plan-row-track"><span data-plan-width="${s.progress}"></span></div>
          </article>`;
        }).join('');
        paintStyles(list);
      } catch (error) {
        if (!disposed) {
          sub.textContent = '读取失败';
          list.innerHTML = `<p class="module-empty">${ctx.escape(error.message || '读取失败')}</p>`;
        }
      }
    }

    /* CSP 的 style-src 不含 'unsafe-inline'，HTML 里的 style 属性会被丢弃，
     * 颜色与进度条宽度只能走 CSSOM 赋值。 */
    function paintStyles(scope) {
      scope.querySelectorAll('[data-plan-accent]').forEach((el) => {
        el.style.setProperty('--plan-accent', el.getAttribute('data-plan-accent'));
      });
      scope.querySelectorAll('[data-plan-width]').forEach((el) => {
        const pct = Number(el.getAttribute('data-plan-width'));
        el.style.setProperty('width', `${Number.isFinite(pct) ? pct : 0}%`);
      });
    }

    root.addEventListener('click', (event) => {
      if (event.target.closest('[data-plans-refresh]')) load();
    });

    load();
    return () => { disposed = true; };
  },
};
