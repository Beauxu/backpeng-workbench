/* 行情：CoinPaprika 主流币现货。价格、1h、24h 三列，刷新间隔可配。 */

const fmtPrice = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 0 });
  if (n >= 100) return n.toFixed(2);
  if (n >= 1) return n.toFixed(3);
  if (n >= 0.01) return n.toFixed(4);
  return n.toPrecision(4);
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
      <div class="tmk-head-row"><span>币种</span><span>价格</span><span>1h</span><span>24h</span></div>
      <div class="tmk-list" data-tmk-list>
        ${Array.from({ length: 6 }, () => '<div class="tmk-skeleton"></div>').join('')}
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const settings = ctx.settings || {};
    const refreshMs = Math.max(30, Number(settings.refreshSec) || 60) * 1000;
    const showCount = Math.min(10, Math.max(5, Number(settings.showCount) || 8));
    const list = element.querySelector('[data-tmk-list]');
    const sub = element.querySelector('[data-tmk-sub]');
    const refresh = element.querySelector('[data-tmk-refresh]');
    let timer = null;
    let disposed = false;

    const pct = (value) => {
      const n = Number(value);
      if (!Number.isFinite(n)) return '<span class="tmk-pct">—</span>';
      const tone = n > 0.0001 ? ' is-up' : n < -0.0001 ? ' is-down' : '';
      return `<span class="tmk-pct${tone}">${n > 0 ? '+' : ''}${n.toFixed(2)}%</span>`;
    };

    function paint(payload) {
      const slice = payload.market || {};
      const rows = (slice.data || []).filter((row) => row && Number.isFinite(Number(row.price))).slice(0, showCount);
      if (!rows.length) {
        list.innerHTML = `<p class="tmk-empty">${slice.error ? '行情暂时拉不到，稍后自动重试。' : '暂无行情数据。'}</p>`;
        sub.textContent = slice.error ? '数据源异常' : '等待数据';
        return;
      }
      list.innerHTML = rows.map((row) => `
        <div class="tmk-row">
          <span class="tmk-sym"><b>${ctx.escape(row.symbol)}</b><i>${ctx.escape(row.name || '')}</i></span>
          <span class="tmk-price">${fmtPrice(row.price)}</span>
          ${pct(row.h1)}
          ${pct(row.d1)}
        </div>`).join('');
      const age = Number(slice.age);
      const stamp = Number.isFinite(age) ? (age < 60 ? `${age} 秒前` : `${Math.round(age / 60)} 分钟前`) : '刚刚';
      sub.textContent = `CoinPaprika · 更新于 ${stamp}${slice.stale ? ' · 数据可能滞后' : ''}`;
    }

    async function load(force = false) {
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

    refresh.addEventListener('click', () => load(true));
    load();
    timer = setInterval(() => load(), refreshMs);
    this._cleanup = () => { disposed = true; clearInterval(timer); };
  },

  destroy() {
    this._cleanup?.();
  },
};
