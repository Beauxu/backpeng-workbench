/* 合约：OKX 永续异动（急涨急跌/放量/资金费率/OI），附多空比与 1 小时爆仓。 */

const money = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `${(n / 1e3).toFixed(0)}K`;
  return n.toFixed(0);
};

const pct = (value, digits = 2) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '<span class="tct-num">—</span>';
  const tone = n > 0.0001 ? ' is-up' : n < -0.0001 ? ' is-down' : '';
  return `<span class="tct-num${tone}">${n > 0 ? '+' : ''}${n.toFixed(digits)}%</span>`;
};

export default {
  id: 'trading-contracts',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('article');
    root.className = 'module-card tct-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">合约</h3>
          <p class="module-card-sub" data-tct-sub>OKX 永续 · 正在读取…</p>
        </div>
        <button class="module-icon-button" type="button" data-tct-refresh title="刷新" aria-label="刷新">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/></svg>
        </button>
      </div>
      <div class="tct-list" data-tct-list>
        ${Array.from({ length: 4 }, () => '<div class="tct-skeleton"></div>').join('')}
      </div>
      <div class="tct-foot" data-tct-foot></div>`;
    return root;
  },

  mount(element, ctx) {
    const settings = ctx.settings || {};
    const refreshMs = Math.max(30, Number(settings.refreshSec) || 90) * 1000;
    const showCount = Math.min(8, Math.max(3, Number(settings.showCount) || 5));
    const list = element.querySelector('[data-tct-list]');
    const foot = element.querySelector('[data-tct-foot]');
    const sub = element.querySelector('[data-tct-sub]');
    const refresh = element.querySelector('[data-tct-refresh]');
    let timer = null;
    let disposed = false;

    function paint(payload) {
      const slice = payload.contracts || {};
      const data = slice.data || {};
      const rows = (data.rows || []).slice(0, showCount);
      if (!rows.length) {
        list.innerHTML = `<p class="tct-empty">${slice.error ? '合约数据暂时拉不到，稍后自动重试。' : '暂时没有明显异动。'}</p>`;
      } else {
        list.innerHTML = rows.map((row) => {
          const tags = (row.tags || []).slice(0, 3);
          return `<div class="tct-row">
            <div class="tct-line">
              <span class="tct-sym">${ctx.escape(row.symbol)}</span>
              <span class="tct-score">${Number(row.score) || 0}</span>
              ${pct(row.h1)}
            </div>
            <div class="tct-meta">
              <span>资金费 ${Number.isFinite(Number(row.funding)) ? Number(row.funding).toFixed(3) + '%' : '—'}</span>
              <span>OI 1h ${Number.isFinite(Number(row.oi1h)) ? (Number(row.oi1h) > 0 ? '+' : '') + Number(row.oi1h).toFixed(1) + '%' : '—'}</span>
              <span>24h ${Number.isFinite(Number(row.d1)) ? (Number(row.d1) > 0 ? '+' : '') + Number(row.d1).toFixed(1) + '%' : '—'}</span>
            </div>
            ${tags.length ? `<div class="tct-tags">${tags.map((tag) => `<i>${ctx.escape(tag)}</i>`).join('')}</div>` : ''}
          </div>`;
        }).join('');
      }

      const longshort = data.longshort || {};
      const liq = data.liquidation || {};
      const lsHtml = ['BTC', 'ETH'].map((ccy) => {
        const item = longshort[ccy];
        if (!item) return '';
        const longPct = Math.max(0, Math.min(100, Number(item.longPct) || 50));
        return `<div class="tct-ls"><span>${ccy} 多空比 ${Number(item.ratio).toFixed(2)}</span>
          <div class="tct-bar"><i class="is-long" style="width:${longPct}%"></i></div>
          <small>多 ${longPct.toFixed(0)}% / 空 ${(100 - longPct).toFixed(0)}%</small></div>`;
      }).join('');
      foot.innerHTML = `${lsHtml}
        <div class="tct-liq"><span>近 1h 爆仓</span><b class="is-down">多 ${money(liq.long)}</b><b class="is-up">空 ${money(liq.short)}</b></div>`;

      const age = Number(slice.age);
      const stamp = Number.isFinite(age) ? (age < 60 ? `${age} 秒前` : `${Math.round(age / 60)} 分钟前`) : '刚刚';
      sub.textContent = `OKX 永续 · 更新于 ${stamp}${slice.stale ? ' · 数据可能滞后' : ''}`;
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
