/* 市场脉搏：可自选主标的报价 + 总市值/BTC 占比/恐贪 + 板块轮动。 */

const FNG_CN = {
  'Extreme Fear': '极度恐惧', Fear: '恐惧', Neutral: '中性', Greed: '贪婪', 'Extreme Greed': '极度贪婪',
};

const money = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(0)}M`;
  return n.toFixed(0);
};

const price = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n >= 1000 ? n.toLocaleString('en-US', { maximumFractionDigits: 0 }) : n.toFixed(2);
};

const pct = (value, digits = 2) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '<span class="tp-num">—</span>';
  const tone = n > 0.0001 ? ' is-up' : n < -0.0001 ? ' is-down' : '';
  return `<span class="tp-num${tone}">${n > 0 ? '+' : ''}${n.toFixed(digits)}%</span>`;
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
    const state = { symbol: normSymbol(ctx.settings?.symbol), payload: null };
    const refreshMs = Math.max(30, Number(ctx.settings?.refreshSec) || 90) * 1000;
    const body = element.querySelector('[data-tp-body]');
    const sub = element.querySelector('[data-tp-sub]');
    const refresh = element.querySelector('[data-tp-refresh]');
    const find = element.querySelector('[data-tp-find]');
    const query = element.querySelector('[data-tp-q]');
    const hits = element.querySelector('[data-tp-hits]');
    let timer = null;
    let searchTimer = null;
    let disposed = false;

    function heroRow(payload) {
      const rows = payload.market?.data || [];
      const bySymbol = new Map(rows.map((row) => [String(row.symbol).toUpperCase(), row]));
      const hit = bySymbol.get(state.symbol);
      if (hit) return hit;
      if (state.symbol === 'BTC') return payload.pulse?.data?.btc || {};
      return {};
    }

    function closeFind() { find.hidden = true; hits.innerHTML = ''; query.value = ''; }
    function openFind() {
      find.hidden = false;
      hits.innerHTML = '<p class="tp-hint">输入币种代号或名称</p>';
      query.focus();
    }

    function paint(payload) {
      state.payload = payload;
      const slice = payload.pulse || {};
      const data = slice.data || {};
      const hero = heroRow(payload);
      if (!Number.isFinite(Number(hero.price))) {
        body.innerHTML = `<p class="tp-empty">${slice.error ? '脉搏数据暂时拉不到，稍后自动重试。' : '暂无数据。'}</p>`;
        sub.textContent = slice.error ? '数据源异常' : '等待数据';
        return;
      }
      const rows = payload.market?.data || [];
      const bySymbol = new Map(rows.map((row) => [String(row.symbol).toUpperCase(), row]));
      const secondSymbol = state.symbol === 'ETH' ? 'BTC' : 'ETH';
      const second = bySymbol.get(secondSymbol) || (secondSymbol === 'BTC' ? data.btc : data.eth) || {};
      const fng = data.fng || {};
      const fngValue = Number(fng.value);
      const rotation = (payload.rotation?.data || []).filter((row) => row && Number.isFinite(Number(row.rs)));
      const top = rotation[0];
      const bottom = rotation[rotation.length - 1];

      body.innerHTML = `
        <div class="tp-hero">
          <div class="tp-hero-main">
            <button type="button" class="tp-coin-switch" data-tp-pick title="切换主标的">${ctx.escape(state.symbol)} ▾</button>
            <b class="tp-price">${price(hero.price)}</b>
            <div class="tp-hero-chg">${pct(hero.d1)}<small>24h</small>${pct(hero.h1)}<small>1h</small></div>
          </div>
          <div class="tp-eth"><span>${secondSymbol}</span><b>${price(second.price)}</b>${pct(second.d1)}</div>
        </div>
        <div class="tp-grid">
          <div class="tp-kpi"><span>总市值</span><b>${money(data.total_cap)}</b>${pct(data.total_d1)}</div>
          <div class="tp-kpi"><span>BTC 占比</span><b>${Number.isFinite(Number(data.btc_dominance)) ? Number(data.btc_dominance).toFixed(1) + '%' : '—'}</b></div>
          <div class="tp-kpi"><span>加密恐贪</span><b>${Number.isFinite(fngValue) ? fngValue : '—'}</b><em>${ctx.escape(FNG_CN[fng.label] || fng.label || '—')}</em></div>
          <div class="tp-kpi"><span>板块领涨</span><b>${top ? ctx.escape(top.name) : '—'}</b><em>${top ? 'RS ' + Number(top.rs).toFixed(0) : '—'}</em></div>
        </div>
        ${top && bottom && top.name !== bottom.name ? `<div class="tp-foot">领涨 <b>${ctx.escape(top.name)}</b> · 领跌 <b>${ctx.escape(bottom.name)}</b></div>` : ''}`;

      const age = Number(slice.age);
      const stamp = Number.isFinite(age) ? (age < 60 ? `${age} 秒前` : `${Math.round(age / 60)} 分钟前`) : '刚刚';
      sub.textContent = `更新于 ${stamp}${slice.stale ? ' · 数据可能滞后' : ''}`;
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
      paint(state.payload || {});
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
    this._paint = paint;
    load();
    timer = setInterval(() => load(), refreshMs);
    this._cleanup = () => { disposed = true; clearInterval(timer); clearTimeout(searchTimer); };
  },

  update(element, item) {
    const state = this._state;
    if (!state) return;
    state.symbol = normSymbol(item?.settings?.symbol);
    this._paint?.(state.payload || {});
  },

  destroy() {
    this._cleanup?.();
  },
};
