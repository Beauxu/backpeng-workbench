/* 期权策略模拟器：Deribit 公共行情 + 到期盈亏沙盘。
 *
 * 设计原则：
 * - 中文优先：所有按钮、提示、单位说明都用中文，英文只保留合约代码。
 * - 先看图，再看数：每条腿加入后立即重画；USD / 币本位两种口径可切换。
 * - 不接账户、不下单：只读 Deribit 公共行情，策略只存在当前模块实例里。
 */

const EPS = 1e-9;
const META = {
  BTC: { label: '比特币', unit: 'BTC', index: 'btc_usd', step: 0.1, defaultQty: 0.1, decimals: 6 },
  ETH: { label: '以太坊', unit: 'ETH', index: 'eth_usd', step: 1, defaultQty: 1, decimals: 4 },
};
const COACH = {
  bull: {
    preset: 'bull_call',
    title: '温和看涨：牛市价差',
    badge: '风险有限',
    text: '买一张平值看涨，再卖一张更高行权价的看涨。比单买 Call 便宜，最大亏损封顶；代价是上方盈利也封顶。适合第一次做期权。',
  },
  bear: {
    preset: 'bear_put',
    title: '温和看跌：熊市价差',
    badge: '风险有限',
    text: '买一张平值看跌，再卖一张更低行权价的看跌。下跌时赚钱，最大亏损封顶；比单买 Put 便宜，但下方盈利也封顶。',
  },
  range: {
    preset: 'iron_condor',
    title: '震荡收租：铁鹰',
    badge: '收权利金',
    text: '在现价上方卖看涨、下方卖看跌，两边各买一张更远的期权做保护。价格留在区间内就赚权利金，最大亏损封顶；适合判断“不会大涨大跌”。',
  },
};

const PRESETS = [
  { key: 'long_call', label: '买看涨', hint: '看涨，亏损有限、上行无限' },
  { key: 'long_put', label: '买看跌', hint: '看跌，亏损有限、下行有上限' },
  { key: 'short_call', label: '卖看涨', hint: '收权利金，上行风险无限' },
  { key: 'short_put', label: '卖看跌', hint: '收权利金，最大亏损有限但可能很大' },
  { key: 'bull_call', label: '牛市价差', hint: '买低行权价看涨 + 卖高行权价看涨' },
  { key: 'bear_put', label: '熊市价差', hint: '买高行权价看跌 + 卖低行权价看跌' },
  { key: 'straddle', label: '跨式', hint: '同价买看涨 + 买看跌，押大波动' },
  { key: 'strangle', label: '宽跨式', hint: '买虚值看涨 + 买虚值看跌，成本更低' },
  { key: 'iron_condor', label: '铁鹰', hint: '押价格落在区间内；两翼保护，最大亏损封顶' },
  { key: 'ratio_call', label: '1:2 看涨比例', hint: '买 1 份平值看涨，卖 2 份更高行权价看涨' },
];

const fmtInt = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n).toLocaleString('zh-CN') : '—';
};
const fmtNum = (value, dp = 2) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('zh-CN', { minimumFractionDigits: dp, maximumFractionDigits: dp });
};
const fmtPrice = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? `$${fmtInt(n)}` : '—';
};
const fmtUsd = (value, signed = false) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return signed && n > 0 ? '无限' : '—';
  const sign = signed && n > 0 ? '+' : '';
  return `${sign}$${fmtNum(n, Math.abs(n) >= 100 ? 0 : 2)}`;
};
const fmtCoin = (value, unit = 'BTC') => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return `${n.toLocaleString('zh-CN', { maximumFractionDigits: 8, minimumFractionDigits: 0 })} ${unit}`;
};
const fmtAxisUsd = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 100000000) return `${n < 0 ? '-' : ''}$${Math.abs(n / 100000000).toFixed(1)}亿`;
  if (Math.abs(n) >= 10000) return `${n < 0 ? '-' : ''}$${Math.abs(n / 10000).toFixed(1)}万`;
  if (Math.abs(n) >= 1000) return `${n < 0 ? '-' : ''}$${Math.abs(n / 1000).toFixed(1)}k`;
  return `${n < 0 ? '-' : ''}$${Math.abs(n).toFixed(0)}`;
};
const fmtAxisCoin = (value, unit = 'BTC') => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (Math.abs(n) >= 1000) return `${n.toFixed(1)}`;
  if (Math.abs(n) >= 1) return `${n.toFixed(2)}`;
  if (Math.abs(n) >= 0.01) return `${n.toFixed(4)}`;
  return `${n.toFixed(6)}`;
};
const fmtPct = (value) => {
  const n = Number(value);
  return Number.isFinite(n) ? `${n.toFixed(1)}%` : '—';
};
const fmtStrike = (value) => fmtInt(value);
const fmtTime = (epochSeconds) => {
  const date = new Date(Number(epochSeconds) * 1000);
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleTimeString('zh-CN', { hour12: false, timeZone: 'Asia/Shanghai' });
};
const fmtDate = (epochMs) => {
  const date = new Date(Number(epochMs));
  if (Number.isNaN(date.getTime())) return '—';
  return date.toLocaleDateString('zh-CN', { month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai' });
};
const dayText = (days) => {
  const n = Number(days);
  if (!Number.isFinite(n)) return '—';
  return n < 1 ? '不足 1 天' : `剩 ${Math.ceil(n)} 天`;
};
const uid = () => {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `leg-${Date.now()}-${Math.random().toString(16).slice(2)}`;
};

const intrinsicUsd = (leg, price) => {
  const strike = Number(leg.strike) || 0;
  return leg.type === 'call' ? Math.max(price - strike, 0) : Math.max(strike - price, 0);
};

/* 单条腿在到期价 price 的盈亏。
 * basis='usd'：权利金按开仓时指数价固定成美元，便于横向比较收益比例。
 * basis='coin'：按 Deribit 币本位口径，盈亏以结算币计（再看币价）。
 */
export function payoffAt(legs, price, basis = 'usd') {
  const raw = Number(price);
  const S = Number.isFinite(raw) && raw > 0 ? raw : (basis === 'coin' ? 1e-9 : 0);
  return (legs || []).reduce((sum, leg) => {
    const qty = Number(leg.qty) || 0;
    if (!qty) return sum;
    const entry = Number(leg.entry) || 0;
    const entryUsd = Number.isFinite(Number(leg.entryUsd))
      ? Number(leg.entryUsd)
      : entry * (Number(leg.entrySpot) || 0);
    const intrinsic = intrinsicUsd(leg, S);
    if (basis === 'coin') return sum + qty * (intrinsic / S - entry);
    return sum + qty * (intrinsic - entryUsd);
  }, 0);
}

export function netPremium(legs, basis = 'usd') {
  return (legs || []).reduce((sum, leg) => {
    const qty = Number(leg.qty) || 0;
    if (!qty) return sum;
    if (basis === 'coin') return sum + qty * (Number(leg.entry) || 0);
    const entryUsd = Number.isFinite(Number(leg.entryUsd))
      ? Number(leg.entryUsd)
      : (Number(leg.entry) || 0) * (Number(leg.entrySpot) || 0);
    return sum + qty * entryUsd;
  }, 0);
}

function breakevensFor(legs, low, high, basis) {
  const found = [];
  const steps = 1600;
  let prevPrice = low;
  let prevValue = payoffAt(legs, prevPrice, basis);
  const add = (price) => {
    if (!Number.isFinite(price) || price < low - EPS || price > high + EPS) return;
    if (found.some((item) => Math.abs(item - price) < Math.max(0.5, high * 1e-6))) return;
    found.push(price);
  };
  if (Number.isFinite(prevValue) && Math.abs(prevValue) < 1e-7) add(prevPrice);
  for (let i = 1; i <= steps; i += 1) {
    const price = low + (high - low) * (i / steps);
    const value = payoffAt(legs, price, basis);
    if (Number.isFinite(value) && Math.abs(value) < 1e-7) add(price);
    if (Number.isFinite(prevValue) && Number.isFinite(value) && prevValue * value < 0) {
      let a = prevPrice;
      let b = price;
      let va = prevValue;
      for (let j = 0; j < 45; j += 1) {
        const mid = (a + b) / 2;
        const vm = payoffAt(legs, mid, basis);
        if (va * vm <= 0) b = mid;
        else { a = mid; va = vm; }
      }
      add((a + b) / 2);
    }
    prevPrice = price;
    prevValue = value;
  }
  return found.sort((a, b) => a - b).slice(0, 4);
}

export function analyzeLegs(legs, spot, basis = 'usd') {
  const prices = (legs || []).map((leg) => Number(leg.strike)).filter((n) => Number.isFinite(n) && n > 0);
  const S = Number(spot);
  if (!legs?.length || !Number.isFinite(S) || S <= 0) {
    return { maxProfit: NaN, maxLoss: NaN, breakevens: [], netPremium: NaN, callQty: 0, putQty: 0 };
  }
  const maxStrike = prices.length ? Math.max(...prices) : S;
  const low = basis === 'coin' ? Math.max(S * 0.02, 1) : 0;
  const high = Math.max(S * 5, maxStrike * 3, 1);
  const critical = [low, ...prices, high, high * 2].sort((a, b) => a - b);
  const values = critical.map((price) => payoffAt(legs, price, basis)).filter(Number.isFinite);
  let maxProfit = values.length ? Math.max(...values) : NaN;
  let maxLoss = values.length ? Math.min(...values) : NaN;
  const callQty = (legs || []).reduce((sum, leg) => sum + (leg.type === 'call' ? (Number(leg.qty) || 0) : 0), 0);
  const putQty = (legs || []).reduce((sum, leg) => sum + (leg.type === 'put' ? (Number(leg.qty) || 0) : 0), 0);

  if (basis === 'coin') {
    // 币本位下，看涨/看跌的尾部都可能趋向无穷；这里只标注方向。
    if (callQty > EPS) maxProfit = Infinity;
    if (callQty < -EPS) maxLoss = -Infinity;
    if (putQty > EPS) maxProfit = Infinity;
    if (putQty < -EPS) maxLoss = -Infinity;
  } else {
    // 美元口径：只有净买入看涨的上行和净卖出看涨的下行是无限的。
    if (callQty > EPS) maxProfit = Infinity;
    if (callQty < -EPS) maxLoss = -Infinity;
  }
  return {
    maxProfit,
    maxLoss,
    breakevens: breakevensFor(legs, low, high, basis),
    netPremium: netPremium(legs, basis),
    callQty,
    putQty,
  };
}

export function buildCurve(legs, min, max, count = 241, basis = 'usd') {
  const lo = Number(min);
  const hi = Number(max);
  const n = Math.max(2, Math.min(1200, Number(count) || 241));
  if (!Number.isFinite(lo) || !Number.isFinite(hi) || hi <= lo) return [];
  const points = [];
  for (let i = 0; i <= n; i += 1) {
    const price = lo + (hi - lo) * (i / n);
    points.push({ price, pnl: payoffAt(legs, price, basis) });
  }
  return points;
}

export default {
  id: 'options-builder',
  apiVersion: 2,

  render() {
    const root = document.createElement('article');
    root.className = 'module-card ob-card';
    root.innerHTML = `
      <header class="module-card-head ob-head">
        <div>
          <h3 class="module-card-title">期权策略模拟器</h3>
          <p class="module-card-sub">Deribit 公共行情 · 先画到期盈亏，再决定要不要下手</p>
        </div>
        <div class="ob-head-tools">
          <span class="ob-live" data-ob-live><i></i><span>行情加载中</span></span>
          <button type="button" class="ob-ghost" data-ob-refresh>刷新行情</button>
        </div>
      </header>

      <div class="ob-topline">
        <div class="ob-spot">
          <span data-ob-spot-label>BTC 指数</span>
          <b data-ob-spot>—</b>
          <small data-ob-spot-note>Deribit · 北京时区</small>
        </div>
        <div class="ob-currency" role="group" aria-label="标的">
          <button type="button" data-ob-currency="BTC" aria-pressed="true">BTC</button>
          <button type="button" data-ob-currency="ETH" aria-pressed="false">ETH</button>
        </div>
        <div class="ob-updated" data-ob-updated>—</div>
      </div>

      <div class="ob-body">
        <aside class="ob-builder">
          <section class="ob-coach" data-ob-coach>
            <div class="ob-coach-head">
              <b>不知道选哪个？</b>
              <span>先选看法，再套组合</span>
            </div>
            <p>到期时你觉得价格会怎么走？新手建议选 7 天以上，优先最大亏损封顶的组合。<br>数量单位可切 USDT，按稳定币名义金额填。</p>
            <div class="ob-coach-views" role="group" aria-label="新手策略向导">
              <button type="button" data-ob-view="bull">看涨</button>
              <button type="button" data-ob-view="bear">看跌</button>
              <button type="button" data-ob-view="range">震荡</button>
            </div>
            <div class="ob-coach-card" data-ob-coach-card hidden>
              <div class="ob-coach-title"><b data-ob-coach-title>—</b><span data-ob-coach-badge>新手友好</span></div>
              <p data-ob-coach-text>—</p>
              <div class="ob-coach-actions">
                <button type="button" data-ob-coach-apply>用这个组合</button>
                <button type="button" class="ob-text-btn" data-ob-coach-dismiss>我自己选</button>
              </div>
            </div>
          </section>

          <section class="ob-panel">
            <div class="ob-panel-head"><span>01</span><h4>选合约</h4></div>
            <label class="ob-field">
              <span>到期日</span>
              <select data-ob-expiry aria-label="到期日"></select>
              <small class="ob-help">新手建议 7 天以上；越近越便宜，但时间价值消耗更快。</small>
            </label>
            <div class="ob-field">
              <span>方向</span>
              <div class="ob-seg ob-type" role="group" aria-label="看涨或看跌">
                <button type="button" data-ob-type="call" aria-pressed="true">看涨 Call</button>
                <button type="button" data-ob-type="put" aria-pressed="false">看跌 Put</button>
              </div>
              <small class="ob-help">看涨=押价格涨；看跌=押价格跌。点选后加到策略，图才会变。</small>
            </div>
            <label class="ob-field">
              <span>行权价</span>
              <select data-ob-strike aria-label="行权价"></select>
              <small class="ob-help">平值最接近现价；虚值更便宜，但更难达到。</small>
            </label>
            <div class="ob-order">
              <div class="ob-field">
                <span>开仓方向</span>
                <div class="ob-seg" role="group" aria-label="买入或卖出">
                  <button type="button" data-ob-side="long" aria-pressed="true">买入</button>
                  <button type="button" data-ob-side="short" aria-pressed="false">卖出</button>
                </div>
                <small class="ob-help">买入先付权利金，风险有限；卖出先收钱，风险更大。</small>
              </div>
              <div class="ob-field ob-qty-field">
                <div class="ob-qty-head">
                  <span>数量</span>
                  <div class="ob-qty-mode" role="group" aria-label="数量单位">
                    <button type="button" data-ob-qty-mode="coin" aria-pressed="true" title="按币数量输入">币本位</button>
                    <button type="button" data-ob-qty-mode="usd" aria-pressed="false" title="按 USDT 名义价值输入，系统按现价折算">USDT</button>
                  </div>
                </div>
                <div class="ob-unit">
                  <input data-ob-qty value="0.1" inputmode="decimal" aria-label="数量">
                  <i data-ob-unit>BTC</i>
                </div>
                <small class="ob-help" data-ob-qty-hint>按名义价值输入，系统按现价折算。</small>
              </div>
            </div>
            <div class="ob-quote" data-ob-quote>
              <div class="ob-quote-empty">正在读取 Deribit 行情…</div>
            </div>
            <button type="button" class="ob-primary" data-ob-add disabled>加入策略</button>
          </section>

          <section class="ob-panel">
            <div class="ob-panel-head"><span>02</span><h4>常用组合</h4></div>
            <div class="ob-presets" data-ob-presets>
              ${PRESETS.map((item) => `<button type="button" data-ob-preset="${item.key}" title="${item.hint}">${item.label}</button>`).join('')}
            </div>
            <p class="ob-help">点一个组合会替换当前策略；套用后仍可改数量或删除单腿。</p>
          </section>

          <section class="ob-panel ob-legs-panel">
            <div class="ob-panel-head"><span>03</span><h4>策略腿</h4><small data-ob-leg-count>0 条</small><button type="button" class="ob-text-btn" data-ob-clear>清空</button></div>
            <div class="ob-leg-list" data-ob-legs>
              <p class="ob-empty-line">还没有腿。选一个合约，或直接套用上面的组合。</p>
            </div>
            <p class="ob-leg-tip">每条腿可独立拖滑块或直接填数量，不校验最小下单。</p>
          </section>
        </aside>

        <section class="ob-result">
          <div class="ob-metrics" data-ob-metrics>
            <div class="ob-metric"><span>净权利金</span><b data-ob-metric="premium">—</b><small data-ob-metric-sub="premium">—</small></div>
            <div class="ob-metric is-profit"><span>最大盈利</span><b data-ob-metric="profit">—</b><small>到期、未计手续费</small></div>
            <div class="ob-metric is-loss"><span>最大亏损</span><b data-ob-metric="loss">—</b><small>到期、未计手续费</small></div>
            <div class="ob-metric"><span>盈亏比</span><b data-ob-metric="rr">—</b><small>最大盈利 ÷ 最大亏损</small></div>
            <div class="ob-metric ob-metric-wide"><span>盈亏平衡</span><b data-ob-metric="be">—</b><small>到期不赚不亏的价格</small></div>
          </div>

          <section class="ob-verdict">
            <b>一句话看懂</b>
            <p data-ob-verdict-text>先点上面的新手向导，或自己选一个合约加到策略。</p>
          </section>

          <section class="ob-chart-card">
            <div class="ob-chart-head">
              <div>
                <h4>到期盈亏图</h4>
                <small>横轴是到期价格，纵轴是到期盈亏；绿区盈利、红区亏损，竖线标出行权价与盈亏平衡点</small>
              </div>
              <div class="ob-basis" role="group" aria-label="盈亏口径">
                <button type="button" data-ob-basis="usd" aria-pressed="true">USD</button>
                <button type="button" data-ob-basis="coin" aria-pressed="false">币本位</button>
              </div>
            </div>
            <div class="ob-chart-wrap" data-ob-chart-wrap>
              <svg class="ob-chart" data-ob-chart viewBox="0 0 760 340" role="img" aria-label="期权到期盈亏图"></svg>
              <div class="ob-chart-empty" data-ob-empty>
                <b>先加一条腿，图才会画出来</b>
                <span>从左侧选合约，或点一个常用组合。</span>
              </div>
              <div class="ob-tooltip" data-ob-tooltip hidden>
                <b data-ob-tip-price>—</b>
                <span data-ob-tip-pnl>—</span>
              </div>
            </div>
            <div class="ob-chart-summary" data-ob-summary>先加一条腿，图才会显示。</div>
            <div class="ob-chart-foot">
              <span data-ob-expiry-note>—</span>
              <span data-ob-risk-note>—</span>
            </div>
          </section>

          <p class="ob-note">
            USD 口径把权利金按开仓时指数价折算成美元，便于看收益比例；币本位口径按 Deribit 的币结算规则计算。
            USDT 数量只是按指数价折算的名义金额，实际合约仍以 BTC/ETH 结算。
            这里只做策略推演，不连接账户、不下单，也不包含手续费、滑点和保证金模型。
          </p>
        </section>
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const get = (key) => element.querySelector(`[data-ob-${key}]`);
    const all = (key) => Array.from(element.querySelectorAll(`[data-ob-${key}]`));
    const state = {
      currency: 'BTC',
      data: null,
      expiry: null,
      type: 'call',
      strike: null,
      side: 'long',
      qtyMode: 'coin',
      basis: 'usd',
      legs: [],
      coachPreset: null,
      qtyTouched: false,
      loadSeq: 0,
      saveTimer: null,
      refreshTimer: null,
      chartGeom: null,
      mounted: true,
    };
    const live = get('live');
    const expirySelect = get('expiry');
    const strikeSelect = get('strike');
    const qtyInput = get('qty');
    const addBtn = get('add');
    const quoteBox = get('quote');
    const legsBox = get('legs');
    const legCount = get('leg-count');
    const chart = get('chart');
    const chartWrap = get('chart-wrap');
    const empty = get('empty');
    const tooltip = get('tooltip');
    const tipPrice = get('tip-price');
    const tipPnl = get('tip-pnl');
    const instanceId = ctx.instance?.instance_id || '';
    const endpoint = ctx.dataUrl || (instanceId
      ? (ctx.identity?.id
        ? `/api/identities/${Number(ctx.identity.id)}/module-data/${encodeURIComponent(instanceId)}`
        : `/api/overview/module-data/${encodeURIComponent(instanceId)}`)
      : null);

    const meta = () => META[state.currency] || META.BTC;
    const setLive = (text, tone = '') => {
      live.className = `ob-live ${tone}`.trim();
      const label = live.querySelector('span');
      if (label) label.textContent = text;
    };
    const setText = (key, value) => {
      const node = get(key);
      if (node) node.textContent = value;
    };
    const currentExpiry = () => (state.data?.expiries || []).find((row) => Number(row.timestamp) === Number(state.expiry)) || null;
    const defaultExpiry = (rows) => (rows.find((row) => Number(row.dte_days) >= 7) || rows[0])?.timestamp;
    const currentInstruments = () => currentExpiry()?.instruments || [];
    const currentInstrument = () => currentInstruments().find((row) => row.type === state.type && Math.abs(Number(row.strike) - Number(state.strike)) < 1e-6) || null;
    const spot = () => Number(state.data?.index_price) || 0;
    const unit = () => meta().unit;
    const qtyIsUsd = () => state.qtyMode === 'usd';
    const inputToCoin = (value) => {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) return 0;
      if (!qtyIsUsd()) return n;
      return spot() > 0 ? n / spot() : 0;
    };
    const coinToInput = (coin) => {
      const n = Number(coin);
      if (!Number.isFinite(n) || n <= 0) return 0;
      return qtyIsUsd() ? n * spot() : n;
    };
    const fmtQtyInput = (value) => {
      const n = Number(value);
      if (!Number.isFinite(n) || n <= 0) return '';
      if (qtyIsUsd()) return String(Math.max(1, Math.round(n)));
      return String(Number(n.toFixed(meta().decimals)));
    };
    const updateQtyHint = () => {
      const hint = get('qty-hint');
      if (!hint) return;
      const S = spot();
      if (!S) {
        hint.textContent = '行情加载后自动折算。';
        return;
      }
      const coin = inputToCoin(qtyInput.value);
      if (qtyIsUsd()) {
        hint.textContent = `USDT 名义 ≈ ${fmtCoin(coin, unit())} · 数量可自由填`;
      } else {
        hint.textContent = `≈ ${fmtUsd(coin * S)} 名义 · 数量可自由填`;
      }
    };
    const syncQtyMode = () => {
      all('qty-mode').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.obQtyMode === state.qtyMode));
      });
    };

    const toast = (message, error = false) => {
      if (typeof ctx.toast === 'function') ctx.toast(message, error);
    };

    const save = () => {
      if (!endpoint) return;
      window.clearTimeout(state.saveTimer);
      state.saveTimer = window.setTimeout(async () => {
        try {
          await ctx.api(endpoint, 'PUT', {
            data: {
              version: 1,
              currency: state.currency,
              expiry: state.expiry,
              qty: Number(qtyInput.value) || meta().defaultQty,
              qtyMode: state.qtyMode,
              legs: state.legs.map((leg) => ({
                id: leg.id,
                instrument: leg.instrument,
                type: leg.type,
                strike: leg.strike,
                qty: leg.qty,
                entry: leg.entry,
                entryUsd: leg.entryUsd,
                entrySpot: leg.entrySpot,
                minTrade: leg.minTrade,
                iv: leg.iv,
              })),
            },
          });
        } catch (err) {
          // 本地状态仍然有效；不要把保存失败变成打断用户的红条。
        }
      }, 450);
    };

    const sanitizeLeg = (raw) => {
      if (!raw || !raw.instrument || (raw.type !== 'call' && raw.type !== 'put')) return null;
      const strike = Number(raw.strike);
      const qty = Number(raw.qty);
      const entry = Number(raw.entry);
      if (!Number.isFinite(strike) || strike <= 0 || !Number.isFinite(qty) || !qty || !Number.isFinite(entry) || entry < 0) return null;
      return {
        id: raw.id || uid(),
        instrument: String(raw.instrument).slice(0, 80),
        type: raw.type,
        strike,
        qty,
        entry,
        entryUsd: Number.isFinite(Number(raw.entryUsd)) ? Number(raw.entryUsd) : entry * (Number(raw.entrySpot) || 0),
        entrySpot: Number(raw.entrySpot) || 0,
        minTrade: Number(raw.minTrade) || meta().defaultQty,
        iv: Number(raw.iv) || null,
      };
    };

    const loadSaved = async () => {
      if (!endpoint) return;
      try {
        const res = await ctx.api(endpoint);
        const saved = res?.data;
        if (!saved || typeof saved !== 'object') return;
        if (saved.currency === 'BTC' || saved.currency === 'ETH') state.currency = saved.currency;
        if (saved.qtyMode === 'usd' || saved.qtyMode === 'coin') state.qtyMode = saved.qtyMode;
        if (Number(saved.expiry) > 0) state.expiry = Number(saved.expiry);
        if (Number(saved.qty) > 0) {
          qtyInput.value = String(Number(saved.qty));
          state.qtyTouched = true;
        }
        if (Array.isArray(saved.legs)) state.legs = saved.legs.map(sanitizeLeg).filter(Boolean);
      } catch (err) {
        // 第一次用这个模块时通常没有数据；静默即可。
      }
    };

    const nearestStrike = (type, target = spot()) => {
      const rows = currentInstruments().filter((row) => row.type === type);
      if (!rows.length) return null;
      return rows.reduce((best, row) => (
        Math.abs(Number(row.strike) - target) < Math.abs(Number(best.strike) - target) ? row : best
      ), rows[0]);
    };

    const resetStrike = () => {
      const row = nearestStrike(state.type);
      state.strike = row ? Number(row.strike) : null;
    };

    const renderExpiry = () => {
      const rows = state.data?.expiries || [];
      expirySelect.replaceChildren();
      if (!rows.length) {
        const option = document.createElement('option');
        option.textContent = '暂无到期日';
        expirySelect.appendChild(option);
        return;
      }
      if (!rows.some((row) => Number(row.timestamp) === Number(state.expiry))) state.expiry = defaultExpiry(rows);
      rows.forEach((row) => {
        const option = document.createElement('option');
        option.value = String(row.timestamp);
        option.textContent = `${row.label} · ${dayText(row.dte_days)}${Number(row.dte_days) >= 7 && row.timestamp === defaultExpiry(rows) ? ' · 新手推荐' : ''}`;
        option.selected = Number(row.timestamp) === Number(state.expiry);
        expirySelect.appendChild(option);
      });
    };

    const renderStrikes = () => {
      const rows = currentInstruments().filter((row) => row.type === state.type);
      strikeSelect.replaceChildren();
      if (!rows.length) {
        const option = document.createElement('option');
        option.textContent = '暂无行权价';
        strikeSelect.appendChild(option);
        state.strike = null;
        return;
      }
      const unique = [];
      rows.forEach((row) => {
        if (!unique.some((item) => Math.abs(Number(item.strike) - Number(row.strike)) < 1e-6)) unique.push(row);
      });
      unique.sort((a, b) => Number(a.strike) - Number(b.strike));
      if (!unique.some((row) => Math.abs(Number(row.strike) - Number(state.strike)) < 1e-6)) {
        const near = unique.reduce((best, row) => (
          Math.abs(Number(row.strike) - spot()) < Math.abs(Number(best.strike) - spot()) ? row : best
        ), unique[0]);
        state.strike = Number(near.strike);
      }
      unique.forEach((row) => {
        const option = document.createElement('option');
        option.value = String(row.strike);
        const premium = Number.isFinite(Number(row.mark_usd)) ? `$${fmtNum(row.mark_usd, 0)}` : '—';
        option.textContent = `${fmtStrike(row.strike)} · ${premium}${Number.isFinite(Number(row.iv)) ? ` · IV ${fmtPct(row.iv)}` : ''}`;
        option.selected = Math.abs(Number(row.strike) - Number(state.strike)) < 1e-6;
        strikeSelect.appendChild(option);
      });
    };

    const renderQuote = () => {
      const row = currentInstrument();
      setText('unit', qtyIsUsd() ? 'USDT' : unit());
      syncQtyMode();
      updateQtyHint();
      if (!row) {
        quoteBox.innerHTML = '<div class="ob-quote-empty">这个到期日没有可用的该类型合约。</div>';
        addBtn.disabled = true;
        return;
      }
      addBtn.disabled = false;
      const bid = Number.isFinite(Number(row.bid)) ? fmtCoin(row.bid, unit()) : '—';
      const ask = Number.isFinite(Number(row.ask)) ? fmtCoin(row.ask, unit()) : '—';
      quoteBox.innerHTML = `
        <div class="ob-quote-main">
          <span>当前权利金（每 1 ${unit()}）</span>
          <b>${fmtCoin(row.mark, unit())}</b>
          <small>约 ${fmtUsd(row.mark_usd)} · 买价 ${bid} / 卖价 ${ask}${qtyIsUsd() ? ` · 按现价 ${fmtPrice(spot())} 折算 USDT` : ''}</small>
        </div>
        <div class="ob-quote-side">
          <div><span>隐含波动率</span><b>${fmtPct(row.iv)}</b></div>
          <div><span>数量规则</span><b>自由输入</b><small>不校验最小下单</small></div>
        </div>`;
      if (!state.qtyTouched || !Number(qtyInput.value)) {
        qtyInput.value = fmtQtyInput(meta().defaultQty);
      }
      qtyInput.step = 'any';
      setText('unit', qtyIsUsd() ? 'USDT' : unit());
      syncQtyMode();
      updateQtyHint();
      const coachApply = get('coach-apply');
      if (coachApply) coachApply.disabled = !state.data;
    };

    const legLabel = (leg) => `${leg.type === 'call' ? '看涨' : '看跌'} ${fmtStrike(leg.strike)}`;
    // 只重建腿列表，指标和图表由调用方统一刷新。
    // 之前这里顺带重绘图表，导致一次操作画三遍。
    const renderLegs = () => {
      legsBox.replaceChildren();
      legCount.textContent = `${state.legs.length} 条`;
      if (!state.legs.length) {
        const emptyLine = document.createElement('p');
        emptyLine.className = 'ob-empty-line';
        emptyLine.textContent = '还没有腿。选一个合约，或直接套用上面的组合。';
        legsBox.appendChild(emptyLine);
        return;
      }
      const formatLegQty = (value) => {
        const n = Math.abs(Number(value));
        return `${n.toLocaleString('zh-CN', { maximumFractionDigits: n >= 1 ? 4 : 6, minimumFractionDigits: 0 })} ${unit()}`;
      };
      const inputQty = (value) => {
        const n = Number(value);
        return Number.isFinite(n) && n > 0 ? String(Number(n.toFixed(8))) : '';
      };

      state.legs.forEach((leg) => {
        const row = document.createElement('div');
        row.className = `ob-leg ${leg.qty > 0 ? 'is-buy' : 'is-sell'}`;

        const body = document.createElement('div');
        body.className = 'ob-leg-row';

        const side = document.createElement('span');
        side.className = 'ob-leg-side';
        side.textContent = leg.qty > 0 ? '买' : '卖';
        body.appendChild(side);

        const main = document.createElement('div');
        main.className = 'ob-leg-main';
        const title = document.createElement('b');
        title.textContent = legLabel(leg);
        const code = document.createElement('small');
        code.textContent = leg.instrument;
        main.append(title, code);
        body.appendChild(main);

        const numbers = document.createElement('div');
        numbers.className = 'ob-leg-num';
        const qty = document.createElement('b');
        qty.textContent = formatLegQty(leg.qty);
        const price = document.createElement('small');
        price.textContent = `${fmtCoin(leg.entry, unit())} · ${fmtUsd(leg.entryUsd)}`;
        numbers.append(qty, price);
        body.appendChild(numbers);

        const del = document.createElement('button');
        del.type = 'button';
        del.className = 'ob-leg-del';
        del.setAttribute('aria-label', `删除 ${legLabel(leg)}`);
        del.textContent = '×';
        del.addEventListener('click', () => {
          state.legs = state.legs.filter((item) => item.id !== leg.id);
          renderStrategy();
          save();
        });
        body.appendChild(del);
        row.appendChild(body);

        const tune = document.createElement('div');
        tune.className = 'ob-leg-tune';
        const range = document.createElement('input');
        range.type = 'range';
        range.className = 'ob-leg-range';
        const rangeBounds = (abs) => {
          const max = Math.max(0.001, abs * 5);
          return [Math.max(0.000001, max / 1000), max];
        };
        const [rangeMin, rangeMax] = rangeBounds(Math.abs(leg.qty));
        range.min = String(rangeMin);
        range.max = String(rangeMax);
        range.step = 'any';
        range.value = String(Math.abs(leg.qty));
        range.setAttribute('aria-label', `${legLabel(leg)} 数量`);
        const editor = document.createElement('input');
        editor.type = 'number';
        editor.className = 'ob-leg-qty';
        editor.min = '0';
        editor.step = 'any';
        editor.inputMode = 'decimal';
        editor.value = inputQty(Math.abs(leg.qty));
        editor.setAttribute('aria-label', `${legLabel(leg)} 数量，可自由输入`);
        const sizeUnit = document.createElement('span');
        sizeUnit.textContent = unit();
        tune.append(range, editor, sizeUnit);
        row.appendChild(tune);

        const applyQty = (value, { saveNow = false, syncInput = true, syncRange = true } = {}) => {
          const abs = Number(value);
          if (!Number.isFinite(abs) || abs <= 0) return false;
          leg.qty = (leg.qty < 0 ? -1 : 1) * abs;
          qty.textContent = formatLegQty(abs);
          if (syncInput && Number(editor.value) !== abs) editor.value = inputQty(abs);
          if (syncRange) {
            const [nextMin, nextMax] = rangeBounds(abs);
            range.min = String(nextMin);
            range.max = String(nextMax);
            range.value = String(abs);
          }
          renderMetrics();
          scheduleChart();
          if (saveNow) save();
          return true;
        };

        range.addEventListener('input', () => {
          const abs = Number(Number(range.value).toFixed(8));
          applyQty(abs, { saveNow: true, syncInput: true, syncRange: false });
        });
        editor.addEventListener('input', () => {
          applyQty(editor.value, { saveNow: false, syncInput: false, syncRange: true });
        });
        editor.addEventListener('change', () => {
          const abs = Number(editor.value);
          if (!(abs > 0)) {
            state.legs = state.legs.filter((item) => item.id !== leg.id);
            renderStrategy();
            save();
            return;
          }
          applyQty(abs, { saveNow: true, syncInput: false, syncRange: true });
        });

        legsBox.appendChild(row);
      });
    };

    const renderStrategy = () => {
      renderLegs();
      renderMetrics();
      scheduleChart();
    };

    const renderVerdict = (analysis) => {
      const node = get('verdict-text');
      if (!node) return;
      if (!state.legs.length) {
        node.textContent = '先点上面的新手向导，或自己选一个合约加到策略。';
        return;
      }
      const money = (value) => (state.basis === 'coin'
        ? `${fmtNum(value, Math.abs(value) >= 1 ? 4 : 6)} ${unit()}`
        : fmtUsd(value));
      const absMoney = (value) => money(Math.abs(value));
      const hasCall = state.legs.some((leg) => leg.type === 'call');
      const hasPut = state.legs.some((leg) => leg.type === 'put');
      const shortCall = state.legs.some((leg) => leg.type === 'call' && leg.qty < 0);
      const shortPut = state.legs.some((leg) => leg.type === 'put' && leg.qty < 0);
      let view = '组合/对冲';
      if (hasCall && hasPut) {
        view = shortCall && shortPut ? '区间/卖方组合' : '押大波动';
      } else if (hasCall) {
        view = analysis.callQty > EPS ? '押看涨' : analysis.callQty < -EPS ? '卖看涨' : '看涨价差';
      } else if (hasPut) {
        view = analysis.putQty > EPS ? '押看跌' : analysis.putQty < -EPS ? '卖看跌' : '看跌价差';
      }
      const premium = analysis.netPremium;
      const premiumText = Math.abs(premium) < EPS
        ? '权利金接近零。'
        : `${premium > 0 ? '你先付' : '你先收'}权利金约 ${absMoney(premium)}。`;
      const profitText = Number.isFinite(analysis.maxProfit)
        ? `最大盈利 ${money(analysis.maxProfit)}`
        : '上行盈利不封顶';
      const lossText = Number.isFinite(analysis.maxLoss)
        ? `最大亏损 ${absMoney(analysis.maxLoss)}`
        : '风险无上限';
      const beText = analysis.breakevens.length
        ? `盈亏平衡 ${analysis.breakevens.map((price) => fmtPrice(price)).join(' / ')}`
        : '没有明确的盈亏平衡点';
      let advice = '';
      if (!Number.isFinite(analysis.maxLoss)) advice = ' 新手不建议重仓卖出裸期权，先用小仓位。';
      else if (analysis.callQty > EPS && analysis.putQty > EPS) advice = ' 适合押大波动，但要同时判断方向和波动幅度。';
      else if (analysis.callQty > EPS || analysis.putQty > EPS) advice = ' 买方风险有限，胜率取决于方向和到期时间。';
      else if (shortCall && shortPut) advice = ' 区间收租，最大亏损封顶；价格冲出区间就会开始亏。';
      else if (analysis.callQty < -EPS || analysis.putQty < -EPS) advice = ' 卖方收权利金，别只看收益，要先看最大亏损。';
      else advice = ' 价差/组合的最大亏损封顶，适合新手先小仓位练习。';
      node.textContent = `${view}：${premiumText}${profitText}，${lossText}，${beText}。${advice}`;
    };

    const renderMetrics = () => {
      const analysis = analyzeLegs(state.legs, spot(), state.basis);
      const premium = analysis.netPremium;
      const metricCoin = (value) => {
        const n = Math.abs(Number(value));
        const dp = n >= 1 ? 4 : n >= 0.001 ? 6 : 8;
        return `${fmtNum(value, dp)} ${unit()}`;
      };
      const premiumNode = element.querySelector('[data-ob-metric="premium"]');
      const premiumSub = element.querySelector('[data-ob-metric-sub="premium"]');
      if (!state.legs.length || !Number.isFinite(premium)) {
        premiumNode.textContent = '—';
        premiumSub.textContent = '—';
      } else if (Math.abs(premium) < 1e-9) {
        premiumNode.textContent = state.basis === 'coin' ? `0 ${unit()}` : '$0';
        premiumSub.textContent = '零成本';
      } else if (state.basis === 'coin') {
        premiumNode.textContent = `${premium > 0 ? '+' : '−'}${metricCoin(Math.abs(premium))}`;
        premiumSub.textContent = premium > 0 ? '净买入权利金' : '净卖出权利金';
      } else {
        premiumNode.textContent = `${premium > 0 ? '支出' : '收入'} ${fmtUsd(Math.abs(premium))}`;
        premiumSub.textContent = premium > 0 ? '净买入权利金' : '净卖出权利金';
      }

      const profitNode = element.querySelector('[data-ob-metric="profit"]');
      const lossNode = element.querySelector('[data-ob-metric="loss"]');
      const rrNode = element.querySelector('[data-ob-metric="rr"]');
      const beNode = element.querySelector('[data-ob-metric="be"]');
      if (!state.legs.length) {
        profitNode.textContent = '—';
        lossNode.textContent = '—';
        rrNode.textContent = '—';
        beNode.textContent = '—';
      } else {
        const metricMoney = (value) => state.basis === 'coin' ? metricCoin(value) : fmtUsd(value);
        const signedMoney = (value) => value < 0 ? `-${metricMoney(Math.abs(value))}` : metricMoney(value);
        profitNode.textContent = Number.isFinite(analysis.maxProfit) ? signedMoney(analysis.maxProfit) : '无限';
        lossNode.textContent = Number.isFinite(analysis.maxLoss) ? signedMoney(analysis.maxLoss) : '无限';
        if (!Number.isFinite(analysis.maxProfit) && !Number.isFinite(analysis.maxLoss)) rrNode.textContent = '—';
        else if (!Number.isFinite(analysis.maxProfit)) rrNode.textContent = '∞';
        else if (!Number.isFinite(analysis.maxLoss) || Math.abs(analysis.maxLoss) < 1e-9) rrNode.textContent = '—';
        else rrNode.textContent = `${fmtNum(analysis.maxProfit / Math.abs(analysis.maxLoss), 2)}×`;
        beNode.textContent = analysis.breakevens.length
          ? analysis.breakevens.map((price) => fmtPrice(price)).join(' / ')
          : '无';
      }

      const risk = get('risk-note');
      if (!state.legs.length) risk.textContent = '先选一条腿，风险提示会跟着策略变化。';
      else if (analysis.callQty < -EPS) risk.textContent = '注意：净卖出看涨，标的大涨时亏损没有上限。';
      else if (analysis.putQty < -EPS) risk.textContent = '注意：净卖出看跌，标的大跌时最大亏损有限但可能很大。';
      else risk.textContent = '盈亏平衡按到期、未计手续费计算。';
      renderVerdict(analysis);
    };

    const chartScale = (value, basis) => (basis === 'coin' ? fmtAxisCoin(value, unit()) : fmtAxisUsd(value));
    const chartValue = (value, basis) => (basis === 'coin' ? `${fmtNum(value, 6)} ${unit()}` : fmtUsd(value, true));
    const fmtChartPrice = (value) => `$${fmtNum(value, 0)}`;
    let chartFrame = 0;
    const scheduleChart = () => {
      if (chartFrame) return;
      chartFrame = window.requestAnimationFrame(() => {
        chartFrame = 0;
        if (state.mounted) renderChart();
      });
    };

    const renderChart = () => {
      chart.replaceChildren();
      const legs = state.legs;
      const S = spot();
      const basis = state.basis;
      const expiry = currentExpiry();
      const summary = get('summary');
      const note = get('expiry-note');
      if (expiry) note.textContent = `${expiry.label} 到期 · ${dayText(expiry.dte_days)}`;
      if (!legs.length || !S) {
        empty.hidden = false;
        tooltip.hidden = true;
        state.chartGeom = null;
        if (summary) summary.textContent = '先加一条腿，图才会显示。';
        return;
      }
      empty.hidden = true;
      const analysis = analyzeLegs(legs, S, basis);
      const strikes = legs.map((leg) => Number(leg.strike)).filter(Number.isFinite);
      const minStrike = strikes.length ? Math.min(...strikes) : S;
      const maxStrike = strikes.length ? Math.max(...strikes) : S;
      const netCall = legs.filter((leg) => leg.type === 'call').reduce((sum, leg) => sum + leg.qty, 0);
      const netPut = legs.filter((leg) => leg.type === 'put').reduce((sum, leg) => sum + leg.qty, 0);
      const span = Math.max(maxStrike - minStrike, S * 0.01);
      let min;
      let max;
      // 默认把视野收到策略附近；有限风险策略不再被 0.25×–1.55× 拉成一条平线。
      if (basis === 'coin' && (netCall < -EPS || netPut < -EPS)) {
        min = Math.max(1, Math.min(S, minStrike) * 0.55);
        max = Math.max(S, maxStrike) * 1.15;
      } else if (netCall < -EPS || netPut < -EPS) {
        min = netPut < -EPS
          ? Math.max(0, Math.min(S * 0.45, minStrike * 0.75))
          : Math.max(0, Math.min(S * 0.75, minStrike * 0.85));
        max = netCall < -EPS
          ? Math.max(S * 1.5, maxStrike * 1.2)
          : Math.max(S * 1.25, maxStrike * 1.1);
      } else {
        min = Math.max(0, Math.min(S, minStrike) - span * 1.2);
        max = Math.max(S, maxStrike) + span * 1.2;
      }
      const coinLimit = Math.max(S, maxStrike) * 1.4;
      for (const price of analysis.breakevens) {
        if (!Number.isFinite(price)) continue;
        // 币本位的高价尾部盈亏平衡可能远在几倍现价之外；默认不把它拉进视野，
        // 否则策略主体会被压成左侧一小段。超出范围的 BE 会在摘要里提示。
        if (basis === 'coin' && price > coinLimit) continue;
        min = Math.min(min, price - span * 0.4);
        max = Math.max(max, price + span * 0.4);
      }
      if (basis === 'coin') min = Math.max(1, min);
      if (max - min < Math.max(10, S * 0.004)) {
        const mid = (min + max) / 2;
        min = Math.max(basis === 'coin' ? 1 : 0, mid - Math.max(5, S * 0.01));
        max = mid + Math.max(5, S * 0.01);
      }
      const curve = buildCurve(legs, min, max, 241, basis).filter((p) => Number.isFinite(p.pnl));
      if (curve.length < 2) {
        empty.hidden = false;
        state.chartGeom = null;
        if (summary) summary.textContent = '这个价格区间画不出曲线，换一个策略试试。';
        return;
      }
      let yMin = Math.min(0, ...curve.map((p) => p.pnl));
      let yMax = Math.max(0, ...curve.map((p) => p.pnl));
      if (!Number.isFinite(yMin) || !Number.isFinite(yMax)) {
        yMin = -1;
        yMax = 1;
      }
      if (Math.abs(yMax - yMin) < 1e-9) {
        yMin -= 1;
        yMax += 1;
      }
      const pad = (yMax - yMin) * 0.1;
      yMin -= pad;
      yMax += pad;
      const W = 760;
      const H = 340;
      const M = { l: 72, r: 24, t: 24, b: 46 };
      const plotW = W - M.l - M.r;
      const plotH = H - M.t - M.b;
      const x = (price) => M.l + ((price - min) / (max - min)) * plotW;
      const y = (pnl) => M.t + ((yMax - pnl) / (yMax - yMin)) * plotH;
      const zeroY = y(0);
      const points = curve.map((p) => `${x(p.price).toFixed(2)},${y(p.pnl).toFixed(2)}`);
      const linePath = `M ${points.join(' L ')}`;
      const areaPath = `M ${x(curve[0].price).toFixed(2)},${zeroY.toFixed(2)} L ${points.join(' L ')} L ${x(curve[curve.length - 1].price).toFixed(2)},${zeroY.toFixed(2)} Z`;
      const xTicks = 5;
      const yTicks = 4;
      const xGrid = [];
      const yGrid = [];
      for (let i = 0; i < xTicks; i += 1) {
        const price = min + (max - min) * (i / (xTicks - 1));
        const px = x(price);
        xGrid.push(`<line x1="${px.toFixed(1)}" y1="${M.t}" x2="${px.toFixed(1)}" y2="${H - M.b}" class="ob-grid"/>`);
        xGrid.push(`<text x="${px.toFixed(1)}" y="${H - 18}" class="ob-axis" text-anchor="middle">${fmtChartPrice(price)}</text>`);
      }
      for (let i = 0; i < yTicks; i += 1) {
        const value = yMax - (yMax - yMin) * (i / (yTicks - 1));
        const py = y(value);
        yGrid.push(`<line x1="${M.l}" y1="${py.toFixed(1)}" x2="${W - M.r}" y2="${py.toFixed(1)}" class="ob-grid"/>`);
        yGrid.push(`<text x="${M.l - 10}" y="${(py + 3).toFixed(1)}" class="ob-axis" text-anchor="end">${chartScale(value, basis)}</text>`);
      }
      const uniqueStrikes = [...new Set(strikes.map((price) => Number(price)))].sort((a, b) => a - b);
      const strikeMarks = uniqueStrikes.map((price) => ({ price, label: `K ${fmtStrike(price)}`, cls: 'is-strike' }));
      const beMarks = analysis.breakevens
        .filter((price) => Number.isFinite(price))
        .map((price) => ({ price, label: `BE ${fmtStrike(price)}`, cls: 'is-be' }));
      const marks = [
        ...strikeMarks,
        ...beMarks,
        { price: S, label: `现价 ${fmtStrike(S)}`, cls: 'is-spot' },
      ].sort((a, b) => a.price - b.price);
      const laneEnds = [];
      const markLabels = [];
      for (const mark of marks) {
        const px = x(mark.price);
        const width = Array.from(mark.label).reduce((sum, char) => sum + (/[\u4e00-\u9fff]/.test(char) ? 9 : 5.2), 0) + 4;
        let lane = 0;
        while (laneEnds[lane] !== undefined && px - width / 2 < laneEnds[lane] + 6) lane += 1;
        const left = Math.max(M.l + 2, Math.min(W - M.r - width - 2, px - width / 2));
        laneEnds[lane] = left + width;
        const tx = left + width / 2;
        const ty = M.t + 12 + lane * 10;
        markLabels.push(`<text x="${tx.toFixed(1)}" y="${ty}" text-anchor="middle" class="ob-mark-label ${mark.cls}">${mark.label}</text>`);
      }
      const strikeLines = strikeMarks.map((mark) => {
        const px = x(mark.price);
        return `<line x1="${px.toFixed(1)}" y1="${M.t}" x2="${px.toFixed(1)}" y2="${H - M.b}" class="ob-strike"/>`;
      }).join('');
      const beLines = beMarks.map((mark) => {
        const px = x(mark.price);
        return `<line x1="${px.toFixed(1)}" y1="${M.t}" x2="${px.toFixed(1)}" y2="${H - M.b}" class="ob-be"/>`;
      }).join('');
      const spotX = x(S);
      const spotY = y(payoffAt(legs, S, basis));
      const riskText = netCall < -EPS
        ? '净卖看涨，上方亏损无上限'
        : netPut < -EPS
          ? '净卖看跌，下方亏损随价格下跌扩大'
          : '风险有限';
      const hiddenBe = analysis.breakevens.filter((price) => Number.isFinite(price) && (price < min || price > max));
      if (summary) {
        summary.textContent = `绿区盈利 · 红区亏损 · 竖线为行权价 / 盈亏平衡 / 现价 · ${riskText}`;
        if (hiddenBe.length) summary.textContent += ` · 视野外盈亏平衡 ${hiddenBe.map((price) => fmtStrike(price)).join(' / ')}`;
      }
      chart.innerHTML = `
        <defs>
          <clipPath id="ob-clip-up"><rect x="${M.l}" y="${M.t}" width="${plotW}" height="${Math.max(0, zeroY - M.t)}"/></clipPath>
          <clipPath id="ob-clip-down"><rect x="${M.l}" y="${zeroY}" width="${plotW}" height="${Math.max(0, H - M.b - zeroY)}"/></clipPath>
          <linearGradient id="ob-up" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" class="ob-grad-up-start"/>
            <stop offset="100%" class="ob-grad-up-end"/>
          </linearGradient>
          <linearGradient id="ob-down" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" class="ob-grad-down-start"/>
            <stop offset="100%" class="ob-grad-down-end"/>
          </linearGradient>
        </defs>
        <rect x="${M.l}" y="${M.t}" width="${plotW}" height="${plotH}" rx="6" class="ob-plot"/>
        ${xGrid.join('')}${yGrid.join('')}
        <path d="${areaPath}" fill="url(#ob-up)" clip-path="url(#ob-clip-up)"/>
        <path d="${areaPath}" fill="url(#ob-down)" clip-path="url(#ob-clip-down)"/>
        <line x1="${M.l}" y1="${zeroY}" x2="${W - M.r}" y2="${zeroY}" class="ob-zero"/>
        ${strikeLines}${beLines}
        <line x1="${spotX}" y1="${M.t}" x2="${spotX}" y2="${H - M.b}" class="ob-spot-line"/>
        ${markLabels.join('')}
        <path d="${linePath}" class="ob-line"/>
        <circle cx="${spotX}" cy="${spotY}" r="4" class="ob-spot-dot"/>
        <line data-ob-hover-line x1="0" y1="${M.t}" x2="0" y2="${H - M.b}" class="ob-hover-line" hidden/>
        <circle data-ob-hover-dot r="4" class="ob-hover-dot" hidden/>
        <text x="${W / 2}" y="${H - 4}" class="ob-axis ob-axis-title" text-anchor="middle">到期价格（USD）</text>
        <text transform="translate(16 ${H / 2}) rotate(-90)" class="ob-axis ob-axis-title" text-anchor="middle">${basis === 'coin' ? `盈亏（${unit()}）` : '盈亏（USD）'}</text>`;
      state.chartGeom = { min, max, yMin, yMax, W, H, M, plotW, plotH, zeroY, basis };
      tooltip.hidden = true;
      chart.onpointermove = (event) => {
        const geom = state.chartGeom;
        if (!geom) return;
        const rect = chart.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        const vx = ((event.clientX - rect.left) / rect.width) * geom.W;
        const vy = ((event.clientY - rect.top) / rect.height) * geom.H;
        const dot = chart.querySelector('[data-ob-hover-dot]');
        const hoverLine = chart.querySelector('[data-ob-hover-line]');
        if (vx < geom.M.l || vx > geom.W - geom.M.r || vy < geom.M.t || vy > geom.H - geom.M.b) {
          tooltip.hidden = true;
          if (dot) dot.setAttribute('hidden', '');
          if (hoverLine) hoverLine.setAttribute('hidden', '');
          return;
        }
        const price = geom.min + ((vx - geom.M.l) / geom.plotW) * (geom.max - geom.min);
        const pnl = payoffAt(legs, price, geom.basis);
        const px = geom.M.l + ((price - geom.min) / (geom.max - geom.min)) * geom.plotW;
        const py = geom.M.t + ((geom.yMax - pnl) / (geom.yMax - geom.yMin)) * geom.plotH;
        if (dot) {
          dot.removeAttribute('hidden');
          dot.setAttribute('cx', px.toFixed(1));
          dot.setAttribute('cy', py.toFixed(1));
        }
        if (hoverLine) {
          hoverLine.removeAttribute('hidden');
          hoverLine.setAttribute('x1', px.toFixed(1));
          hoverLine.setAttribute('x2', px.toFixed(1));
        }
        tipPrice.textContent = `到期价 ${fmtChartPrice(price)}`;
        tipPnl.textContent = `盈亏 ${chartValue(pnl, geom.basis)}`;
        const wrapRect = chartWrap.getBoundingClientRect();
        let left = event.clientX - wrapRect.left + 12;
        let top = event.clientY - wrapRect.top - 12;
        left = Math.max(8, Math.min(wrapRect.width - 150, left));
        top = Math.max(8, Math.min(wrapRect.height - 48, top));
        tooltip.style.left = `${left}px`;
        tooltip.style.top = `${top}px`;
        tooltip.hidden = false;
      };
      chart.onpointerleave = () => {
        tooltip.hidden = true;
        const dot = chart.querySelector('[data-ob-hover-dot]');
        if (dot) dot.setAttribute('hidden', '');
        const hoverLine = chart.querySelector('[data-ob-hover-line]');
        if (hoverLine) hoverLine.setAttribute('hidden', '');
      };
    };

    const renderAll = () => {
      element.classList.toggle('is-coin', state.basis === 'coin');
      renderExpiry();
      renderStrikes();
      renderQuote();
      renderLegs();
      renderMetrics();
      scheduleChart();
      const spotNode = get('spot');
      const labelNode = get('spot-label');
      if (spotNode) spotNode.textContent = state.data?.index_price ? fmtPrice(state.data.index_price) : '—';
      if (labelNode) labelNode.textContent = `${state.currency} 指数`;
      const note = get('spot-note');
      if (note) note.textContent = state.data?.stale ? 'Deribit · 缓存行情' : 'Deribit · 北京时区';
      const updated = get('updated');
      if (updated) updated.textContent = state.data?.updated_at ? `更新于 ${fmtTime(state.data.updated_at)}` : '—';
      all('currency').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.obCurrency === state.currency)));
      all('type').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.obType === state.type)));
      all('side').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.obSide === state.side)));
      all('basis').forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.obBasis === state.basis)));
      syncQtyMode();
      updateQtyHint();
      const coachApply = get('coach-apply');
      if (coachApply) coachApply.disabled = !state.data;
    };

    const loadMarket = async () => {
      const seq = ++state.loadSeq;
      setLive('正在刷新…', 'is-loading');
      try {
        const data = await ctx.api(`/api/options/market?currency=${encodeURIComponent(state.currency)}`);
        if (!state.mounted || seq !== state.loadSeq) return;
        state.data = data;
        if (!data?.expiries?.length) throw new Error('没有可用的期权到期日');
        if (!data.expiries.some((row) => Number(row.timestamp) === Number(state.expiry))) {
          const legExpiry = state.legs.length
            ? data.expiries.find((exp) => (exp.instruments || []).some((row) => row.name === state.legs[0].instrument))
            : null;
          state.expiry = legExpiry ? Number(legExpiry.timestamp) : defaultExpiry(data.expiries);
        }
        if (!state.legs.length) resetStrike();
        renderAll();
        setLive(data.stale ? '缓存行情' : '实时行情', data.stale ? 'is-warn' : 'is-ok');
        if (data.stale) toast('Deribit 暂时不可达，先显示上一次行情。', true);
      } catch (err) {
        if (!state.mounted || seq !== state.loadSeq) return;
        setLive('行情失败', 'is-error');
        quoteBox.replaceChildren();
        const errorLine = document.createElement('div');
        errorLine.className = 'ob-quote-empty';
        errorLine.textContent = `拉不到行情：${String(err?.message || err).slice(0, 120)}`;
        quoteBox.appendChild(errorLine);
        addBtn.disabled = true;
        toast(err?.message || '行情加载失败，请稍后重试。', true);
      }
    };

    const makeLeg = (row, qty) => ({
      id: uid(),
      instrument: row.name,
      type: row.type,
      strike: Number(row.strike),
      qty: Number(qty),
      entry: Number(row.mark),
      entryUsd: Number(row.mark) * spot(),
      entrySpot: spot(),
      minTrade: Number(row.min_trade_amount) || meta().defaultQty,
      iv: Number(row.iv) || null,
    });

    const addLeg = () => {
      const row = currentInstrument();
      if (!row) { toast('先选一个可用的合约。', true); return; }
      const rawQty = Number(qtyInput.value);
      const qty = inputToCoin(rawQty);
      if (!Number.isFinite(rawQty) || rawQty <= 0 || qty <= 0) { toast('数量要大于 0。', true); return; }
      const sign = state.side === 'long' ? 1 : -1;
      const existing = state.legs.find((leg) => leg.instrument === row.name && Math.sign(leg.qty) === sign);
      if (existing) {
        const oldQty = Math.abs(existing.qty);
        const total = oldQty + qty;
        existing.entry = (existing.entry * oldQty + Number(row.mark) * qty) / total;
        existing.entryUsd = (existing.entryUsd * oldQty + Number(row.mark) * spot() * qty) / total;
        existing.qty = sign * total;
      } else {
        state.legs.push(makeLeg(row, sign * qty));
      }
      state.qtyTouched = false;
      renderStrategy();
      renderQuote();
      save();
      toast(`${sign > 0 ? '买入' : '卖出'} ${legLabel({ type: row.type, strike: row.strike })} ${fmtCoin(qty, unit())}${qtyIsUsd() ? `（≈ ${fmtUsd(rawQty)}）` : ''} 已加入。`);
    };

    const applyPreset = (key) => {
      if (!state.data) { toast('行情还没加载好。', true); return; }
      if (state.legs.length && !window.confirm('套用组合会替换当前策略，继续吗？')) return;
      const calls = currentInstruments().filter((row) => row.type === 'call').sort((a, b) => a.strike - b.strike);
      const puts = currentInstruments().filter((row) => row.type === 'put').sort((a, b) => a.strike - b.strike);
      const S = spot();
      const nearest = (rows) => rows.reduce((best, row) => (Math.abs(row.strike - S) < Math.abs(best.strike - S) ? row : best), rows[0]);
      const atmCall = calls.length ? nearest(calls) : null;
      const atmPut = puts.length ? nearest(puts) : null;
      const higherCall = atmCall ? calls.find((row) => row.strike > atmCall.strike) : null;
      const lowerPut = atmPut ? [...puts].reverse().find((row) => row.strike < atmPut.strike) : null;
      const otmCall = higherCall || calls.find((row) => row.strike > (atmCall?.strike || S));
      const otmPut = lowerPut || [...puts].reverse().find((row) => row.strike < (atmPut?.strike || S));
      const rawQty = Number(qtyInput.value) || 0;
      const qty = inputToCoin(rawQty);
      if (!Number.isFinite(rawQty) || rawQty <= 0 || qty <= 0) { toast('数量要大于 0。', true); return; }
      let legs = [];
      if (key === 'long_call' && atmCall) legs = [makeLeg(atmCall, qty)];
      else if (key === 'long_put' && atmPut) legs = [makeLeg(atmPut, qty)];
      else if (key === 'short_call' && atmCall) legs = [makeLeg(atmCall, -qty)];
      else if (key === 'short_put' && atmPut) legs = [makeLeg(atmPut, -qty)];
      else if (key === 'bull_call' && atmCall && higherCall) legs = [makeLeg(atmCall, qty), makeLeg(higherCall, -qty)];
      else if (key === 'bear_put' && atmPut && lowerPut) legs = [makeLeg(atmPut, qty), makeLeg(lowerPut, -qty)];
      else if (key === 'straddle' && atmCall && atmPut) legs = [makeLeg(atmCall, qty), makeLeg(atmPut, qty)];
      else if (key === 'strangle' && otmCall && otmPut) legs = [makeLeg(otmCall, qty), makeLeg(otmPut, qty)];
      else if (key === 'iron_condor') {
        const shortPut = [...puts].reverse().find((row) => row.strike < S);
        const longPut = shortPut ? [...puts].reverse().find((row) => row.strike < shortPut.strike) : null;
        const shortCall = calls.find((row) => row.strike > S);
        const longCall = shortCall ? calls.find((row) => row.strike > shortCall.strike) : null;
        if (shortPut && longPut && shortCall && longCall) {
          legs = [
            makeLeg(longPut, qty),
            makeLeg(shortPut, -qty),
            makeLeg(shortCall, -qty),
            makeLeg(longCall, qty),
          ];
        }
      } else if (key === 'ratio_call' && atmCall && higherCall) legs = [makeLeg(atmCall, qty), makeLeg(higherCall, -2 * qty)];
      if (!legs.length) { toast('这个到期日缺少可用的合约，换一个到期日试试。', true); return; }
      state.legs = legs;
      state.qtyTouched = true;
      renderStrategy();
      renderQuote();
      save();
      toast('组合已套用，可继续改数量或删除单腿。');
    };

    const changeCurrency = (currency) => {
      if (currency === state.currency) return;
      if (state.legs.length && !window.confirm('切换标的后当前策略会被清空，继续吗？')) return;
      state.currency = currency;
      state.data = null;
      state.expiry = null;
      state.strike = null;
      state.legs = [];
      state.qtyTouched = false;
      qtyInput.value = '';
      loadMarket();
    };

    expirySelect.addEventListener('change', () => {
      state.expiry = Number(expirySelect.value);
      state.strike = null;
      resetStrike();
      renderStrikes();
      renderQuote();
      scheduleChart();
      save();
    });
    strikeSelect.addEventListener('change', () => {
      state.strike = Number(strikeSelect.value);
      state.qtyTouched = false;
      renderQuote();
    });
    qtyInput.addEventListener('input', () => { state.qtyTouched = true; updateQtyHint(); });
    addBtn.addEventListener('click', addLeg);
    get('refresh').addEventListener('click', () => loadMarket());
    get('clear').addEventListener('click', () => {
      if (!state.legs.length) return;
      if (!window.confirm('清空当前策略的所有腿？')) return;
      state.legs = [];
      renderStrategy();
      save();
    });
    all('currency').forEach((button) => button.addEventListener('click', () => changeCurrency(button.dataset.obCurrency)));
    all('type').forEach((button) => button.addEventListener('click', () => {
      state.type = button.dataset.obType;
      all('type').forEach((item) => item.setAttribute('aria-pressed', String(item.dataset.obType === state.type)));
      state.strike = null;
      resetStrike();
      renderStrikes();
      renderQuote();
    }));
    all('side').forEach((button) => button.addEventListener('click', () => {
      state.side = button.dataset.obSide;
      all('side').forEach((item) => item.setAttribute('aria-pressed', String(item.dataset.obSide === state.side)));
    }));
    all('basis').forEach((button) => button.addEventListener('click', () => {
      state.basis = button.dataset.obBasis;
      all('basis').forEach((item) => item.setAttribute('aria-pressed', String(item.dataset.obBasis === state.basis)));
      element.classList.toggle('is-coin', state.basis === 'coin');
      renderMetrics();
      scheduleChart();
    }));
    all('qty-mode').forEach((button) => button.addEventListener('click', () => {
      const mode = button.dataset.obQtyMode;
      if (mode !== 'coin' && mode !== 'usd') return;
      if (mode === state.qtyMode) return;
      const coin = inputToCoin(qtyInput.value);
      state.qtyMode = mode;
      qtyInput.value = coin > 0 ? fmtQtyInput(coinToInput(coin)) : fmtQtyInput(meta().defaultQty);
      state.qtyTouched = true;
      renderQuote();
      save();
    }));

    all('view').forEach((button) => button.addEventListener('click', () => {
      const recommendation = COACH[button.dataset.obView];
      if (!recommendation) return;
      state.coachPreset = recommendation.preset;
      all('view').forEach((item) => item.setAttribute('aria-pressed', String(item.dataset.obView === button.dataset.obView)));
      get('coach-card').hidden = false;
      setText('coach-title', recommendation.title);
      setText('coach-badge', recommendation.badge);
      setText('coach-text', recommendation.text);
      get('coach-apply').disabled = !state.data;
    }));
    get('coach-dismiss').addEventListener('click', () => {
      state.coachPreset = null;
      get('coach-card').hidden = true;
      all('view').forEach((item) => item.setAttribute('aria-pressed', 'false'));
    });
    get('coach-apply').addEventListener('click', () => {
      if (!state.coachPreset) return;
      applyPreset(state.coachPreset);
    });

    element.querySelectorAll('[data-ob-preset]').forEach((button) => {
      button.addEventListener('click', () => applyPreset(button.dataset.obPreset));
    });

    (async () => {
      await loadSaved();
      renderAll();
      await loadMarket();
      if (state.mounted) state.refreshTimer = window.setInterval(() => loadMarket(), 60000);
    })();

    return () => {
      state.mounted = false;
      state.loadSeq += 1;
      window.clearTimeout(state.saveTimer);
      window.clearInterval(state.refreshTimer);
      if (chartFrame) window.cancelAnimationFrame(chartFrame);
    };
  },
};
