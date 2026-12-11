/* 交易模块共用：密码锁式数字轮、全页共享的实时报价与快照。
   同一个页面里所有交易卡片共用一条报价轮询和一个快照计时器，
   标签页隐藏时全部暂停，回到前台立即补一次。 */

const NO_MOTION = typeof matchMedia === 'function'
  ? matchMedia('(prefers-reduced-motion: reduce)').matches
  : false;

/* ---------- 密码锁式逐位滚动 ---------- */

function rollDigits(el, fromTxt, toTxt) {
  if (NO_MOTION || fromTxt === toTxt) return false;
  if (fromTxt.length !== toTxt.length) return false;
  const cols = [];
  for (let i = 0; i < toTxt.length; i += 1) {
    const a = fromTxt[i];
    const b = toTxt[i];
    const da = a >= '0' && a <= '9';
    const db = b >= '0' && b <= '9';
    if (da !== db) return false;
    if (!db && a !== b) return false;
    cols.push([a, b, db]);
  }
  el.textContent = '';
  el.setAttribute('aria-label', toTxt);
  const wrap = document.createElement('span');
  wrap.className = 'odo';
  wrap.setAttribute('aria-hidden', 'true');
  let digits = 0;
  cols.forEach(([a, b, isD], idx) => {
    if (!isD) {
      const st = document.createElement('span');
      st.className = 'st';
      st.textContent = b;
      wrap.appendChild(st);
      return;
    }
    digits += 1;
    const col = document.createElement('span');
    col.className = 'col';
    const roll = document.createElement('span');
    roll.className = 'roll';
    for (let d = 0; d < 10; d += 1) {
      const item = document.createElement('i');
      item.textContent = String(d);
      roll.appendChild(item);
    }
    roll.style.transform = `translateY(-${+a}em)`;
    col.appendChild(roll);
    wrap.appendChild(col);
    requestAnimationFrame(() => {
      roll.style.transition = `transform .62s cubic-bezier(.16,.84,.24,1) ${idx * 26}ms`;
      roll.style.transform = `translateY(-${+b}em)`;
    });
  });
  el.appendChild(wrap);
  window.setTimeout(() => {
    if (el.isConnected) el.textContent = toTxt;
    el.removeAttribute('aria-label');
  }, 720 + cols.length * 26);
  return digits > 0;
}

/**
 * 把元素文字滚到新数值，并闪一下底色。
 * dataset.value 记录上一次数值，dataset.text 记录上一次最终文字。
 */
export function setNumber(el, value, format) {
  if (!el) return;
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  const prev = Number(el.dataset.value);
  const prevTxt = el.dataset.text;
  const toTxt = format(n);
  el.dataset.value = String(n);
  el.dataset.text = toTxt;
  if (!Number.isFinite(prev)) { el.textContent = toTxt; return; }
  if (prevTxt === toTxt) return;
  el.classList.remove('is-flash-up', 'is-flash-down');
  void el.offsetWidth;
  el.classList.add(n > prev ? 'is-flash-up' : 'is-flash-down');
  if (prevTxt && rollDigits(el, prevTxt, toTxt)) {
    window.setTimeout(() => el.classList.remove('is-flash-up', 'is-flash-down'), 900);
    return;
  }
  /* 位数变化或格式不齐时直接换字，避免轮子错位 */
  el.textContent = toTxt;
  window.setTimeout(() => el.classList.remove('is-flash-up', 'is-flash-down'), 850);
}

/** 直接写入（重绘时用），并同步缓存，避免重绘后又从旧值滚动。 */
export function seedNumber(el, value, format) {
  if (!el) return;
  if (value === null || value === undefined || value === '') {
    el.textContent = '—';
    delete el.dataset.value;
    delete el.dataset.text;
    return;
  }
  const n = Number(value);
  if (!Number.isFinite(n)) { el.textContent = '—'; delete el.dataset.text; return; }
  el.dataset.value = String(n);
  el.textContent = format(n);
  el.dataset.text = el.textContent;
}

/* ---------- 全页共享的报价轮询 ---------- */

const QUOTE_INTERVAL = 5000;
const quoteHubs = new Map();
let visibilityBound = false;

function bindVisibility() {
  if (visibilityBound) return;
  visibilityBound = true;
  document.addEventListener('visibilitychange', () => {
    for (const hub of quoteHubs.values()) {
      if (document.hidden) {
        window.clearInterval(hub.timer);
        hub.timer = null;
      } else {
        tickQuotes(hub);
        startQuoteTimer(hub);
      }
    }
    if (document.hidden) {
      window.clearInterval(snapshotHub.timer);
      snapshotHub.timer = null;
    } else {
      tickSnapshot();
      startSnapshotTimer();
    }
  });
}

function startQuoteTimer(hub) {
  if (hub.timer || document.hidden) return;
  hub.timer = window.setInterval(() => tickQuotes(hub), QUOTE_INTERVAL);
}

async function tickQuotes(hub) {
  if (document.hidden || hub.inFlight || !hub.subs.size) return;
  const symbols = [...new Set([...hub.subs].flatMap((sub) => (sub.getSymbols?.() || []).map((s) => String(s || '').toUpperCase()).filter(Boolean)))].slice(0, 24);
  if (!symbols.length) return;
  hub.inFlight = true;
  try {
    const payload = await hub.api(`/api/trading/quotes?symbols=${encodeURIComponent(symbols.join(','))}&market=${hub.market}`);
    const items = payload?.items || [];
    if (items.length) for (const sub of hub.subs) sub.onQuotes?.(items);
  } catch (error) {
    /* 单次失败不打断节奏 */
  } finally {
    hub.inFlight = false;
  }
}

export function createQuoteFeed({ api, market = 'spot', getSymbols, onQuotes }) {
  bindVisibility();
  let hub = quoteHubs.get(market);
  if (!hub) {
    hub = { api, market, subs: new Set(), timer: null, inFlight: false };
    quoteHubs.set(market, hub);
  }
  const sub = { getSymbols, onQuotes };
  let stopped = false;
  return {
    start() {
      if (stopped) return this;
      hub.subs.add(sub);
      tickQuotes(hub);
      startQuoteTimer(hub);
      return this;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      hub.subs.delete(sub);
      if (!hub.subs.size) {
        window.clearInterval(hub.timer);
        hub.timer = null;
        quoteHubs.delete(market);
      }
    },
    refresh() {
      return stopped ? Promise.resolve() : tickQuotes(hub);
    },
  };
}

/* ---------- 全页共享的快照 ---------- */

const snapshotHub = { subs: new Set(), timer: null, inFlight: false, at: 0, data: null, api: null };

function startSnapshotTimer() {
  if (snapshotHub.timer || document.hidden) return;
  let interval = 60000;
  for (const sub of snapshotHub.subs) interval = Math.min(interval, sub.interval || 60000);
  snapshotHub.timer = window.setInterval(tickSnapshot, Math.max(30000, interval));
}

async function tickSnapshot(force = false) {
  if (document.hidden || snapshotHub.inFlight || !snapshotHub.subs.size || !snapshotHub.api) return;
  const now = Date.now();
  if (!force && snapshotHub.data && now - snapshotHub.at < 45000) {
    for (const sub of snapshotHub.subs) sub.onData?.(snapshotHub.data);
    return;
  }
  snapshotHub.inFlight = true;
  try {
    const payload = await snapshotHub.api('/api/trading');
    snapshotHub.data = payload || {};
    snapshotHub.at = Date.now();
    for (const sub of snapshotHub.subs) sub.onData?.(snapshotHub.data);
  } catch (error) {
    for (const sub of snapshotHub.subs) sub.onError?.(error);
  } finally {
    snapshotHub.inFlight = false;
  }
}

export function subscribeSnapshot({ api, onData, onError, interval = 60000 }) {
  bindVisibility();
  snapshotHub.api = api;
  const sub = { onData, onError, interval };
  let stopped = false;
  return {
    start() {
      if (stopped) return this;
      snapshotHub.subs.add(sub);
      tickSnapshot();
      startSnapshotTimer();
      return this;
    },
    stop() {
      if (stopped) return;
      stopped = true;
      snapshotHub.subs.delete(sub);
      if (!snapshotHub.subs.size) {
        window.clearInterval(snapshotHub.timer);
        snapshotHub.timer = null;
      }
    },
    refresh() { return tickSnapshot(true); },
  };
}
