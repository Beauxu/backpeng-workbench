/* 市场脉搏：BTC/ETH 报价 + 总市值/BTC 占比/恐贪 + 板块领涨领跌。 */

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
      <div class="tp-body" data-tp-body>
        <div class="tp-hero tp-skeleton"></div>
        <div class="tp-grid">${'<div class="tp-kpi tp-skeleton"></div>'.repeat(4)}</div>
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const settings = ctx.settings || {};
    const refreshMs = Math.max(30, Number(settings.refreshSec) || 90) * 1000;
    const body = element.querySelector('[data-tp-body]');
    const sub = element.querySelector('[data-tp-sub]');
    const refresh = element.querySelector('[data-tp-refresh]');
    let timer = null;
    let disposed = false;

    function paint(payload) {
      const slice = payload.pulse || {};
      const data = slice.data || {};
      if (!data.btc?.price) {
        body.innerHTML = `<p class="tp-empty">${slice.error ? '脉搏数据暂时拉不到，稍后自动重试。' : '暂无数据。'}</p>`;
        sub.textContent = slice.error ? '数据源异常' : '等待数据';
        return;
      }
      const btc = data.btc || {};
      const eth = data.eth || {};
      const fng = data.fng || {};
      const fngValue = Number(fng.value);
      const rotation = (payload.rotation?.data || []).filter((row) => row && Number.isFinite(Number(row.rs)));
      const top = rotation[0];
      const bottom = rotation[rotation.length - 1];

      body.innerHTML = `
        <div class="tp-hero">
          <div class="tp-hero-main">
            <span class="tp-coin">₿ BTC</span>
            <b class="tp-price">${price(btc.price)}</b>
            <div class="tp-hero-chg">${pct(btc.d1)}<small>24h</small>${pct(btc.h1)}<small>1h</small></div>
          </div>
          <div class="tp-eth"><span>ETH</span><b>${price(eth.price)}</b>${pct(eth.d1)}</div>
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

    refresh.addEventListener('click', () => load());
    load();
    timer = setInterval(() => load(), refreshMs);
    this._cleanup = () => { disposed = true; clearInterval(timer); };
  },

  destroy() {
    this._cleanup?.();
  },
};
