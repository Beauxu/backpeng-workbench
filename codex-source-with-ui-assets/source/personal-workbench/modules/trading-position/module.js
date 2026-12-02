/* 仓位计算器：USDT 本位。前端收集参数，后端 Decimal 计算。 */

const EXCHANGES = {
  binance: { name: '币安', fee: '0.05', discount: '0.04' },
  okx: { name: 'OKX', fee: '0.05', discount: '0.04' },
  bitget: { name: 'Bitget', fee: '0.06', discount: '0.03' },
  bybit: { name: 'Bybit', fee: '0.055', discount: '0.033' },
};

const fmt = (value, digits = 2) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
};

const fmtQty = (value, dp) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: dp, maximumFractionDigits: dp });
};

const fmtPrice = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1000) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return n.toLocaleString('en-US', { maximumFractionDigits: 8 });
};

const fmtPct = (value, digits = 2) => {
  const n = Number(value);
  return Number.isFinite(n) ? `${n.toFixed(digits)}%` : '—';
};

const autoPrecision = (symbol) => (symbol === 'BTC' ? 4 : symbol === 'ETH' ? 3 : 2);

const numOr = (element, key, fallback = 0) => {
  const n = Number(element.querySelector(`[data-pc="${key}"]`)?.value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export default {
  id: 'trading-position',
  apiVersion: 2,

  render() {
    const root = document.createElement('article');
    root.className = 'module-card pc-card';
    root.innerHTML = `
      <div class="module-card-head pc-head">
        <div>
          <h3 class="module-card-title">仓位计算器</h3>
          <p class="module-card-sub">USDT 本位 · 先定最大亏损，再按止损距离与双边手续费反推仓位</p>
        </div>
        <span class="pc-badge" data-pc-badge>待填入</span>
      </div>
      <form class="pc-form" data-pc-form autocomplete="off">
        <div class="pc-grid pc-grid-top">
          <div class="pc-field">
            <span>方向</span>
            <div class="pc-seg" data-pc-dir role="group" aria-label="方向">
              <button type="button" data-dir="long" aria-pressed="true">做多</button>
              <button type="button" data-dir="short" aria-pressed="false">做空</button>
            </div>
          </div>
          <label class="pc-field">
            <span>币种</span>
            <input data-pc="symbol" value="BTC" maxlength="20" spellcheck="false" aria-label="币种代码">
          </label>
          <label class="pc-field">
            <span>账户总额</span>
            <div class="pc-unit"><input data-pc="balance" value="10000" inputmode="decimal" aria-label="账户总额"><i>USDT</i></div>
          </label>
          <label class="pc-field">
            <span>单笔最大止损</span>
            <div class="pc-unit"><input data-pc="maxLoss" value="100" inputmode="decimal" aria-label="单笔最大止损"><i>USDT</i></div>
            <div class="pc-quick" data-pc-risk>
              <button type="button" data-risk="0.5">0.5%</button>
              <button type="button" data-risk="1">1%</button>
              <button type="button" data-risk="2">2%</button>
            </div>
          </label>
        </div>
        <div class="pc-grid pc-grid-prices">
          <div class="pc-field pc-entry-field">
            <span>开仓价</span>
            <button type="button" class="pc-quote" data-pc-quote>取现价</button>
            <input data-pc="entry" inputmode="decimal" placeholder="例如 100000" aria-label="开仓价">
          </div>
          <label class="pc-field">
            <span>止损价</span>
            <input data-pc="stop" inputmode="decimal" placeholder="做多低于开仓价" aria-label="止损价">
          </label>
          <label class="pc-field">
            <span>止盈价</span>
            <input data-pc="target" inputmode="decimal" placeholder="做多高于开仓价" aria-label="止盈价">
          </label>
        </div>
        <div class="pc-lev-block">
          <div class="pc-lev-head"><span>杠杆</span><small>真实杠杆按仓位自动折算</small></div>
          <div class="pc-lev-control">
            <input type="range" min="1" max="100" step="1" value="10" data-pc="levRange" aria-label="杠杆滑块">
            <div class="pc-unit pc-lev-input"><input data-pc="leverage" value="10" inputmode="decimal" aria-label="杠杆"><i>×</i></div>
          </div>
          <div class="pc-chips" data-pc-lev-chips>
            ${[1, 3, 5, 10, 20].map((x) => `<button type="button" data-lev="${x}">${x}×</button>`).join('')}
          </div>
        </div>
        <details class="pc-advanced">
          <summary>费率与数量精度 <span data-pc-fee-hint>0.05% / 0.04%</span></summary>
          <div class="pc-adv-grid">
            <label class="pc-field">
              <span>交易所参考</span>
              <select data-pc="exchange">
                ${Object.entries(EXCHANGES).map(([key, ex]) => `<option value="${key}">${ex.name}</option>`).join('')}
              </select>
            </label>
            <label class="pc-field">
              <span>单边 Taker</span>
              <div class="pc-unit"><input data-pc="fee" value="0.05" inputmode="decimal" aria-label="单边手续费率"><i>%</i></div>
            </label>
            <label class="pc-field">
              <span>优惠后</span>
              <div class="pc-unit"><input data-pc="discount" value="0.04" inputmode="decimal" aria-label="优惠后手续费率"><i>%</i></div>
            </label>
            <label class="pc-field">
              <span>数量小数位</span>
              <div class="pc-unit"><input data-pc="qtyPrecision" value="4" inputmode="numeric" aria-label="数量小数位"><i>位</i></div>
            </label>
          </div>
          <div class="pc-adv-grid pc-adv-grid-spec">
            <label class="pc-field">
              <span>合约面值 <small>1 = 按币数量</small></span>
              <div class="pc-unit"><input data-pc="contractSize" value="1" inputmode="decimal" aria-label="合约面值，币每张"><i>币/张</i></div>
            </label>
            <label class="pc-field">
              <span>最小下单量</span>
              <div class="pc-unit"><input data-pc="minQty" value="0" inputmode="decimal" aria-label="最小下单量，张"><i>张</i></div>
            </label>
            <label class="pc-field">
              <span>最小名义价值</span>
              <div class="pc-unit"><input data-pc="minNotional" value="0" inputmode="decimal" aria-label="最小名义价值 USDT"><i>USDT</i></div>
            </label>
            <label class="pc-field">
              <span>单边滑点</span>
              <div class="pc-unit"><input data-pc="slippage" value="0" inputmode="decimal" aria-label="单边滑点 bps"><i>bps</i></div>
            </label>
          </div>
        </details>
        <p class="pc-error" data-pc-error role="alert" hidden></p>
      </form>
      <div class="pc-main">
        <section class="pc-hero-card" data-pc-hero>
          <div class="pc-coin-row"><b data-pc-symbol>BTC</b><span>/ USDT</span><i data-pc-dir-label>做多</i></div>
          <div class="pc-hero-label">仓位价值</div>
          <div class="pc-hero-value"><b data-pc-notional>—</b><small>USDT</small></div>
          <div class="pc-real-lev">
            <span>真实杠杆</span>
            <b data-pc-efflev>—</b>
            <small data-pc-efflev-note>—</small>
          </div>
          <div class="pc-hero-foot">
            <div><span>所需保证金</span><b data-pc-margin>—</b></div>
            <div><span>下单数量</span><b data-pc-qty>—</b><small data-pc-contracts>—</small></div>
          </div>
        </section>
        <section class="pc-chart">
          <div class="pc-chart-head">
            <div><h4>交易盈亏图</h4><small>按价格比例排列</small></div>
            <div class="pc-rr"><span>盈亏比</span><b data-pc-rr>—</b><small>亏损 : 盈利</small></div>
          </div>
          <div class="pc-map" data-pc-map>
            <div class="pc-track">
              <div class="pc-zone is-loss" data-pc-zone-loss></div>
              <div class="pc-zone is-profit" data-pc-zone-profit></div>
              <div class="pc-entry-dot" data-pc-entry-dot></div>
              <div class="pc-entry-pill" data-pc-entry-pill>开仓 <b>—</b></div>
            </div>
            <div class="pc-map-boxes">
              <div class="pc-map-box is-loss" data-pc-stop-box>
                <div class="pc-box-head"><span>止损价</span><b>—</b></div>
                <strong>—</strong>
                <small>预计亏损 · USDT</small>
              </div>
              <div class="pc-map-box is-profit" data-pc-target-box>
                <div class="pc-box-head"><span>止盈价</span><b>—</b></div>
                <strong>—</strong>
                <small>预计盈利 · USDT</small>
              </div>
            </div>
          </div>
          <p class="pc-fee-note" data-pc-fee>双边手续费 — · 优惠后 —</p>
          <div class="pc-checks" data-pc-checks></div>
          <div class="pc-alerts" data-pc-alerts></div>
        </section>
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const form = element.querySelector('[data-pc-form]');
    const get = (key) => element.querySelector(`[data-pc="${key}"]`);
    const state = { direction: 'long', qtyTouched: false, seq: 0, timer: null };
    const errorBox = element.querySelector('[data-pc-error]');
    const badge = element.querySelector('[data-pc-badge]');
    const alerts = element.querySelector('[data-pc-alerts]');
    const checks = element.querySelector('[data-pc-checks]');
    const feeHint = element.querySelector('[data-pc-fee-hint]');
    const quoteBtn = element.querySelector('[data-pc-quote]');
    const levRange = get('levRange');
    const levInput = get('leverage');
    const priceKeys = ['entry', 'stop', 'target'];

    const setDirection = (dir) => {
      state.direction = dir;
      element.classList.toggle('is-short', dir === 'short');
      element.classList.toggle('is-long', dir === 'long');
      element.querySelectorAll('[data-dir]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.dir === dir));
      });
      element.querySelector('[data-pc-dir-label]').textContent = dir === 'long' ? '做多' : '做空';
      get('stop').placeholder = dir === 'long' ? '做多低于开仓价' : '做空高于开仓价';
      get('target').placeholder = dir === 'long' ? '做多高于开仓价' : '做空低于开仓价';
    };

    const payload = () => ({
      symbol: get('symbol').value.trim().toUpperCase(),
      direction: state.direction,
      balance: get('balance').value,
      maxLoss: get('maxLoss').value,
      entry: get('entry').value,
      stop: get('stop').value,
      target: get('target').value,
      leverage: get('leverage').value,
      fee: get('fee').value,
      discount: get('discount').value,
      qtyPrecision: get('qtyPrecision').value,
    });

    const showError = (message) => {
      errorBox.hidden = false;
      errorBox.textContent = message;
    };

    const clearError = () => {
      errorBox.hidden = true;
      errorBox.textContent = '';
    };

    const setLeverage = (value, source) => {
      const n = Math.min(100, Math.max(1, Number(value) || 1));
      if (source !== 'range') levRange.value = String(n);
      if (source !== 'input') levInput.value = String(n);
      request();
    };

    const resetEmpty = () => {
      element.classList.add('is-empty');
      badge.classList.remove('is-warn');
      element.querySelector('[data-pc-notional]').textContent = '—';
      element.querySelector('[data-pc-efflev]').textContent = '—';
      element.querySelector('[data-pc-efflev-note]').textContent = '—';
      element.querySelector('[data-pc-margin]').textContent = '—';
      element.querySelector('[data-pc-qty]').textContent = '—';
      element.querySelector('[data-pc-contracts]').textContent = '—';
      element.querySelector('[data-pc-rr]').textContent = '—';
      element.querySelector('[data-pc-entry-pill] b').textContent = '—';
      element.querySelectorAll('[data-pc-stop-box] b, [data-pc-target-box] b').forEach((node) => { node.textContent = '—'; });
      element.querySelector('[data-pc-stop-box] strong').textContent = '—';
      element.querySelector('[data-pc-target-box] strong').textContent = '—';
      element.querySelector('[data-pc-zone-loss]').style.width = '0';
      element.querySelector('[data-pc-zone-profit]').style.width = '0';
      element.querySelector('[data-pc-entry-dot]').style.left = '50%';
      element.querySelector('[data-pc-entry-pill]').style.left = '50%';
      checks.replaceChildren();
      alerts.replaceChildren();
      feeHint.textContent = `${get('fee').value}% / ${get('discount').value}%`;
    };

    const renderChecks = (data) => {
      const chips = [
        { text: `保证金占比 ${fmtPct(data.marginPct)}`, warn: Number(data.marginPct) > 30 },
        { text: `止损距离 ${fmtPct(data.distancePct)}`, warn: false },
        { text: `盈亏比 1:${fmt(data.rr, 2)}`, warn: Number(data.rr) < 3 },
        { text: `数量精度 ${data.qtyPrecision} 位`, warn: false },
      ];
      if (numOr(element, 'slippage', 0) > 0) {
        chips.push({ text: `滑点 ${fmt(Number(data.notional) * numOr(element, 'slippage', 0) / 10000 * 2, 2)}`, warn: false });
      }
      checks.replaceChildren();
      for (const chip of chips) {
        const node = document.createElement('span');
        node.className = `pc-check${chip.warn ? ' is-warn' : ''}`;
        node.textContent = chip.text;
        checks.append(node);
      }
    };

    const render = (data) => {
      if (!data.ok) {
        badge.textContent = '待完善';
        showError((data.errors || []).map((item) => item.message).join('；') || '请检查输入。');
        return;
      }
      clearError();
      element.classList.remove('is-empty');
      badge.textContent = '已计算';
      setDirection(data.direction);
      element.querySelector('[data-pc-symbol]').textContent = data.symbol;
      element.querySelector('[data-pc-notional]').textContent = fmt(data.notional, 2);
      element.querySelector('[data-pc-efflev]').textContent = `${fmt(data.effectiveLeverage, 2)}×`;
      element.querySelector('[data-pc-efflev-note]').textContent = `${fmt(data.notional, 2)} ÷ ${fmt(get('balance').value, 2)}`;
      element.querySelector('[data-pc-margin]').textContent = fmt(data.margin, 2);
      const contractSize = Math.max(1e-12, numOr(element, 'contractSize', 1) || 1);
      const contracts = Number(data.qty) / contractSize;
      const minQty = numOr(element, 'minQty', 0);
      const minNotional = numOr(element, 'minNotional', 0);
      const slippageBps = numOr(element, 'slippage', 0);
      const contractNote = (contractSize !== 1 || minQty > 0) ? `≈ ${fmt(contracts, 2)} 张` : '按币数量';
      element.querySelector('[data-pc-qty]').textContent = `${fmtQty(data.qty, data.qtyPrecision)} ${data.symbol}`;
      element.querySelector('[data-pc-contracts]').textContent = contractNote;
      element.querySelector('[data-pc-rr]').textContent = `1 : ${fmt(data.rr, 2)}`;
      const slippageCost = Number(data.notional) * (slippageBps / 10000) * 2;
      element.querySelector('[data-pc-entry-pill] b').textContent = fmtPrice(data.entry);
      element.querySelector('[data-pc-fee]').textContent = `双边手续费 ${fmt(data.fees, 2)} USDT · 优惠后多赚 ${fmt(data.feeSavings, 2)} USDT${slippageBps > 0 ? ` · 滑点成本 ${fmt(slippageCost, 2)} USDT · 含滑点风险 ${fmt(Number(data.loss) + slippageCost, 2)} USDT` : ` · 实际风险 ${fmt(data.loss, 2)} USDT`}`;
      feeHint.textContent = `${get('fee').value}% / ${get('discount').value}%`;

      const stop = Number(data.stop);
      const entry = Number(data.entry);
      const target = Number(data.target);
      const low = Math.min(stop, target);
      const high = Math.max(stop, target);
      const span = high - low || 1;
      const stopPct = Math.max(0, Math.min(100, ((stop - low) / span) * 100));
      const entryPct = Math.max(0, Math.min(100, ((entry - low) / span) * 100));
      const targetPct = Math.max(0, Math.min(100, ((target - low) / span) * 100));
      const lossStart = Math.min(stopPct, entryPct);
      const lossWidth = Math.abs(entryPct - stopPct);
      const profitStart = Math.min(targetPct, entryPct);
      const profitWidth = Math.abs(targetPct - entryPct);

      const stopBox = element.querySelector('[data-pc-stop-box]');
      const targetBox = element.querySelector('[data-pc-target-box]');
      stopBox.querySelector('b').textContent = fmtPrice(data.stop);
      stopBox.querySelector('strong').textContent = `−${fmt(data.loss, 2)}`;
      targetBox.querySelector('b').textContent = fmtPrice(data.target);
      targetBox.querySelector('strong').textContent = `+${fmt(data.profit, 2)}`;
      stopBox.style.order = stop < target ? '0' : '1';
      targetBox.style.order = stop < target ? '1' : '0';

      const lossZone = element.querySelector('[data-pc-zone-loss]');
      const profitZone = element.querySelector('[data-pc-zone-profit]');
      lossZone.style.left = `${lossStart}%`;
      lossZone.style.width = `${lossWidth}%`;
      profitZone.style.left = `${profitStart}%`;
      profitZone.style.width = `${profitWidth}%`;
      element.querySelector('[data-pc-entry-dot]').style.left = `${entryPct}%`;
      element.querySelector('[data-pc-entry-pill]').style.left = `${entryPct}%`;

      renderChecks(data);
      alerts.replaceChildren();
      const specWarnings = [];
      if (minQty > 0 && contracts + 1e-12 < minQty) {
        specWarnings.push(`合约张数 ${fmt(contracts, 2)} 张，低于最小下单量 ${fmt(minQty, 2)} 张。`);
      }
      if (minNotional > 0 && Number(data.notional) < minNotional) {
        specWarnings.push(`名义价值 ${fmt(data.notional, 2)} USDT，低于最小名义价值 ${fmt(minNotional, 2)} USDT。`);
      }
      if (specWarnings.length) {
        badge.textContent = '需调整';
        badge.classList.add('is-warn');
      } else {
        badge.classList.remove('is-warn');
      }
      for (const item of [...(data.alerts || []), ...specWarnings.map((text) => ({ level: 'warn', text }))]) {
        const row = document.createElement('p');
        row.className = `pc-alert ${item.level}`;
        row.textContent = item.text;
        alerts.append(row);
      }
    };

    const request = () => {
      window.clearTimeout(state.timer);
      const ready = priceKeys.every((key) => get(key).value.trim() !== '');
      if (!ready) {
        clearError();
        badge.textContent = '待填入';
        resetEmpty();
        return;
      }
      state.timer = window.setTimeout(async () => {
        const seq = ++state.seq;
        try {
          const data = await ctx.api('/api/tools/position', 'POST', payload());
          if (seq === state.seq && element.isConnected) render(data);
        } catch (err) {
          if (seq !== state.seq) return;
          badge.textContent = '计算失败';
          showError(err.message || '计算服务暂时不可用。');
        }
      }, 120);
    };

    element.querySelectorAll('[data-dir]').forEach((button) => {
      button.addEventListener('click', () => {
        setDirection(button.dataset.dir);
        request();
      });
    });

    element.querySelectorAll('[data-risk]').forEach((button) => {
      button.addEventListener('click', () => {
        const balance = Number(get('balance').value);
        const pct = Number(button.dataset.risk);
        if (Number.isFinite(balance) && balance > 0) {
          get('maxLoss').value = (balance * pct / 100).toFixed(2);
          request();
        }
      });
    });

    levRange.addEventListener('input', () => setLeverage(levRange.value, 'range'));
    levInput.addEventListener('input', () => setLeverage(levInput.value, 'input'));
    element.querySelectorAll('[data-lev]').forEach((button) => {
      button.addEventListener('click', () => setLeverage(button.dataset.lev, 'chip'));
    });

    get('exchange').addEventListener('change', () => {
      const preset = EXCHANGES[get('exchange').value];
      if (preset) {
        get('fee').value = preset.fee;
        get('discount').value = preset.discount;
      }
      request();
    });

    get('symbol').addEventListener('input', () => {
      if (!state.qtyTouched) get('qtyPrecision').value = String(autoPrecision(get('symbol').value.trim().toUpperCase()));
      request();
    });
    get('qtyPrecision').addEventListener('input', () => { state.qtyTouched = true; });

    form.addEventListener('input', (event) => {
      if (event.target.matches('input[data-pc], select[data-pc]')) request();
    });
    form.addEventListener('submit', (event) => event.preventDefault());

    quoteBtn.addEventListener('click', async () => {
      const symbol = get('symbol').value.trim().toUpperCase();
      if (!symbol) {
        showError('先填写币种代码。');
        return;
      }
      quoteBtn.disabled = true;
      quoteBtn.textContent = '取价中…';
      try {
        let items = (await ctx.api(`/api/trading/quotes?symbols=${encodeURIComponent(symbol)}&market=swap`)).items || [];
        let row = items.find((item) => item.symbol === symbol && item.price);
        if (!row) {
          items = (await ctx.api(`/api/trading/quotes?symbols=${encodeURIComponent(symbol)}&market=spot`)).items || [];
          row = items.find((item) => item.symbol === symbol && item.price);
        }
        if (!row?.price) throw new Error('没有取到这个币种的报价，请手动填写。');
        get('entry').value = String(row.price);
        request();
      } catch (err) {
        showError(err.message || '取价失败，请手动填写。');
      } finally {
        quoteBtn.disabled = false;
        quoteBtn.textContent = '取现价';
      }
    });

    setDirection('long');
    request();
    return () => {
      window.clearTimeout(state.timer);
      state.seq += 1;
    };
  },
};
