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
        ${isOverview ? '<select class="module-input" name="identity_id" required aria-label="归属身份"></select>' : ''}
        <input class="module-input" name="title" maxlength="120" placeholder="添加一项待办…" autocomplete="off" required>
        <input class="module-input module-date" name="due_at" type="date" aria-label="截止日期">
        <button class="module-primary-button" type="submit">添加</button>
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

    const list = root.querySelector('[data-task-list]');
    const sub = root.querySelector('[data-task-sub]');
    const form = root.querySelector('[data-task-form]');
    const identityRow = root.querySelector('[data-tt-identity-row]');
    const settings = ctx.settings || {};

    function weeklyStats() {
      const { monday, next } = weekBounds();
      const weekly = tasks.filter((task) => {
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

    function visibleTasks() {
      let rows = tasks;
      if (filter === 'done') rows = rows.filter((task) => task.done);
      else if (filter !== 'all') rows = rows.filter((task) => !task.done);
      if (isOverview && identityFilter !== 'all') rows = rows.filter((task) => String(task.identity_id) === identityFilter);
      return rows;
    }

    function renderList() {
      const open = tasks.filter((task) => !task.done).length;
      const done = tasks.length - open;
      sub.textContent = tasks.length ? `${open} 项未完成 · ${done} 项已完成` : '还没有待办';
      renderIdentityFilters();
      const rows = visibleTasks();
      if (!rows.length) {
        list.innerHTML = `<p class="module-empty">${tasks.length ? '这一栏是空的' : '添加第一项待办，或从设置里调整周目标。'}</p>`;
        return;
      }
      list.innerHTML = rows.map((task) => {
        const due = dueLabel(task.due_at);
        const late = !task.done && task.due_at && new Date(task.due_at) < new Date(new Date().toDateString());
        const badge = isOverview
          ? `<button class="module-task-identity" type="button" data-open-identity="${Number(task.identity_id)}">${ctx.escape(identityName(task.identity_id))}</button>`
          : '';
        return `<div class="module-task-row ${task.done ? 'is-done' : ''}" data-task-id="${Number(task.id)}">
          <button class="task-check ${task.done ? 'checked' : ''}" type="button" data-tt-toggle aria-label="${task.done ? '标记为未完成' : '标记为完成'}">${task.done ? '✓' : ''}</button>
          <div class="module-task-copy">
            <span class="module-task-title">${ctx.escape(task.title)}</span>
            ${due ? `<span class="module-task-due ${late ? 'is-late' : ''}">${ctx.escape(due)}</span>` : ''}
          </div>
          ${badge}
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
      busy = true;
      const task = tasks.find((item) => Number(item.id) === Number(id));
      try {
        await ctx.api(`/api/tasks/${Number(id)}`, 'PUT', { done: !task.done });
        task.done = !task.done;
        renderProgress();
        renderList();
      } catch (error) {
        ctx.toast?.(error.message || '更新失败');
      } finally {
        busy = false;
      }
    }

    async function remove(id) {
      if (busy) return;
      busy = true;
      try {
        await ctx.api(`/api/tasks/${Number(id)}`, 'DELETE');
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
      const toggleButton = event.target.closest('[data-tt-toggle]');
      if (toggleButton) {
        toggle(Number(toggleButton.closest('[data-task-id]').dataset.taskId));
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
      if (busy) return;
      const title = form.elements.title.value.trim();
      if (!title) return;
      const identityId = isOverview ? Number(form.elements.identity_id.value) : Number(ctx.identity.id);
      if (!identityId) { ctx.toast?.('请选择归属身份'); return; }
      busy = true;
      try {
        const result = await ctx.api('/api/tasks', 'POST', { identity_id: identityId, title, due_at: form.elements.due_at.value || '' });
        tasks.push(result.task);
        form.reset();
        renderProgress();
        renderList();
        form.elements.title.focus();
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
