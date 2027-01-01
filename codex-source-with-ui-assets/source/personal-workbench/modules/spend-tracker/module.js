// 花销管家（身份面）：右上角记一笔 + 流水 + 预算信封 + 分类 + 设置。
// 数据全局一份（不按身份隔离），所有金额以「分」存。
const API = '/api/plugins/spend-tracker/v1';

const CURRENCIES = [
  ['CNY', '人民币 ¥'], ['USD', '美元 $'], ['HKD', '港币 HK$'], ['EUR', '欧元 €'],
  ['JPY', '日元 ¥'], ['GBP', '英镑 £'], ['TWD', '新台币 NT$'], ['KRW', '韩元 ₩'],
  ['SGD', '新加坡元 S$'], ['AUD', '澳元 A$'], ['CAD', '加元 C$'], ['THB', '泰铢 ฿'], ['MYR', '马币 RM'],
];
const SYMBOL = { CNY: '¥', USD: '$', HKD: 'HK$', EUR: '€', JPY: '¥', GBP: '£', TWD: 'NT$', KRW: '₩', SGD: 'S$', AUD: 'A$', CAD: 'C$', THB: '฿', MYR: 'RM' };
const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
const TABS = [['feed', '流水'], ['reflect', '反思'], ['budget', '预算'], ['goals', '目标'], ['cats', '分类'], ['settings', '设置']];
const TIER_META = [
  { key: 'must', label: '必需', hint: '维持基本生活，不花不行' },
  { key: 'comfort', label: '优质生活', hint: '改善体验，物有所值' },
  { key: 'luxury', label: '奢侈享乐', hint: '冲动或明显超出需要' },
];
const TIER_LABEL = { must: '必需', comfort: '优质生活', luxury: '奢侈享乐' };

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
function limitText(cents) {
  const v = Number(cents || 0) / 100;
  return Number.isInteger(v) ? String(v) : v.toFixed(2);
}
function pctOf(part, total) { if (!total || total <= 0) return 0; return Math.round((part * 100) / total); }
function dayLabel(iso) {
  const [y, m, d] = String(iso).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  return `${m} 月 ${d} 日 周${WEEKDAY[date.getDay()]}`;
}
function parseQuick(raw) {
  const text = String(raw || '').trim();
  if (!text) return null;
  const m = text.match(/^([0-9]+(?:\.[0-9]{1,2})?)\s*(.*)$/);
  if (!m) return null;
  const num = Number(m[1]);
  if (!(num > 0)) return null;
  return { amount: m[1], note: (m[2] || '').trim() };
}

export default {
  id: 'spend-tracker',
  apiVersion: 3,

  render(ctx) {
    const settings = ctx.settings || {};
    const article = document.createElement('article');
    article.className = 'module-card spend-card';
    article.innerHTML = `
      <div class="module-card-head spend-head">
        <div class="spend-head-main">
          <h3 class="module-card-title">${ctx.escape(ctx.config?.label || settings.title || '花销管家')}</h3>
          <p class="module-card-sub" data-spend-sub>读取中…</p>
        </div>
        <div class="spend-head-actions">
          <button class="spend-ghost-btn" type="button" data-spend-month="-1" aria-label="上个月">‹</button>
          <span class="spend-month" data-spend-month-label>—</span>
          <button class="spend-ghost-btn" type="button" data-spend-month="1" aria-label="下个月">›</button>
          <button class="spend-add-btn" type="button" data-spend-add>＋ 记一笔</button>
        </div>
      </div>
      <div class="spend-composer-host" data-spend-composer hidden></div>
      <button class="spend-reflect-cta" type="button" data-reflect-open hidden></button>
      <div class="spend-hero" data-spend-hero></div>
      <div class="spend-tabs" role="tablist" data-spend-tabs></div>
      <div class="spend-body" data-spend-body><p class="module-empty">读取中…</p></div>
      <div class="spend-toast" data-spend-toast hidden></div>
      <dialog class="spend-gate" data-spend-gate></dialog>
      <dialog class="spend-reflect-dialog" data-reflect-dialog></dialog>`;
    return article;
  },

  mount(root, ctx) {
    const els = {
      sub: root.querySelector('[data-spend-sub]'),
      month: root.querySelector('[data-spend-month-label]'),
      composer: root.querySelector('[data-spend-composer]'),
      hero: root.querySelector('[data-spend-hero]'),
      tabs: root.querySelector('[data-spend-tabs]'),
      body: root.querySelector('[data-spend-body]'),
      toast: root.querySelector('[data-spend-toast]'),
      gate: root.querySelector('[data-spend-gate]'),
      reflectCta: root.querySelector('[data-reflect-open]'),
      reflectDialog: root.querySelector('[data-reflect-dialog]'),
    };
    const state = {
      month: currentMonth(),
      tab: 'feed',
      data: null,
      composerOpen: false,
      comp: { amount: '', categoryId: null, currency: '', date: todayISO() },
      monthOnly: false,
      gate: null,
      weekly: null,
      subs: null,
      goals: [],
      reflection: null,
      reflectStats: null,
      rq: null,
      disposed: false,
      toastTimer: 0,
    };

    const api = (path, method = 'GET', body) => ctx.api(`${API}${path}`, method, body);
    const snap = (v) => ctx.escape(v == null ? '' : v);

    function toast(text, isError) {
      els.toast.textContent = text;
      els.toast.classList.toggle('is-error', Boolean(isError));
      els.toast.hidden = false;
      els.toast.classList.add('is-show');
      window.clearTimeout(state.toastTimer);
      state.toastTimer = window.setTimeout(() => {
        els.toast.classList.remove('is-show');
        els.toast.hidden = true;
      }, 2200);
    }

    function paintDots(scope) {
      scope.querySelectorAll('[data-dot]').forEach((el) => {
        el.style.setProperty('background', el.getAttribute('data-dot'));
      });
      scope.querySelectorAll('[data-width]').forEach((el) => {
        const value = Number(el.getAttribute('data-width'));
        el.style.setProperty('width', `${Number.isFinite(value) ? Math.max(0, Math.min(100, value)) : 0}%`);
      });
    }

    function catOf(id) {
      const list = (state.data && state.data.categories) || [];
      return list.find((c) => Number(c.id) === Number(id)) || null;
    }

    async function load() {
      try {
        const data = await api(`/state?month=${encodeURIComponent(state.month)}&today=${todayISO()}`);
        if (state.disposed) return;
        state.data = data;
        const today = todayISO();
        const [weekly, goals, subs, reflection, reflectStats] = await Promise.all([
          api(`/weekly?today=${today}`).catch(() => null),
          api('/goals').catch(() => null),
          api(`/subscriptions?today=${today}`).catch(() => null),
          api(`/reflection?today=${today}`).catch(() => null),
          api(`/reflection/stats?month=${encodeURIComponent(state.month)}`).catch(() => null),
        ]);
        if (state.disposed) return;
        state.weekly = weekly;
        state.goals = (goals && goals.items) || [];
        state.subs = subs;
        state.reflection = reflection;
        state.reflectStats = reflectStats;
        renderAll();
      } catch (error) {
        if (state.disposed) return;
        els.sub.textContent = '读取失败';
        els.body.innerHTML = `<p class="module-empty">${snap(error.message || '读取失败')}</p>`;
      }
    }

    function renderAll() {
      if (!state.data) return;
      const { summary } = state.data;
      els.month.textContent = monthLabel(state.month);
      els.sub.textContent = `${monthLabel(state.month)} · 已记 ${summary.entry_count} 笔 · 今日 ${fmtMoney(summary.today_cents, state.data.settings.currency)}`;
      renderHero();
      renderReflectCta();
      renderTabs();
      renderBody();
      renderComposer();
    }

    function renderReflectCta() {
      const refl = state.reflection;
      const n = refl ? Number(refl.pending_count || 0) : 0;
      if (!n) { els.reflectCta.hidden = true; els.reflectCta.innerHTML = ''; return; }
      els.reflectCta.hidden = false;
      els.reflectCta.innerHTML = `<span class="spend-reflect-cta-label">消费反思 · 还有 <strong>${n}</strong> 笔没评</span><span class="spend-reflect-cta-go">开始 →</span>`;
    }

    function toneOf(total, budget) {
      if (!budget || budget <= 0) return 'none';
      if (total > budget) return 'over';
      if (pctOf(total, budget) >= 75) return 'warn';
      return 'ok';
    }

    function renderHero() {
      const { summary, settings } = state.data;
      const cur = settings.currency;
      const total = summary.spent_cents;
      const budget = summary.budget_cents;
      const tone = toneOf(total, budget);
      const left = summary.left_cents;
      let pill = '未设预算';
      if (tone === 'over') pill = `超支 ${fmtMoney(Math.abs(left || 0), cur)}`;
      else if (tone === 'ok' || tone === 'warn') pill = `还剩 ${fmtMoney(left || 0, cur)}`;
      const dailyOk = budget > 0 && summary.days_left > 0 && (left || 0) > 0 ? Math.floor((left || 0) / summary.days_left) : null;
      els.hero.innerHTML = `
        <div class="spend-hero-top">
          <div class="spend-amount">
            <span class="spend-amount-cur">${snap(sym(cur))}</span>
            <strong>${snap(fmtMoney(total, cur, false))}</strong>
            ${budget > 0 ? `<span class="spend-amount-of">/ ${snap(fmtMoney(budget, cur))}</span>` : ''}
          </div>
          <span class="spend-pill is-${tone}">${snap(pill)}</span>
        </div>
        ${budget > 0 ? `<div class="spend-bar"><span class="spend-bar-fill is-${tone}" data-width="${Math.min(100, summary.pct || 0)}"></span></div>` : ''}
        <div class="spend-hero-meta">
          <span>${summary.days_left > 0 ? `本月还有 ${summary.days_left} 天` : '本月已结束'}</span>
          ${dailyOk !== null ? `<span>日均可用 ${snap(fmtMoney(dailyOk, cur))}</span>` : ''}
          ${summary.by_category.length ? `<span>${summary.entry_count} 笔</span>` : ''}
        </div>`;
      paintDots(els.hero);
    }

    function renderTabs() {
      els.tabs.innerHTML = TABS.map(([key, label]) => `
        <button type="button" role="tab" class="spend-tab ${state.tab === key ? 'is-active' : ''}" data-spend-tab="${key}" aria-selected="${state.tab === key}">${snap(label)}</button>`).join('');
    }

    function renderBody() {
      if (!state.data) return;
      if (state.tab === 'budget') { els.body.innerHTML = budgetHtml(); paintDots(els.body); return; }
      if (state.tab === 'goals') { els.body.innerHTML = goalsHtml(); paintDots(els.body); return; }
      if (state.tab === 'cats') { els.body.innerHTML = catsHtml(); paintDots(els.body); return; }
      if (state.tab === 'settings') { els.body.innerHTML = settingsHtml(); return; }
      if (state.tab === 'reflect') { els.body.innerHTML = reflectHtml(); paintDots(els.body); return; }
      els.body.innerHTML = feedHtml();
      paintDots(els.body);
    }

    function weeklyHtml() {
      const w = state.weekly;
      if (!w || !state.data.settings.weekly_review_enabled) return '';
      const cur = state.data.settings.currency;
      const diff = w.spent_cents - w.prev_spent_cents;
      const diffText = w.prev_spent_cents === 0 && w.spent_cents === 0
        ? '上周也没花'
        : `${diff >= 0 ? '比上周多' : '比上周少'} ${fmtMoney(Math.abs(diff), cur)}`;
      const tone = diff > 0 && w.prev_spent_cents > 0 ? 'is-up' : (diff < 0 ? 'is-down' : '');
      const cats = (w.by_category || []).slice(0, 3).map((c) => `
        <div class="spend-wk-cat">
          <span class="spend-dot" data-dot="${snap(c.color)}"></span>
          <span class="spend-wk-cat-name">${snap(c.name)}</span>
          <span class="spend-wk-cat-bar"><span data-width="${w.spent_cents > 0 ? Math.round(c.spent_cents * 100 / w.spent_cents) : 0}"></span></span>
          <span class="spend-wk-cat-amt">${snap(fmtMoney(c.spent_cents, cur))}</span>
        </div>`).join('');
      const tops = (w.top_entries || []).map((e) => `
        <li class="spend-wk-top">
          <span class="spend-dot" data-dot="${snap(e.color)}"></span>
          <span class="spend-wk-top-name">${snap(e.note || e.category_name)}</span>
          <span class="spend-wk-top-amt">${snap(fmtMoney(e.amount_cents, cur))}</span>
        </li>`).join('');
      return `<section class="spend-weekly">
        <div class="spend-weekly-head">
          <span class="spend-weekly-title">本周复盘 ${snap(w.start.slice(5))} ~ ${snap(w.end.slice(5))}</span>
          <span class="spend-weekly-diff ${tone}">${snap(diffText)}</span>
        </div>
        <div class="spend-weekly-main">${snap(fmtMoney(w.spent_cents, cur))}<span>${w.entry_count} 笔</span></div>
        ${cats ? `<div class="spend-wk-cats">${cats}</div>` : ''}
        ${tops ? `<ul class="spend-wk-tops"><span class="spend-weekly-sub">本周最大三笔</span>${tops}</ul>` : ''}
      </section>`;
    }

    function subsHtml() {
      const sub = state.subs;
      if (!sub || !sub.items || !sub.items.length) return '';
      const cur = state.data.settings.currency;
      const rows = sub.items.map((it) => `
        <li class="spend-sub-row">
          <span class="spend-dot" data-dot="${snap(it.color)}"></span>
          <span class="spend-sub-name">${snap(it.note || it.category_name)}</span>
          <span class="spend-sub-meta">近 ${it.months.length} 个月都在扣 · 最近 ${snap(it.last_on.slice(5))}</span>
          <span class="spend-sub-amt">${snap(fmtMoney(it.amount_cents, cur))}/月</span>
        </li>`).join('');
      return `<section class="spend-subs">
        <h4 class="spend-set-title">订阅体检</h4>
        <p class="spend-hint">这几项每月都在花，合计 ${snap(fmtMoney(sub.monthly_total_cents, cur))} / 月，不常用就可以去退订。</p>
        <ul class="spend-sub-list">${rows}</ul>
      </section>`;
    }

    function goalsHtml() {
      const cur = state.data.settings.currency;
      const list = state.goals || [];
      const rows = list.map((g) => {
        const p = g.target_cents > 0 ? Math.min(100, pctOf(g.saved_cents, g.target_cents)) : 0;
        return `<div class="spend-goal">
          <div class="spend-goal-head">
            <span class="spend-goal-name">${snap(g.name)}</span>
            <span class="spend-goal-pct">${p}%</span>
          </div>
          <div class="spend-env-bar"><span class="spend-env-fill ${p >= 100 ? '' : 'is-warn'}" data-width="${p}"></span></div>
          <div class="spend-goal-meta">
            <span>已存 ${snap(fmtMoney(g.saved_cents, cur))} / ${snap(fmtMoney(g.target_cents, cur))}</span>
            <span class="spend-goal-actions">
              <input class="spend-goal-input" type="text" inputmode="decimal" data-goal-amount="${g.id}" placeholder="金额">
              <button class="spend-mini-btn" type="button" data-goal-save="${g.id}">存</button>
              <button class="spend-mini-btn" type="button" data-goal-take="${g.id}">取</button>
              <button class="spend-mini-btn is-danger" type="button" data-goal-del="${g.id}">删</button>
            </span>
          </div>
        </div>`;
      }).join('');
      return `<div class="spend-goals">
        <div class="spend-goal-list">${rows || '<div class="spend-empty"><strong>还没有攒钱目标</strong><span>比如「换手机 5000」，每省下一笔就往里存一笔。</span></div>'}</div>
        <div class="spend-goal-add">
          <input class="spend-cat-new" type="text" maxlength="40" data-goal-name placeholder="目标名称，比如 换手机">
          <input class="spend-goal-target" type="text" inputmode="decimal" data-goal-target placeholder="目标金额">
          <button class="spend-primary-btn" type="button" data-goal-add>添加目标</button>
        </div>
        <p class="spend-hint">和「算了，省下」配合用：每次没花的钱就存进来，进度条会往前走。</p>
      </div>`;
    }

    function feedHtml() {
      const { entries, settings } = state.data;
      const cur = settings.currency;
      if (!entries.length) {
        return `${weeklyHtml()}<div class="spend-empty"><strong>本月还没有记录</strong><span>点右上角「＋ 记一笔」，金额和备注可以写在一起：38 午饭。</span></div>`;
      }
      const groups = new Map();
      entries.forEach((e) => {
        if (!groups.has(e.occurred_on)) groups.set(e.occurred_on, []);
        groups.get(e.occurred_on).push(e);
      });
      const blocks = [];
      groups.forEach((list, day) => {
        const sum = list.reduce((acc, e) => acc + e.amount_cents, 0);
        const rows = list.map((e) => {
          const cat = catOf(e.category_id);
          const color = cat ? cat.color : '#94a3b8';
          const name = cat ? cat.name : '未分类';
          const foreign = e.currency && e.currency !== cur && e.original_amount_cents
            ? `<span class="spend-row-orig">${snap(fmtMoney(e.original_amount_cents, e.currency))}</span>` : '';
          return `<li class="spend-row">
            <span class="spend-dot" data-dot="${snap(color)}"></span>
            <span class="spend-row-text">
              <span class="spend-row-title">${snap(name)}${e.tier ? `<span class="spend-tier-tag is-${snap(e.tier)}">${snap(TIER_LABEL[e.tier] || e.tier)}</span>` : ''}</span>
              ${e.note ? `<span class="spend-row-note">${snap(e.note)}</span>` : ''}
            </span>
            <span class="spend-row-amt">${snap(fmtMoney(e.amount_cents, cur))}${foreign}</span>
            <button class="spend-row-del" type="button" data-spend-del="${e.id}" aria-label="删除这笔">×</button>
          </li>`;
        }).join('');
        blocks.push(`<section class="spend-day">
          <div class="spend-day-head"><span>${snap(dayLabel(day))}</span><span>${snap(fmtMoney(sum, cur))}</span></div>
          <ul class="spend-rows">${rows}</ul>
        </section>`);
      });
      return `<div class="spend-feed">${weeklyHtml()}${blocks.join('')}</div>`;
    }

    function tierDonut(stats, cur) {
      const total = Number(stats.total_cents || 0);
      if (total <= 0) return '<p class="spend-hint">本月还没有支出记录，没什么可反思的。</p>';
      const byKey = {};
      (stats.tiers || []).forEach((t) => { byKey[t.key] = t; });
      const segs = [];
      const legend = [];
      let cum = 0;
      ['must', 'comfort', 'luxury', 'none'].forEach((key) => {
        const t = byKey[key];
        if (!t) return;
        const cents = Number(t.cents || 0);
        const share = (cents * 100) / total;
        if (share > 0) {
          segs.push(`<circle class="spend-donut-seg is-${key}" cx="21" cy="21" r="15.9155" stroke-width="6.5" stroke-dasharray="${share.toFixed(2)} ${(100 - share).toFixed(2)}" stroke-dashoffset="${(25 - cum).toFixed(2)}"></circle>`);
        }
        cum += share;
        legend.push(`<li class="spend-dlegend is-${key}">
          <span class="spend-dlegend-sw"></span>
          <span class="spend-dlegend-name">${snap(t.label)}</span>
          <span class="spend-dlegend-val">${snap(fmtMoney(cents, cur))}</span>
          <span class="spend-dlegend-pct">${Number(t.pct) || 0}%</span>
          <span class="spend-dlegend-cnt">${Number(t.count) || 0} 笔</span>
        </li>`);
      });
      return `<div class="spend-donut-wrap">
        <div class="spend-donut-fig">
          <svg class="spend-donut" viewBox="0 0 42 42" role="img" aria-label="本月支出分层占比">
            <circle class="spend-donut-track" cx="21" cy="21" r="15.9155" stroke-width="6.5"></circle>
            ${segs.join('')}
          </svg>
          <div class="spend-donut-center"><strong>${snap(fmtMoney(total, cur))}</strong><span>本月支出</span></div>
        </div>
        <ul class="spend-donut-legend">${legend.join('')}</ul>
      </div>`;
    }

    function reflectHtml() {
      const stats = state.reflectStats;
      const refl = state.reflection;
      const cur = state.data.settings.currency;
      if (!stats) return '<div class="spend-empty"><strong>反思数据读取中</strong><span>刷新一下再试。</span></div>';
      const pendingCount = refl ? Number(refl.pending_count || 0) : 0;
      const totalCount = (stats.rated_count || 0) + (stats.unrated_count || 0);
      const cats = (stats.by_category || []).map((c) => {
        const seg = (k) => `<span class="is-${k}" data-width="${pctOf(c.tiers[k] || 0, c.total_cents)}"></span>`;
        const meta = TIER_META.map((t) => `${t.label} ${snap(fmtMoney(c.tiers[t.key] || 0, cur))}`).join(' · ');
        return `<div class="spend-rcat">
          <div class="spend-rcat-head">
            <span class="spend-dot" data-dot="${snap(c.color)}"></span>
            <span class="spend-rcat-name">${snap(c.name)}</span>
            <span class="spend-rcat-total">${snap(fmtMoney(c.total_cents, cur))}</span>
          </div>
          <div class="spend-rcat-bar">${seg('must')}${seg('comfort')}${seg('luxury')}${seg('none')}</div>
          <div class="spend-rcat-meta">${meta}${c.tiers.none ? ` · 未评 ${snap(fmtMoney(c.tiers.none, cur))}` : ''}</div>
        </div>`;
      }).join('');
      const rated = ((refl && refl.rated_recent) || []).map((e) => {
        const cat = catOf(e.category_id);
        const name = cat ? cat.name : '未分类';
        const picks = TIER_META.map((t) => `<button class="spend-tier-pick is-${t.key}${e.tier === t.key ? ' is-on' : ''}" type="button" data-reflect-set="${e.id}|${t.key}" aria-label="${t.label}">${t.label}</button>`).join('');
        return `<li class="spend-rdone">
          <span class="spend-rdone-text"><strong>${snap(name)}</strong>${e.note ? `<span>${snap(e.note)}</span>` : ''}</span>
          <span class="spend-rdone-amt">${snap(fmtMoney(e.amount_cents, cur))}</span>
          <span class="spend-rdone-date">${snap(String(e.occurred_on || '').slice(5))}</span>
          <span class="spend-rdone-picks">${picks}</span>
        </li>`;
      }).join('');
      return `<div class="spend-reflect">
        <div class="spend-reflect-top">
          <div class="spend-reflect-num"><strong>${stats.rated_count || 0}</strong> / ${totalCount} 笔已评 · 本月 ${snap(fmtMoney(stats.total_cents, cur))}</div>
          ${pendingCount > 0 ? `<button class="spend-primary-btn" type="button" data-reflect-open>开始反思（${pendingCount} 笔）</button>` : ''}
        </div>
        <p class="spend-hint">每一笔支出都会自动进入待反思（最近 30 天），不随机抽、不会漏；想起来就点开过一遍，评过的随时能改判。</p>
        <h4 class="spend-set-title">本月支出分层</h4>
        ${tierDonut(stats, cur)}
        <h4 class="spend-set-title">按分类看分层</h4>
        <div class="spend-rcats">${cats || '<p class="spend-hint">本月还没有支出记录。</p>'}</div>
        <h4 class="spend-set-title">最近已评（点一下可改判）</h4>
        ${rated ? `<ul class="spend-rdone-list">${rated}</ul>` : '<p class="spend-hint">还没有评过的支出。</p>'}
      </div>`;
    }

    function openReflect() {
      const refl = state.reflection;
      const items = (refl && refl.pending) || [];
      if (!items.length) { toast('没有待反思的支出'); return; }
      state.rq = { queue: items.slice(), skipped: 0, answered: 0, total: items.length };
      renderReflectDialog();
      if (typeof els.reflectDialog.showModal === 'function') {
        if (!els.reflectDialog.open) els.reflectDialog.showModal();
      } else {
        els.reflectDialog.setAttribute('open', '');
      }
    }

    function renderReflectDialog() {
      const rq = state.rq;
      if (!rq) { els.reflectDialog.innerHTML = ''; return; }
      const cur = state.data.settings.currency;
      if (!rq.queue.length) {
        const skippedRest = Boolean(rq.finishedSkipping);
        const title = skippedRest ? '这一轮先到这儿' : '这一轮反思完了';
        const left = skippedRest ? `还剩 ${rq.remaining || 0} 笔没评，想好了下次打开继续。` : (rq.answered > 0 ? `评了 ${rq.answered} 笔，评过的在「反思」里还能改判。` : '都评完了。');
        els.reflectDialog.innerHTML = `<div class="spend-reflect-body">
          <h3 class="spend-gate-title">${title}</h3>
          <p class="spend-gate-text">${rq.answered > 0 && skippedRest ? `评了 ${rq.answered} 笔，` : ''}${left}</p>
          <div class="spend-reflect-foot">
            <span class="spend-hint">没评的会留在待反思里，不会漏</span>
            <button class="spend-primary-btn" type="button" data-reflect-close>好</button>
          </div>
        </div>`;
        return;
      }
      const e = rq.queue[0];
      const cat = catOf(e.category_id);
      const name = cat ? cat.name : '未分类';
      const color = cat ? cat.color : '#94a3b8';
      const foreign = e.currency && e.currency !== cur && e.original_amount_cents
        ? `<span class="spend-row-orig">${snap(fmtMoney(e.original_amount_cents, e.currency))}</span>` : '';
      const buttons = TIER_META.map((t) => `<button class="spend-tier-btn is-${t.key}" type="button" data-reflect-answer="${t.key}">
          <strong>${t.label}</strong><span>${t.hint}</span>
        </button>`).join('');
      els.reflectDialog.innerHTML = `<div class="spend-reflect-body">
        <div class="spend-reflect-head">
          <span class="spend-reflect-progress">待反思 ${rq.total - rq.answered} 笔</span>
          <button class="spend-ghost-btn" type="button" data-reflect-close aria-label="关闭">✕</button>
        </div>
        <div class="spend-reflect-entry">
          <div class="spend-reflect-entry-meta">
            <span class="spend-dot" data-dot="${snap(color)}"></span>
            <span>${snap(name)}</span>
            <span>${snap(dayLabel(e.occurred_on))}</span>
          </div>
          <strong class="spend-reflect-amt">${snap(fmtMoney(e.amount_cents, cur))}${foreign}</strong>
          ${e.note ? `<span class="spend-reflect-note">${snap(e.note)}</span>` : ''}
        </div>
        <p class="spend-reflect-q">这笔钱属于哪一类？</p>
        <div class="spend-reflect-actions">${buttons}</div>
        <div class="spend-reflect-foot">
          <button class="spend-ghost-btn" type="button" data-reflect-skip>这一笔想不好，放后面</button>
          <span class="spend-hint">已评 ${rq.answered} 笔</span>
        </div>
      </div>`;
      paintDots(els.reflectDialog);
    }

    async function answerReflect(tier) {
      const rq = state.rq;
      if (!rq || !rq.queue.length) return;
      const current = rq.queue[0];
      try {
        await api('/reflection/answer', 'POST', { entry_id: current.id, tier });
        rq.queue.shift();
        rq.answered += 1;
        rq.skipped = 0;
        if (state.reflection) {
          state.reflection.pending = (state.reflection.pending || []).filter((x) => Number(x.id) !== Number(current.id));
          state.reflection.pending_count = state.reflection.pending.length;
          renderReflectCta();
        }
        renderReflectDialog();
      } catch (error) {
        toast(error.message || '保存失败', true);
      }
    }

    function skipReflect() {
      const rq = state.rq;
      if (!rq || !rq.queue.length) return;
      rq.skipped += 1;
      if (rq.skipped >= rq.queue.length) {
        rq.remaining = rq.queue.length;
        rq.finishedSkipping = true;
        rq.queue = [];
        renderReflectDialog();
        return;
      }
      rq.queue.push(rq.queue.shift());
      renderReflectDialog();
    }

    function closeReflect() {
      try { if (els.reflectDialog.open) els.reflectDialog.close(); } catch (_) { /* ignore */ }
      els.reflectDialog.removeAttribute('open');
      state.rq = null;
      if (!state.disposed) load();
    }

    async function setReflect(entryId, tier) {
      try {
        await api('/reflection/answer', 'POST', { entry_id: entryId, tier });
        await load();
      } catch (error) {
        toast(error.message || '保存失败', true);
      }
    }

    function envRow(catId, name, color, spent, limit, overridden) {
      const p = limit > 0 ? Math.min(100, pctOf(spent, limit)) : 0;
      const tone = limit > 0 && spent > limit ? 'over' : (p >= 75 ? 'warn' : 'ok');
      const dot = color ? `<span class="spend-dot" data-dot="${snap(color)}"></span>` : `<span class="spend-dot is-accent"></span>`;
      const meta = limit > 0
        ? `<span>已花 ${snap(fmtMoney(spent, state.data.settings.currency))}</span><span>${limit > 0 && spent > limit ? `超出 ${snap(fmtMoney(spent - limit, state.data.settings.currency))}` : `${p}%`}</span>`
        : `<span>已花 ${snap(fmtMoney(spent, state.data.settings.currency))}</span><span>未设预算</span>`;
      return `<div class="spend-env">
        <div class="spend-env-head">
          <span class="spend-env-name">${dot}${snap(name)}</span>
          <span class="spend-env-input-wrap"><span class="spend-env-sym">${snap(sym(state.data.settings.currency))}</span>
            <input class="spend-env-input" type="text" inputmode="decimal" autocomplete="off" data-budget-input data-cat="${catId}" value="${limit > 0 ? snap(limitText(limit)) : ''}" placeholder="未设"></span>
        </div>
        <div class="spend-env-bar"><span class="spend-env-fill is-${tone}" data-width="${p}"></span></div>
        <div class="spend-env-meta">${meta}${overridden ? `<button class="spend-link" type="button" data-budget-reset="${catId}">恢复模板</button><span class="spend-tag">本月覆盖</span>` : ''}</div>
      </div>`;
    }

    function budgetHtml() {
      const { budgets, categories, summary } = state.data;
      const eff = budgets.effective;
      const ov = budgets.overrides;
      const spentMap = new Map();
      (summary.by_category || []).forEach((item) => spentMap.set(Number(item.category_id), item.spent_cents));
      const rows = [envRow(0, '总预算', '', summary.spent_cents, eff.total || 0, ov.total !== null)];
      const cats = categories.filter((c) => !c.archived);
      cats.forEach((c) => {
        rows.push(envRow(c.id, c.name, c.color, spentMap.get(Number(c.id)) || 0, Number(eff.categories[String(c.id)] || 0), Object.prototype.hasOwnProperty.call(ov.categories, String(c.id))));
      });
      return `<div class="spend-budget">
        <label class="spend-checkline">
          <input type="checkbox" data-budget-monthonly ${state.monthOnly ? 'checked' : ''}>
          <span>只改 ${snap(monthLabel(state.month))}（覆盖模板，其他月不受影响）</span>
        </label>
        <div class="spend-envs">${rows.join('')}</div>
        <p class="spend-hint">留空表示不设该分类预算；预算默认按月套用模板。</p>
        ${subsHtml()}
      </div>`;
    }

    function catsHtml() {
      const list = state.data.categories || [];
      const rows = list.map((c) => `<div class="spend-cat-row ${c.archived ? 'is-archived' : ''}">
        <input class="spend-cat-color" type="color" data-cat-color="${c.id}" value="${snap(c.color)}" aria-label="分类颜色">
        <input class="spend-cat-name" type="text" maxlength="20" data-cat-name="${c.id}" value="${snap(c.name)}">
        <button class="spend-mini-btn" type="button" data-cat-archive="${c.id}">${c.archived ? '恢复' : '归档'}</button>
        <button class="spend-mini-btn is-danger" type="button" data-cat-del="${c.id}">删除</button>
      </div>`).join('');
      return `<div class="spend-cats">
        <div class="spend-cat-list">${rows || '<p class="module-empty">还没有分类</p>'}</div>
        <div class="spend-cat-add">
          <input class="spend-cat-new" type="text" maxlength="20" data-cat-new placeholder="新分类名称，比如 咖啡">
          <button class="spend-primary-btn" type="button" data-cat-add>添加</button>
        </div>
        <p class="spend-hint">归档只是隐藏（历史流水还留着），删掉只有没有任何流水时才允许。</p>
      </div>`;
    }

    function settingsHtml() {
      const s = state.data.settings;
      const options = CURRENCIES.map(([code, label]) => `<option value="${code}" ${code === s.currency ? 'selected' : ''}>${snap(label)}</option>`).join('');
      const toggle = (key, label, checked) => `<label class="spend-switch-row">
        <span>${snap(label)}</span>
        <input class="spend-switch" type="checkbox" data-setting-toggle="${key}" ${checked ? 'checked' : ''}>
      </label>`;
      return `<div class="spend-settings">
        <section class="spend-set">
          <h4 class="spend-set-title">币种</h4>
          <div class="spend-set-row">
            <select class="spend-select" data-setting-currency>${options}</select>
            <span class="spend-hint">改主币种不重算历史账；其他币种按入账当日汇率折算（每 6 小时刷新）。</span>
          </div>
        </section>
        <section class="spend-set">
          <h4 class="spend-set-title">冲动闸门</h4>
          ${toggle('gate_enabled', '记一笔前先拦一下', s.gate_enabled)}
          <div class="spend-set-row">
            <label class="spend-field"><span>单笔超过</span><input type="text" inputmode="decimal" data-setting-threshold="gate_single" value="${s.gate_single_cents > 0 ? snap(limitText(s.gate_single_cents)) : ''}" placeholder="200"></label>
            <span class="spend-hint">超过就弹确认，可以选「算了，省下」——省下的会单独统计。</span>
          </div>
          ${toggle('gate_daily_enabled', '某分类当日累计超过阈值也提醒', s.gate_daily_enabled)}
          <div class="spend-set-row">
            <label class="spend-field"><span>当日累计超过</span><input type="text" inputmode="decimal" data-setting-threshold="gate_daily" value="${s.gate_daily_cents > 0 ? snap(limitText(s.gate_daily_cents)) : ''}" placeholder="500"></label>
          </div>
        </section>
        <section class="spend-set">
          <h4 class="spend-set-title">数据</h4>
          <div class="spend-set-row">
            <button class="spend-mini-btn" type="button" data-spend-export>导出本月 CSV</button>
            <span class="spend-hint">导出的金额是主币种（${snap(s.currency)}），同时附带原币与汇率列。</span>
          </div>
        </section>
        <section class="spend-set">
          <h4 class="spend-set-title">习惯激励</h4>
          ${toggle('streak_enabled', '显示连续记账 / 无支出日', s.streak_enabled)}
          ${toggle('weekly_review_enabled', '每周复盘卡', s.weekly_review_enabled)}
        </section>
      </div>`;
    }

    function renderComposer() {
      if (!state.data || !state.composerOpen) {
        els.composer.hidden = true;
        els.composer.innerHTML = '';
        return;
      }
      const cats = (state.data.categories || []).filter((c) => !c.archived);
      const main = state.data.settings.currency;
      const cur = state.comp.currency || main;
      els.composer.hidden = false;
      els.composer.innerHTML = `<div class="spend-composer">
        <div class="spend-composer-main">
          <span class="spend-composer-sym">${snap(sym(cur))}</span>
          <input class="spend-composer-amt" type="text" inputmode="decimal" autocomplete="off" data-comp-amount placeholder="38 午饭" value="${snap(state.comp.amount)}" aria-label="金额">
          <button class="spend-primary-btn" type="button" data-comp-submit>记下</button>
          <button class="spend-ghost-btn" type="button" data-comp-close>收起</button>
        </div>
        <div class="spend-composer-chips">
          ${cats.map((c) => `<button class="spend-chip ${Number(c.id) === Number(state.comp.categoryId) ? 'is-on' : ''}" type="button" data-comp-cat="${c.id}"><span class="spend-dot" data-dot="${snap(c.color)}"></span>${snap(c.name)}</button>`).join('')}
        </div>
        <div class="spend-composer-foot">
          <label class="spend-field"><span>日期</span><input type="date" data-comp-date value="${snap(state.comp.date || todayISO())}"></label>
          <label class="spend-field"><span>币种</span><select data-comp-currency>${CURRENCIES.map(([code, label]) => `<option value="${code}" ${code === cur ? 'selected' : ''}>${snap(label)}</option>`).join('')}</select></label>
          <span class="spend-hint">回车直接记下</span>
        </div>
      </div>`;
      paintDots(els.composer);
      const amt = els.composer.querySelector('[data-comp-amount]');
      if (amt) amt.focus();
    }

    function syncComp() {
      const amt = root.querySelector('[data-comp-amount]');
      if (amt) state.comp.amount = amt.value;
      const date = root.querySelector('[data-comp-date]');
      if (date && date.value) state.comp.date = date.value;
    }

    function toggleComposer(force) {
      syncComp();
      state.composerOpen = force === undefined ? !state.composerOpen : Boolean(force);
      renderComposer();
    }

    async function postEntry(p) {
      try {
        await api('/entries', 'POST', {
          amount: p.amount,
          currency: p.currency,
          note: p.note || '',
          category_id: p.categoryId || null,
          occurred_on: p.date || todayISO(),
        });
        state.comp = { amount: '', categoryId: null, currency: '', date: todayISO() };
        state.composerOpen = false;
        await load();
        toast('已记下');
      } catch (error) {
        toast(error.message || '记账失败', true);
      }
    }

    async function submitComp() {
      if (!state.data) return;
      syncComp();
      const parsed = parseQuick(state.comp.amount);
      if (!parsed) { toast('先填金额，比如 38 午饭', true); return; }
      const s = state.data.settings;
      const cur = state.comp.currency || s.currency;
      const cents = Math.round(Number(parsed.amount) * 100);
      if (s.gate_enabled && cur === s.currency && s.gate_single_cents > 0 && cents >= s.gate_single_cents) {
        openGate({ amount: parsed.amount, note: parsed.note, categoryId: state.comp.categoryId, currency: cur, date: state.comp.date || todayISO() });
        return;
      }
      if (s.gate_daily_enabled && cur === s.currency && s.gate_daily_cents > 0 && Number(parsed.amount) > 0) {
        const catId = state.comp.categoryId;
        const todayMap = state.data.summary.today_by_category || {};
        const prev = catId ? Number(todayMap[String(catId)] || 0) : Number(state.data.summary.today_cents || 0);
        if (prev + cents > s.gate_daily_cents) {
          openGate({ amount: parsed.amount, note: parsed.note, categoryId: state.comp.categoryId, currency: cur, date: state.comp.date || todayISO(), reason: 'daily', prevCents: prev });
          return;
        }
      }
      await postEntry({ amount: parsed.amount, note: parsed.note, categoryId: state.comp.categoryId, currency: cur, date: state.comp.date || todayISO() });
    }

    function openGate(p) {
      const s = state.data.settings;
      const sum = state.data.summary;
      const cents = Math.round(Number(p.amount) * 100);
      const after = sum.spent_cents + cents;
      const over = sum.budget_cents > 0 && after > sum.budget_cents;
      const cat = p.categoryId ? catOf(p.categoryId) : null;
      const dailyLine = p.reason === 'daily'
        ? `${snap(cat ? cat.name : '今天')}今天已经花了 ${snap(fmtMoney(p.prevCents || 0, s.currency))}，再记这笔就超过日累计线 ${snap(fmtMoney(s.gate_daily_cents, s.currency))}。`
        : `${snap(fmtMoney(cents, s.currency))} 超过了你设的提醒线 ${snap(fmtMoney(s.gate_single_cents, s.currency))}。`;
      els.gate.innerHTML = `<div class="spend-gate-body">
        <h3 class="spend-gate-title">这笔要不要再想想？</h3>
        <p class="spend-gate-text">${dailyLine}${over ? '记下就超预算了。' : (sum.budget_cents > 0 ? `记下后本月还剩 ${snap(fmtMoney(sum.budget_cents - after, s.currency))}。` : '')}</p>
        <div class="spend-gate-actions">
          <button class="spend-ghost-btn" type="button" data-gate-cancel>取消</button>
          <button class="spend-primary-btn is-soft" type="button" data-gate-skip>算了，省下</button>
          <button class="spend-primary-btn" type="button" data-gate-confirm>确认要花</button>
        </div>
      </div>`;
      state.gate = p;
      if (typeof els.gate.showModal === 'function') { if (!els.gate.open) els.gate.showModal(); }
      else els.gate.setAttribute('open', '');
    }

    function closeGate() {
      try { if (els.gate.open) els.gate.close(); } catch (_) { /* ignore */ }
      els.gate.removeAttribute('open');
    }

    async function saveBudget(input) {
      const catId = Number(input.getAttribute('data-cat'));
      const raw = input.value.trim();
      try {
        await api('/budgets', 'PUT', { scope: state.monthOnly ? 'month' : 'template', month: state.month, category_id: catId, amount: raw });
        await load();
        toast('预算已保存');
      } catch (error) {
        toast(error.message || '保存失败', true);
      }
    }

    async function saveSetting(patch, okText) {
      try {
        await api('/settings', 'PUT', patch);
        await load();
        if (okText) toast(okText);
      } catch (error) {
        toast(error.message || '保存失败', true);
      }
    }

    const onRootClick = async (event) => {
      const hit = (sel) => event.target.closest(sel);
      const monthBtn = hit('[data-spend-month]');
      if (monthBtn) {
        state.month = shiftMonth(state.month, Number(monthBtn.getAttribute('data-spend-month')));
        state.composerOpen = false;
        load();
        return;
      }
      if (hit('[data-spend-add]')) { toggleComposer(); return; }
      const tab = hit('[data-spend-tab]');
      if (tab) { state.tab = tab.getAttribute('data-spend-tab'); if (state.tab !== 'feed') { state.composerOpen = false; } renderAll(); return; }

      if (hit('[data-reflect-open]')) { openReflect(); return; }
      if (hit('[data-reflect-close]')) { closeReflect(); return; }
      const reflectAns = hit('[data-reflect-answer]');
      if (reflectAns) { await answerReflect(reflectAns.getAttribute('data-reflect-answer')); return; }
      if (hit('[data-reflect-skip]')) { skipReflect(); return; }
      const reflectSet = hit('[data-reflect-set]');
      if (reflectSet) {
        const [rid, rtier] = reflectSet.getAttribute('data-reflect-set').split('|');
        await setReflect(Number(rid), rtier);
        return;
      }

      if (hit('[data-comp-close]')) { toggleComposer(false); return; }
      if (hit('[data-comp-submit]')) { submitComp(); return; }
      const chip = hit('[data-comp-cat]');
      if (chip) {
        const id = Number(chip.getAttribute('data-comp-cat'));
        state.comp.categoryId = Number(state.comp.categoryId) === id ? null : id;
        els.composer.querySelectorAll('[data-comp-cat]').forEach((el) => {
          el.classList.toggle('is-on', Number(el.getAttribute('data-comp-cat')) === Number(state.comp.categoryId));
        });
        return;
      }

      const del = hit('[data-spend-del]');
      if (del) {
        const id = Number(del.getAttribute('data-spend-del'));
        try {
          await api(`/entries/${id}`, 'DELETE');
          await load();
          toast('已删除');
        } catch (error) { toast(error.message || '删除失败', true); }
        return;
      }

      const reset = hit('[data-budget-reset]');
      if (reset) {
        try {
          await api('/budgets', 'PUT', { scope: 'month', month: state.month, category_id: Number(reset.getAttribute('data-budget-reset')), amount: '' });
          await load();
          toast('已恢复模板');
        } catch (error) { toast(error.message || '操作失败', true); }
        return;
      }

      const arc = hit('[data-cat-archive]');
      if (arc) {
        const id = Number(arc.getAttribute('data-cat-archive'));
        const cat = catOf(id);
        if (!cat) return;
        try {
          await api(`/categories/${id}`, 'PUT', { archived: !cat.archived });
          await load();
        } catch (error) { toast(error.message || '操作失败', true); }
        return;
      }
      const catDel = hit('[data-cat-del]');
      if (catDel) {
        const id = Number(catDel.getAttribute('data-cat-del'));
        try {
          await api(`/categories/${id}`, 'DELETE');
          await load();
          toast('分类已删除');
        } catch (error) { toast(error.message || '删除失败', true); }
        return;
      }
      if (hit('[data-cat-add]')) {
        const input = root.querySelector('[data-cat-new]');
        const name = input ? input.value.trim() : '';
        if (!name) { toast('先填分类名称', true); return; }
        try {
          await api('/categories', 'POST', { name });
          await load();
          toast('分类已添加');
        } catch (error) { toast(error.message || '添加失败', true); }
        return;
      }

      if (hit('[data-goal-add]')) {
        const nameInput = root.querySelector('[data-goal-name]');
        const targetInput = root.querySelector('[data-goal-target]');
        const name = nameInput ? nameInput.value.trim() : '';
        const target = targetInput ? targetInput.value.trim() : '';
        if (!name) { toast('先填目标名称', true); return; }
        try {
          await api('/goals', 'POST', { name, target });
          await load();
          toast('目标已添加');
        } catch (error) { toast(error.message || '添加失败', true); }
        return;
      }
      const gSave = hit('[data-goal-save]');
      const gTake = hit('[data-goal-take]');
      if (gSave || gTake) {
        const id = Number((gSave || gTake).getAttribute(gSave ? 'data-goal-save' : 'data-goal-take'));
        const input = root.querySelector(`[data-goal-amount="${id}"]`);
        const amount = input ? input.value.trim() : '';
        if (!amount) { toast('先填金额', true); return; }
        try {
          await api(`/goals/${id}/saving`, 'POST', { amount, take: Boolean(gTake) });
          await load();
        } catch (error) { toast(error.message || '操作失败', true); }
        return;
      }
      const gDel = hit('[data-goal-del]');
      if (gDel) {
        try {
          await api(`/goals/${Number(gDel.getAttribute('data-goal-del'))}`, 'DELETE');
          await load();
          toast('目标已删除');
        } catch (error) { toast(error.message || '删除失败', true); }
        return;
      }
      if (hit('[data-spend-export]')) {
        try {
          const data = await api(`/export?month=${encodeURIComponent(state.month)}`);
          const blob = new Blob([data.csv], { type: 'text/csv;charset=utf-8' });
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = data.filename || 'spend.csv';
          document.body.appendChild(a);
          a.click();
          a.remove();
          window.setTimeout(() => URL.revokeObjectURL(url), 3000);
          toast('已导出');
        } catch (error) { toast(error.message || '导出失败', true); }
        return;
      }
      if (hit('[data-gate-cancel]')) { closeGate(); return; }
      if (hit('[data-gate-confirm]')) {
        const p = state.gate;
        closeGate();
        if (p) await postEntry(p);
        return;
      }
      if (hit('[data-gate-skip]')) {
        const p = state.gate;
        closeGate();
        if (!p) return;
        try {
          await api('/skips', 'POST', { amount: p.amount, note: p.note || '', category_id: p.categoryId || null, occurred_on: p.date || todayISO() });
          toast(`省下 ${fmtMoney(Math.round(Number(p.amount) * 100), state.data.settings.currency)}，记一笔胜利`);
          await load();
        } catch (error) { toast(error.message || '记录失败', true); }
        return;
      }
    };

    const onRootChange = async (event) => {
      const t = event.target;
      if (t.matches('[data-comp-currency]')) {
        state.comp.currency = t.value;
        const symbolEl = els.composer.querySelector('.spend-composer-sym');
        if (symbolEl) symbolEl.textContent = sym(t.value);
        return;
      }
      if (t.matches('[data-comp-date]')) { state.comp.date = t.value; return; }
      if (t.matches('[data-budget-monthonly]')) {
        state.monthOnly = t.checked;
        renderBody();
        return;
      }
      if (t.matches('[data-budget-input]')) { await saveBudget(t); return; }
      if (t.matches('[data-cat-name]')) {
        const id = Number(t.getAttribute('data-cat-name'));
        try {
          await api(`/categories/${id}`, 'PUT', { name: t.value.trim() });
          await load();
        } catch (error) { toast(error.message || '改名失败', true); }
        return;
      }
      if (t.matches('[data-cat-color]')) {
        const id = Number(t.getAttribute('data-cat-color'));
        try {
          await api(`/categories/${id}`, 'PUT', { color: t.value });
          await load();
        } catch (error) { toast(error.message || '保存失败', true); }
        return;
      }
      if (t.matches('[data-setting-currency]')) {
        await saveSetting({ currency: t.value }, '主币种已切换');
        return;
      }
      if (t.matches('[data-setting-toggle]')) {
        const key = t.getAttribute('data-setting-toggle');
        await saveSetting({ [key]: t.checked });
        return;
      }
      if (t.matches('[data-setting-threshold]')) {
        const key = t.getAttribute('data-setting-threshold');
        await saveSetting({ [key]: t.value.trim() });
        return;
      }
    };

    const onRootInput = (event) => {
      if (event.target.matches('[data-comp-amount]')) state.comp.amount = event.target.value;
    };

    const onRootKey = (event) => {
      if (event.key !== 'Enter') return;
      if (event.target.matches('[data-comp-amount]')) {
        event.preventDefault();
        submitComp();
      } else if (event.target.matches('[data-cat-new]')) {
        event.preventDefault();
        const btn = root.querySelector('[data-cat-add]');
        if (btn) btn.click();
      }
    };

    const onReflectDialogClose = () => {
      state.rq = null;
      if (!state.disposed) load();
    };
    els.reflectDialog.addEventListener('close', onReflectDialogClose);

    root.addEventListener('click', onRootClick);
    root.addEventListener('change', onRootChange);
    root.addEventListener('input', onRootInput);
    root.addEventListener('keydown', onRootKey);

    load();

    return () => {
      state.disposed = true;
      window.clearTimeout(state.toastTimer);
      root.removeEventListener('click', onRootClick);
      root.removeEventListener('change', onRootChange);
      root.removeEventListener('input', onRootInput);
      root.removeEventListener('keydown', onRootKey);
      els.reflectDialog.removeEventListener('close', onReflectDialogClose);
    };
  },
};
