/* 行情：CoinPaprika 现货。可自选关注币种（搜索添加、点 × 移除）。 */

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
    const state = { symbols: normSymbols(ctx.settings?.symbols), payload: null };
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

    const pct = (value) => {
      const n = Number(value);
      if (!Number.isFinite(n)) return '<span class="tmk-pct">—</span>';
      const tone = n > 0.0001 ? ' is-up' : n < -0.0001 ? ' is-down' : '';
      return `<span class="tmk-pct${tone}">${n > 0 ? '+' : ''}${n.toFixed(2)}%</span>`;
    };

    function renderChips() {
      const listHtml = state.symbols.map((symbol) => `
        <button type="button" class="tmk-chip" data-tmk-drop="${ctx.escape(symbol)}" title="移出关注">
          <b>${ctx.escape(symbol)}</b><i>×</i>
        </button>`).join('');
      chips.innerHTML = `${listHtml}<button type="button" class="tmk-chip tmk-chip-add" data-tmk-add>＋ 添加</button>`;
      chips.hidden = false;
    }

    function rowHtml(symbol, row) {
      if (!row) {
        return `<div class="tmk-row is-missing">
          <span class="tmk-sym"><b>${ctx.escape(symbol)}</b><i>暂无报价</i></span>
          <span class="tmk-price">—</span><span class="tmk-pct">—</span><span class="tmk-pct">—</span>
        </div>`;
      }
      return `<div class="tmk-row">
          <span class="tmk-sym"><b>${ctx.escape(row.symbol)}</b><i>${ctx.escape(row.name || '')}</i></span>
          <span class="tmk-price">${fmtPrice(row.price)}</span>
          ${pct(row.h1)}
          ${pct(row.d1)}
        </div>`;
    }

    function paint(payload) {
      state.payload = payload;
      const slice = payload.market || {};
      const rows = (slice.data || []).filter((row) => row && Number.isFinite(Number(row.price)));
      const bySymbol = new Map(rows.map((row) => [String(row.symbol).toUpperCase(), row]));
      let view;
      if (state.symbols.length) {
        // 自选在前；不够一屏时用热门币补满，避免大片留白
        const extra = rows.filter((row) => !state.symbols.includes(String(row.symbol).toUpperCase()))
          .slice(0, Math.max(0, showCount - state.symbols.length));
        view = state.symbols.map((symbol) => rowHtml(symbol, bySymbol.get(symbol))).join('')
          + extra.map((row) => rowHtml(row.symbol, row)).join('');
      } else {
        view = rows.slice(0, showCount).map((row) => rowHtml(row.symbol, row)).join('');
      }
      if (!view) {
        list.innerHTML = `<p class="tmk-empty">${slice.error ? '行情暂时拉不到，稍后自动重试。' : '暂无行情数据。'}</p>`;
        sub.textContent = slice.error ? '数据源异常' : '等待数据';
        return;
      }
      list.innerHTML = view;
      const age = Number(slice.age);
      const stamp = Number.isFinite(age) ? (age < 60 ? `${age} 秒前` : `${Math.round(age / 60)} 分钟前`) : '刚刚';
      sub.textContent = `CoinPaprika · ${state.symbols.length ? state.symbols.length + ' 个自选' : '热门'} · 更新于 ${stamp}${slice.stale ? ' · 数据可能滞后' : ''}`;
    }

    function closeFind() {
      find.hidden = true;
      hits.innerHTML = '';
      query.value = '';
    }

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
    query.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') closeFind();
    });
    refresh.addEventListener('click', () => load());

    this._state = state;
    this._renderChips = renderChips;
    this._paint = paint;
    renderChips();
    load();
    timer = setInterval(() => load(), refreshMs);
    this._cleanup = () => { disposed = true; clearInterval(timer); clearTimeout(searchTimer); };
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
