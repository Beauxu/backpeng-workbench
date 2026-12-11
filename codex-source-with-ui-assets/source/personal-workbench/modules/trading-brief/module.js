/* 交易概览：BTC/ETH、总市值、占比、恐贪、领涨板块，一张卡。 */

import { setNumber, seedNumber, createQuoteFeed, subscribeSnapshot } from '/modules/shared/trading-live.js?v=2.0.2';

const FNG_CN = {
  'Extreme Fear': '极度恐惧', Fear: '恐惧', Neutral: '中性', Greed: '贪婪', 'Extreme Greed': '极度贪婪',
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

const fmtMoney = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1e12) return `${(n / 1e12).toFixed(2)}T`;
  if (n >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(0)}M`;
  return n.toFixed(0);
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

const coinRow = (payload, symbol) => {
  const rows = payload.market?.data || [];
  return rows.find((row) => String(row.symbol).toUpperCase() === symbol) || {};
};

export default {
  id: 'trading-brief',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('article');
    root.className = 'module-card tb-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">交易概览</h3>
          <p class="module-card-sub" data-tb-sub>正在汇总…</p>
        </div>
        <button class="module-icon-button" type="button" data-tb-refresh title="刷新" aria-label="刷新">
          <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/></svg>
        </button>
      </div>
      <div class="tb-grid" data-tb-grid>
        <div class="tb-tile tb-skeleton"></div>
        <div class="tb-tile tb-skeleton"></div>
        <div class="tb-tile tb-skeleton"></div>
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const settings = ctx.settings || {};
    const refreshMs = Math.max(30, Number(settings.refreshSec) || 60) * 1000;
    const grid = element.querySelector('[data-tb-grid]');
    const sub = element.querySelector('[data-tb-sub]');
    const refresh = element.querySelector('[data-tb-refresh]');
    let built = false;
    let disposed = false;
    let latest = {};
    const live = new Map();

    function values(payload) {
      const pulse = payload.pulse?.data || {};
      const rotation = (payload.rotation?.data || []).filter((row) => row && Number.isFinite(Number(row.rs)));
      return {
        btc: { ...coinRow(payload, 'BTC'), ...(live.get('BTC') || {}) },
        eth: { ...coinRow(payload, 'ETH'), ...(live.get('ETH') || {}) },
        pulse,
        fng: pulse.fng || {},
        top: rotation[0],
      };
    }

    function stampLine() {
      const age = Number(latest.market?.age);
      const stamp = Number.isFinite(age) ? (age < 60 ? `${age} 秒前` : `${Math.round(age / 60)} 分钟前`) : '刚刚';
      sub.textContent = live.size ? `BTC/ETH 实时 · 大盘 ${stamp}` : `BTC/ETH 连接中 · 大盘 ${stamp}`;
    }

    function paintQuotes(items) {
      let changed = false;
      for (const item of items || []) {
        const symbol = String(item?.symbol || '').toUpperCase();
        if (symbol !== 'BTC' && symbol !== 'ETH') continue;
        if (!Number.isFinite(Number(item.price))) continue;
        live.set(symbol, item);
        changed = true;
        if (!built) continue;
        const key = symbol.toLowerCase();
        const priceEl = grid.querySelector(`[data-tb-${key}-price]`);
        const d1El = grid.querySelector(`[data-tb-${key}-d1]`);
        setNumber(priceEl, item.price, fmtPrice);
        if (Number.isFinite(Number(item.d1))) {
          setNumber(d1El, item.d1, fmtPct);
          tone(d1El, item.d1);
        }
      }
      if (changed) stampLine();
    }

    function build(payload) {
      const { btc, eth, pulse, fng } = values(payload);
      grid.innerHTML = `
        <div class="tb-tile tb-btc">
          <span>BTC</span>
          <b data-tb-btc-price>—</b>
          <em><i data-tb-btc-d1>—</i> 24h</em>
        </div>
        <div class="tb-tile tb-eth">
          <span>ETH</span>
          <b data-tb-eth-price>—</b>
          <em><i data-tb-eth-d1>—</i> 24h</em>
        </div>
        <div class="tb-tile">
          <span>总市值</span>
          <b data-tb-cap>—</b>
          <em data-tb-cap-d1>—</em>
        </div>
        <div class="tb-tile">
          <span>BTC 占比</span>
          <b data-tb-dom>—</b>
          <em>市值权重</em>
        </div>
        <div class="tb-tile">
          <span>加密恐贪</span>
          <b data-tb-fng>—</b>
          <em data-tb-fng-label>—</em>
        </div>
        <div class="tb-tile">
          <span>板块领涨</span>
          <b data-tb-rs>—</b>
          <em data-tb-rs-note>—</em>
        </div>`;
      seedNumber(grid.querySelector('[data-tb-btc-price]'), btc.price, fmtPrice);
      seedNumber(grid.querySelector('[data-tb-btc-d1]'), btc.d1, fmtPct);
      seedNumber(grid.querySelector('[data-tb-eth-price]'), eth.price, fmtPrice);
      seedNumber(grid.querySelector('[data-tb-eth-d1]'), eth.d1, fmtPct);
      tone(grid.querySelector('[data-tb-btc-d1]'), btc.d1);
      tone(grid.querySelector('[data-tb-eth-d1]'), eth.d1);
      seedNumber(grid.querySelector('[data-tb-cap]'), pulse.total_cap, fmtMoney);
      seedNumber(grid.querySelector('[data-tb-cap-d1]'), pulse.total_d1, fmtPct);
      seedNumber(grid.querySelector('[data-tb-dom]'), pulse.btc_dominance, fmtDom);
      seedNumber(grid.querySelector('[data-tb-fng]'), fng.value, (n) => String(Math.round(n)));
      grid.querySelector('[data-tb-fng-label]').textContent = FNG_CN[fng.label] || fng.label || '—';
      built = true;
      paintText(payload);
    }

    function paintText(payload) {
      const { top } = values(payload);
      grid.querySelector('[data-tb-rs]').textContent = top ? top.name : '—';
      grid.querySelector('[data-tb-rs-note]').textContent = top ? `RS ${Number(top.rs).toFixed(0)}` : '—';
    }

    function updateValues(payload) {
      const { btc, eth, pulse, fng } = values(payload);
      setNumber(grid.querySelector('[data-tb-btc-price]'), btc.price, fmtPrice);
      setNumber(grid.querySelector('[data-tb-btc-d1]'), btc.d1, fmtPct);
      tone(grid.querySelector('[data-tb-btc-d1]'), btc.d1);
      setNumber(grid.querySelector('[data-tb-eth-price]'), eth.price, fmtPrice);
      setNumber(grid.querySelector('[data-tb-eth-d1]'), eth.d1, fmtPct);
      tone(grid.querySelector('[data-tb-eth-d1]'), eth.d1);
      setNumber(grid.querySelector('[data-tb-cap]'), pulse.total_cap, fmtMoney);
      setNumber(grid.querySelector('[data-tb-cap-d1]'), pulse.total_d1, fmtPct);
      tone(grid.querySelector('[data-tb-cap-d1]'), pulse.total_d1);
      setNumber(grid.querySelector('[data-tb-dom]'), pulse.btc_dominance, fmtDom);
      setNumber(grid.querySelector('[data-tb-fng]'), fng.value, (n) => String(Math.round(n)));
      grid.querySelector('[data-tb-fng-label]').textContent = FNG_CN[fng.label] || fng.label || '—';
      paintText(payload);
    }

    function paint(payload) {
      latest = payload || {};
      if (!built) build(latest);
      else updateValues(latest);
      stampLine();
    }

    const feed = createQuoteFeed({
      api: ctx.api,
      market: 'spot',
      getSymbols: () => ['BTC', 'ETH'],
      onQuotes: (items) => { if (!disposed) paintQuotes(items); },
    });

    const snap = subscribeSnapshot({
      api: ctx.api,
      interval: refreshMs,
      onData: (payload) => { if (!disposed) paint(payload || {}); },
      onError: () => { if (!disposed) sub.textContent = live.size ? 'BTC/ETH 实时 · 大盘刷新失败' : '刷新失败，稍后重试'; },
    });

    function reload() {
      if (disposed) return;
      refresh.classList.add('is-busy');
      Promise.allSettled([snap.refresh(), feed.refresh()]).finally(() => {
        if (!disposed) refresh.classList.remove('is-busy');
      });
    }

    refresh.addEventListener('click', reload);
    this._paint = paint;
    snap.start();
    feed.start();
    this._cleanup = () => { disposed = true; feed.stop(); snap.stop(); };
  },

  destroy() {
    this._cleanup?.();
  },
};
