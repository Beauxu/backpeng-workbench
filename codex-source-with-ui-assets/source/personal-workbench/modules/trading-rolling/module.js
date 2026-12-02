/* 滚仓计算器：USDT 本位。每一级独立杠杆，开仓价默认沿用上级目标价，也可手动覆盖。 */

const EXCHANGES = {
  binance: { name: '币安', fee: '0.05', discount: '0.04' },
  okx: { name: 'OKX', fee: '0.05', discount: '0.04' },
  bitget: { name: 'Bitget', fee: '0.06', discount: '0.03' },
  bybit: { name: 'Bybit', fee: '0.055', discount: '0.033' },
};

const DEFAULT_LEVELS = [25, 20, 20, 15, 10, 5, 3, 2, 2, 2, 2, 2];
const DEFAULT_SYMBOL = 'DOGE';
const COINS = ['BTC', 'ETH', 'SOL', 'DOGE', 'BNB', 'XRP', 'ADA', 'AVAX', 'LINK', 'TON', 'SUI', 'PEPE', 'WIF'];

const fmt = (value, digits = 2) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  return n.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
};

const fmtQty = (value) => {
  const n = Number(value);
  if (!Number.isFinite(n)) return '—';
  if (n >= 1e9) return `${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `${(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return n.toLocaleString('en-US', { maximumFractionDigits: 2 });
  if (n >= 1) return n.toLocaleString('en-US', { maximumFractionDigits: 4 });
  return n.toPrecision(4);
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
  return Number.isFinite(n) ? `${n >= 0 ? '+' : ''}${n.toFixed(digits)}%` : '—';
};

const parsePositive = (value) => {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : null;
};

const numOr = (element, key, fallback = 0) => {
  const n = Number(element.querySelector(`[data-rc="${key}"]`)?.value);
  return Number.isFinite(n) && n >= 0 ? n : fallback;
};

export default {
  id: 'trading-rolling',
  apiVersion: 2,

  render() {
    const root = document.createElement('article');
    root.className = 'module-card rc-card';
    root.innerHTML = `
      <div class="module-card-head rc-head">
        <div>
          <h3 class="module-card-title">滚仓计算器</h3>
          <p class="module-card-sub">USDT 本位 · 每级毛盈利 100% 后本金全额滚入，杠杆逐级可调</p>
        </div>
        <div class="rc-head-actions">
          <button type="button" class="rc-ghost" data-rc="example">填入示例</button>
          <button type="button" class="rc-ghost" data-rc="reset">恢复默认</button>
        </div>
      </div>
      <form class="rc-form" data-rc-form autocomplete="off">
        <div class="rc-grid rc-grid-main">
          <label class="rc-field">
            <span>币种</span>
            <input data-rc="symbol" list="rc-coins" value="${DEFAULT_SYMBOL}" maxlength="20" spellcheck="false" aria-label="币种">
            <datalist id="rc-coins">${COINS.map((coin) => `<option value="${coin}"></option>`).join('')}</datalist>
          </label>
          <label class="rc-field">
            <span>首次开仓价</span>
            <div class="rc-unit"><input data-rc="price" value="0.1" inputmode="decimal" aria-label="首次开仓价"><i>USDT</i></div>
          </label>
          <label class="rc-field">
            <span>初始本金</span>
            <div class="rc-unit"><input data-rc="capital" value="1000" inputmode="decimal" aria-label="初始本金"><i>USDT</i></div>
          </label>
          <label class="rc-field">
            <span>第一级杠杆 <small>后续每级可单独修改</small></span>
            <div class="rc-unit"><input data-rc="initialLeverage" value="${DEFAULT_LEVELS[0]}" inputmode="numeric" aria-label="第一级杠杆"><i>×</i></div>
          </label>
        </div>
        <div class="rc-grid rc-grid-sub">
          <div class="rc-field">
            <span>方向</span>
            <div class="rc-seg" data-rc-dir role="group" aria-label="方向">
              <button type="button" data-dir="long" aria-pressed="true">做多</button>
              <button type="button" data-dir="short" aria-pressed="false">做空</button>
            </div>
          </div>
          <label class="rc-field">
            <span>交易所参考</span>
            <select data-rc="exchange">
              ${Object.entries(EXCHANGES).map(([key, ex]) => `<option value="${key}">${ex.name}</option>`).join('')}
            </select>
          </label>
          <label class="rc-field">
            <span>单边 Taker</span>
            <div class="rc-unit"><input data-rc="fee" value="0.05" inputmode="decimal" aria-label="单边手续费率"><i>%</i></div>
          </label>
          <label class="rc-field">
            <span>优惠后</span>
            <div class="rc-unit"><input data-rc="discount" value="0.04" inputmode="decimal" aria-label="优惠后费率"><i>%</i></div>
          </label>
        </div>
        <p class="rc-form-note">USDT 本位：本金、盈亏、手续费均以 USDT 计；每级只把「毛盈利」滚入下一级，手续费单列。</p>
        <details class="rc-advanced">
          <summary>合约规格与滑点 <span data-rc="spec-hint">1 币/张 · 0 bps</span></summary>
          <div class="rc-adv-grid">
            <label class="rc-field">
              <span>合约面值 <small>1 = 按币数量</small></span>
              <div class="rc-unit"><input data-rc="contractSize" value="1" inputmode="decimal" aria-label="合约面值，币每张"><i>币/张</i></div>
            </label>
            <label class="rc-field">
              <span>最小下单量</span>
              <div class="rc-unit"><input data-rc="minQty" value="0" inputmode="decimal" aria-label="最小下单量，张"><i>张</i></div>
            </label>
            <label class="rc-field">
              <span>最小名义价值</span>
              <div class="rc-unit"><input data-rc="minNotional" value="0" inputmode="decimal" aria-label="最小名义价值 USDT"><i>USDT</i></div>
            </label>
            <label class="rc-field">
              <span>单边滑点</span>
              <div class="rc-unit"><input data-rc="slippage" value="0" inputmode="decimal" aria-label="单边滑点 bps"><i>bps</i></div>
            </label>
          </div>
        </details>
        <p class="rc-error" data-rc="error" role="alert" hidden></p>
      </form>
      <section class="rc-hero">
        <div class="rc-hero-main">
          <div class="rc-hero-label">完成后资产 <span>未扣手续费</span><i>模型推演</i></div>
          <div class="rc-hero-value"><b data-rc="final">—</b><small>USDT</small></div>
          <p class="rc-hero-sub" data-rc="summary">—</p>
        </div>
        <div class="rc-hero-metrics">
          <div><span>初始资产</span><b data-rc="initial">—</b></div>
          <div><span>资产倍数</span><b data-rc="multiple" class="is-lime">—</b></div>
          <div><span>最终目标价</span><b data-rc="finalPrice">—</b></div>
          <div><span>首尾价格变化</span><b data-rc="priceChange" class="is-lime">—</b></div>
          <div><span>累计手续费</span><b data-rc="fees">—</b></div>
          <div><span>扣费后资产</span><b data-rc="net">—</b></div>
        </div>
        <div class="rc-spark-wrap">
          <span>资产曲线 · 对数</span>
          <svg class="rc-spark" viewBox="0 0 180 64" preserveAspectRatio="none" aria-hidden="true">
            <path data-rc="spark-fill" d="" fill="rgba(217, 243, 106, 0.12)"></path>
            <path data-rc="spark-line" d="" fill="none" stroke="#d9f36a" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"></path>
          </svg>
          <small data-rc="spark-note">按每级完成后资产</small>
        </div>
      </section>
      <div class="rc-path-head">
        <div><h4>滚仓路径</h4><span class="rc-count" data-rc="count">8 级</span><span class="rc-mode">USDT 本位 · 做多</span></div>
        <span class="rc-scroll-hint">↕ 可滚动</span>
        <button type="button" class="rc-add" data-rc="add">＋ 添加一级</button>
      </div>
      <div class="rc-table-wrap">
        <table class="rc-table">
          <thead>
            <tr>
              <th>级</th>
              <th>开仓价</th>
              <th>目标价 / 涨幅</th>
              <th>杠杆</th>
              <th>本级本金</th>
              <th>名义价值</th>
              <th>完成后资产</th>
              <th>手续费</th>
              <th></th>
            </tr>
          </thead>
          <tbody data-rc="rows"></tbody>
        </table>
      </div>
      <p class="rc-warnings" data-rc="warnings" hidden></p>
      <p class="rc-foot" data-rc="foot">每级以结算本金毛盈利 100% 为目标，手续费单列，未从本金扣除。</p>`;
    return root;
  },

  mount(element, ctx) {
    const get = (key) => element.querySelector(`[data-rc="${key}"]`);
    const state = { levels: [], direction: 'long', timer: null, seq: 0, symbol: DEFAULT_SYMBOL };
    const errorBox = get('error');

    const setDirection = (dir) => {
      state.direction = dir;
      element.classList.toggle('is-short', dir === 'short');
      element.classList.toggle('is-long', dir === 'long');
      element.querySelectorAll('[data-dir]').forEach((button) => {
        button.setAttribute('aria-pressed', String(button.dataset.dir === dir));
      });
      const mode = element.querySelector('.rc-mode');
      if (mode) mode.textContent = `USDT 本位 · ${dir === 'long' ? '做多' : '做空'}`;
    };

    const setDefaultLevels = () => DEFAULT_LEVELS.map((leverage) => ({ leverage, entry: '' }));

    const payload = () => ({
      symbol: get('symbol').value.trim().toUpperCase(),
      coin: get('symbol').value.trim().toUpperCase(),
      mode: 'usdt',
      direction: state.direction,
      price: get('price').value,
      capital: get('capital').value,
      fee: get('fee').value,
      discount: get('discount').value,
      exchange: get('exchange').value,
      levels: state.levels.map((level) => ({ leverage: level.leverage, entry: level.entry })),
    });

    const showError = (message) => {
      errorBox.hidden = false;
      errorBox.textContent = message;
    };

    const clearError = () => {
      errorBox.hidden = true;
      errorBox.textContent = '';
    };

    const resetResults = () => {
      get('final').textContent = '—';
      get('initial').textContent = '—';
      get('multiple').textContent = '—';
      get('finalPrice').textContent = '—';
      get('priceChange').textContent = '—';
      get('fees').textContent = '—';
      get('net').textContent = '—';
      get('summary').textContent = '填写价格与本金后开始计算';
      get('count').textContent = '—';
      get('spark-line').setAttribute('d', '');
      get('spark-fill').setAttribute('d', '');
      get('spark-note').textContent = '按每级完成后资产';
      get('rows').replaceChildren();
      get('warnings').hidden = true;
      get('warnings').textContent = '';
      get('foot').textContent = '每级以结算本金毛盈利 100% 为目标，手续费单列，未从本金扣除；模型假设每级均达到目标，不代表收益承诺。';
    };

    const request = () => {
      window.clearTimeout(state.timer);
      if (!parsePositive(get('price').value) || !parsePositive(get('capital').value)) {
        clearError();
        resetResults();
        return;
      }
      state.timer = window.setTimeout(async () => {
        const seq = ++state.seq;
        try {
          const data = await ctx.api('/api/tools/rolling', 'POST', payload());
          if (seq === state.seq && element.isConnected) render(data);
        } catch (err) {
          if (seq !== state.seq) return;
          resetResults();
          showError(err.message || '计算服务暂时不可用。');
        }
      }, 150);
    };

    const drawSpark = (rows) => {
      const line = get('spark-line');
      const fill = get('spark-fill');
      const values = rows.map((row) => Number(row.afterUsd)).filter((n) => Number.isFinite(n) && n > 0);
      if (values.length < 2) {
        line.setAttribute('d', '');
        fill.setAttribute('d', '');
        return;
      }
      const logs = values.map((value) => Math.log10(value));
      const min = Math.min(...logs);
      const max = Math.max(...logs);
      const span = max - min || 1;
      const points = logs.map((value, index) => {
        const x = 4 + (index / (logs.length - 1)) * 172;
        const y = 56 - ((value - min) / span) * 46;
        return [x, y];
      });
      const d = points.map(([x, y], index) => `${index === 0 ? 'M' : 'L'}${x.toFixed(1)} ${y.toFixed(1)}`).join(' ');
      line.setAttribute('d', d);
      fill.setAttribute('d', `${d} L176 60 L4 60 Z`);
    };

    const render = (data) => {
      if (!data.ok) {
        resetResults();
        showError((data.errors || []).map((item) => item.message).join('；') || '请检查输入。');
        return;
      }
      clearError();
      get('final').textContent = fmt(data.finalUsd, 2);
      get('initial').textContent = `${fmt(data.initialUsd, 2)} USDT`;
      get('multiple').textContent = `${fmt(data.multiple, 2)}×`;
      get('finalPrice').textContent = fmtPrice(data.finalTarget);
      get('priceChange').textContent = fmtPct(data.priceChangePct);
      get('fees').textContent = `${fmt(data.totalFeeDiscountUsd, 2)} USDT`;
      get('net').textContent = `${fmt(data.netUsd, 2)} USDT`;
      get('count').textContent = `${data.rows.length} 级`;
      const finalQty = Number(data.finalUsd) / Number(data.finalTarget);
      get('summary').textContent = `${state.direction === 'long' ? '做多' : '做空'} · ${data.rows.length} 级完成 · 最终持仓约 ${fmtQty(finalQty)} ${data.coin}`;
      get('spark-note').textContent = `${fmt(data.initialUsd, 0)} → ${fmt(data.finalUsd, 0)} USDT · 对数刻度`;

      drawSpark(data.rows);
      const contractSize = Math.max(1e-12, numOr(element, 'contractSize', 1) || 1);
      const minQty = numOr(element, 'minQty', 0);
      const minNotional = numOr(element, 'minNotional', 0);
      const slippageBps = numOr(element, 'slippage', 0);
      const warnings = [];
      get('spec-hint').textContent = `${fmt(contractSize, 4)} 币/张 · ${fmt(slippageBps, 0)} bps`;
      const tbody = get('rows');
      tbody.replaceChildren();
      for (const row of data.rows) {
        const index = row.index;
        const tr = document.createElement('tr');
        tr.className = index === 0 ? 'is-first' : '';
        const autoLabel = index === 0 ? '首次开仓' : row.overridden ? '手动覆盖' : '沿用上级';
        tr.innerHTML = `
          <td class="rc-stage"><span>${String(index + 1).padStart(2, '0')}</span></td>
          <td class="rc-entry-cell">
            <input class="rc-entry" data-row="${index}" value="${row.entry}" inputmode="decimal" aria-label="第 ${index + 1} 级开仓价" ${index === 0 ? 'readonly title="以上方首次开仓价为准"' : ''}>
            <small>${autoLabel}</small>
          </td>
          <td class="rc-target-cell"><b>${fmtPrice(row.target)}</b><small>${fmtPct(row.movePct)}</small></td>
          <td class="rc-level-cell">
            <input class="rc-level" data-row="${index}" value="${row.leverage}" inputmode="numeric" aria-label="第 ${index + 1} 级杠杆">
            <i>×</i>
          </td>
          <td class="rc-num">${fmt(row.principal, 2)}</td>
          <td class="rc-num rc-muted">${fmt(row.notional, 2)}<small>${(contractSize !== 1 || minQty > 0) ? `≈ ${fmt(Number(row.quantity) / contractSize, 2)} 张` : `${fmtQty(row.quantity)} ${data.coin}`}</small></td>
          <td class="rc-num rc-after"><b>${fmt(row.afterUsd, 2)}</b><small>${fmt(row.pnl, 2)}</small></td>
          <td class="rc-fee"><span>${fmt(row.feeDiscount, 2)}</span><small>${fmt(row.feeOriginal, 2)}</small></td>
          <td class="rc-actions">
            ${index > 0 ? `<button type="button" class="rc-icon" data-reset-entry="${index}" title="恢复沿用上级">↺</button>` : ''}
            <button type="button" class="rc-icon rc-del" data-del="${index}" title="删除这一级" ${index === 0 || data.rows.length <= 1 ? 'disabled' : ''}>×</button>
          </td>`;
        tbody.append(tr);
      }
      for (const row of data.rows) {
        const contracts = Number(row.quantity) / contractSize;
        if (minQty > 0 && contracts + 1e-12 < minQty) {
          warnings.push(`第 ${row.index + 1} 级 ${fmt(contracts, 2)} 张 < 最小 ${fmt(minQty, 2)} 张`);
        }
        if (minNotional > 0 && Number(row.notional) < minNotional) {
          warnings.push(`第 ${row.index + 1} 级名义 ${fmt(row.notional, 2)} < 最小 ${fmt(minNotional, 2)} USDT`);
        }
      }
      get('warnings').hidden = warnings.length === 0;
      get('warnings').textContent = warnings.length ? `${warnings.slice(0, 3).join('；')}${warnings.length > 3 ? `；另 ${warnings.length - 3} 项` : ''}` : '';
      const slippageCost = data.rows.reduce((sum, row) => sum + Number(row.notional), 0) * (slippageBps / 10000) * 2;
      get('foot').textContent = `每级以结算本金毛盈利 100% 为目标，手续费单列，未从本金扣除；累计优惠 ${fmt(data.savingsUsd, 2)} USDT，扣费后资产 ${fmt(data.netUsd, 2)} USDT${slippageBps > 0 ? `；按 ${fmt(slippageBps, 0)} bps 滑点，全程约 ${fmt(slippageCost, 2)} USDT` : ''}。模型假设每级均达到目标，不代表收益承诺。`;
      get('initialLeverage').value = String(state.levels[0]?.leverage ?? DEFAULT_LEVELS[0]);
    };

    const setInitialLeverage = (value) => {
      const n = Math.max(1, Math.min(100, Number(value) || 1));
      if (!state.levels.length) state.levels = setDefaultLevels();
      state.levels[0].leverage = String(n);
      const rowInput = element.querySelector(`.rc-level[data-row="0"]`);
      if (rowInput) rowInput.value = String(n);
      get('initialLeverage').value = String(n);
      request();
    };


    get('initialLeverage').addEventListener('input', (event) => setInitialLeverage(event.target.value));
    get('exchange').addEventListener('change', () => {
      const preset = EXCHANGES[get('exchange').value];
      if (preset) {
        get('fee').value = preset.fee;
        get('discount').value = preset.discount;
      }
      request();
    });

    element.querySelectorAll('[data-dir]').forEach((button) => {
      button.addEventListener('click', () => {
        setDirection(button.dataset.dir);
        request();
      });
    });

    get('add').addEventListener('click', () => {
      state.levels.push({ leverage: '2', entry: '' });
      request();
    });

    get('reset').addEventListener('click', () => {
      state.levels = setDefaultLevels();
      get('symbol').value = DEFAULT_SYMBOL;
      get('price').value = '0.1';
      get('capital').value = '1000';
      get('fee').value = '0.05';
      get('discount').value = '0.04';
      get('initialLeverage').value = String(DEFAULT_LEVELS[0]);
      setDirection('long');
      request();
    });

    get('example').addEventListener('click', () => {
      state.levels = [20, 15, 10, 8, 5, 3, 2, 2].map((leverage) => ({ leverage: String(leverage), entry: '' }));
      get('symbol').value = 'BTC';
      get('price').value = '100000';
      get('capital').value = '1000';
      get('initialLeverage').value = '20';
      setDirection('long');
      request();
    });

    element.querySelector('[data-rc-form]').addEventListener('input', (event) => {
      if (event.target.matches('input[data-rc], select[data-rc]')) request();
    });
    element.querySelector('[data-rc-form]').addEventListener('submit', (event) => event.preventDefault());

    // 表格事件用委托，重建行后不需要重新绑定。
    get('rows').addEventListener('input', (event) => {
      const input = event.target;
      if (!input.matches('.rc-level, .rc-entry')) return;
      const index = Number(input.dataset.row);
      if (input.matches('.rc-level')) {
        const n = Math.max(1, Math.min(100, Number(input.value) || 1));
        if (state.levels[index]) state.levels[index].leverage = String(n);
        if (index === 0) get('initialLeverage').value = String(n);
      } else if (index > 0) {
        if (state.levels[index]) state.levels[index].entry = input.value.trim();
      }
      request();
    });
    get('rows').addEventListener('click', (event) => {
      const reset = event.target.closest('[data-reset-entry]');
      if (reset) {
        const index = Number(reset.dataset.resetEntry);
        if (state.levels[index]) state.levels[index].entry = '';
        request();
        return;
      }
      const del = event.target.closest('[data-del]');
      if (del) {
        const index = Number(del.dataset.del);
        if (state.levels.length <= 1) return;
        state.levels.splice(index, 1);
        request();
      }
    });

    setDefaultLevels();
    state.levels = setDefaultLevels();
    setDirection('long');
    request();
    return () => {
      window.clearTimeout(state.timer);
      state.seq += 1;
    };
  },
};
