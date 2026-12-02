/* 交易模块共用的实时报价与数字滚动。 */

const easeOut = (t) => 1 - Math.pow(1 - t, 3);

/**
 * 把元素文字平滑过渡到新数值，并闪一下底色。
 * el.dataset.value 记录上一次的值；首次直接写入，避免从 0 滚上来。
 */
export function setNumber(el, value, format) {
  if (!el) return;
  const n = Number(value);
  if (!Number.isFinite(n)) return;
  const prev = Number(el.dataset.value);
  el.dataset.value = String(n);
  if (!Number.isFinite(prev)) { el.textContent = format(n); return; }
  if (Math.abs(n - prev) < 1e-9) { el.textContent = format(n); return; }
  el.classList.remove('is-flash-up', 'is-flash-down');
  void el.offsetWidth;
  el.classList.add(n > prev ? 'is-flash-up' : 'is-flash-down');
  const start = performance.now();
  requestAnimationFrame(function step(now) {
    if (!el.isConnected) return;
    const progress = Math.min(1, (now - start) / 420);
    el.textContent = format(prev + (n - prev) * easeOut(progress));
    if (progress < 1) requestAnimationFrame(step);
  });
  window.setTimeout(() => el.classList.remove('is-flash-up', 'is-flash-down'), 850);
}

/** 直接写入（重绘时用），并同步 dataset.value，避免重绘后又从旧值滚动。 */
export function seedNumber(el, value, format) {
  if (!el) return;
  const n = Number(value);
  if (!Number.isFinite(n)) { el.textContent = '—'; return; }
  el.dataset.value = String(n);
  el.textContent = format(n);
}

export function createQuoteFeed({ api, market = 'spot', getSymbols, onQuotes, interval = 2500 }) {
  let timer = null;
  let stopped = false;
  let inFlight = false;

  async function tick() {
    if (stopped || inFlight) return;
    const symbols = (getSymbols?.() || []).filter(Boolean).slice(0, 20);
    if (!symbols.length) return;
    inFlight = true;
    try {
      const payload = await api(`/api/trading/quotes?symbols=${encodeURIComponent(symbols.join(','))}&market=${market}`);
      if (!stopped) onQuotes?.(payload?.items || []);
    } catch (error) {
      /* 单次失败不打断节奏 */
    } finally {
      inFlight = false;
    }
  }

  return {
    start() { tick(); timer = window.setInterval(tick, interval); return this; },
    stop() { stopped = true; window.clearInterval(timer); },
  };
}
