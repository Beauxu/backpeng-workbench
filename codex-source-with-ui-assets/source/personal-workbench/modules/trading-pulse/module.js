/* 市场脉搏：可自选主标的 + OKX 实时报价；大盘指标随快照更新。 */

import { setNumber, seedNumber, createQuoteFeed } from '/modules/shared/trading-live.js';

const FNG_CN = {
  'Extreme Fear': '极度恐惧', Fear: '恐惧', Neutral: '中性', Greed: '贪婪', 'Extreme Greed': '极度贪婪',
};

const fmtMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(0)}M`;
  return n.toFixed(0);
};

const fmtPrice = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (n >= 100) return n.toFixed(2);
  if (n >= 1) return n.toFixed(3);
  if (n >= 0.01) return n.toFixed(4);
  return n.toPrecision(4);
};

const fmtPct = (value, digits = 2) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
};

const tone = (el, value) => {
  const n = Number(value);
  el.classList.toggle('is-up', n > 0.0001);
  el.classList.toggle('is-down', n < -0.0001);
};

const normSymbol = (value) => String(value || 'BTC').toUpperCase().trim() || 'BTC';

export default {
  id: 'trading-pulse',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('article');
    root.className = 'module-card tp-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">市场脉搏</h3>
          <p class="module-card-sub" data-tp-sub>正在读取…</p>
        </div>
        <button class="module-icon-button" type="button" data-tp-refresh title="刷新" aria-label="刷新">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/></svg>
        </button>
      </div>
      <div class="tp-find" data-tp-find hidden>
        <input type="search" data-tp-q placeholder="搜索主标的，如 SOL / Solana" autocomplete="off" spellcheck="false">
        <div class="tp-hits" data-tp-hits></div>
      </div>
      <div class="tp-body" data-tp-body>
        <div class="tp-hero tp-skeleton"></div>
        <div class="tp-grid">${'<div class="tp-kpi tp-skeleton"></div>'.repeat(4)}</div>
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const state = { symbol: normSymbol(ctx.settings?.symbol), payload: null, built: false };
    const refreshMs = Math.max(30, Number(ctx.settings?.refreshSec) || 60) * 1000;
    const body = element.querySelector('[data-tp-body]');
    const sub = element.querySelector('[data-tp-sub]');
    const refresh = element.querySelector('[data-tp-refresh]');
    const find = element.querySelector('[data-tp-find]');
    const query = element.querySelector('[data-tp-q]');
    const hits = element.querySelector('[data-tp-hits]');
    let timer = null;
    let searchTimer = null;
    let disposed = false;

    const feed = createQuoteFeed({
      api: ctx.api,
      market: 'spot',
      interval: 2500,
      getSymbols: () => [state.symbol, state.symbol === 'ETH' ? 'BTC' : 'ETH'],
      onQuotes: (items) => {
        const bySymbol = new Map(items.filter((item) => item && !item.error).map((item) => [item.symbol, item]));
        const hero = bySymbol.get(state.symbol);
        if (hero) {
          setNumber(body.querySelector('[data-tp-price]'), hero.price, fmtPrice);
          setNumber(body.querySelector('[data-tp-d1]'), hero.d1, fmtPct);
          tone(body.querySelector('[data-tp-d1]'), hero.d1);
        }
        const secondSymbol = state.symbol === 'ETH' ? 'BTC' : 'ETH';
        const second = bySymbol.get(secondSymbol);
        if (second) {
          setNumber(body.querySelector('[data-tp-second-price]'), second.price, fmtPrice);
          setNumber(body.querySelector('[data-tp-second-d1]'), second.d1, fmtPct);
          tone(body.querySelector('[data-tp-second-d1]'), second.d1);
        }
      },
    });

    function rowFor(payload, symbol) {
      const rows = payload.market?.data || [];
      const hit = rows.find((row) => String(row.symbol).toUpperCase() === symbol);
      if (hit) return hit;
      if (symbol === 'BTC') return payload.pulse?.data?.btc || {};
      return {};
    }

    function build(payload) {
      const slice = payload.pulse || {};
      const data = slice.data || {};
      const hero = rowFor(payload, state.symbol);
      if (!Number.isFinite(Number(hero.price))) {
        body.innerHTML = `<p class="tp-empty">${slice.error ? '脉搏数据暂时拉不到，稍后自动重试。' : '暂无数据。'}</p>`;
        sub.textContent = slice.error ? '数据源异常' : '等待数据';
        state.built = false;
        return;
      }
      const secondSymbol = state.symbol === 'ETH' ? 'BTC' : 'ETH';
      const second = rowFor(payload, secondSymbol);
      const fng = data.fng || {};
      const rotation = (payload.rotation?.data || []).filter((row) => row && Number.isFinite(Number(row.rs)));
      const top = rotation[0];
      const bottom = rotation[rotation.length - 1];

      body.innerHTML = `
        <div class="tp-hero">
          <div class="tp-hero-main">
            <button type="button" class="tp-coin-switch" data-tp-pick title="切换主标的">${ctx.escape(state.symbol)} ▾</button>
            <b class="tp-price" data-tp-price>${fmtPrice(hero.price)}</b>
            <div class="tp-hero-chg"><span data-tp-d1>${fmtPct(hero.d1)}</span><small>24h</small><span data-tp-h1>${fmtPct(hero.h1)}</span><small>1h</small></div>
          </div>
          <div class="tp-eth"><span data-tp-second-sym>${secondSymbol}</span><b data-tp-second-price>${fmtPrice(second.price)}</b><span data-tp-second-d1>${fmtPct(second.d1)}</span></div>
        </div>
        <div class="tp-grid">
          <div class="tp-kpi"><span>总市值</span><b data-tp-cap>${fmtMoney(data.total_cap)}</b><span data-tp-cap-d1>${fmtPct(data.total_d1)}</span></div>
          <div class="tp-kpi"><span>BTC 占比</span><b data-tp-dom>${Number.isFinite(Number(data.btc_dominance)) ? Number(data.btc_dominance).toFixed(1) + '%' : '—'}</b></div>
          <div class="tp-kpi"><span>加密恐贪</span><b data-tp-fng>${Number.isFinite(Number(fng.value)) ? fng.value : '—'}</b><em data-tp-fng-label>${ctx.escape(FNG_CN[fng.label] || fng.label || '—')}</em></div>
          <div class="tp-kpi"><span>板块领涨</span><b data-tp-rs>${top ? ctx.escape(top.name) : '—'}</b><em>${top ? 'RS ' + Number(top.rs).toFixed(0) : '—'}</em></div>
        </div>
        ${top && bottom && top.name !== bottom.name ? `<div class="tp-foot">领涨 <b>${ctx.escape(top.name)}</b> · 领跌 <b>${ctx.escape(bottom.name)}</b></div>` : ''}`;
      state.built = true;

      tone(body.querySelector('[data-tp-d1]'), hero.d1);
      tone(body.querySelector('[data-tp-second-d1]'), second.d1);
      tone(body.querySelector('[data-tp-cap-d1]'), data.total_d1);
      const age = Number(slice.age);
      const stamp = Number.isFinite(age) ? (age < 60 ? `${age} 秒前` : `${Math.round(age / 60)} 分钟前`) : '刚刚';
      sub.textContent = `OKX 实时 · 快照 ${stamp}${slice.stale ? ' · 数据可能滞后' : ''}`;
    }

    function updateValues(payload) {
      const data = payload.pulse?.data || {};
      const hero = rowFor(payload, state.symbol);
      const secondSymbol = state.symbol === 'ETH' ? 'BTC' : 'ETH';
      const second = rowFor(payload, secondSymbol);
      const fng = data.fng || {};
      setNumber(body.querySelector('[data-tp-price]'), hero.price, fmtPrice);
      setNumber(body.querySelector('[data-tp-d1]'), hero.d1, fmtPct);
      tone(body.querySelector('[data-tp-d1]'), hero.d1);
      setNumber(body.querySelector('[data-tp-h1]'), hero.h1, fmtPct);
      tone(body.querySelector('[data-tp-h1]'), hero.h1);
      setNumber(body.querySelector('[data-tp-second-price]'), second.price, fmtPrice);
      setNumber(body.querySelector('[data-tp-second-d1]'), second.d1, fmtPct);
      tone(body.querySelector('[data-tp-second-d1]'), second.d1);
      const capEl = body.querySelector('[data-tp-cap]');
      if (capEl && Number.isFinite(Number(data.total_cap))) {
        const prev = Number(capEl.dataset.value);
        capEl.dataset.value = String(data.total_cap);
        if (Number.isFinite(prev)) setNumber(capEl, data.total_cap, fmtMoney); else capEl.textContent = fmtMoney(data.total_cap);
      }
      setNumber(body.querySelector('[data-tp-cap-d1]'), data.total_d1, fmtPct);
      const dom = body.querySelector('[data-tp-dom]');
      if (dom && Number.isFinite(Number(data.btc_dominance))) dom.textContent = `${Number(data.btc_dominance).toFixed(1)}%`;
      const fngEl = body.querySelector('[data-tp-fng]');
      if (fngEl && Number.isFinite(Number(fng.value))) {
        const prev = Number(fngEl.dataset.value);
        fngEl.dataset.value = String(fng.value);
        if (Number.isFinite(prev)) setNumber(fngEl, fng.value, (n) => String(Math.round(n))); else fngEl.textContent = String(fng.value);
      }
      const label = body.querySelector('[data-tp-fng-label]');
      if (label) label.textContent = FNG_CN[fng.label] || fng.label || '—';
    }

    function paint(payload, force = false) {
      state.payload = payload;
      if (!state.built || force) build(payload);
      else updateValues(payload);
    }

    function closeFind() { find.hidden = true; hits.innerHTML = ''; query.value = ''; }
    function openFind() {
      find.hidden = false;
      hits.innerHTML = '<p class="tp-hint">输入币种代号或名称</p>';
      query.focus();
    }

    async function search(term) {
      const q = term.trim();
      if (!q) { hits.innerHTML = '<p class="tp-hint">输入币种代号或名称</p>'; return; }
      hits.innerHTML = '<p class="tp-hint">搜索中…</p>';
      try {
        const payload = await ctx.api(`/api/trading/search?q=${encodeURIComponent(q)}`);
        if (disposed || find.hidden) return;
        const items = payload?.items || [];
        hits.innerHTML = items.length
          ? items.map((item) => `<button type="button" class="tp-hit" data-tp-hit="${ctx.escape(item.symbol)}">
              <b>${ctx.escape(item.symbol)}</b><span>${ctx.escape(item.name || '')}</span>
              <em>${item.rank ? '#' + item.rank : ''}</em></button>`).join('')
          : `<p class="tp-hint">没搜到「${ctx.escape(q)}」</p>`;
      } catch (error) {
        if (!disposed) hits.innerHTML = '<p class="tp-hint">搜索失败，稍后重试</p>';
      }
    }

    async function load() {
      if (disposed) return;
      refresh.classList.add('is-busy');
      try {
        const payload = await ctx.api('/api/trading');
        if (!disposed) paint(payload || {});
      } catch (error) {
        if (!disposed) sub.textContent = '刷新失败，稍后重试';
      } finally {
        refresh.classList.remove('is-busy');
      }
    }

    body.addEventListener('click', (event) => {
      if (event.target.closest('[data-tp-pick]')) openFind();
    });
    find.addEventListener('click', (event) => {
      const hit = event.target.closest('[data-tp-hit]');
      if (!hit) return;
      state.symbol = normSymbol(hit.dataset.tpHit);
      closeFind();
      ctx.updateSettings({ symbol: state.symbol });
      paint(state.payload || {}, true);
    });
    query.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => search(query.value), 220);
    });
    query.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeFind(); });
    refresh.addEventListener('click', () => load());

    this._state = state;
    this._paint = paint;
    load();
    feed.start();
    timer = setInterval(() => load(), refreshMs);
    this._cleanup = () => { disposed = true; clearInterval(timer); clearTimeout(searchTimer); feed.stop(); };
  },

  update(element, item) {
    const state = this._state;
    if (!state) return;
    state.symbol = normSymbol(item?.settings?.symbol);
    this._paint?.(state.payload || {}, true);
  },

  destroy() {
    this._cleanup?.();
  },
};
