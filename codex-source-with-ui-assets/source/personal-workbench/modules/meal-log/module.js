// 饮食（meal-log）：按餐记录吃了什么，热量和三大营养素自动算。
// 数据全局一份（不按身份隔离）；录入路径尽量短：搜名字 → 点份量 → 完事。
const API = '/api/plugins/meal-log/v1';
const MEAL_ORDER = ['breakfast', 'lunch', 'dinner', 'snack'];
const MEAL_LABELS = { breakfast: '早餐', lunch: '午餐', dinner: '晚餐', snack: '加餐' };
const uid = `ml${Math.random().toString(36).slice(2, 8)}`;

function pad2(n) { return String(n).padStart(2, '0'); }
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function dayLabel(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const week = '日一二三四五六'[date.getDay()];
  const now = new Date();
  const sameYear = date.getFullYear() === now.getFullYear();
  return `${sameYear ? '' : `${y} 年`}${m} 月 ${d} 日 周${week}`;
}
function mealByHour() {
  const now = new Date();
  const hour = now.getHours() + now.getMinutes() / 60;
  if (hour < 10.5) return 'breakfast';
  if (hour < 15) return 'lunch';
  if (hour < 21) return 'dinner';
  return 'snack';
}
function num(value) { return value == null ? '—' : String(Math.round(Number(value) * 10) / 10); }
function pct(value, target) {
  if (!target || target <= 0) return 0;
  return Math.min(100, Math.max(0, (Number(value) || 0) / target * 100));
}

export default {
  id: 'meal-log',
  apiVersion: 3,

  render(ctx) {
    const article = document.createElement('article');
    article.className = 'module-card ml-card';
    article.innerHTML = `
      <header class="module-card-head ml-head">
        <span class="module-card-title">饮食</span>
        <span class="ml-head-hint" data-ml-hint>数据全局共享</span>
        <button class="ml-ghost-btn" type="button" data-ml-targets>目标</button>
      </header>
      <div class="ml-summary" data-ml-summary></div>
      <div class="ml-tabs" role="tablist">
        <button class="ml-tab is-on" type="button" role="tab" data-ml-tab="today">今天</button>
        <button class="ml-tab" type="button" role="tab" data-ml-tab="history">历史</button>
        <span class="ml-tabs-hint" data-ml-streak></span>
      </div>
      <div class="ml-scroll">
        <section class="ml-panel" data-ml-panel="today">
          <div class="ml-quick">
            <div class="ml-quick-head">
              <span>最近常吃</span>
              <span class="ml-quick-into">加到 <b data-ml-active-label>午餐</b></span>
            </div>
            <div class="ml-chips" data-ml-quick></div>
          </div>
          <div class="ml-meals" data-ml-meals></div>
        </section>
        <section class="ml-panel" data-ml-panel="history" hidden>
          <div class="ml-history" data-ml-history></div>
        </section>
      </div>

      <dialog class="ml-dialog" data-ml-search-dialog>
        <div class="ml-dialog-inner">
          <header class="ml-dialog-head">
            <h3>加食物</h3>
            <div class="ml-meal-switch" data-ml-meal-switch></div>
            <button class="ml-ghost-btn" type="button" data-ml-search-close aria-label="关闭">✕</button>
          </header>
          <div class="ml-search-bar">
            <input class="ml-input" data-ml-q type="search" placeholder="搜食物名，如 米饭 / 鸡胸 / 三文鱼" autocomplete="off">
            <button class="ml-primary-btn" type="button" data-ml-search-go>搜</button>
          </div>
          <div class="ml-cats" data-ml-cats></div>
          <div class="ml-results" data-ml-results></div>
          <div class="ml-custom" data-ml-custom hidden>
            <div class="ml-custom-grid">
              <label class="ml-field"><span>名字</span><input class="ml-input" data-ml-c-name placeholder="如 楼下的牛肉面"></label>
              <label class="ml-field"><span>每 100g 热量</span><input class="ml-input" data-ml-c-kcal inputmode="decimal" placeholder="大卡"></label>
              <label class="ml-field"><span>蛋白</span><input class="ml-input" data-ml-c-protein inputmode="decimal" placeholder="g"></label>
              <label class="ml-field"><span>碳水</span><input class="ml-input" data-ml-c-carb inputmode="decimal" placeholder="g"></label>
              <label class="ml-field"><span>脂肪</span><input class="ml-input" data-ml-c-fat inputmode="decimal" placeholder="g"></label>
              <label class="ml-field"><span>这次吃</span><input class="ml-input" data-ml-c-grams inputmode="decimal" placeholder="克"></label>
            </div>
            <p class="ml-hint">按每 100 克填，之后改克数会自动重算。库里有的食物不用往这儿填。</p>
          </div>
          <footer class="ml-dialog-foot">
            <button class="ml-ghost-btn" type="button" data-ml-custom-toggle>库里没有？自己记一个</button>
            <button class="ml-primary-btn" type="button" data-ml-custom-save hidden>保存并添加</button>
            <button class="ml-ghost-btn ml-danger" type="button" data-ml-undo hidden>撤销上一条</button>
            <button class="ml-primary-btn" type="button" data-ml-search-done>记完了</button>
          </footer>
        </div>
      </dialog>

      <dialog class="ml-dialog ml-dialog-narrow" data-ml-item-dialog>
        <div class="ml-dialog-inner">
          <header class="ml-dialog-head">
            <h3 data-ml-item-name>这条明细</h3>
            <button class="ml-ghost-btn" type="button" data-ml-item-close aria-label="关闭">✕</button>
          </header>
          <div class="ml-dialog-body">
            <div class="ml-grams">
              <button class="ml-step-btn" type="button" data-ml-step="-50">−50</button>
              <button class="ml-step-btn" type="button" data-ml-step="-10">−10</button>
              <input class="ml-input ml-grams-input" data-ml-item-grams inputmode="decimal" aria-label="克数">
              <span class="ml-unit">g</span>
              <button class="ml-step-btn" type="button" data-ml-step="10">+10</button>
              <button class="ml-step-btn" type="button" data-ml-step="50">+50</button>
            </div>
            <p class="ml-hint" data-ml-item-preview></p>
          </div>
          <footer class="ml-dialog-foot">
            <button class="ml-ghost-btn ml-danger" type="button" data-ml-item-del>删掉</button>
            <button class="ml-ghost-btn" type="button" data-ml-item-cancel>取消</button>
            <button class="ml-primary-btn" type="button" data-ml-item-save>保存</button>
          </footer>
        </div>
      </dialog>

      <dialog class="ml-dialog" data-ml-target-dialog>
        <div class="ml-dialog-inner">
          <header class="ml-dialog-head">
            <h3>每日目标</h3>
            <button class="ml-ghost-btn" type="button" data-ml-target-close aria-label="关闭">✕</button>
          </header>
          <div class="ml-dialog-body">
            <div class="ml-custom-grid">
              <label class="ml-field"><span>热量（大卡）</span><input class="ml-input" data-ml-target-kcal inputmode="decimal"></label>
              <label class="ml-field"><span>蛋白质（g）</span><input class="ml-input" data-ml-target-protein inputmode="decimal"></label>
              <label class="ml-field"><span>碳水（g）</span><input class="ml-input" data-ml-target-carb inputmode="decimal"></label>
              <label class="ml-field"><span>脂肪（g）</span><input class="ml-input" data-ml-target-fat inputmode="decimal"></label>
            </div>
            <p class="ml-hint">留空 = 不设目标，只记不评。减脂期常用「体重(kg)×30 大卡」起步，蛋白按 1.6g/kg。</p>
          </div>
          <footer class="ml-dialog-foot">
            <button class="ml-ghost-btn" type="button" data-ml-target-cancel>取消</button>
            <button class="ml-primary-btn" type="button" data-ml-target-save>保存</button>
          </footer>
        </div>
      </dialog>

      <p class="ml-toast" data-ml-toast hidden></p>
    `;
    return article;
  },

  mount(element, ctx) {
    const esc = ctx.escape;
    const $ = (selector) => element.querySelector(selector);
    const els = {
      hint: $('[data-ml-hint]'), summary: $('[data-ml-summary]'), quick: $('[data-ml-quick]'),
      meals: $('[data-ml-meals]'), history: $('[data-ml-history]'), streak: $('[data-ml-streak]'),
      activeLabel: $('[data-ml-active-label]'), toast: $('[data-ml-toast]'),
      searchDialog: $('[data-ml-search-dialog]'), q: $('[data-ml-q]'), cats: $('[data-ml-cats]'),
      results: $('[data-ml-results]'), mealSwitch: $('[data-ml-meal-switch]'),
      custom: $('[data-ml-custom]'), customToggle: $('[data-ml-custom-toggle]'), customSave: $('[data-ml-custom-save]'),
      undo: $('[data-ml-undo]'),
      itemDialog: $('[data-ml-item-dialog]'), itemName: $('[data-ml-item-name]'),
      itemGrams: $('[data-ml-item-grams]'), itemPreview: $('[data-ml-item-preview]'),
      targetDialog: $('[data-ml-target-dialog]'),
    };
    const state = {
      disposed: false, timer: 0, tab: 'today', active: mealByHour(), day: todayISO(),
      logs: [], totals: { kcal: 0, protein: 0, carb: 0, fat: 0, count: 0 }, settings: {}, top: [],
      cats: [], history: [], foods: [], cat: '', expanded: null, editing: null, lastAdded: null,
    };

    async function api(path, options = {}) {
      const response = await fetch(API + path, {
        method: options.method || 'GET',
        credentials: 'same-origin',
        headers: options.body ? { 'Content-Type': 'application/json' } : undefined,
        body: options.body ? JSON.stringify(options.body) : undefined,
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      return data;
    }

    function toast(message, action) {
      els.toast.hidden = false;
      els.toast.textContent = '';
      const span = document.createElement('span');
      span.textContent = message;
      els.toast.append(span);
      if (action) {
        const btn = document.createElement('button');
        btn.type = 'button';
        btn.className = 'ml-toast-btn';
        btn.textContent = action.label;
        btn.addEventListener('click', () => { action.run(); hideToast(); });
        els.toast.append(btn);
      }
      window.clearTimeout(toast.timer);
      toast.timer = window.setTimeout(hideToast, action ? 6000 : 2600);
    }
    function hideToast() { els.toast.hidden = true; }

    function apply(payload) {
      if (payload.totals) state.totals = payload.totals;
      if (payload.logs) state.logs = payload.logs;
      paint();
    }

    function announce() {
      window.dispatchEvent(new CustomEvent('wb:meal-changed', { detail: { day: state.day, by: uid } }));
    }

    // ---------------------------------------------------------------- 渲染
    function macroBar(label, value, target, unit) {
      const ratio = pct(value, target);
      return `<div class="ml-macro">
        <span class="ml-macro-name">${label}</span>
        <span class="ml-macro-track"><i class="ml-macro-fill" data-fill="${ratio.toFixed(1)}"></i></span>
        <span class="ml-macro-value">${num(value)}${unit}${target ? ` / ${num(target)}` : ''}</span>
      </div>`;
    }

    function summary() {
      const t = state.totals;
      const s = state.settings || {};
      const target = s.target_kcal;
      const remaining = target ? Math.round(target - t.kcal) : null;
      const over = remaining != null && remaining < 0;
      return `
        <div class="ml-kcal">
          <strong>${num(t.kcal)}</strong>
          <span>大卡${target ? ` / ${num(target)}` : ''}</span>
          ${target ? `<em class="${over ? 'is-over' : ''}">${over ? `超 ${Math.abs(remaining)}` : `还剩 ${remaining}`}</em>` : '<em>没设目标</em>'}
        </div>
        <div class="ml-macros">
          ${macroBar('蛋白', t.protein, s.target_protein, 'g')}
          ${macroBar('碳水', t.carb, s.target_carb, 'g')}
          ${macroBar('脂肪', t.fat, s.target_fat, 'g')}
        </div>`;
    }

    function quickChips() {
      if (!state.top.length) {
        return '<p class="ml-hint">记够几餐之后，这里会出现你常吃的东西，点一下就加。</p>';
      }
      return state.top.map((entry, index) => `
        <button class="ml-chip" type="button" data-ml-quick="${index}" title="加到${MEAL_LABELS[state.active]}">
          ${esc(entry.name)}<em>${num(entry.grams || 100)}g</em>
        </button>`).join('');
    }

    function mealSwitch() {
      return MEAL_ORDER.map((key) => `<button class="ml-switch ${state.active === key ? 'is-on' : ''}" type="button"
        data-ml-switch="${key}">${MEAL_LABELS[key]}</button>`).join('');
    }

    function itemRow(item) {
      return `<li class="ml-item">
        <button class="ml-item-main" type="button" data-ml-item="${item.id}">
          <span class="ml-item-name">${esc(item.name)}</span>
          <span class="ml-item-meta">${num(item.grams)}g · ${num(item.kcal)} 大卡</span>
        </button>
        <button class="ml-item-del" type="button" data-ml-del="${item.id}" aria-label="删除 ${esc(item.name)}">✕</button>
      </li>`;
    }

    function meals() {
      return MEAL_ORDER.map((key) => {
        const log = state.logs.find((row) => row.meal === key);
        const items = log ? log.items : [];
        const kcal = log ? log.totals.kcal : 0;
        return `<section class="ml-meal ${items.length ? 'has-items' : ''}">
          <header class="ml-meal-head">
            <span class="ml-meal-name">${MEAL_LABELS[key]}</span>
            <span class="ml-meal-kcal">${items.length ? `${num(kcal)} 大卡 · ${items.length} 条` : '没记'}</span>
            <button class="ml-ghost-btn" type="button" data-ml-add="${key}">＋ 食物</button>
            ${log ? `<button class="ml-ghost-btn ml-danger" type="button" data-ml-dellog="${log.id}" aria-label="删除整餐">✕</button>` : ''}
          </header>
          ${items.length ? `<ul class="ml-items">${items.map(itemRow).join('')}</ul>` : ''}
        </section>`;
      }).join('');
    }

    function history() {
      if (!state.history.length) return '<p class="ml-hint">还没有记录。今天记一餐，这里就有东西了。</p>';
      const s = state.settings || {};
      return state.history.map((row) => `
        <div class="ml-day">
          <button class="ml-day-head" type="button" data-ml-day="${row.day}">
            <span>${esc(dayLabel(row.day))}</span>
            <span class="ml-day-kcal ${s.target_kcal && row.kcal > s.target_kcal ? 'is-over' : ''}">${num(row.kcal)} 大卡</span>
            <span class="ml-day-macro">蛋白 ${num(row.protein)}g</span>
            <span class="ml-day-caret">${state.expanded === row.day ? '▾' : '▸'}</span>
          </button>
          ${state.expanded === row.day ? `<div class="ml-day-body" data-ml-day-body>${dayDetail()}</div>` : ''}
        </div>`).join('');
    }

    function dayDetail() {
      const detail = state.expandedDetail;
      if (!detail) return '<p class="ml-hint">正在读这一天的明细…</p>';
      if (!detail.logs.length) return '<p class="ml-hint">这天没有记录。</p>';
      return detail.logs.map((log) => `
        <section class="ml-meal has-items">
          <header class="ml-meal-head">
            <span class="ml-meal-name">${log.meal_label}</span>
            <span class="ml-meal-kcal">${num(log.totals.kcal)} 大卡</span>
            <button class="ml-ghost-btn" type="button" data-ml-clone="${log.id}">今天再来一遍</button>
          </header>
          <ul class="ml-items">${log.items.map((item) => `
            <li class="ml-item"><span class="ml-item-main is-static">
              <span class="ml-item-name">${esc(item.name)}</span>
              <span class="ml-item-meta">${num(item.grams)}g · ${num(item.kcal)} 大卡</span>
            </span></li>`).join('')}</ul>
        </section>`).join('');
    }

    function foodRows() {
      if (!state.foods.length) {
        return `<p class="ml-hint">库里没搜到。点下面「自己记一个」把它加进来。</p>`;
      }
      return state.foods.map((food, index) => {
        const chips = (food.portions && food.portions.length ? food.portions : [{ label: '100g', grams: 100 }])
          .map((portion) => `<button class="ml-portion" type="button" data-ml-add-food="${index}" data-ml-grams="${portion.grams}">
              ${esc(portion.label)}<em>${portion.grams}g</em></button>`).join('');
        return `<div class="ml-food">
          <div class="ml-food-head">
            <span class="ml-food-name">${esc(food.name)}</span>
            <span class="ml-food-meta">${esc(food.cat)} · ${num(food.kcal)} 大卡/100g · 蛋白 ${num(food.protein)}g</span>
            ${food.used ? `<span class="ml-food-used">吃过 ${food.used} 次</span>` : ''}
          </div>
          <div class="ml-food-actions">
            ${chips}
            <button class="ml-portion is-free" type="button" data-ml-free="${index}">自定义克数</button>
          </div>
          <div class="ml-food-grams" hidden data-ml-food-input="${index}">
            <input class="ml-input" inputmode="decimal" placeholder="克" data-ml-food-grams="${index}">
            <button class="ml-primary-btn" type="button" data-ml-add-food="${index}" data-ml-grams="0">加</button>
          </div>
        </div>`;
      }).join('');
    }

    function paint() {
      if (els.undo) els.undo.hidden = !state.lastAdded || !els.searchDialog.open;
      els.summary.innerHTML = summary();
      els.quick.innerHTML = quickChips();
      els.meals.innerHTML = meals();
      els.history.innerHTML = history();
      els.mealSwitch.innerHTML = mealSwitch();
      els.cats.innerHTML = ['全部', ...state.cats].map((cat) => `<button class="ml-cat ${((state.cat || '') === cat) ? 'is-on' : ''}"
        type="button" data-ml-cat="${cat === '全部' ? '' : esc(cat)}">${esc(cat)}</button>`).join('');
      els.activeLabel.textContent = MEAL_LABELS[state.active];
      const streak = state.streak || 0;
      els.streak.textContent = streak > 1 ? `连续记录 ${streak} 天` : '';
      els.results.innerHTML = foodRows();
      element.querySelectorAll('[data-fill]').forEach((bar) => { bar.style.setProperty('--ml-fill', `${bar.dataset.fill}%`); });
      const tabs = element.querySelectorAll('[data-ml-tab]');
      tabs.forEach((tab) => tab.classList.toggle('is-on', tab.dataset.mlTab === state.tab));
      element.querySelectorAll('[data-ml-panel]').forEach((panel) => { panel.hidden = panel.dataset.mlPanel !== state.tab; });
    }

    async function load() {
      try {
        const data = await api(`/state?today=${state.day}&days=14`);
        Object.assign(state, {
          logs: data.logs, totals: data.totals, settings: data.settings, top: data.top_foods || [],
          cats: data.categories || [], history: data.history || [], streak: data.streak_days || 0,
        });
        state.day = data.today;
        paint();
        if (state.expanded) await expand(state.expanded, true);
      } catch (error) {
        els.hint.textContent = `读不到数据：${error.message}`;
      }
    }

    async function search(keyword) {
      const params = new URLSearchParams({ limit: '30' });
      if (keyword) params.set('q', keyword);
      if (state.cat) params.set('cat', state.cat);
      els.results.innerHTML = '<p class="ml-hint">搜索中…</p>';
      try {
        const data = await api(`/foods?${params.toString()}`);
        state.foods = data.items;
        paint();
      } catch (error) {
        els.results.innerHTML = `<p class="ml-hint">${esc(error.message)}</p>`;
      }
    }

    async function expand(day, keep) {
      state.expanded = day;
      state.expandedDetail = null;
      if (!keep) paint();
      try {
        state.expandedDetail = await api(`/day?date=${encodeURIComponent(day)}`);
      } catch (error) {
        state.expandedDetail = { logs: [], error: error.message };
      }
      paint();
    }

    async function ensureLog(meal) {
      const existing = state.logs.find((row) => row.meal === meal);
      if (existing) return existing.id;
      const data = await api('/logs', { method: 'POST', body: { day: state.day, meal } });
      state.logs = data.logs;
      return data.log_id;
    }

    async function addFood(foodId, grams, entry) {
      const meal = state.active;
      const logId = await ensureLog(meal);
      const payload = foodId ? { log_id: logId, food_id: `${foodId}`, grams }
        : { log_id: logId, name: entry.name, per100: entry.per100, grams };
      const data = await api('/items', { method: 'POST', body: payload });
      apply(data);
      state.lastAdded = data.item;
      announce();
      toast(`${data.item.name} ${num(data.item.grams)}g · ${num(data.item.kcal)} 大卡 → ${MEAL_LABELS[meal]}`, {
        label: '撤销',
        run: () => removeItem(data.item.id),
      });
      loadTop();
      return data;
    }

    async function loadTop() {
      try {
        const data = await api(`/state?today=${state.day}&days=3`);
        state.top = data.top_foods || [];
        els.quick.innerHTML = quickChips();
      } catch (error) { /* 忽略：顶部快捷键不是关键路径 */ }
    }

    async function removeItem(itemId) {
      try {
        const data = await api(`/items/${itemId}`, { method: 'DELETE' });
        apply(data);
        announce();
        toast('已删掉一条');
      } catch (error) { toast(error.message); }
    }

    // ---------------------------------------------------------------- 事件
    element.addEventListener('click', async (event) => {
      const target = event.target.closest('[data-ml-tab],[data-ml-quick],[data-ml-switch],[data-ml-add],[data-ml-del],[data-ml-dellog],[data-ml-item],[data-ml-day],[data-ml-clone],[data-ml-cat],[data-ml-add-food],[data-ml-free]');
      if (!target) return;
      try {
        if (target.dataset.mlTab) { state.tab = target.dataset.mlTab; paint(); return; }
        if (target.dataset.mlSwitch) { state.active = target.dataset.mlSwitch; paint(); return; }
        if (target.dataset.mlCat !== undefined) {
          state.cat = target.dataset.mlCat;
          await search(els.q.value.trim());
          return;
        }
        if (target.dataset.mlQuick !== undefined) {
          const entry = state.top[Number(target.dataset.mlQuick)];
          if (!entry) return;
          const foodKey = entry.food_id || (entry.custom_id ? `custom:${entry.custom_id}` : '');
          await addFood(foodKey, entry.grams || 100, entry);
          return;
        }
        if (target.dataset.mlAdd) {
          state.active = target.dataset.mlAdd;
          paint();
          openSearch();
          return;
        }
        if (target.dataset.mlDel) { await removeItem(target.dataset.mlDel); return; }
        if (target.dataset.mlDellog) {
          const data = await api(`/logs/${target.dataset.mlDellog}`, { method: 'DELETE' });
          apply(data); announce(); toast('这一餐清掉了');
          return;
        }
        if (target.dataset.mlItem) {
          const item = state.logs.flatMap((log) => log.items).find((row) => String(row.id) === target.dataset.mlItem);
          if (!item) return;
          state.editing = item;
          els.itemName.textContent = item.name;
          els.itemGrams.value = item.grams;
          previewItem();
          openDialog(els.itemDialog);
          return;
        }
        if (target.dataset.mlDay) {
          const day = target.dataset.mlDay;
          state.expanded = state.expanded === day ? null : day;
          if (state.expanded) await expand(day); else paint();
          return;
        }
        if (target.dataset.mlClone) {
          const data = await api(`/logs/${target.dataset.mlClone}/clone`, { method: 'POST', body: { day: state.day } });
          await load();
          announce();
          toast('已搬到今天');
          return;
        }
        if (target.dataset.mlFree !== undefined) {
          const wrap = element.querySelector(`[data-ml-food-input="${target.dataset.mlFree}"]`);
          if (wrap) {
            wrap.hidden = !wrap.hidden;
            if (!wrap.hidden) wrap.querySelector('input').focus();
          }
          return;
        }
        if (target.dataset.mlAddFood !== undefined) {
          const index = Number(target.dataset.mlAddFood);
          const food = state.foods[index];
          if (!food) return;
          let grams = Number(target.dataset.mlGrams || 0);
          if (!grams) {
            const input = element.querySelector(`[data-ml-food-grams="${index}"]`);
            grams = Number(input && input.value);
          }
          if (!grams || grams <= 0) { toast('先填个克数'); return; }
          await addFood(food.id, grams);
          return;
        }
      } catch (error) { toast(error.message); }
    });

    function previewItem() {
      const item = state.editing;
      if (!item) return;
      const grams = Number(els.itemGrams.value) || 0;
      const per = item.per100 || {};
      const kcal = (Number(per.kcal) || 0) * grams / 100;
      els.itemPreview.textContent = `${num(grams)}g ≈ ${num(kcal)} 大卡 · 蛋白 ${num((Number(per.protein) || 0) * grams / 100)}g`
        + (item.grams ? `（原来是 ${num(item.grams)}g / ${num(item.kcal)} 大卡）` : '');
    }

    element.querySelectorAll('[data-ml-step]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const next = Math.max(0, (Number(els.itemGrams.value) || 0) + Number(btn.dataset.mlStep));
        els.itemGrams.value = Math.round(next * 10) / 10;
        previewItem();
      });
    });

    els.itemGrams.addEventListener('input', previewItem);

    $('[data-ml-item-save]').addEventListener('click', async () => {
      if (!state.editing) return;
      try {
        const data = await api(`/items/${state.editing.id}`, { method: 'PUT', body: { grams: els.itemGrams.value } });
        apply(data); announce(); closeDialog(els.itemDialog); toast('改好了');
      } catch (error) { toast(error.message); }
    });
    $('[data-ml-item-del]').addEventListener('click', async () => {
      if (!state.editing) return;
      await removeItem(state.editing.id);
      closeDialog(els.itemDialog);
    });
    $('[data-ml-item-close]').addEventListener('click', () => closeDialog(els.itemDialog));
    $('[data-ml-item-cancel]').addEventListener('click', () => closeDialog(els.itemDialog));

    function openDialog(dialog) { if (!dialog.open) dialog.showModal(); }
    function closeDialog(dialog) { if (dialog.open) dialog.close(); }
    function bindBackdrop(dialog) {
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(dialog); });
    }
    [els.searchDialog, els.itemDialog, els.targetDialog].forEach(bindBackdrop);

    function openSearch() {
      state.lastAdded = null;
      els.undo.hidden = true;
      els.q.value = '';
      state.foods = [];
      state.cat = '';
      els.custom.hidden = true;
      els.customSave.hidden = true;
      openDialog(els.searchDialog);
      search('');
      window.setTimeout(() => els.q.focus(), 60);
    }

    els.customToggle.addEventListener('click', () => {
      const show = els.custom.hidden;
      els.custom.hidden = !show;
      els.customSave.hidden = !show;
      els.results.hidden = show;
      els.cats.hidden = show;
      if (show) element.querySelector('[data-ml-c-name]').focus();
    });

    els.customSave.addEventListener('click', async () => {
      const name = element.querySelector('[data-ml-c-name]').value.trim();
      const grams = Number(element.querySelector('[data-ml-c-grams]').value) || 100;
      const body = {
        name, grams,
        kcal: element.querySelector('[data-ml-c-kcal]').value,
        protein: element.querySelector('[data-ml-c-protein]').value,
        carb: element.querySelector('[data-ml-c-carb]').value,
        fat: element.querySelector('[data-ml-c-fat]').value,
      };
      if (!name) { toast('写个名字'); return; }
      if (!body.kcal) { toast('要填每 100g 热量'); return; }
      try {
        const created = await api('/foods/custom', { method: 'POST', body: { name, kcal: body.kcal, protein: body.protein, carb: body.carb, fat: body.fat } });
        await addFood(created.item.id, grams);
        element.querySelector('[data-ml-c-name]').value = '';
        element.querySelector('[data-ml-c-kcal]').value = '';
        els.custom.hidden = true;
        els.customSave.hidden = true;
        els.results.hidden = false;
        els.cats.hidden = false;
      } catch (error) { toast(error.message); }
    });

    els.undo.addEventListener('click', async () => {
      if (!state.lastAdded) return;
      const gone = state.lastAdded.id;
      state.lastAdded = null;
      await removeItem(gone);
      els.undo.hidden = true;
    });
    $('[data-ml-search-go]').addEventListener('click', () => search(els.q.value.trim()));
    els.q.addEventListener('input', () => {
      const value = els.q.value.trim();
      window.clearTimeout(search.timer);
      if (value.length >= 1) search.timer = window.setTimeout(() => search(value), 260);
      else if (!value) search('');
    });
    els.q.addEventListener('keydown', (event) => { if (event.key === 'Enter') search(els.q.value.trim()); });
    $('[data-ml-search-close]').addEventListener('click', () => closeDialog(els.searchDialog));
    $('[data-ml-search-done]').addEventListener('click', () => closeDialog(els.searchDialog));

    $('[data-ml-targets]').addEventListener('click', () => {
      const s = state.settings || {};
      element.querySelector('[data-ml-target-kcal]').value = s.target_kcal ?? '';
      element.querySelector('[data-ml-target-protein]').value = s.target_protein ?? '';
      element.querySelector('[data-ml-target-carb]').value = s.target_carb ?? '';
      element.querySelector('[data-ml-target-fat]').value = s.target_fat ?? '';
      openDialog(els.targetDialog);
    });
    ['[data-ml-target-close]', '[data-ml-target-cancel]'].forEach((sel) => {
      element.querySelector(sel).addEventListener('click', () => closeDialog(els.targetDialog));
    });
    $('[data-ml-target-save]').addEventListener('click', async () => {
      const pick = (sel) => element.querySelector(sel).value;
      try {
        const data = await api('/settings', {
          method: 'PUT',
          body: {
            target_kcal: pick('[data-ml-target-kcal]'), target_protein: pick('[data-ml-target-protein]'),
            target_carb: pick('[data-ml-target-carb]'), target_fat: pick('[data-ml-target-fat]'),
          },
        });
        state.settings = data.settings;
        paint();
        closeDialog(els.targetDialog);
        toast('目标存好了');
      } catch (error) { toast(error.message); }
    });

    const abort = new AbortController();
    window.addEventListener('wb:meal-changed', (event) => {
      if (state.disposed) return;
      if (event.detail && event.detail.by === uid) return;
      load();
    }, { signal: abort.signal });

    load();
    state.timer = window.setInterval(() => {
      if (document.visibilityState !== 'hidden' && !els.searchDialog.open) load();
    }, 120000);

    return () => {
      state.disposed = true;
      abort.abort();
      window.clearInterval(state.timer);
      window.clearTimeout(search.timer);
      window.clearTimeout(toast.timer);
    };
  },
};
