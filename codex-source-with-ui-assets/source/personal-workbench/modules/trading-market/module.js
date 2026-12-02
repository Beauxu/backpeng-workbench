/* 行情：CoinPaprika 结构 + OKX 实时报价（2.5s），可自选关注币种。 */

import { setNumber, seedNumber, createQuoteFeed } from '/modules/shared/trading-live.js';

const MAX_SYMBOLS = 12;

const fmtPrice = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (n >= 100) return n.toFixed(2);
  if (n >= 1) return n.toFixed(3);
  if (n >= 0.01) return n.toFixed(4);
  return n.toPrecision(4);
};

const fmtPct = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(2)}%`;
};

const tone = (el, value) => {
  const n = Number(value);
  el.classList.toggle('is-up', n > 0.0001);
  el.classList.toggle('is-down', n < -0.0001);
};

const normSymbols = (value) => {
  const list = Array.isArray(value) ? value : String(value || '').split(',');
  return [...new Set(list.map((item) => String(item || '').toUpperCase().trim()).filter(Boolean))].slice(0, MAX_SYMBOLS);
};

export default {
  id: 'trading-market',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('article');
    root.className = 'module-card tmk-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">行情</h3>
          <p class="module-card-sub" data-tmk-sub>正在读取…</p>
        </div>
        <button class="module-icon-button" type="button" data-tmk-refresh title="刷新" aria-label="刷新">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/></svg>
        </button>
      </div>
      <div class="tmk-chips" data-tmk-chips></div>
      <div class="tmk-find" data-tmk-find hidden>
        <input type="search" data-tmk-q placeholder="搜索币种，如 SOL / Solana" autocomplete="off" spellcheck="false">
        <div class="tmk-hits" data-tmk-hits></div>
      </div>
      <div class="tmk-head-row"><span>币种</span><span>价格</span><span>1h</span><span>24h</span></div>
      <div class="tmk-list" data-tmk-list>
        ${Array.from({ length: 6 }, () => '<div class="tmk-skeleton"></div>').join('')}
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const state = { symbols: normSymbols(ctx.settings?.symbols), rows: new Map(), payload: null, view: [] };
    const refreshMs = Math.max(30, Number(ctx.settings?.refreshSec) || 60) * 1000;
    const showCount = Math.min(10, Math.max(5, Number(ctx.settings?.showCount) || 8));
    const list = element.querySelector('[data-tmk-list]');
    const sub = element.querySelector('[data-tmk-sub]');
    const refresh = element.querySelector('[data-tmk-refresh]');
    const chips = element.querySelector('[data-tmk-chips]');
    const find = element.querySelector('[data-tmk-find]');
    const query = element.querySelector('[data-tmk-q]');
    const hits = element.querySelector('[data-tmk-hits]');
    let timer = null;
    let searchTimer = null;
    let disposed = false;

    const feed = createQuoteFeed({
      api: ctx.api,
      market: 'spot',
      interval: 2500,
      getSymbols: () => state.view,
      onQuotes: (items) => {
        for (const item of items) {
          if (!item || item.error || !Number.isFinite(Number(item.price))) continue;
          const row = state.rows.get(item.symbol);
          if (row) { row.price = item.price; row.liveD1 = item.d1; }
          const priceEl = list.querySelector(`[data-tmk-price="${item.symbol}"]`);
          if (priceEl) setNumber(priceEl, item.price, fmtPrice);
          const d1El = list.querySelector(`[data-tmk-d1="${item.symbol}"]`);
          if (d1El && Number.isFinite(Number(item.d1))) {
            setNumber(d1El, item.d1, fmtPct);
            tone(d1El, item.d1);
          }
        }
        if (items.length) sub.dataset.live = '1';
      },
    });

    function renderChips() {
      chips.innerHTML = state.symbols.map((symbol) => `
        <button type="button" class="tmk-chip" data-tmk-drop="${ctx.escape(symbol)}" title="移出关注">
          <b>${ctx.escape(symbol)}</b><i>×</i>
        </button>`).join('')
        + '<button type="button" class="tmk-chip tmk-chip-add" data-tmk-add>＋ 添加</button>';
      chips.hidden = false;
    }

    function rowHtml(symbol, row) {
      return `<div class="tmk-row${row ? '' : ' is-missing'}" data-tmk-row="${ctx.escape(symbol)}">
          <span class="tmk-sym"><b>${ctx.escape(symbol)}</b><i>${ctx.escape(row?.name || (row ? '' : '暂无报价'))}</i></span>
          <span class="tmk-price" data-tmk-price="${ctx.escape(symbol)}">—</span>
          <span class="tmk-pct" data-tmk-h1="${ctx.escape(symbol)}">—</span>
          <span class="tmk-pct" data-tmk-d1="${ctx.escape(symbol)}">—</span>
        </div>`;
    }

    function seedRow(symbol, row) {
      const h1 = list.querySelector(`[data-tmk-h1="${symbol}"]`);
      const d1 = list.querySelector(`[data-tmk-d1="${symbol}"]`);
      const price = list.querySelector(`[data-tmk-price="${symbol}"]`);
      if (!row) return;
      seedNumber(price, row.price, fmtPrice);
      seedNumber(h1, row.h1, fmtPct);
      tone(h1, row.h1);
      const day = row.liveD1 !== undefined ? row.liveD1 : row.d1;
      seedNumber(d1, day, fmtPct);
      tone(d1, day);
    }

    function paint(payload) {
      state.payload = payload;
      const slice = payload.market || {};
      const rows = (slice.data || []).filter((row) => row && Number.isFinite(Number(row.price)));
      state.rows = new Map(rows.map((row) => [String(row.symbol).toUpperCase(), { ...row }]));
      const bySymbol = state.rows;
      let viewSymbols;
      if (state.symbols.length) {
        const extra = rows.filter((row) => !state.symbols.includes(String(row.symbol).toUpperCase()))
          .slice(0, Math.max(0, showCount - state.symbols.length));
        viewSymbols = [...state.symbols, ...extra.map((row) => String(row.symbol).toUpperCase())];
      } else {
        viewSymbols = rows.slice(0, showCount).map((row) => String(row.symbol).toUpperCase());
      }
      state.view = viewSymbols;
      if (!viewSymbols.length) {
        list.innerHTML = `<p class="tmk-empty">${slice.error ? '行情暂时拉不到，稍后自动重试。' : '暂无行情数据。'}</p>`;
        sub.textContent = slice.error ? '数据源异常' : '等待数据';
        return;
      }
      list.innerHTML = viewSymbols.map((symbol) => rowHtml(symbol, bySymbol.get(symbol))).join('');
      for (const symbol of viewSymbols) seedRow(symbol, bySymbol.get(symbol));
      const age = Number(slice.age);
      const stamp = Number.isFinite(age) ? (age < 60 ? `${age} 秒前` : `${Math.round(age / 60)} 分钟前`) : '刚刚';
      sub.textContent = `OKX 实时 · ${state.symbols.length ? state.symbols.length + ' 个自选' : '热门'} · 快照 ${stamp}${slice.stale ? ' · 结构数据滞后' : ''}`;
    }

    function closeFind() { find.hidden = true; hits.innerHTML = ''; query.value = ''; }
    function openFind() {
      find.hidden = false;
      hits.innerHTML = '<p class="tmk-hint">输入币种代号或名称</p>';
      query.focus();
    }

    function addSymbol(symbol) {
      const upper = String(symbol || '').toUpperCase();
      if (!upper || state.symbols.includes(upper)) { closeFind(); return; }
      if (state.symbols.length >= MAX_SYMBOLS) {
        ctx.toast?.(`最多关注 ${MAX_SYMBOLS} 个币种`);
        closeFind();
        return;
      }
      state.symbols.push(upper);
      closeFind();
      renderChips();
      ctx.updateSettings({ symbols: state.symbols.join(',') });
      paint(state.payload || {});
    }

    async function search(term) {
      const q = term.trim();
      if (!q) { hits.innerHTML = '<p class="tmk-hint">输入币种代号或名称</p>'; return; }
      hits.innerHTML = '<p class="tmk-hint">搜索中…</p>';
      try {
        const payload = await ctx.api(`/api/trading/search?q=${encodeURIComponent(q)}`);
        if (disposed || find.hidden) return;
        const items = (payload?.items || []).filter((item) => item.symbol && !state.symbols.includes(item.symbol));
        hits.innerHTML = items.length
          ? items.map((item) => `<button type="button" class="tmk-hit" data-tmk-pick="${ctx.escape(item.symbol)}">
              <b>${ctx.escape(item.symbol)}</b><span>${ctx.escape(item.name || '')}</span>
              <em>${item.rank ? '#' + item.rank : ''}</em></button>`).join('')
          : `<p class="tmk-hint">没搜到「${ctx.escape(q)}」</p>`;
      } catch (error) {
        if (!disposed) hits.innerHTML = '<p class="tmk-hint">搜索失败，稍后重试</p>';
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

    chips.addEventListener('click', (event) => {
      if (event.target.closest('[data-tmk-add]')) { openFind(); return; }
      const chip = event.target.closest('[data-tmk-drop]');
      if (!chip) return;
      state.symbols = state.symbols.filter((symbol) => symbol !== chip.dataset.tmkDrop);
      renderChips();
      ctx.updateSettings({ symbols: state.symbols.join(',') });
      paint(state.payload || {});
    });
    find.addEventListener('click', (event) => {
      const hit = event.target.closest('[data-tmk-pick]');
      if (hit) addSymbol(hit.dataset.tmkPick);
    });
    query.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => search(query.value), 220);
    });
    query.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeFind(); });
    refresh.addEventListener('click', () => load());

    this._state = state;
    this._renderChips = renderChips;
    this._paint = paint;
    renderChips();
    load();
    feed.start();
    timer = setInterval(() => load(), refreshMs);
    this._cleanup = () => { disposed = true; clearInterval(timer); clearTimeout(searchTimer); feed.stop(); };
  },

  update(element, item) {
    const state = this._state;
    if (!state) return;
    state.symbols = normSymbols(item?.settings?.symbols);
    this._renderChips?.();
    this._paint?.(state.payload || {});
  },

  destroy() {
    this._cleanup?.();
  },
};
