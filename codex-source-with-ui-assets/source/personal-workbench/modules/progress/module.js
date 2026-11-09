function weekBounds() {
  const now = new Date();
  const monday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7);
  const next = new Date(monday);
  next.setDate(next.getDate() + 7);
  return { monday, next };
}

export default {
  id: 'progress',
  apiVersion: 2,

  render(ctx) {
    const settings = ctx.settings || {};
    const article = document.createElement('article');
    article.className = 'module-card identity-progress-card';
    article.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">${ctx.escape(settings.title || ctx.config?.label || '本周进度')}</h3>
          <p class="module-card-sub" data-progress-sub>本周已完成</p>
        </div>
      </div>
      <div class="progress-ring-wrap">
        <div class="progress-ring" data-ring>
          <div class="progress-ring-inner">
            <strong data-progress-done>0</strong>
            <span>/ <span data-progress-goal>3</span></span>
          </div>
        </div>
      </div>
      <div class="progress-metrics">
        <div><strong data-progress-open>0</strong><span>未完成</span></div>
        <div><strong data-progress-rate>0%</strong><span>完成率</span></div>
        ${settings.showRemaining === false ? '' : '<div><strong data-progress-left>3</strong><span>还差</span></div>'}
      </div>
      <p class="module-hint" data-progress-hint>本周目标</p>`;
    return article;
  },

  mount(root, ctx) {
    let disposed = false;
    const settings = ctx.settings || {};
    const goal = Math.max(1, Number(settings.weeklyGoal) || 3);

    async function load() {
      try {
        const data = await ctx.api('/api/data');
        if (disposed) return;
        const tasks = (data.tasks || []).filter((task) => Number(task.identity_id) === Number(ctx.identity.id));
        const { monday, next } = weekBounds();
        const weekly = tasks.filter((task) => {
          const date = new Date(task.due_at || task.created_at);
          return !Number.isNaN(date.getTime()) && date >= monday && date < next;
        });
        const done = weekly.filter((task) => task.done).length;
        const open = weekly.filter((task) => !task.done).length;
        const percent = Math.min(100, Math.round((done / goal) * 100));
        root.querySelector('[data-progress-done]').textContent = done;
        root.querySelector('[data-progress-goal]').textContent = goal;
        root.querySelector('[data-progress-open]').textContent = open;
        root.querySelector('[data-progress-rate]').textContent = `${percent}%`;
        const left = Math.max(0, goal - done);
        const leftNode = root.querySelector('[data-progress-left]');
        if (leftNode) leftNode.textContent = left;
        root.querySelector('[data-ring]').style.setProperty('--progress', percent);
        root.querySelector('[data-progress-sub]').textContent = weekly.length ? `本周共 ${weekly.length} 项任务` : '本周还没有任务';
        root.querySelector('[data-progress-hint]').textContent = left ? `再完成 ${left} 项就达到周目标` : '本周目标已达成';
      } catch (error) {
        if (!disposed) root.querySelector('[data-progress-sub]').textContent = error.message || '读取失败';
      }
    }

    load();
    return () => { disposed = true; };
  },
};