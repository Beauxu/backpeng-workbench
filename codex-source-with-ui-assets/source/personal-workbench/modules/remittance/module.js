/* iFAST 地址证明（remittance）：原图模板 + 实时文字合成 + PNG/JPG 导出。
 *
 * 设计来源：用户提供的单页 remittance_generator.html。
 * - 底图、字段坐标、默认值原样保留（1810×2560 的 2× 输出）；
 * - 表单值存本实例的通用 KV（ctx.dataUrl），换设备/刷新都在；
 *   数据层不可用时退回 localStorage，界面不报错；
 * - 底图放 template.js 的 data URL 常量：服务端只给 modules/ 下的文件发
 *   text/javascript，二进制 PNG 的 MIME 不对。
 */

import { TEMPLATE_IMAGE } from './template.js';

const W = 905;
const H = 1280;
const BASE_SCALE = 2;
const FONT_STACK = 'Arial, "Liberation Sans", "Helvetica Neue", Helvetica, sans-serif';
const SAVE_DELAY = 900;
const MODULE_TITLE = 'iFAST Global Bank地址证明';

const FIELDS = [
  { key: 'name', x: 61, y: 168, size: 12, bold: true, max: 460 },
  { key: 'addr1', x: 62, y: 185, size: 12, bold: false, max: 460 },
  { key: 'addr2', x: 62, y: 201, size: 12, bold: false, max: 460 },
  { key: 'country', x: 61, y: 218, size: 12, bold: false, max: 460 },
  { key: 'profile', x: 677, y: 168, size: 12, bold: false, max: 175 },
  { key: 'account', x: 677, y: 185, size: 12, bold: false, max: 175 },
  { key: 'sortcode', x: 677, y: 202, size: 12, bold: false, max: 175 },
  { key: 'iban', x: 677, y: 218, size: 12, bold: false, max: 175 },
  { key: 'bic', x: 677, y: 235, size: 12, bold: false, max: 175 },
  { key: 'issuedate', x: 677, y: 252, size: 12, bold: false, max: 175 },
  { key: 'paydate', x: 66, y: 457, size: 15, bold: false, max: 147 },
  { key: 'valuedate', x: 223, y: 457, size: 15, bold: false, max: 107 },
  { key: 'payref', x: 342, y: 457, size: 15, bold: false, max: 224 },
  { key: 'currency', x: 576, y: 457, size: 15, bold: false, max: 108 },
  { key: 'payamount', x: 694, y: 457, size: 15, bold: false, max: 108 },
  { key: 'benname', x: 375, y: 545, size: 15, bold: false, max: 195 },
  { key: 'benbic', x: 375, y: 570, size: 15, bold: false, max: 195 },
  { key: 'beniban', x: 376, y: 595, size: 15, bold: false, max: 195 },
  { key: 'bank', x: 375, y: 620, size: 15, bold: false, max: 195 },
  { key: 'purpose', x: 374, y: 646, size: 15, bold: false, max: 195 },
  { key: 'reference', x: 375, y: 671, size: 15, bold: false, max: 195 },
  { key: 'debit', x: 374, y: 696, size: 15, bold: false, max: 195 },
  { key: 'fees', x: 374, y: 721, size: 15, bold: false, max: 195 },
  { key: 'total', x: 374, y: 746, size: 15, bold: false, max: 195 },
];

const DEFAULTS = {
  name: 'PENG XU',
  addr1: "Room 503, Building 12, Dingsheng Garden, Guodu West Street, Chang'an District, Xi'an",
  addr2: '710119 Shaanxi',
  country: 'China',
  profile: 'CL0000625182',
  account: '00625136',
  sortcode: '040001',
  iban: 'GB41EZYR04000100625136',
  bic: 'EZYRGB2LDPB',
  issuedate: '27 October 2026',
  paydate: '27/10/2026',
  valuedate: '27/10/2026',
  payref: '2026102700309148',
  currency: 'EUR',
  payamount: '€ 20.00',
  benname: 'Wise Europe SA',
  benbic: 'TRWIBEB1XXX',
  beniban: 'BE79967040785533',
  bank: 'WISE EUROPE S.A',
  purpose: 'Other',
  reference: 'P209179167',
  debit: '€ 20.00',
  fees: '€ 0.00',
  total: '€ 20.00',
};

const SECTIONS = [
  {
    title: '客户信息',
    fields: [
      ['name', '姓名'],
      ['addr1', '地址第 1 行'],
      ['addr2', '地址第 2 行（邮编 / 省）'],
      ['country', '国家'],
    ],
  },
  {
    title: '账户信息',
    fields: [
      ['profile', 'Profile ID'],
      ['account', 'Account Number'],
      ['sortcode', 'Sort Code'],
      ['iban', 'IBAN'],
      ['bic', 'BIC / SWIFT'],
      ['issuedate', 'Issue Date'],
    ],
  },
  {
    title: '汇款信息',
    fields: [
      ['paydate', 'Payment Date'],
      ['valuedate', 'Value Date'],
      ['payref', 'Payment Ref. No'],
      ['currency', 'Currency'],
      ['payamount', 'Payment Amount'],
    ],
  },
  {
    title: '收款信息',
    fields: [
      ['benname', 'Beneficiary Name'],
      ['benbic', 'Beneficiary BIC/Swift Code'],
      ['beniban', 'Beneficiary IBAN Number'],
      ['bank', 'Bank'],
      ['purpose', 'Payment Purpose'],
      ['reference', 'Payment Reference'],
      ['debit', 'Amount Debited'],
      ['fees', 'Fees'],
      ['total', 'Total Amount Debited'],
    ],
  },
];

function fontFor(field, size) {
  return `${field.bold ? '700' : '400'} ${size}px ${FONT_STACK}`;
}

function drawField(context, field, text) {
  let size = field.size;
  context.font = fontFor(field, size);
  const width = context.measureText(text).width;
  if (field.max && width > field.max) {
    size = Math.max(6, (size * field.max) / width);
    context.font = fontFor(field, size);
  }
  context.fillText(text, field.x, field.y);
}

function compose(canvas, scale, values, image) {
  canvas.width = W * scale;
  canvas.height = H * scale;
  const context = canvas.getContext('2d');
  context.setTransform(1, 0, 0, 1, 0, 0);
  context.clearRect(0, 0, W * scale, H * scale);
  context.setTransform(scale, 0, 0, scale, 0, 0);
  context.fillStyle = '#fff';
  context.fillRect(0, 0, W, H);
  if (image && image.complete && image.naturalWidth) context.drawImage(image, 0, 0, W, H);
  context.fillStyle = '#000';
  context.textBaseline = 'alphabetic';
  for (const field of FIELDS) {
    const text = String(values[field.key] ?? '');
    if (!text) continue;
    drawField(context, field, text);
  }
}

function download(canvas, ext, quality) {
  const url = ext === 'jpg' ? canvas.toDataURL('image/jpeg', quality) : canvas.toDataURL('image/png');
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = `remittance_advice.${ext}`;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}

function formMarkup() {
  return SECTIONS.map((section) => `
    <section class="rm-section">
      <h3 class="rm-section-title">${section.title}</h3>
      <div class="rm-grid">
        ${section.fields.map(([key, label]) => `
          <label class="rm-field">
            <span>${label}</span>
            <input type="text" spellcheck="false" autocomplete="off" data-rm-key="${key}" aria-label="${label}">
          </label>`).join('')}
      </div>
    </section>`).join('');
}

function launcher(ctx) {
  const title = (ctx.settings || {}).title || MODULE_TITLE;
  const root = document.createElement('article');
  root.className = 'rm-launcher';
  root.innerHTML = `
    <button type="button" class="toolbox-tool-card rm-launcher-card">
      <span class="toolbox-tool-icon">
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M14 3H7a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V8z"/><path d="M14 3v5h5M9 13h6M9 17h6"/></svg>
      </span>
      <span class="toolbox-tool-copy"><strong>${ctx.escape(title)}</strong><small>按 iFAST 原版版式生成地址证明，导出 PNG / JPG。</small></span>
      <span class="toolbox-open-link">打开工具
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6"/></svg>
      </span>
    </button>`;
  root.addEventListener('click', () => ctx.openDetail?.());
  return root;
}

function generator(ctx) {
  const settings = ctx.settings || {};
  const head = ctx.mode === 'detail' ? '' : `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">${ctx.escape(settings.title || MODULE_TITLE)}</h3>
          <p class="module-card-sub">按原图版式实时合成，导出 PNG / JPG</p>
        </div>
        <span class="rm-status" data-rm-status aria-live="polite"></span>
      </div>`;
  const root = document.createElement('article');
  root.className = 'module-card rm-card';
  root.innerHTML = `
      ${head}
      ${ctx.mode === 'detail' ? '<div class="rm-detail-bar"><span class="rm-status" data-rm-status aria-live="polite"></span></div>' : ''}
      <div class="rm-layout">
        <form class="rm-form" data-rm-form autocomplete="off">${formMarkup()}</form>
        <aside class="rm-preview">
          <canvas class="rm-canvas" data-rm-canvas width="${W * BASE_SCALE}" height="${H * BASE_SCALE}" role="img" aria-label="iFAST 地址证明预览"></canvas>
          <div class="rm-actions">
            <button class="rm-btn" type="button" data-rm-dl2x>下载高清 PNG（2×）</button>
            <button class="rm-btn rm-btn-ghost" type="button" data-rm-dl1x>下载原尺寸 PNG</button>
            <button class="rm-btn rm-btn-ghost" type="button" data-rm-dljpg>下载 JPG</button>
            <button class="rm-btn rm-btn-ghost" type="button" data-rm-reset>恢复原图数据</button>
          </div>
          <p class="rm-meta" data-rm-meta>输出尺寸 ${W * 2} × ${H * 2} px（2×）· 版式来自原图模板</p>
        </aside>
      </div>
      <div class="rm-zoom" data-rm-zoom hidden>
        <img data-rm-zoomimg alt="iFAST 地址证明放大预览">
      </div>`;
  return root;
}

export default {
  id: 'remittance',
  apiVersion: 2,

  render(ctx) {
    return launcher(ctx);
  },

  renderDetail(ctx) {
    return generator({ ...ctx, mode: 'detail' });
  },

  mount(element, ctx) {
    const form = element.querySelector('[data-rm-form]');
    if (!form) return;
    const canvas = element.querySelector('[data-rm-canvas]');
    const status = element.querySelector('[data-rm-status]');
    const zoom = element.querySelector('[data-rm-zoom]');
    const zoomImage = element.querySelector('[data-rm-zoomimg]');
    const inputs = new Map(
      [...element.querySelectorAll('[data-rm-key]')].map((input) => [input.dataset.rmKey, input]),
    );
    const image = new Image();
    const values = { ...DEFAULTS };
    const storageKey = `rm:${ctx.instance?.instance_id || ctx.dataUrl || 'default'}`;

    let saveTimer = 0;
    let dirty = false;
    let loaded = false;
    let touched = false;
    let disposed = false;
    let frame = 0;

    const setStatus = (text, isError = false) => {
      status.textContent = text;
      status.classList.toggle('is-error', isError);
    };

    const readValues = () => {
      for (const [key, input] of inputs) values[key] = input.value;
      return values;
    };

    const paint = () => {
      compose(canvas, BASE_SCALE, values, image);
    };

    const schedulePaint = () => {
      if (frame) return;
      frame = requestAnimationFrame(() => {
        frame = 0;
        paint();
      });
    };

    const localSave = (payload) => {
      try { localStorage.setItem(storageKey, JSON.stringify(payload)); } catch { /* 隐私模式 */ }
    };

    const localLoad = () => {
      try { return JSON.parse(localStorage.getItem(storageKey) || 'null'); } catch { return null; }
    };

    const persist = async () => {
      saveTimer = 0;
      if (disposed) return;
      const payload = { values: { ...readValues() }, savedAt: Date.now() };
      localSave(payload);
      if (!ctx.dataUrl) {
        if (!disposed) setStatus('已保存（本机）');
        return;
      }
      try {
        await ctx.api(ctx.dataUrl, 'PUT', { data: payload });
        if (!disposed) setStatus('已保存');
      } catch {
        if (!disposed) setStatus('已存本机');
      }
    };

    const scheduleSave = () => {
      if (!loaded) return;
      dirty = true;
      setStatus('未保存');
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(persist, SAVE_DELAY);
    };

    const applyValues = (incoming) => {
      for (const [key, input] of inputs) {
        input.value = String(incoming?.[key] ?? DEFAULTS[key] ?? '');
        values[key] = input.value;
      }
      paint();
    };

    const downloadAt = (scale, ext, quality) => {
      const offscreen = document.createElement('canvas');
      compose(offscreen, scale, readValues(), image);
      download(offscreen, ext, quality);
    };

    form.addEventListener('input', () => {
      touched = true;
      readValues();
      schedulePaint();
      scheduleSave();
    });

    element.querySelector('[data-rm-dl2x]').addEventListener('click', () => downloadAt(2, 'png'));
    element.querySelector('[data-rm-dl1x]').addEventListener('click', () => downloadAt(1, 'png'));
    element.querySelector('[data-rm-dljpg]').addEventListener('click', () => downloadAt(2, 'jpg', 0.95));
    element.querySelector('[data-rm-reset]').addEventListener('click', () => {
      applyValues(DEFAULTS);
      scheduleSave();
    });

    canvas.addEventListener('click', () => {
      zoomImage.src = canvas.toDataURL('image/png');
      zoom.hidden = false;
    });
    const closeZoom = () => { zoom.hidden = true; };
    zoom.addEventListener('click', closeZoom);
    const onKeydown = (event) => {
      if (event.key === 'Escape' && !zoom.hidden) closeZoom();
    };
    document.addEventListener('keydown', onKeydown);

    image.onload = () => { if (!disposed) paint(); };
    image.src = TEMPLATE_IMAGE;

    (async () => {
      let saved = null;
      if (ctx.dataUrl) {
        try {
          const response = await ctx.api(ctx.dataUrl);
          saved = response?.data || null;
        } catch { /* 数据层不可用就走本机 */ }
      }
      const fallback = localLoad();
      // Local writes carry savedAt; prefer whichever copy is newer so a quick
      // open/close does not resurrect a stale server read.
      const source = !fallback ? saved : !saved ? fallback : ((fallback.savedAt || 0) > (saved.savedAt || 0) ? fallback : saved);
      if (disposed) return;
      if (!touched) applyValues(source?.values || DEFAULTS);
      loaded = true;
      if (!dirty) setStatus(source?.values ? '已恢复' : '');
    })().catch(() => {
      if (disposed) return;
      applyValues(DEFAULTS);
      loaded = true;
    });

    return () => {
      disposed = true;
      if (saveTimer) clearTimeout(saveTimer);
      if (frame) cancelAnimationFrame(frame);
      document.removeEventListener('keydown', onKeydown);
      if (dirty) {
        const payload = { values: { ...values }, savedAt: Date.now() };
        localSave(payload);
        if (ctx.dataUrl) ctx.api(ctx.dataUrl, 'PUT', { data: payload }).catch(() => {});
      }
    };
  },

  update(element, instance) {
    const label = instance?.config?.settings?.title || MODULE_TITLE;
    const title = element.querySelector('.module-card-title');
    if (title) title.textContent = label;
    const launcherTitle = element.querySelector('.toolbox-tool-copy strong');
    if (launcherTitle) launcherTitle.textContent = label;
  },
};
