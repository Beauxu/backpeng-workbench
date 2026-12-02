/* 行情：自选币种网格 + 选中币种详情，底部保留大盘状态。 */

import { setNumber, seedNumber, createQuoteFeed, subscribeSnapshot } from '/modules/shared/trading-live.js?v=2.0.1';

const MAX_SYMBOLS = 20;
const FNG_CN = {
  'Extreme Fear': '极度恐惧', Fear: '恐惧', Neutral: '中性', Greed: '贪婪', 'Extreme Greed': '极度贪婪',
};

const fmtMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return n.toFixed(0);
};

const fmtPrice = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (n >= 100) return n.toFixed(2);
  if (n >= 1) return n.toFixed(3);
  if (n >= 0.01) return n.toFixed(4);
  return n.toPrecision(4);
};

const fmtPct = (value, digits = 2) => {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n > 0 ? '+' : ''}${n.toFixed(digits)}%`;
};

const fmtDom = (value) => {
  if (value === null || value === undefined || value === '') return '—';
  const n = Number(value);
  return Number.isFinite(n) ? `${n.toFixed(1)}%` : '—';
};

const tone = (el, value) => {
  if (!el) return;
  const n = Number(value);
  el.classList.toggle('is-up', n > 0.0001);
  el.classList.toggle('is-down', n < -0.0001);
};

const normSymbols = (value) => String(value || '')
  .split(',').map((s) => s.trim().toUpperCase()).filter(Boolean)
  .filter((s, i, arr) => arr.indexOf(s) === i).slice(0, MAX_SYMBOLS);

export default {
  id: 'trading-market',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('article');
    root.className = 'module-card tm-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">行情</h3>
          <p class="module-card-sub" data-tm-sub>正在读取…</p>
        </div>
        <div class="tm-actions">
          <button class="module-icon-button" type="button" data-tm-refresh title="刷新" aria-label="刷新">
            <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/></svg>
          </button>
        </div>
      </div>
      <div class="tm-watch">
        <span class="tm-watch-label">自选</span>
        <div class="tm-chips" data-tm-chips></div>
        <button type="button" class="tm-watch-add" data-tm-add>＋ 添加币种</button>
      </div>
      <div class="tm-find" data-tm-find hidden>
        <input type="search" data-tm-q placeholder="搜索币种，如 SOL / Solana" autocomplete="off" spellcheck="false">
        <div class="tm-hits" data-tm-hits></div>
      </div>
      <div class="tm-grid" data-tm-grid>
        ${Array.from({ length: 8 }, () => '<div class="tm-coin tm-skeleton"></div>').join('')}
      </div>
      <section class="tm-detail" data-tm-detail>
        <div class="tm-detail-main">
          <div class="tm-dhead"><b data-tm-dsym>—</b><span data-tm-dname></span><i data-tm-drank></i></div>
          <div class="tm-dprice"><b data-tm-dprice>—</b><em data-tm-dd1>—</em><small>24h</small></div>
        </div>
        <div class="tm-dstats">
          <div><span>1h</span><b data-tm-dh1>—</b></div>
          <div><span>7d</span><b data-tm-dd7>—</b></div>
          <div><span>市值</span><b data-tm-dcap>—</b></div>
          <div><span>24h 高</span><b data-tm-dhigh>—</b></div>
          <div><span>24h 低</span><b data-tm-dlow>—</b></div>
          <div><span>24h 额</span><b data-tm-dvol>—</b></div>
        </div>
      </section>
      <p class="tm-macro" data-tm-macro>
        <span>总市值 <b data-tm-cap>—</b> <i data-tm-capd1>—</i></span>
        <span>BTC 占比 <b data-tm-dom>—</b></span>
        <span>恐贪 <b data-tm-fng>—</b> <i data-tm-fngl>—</i></span>
        <span>领涨 <b data-tm-rs>—</b></span>
      </p>`;
    return root;
  },

  mount(element, ctx) {
    const state = {
      symbols: normSymbols(ctx.settings?.symbols),
      rows: new Map(),
      live: new Map(),
      meta: new Map(),
      view: [],
      selected: '',
      payload: null,
    };
    const refreshMs = Math.max(30, Number(ctx.settings?.refreshSec) || 60) * 1000;
    const showCount = Math.min(16, Math.max(6, Number(ctx.settings?.showCount) || 12));
    const grid = element.querySelector('[data-tm-grid]');
    const detail = element.querySelector('[data-tm-detail]');
    const macro = element.querySelector('[data-tm-macro]');
    const sub = element.querySelector('[data-tm-sub]');
    const refresh = element.querySelector('[data-tm-refresh]');
    const addBtn = element.querySelector('[data-tm-add]');
    const chips = element.querySelector('[data-tm-chips]');
    const find = element.querySelector('[data-tm-find]');
    const query = element.querySelector('[data-tm-q]');
    const hits = element.querySelector('[data-tm-hits]');
    let searchTimer = null;
    let disposed = false;

    const rowOf = (symbol) => {
      const base = state.rows.get(symbol) || {};
      const live = state.live.get(symbol);
      return live ? { ...base, ...live } : base;
    };

    const feed = createQuoteFeed({
      api: ctx.api,
      market: 'spot',
      getSymbols: () => state.view,
      onQuotes: (items) => {
        for (const item of items) {
          if (!item || item.error || !Number.isFinite(Number(item.price))) continue;
          state.live.set(item.symbol, item);
          const priceEl = grid.querySelector(`[data-tm-price="${item.symbol}"]`);
          if (priceEl) setNumber(priceEl, item.price, fmtPrice);
          const d1El = grid.querySelector(`[data-tm-d1="${item.symbol}"]`);
          if (d1El && Number.isFinite(Number(item.d1))) {
            setNumber(d1El, item.d1, fmtPct);
            tone(d1El, item.d1);
          }
          if (item.symbol === state.selected) paintDetail(false);
        }
        if (items.length) sub.dataset.live = '1';
      },
    });

    function viewSymbolsFor(rows) {
      if (!state.symbols.length) return rows.slice(0, showCount).map((row) => String(row.symbol).toUpperCase());
      const extra = rows.filter((row) => !state.symbols.includes(String(row.symbol).toUpperCase()))
        .slice(0, Math.max(0, showCount - state.symbols.length));
      return [...state.symbols, ...extra.map((row) => String(row.symbol).toUpperCase())];
    }

    function paintChips() {
      if (!chips) return;
      chips.innerHTML = state.symbols.length
        ? state.symbols.map((symbol) => `<span class="tm-chip${symbol === state.selected ? ' is-active' : ''}">
            <button type="button" data-tm-select="${ctx.escape(symbol)}">${ctx.escape(symbol)}</button>
            <button type="button" class="tm-chip-x" data-tm-drop="${ctx.escape(symbol)}" aria-label="移除 ${ctx.escape(symbol)}">×</button>
          </span>`).join('')
        : '<span class="tm-watch-empty">未添加，当前显示热门</span>';
    }

    function selectSymbol(symbol) {
      if (!symbol || symbol === state.selected) return;
      state.selected = symbol;
      for (const el of grid.querySelectorAll('[data-tm-coin]')) {
        el.classList.toggle('is-active', el.dataset.tmCoin === symbol);
      }
      paintChips();
      paintDetail(true);
    }

    function paintDetail(seed = true) {
      const symbol = state.selected;
      const row = rowOf(symbol);
      const priceEl = detail.querySelector('[data-tm-dprice]');
      const d1El = detail.querySelector('[data-tm-dd1]');
      if (seed) {
        seedNumber(priceEl, row.price, fmtPrice);
        seedNumber(d1El, row.d1, fmtPct);
      } else {
        setNumber(priceEl, row.price, fmtPrice);
        setNumber(d1El, row.d1, fmtPct);
      }
      tone(d1El, row.d1);
      detail.querySelector('[data-tm-dsym]').textContent = symbol || '—';
      detail.querySelector('[data-tm-dname]').textContent = row.name || state.meta.get(symbol) || '';
      detail.querySelector('[data-tm-drank]').textContent = row.rank ? `#${row.rank}` : '';
      detail.querySelector('[data-tm-dh1]').textContent = fmtPct(row.h1);
      tone(detail.querySelector('[data-tm-dh1]'), row.h1);
      detail.querySelector('[data-tm-dd7]').textContent = fmtPct(row.d7);
      tone(detail.querySelector('[data-tm-dd7]'), row.d7);
      detail.querySelector('[data-tm-dcap]').textContent = fmtMoney(row.cap);
      detail.querySelector('[data-tm-dhigh]').textContent = fmtPrice(row.high);
      detail.querySelector('[data-tm-dlow]').textContent = fmtPrice(row.low);
      detail.querySelector('[data-tm-dvol]').textContent = fmtMoney(row.volCcy);
    }

    function paintMacro(payload) {
      const data = payload.pulse?.data || {};
      const fng = data.fng || {};
      const rotation = (payload.rotation?.data || []).filter((row) => row && Number.isFinite(Number(row.rs)));
      const top = rotation[0];
      macro.querySelector('[data-tm-cap]').textContent = fmtMoney(data.total_cap);
      const capd1 = macro.querySelector('[data-tm-capd1]');
      capd1.textContent = fmtPct(data.total_d1);
      tone(capd1, data.total_d1);
      macro.querySelector('[data-tm-dom]').textContent = fmtDom(data.btc_dominance);
      macro.querySelector('[data-tm-fng]').textContent = Number.isFinite(Number(fng.value)) ? Math.round(fng.value) : '—';
      macro.querySelector('[data-tm-fngl]').textContent = FNG_CN[fng.label] || fng.label || '';
      macro.querySelector('[data-tm-rs]').textContent = top ? top.name : '—';
    }

    function paint(payload) {
      state.payload = payload;
      const slice = payload.market || {};
      const rows = (slice.data || []).filter((row) => row && Number.isFinite(Number(row.price)));
      state.rows = new Map(rows.map((row) => {
        const symbol = String(row.symbol).toUpperCase();
        return [symbol, { ...row, ...(state.live.get(symbol) || {}) }];
      }));
      state.view = viewSymbolsFor(rows);
      if (!state.view.length) {
        grid.innerHTML = `<p class="tm-empty">${slice.error ? '行情暂时拉不到，稍后自动重试。' : '暂无行情数据。'}</p>`;
        sub.textContent = slice.error ? '数据源异常' : '等待数据';
        return;
      }
      if (!state.view.includes(state.selected)) {
        state.selected = state.view.includes('BTC') ? 'BTC' : state.view[0];
      }
      paintChips();
      grid.innerHTML = state.view.map((symbol) => {
        const row = state.rows.get(symbol) || {};
        return `<button type="button" class="tm-coin${symbol === state.selected ? ' is-active' : ''}${row.price ? '' : ' is-missing'}" data-tm-coin="${ctx.escape(symbol)}">
          <span class="tm-coin-top"><b>${ctx.escape(symbol)}</b><i>${row.rank ? '#' + row.rank : ''}</i></span>
          <span class="tm-coin-name">${ctx.escape(row.name || state.meta.get(symbol) || (row.price ? '' : '实时报价'))}</span>
          <span class="tm-coin-bottom">
            <b class="tm-coin-price" data-tm-price="${ctx.escape(symbol)}">—</b>
            <em class="tm-coin-chg" data-tm-d1="${ctx.escape(symbol)}">—</em>
          </span>
        </button>`;
      }).join('');
      for (const symbol of state.view) {
        const row = state.rows.get(symbol);
        if (!row) continue;
        const price = grid.querySelector(`[data-tm-price="${symbol}"]`);
        const d1 = grid.querySelector(`[data-tm-d1="${symbol}"]`);
        seedNumber(price, row.price, fmtPrice);
        seedNumber(d1, row.d1, fmtPct);
        tone(d1, row.d1);
      }
      paintDetail(true);
      paintMacro(payload);
      const age = Number(slice.age);
      const stamp = Number.isFinite(age) ? (age < 60 ? `${age} 秒前` : `${Math.round(age / 60)} 分钟前`) : '刚刚';
      sub.textContent = `OKX 实时 · ${state.symbols.length ? state.symbols.length + ' 个自选' : '热门'} · 快照 ${stamp}`;
    }

    function closeFind() { find.hidden = true; hits.innerHTML = ''; query.value = ''; }
    function openFind() {
      find.hidden = false;
      hits.innerHTML = '<p class="tm-hint">输入币种代号或名称</p>';
      query.focus();
    }

    function renderHits(items, q, direct, failed) {
      const seen = new Set();
      const rows = [];
      for (const item of items) {
        const symbol = String(item.symbol || '').toUpperCase();
        if (!symbol || seen.has(symbol)) continue;
        seen.add(symbol);
        rows.push(`<button type="button" class="tm-hit" data-tm-pick="${ctx.escape(symbol)}" data-tm-name="${ctx.escape(item.name || '')}">
          <b>${ctx.escape(symbol)}</b><span>${ctx.escape(item.name || '')}</span>
          <em>${item.rank ? '#' + item.rank : (item.direct ? '直接报价' : '')}</em></button>`);
      }
      if (direct && !seen.has(direct)) {
        rows.push(`<button type="button" class="tm-hit" data-tm-pick="${ctx.escape(direct)}" data-tm-name="实时报价">
          <b>${ctx.escape(direct)}</b><span>直接添加该 USDT 交易对</span><em>直接报价</em></button>`);
      }
      hits.innerHTML = rows.length
        ? rows.join('')
        : `<p class="tm-hint">${failed ? '接口没响应，可直接输入币种代号再添加' : `没搜到「${ctx.escape(q)}」`}</p>`;
    }

    async function search(term) {
      const q = term.trim();
      if (!q) { hits.innerHTML = '<p class="tm-hint">输入币种代号或名称</p>'; return; }
      const needle = q.toLowerCase();
      const local = [...state.rows.values()].filter((row) => {
        const symbol = String(row.symbol || '').toLowerCase();
        const name = String(row.name || '').toLowerCase();
        return symbol.includes(needle) || name.includes(needle);
      }).slice(0, 8);
      const direct = /^[A-Za-z0-9]{2,15}$/.test(q) ? q.toUpperCase() : '';
      renderHits(local, q, direct, false);
      try {
        const payload = await ctx.api(`/api/trading/search?q=${encodeURIComponent(q)}`);
        if (disposed || find.hidden) return;
        const merged = [...local];
        for (const item of payload?.items || []) merged.push(item);
        renderHits(merged, q, direct, false);
      } catch (error) {
        if (!disposed && !local.length) renderHits([], q, direct, true);
      }
    }

    function addSymbol(symbol, name = '') {
      const upper = String(symbol || '').toUpperCase();
      if (!upper) { closeFind(); return; }
      if (name) state.meta.set(upper, name);
      if (!state.symbols.includes(upper)) {
        if (state.symbols.length >= MAX_SYMBOLS) {
          ctx.toast?.(`最多关注 ${MAX_SYMBOLS} 个币种`);
          closeFind();
          return;
        }
        state.symbols.push(upper);
        ctx.updateSettings({ symbols: state.symbols.join(',') });
      }
      state.selected = upper;
      closeFind();
      paint(state.payload || {});
    }

    function dropSymbol(symbol) {
      const upper = String(symbol || '').toUpperCase();
      if (!upper) return;
      state.symbols = state.symbols.filter((item) => item !== upper);
      ctx.updateSettings({ symbols: state.symbols.join(',') });
      if (state.selected === upper) state.selected = '';
      paint(state.payload || {});
    }

    const snap = subscribeSnapshot({
      api: ctx.api,
      interval: refreshMs,
      onData: (payload) => { if (!disposed) paint(payload || {}); },
      onError: () => { if (!disposed) sub.textContent = '刷新失败，稍后重试'; },
    });

    function reload() {
      if (disposed) return;
      refresh.classList.add('is-busy');
      Promise.resolve(snap.refresh()).finally(() => {
        if (!disposed) refresh.classList.remove('is-busy');
      });
    }

    grid.addEventListener('click', (event) => {
      const coin = event.target.closest('[data-tm-coin]');
      if (coin) selectSymbol(coin.dataset.tmCoin);
    });
    chips.addEventListener('click', (event) => {
      const drop = event.target.closest('[data-tm-drop]');
      if (drop) { dropSymbol(drop.dataset.tmDrop); return; }
      const pick = event.target.closest('[data-tm-select]');
      if (pick) selectSymbol(pick.dataset.tmSelect);
    });
    addBtn.addEventListener('click', openFind);
    find.addEventListener('click', (event) => {
      const hit = event.target.closest('[data-tm-pick]');
      if (hit) addSymbol(hit.dataset.tmPick, hit.dataset.tmName || '');
    });
    query.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => search(query.value), 220);
    });
    query.addEventListener('keydown', (event) => { if (event.key === 'Escape') closeFind(); });
    refresh.addEventListener('click', reload);

    this._state = state;
    this._paint = paint;
    snap.start();
    feed.start();
    this._cleanup = () => { disposed = true; clearTimeout(searchTimer); feed.stop(); snap.stop(); };
  },

  update(element, item) {
    const state = this._state;
    if (!state) return;
    state.symbols = normSymbols(item?.settings?.symbols);
    this._paint?.(state.payload || {});
  },

  destroy() {
    this._cleanup?.();
  },
};
