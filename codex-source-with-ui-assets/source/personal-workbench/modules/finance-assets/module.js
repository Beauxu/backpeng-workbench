/* 资产总览 — 引导式多币种资产盘点 + 分布/目标/计划。
 *
 * 设计取舍：
 * - 引导只问三件事：现在有什么、想怎么配、接下来怎么投。
 * - 资产按“账户/钱包”一条条录，币种可以是任意法币或加密货币；
 *   汇率走服务端 /api/finance/rates，浏览器不直连第三方。
 * - 所有金额先折算成报告货币，再做饼图、币种敞口和目标对比。
 */

/* 旧版内置分类只用于迁移旧数据；新数据从空白开始，类型由用户自己建。 */
const LEGACY_CATEGORIES = [
  { id: 'cash', label: '现金 & 存款', tone: 0 },
  { id: 'crypto', label: '加密资产', tone: 1 },
  { id: 'equity', label: '股票 & 基金', tone: 2 },
  { id: 'property', label: '房产', tone: 3 },
  { id: 'other', label: '其他', tone: 4 },
];
const LEGACY_CATEGORY_BY_ID = Object.fromEntries(LEGACY_CATEGORIES.map((item) => [item.id, item]));
const LEGACY_TYPE_CATEGORY = {
  cash: 'cash', bank: 'cash', crypto: 'crypto', broker: 'equity', property: 'property', other: 'other',
};
const MAX_CATEGORIES = 20;

const FIAT_COMMON = [
  ['CNY', '人民币'], ['USD', '美元'], ['EUR', '欧元'], ['GBP', '英镑'], ['JPY', '日元'],
  ['HKD', '港币'], ['SGD', '新加坡元'], ['AUD', '澳元'], ['CAD', '加元'], ['CHF', '瑞士法郎'],
  ['NZD', '新西兰元'], ['KRW', '韩元'], ['TWD', '新台币'], ['THB', '泰铢'], ['MYR', '林吉特'],
  ['AED', '阿联酋迪拉姆'], ['INR', '印度卢比'], ['IDR', '印尼盾'], ['PHP', '菲律宾比索'],
  ['VND', '越南盾'], ['SAR', '沙特里亚尔'], ['TRY', '土耳其里拉'], ['BRL', '巴西雷亚尔'],
  ['MXN', '墨西哥比索'], ['ZAR', '南非兰特'], ['SEK', '瑞典克朗'], ['NOK', '挪威克朗'],
  ['DKK', '丹麦克朗'], ['PLN', '波兰兹罗提'], ['CZK', '捷克克朗'], ['HUF', '匈牙利福林'],
  ['RUB', '俄罗斯卢布'], ['UAH', '乌克兰格里夫纳'], ['ILS', '以色列新谢克尔'],
  ['CLP', '智利比索'], ['COP', '哥伦比亚比索'], ['ARS', '阿根廷比索'], ['PEN', '秘鲁索尔'],
  ['EGP', '埃及镑'], ['NGN', '尼日利亚奈拉'], ['KES', '肯尼亚先令'], ['PKR', '巴基斯坦卢比'],
  ['BDT', '孟加拉塔卡'], ['LKR', '斯里兰卡卢比'], ['NPR', '尼泊尔卢比'], ['MOP', '澳门元'],
  ['BND', '文莱元'], ['KHR', '柬埔寨瑞尔'], ['MMK', '缅甸元'], ['LAK', '老挝基普'],
  ['MNT', '蒙古图格里克'], ['KZT', '哈萨克斯坦坚戈'], ['UZS', '乌兹别克斯坦苏姆'],
  ['AZN', '阿塞拜疆马纳特'], ['GEL', '格鲁吉亚拉里'], ['AMD', '亚美尼亚德拉姆'],
  ['RSD', '塞尔维亚第纳尔'], ['BGN', '保加利亚列弗'], ['RON', '罗马尼亚列弗'],
  ['HRK', '克罗地亚库纳'], ['ISK', '冰岛克朗'], ['MAD', '摩洛哥迪拉姆'], ['TND', '突尼斯第纳尔'],
  ['JOD', '约旦第纳尔'], ['QAR', '卡塔尔里亚尔'], ['KWD', '科威特第纳尔'], ['BHD', '巴林第纳尔'],
  ['OMR', '阿曼里亚尔'], ['DOP', '多米尼加比索'], ['GTQ', '危地马拉格查尔'], ['CRC', '哥斯达黎加科朗'],
  ['UYU', '乌拉圭比索'], ['BOB', '玻利维亚诺'], ['PYG', '巴拉圭瓜拉尼'], ['JMD', '牙买加元'],
  ['TTD', '特立尼达和多巴哥元'], ['BBD', '巴巴多斯元'], ['BSD', '巴哈马元'], ['BMD', '百慕大元'],
  ['FJD', '斐济元'], ['PGK', '巴布亚新几内亚基那'], ['WST', '萨摩亚塔拉'], ['TOP', '汤加潘加'],
  ['XPF', '太平洋法郎'], ['MUR', '毛里求斯卢比'], ['SCR', '塞舌尔卢比'], ['MVR', '马尔代夫拉菲亚'],
  ['BTN', '不丹努尔特鲁姆'], ['MGA', '马达加斯加阿里亚里'], ['MWK', '马拉维克瓦查'],
  ['ZMW', '赞比亚克瓦查'], ['BWP', '博茨瓦纳普拉'], ['NAD', '纳米比亚元'], ['SZL', '斯威士兰里兰吉尼'],
  ['LSL', '莱索托洛蒂'], ['MZN', '莫桑比克梅蒂卡尔'], ['AOA', '安哥拉宽扎'], ['GHS', '加纳塞地'],
  ['XOF', '西非法郎'], ['XAF', '中非法郎'], ['ETB', '埃塞俄比亚比尔'], ['UGX', '乌干达先令'],
  ['TZS', '坦桑尼亚先令'], ['RWF', '卢旺达法郎'], ['BIF', '布隆迪法郎'], ['DJF', '吉布提法郎'],
  ['SOS', '索马里先令'], ['SDG', '苏丹镑'], ['LYD', '利比亚第纳尔'], ['DZD', '阿尔及利亚第纳尔'],
];

const CRYPTO_COMMON = [
  ['BTC', '比特币'], ['ETH', '以太坊'], ['USDT', '泰达币'], ['USDC', 'USD Coin'],
  ['BNB', 'BNB'], ['SOL', 'Solana'], ['XRP', 'XRP'], ['ADA', 'Cardano'], ['DOGE', '狗狗币'],
  ['AVAX', 'Avalanche'], ['DOT', 'Polkadot'], ['LINK', 'Chainlink'], ['LTC', '莱特币'],
  ['BCH', '比特币现金'], ['TON', 'Toncoin'], ['TRX', '波场'], ['SHIB', 'Shiba Inu'],
  ['ARB', 'Arbitrum'], ['OP', 'Optimism'], ['SUI', 'Sui'], ['APT', 'Aptos'], ['NEAR', 'NEAR'],
  ['ATOM', 'Cosmos'], ['FIL', 'Filecoin'], ['UNI', 'Uniswap'], ['AAVE', 'Aave'], ['PEPE', 'Pepe'],
  ['WIF', 'dogwifhat'], ['TAO', 'Bittensor'], ['INJ', 'Injective'], ['SEI', 'Sei'],
  ['TIA', 'Celestia'], ['RUNE', 'THORChain'], ['ALGO', 'Algorand'], ['XLM', 'Stellar'],
  ['HBAR', 'Hedera'], ['VET', 'VeChain'], ['ICP', 'Internet Computer'], ['ETC', '以太坊经典'],
  ['POL', 'Polygon'], ['MATIC', 'Polygon（旧）'], ['CRO', 'Cronos'], ['OKB', 'OKB'],
  ['MNT', 'Mantle'], ['STX', 'Stacks'], ['IMX', 'Immutable'], ['GRT', 'The Graph'],
  ['SAND', 'The Sandbox'], ['MANA', 'Decentraland'], ['AXS', 'Axie Infinity'],
];

const FIAT_NAMES = Object.fromEntries(FIAT_COMMON);
const CRYPTO_NAMES = Object.fromEntries(CRYPTO_COMMON);
const SYMBOLS = {
  CNY: '¥', USD: '$', EUR: '€', GBP: '£', JPY: '¥', HKD: 'HK$', SGD: 'S$', AUD: 'A$',
  CAD: 'C$', CHF: 'CHF ', NZD: 'NZ$', KRW: '₩', TWD: 'NT$', THB: '฿', MYR: 'RM ',
  AED: 'AED ', INR: '₹', IDR: 'Rp ', PHP: '₱', VND: '₫', SAR: 'SAR ', TRY: '₺',
  BRL: 'R$', MXN: 'MX$', ZAR: 'R ', SEK: 'kr ', NOK: 'kr ', DKK: 'kr ', PLN: 'zł ',
  CZK: 'Kč ', HUF: 'Ft ', RUB: '₽', UAH: '₴', ILS: '₪', CLP: 'CLP$', COP: 'COL$',
  ARS: 'AR$', PEN: 'S/', EGP: 'E£', NGN: '₦', KES: 'KSh ', PKR: '₨', BDT: '৳',
  LKR: 'Rs ', NPR: 'Rs ', MOP: 'MOP$', BND: 'B$', KHR: '៛', MMK: 'K ', LAK: '₭',
  MNT: '₮', KZT: '₸', UZS: "soʻm ", AZN: '₼', GEL: '₾', AMD: '֏', RSD: 'дин ',
  BGN: 'лв ', RON: 'lei ', HRK: 'kn ', ISK: 'kr ',
};

const CHART_COLORS = [
  '#d99a3d', '#5b8def', '#4a9d7f', '#9b7bd4', '#d97b5f',
  '#3aa6a6', '#d65a8c', '#8a8f98',
];

const STABLES = new Set(['USDT', 'USDC', 'DAI', 'TUSD', 'FDUSD', 'BUSD', 'USDP', 'PYUSD']);
const STORE_VERSION = 3;
const HISTORY_RANGES = [7, 30, 90, 180];
const HISTORY_MAX = 365;
const HISTORY_STORAGE_KEY = 'fa-history-days-v1';
const toneColor = (tone) => CHART_COLORS[Math.abs(Number(tone) || 0) % CHART_COLORS.length];

let esc = (value) => String(value ?? '').replace(/[&<>"']/g, (char) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
let listId = 'fa-currencies';

const uid = () => `fa_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;
const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const number = (value, fallback = 0) => {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};
const sum = (values) => values.reduce((total, value) => total + number(value), 0);
const round = (value, digits = 2) => {
  const factor = 10 ** digits;
  return Math.round(number(value) * factor) / factor;
};
const fmtNumber = (value, digits = 2) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '—';
  return parsed.toLocaleString('zh-CN', {
    maximumFractionDigits: digits,
    minimumFractionDigits: 0,
  });
};
const normalizeCode = (value) => String(value || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 10);
const isCrypto = (code) => Boolean(CRYPTO_NAMES[code] || state.rates?.crypto?.[code] || STABLES.has(code)) && !FIAT_NAMES[code];
const currencyLabel = (code) => {
  if (CRYPTO_NAMES[code]) return `${code} · ${CRYPTO_NAMES[code]}`;
  if (FIAT_NAMES[code]) return `${code} · ${FIAT_NAMES[code]}`;
  return code;
};
const currencyName = (code) => CRYPTO_NAMES[code] || FIAT_NAMES[code] || code;
const fmtMoney = (value, code) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '—';
  const currency = normalizeCode(code) || 'CNY';
  const sign = parsed < 0 ? '-' : '';
  const absolute = Math.abs(parsed);
  if (isCrypto(currency)) {
    const digits = absolute >= 100 ? 2 : absolute >= 1 ? 4 : 6;
    return `${sign}${currency} ${fmtNumber(absolute, digits)}`;
  }
  const symbol = SYMBOLS[currency] || `${currency} `;
  const digits = currency === 'JPY' || currency === 'KRW' || currency === 'VND' ? 0 : 2;
  return `${sign}${symbol}${fmtNumber(absolute, digits)}`;
};
const fmtPct = (value, digits = 1) => `${round(value, digits).toFixed(digits)}%`;
const fmtAxisMoney = (value, code) => {
  const parsed = Number(value);
  if (!Number.isFinite(parsed)) return '—';
  const currency = normalizeCode(code) || 'CNY';
  if (isCrypto(currency)) return `${fmtNumber(parsed, parsed >= 100 ? 2 : 4)} ${currency}`;
  const symbol = String(SYMBOLS[currency] || `${currency} `).trim();
  const absolute = Math.abs(parsed);
  const sign = parsed < 0 ? '-' : '';
  if (absolute >= 1e8) return `${sign}${symbol}${fmtNumber(absolute / 1e8, 1)}亿`;
  if (absolute >= 1e4) return `${sign}${symbol}${fmtNumber(absolute / 1e4, 1)}万`;
  return `${sign}${symbol}${fmtNumber(absolute, absolute >= 100 ? 0 : 1)}`;
};
const fmtTime = (value) => {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' });
};
const fmtMonth = (value) => {
  if (!value) return '';
  const match = String(value).match(/^(\d{4})-(\d{2})/);
  return match ? `${match[1]}年${Number(match[2])}月` : '';
};
const escapeAttr = (value) => esc(value).replace(/\n/g, ' ');

const state = {
  data: null,
  view: 'loading',
  step: 0,
  rates: null,
  ratesError: '',
  ratesLoading: false,
  market: { quotes: {}, funds: {}, globals: {}, loading: false, error: '', at: null },
  marketTimer: null,
  editing: null,
  editorDraft: null,
  pendingDelete: null,
  deleteTimer: null,
  editingPlan: false,
  returnToDash: false,
  showAll: false,
  typesOpen: false,
  focusCategory: '',
  saveState: 'idle',
  saveTimer: null,
  historySaveTimer: null,
  historyDays: 30,
  historyView: null,
  historyHover: null,
  historyPinned: false,
  disposed: false,
  lastTotal: 0,
  loadError: '',
  endpoint: '',
  ctx: null,
  body: null,
  root: null,
};

/* --------------------------------------------------------------------------
 * 数据模型
 * ----------------------------------------------------------------------- */

function emptyData() {
  return {
    version: STORE_VERSION,
    onboarded: false,
    draftStep: 0,
    base: 'CNY',
    categories: [],
    accounts: [],
    history: [],
    plan: {
      monthly: 0,
      target: 0,
      targetDate: '',
      allocation: {},
    },
    updatedAt: null,
  };
}

function normalizeCategory(raw, index = 0) {
  if (!raw || typeof raw !== 'object') return null;
  const label = String(raw.label || '').trim().slice(0, 24);
  if (!label) return null;
  const rawId = String(raw.id || '');
  const id = /^[a-zA-Z0-9_-]{1,40}$/.test(rawId) ? rawId : uid();
  const tone = Number.isFinite(Number(raw.tone)) ? Math.abs(round(number(raw.tone), 0)) % CHART_COLORS.length : index % CHART_COLORS.length;
  return { id, label, tone };
}

function migrateCategories(rawAccounts) {
  const used = new Set();
  rawAccounts.forEach((account) => {
    const category = LEGACY_TYPE_CATEGORY[String(account?.type || '')];
    if (category) used.add(category);
  });
  return [...used]
    .map((id) => LEGACY_CATEGORY_BY_ID[id])
    .filter(Boolean)
    .map((category) => ({ ...category }));
}

function normalizeCategories(raw, rawAccounts) {
  if (Array.isArray(raw?.categories)) {
    const seen = new Set();
    const items = [];
    raw.categories.slice(0, MAX_CATEGORIES).forEach((item, index) => {
      const category = normalizeCategory(item, index);
      if (!category || seen.has(category.id)) return;
      seen.add(category.id);
      items.push(category);
    });
    return items;
  }
  return migrateCategories(rawAccounts).slice(0, MAX_CATEGORIES);
}

function evenAllocation(categories) {
  if (!categories.length) return {};
  const base = Math.floor(100 / categories.length);
  const remainder = 100 - base * categories.length;
  return Object.fromEntries(categories.map((category, index) => [category.id, base + (index < remainder ? 1 : 0)]));
}

function normalizeAllocation(raw, categories = state.data?.categories || []) {
  if (!categories.length) return {};
  const values = categories.map((category) => clamp(round(number(raw?.[category.id]), 0), 0, 100));
  const total = sum(values);
  if (total <= 0) return evenAllocation(categories);
  const exact = values.map((value) => (value / total) * 100);
  const rounded = exact.map((value) => Math.floor(value));
  let remainder = 100 - sum(rounded);
  const order = exact
    .map((value, index) => ({ index, fraction: value - Math.floor(value) }))
    .sort((a, b) => b.fraction - a.fraction);
  for (let i = 0; i < order.length && remainder > 0; i += 1, remainder -= 1) {
    rounded[order[i].index] += 1;
  }
  return Object.fromEntries(categories.map((category, index) => [category.id, rounded[index]]));
}

function defaultAccountType(categories = state.data?.categories || []) {
  return categories[0]?.id || '';
}

function todayISO() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

function dateTimestamp(value) {
  const text = String(value || '').trim();
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text);
  if (!match) return null;
  const stamp = Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  return Number.isFinite(stamp) ? stamp : null;
}

function normalizeInterest(raw) {
  const source = raw && typeof raw === 'object' ? raw : {};
  return {
    enabled: source.enabled === true,
    type: source.type === 'fixed' ? 'fixed' : 'demand',
    rate: clamp(number(source.rate, 0), 0, 100),
    start: String(source.start || '').slice(0, 10) || todayISO(),
    maturity: String(source.maturity || '').slice(0, 10),
    compound: source.compound === true,
  };
}

function interestData(account) {
  if (!account || account.mode === 'market') return null;
  return normalizeInterest(account.interest);
}

function interestDays(account, asOf = todayISO()) {
  const info = interestData(account);
  if (!info?.enabled || !(info.rate > 0) || !(number(account?.amount) > 0)) return 0;
  const start = dateTimestamp(info.start);
  if (start === null) return 0;
  const today = dateTimestamp(asOf);
  let end = today;
  if (info.type === 'fixed' && info.maturity) {
    const maturity = dateTimestamp(info.maturity);
    if (maturity !== null) end = Math.min(today, maturity);
  }
  if (end === null || end <= start) return 0;
  return Math.floor((end - start) / 86400000);
}

function accruedInterest(account, asOf = todayISO()) {
  const info = interestData(account);
  const days = interestDays(account, asOf);
  if (!info?.enabled || days <= 0) return 0;
  const principal = Math.max(0, number(account?.amount));
  const dailyRate = info.rate / 100 / 365;
  if (info.compound) return principal * (Math.pow(1 + dailyRate, days) - 1);
  return principal * dailyRate * days;
}

function interestSummary(account) {
  const info = interestData(account);
  if (!info?.enabled || !(info.rate > 0)) return '';
  const type = info.type === 'fixed' ? '定期' : '活期';
  const maturity = info.type === 'fixed' && info.maturity ? ` · 到期 ${info.maturity}` : '';
  return `${type} ${fmtNumber(info.rate, 2)}%${maturity}`;
}

function normalizeAccount(raw, categories = state.data?.categories || []) {
  let type = String(raw?.type || '');
  if (!categories.some((category) => category.id === type)) {
    const legacy = LEGACY_TYPE_CATEGORY[type];
    type = categories.find((category) => category.id === legacy)?.id || categories[0]?.id || '';
  }
  const mode = raw?.mode === 'market' ? 'market' : 'cash';
  const market = ['cn_stock', 'cn_fund', 'crypto', 'global_stock'].includes(raw?.market) ? raw.market : '';
  const currency = mode === 'market'
    ? (market === 'crypto' ? 'USD'
      : ['cn_stock', 'cn_fund'].includes(market) ? 'CNY'
        : market === 'global_stock' ? normalizeCode(raw?.currency) || currencyForGlobalSymbol(raw?.symbol)
          : normalizeCode(raw?.currency) || 'CNY')
    : normalizeCode(raw?.currency) || 'CNY';
  const amount = Math.max(0, number(raw?.amount, 0));
  return {
    id: String(raw?.id || uid()).slice(0, 80),
    name: String(raw?.name || '').slice(0, 60),
    type,
    currency,
    amount: Number.isFinite(amount) ? amount : 0,
    mode,
    market,
    symbol: String(raw?.symbol || '').trim().slice(0, 40),
    quantity: Math.max(0, number(raw?.quantity, 0)),
    cost_price: Math.max(0, number(raw?.cost_price, 0)),
    cost_amount: Math.max(0, number(raw?.cost_amount, 0)),
    interest: mode === 'cash' ? normalizeInterest(raw?.interest) : null,
  };
}

function normalizeHistory(rawHistory, rawBase) {
  if (!Array.isArray(rawHistory)) return [];
  const byKey = new Map();
  for (const point of rawHistory) {
    const date = String(point?.date || '').slice(0, 10);
    const total = Math.max(0, number(point?.total, 0));
    const base = normalizeCode(point?.base) || normalizeCode(rawBase) || 'CNY';
    if (dateTimestamp(date) === null || !(total > 0)) continue;
    const normalized = { date, total, base };
    const updatedAt = String(point?.updated_at || '').trim();
    if (updatedAt) normalized.updated_at = updatedAt;
    const accounts = normalizeHistoryAccounts(point?.accounts);
    if (accounts) normalized.accounts = accounts;
    if (typeof point?.accounts_complete === 'boolean') normalized.accounts_complete = point.accounts_complete;
    byKey.set(`${date}|${base}`, normalized);
  }
  return [...byKey.values()]
    .sort((a, b) => dateTimestamp(a.date) - dateTimestamp(b.date) || a.base.localeCompare(b.base))
    .slice(-HISTORY_MAX);
}

function normalizeHistoryAccounts(raw) {
  if (!Array.isArray(raw)) return null;
  const accounts = raw
    .map((account) => ({
      id: String(account?.id || '').trim(),
      name: String(account?.name || '').trim().slice(0, 80),
      value: round(Math.max(0, number(account?.value, 0)), 2),
    }))
    .filter((account) => account.id && Number.isFinite(account.value));
  return accounts.sort((a, b) => a.id.localeCompare(b.id)).slice(0, 120);
}

function snapshotAccounts() {
  let complete = true;
  const accounts = [];
  for (const account of state.data.accounts) {
    const value = accountBaseValue(account);
    if (value === null) {
      complete = false;
      continue;
    }
    accounts.push({
      id: String(account.id || '').trim(),
      name: String(account.name || '').trim().slice(0, 80),
      value: round(Math.max(0, value), 2),
    });
  }
  return {
    accounts: accounts.filter((account) => account.id).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 120),
    complete,
  };
}

function accountsSignature(accounts, complete) {
  return JSON.stringify({
    complete: complete !== false,
    accounts: (accounts || []).map((account) => [String(account.id || ''), String(account.name || ''), round(number(account.value, 0), 2)]),
  });
}

function normalizeData(raw) {
  const base = emptyData();
  if (!raw || typeof raw !== 'object') return base;
  const plan = raw.plan && typeof raw.plan === 'object' ? raw.plan : {};
  const rawAccounts = Array.isArray(raw.accounts) ? raw.accounts : [];
  const categories = normalizeCategories(raw, rawAccounts);
  return {
    version: STORE_VERSION,
    onboarded: raw.onboarded === true,
    draftStep: clamp(Math.round(number(raw.draftStep, 0)), 0, 3),
    base: normalizeCode(raw.base) || 'CNY',
    categories,
    accounts: rawAccounts.map((account) => normalizeAccount(account, categories)).filter(Boolean).slice(0, 120),
    history: normalizeHistory(raw.history, raw.base),
    plan: {
      monthly: Math.max(0, number(plan.monthly, 0)),
      target: Math.max(0, number(plan.target, 0)),
      targetDate: typeof plan.targetDate === 'string' ? plan.targetDate.slice(0, 7) : '',
      allocation: normalizeAllocation(plan.allocation, categories),
    },
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : null,
  };
}

function ensureAccountRow() {
  if (!state.data.accounts.length) {
    state.data.accounts.push({ id: uid(), name: '', type: defaultAccountType(), currency: state.data.base, amount: 0 });
  }
}

function activeAccounts() {
  return state.data.accounts.filter((account) => number(accountNative(account).value) > 0 || String(account.name || '').trim());
}

function categoryMeta(type) {
  return (state.data?.categories || []).find((category) => category.id === type)
    || { id: '', label: '未分类', short: '未分类', tone: 7 };
}

function categoryOf(account) {
  return categoryMeta(account?.type);
}

const categoryToneClass = (category) => `fa-tone-${Math.abs(Number(category?.tone) || 0) % CHART_COLORS.length}`;
const categoryColor = (category) => toneColor(category?.tone);

const MARKET_LABELS = {
  cn_stock: 'A股 / ETF',
  cn_fund: '国内基金',
  crypto: '加密货币',
  global_stock: '海外股票',
};
const MARKET_CURRENCY = { cn_stock: 'CNY', cn_fund: 'CNY', crypto: 'USD', global_stock: 'USD' };
const MARKET_HINTS = {
  cn_stock: '600519 / 510300',
  cn_fund: '161725 / 012414',
  crypto: 'BTC / ETH / SOL',
  global_stock: 'AAPL / MSFT / 0700.HK / 7203.T',
};

function suggestedMarket(label) {
  const text = String(label || '');
  if (/基金|ETF|理财|资管|债券/i.test(text)) return 'cn_fund';
  if (/美股|海外|国外|境外|港股|日股|欧股|全球/i.test(text)) return 'global_stock';
  if (/股票|证券|A股/i.test(text)) return 'cn_stock';
  if (/加密|数字货币|币/i.test(text)) return 'crypto';
  return '';
}

function normalizeCnSymbol(raw) {
  const value = String(raw || '').trim().toLowerCase();
  if (/^(sh|sz|bj)\d{6}$/.test(value)) return value;
  if (!/^\d{6}$/.test(value)) return '';
  if ('569'.includes(value[0])) return `sh${value}`;
  if ('0123'.includes(value[0])) return `sz${value}`;
  if ('48'.includes(value[0])) return `bj${value}`;
  return '';
}

function normalizeFundCode(raw) {
  const value = String(raw || '').trim().toLowerCase().replace(/^(jj|sh|sz|of)/, '');
  return /^\d{6}$/.test(value) ? value : '';
}

function normalizeGlobalSymbol(raw) {
  let value = String(raw || '').trim().toUpperCase().replace(/\s+/g, '');
  value = value.replace(/^(NASDAQ|NYSE|AMEX|HKEX|TSE|LSE|XETRA|FRA):/, '');
  if (!/^[A-Z0-9^][A-Z0-9.\-]{0,19}$/.test(value)) return '';
  if (/^[A-Z]{1,6}\.[A-Z]$/.test(value)) value = `${value.slice(0, -2)}-${value.slice(-1)}`;
  return value;
}

function currencyForGlobalSymbol(raw) {
  const symbol = normalizeGlobalSymbol(raw);
  if (/\.HK$/.test(symbol)) return 'HKD';
  if (/\.T$/.test(symbol)) return 'JPY';
  if (/\.(DE|PA|AS|MI|MC|BR|LS)$/.test(symbol)) return 'EUR';
  if (/\.L$/.test(symbol)) return 'GBP';
  if (/\.TO$/.test(symbol)) return 'CAD';
  if (/\.AX$/.test(symbol)) return 'AUD';
  return 'USD';
}

function liveQuoteFor(account) {
  if (account?.mode !== 'market') return null;
  if (account.market === 'cn_stock') {
    return state.market.quotes[normalizeCnSymbol(account.symbol)] || null;
  }
  if (account.market === 'cn_fund') {
    return state.market.funds[normalizeFundCode(account.symbol)] || null;
  }
  if (account.market === 'crypto') {
    const code = normalizeCode(account.symbol);
    const price = code === 'USD' || STABLES.has(code) ? 1 : state.rates?.crypto?.[code];
    if (!(number(price) > 0)) return null;
    return { price: number(price), currency: 'USD', source: 'finance', as_of: state.rates?.fetched_at || '' };
  }
  if (account.market === 'global_stock') {
    return state.market.globals[normalizeGlobalSymbol(account.symbol)] || null;
  }
  return null;
}

function accountNative(account) {
  if (account?.mode !== 'market') {
    const principal = Math.max(0, number(account?.amount));
    const interest = accruedInterest(account);
    return {
      value: principal + interest,
      principal,
      interest,
      currency: account?.currency || 'CNY',
      live: false,
      stale: false,
      quote: null,
    };
  }
  const quote = liveQuoteFor(account);
  const currency = quote?.currency || (account.market === 'global_stock'
    ? normalizeCode(account.currency) || currencyForGlobalSymbol(account.symbol)
    : MARKET_CURRENCY[account.market] || 'CNY');
  const quantity = Math.max(0, number(account.quantity));
  if (quote && number(quote.price) > 0) {
    const stale = quote._fetched_at ? Date.now() - quote._fetched_at > 5 * 60 * 1000 : false;
    return { value: quantity * number(quote.price), currency, live: true, stale, quote };
  }
  const fallback = Math.max(0, number(account.amount)) || quantity * Math.max(0, number(account.cost_price));
  return { value: fallback, currency, live: false, stale: false, quote: null };
}

function dailyChangeFor(account) {
  if (account?.mode !== 'market') return null;
  const quote = liveQuoteFor(account);
  if (!quote) return null;
  const quantity = Math.max(0, number(account.quantity));
  const price = number(quote.price);
  if (!(price > 0) || !(quantity > 0)) return null;
  const rawChange = quote.change === null || quote.change === undefined ? NaN : Number(quote.change);
  const pct = quote.change_pct === null || quote.change_pct === undefined ? null : Number(quote.change_pct);
  let native = Number.isFinite(rawChange) ? rawChange : null;
  if (native === null) {
    if (!Number.isFinite(pct)) return null;
    const previous = price / (1 + pct / 100);
    native = (price - previous) * quantity;
  } else {
    native *= quantity;
  }
  if (!Number.isFinite(native)) return null;
  const base = toBase(native, quote.currency || account.currency);
  if (base === null) return null;
  return { native, base, pct: Number.isFinite(pct) ? pct : null };
}

function accountBaseValue(account) {
  const native = accountNative(account);
  return toBase(native.value, native.currency);
}

function accountCostNative(account) {
  if (account?.mode !== 'market') return 0;
  const stored = Math.max(0, number(account.cost_amount));
  if (stored > 0) return stored;
  return Math.max(0, number(account.quantity)) * Math.max(0, number(account.cost_price));
}

function accountCostBase(account) {
  const cost = accountCostNative(account);
  if (!(cost > 0)) return 0;
  const native = accountNative(account);
  const base = toBase(cost, native.currency);
  return base === null ? null : base;
}

function accountPnl(account) {
  if (account?.mode !== 'market') return null;
  const value = accountBaseValue(account);
  const cost = accountCostBase(account);
  if (value === null || !(cost > 0)) return null;
  return { value: value - cost, pct: (value - cost) / cost * 100, cost };
}

/* --------------------------------------------------------------------------
 * 汇率与金额
 * ----------------------------------------------------------------------- */

function usdPerUnit(code) {
  const currency = normalizeCode(code);
  if (!currency) return null;
  if (currency === 'USD') return 1;
  if (state.rates?.crypto?.[currency]) return number(state.rates.crypto[currency], 0) || null;
  if (state.rates?.fiat?.[currency]) return 1 / number(state.rates.fiat[currency]);
  if (STABLES.has(currency)) return 1;
  return null;
}

function toBase(amount, code, base = state.data.base) {
  const value = number(amount, 0);
  if (!value) return 0;
  if (normalizeCode(code) === normalizeCode(base)) return value;
  const from = usdPerUnit(code);
  const target = usdPerUnit(base);
  if (from === null || target === null || !target) return null;
  return (value * from) / target;
}

function totals() {
  let total = 0;
  let missing = 0;
  let cost = 0;
  let pnl = 0;
  let marketCount = 0;
  let liveCount = 0;
  let daily = 0;
  let dailyCount = 0;
  let interest = 0;
  for (const account of state.data.accounts) {
    const converted = accountBaseValue(account);
    if (converted === null) {
      missing += 1;
      continue;
    }
    if (!(converted > 0)) continue;
    total += converted;
    if (account.mode === 'market') {
      marketCount += 1;
      const native = accountNative(account);
      if (native.live) liveCount += 1;
      const accountCost = accountCostBase(account);
      if (accountCost && accountCost > 0) {
        cost += accountCost;
        pnl += converted - accountCost;
      }
      const change = dailyChangeFor(account);
      if (change) {
        daily += change.base;
        dailyCount += 1;
      }
    } else {
      const cashInterest = accruedInterest(account);
      if (cashInterest > 0) {
        const baseInterest = toBase(cashInterest, account.currency);
        if (baseInterest !== null) interest += baseInterest;
      }
    }
  }
  const previousTotal = total - daily;
  const dailyPct = dailyCount && previousTotal > 0 ? (daily / previousTotal) * 100 : null;
  return { total, missing, cost, pnl, marketCount, liveCount, daily, dailyCount, dailyPct, interest };
}

function categoryTotals() {
  const map = Object.fromEntries(state.data.categories.map((category) => [category.id, 0]));
  let missing = 0;
  for (const account of state.data.accounts) {
    const converted = accountBaseValue(account);
    if (converted === null) {
      missing += 1;
      continue;
    }
    if (!(converted > 0)) continue;
    const category = categoryOf(account);
    if (!category.id) continue;
    map[category.id] = (map[category.id] || 0) + converted;
  }
  return { map, total: sum(Object.values(map)), missing };
}

function currencyTotals() {
  const map = new Map();
  for (const account of state.data.accounts) {
    const native = accountNative(account);
    const converted = toBase(native.value, native.currency);
    if (converted === null || !(converted > 0)) continue;
    const current = map.get(native.currency) || { code: native.currency, native: 0, base: 0 };
    current.native += number(native.value);
    current.base += converted;
    map.set(native.currency, current);
  }
  return [...map.values()].sort((a, b) => b.base - a.base);
}

function planStats(total) {
  const target = Math.max(0, number(state.data.plan.target));
  const monthly = Math.max(0, number(state.data.plan.monthly));
  const percent = target > 0 ? clamp((total / target) * 100, 0, 100) : 0;
  const remaining = Math.max(0, target - total);
  let months = null;
  let eta = null;
  if (remaining > 0 && monthly > 0) {
    months = Math.ceil(remaining / monthly);
    const date = new Date();
    date.setMonth(date.getMonth() + months);
    eta = `${date.getFullYear()}年${date.getMonth() + 1}月`;
  }
  let dateDelta = null;
  if (eta && state.data.plan.targetDate) {
    const [year, month] = state.data.plan.targetDate.split('-').map(Number);
    if (year && month) {
      const targetDate = new Date(year, month - 1, 1);
      const etaDate = new Date();
      etaDate.setMonth(etaDate.getMonth() + (months || 0));
      const diff = (etaDate.getFullYear() - targetDate.getFullYear()) * 12 + (etaDate.getMonth() - targetDate.getMonth());
      dateDelta = diff;
    }
  }
  return { target, monthly, percent, remaining, months, eta, dateDelta };
}

function rateNote() {
  if (state.ratesLoading) return '正在获取实时汇率…';
  if (state.ratesError) return '汇率暂不可用，当前只合计同币种资产；稍后点右上角刷新。';
  if (!state.rates) return '正在准备汇率…';
  const time = fmtTime(state.rates.fetched_at);
  const stale = state.rates.stale ? ' · 使用上次缓存' : '';
  return `汇率已更新${time ? ` · ${time}` : ''}${stale} · 1 USD = ${fmtNumber(state.rates.fiat?.CNY || 0, 4)} CNY`;
}

/* --------------------------------------------------------------------------
 * 基础 HTML
 * ----------------------------------------------------------------------- */

function icon(name, size = 16) {
  const paths = {
    refresh: '<path d="M21 12a9 9 0 1 1-2.64-6.36"/><path d="M21 3v6h-6"/>',
    plus: '<path d="M12 5v14"/><path d="M5 12h14"/>',
    close: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18"/><path d="M8 6V4h8v2"/><path d="M19 6l-1 14H6L5 6"/><path d="M10 11v5"/><path d="M14 11v5"/>',
    arrow: '<path d="M5 12h14"/><path d="m13 6 6 6-6 6"/>',
    check: '<path d="m5 12 4 4L19 6"/>',
    wallet: '<path d="M20 7V5a2 2 0 0 0-2-2H5a2 2 0 0 0 0 4h15v14H5a2 2 0 0 1-2-2V5"/><path d="M16 13h4"/>',
    target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
    chart: '<path d="M3 3v18h18"/><path d="M7 15l4-4 3 3 5-7"/>',
    coins: '<circle cx="9" cy="9" r="5"/><path d="M15 5a5 5 0 1 1-4 8"/><path d="M7 9h4"/><path d="M9 7v4"/>',
  };
  return `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${paths[name] || paths.chart}</svg>`;
}

function currencyDatalist() {
  const seen = new Set();
  const items = [];
  const add = (code, label, group) => {
    const normalized = normalizeCode(code);
    if (!normalized || seen.has(normalized)) return;
    seen.add(normalized);
    items.push(`<option value="${escapeAttr(normalized)}" label="${escapeAttr(label || currencyLabel(normalized))}"${group ? ` data-group="${group}"` : ''}></option>`);
  };
  FIAT_COMMON.forEach(([code, name]) => add(code, `${code} · ${name}`, 'fiat'));
  Object.keys(state.rates?.fiat || {}).sort().forEach((code) => add(code, currencyLabel(code), 'fiat'));
  CRYPTO_COMMON.forEach(([code, name]) => add(code, `${code} · ${name}`, 'crypto'));
  Object.keys(state.rates?.crypto || {}).sort().forEach((code) => add(code, currencyLabel(code), 'crypto'));
  return `<datalist id="${listId}">${items.join('')}</datalist>`;
}

function currencyInput(field, value, extra = '') {
  return `<input class="fa-input fa-currency-input" data-field="${field}" list="${listId}" value="${escapeAttr(value)}" maxlength="10" autocomplete="off" spellcheck="false" ${extra}>`;
}

function typeOptions(selected) {
  const categories = state.data.categories;
  if (!categories.length) return '<option value="">先新建类型</option>';
  return categories.map((category) => `<option value="${escapeAttr(category.id)}"${category.id === selected ? ' selected' : ''}>${esc(category.label)}</option>`).join('');
}

function typeChip(category) {
  return `<span class="fa-type-chip ${categoryToneClass(category)}"><span class="fa-dot"></span>${esc(category.label)}</span>`;
}

function typeBar() {
  const categories = state.data.categories;
  return `<div class="fa-type-bar">
    <div class="fa-type-summary">
      <span class="fa-field-label">资产类型</span>
      <div class="fa-type-chips">${categories.length ? categories.map(typeChip).join('') : '<span class="fa-type-empty-copy">还没有类型，先建一个。</span>'}</div>
    </div>
    <button class="fa-ghost fa-compact" type="button" data-action="manage-types">${categories.length ? '管理类型' : '新建类型'}</button>
  </div>`;
}

function typeManager() {
  const categories = state.data.categories;
  return `<section class="fa-type-panel">
    <header class="fa-type-panel-head">
      <div><strong>资产类型</strong><span>自己定。图表、配置和明细都会按这些类型归类。</span></div>
      <button class="fa-link" type="button" data-action="close-types">完成</button>
    </header>
    <div class="fa-type-list">${categories.map((category) => `<div class="fa-type-row" data-cat-id="${escapeAttr(category.id)}">
      <button class="fa-tone-pick ${categoryToneClass(category)}" type="button" data-action="cycle-tone" data-cat="${escapeAttr(category.id)}" title="换颜色" aria-label="换颜色"></button>
      <input class="fa-input" data-field="cat-label" data-cat="${escapeAttr(category.id)}" value="${escapeAttr(category.label)}" maxlength="24" aria-label="类型名称">
      <button class="fa-icon-btn fa-danger" type="button" data-action="delete-category" data-cat="${escapeAttr(category.id)}" title="删除类型" aria-label="删除类型">${icon('trash', 14)}</button>
    </div>`).join('')}</div>
    <button class="fa-add-row" type="button" data-action="add-category">${icon('plus', 15)} 新建类型</button>
    ${categories.length ? '' : '<p class="fa-note">比如：现金、理财、黄金、保险。只建你真正有的。</p>'}
  </section>`;
}

function accountRow(account, index, onboarding = false) {
  const converted = toBase(account.amount, account.currency);
  const convertedText = number(account.amount) <= 0
    ? '填一笔金额'
    : converted === null
      ? '汇率待补'
      : `≈ ${fmtMoney(converted, state.data.base)}`;
  return `<div class="fa-acct-row" data-row-id="${escapeAttr(account.id)}">
    <div class="fa-acct-main">
      <label class="fa-field-label">名称</label>
      <input class="fa-input" data-field="name" value="${escapeAttr(account.name)}" maxlength="60" placeholder="例如 招行活期 / Binance / 冷钱包">
    </div>
    <div class="fa-acct-type">
      <label class="fa-field-label">资产类型</label>
      <select class="fa-input" data-field="type">${typeOptions(account.type)}</select>
    </div>
    <div class="fa-acct-amount">
      <label class="fa-field-label">金额</label>
      <input class="fa-input" type="number" inputmode="decimal" min="0" step="any" data-field="amount" value="${number(account.amount) || ''}" placeholder="0.00">
    </div>
    <div class="fa-acct-currency">
      <label class="fa-field-label">币种</label>
      ${currencyInput('currency', account.currency)}
    </div>
    <button class="fa-icon-btn fa-row-remove" type="button" data-action="remove-row" title="移除这笔" aria-label="移除这笔">${icon('close', 14)}</button>
    <div class="fa-acct-conv" data-fa-conv>${esc(convertedText)}</div>
  </div>`;
}

/* --------------------------------------------------------------------------
 * 图表
 * ----------------------------------------------------------------------- */

function donutChart(items, size = 200, stroke = 22, center = '') {
  const total = sum(items.map((item) => item.value));
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  let offset = 0;
  const segments = items.filter((item) => item.value > 0).map((item, index) => {
    const fraction = total > 0 ? item.value / total : 0;
    const length = fraction * circumference;
    const visible = Math.max(0.8, length - 1.6);
    const segment = `<circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none"
      stroke="${item.color || CHART_COLORS[index % CHART_COLORS.length]}" stroke-width="${stroke}"
      stroke-linecap="butt" transform="rotate(-90 ${size / 2} ${size / 2})"
      stroke-dasharray="0 ${circumference.toFixed(2)}"
      stroke-dashoffset="${(-offset).toFixed(2)}"
      data-fa-donut-seg data-dash="${visible.toFixed(2)} ${(circumference - visible).toFixed(2)}">
      <title>${esc(item.label)} · ${fmtPct(fraction * 100)}</title>
    </circle>`;
    offset += length;
    return segment;
  }).join('');
  return `<div class="fa-donut-wrap" data-size="${size}">
    <svg class="fa-donut" viewBox="0 0 ${size} ${size}" role="img" aria-label="资产分布饼图">
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--wb-line-soft)" stroke-width="${stroke}"></circle>
      ${segments}
    </svg>
    <div class="fa-donut-center">${center || `<strong>${items.filter((item) => item.value > 0).length}</strong><span>类资产</span>`}</div>
  </div>`;
}

function progressRing(percent, size = 128, stroke = 9) {
  const radius = (size - stroke) / 2;
  const circumference = 2 * Math.PI * radius;
  const safe = clamp(percent, 0, 100);
  const offset = circumference * (1 - safe / 100);
  return `<div class="fa-ring" data-size="${size}">
    <svg viewBox="0 0 ${size} ${size}" aria-hidden="true">
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--wb-line-soft)" stroke-width="${stroke}"></circle>
      <circle cx="${size / 2}" cy="${size / 2}" r="${radius}" fill="none" stroke="var(--wb-accent)" stroke-width="${stroke}"
        stroke-linecap="round" stroke-dasharray="${circumference.toFixed(2)}" stroke-dashoffset="${circumference.toFixed(2)}"
        transform="rotate(-90 ${size / 2} ${size / 2})" data-fa-ring data-offset="${offset.toFixed(2)}"></circle>
    </svg>
    <div class="fa-ring-label"><strong>${Math.round(safe)}%</strong><span>目标</span></div>
  </div>`;
}

function allocationDrift(total, map) {
  return state.data.categories
    .map((category) => {
      const actualPct = total > 0 ? ((map[category.id] || 0) / total) * 100 : 0;
      const targetPct = clamp(number(state.data.plan.allocation?.[category.id]), 0, 100);
      return { category, actualPct, targetPct, delta: actualPct - targetPct };
    })
    .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
}

function driftRow(item) {
  const { category, actualPct, targetPct, delta } = item;
  const amount = Math.abs(Math.round(delta));
  const high = delta > 0;
  return `<div class="fa-drift-row ${categoryToneClass(category)}">
    <span class="fa-dot"></span>
    <span class="fa-drift-name" title="${escapeAttr(category.label)}">${esc(category.label)}</span>
    <span class="fa-drift-now">现在 <b>${fmtPct(actualPct, 0)}</b></span>
    <span class="fa-drift-target">目标 <b>${fmtPct(targetPct, 0)}</b></span>
    <span class="fa-drift-delta ${high ? 'is-high' : 'is-low'}">${high ? '高' : '低'} ${amount} 点</span>
  </div>`;
}

function stackedBar(items, total) {
  if (total <= 0) return '<div class="fa-stack fa-stack-empty"></div>';
  let x = 0;
  const rects = items.map((item, index) => {
    const value = number(item.value ?? item.base);
    const width = total > 0 ? clamp((value / total) * 100, 0, 100) : 0;
    const rect = `<rect x="${x.toFixed(3)}" y="0" width="${width.toFixed(3)}" height="13" fill="${item.color || CHART_COLORS[index % CHART_COLORS.length]}"><title>${esc(item.label || item.code)} ${fmtPct(width)}</title></rect>`;
    x += width;
    return rect;
  }).join('');
  return `<svg class="fa-stack" viewBox="0 0 100 13" preserveAspectRatio="none" role="img" aria-label="币种分布">${rects}</svg>`;
}

/* --------------------------------------------------------------------------
 * 引导页
 * ----------------------------------------------------------------------- */

const STEP_META = [
  { kicker: '开始', title: '先看清，再安排' },
  { kicker: '目前资产', title: '把现在的钱放进来' },
  { kicker: '目标配置', title: '你想怎么分配？' },
  { kicker: '计划', title: '给未来定个节奏' },
];

function stepIntro() {
  return `<section class="fa-intro">
    <div class="fa-orbit" aria-hidden="true">
      <span class="fa-orbit-ring r1"></span>
      <span class="fa-orbit-ring r2"></span>
      <span class="fa-orbit-ring r3"></span>
      <span class="fa-coin c1">¥</span>
      <span class="fa-coin c2">$</span>
      <span class="fa-coin c3">₿</span>
      <span class="fa-coin c4">Ξ</span>
      <span class="fa-orbit-core">${icon('wallet', 30)}</span>
    </div>
    <span class="fa-kicker">3 分钟 · 一张图</span>
    <h4>先看清，再安排。</h4>
    <p>把银行、交易所、钱包和股票账户里的资产放进来。支持 160+ 法币和主流加密货币，自动按实时汇率折算成你选的报告货币。</p>
    <div class="fa-intro-chips"><span>多币种</span><span>分布饼图</span><span>目标配置</span><span>计划进度</span></div>
    <p class="fa-privacy">数据只保存在你的工作台，不上传第三方。</p>
  </section>`;
}

function stepAssets() {
  ensureAccountRow();
  const { total, missing } = totals();
  return `<section class="fa-step">
    <header class="fa-step-head">
      <span class="fa-kicker">01 · 目前资产</span>
      <h4>把现在的钱放进来</h4>
      <p>先记大头，不用一次记全。资产类型由你定，只建自己真正有的。</p>
    </header>
    ${state.typesOpen ? typeManager() : typeBar()}
    <div class="fa-base-row">
      <div>
        <label class="fa-field-label">报告货币</label>
        <div class="fa-base-input">${currencyInput('base', state.data.base)}</div>
      </div>
      <p>所有图表以此计价。换币种不会改动你录入的原金额。</p>
    </div>
    <div class="fa-accounts-editor">${state.data.accounts.map((account, index) => accountRow(account, index, true)).join('')}</div>
    <button class="fa-add-row" type="button" data-action="add-row">${icon('plus', 15)} 再加一笔资产</button>
    <div class="fa-live-total" data-fa-live-total>${liveTotalHtml(total, missing)}</div>
    <p class="fa-rate-note" data-fa-rate-note>${esc(rateNote())}</p>
  </section>`;
}

function liveTotalHtml(total, missing) {
  return `<span>已录入合计</span><strong>${fmtMoney(total, state.data.base)}</strong>${missing ? `<em>${missing} 笔缺少汇率，暂未计入</em>` : ''}`;
}

function stepAllocation() {
  const actual = categoryTotals();
  const items = state.data.categories.map((category) => ({
    id: category.id,
    label: category.label,
    short: category.label,
    value: actual.map[category.id] || 0,
    color: categoryColor(category),
    tone: category.tone,
  }));
  return `<section class="fa-step">
    <header class="fa-step-head">
      <span class="fa-kicker">02 · 目标配置</span>
      <h4>你想怎么分配？</h4>
      <p>左边是现在的结构，右边是你希望的比例。按现状起步，或均分后拖动调整；不一定要和现在一样。</p>
    </header>
    <div class="fa-alloc-layout">
      <div class="fa-current-mini">
        <div class="fa-panel-label">当前结构</div>
        ${actual.total > 0 ? donutChart(items, 164, 20, `<strong>${items.filter((item) => item.value > 0).length}</strong><span>类</span>`) : '<div class="fa-empty-mini">录入资产后显示</div>'}
        <div class="fa-mini-legend">${items.map((item) => `<div><span class="fa-dot ${categoryToneClass(item)}"></span><span>${esc(item.short)}</span><b>${actual.total > 0 ? fmtPct((item.value / actual.total) * 100, 0) : '—'}</b></div>`).join('')}</div>
      </div>
      <div class="fa-alloc-editor">
        <div class="fa-presets">
          <span>起步</span>
          <button type="button" data-action="alloc-current">按现状</button>
          <button type="button" data-action="alloc-even">均分</button>
        </div>
        <div class="fa-alloc-rows">${allocationRows()}</div>
        <div class="fa-alloc-sum" data-fa-alloc-sum>${allocSumText()}</div>
      </div>
    </div>
  </section>`;
}

function allocationRows() {
  const allocation = state.data.plan.allocation || {};
  if (!state.data.categories.length) return '<p class="fa-note">先回到上一步，建一个资产类型。</p>';
  return state.data.categories.map((category) => {
    const value = clamp(round(number(allocation[category.id]), 0), 0, 100);
    return `<div class="fa-alloc-row ${categoryToneClass(category)}" data-alloc-cat="${escapeAttr(category.id)}">
      <span class="fa-dot"></span>
      <span class="fa-alloc-label">${esc(category.label)}</span>
      <input type="range" min="0" max="100" step="1" value="${value}" data-field="alloc" data-cat="${escapeAttr(category.id)}" aria-label="${escapeAttr(category.label)}目标比例">
      <input class="fa-input fa-alloc-num" type="number" min="0" max="100" step="1" value="${value}" data-field="alloc" data-cat="${escapeAttr(category.id)}" aria-label="${escapeAttr(category.label)}目标比例数值">
      <span class="fa-alloc-pct">%</span>
    </div>`;
  }).join('');
}

function allocSumText() {
  const total = sum(state.data.categories.map((category) => number(state.data.plan.allocation?.[category.id])));
  return total === 100
    ? `<span class="is-ok">${icon('check', 13)} 合计 100%</span>`
    : `<span class="is-warn">合计 ${round(total, 0)}% · 继续时按比例自动归一</span>`;
}

function stepPlan() {
  const stats = planStats(totals().total);
  return `<section class="fa-step">
    <header class="fa-step-head">
      <span class="fa-kicker">03 · 计划</span>
      <h4>给未来定个节奏</h4>
      <p>不填也可以。填了之后，总览会显示目标进度和预计达成时间。</p>
    </header>
    <div class="fa-plan-form">
      <label class="fa-plan-field">
        <span>每月计划投入</span>
        <div class="fa-money-input"><i>${SYMBOLS[state.data.base] || state.data.base}</i><input class="fa-input" type="number" inputmode="decimal" min="0" step="any" data-field="monthly" value="${number(state.data.plan.monthly) || ''}" placeholder="0.00"></div>
      </label>
      <label class="fa-plan-field">
        <span>目标总资产</span>
        <div class="fa-money-input"><i>${SYMBOLS[state.data.base] || state.data.base}</i><input class="fa-input" type="number" inputmode="decimal" min="0" step="any" data-field="target" value="${number(state.data.plan.target) || ''}" placeholder="0.00"></div>
      </label>
      <label class="fa-plan-field">
        <span>目标日期 <small>可选</small></span>
        <input class="fa-input" type="month" data-field="targetDate" value="${escapeAttr(state.data.plan.targetDate)}">
      </label>
    </div>
    <div class="fa-plan-preview" data-fa-plan-live>${planPreviewHtml(stats)}</div>
    <p class="fa-note">计划只做测算，不会自动扣款，也不构成投资建议。</p>
  </section>`;
}

function planPreviewHtml(stats) {
  const total = totals().total;
  const parts = [];
  if (stats.target <= 0) {
    parts.push('<strong>还没有目标</strong><span>设一个数字，就能看到进度。</span>');
  } else if (total >= stats.target) {
    parts.push('<strong>已经达到目标 🎉</strong><span>可以把目标调高，或开始下一阶段。</span>');
  } else if (stats.months) {
    parts.push(`<strong>预计 ${esc(stats.eta)} 达成</strong><span>还差 ${fmtMoney(stats.remaining, state.data.base)}，按每月 ${fmtMoney(stats.monthly, state.data.base)} 计算，约 ${stats.months} 个月。</span>`);
    if (stats.dateDelta !== null) {
      parts.push(stats.dateDelta > 0
        ? `<em>比目标日期晚约 ${stats.dateDelta} 个月</em>`
        : `<em class="is-ok">比目标日期早约 ${Math.abs(stats.dateDelta)} 个月</em>`);
    }
  } else {
    parts.push(`<strong>还差 ${fmtMoney(stats.remaining, state.data.base)}</strong><span>填一个每月投入，就能估算达成时间。</span>`);
  }
  return `<div class="fa-plan-preview-main">
    ${progressRing(stats.percent, 118, 9)}
    <div class="fa-plan-copy">${parts.join('')}</div>
  </div>`;
}

function onboardingBody() {
  const meta = STEP_META[state.step] || STEP_META[0];
  const content = state.step === 0 ? stepIntro() : state.step === 1 ? stepAssets() : state.step === 2 ? stepAllocation() : stepPlan();
  const nextLabel = state.step === 0 ? '开始梳理' : state.step === 3 ? '完成，生成总览' : '继续';
  const hint = state.step === 1 ? '之后还可以随时补记' : state.step === 2 ? '比例会自动归一' : state.step === 3 ? '完成后再看总览' : '';
  return `${currencyDatalist()}<section class="fa-onboard">
    <div class="fa-progress" data-step="${state.step}">
      <div class="fa-progress-meta"><span>${state.step + 1} / 4</span><span>${meta.kicker}</span></div>
      <div class="fa-progress-track"><span></span></div>
    </div>
    <div class="fa-stage" data-fa-stage>${content}</div>
    <footer class="fa-nav">
      <button class="fa-ghost" type="button" data-action="prev"${state.step === 0 ? ' hidden' : ''}>上一步</button>
      <div class="fa-nav-actions">
        ${hint ? `<span class="fa-nav-hint">${hint}</span>` : ''}
        <button class="fa-primary" type="button" data-action="${state.step === 3 ? 'finish' : 'next'}">${nextLabel}${state.step === 3 ? '' : icon('arrow', 15)}</button>
      </div>
    </footer>
  </section>`;
}

/* --------------------------------------------------------------------------
 * 总览页
 * ----------------------------------------------------------------------- */

function recordSnapshot() {
  if (!state.data?.onboarded) return false;
  const total = round(totals().total, 2);
  if (!(total > 0)) return false;
  const today = todayISO();
  const base = state.data.base;
  const snapshot = snapshotAccounts();
  const history = Array.isArray(state.data.history) ? state.data.history.slice() : [];
  const index = history.findIndex((point) => point?.date === today && point?.base === base);
  const updatedAt = new Date().toISOString();
  if (index >= 0) {
    const current = history[index];
    const currentSignature = Array.isArray(current.accounts)
      ? accountsSignature(current.accounts, current.accounts_complete)
      : null;
    const nextSignature = accountsSignature(snapshot.accounts, snapshot.complete);
    if (Math.abs(number(current.total) - total) < 0.005 && current.updated_at && currentSignature === nextSignature) return false;
    history[index] = {
      ...current,
      total,
      accounts: snapshot.accounts,
      accounts_complete: snapshot.complete,
      updated_at: updatedAt,
    };
  } else {
    history.push({
      date: today,
      total,
      base,
      accounts: snapshot.accounts,
      accounts_complete: snapshot.complete,
      updated_at: updatedAt,
    });
  }
  state.data.history = history
    .filter((point) => point && dateTimestamp(point.date) !== null)
    .sort((a, b) => dateTimestamp(a.date) - dateTimestamp(b.date) || String(a.base).localeCompare(String(b.base)))
    .slice(-HISTORY_MAX);
  return true;
}

function historyStorageKey() {
  const instance = String(state.ctx?.instance?.instance_id || 'default').replace(/[^a-zA-Z0-9_-]/g, '').slice(-24);
  return `${HISTORY_STORAGE_KEY}:${instance || 'default'}`;
}

function readHistoryDays() {
  try {
    const saved = Number(window.localStorage.getItem(historyStorageKey()));
    return HISTORY_RANGES.includes(saved) ? saved : 30;
  } catch {
    return 30;
  }
}

function persistHistoryDays(days) {
  try {
    window.localStorage.setItem(historyStorageKey(), String(days));
  } catch {
    /* 隐私模式下忽略 */
  }
}

function historyPointsForRange(days) {
  const base = state.data.base;
  const endStamp = dateTimestamp(todayISO());
  const startStamp = endStamp - (days - 1) * 86400000;
  const all = Array.isArray(state.data.history) ? state.data.history : [];
  const byDate = new Map();
  for (const point of all) {
    if (!point || point.base !== base) continue;
    const stamp = dateTimestamp(point.date);
    if (stamp === null || stamp < startStamp || stamp > endStamp) continue;
    byDate.set(point.date, point);
  }
  const points = [...byDate.values()].sort((a, b) => dateTimestamp(a.date) - dateTimestamp(b.date));
  const otherBases = [...new Set(all
    .filter((point) => point && point.base !== base && dateTimestamp(point.date) !== null)
    .map((point) => point.base))];
  return { days, base, points, otherBases, startStamp, endStamp };
}

function niceHistoryTicks(min, max) {
  let low = Number(min);
  let high = Number(max);
  if (!(high > low)) {
    const pad = Math.max(Math.abs(high) * 0.02, 1);
    low -= pad;
    high += pad;
  }
  const rough = (high - low) / 4;
  const power = 10 ** Math.floor(Math.log10(Math.max(rough, 1e-9)));
  const normalized = rough / power;
  const step = (normalized <= 1 ? 1 : normalized <= 2 ? 2 : normalized <= 5 ? 5 : 10) * power;
  const first = Math.floor(low / step) * step;
  const last = Math.ceil(high / step) * step;
  const ticks = [];
  for (let value = first; value <= last + step * 0.5; value += step) ticks.push(round(value, 6));
  return ticks.length >= 2 ? ticks : [low, high];
}

function smoothHistoryPath(points) {
  if (!points.length) return '';
  const coords = points.map((item) => ({ x: item.x, y: item.y }));
  if (coords.length === 1) return `M${coords[0].x.toFixed(2)},${coords[0].y.toFixed(2)}`;
  if (coords.length === 2) return `M${coords[0].x.toFixed(2)},${coords[0].y.toFixed(2)}L${coords[1].x.toFixed(2)},${coords[1].y.toFixed(2)}`;
  const n = coords.length;
  const dx = [];
  const slope = [];
  for (let i = 0; i < n - 1; i += 1) {
    dx[i] = coords[i + 1].x - coords[i].x;
    slope[i] = dx[i] === 0 ? 0 : (coords[i + 1].y - coords[i].y) / dx[i];
  }
  const tangent = new Array(n).fill(0);
  tangent[0] = slope[0];
  tangent[n - 1] = slope[n - 2];
  for (let i = 1; i < n - 1; i += 1) tangent[i] = (slope[i - 1] + slope[i]) / 2;
  for (let i = 0; i < n - 1; i += 1) {
    const chord = slope[i];
    if (chord === 0) {
      tangent[i] = 0;
      tangent[i + 1] = 0;
      continue;
    }
    const a = tangent[i] / chord;
    const b = tangent[i + 1] / chord;
    const length = a * a + b * b;
    if (length > 9) {
      const scale = 3 / Math.sqrt(length);
      tangent[i] = scale * a * chord;
      tangent[i + 1] = scale * b * chord;
    }
  }
  let path = `M${coords[0].x.toFixed(2)},${coords[0].y.toFixed(2)}`;
  for (let i = 0; i < n - 1; i += 1) {
    const x0 = coords[i].x;
    const y0 = coords[i].y;
    const x1 = coords[i + 1].x;
    const y1 = coords[i + 1].y;
    const width = x1 - x0;
    path += `C${(x0 + width / 3).toFixed(2)},${(y0 + tangent[i] * width / 3).toFixed(2)} ${(x1 - width / 3).toFixed(2)},${(y1 - tangent[i + 1] * width / 3).toFixed(2)} ${x1.toFixed(2)},${y1.toFixed(2)}`;
  }
  return path;
}

function historyDateLabel(stamp, days) {
  const date = new Date(stamp);
  const month = String(date.getUTCMonth() + 1).padStart(2, '0');
  const day = String(date.getUTCDate()).padStart(2, '0');
  const year = String(date.getUTCFullYear()).slice(-2);
  return days >= 180 ? `${year}/${month}` : `${month}/${day}`;
}

function comparisonLabel(current, previous) {
  const diff = dateTimestamp(current?.date) - dateTimestamp(previous?.date);
  return diff === 86400000 ? '较上一天' : '较上次记录';
}

function historyAttributionHtml(current, previous, base) {
  if (!previous) return '<div class="fa-history-attribution is-note">区间第一笔</div>';
  if (!Array.isArray(current?.accounts) || !Array.isArray(previous?.accounts)) {
    return '<div class="fa-history-attribution is-note">这一天的分项还没记录</div>';
  }
  if (current.accounts_complete === false || previous.accounts_complete === false) {
    return '<div class="fa-history-attribution is-note">当天有资产缺少汇率，分项不完整</div>';
  }
  const previousMap = new Map(previous.accounts.map((account) => [account.id, account]));
  const currentIds = new Set(current.accounts.map((account) => account.id));
  const rows = [];
  for (const account of current.accounts) {
    const before = previousMap.get(account.id);
    const delta = number(account.value) - (before ? number(before.value) : 0);
    if (Math.abs(delta) < 0.005) continue;
    rows.push({
      name: account.name || '未命名资产',
      delta,
      label: before ? '' : '新增',
    });
  }
  for (const account of previous.accounts) {
    if (currentIds.has(account.id) || !(number(account.value) > 0.005)) continue;
    rows.push({ name: account.name || '未命名资产', delta: -number(account.value), label: '移除' });
  }
  rows.sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  if (!rows.length) return '<div class="fa-history-attribution is-note">分项没有变化</div>';
  const shown = rows.slice(0, 4).map((row) => `<div class="fa-history-attribution-row"><span class="fa-history-attribution-name">${esc(row.name)}${row.label ? `<i>${row.label}</i>` : ''}</span><b class="${row.delta >= 0 ? 'is-up' : 'is-down'}">${row.delta >= 0 ? '+' : ''}${fmtMoney(row.delta, base)}</b></div>`).join('');
  return `<div class="fa-history-attribution"><span class="fa-history-attribution-title">${comparisonLabel(current, previous)}明细</span>${shown}${rows.length > 4 ? `<small class="fa-history-attribution-more">另 ${rows.length - 4} 笔</small>` : ''}</div>`;
}

function historyTipHtml(index) {
  const view = state.historyView;
  const item = view?.points?.[index];
  if (!item) return '';
  const point = item.point;
  const previous = view.points[index - 1]?.point;
  const first = view.points[0]?.point;
  const daily = previous ? point.total - previous.total : null;
  const fromStart = first ? point.total - first.total : 0;
  const isToday = point.date === todayISO();
  const signed = (value) => `${value >= 0 ? '+' : ''}${fmtMoney(value, view.base)}`;
  const tone = (value) => value >= 0 ? 'is-up' : 'is-down';
  return `<span class="fa-history-tip-date">${esc(point.date)}${isToday ? ' · 今日实时' : ''}</span>
    <strong>${fmtMoney(point.total, view.base)}</strong>
    ${daily === null ? '<span class="fa-history-tip-note">区间第一笔</span>' : `<div class="fa-history-tip-row"><span>${comparisonLabel(point, previous)}</span><b class="${tone(daily)}">${signed(daily)}</b></div>`}
    <div class="fa-history-tip-row"><span>较期初</span><b class="${tone(fromStart)}">${signed(fromStart)}</b></div>
    ${historyAttributionHtml(point, previous, view.base)}`;
}

function paintHistoryHover(index) {
  const view = state.historyView;
  if (!view?.points?.length) return;
  const next = clamp(Math.round(index), 0, view.points.length - 1);
  const item = view.points[next];
  const chart = state.body?.querySelector('[data-fa-history-chart]');
  if (!chart) return;
  state.historyHover = next;
  const cross = chart.querySelector('[data-fa-history-crosshair]');
  const dot = chart.querySelector('[data-fa-history-dot]');
  const tip = chart.querySelector('[data-fa-history-tip]');
  const summary = chart.closest('[data-fa-panel-history]')?.querySelector('.fa-history-summary-main');
  if (summary) {
    if (view.summaryDefault === undefined) view.summaryDefault = summary.innerHTML;
    const point = item.point;
    const previous = view.points[next - 1]?.point;
    const daily = previous ? point.total - previous.total : null;
    const tone = daily === null ? '' : daily < 0 ? 'is-down' : 'is-up';
    summary.innerHTML = `<span>${esc(point.date)}</span><strong>${fmtMoney(point.total, view.base)}</strong><span class="${tone}">${daily === null ? '区间第一笔' : `${daily >= 0 ? '+' : ''}${fmtMoney(daily, view.base)}`}</span>`;
  }
  if (cross) {
    cross.classList.remove('is-hidden');
    cross.setAttribute('x1', item.x.toFixed(2));
    cross.setAttribute('x2', item.x.toFixed(2));
  }
  if (dot) {
    dot.classList.remove('is-hidden');
    dot.setAttribute('cx', item.x.toFixed(2));
    dot.setAttribute('cy', item.y.toFixed(2));
  }
  if (tip) {
    tip.hidden = false;
    tip.innerHTML = historyTipHtml(next);
  }
}

function clearHistoryHover(force = false) {
  if (state.historyPinned && !force) return;
  state.historyHover = null;
  const chart = state.body?.querySelector('[data-fa-history-chart]');
  if (!chart) return;
  chart.querySelector('[data-fa-history-crosshair]')?.classList.add('is-hidden');
  chart.querySelector('[data-fa-history-dot]')?.classList.add('is-hidden');
  const tip = chart.querySelector('[data-fa-history-tip]');
  if (tip) tip.hidden = true;
  const summary = chart.closest('[data-fa-panel-history]')?.querySelector('.fa-history-summary-main');
  if (summary && state.historyView?.summaryDefault !== undefined) summary.innerHTML = state.historyView.summaryDefault;
}

function handleHistoryPointer(event) {
  const view = state.historyView;
  const chart = event.currentTarget;
  if (!view?.points?.length) return;
  const rect = chart.getBoundingClientRect();
  if (!(rect.width > 0)) return;
  const xPct = clamp((event.clientX - rect.left) / rect.width * 100, 0, 100);
  let nearest = 0;
  let distance = Infinity;
  view.points.forEach((item, index) => {
    const next = Math.abs(item.xPct - xPct);
    if (next < distance) {
      distance = next;
      nearest = index;
    }
  });
  paintHistoryHover(nearest);
}

function handleHistoryDown(event) {
  const view = state.historyView;
  const chart = event.currentTarget;
  if (!view?.points?.length) return;
  const rect = chart.getBoundingClientRect();
  if (!(rect.width > 0)) return;
  const xPct = clamp((event.clientX - rect.left) / rect.width * 100, 0, 100);
  let nearest = 0;
  let distance = Infinity;
  view.points.forEach((item, index) => {
    const next = Math.abs(item.xPct - xPct);
    if (next < distance) {
      distance = next;
      nearest = index;
    }
  });
  if (state.historyPinned && state.historyHover === nearest) {
    state.historyPinned = false;
    clearHistoryHover(true);
    return;
  }
  state.historyPinned = true;
  paintHistoryHover(nearest);
}

function handleHistoryLeave() {
  if (!state.historyPinned) clearHistoryHover(true);
}

function handleHistoryKey(event) {
  const view = state.historyView;
  if (!view?.points?.length) return;
  const last = view.points.length - 1;
  let index = state.historyHover === null ? last : state.historyHover;
  if (event.key === 'ArrowLeft') index = Math.max(0, index - 1);
  else if (event.key === 'ArrowRight') index = Math.min(last, index + 1);
  else if (event.key === 'Home') index = 0;
  else if (event.key === 'End') index = last;
  else if (event.key === 'Escape') {
    state.historyPinned = false;
    clearHistoryHover(true);
    return;
  } else return;
  event.preventDefault();
  state.historyPinned = true;
  paintHistoryHover(index);
}

function handleHistoryFocus() {
  if (state.historyHover === null && state.historyView?.points?.length) {
    paintHistoryHover(state.historyView.points.length - 1);
  }
}

function bindHistoryChart() {
  const chart = state.body?.querySelector('[data-fa-history-chart]');
  if (!chart) return;
  chart.addEventListener('pointermove', handleHistoryPointer);
  chart.addEventListener('pointerdown', handleHistoryDown);
  chart.addEventListener('pointerleave', handleHistoryLeave);
  chart.addEventListener('keydown', handleHistoryKey);
  chart.addEventListener('focus', handleHistoryFocus);
  chart.addEventListener('blur', () => {
    if (!state.historyPinned) clearHistoryHover(true);
  });
}

function refreshHistoryPanel() {
  const panel = state.body?.querySelector('[data-fa-panel-history]');
  if (!panel) return;
  const activeDate = state.historyView?.points?.[state.historyHover]?.point?.date;
  const pinned = state.historyPinned;
  panel.outerHTML = historyChart();
  bindHistoryChart();
  if (activeDate) {
    const index = state.historyView?.points?.findIndex((item) => item.point.date === activeDate) ?? -1;
    if (index >= 0) {
      state.historyPinned = pinned;
      paintHistoryHover(index);
    }
  }
}

function touchTodaySnapshot() {
  if (!state.data?.onboarded || state.disposed) return;
  if (!recordSnapshot()) return;
  if (state.view === 'dashboard' && !state.editing && state.typesOpen !== true) refreshHistoryPanel();
  if (state.historySaveTimer) return;
  state.historySaveTimer = window.setTimeout(() => {
    state.historySaveTimer = null;
    if (!state.disposed) saveNow();
  }, 120000);
}

function historyChart() {
  const days = HISTORY_RANGES.includes(Number(state.historyDays)) ? Number(state.historyDays) : 30;
  const range = historyPointsForRange(days);
  const series = range.points;
  const firstPoint = series[0];
  const firstStamp = firstPoint ? dateTimestamp(firstPoint.date) : range.startStamp;
  const plotStartStamp = Math.max(range.startStamp, firstStamp);
  const startsLater = Boolean(firstPoint) && firstStamp > range.startStamp;
  const latestIsToday = series.length > 0 && series[series.length - 1].date === todayISO();
  const windowLabel = startsLater ? `自 ${firstPoint.date} 起` : `最近 ${days} 天`;
  const header = `<header class="fa-panel-head"><div><span class="fa-panel-label">资产走势</span><small>${windowLabel} · ${escapeAttr(state.data.base)}${latestIsToday ? ' · 今日实时' : ''}</small></div><div class="fa-range" role="group" aria-label="资产走势区间">${HISTORY_RANGES.map((value) => `<button type="button" class="${value === days ? 'is-active' : ''}" data-action="history-range" data-days="${value}" aria-pressed="${value === days}">${value} 天</button>`).join('')}</div></header>`;
  if (series.length < 2) {
    const current = totals().total;
    const only = series[0];
    let title = '今天开始积累';
    let note = `每天打开一次，这里会慢慢画出总资产曲线。当前 ${fmtMoney(current, state.data.base)}。`;
    if (series.length === 1) {
      title = `已经有 1 个快照`;
      note = `再积累 1 天就能看到曲线；当前 ${fmtMoney(current, state.data.base)}。`;
      if (range.otherBases.length) note += ` 其他币种还有 ${range.otherBases.join(' / ')} 的历史。`;
    } else if (range.otherBases.length) {
      title = `${state.data.base} 还没有历史快照`;
      note = `已有 ${range.otherBases.join(' / ')} 的记录；历史按记录时币种保存，切换报告货币不会改写旧数据。`;
    }
    state.historyView = { ...range, points: [], current };
    state.historyHover = null;
    state.historyPinned = false;
    return `<section class="fa-panel fa-panel-history" data-fa-panel-history>${header}<div class="fa-history-empty"><strong>${title}</strong><p>${note}</p>${only ? `<small>${esc(only.date)} · ${fmtMoney(only.total, state.data.base)}</small>` : ''}</div></section>`;
  }

  const width = 720;
  const height = 190;
  const values = series.map((point) => point.total);
  const rawMin = Math.min(...values);
  const rawMax = Math.max(...values);
  const ticks = niceHistoryTicks(rawMin, rawMax);
  const yMin = ticks[0];
  const yMax = ticks[ticks.length - 1];
  const ySpan = yMax - yMin || 1;
  const xSpan = Math.max(range.endStamp - plotStartStamp, 1);
  const points = series.map((point) => {
    const stamp = dateTimestamp(point.date);
    const xPct = clamp((stamp - plotStartStamp) / xSpan * 100, 0, 100);
    const yPct = clamp((1 - (point.total - yMin) / ySpan) * 100, 0, 100);
    return {
      point,
      xPct,
      yPct,
      x: xPct / 100 * width,
      y: yPct / 100 * height,
    };
  });
  state.historyView = { ...range, startStamp: plotStartStamp, points, width, height };
  state.historyHover = null;
  state.historyPinned = false;
  const first = series[0];
  const last = series[series.length - 1];
  const firstItem = points[0];
  const lastItem = points[points.length - 1];
  const change = last.total - first.total;
  const changePct = first.total > 0 ? change / first.total * 100 : 0;
  const highIndex = values.indexOf(Math.max(...values));
  const lowIndex = values.indexOf(Math.min(...values));
  const highItem = points[highIndex];
  const lowItem = points[lowIndex];
  const line = smoothHistoryPath(points);
  const area = `${line}L${lastItem.x.toFixed(2)},${height}L${firstItem.x.toFixed(2)},${height}Z`;
  const yTicks = ticks.map((value) => {
    const yPct = clamp((1 - (value - yMin) / ySpan) * 100, 0, 100);
    return { value, yPct };
  });
  const dayCount = Math.max(1, Math.round(xSpan / 86400000));
  const tickCount = Math.min(4, Math.max(2, dayCount + 1));
  const xTicks = Array.from({ length: tickCount }, (_, index) => {
    const fraction = tickCount === 1 ? 0 : index / (tickCount - 1);
    const stamp = plotStartStamp + xSpan * fraction;
    return { xPct: fraction * 100, label: historyDateLabel(stamp, days) };
  });
  const isToday = last.date === todayISO();
  return `<section class="fa-panel fa-panel-history" data-fa-panel-history>${header}
    <div class="fa-history-summary">
      <div class="fa-history-summary-main"><span>期末</span><strong>${fmtMoney(last.total, state.data.base)}</strong><span class="${change >= 0 ? 'is-up' : 'is-down'}">${change >= 0 ? '+' : ''}${fmtMoney(change, state.data.base)} · ${change >= 0 ? '+' : ''}${fmtPct(changePct, 2)}</span></div>
      <div class="fa-history-summary-meta">
        <span><small>区间</small>${esc(first.date)} → ${esc(last.date)}</span>
        <span><small>最高</small>${fmtMoney(rawMax, state.data.base)} <i>${esc(series[highIndex].date)}</i></span>
        <span><small>最低</small>${fmtMoney(rawMin, state.data.base)} <i>${esc(series[lowIndex].date)}</i></span>
        <span><small>快照</small>${series.length} 个</span>
      </div>
    </div>
    <div class="fa-history-plot">
      <div class="fa-history-yaxis">${[...yTicks].reverse().map((tick) => `<span>${fmtAxisMoney(tick.value, state.data.base)}</span>`).join('')}</div>
      <div class="fa-history-chart fa-history-canvas" data-fa-history-chart tabindex="0" role="group" aria-label="最近 ${days} 天资产走势，${escapeAttr(first.date)} 至 ${escapeAttr(last.date)}，最新 ${escapeAttr(fmtMoney(last.total, state.data.base))}">
        <svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" aria-hidden="true">
          <defs><linearGradient id="fa-history-fill-${escapeAttr(listId)}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="var(--accent, #f99732)" stop-opacity=".24"/><stop offset="1" stop-color="var(--accent, #f99732)" stop-opacity="0"/></linearGradient></defs>
          ${yTicks.map((tick) => `<line class="fa-history-grid" x1="0" y1="${tick.yPct / 100 * height}" x2="${width}" y2="${tick.yPct / 100 * height}" vector-effect="non-scaling-stroke"/>`).join('')}
          ${xTicks.map((tick) => `<line class="fa-history-grid is-vertical" x1="${tick.xPct / 100 * width}" y1="0" x2="${tick.xPct / 100 * width}" y2="${height}" vector-effect="non-scaling-stroke"/>`).join('')}
          <path d="${area}" fill="url(#fa-history-fill-${escapeAttr(listId)})"/>
          <path d="${line}" fill="none" stroke="var(--accent, #f99732)" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" vector-effect="non-scaling-stroke"/>
          <circle class="fa-history-marker is-high" cx="${highItem.x.toFixed(2)}" cy="${highItem.y.toFixed(2)}" r="3.2"><title>最高 ${escapeAttr(fmtMoney(rawMax, state.data.base))} · ${escapeAttr(series[highIndex].date)}</title></circle>
          <circle class="fa-history-marker is-low" cx="${lowItem.x.toFixed(2)}" cy="${lowItem.y.toFixed(2)}" r="3.2"><title>最低 ${escapeAttr(fmtMoney(rawMin, state.data.base))} · ${escapeAttr(series[lowIndex].date)}</title></circle>
          <circle class="fa-history-end-dot${isToday ? ' is-live' : ''}" cx="${lastItem.x.toFixed(2)}" cy="${lastItem.y.toFixed(2)}" r="4"><title>${isToday ? '今天' : '最新'} ${escapeAttr(fmtMoney(last.total, state.data.base))}</title></circle>
          <line class="fa-history-crosshair is-hidden" data-fa-history-crosshair x1="0" y1="0" x2="0" y2="${height}"/>
          <circle class="fa-history-dot is-hidden" data-fa-history-dot cx="0" cy="0" r="4.5"/>
        </svg>
        <div class="fa-history-tip" data-fa-history-tip hidden></div>
      </div>
    </div>
    <div class="fa-history-xaxis">${xTicks.map((tick) => `<span>${tick.label}</span>`).join('')}</div>
  </section>`;
}

function footerSummary() {
  const { marketCount } = totals();
  return `${state.ratesError ? '汇率暂不可用' : state.rates ? `汇率 · ${fmtTime(state.rates.fetched_at) || '已更新'}` : '汇率加载中'}${marketCount ? (state.market.error ? ` · ${state.market.error}${state.market.at ? '，显示上次价格' : ''}` : state.market.at ? ` · 行情 ${fmtTime(new Date(state.market.at).toISOString()) || '已更新'}` : ' · 行情加载中') : ''} · 数据只在本工作台`;
}

function dashboardBody() {
  const { total, missing, cost, pnl, marketCount, liveCount, daily, dailyCount, dailyPct, interest } = totals();
  const cat = categoryTotals();
  const cats = state.data.categories
    .map((category) => ({
      id: category.id,
      label: category.label,
      short: category.label,
      value: cat.map[category.id] || 0,
      color: categoryColor(category),
      tone: category.tone,
    }))
    .filter((category) => category.value > 0);
  const drifts = allocationDrift(total, cat.map).filter((item) => Math.abs(item.delta) >= 3);
  const visibleDrifts = drifts.slice(0, 3);
  const currencies = currencyTotals();
  const stats = planStats(total);
  const displayCurrencies = currencies.slice(0, 7);
  const accounts = activeAccounts();
  const sortedAccounts = accounts.sort((a, b) => (accountBaseValue(b) || -1) - (accountBaseValue(a) || -1));
  const shownAccounts = state.showAll ? sortedAccounts : sortedAccounts.slice(0, 6);
  const missingNote = missing ? `<span class="fa-warn-text">${missing} 笔缺少汇率，暂未计入</span>` : '';
  return `${currencyDatalist()}<div class="fa-dash">
    <section class="fa-hero">
      <div class="fa-hero-main">
        <span class="fa-eyebrow">总资产 · ${escapeAttr(state.data.base)}</span>
        <strong class="fa-total" data-fa-total data-fa-live-total data-fa-count data-target="${total}" data-value="${state.lastTotal}">${fmtMoney(state.lastTotal, state.data.base)}</strong>
        ${marketCount ? `<div class="fa-hero-stats">
          ${cost > 0 ? `<div class="fa-hero-pnl ${pnl >= 0 ? 'is-up' : 'is-down'}" data-fa-live-pnl><span>投资盈亏</span><strong data-fa-live-pnl-value>${pnl >= 0 ? '+' : ''}${fmtMoney(pnl, state.data.base)}</strong><em data-fa-live-pnl-pct>${`${pnl >= 0 ? '+' : ''}${fmtPct((pnl / cost) * 100, 1)}`}</em><small>成本 ${fmtMoney(cost, state.data.base)}</small></div>` : '<div class="fa-hero-pnl is-muted"><span>投资持仓</span><strong>待填成本</strong><small>填了成本才能算盈亏</small></div>'}
          ${dailyCount ? `<div class="fa-hero-daily ${daily >= 0 ? 'is-up' : 'is-down'}" data-fa-live-daily><span>今日变动</span><strong data-fa-live-daily-value>${daily >= 0 ? '+' : ''}${fmtMoney(daily, state.data.base)}</strong>${dailyPct === null ? '' : `<em data-fa-live-daily-pct>${dailyPct >= 0 ? '+' : ''}${fmtPct(dailyPct, 2)}</em>`}<small data-fa-live-daily-count>${dailyCount}/${marketCount} 项有今日数据</small></div>` : '<div class="fa-hero-daily is-muted" data-fa-live-daily><span>今日变动</span><strong data-fa-live-daily-value>待行情</strong><small data-fa-live-daily-count>行情接口返回涨跌后显示</small></div>'}
        </div>` : ''}
        ${interest > 0 ? `<div class="fa-hero-interest" data-fa-live-interest><span>存款应计利息</span><strong data-fa-live-interest-value>+${fmtMoney(interest, state.data.base)}</strong><small>按年化利率和实际天数估算</small></div>` : ''}
        <div class="fa-hero-meta" data-fa-live-meta>${accounts.length} 项资产 · ${escapeAttr(state.data.base)} 计价${marketCount ? ` · 行情 ${liveCount}/${marketCount} 实时` : ''} ${missingNote}</div>
      </div>
      <div class="fa-hero-side">
        <label class="fa-base-picker"><span>报告货币</span>${currencyInput('dash-base', state.data.base)}</label>
        <button class="fa-primary fa-compact" type="button" data-action="quick-add">${icon('plus', 15)} 记一笔</button>
      </div>
    </section>

    <div class="fa-grid">
      <section class="fa-panel fa-panel-donut">
        <header class="fa-panel-head"><div><span class="fa-panel-label">资产分布</span><small>按类型</small></div><button class="fa-link" type="button" data-action="manage-types">管理类型</button></header>
        ${total > 0 ? donutChart(cats, 196, 22, `<strong>${cats.filter((item) => item.value > 0).length}</strong><span>类资产</span>`) : '<div class="fa-empty-chart">还没有资产</div>'}
        <div class="fa-legend">${cats.map((item) => `<div class="fa-legend-row"><span class="fa-dot ${categoryToneClass(item)}"></span><span class="fa-legend-label">${esc(item.label)}</span><b>${total > 0 ? fmtPct((item.value / total) * 100, 1) : '—'}</b><small>${total > 0 ? fmtMoney(item.value, state.data.base) : ''}</small></div>`).join('')}</div>
        ${state.typesOpen && !state.editing ? typeManager() : ''}
      </section>

      <section class="fa-panel fa-panel-plan">
        <header class="fa-panel-head"><div><span class="fa-panel-label">目标进度</span><small>${stats.target > 0 ? fmtMoney(stats.target, state.data.base) : '未设置'}</small></div><button class="fa-link" type="button" data-action="edit-plan">编辑</button></header>
        ${stats.target > 0 ? `<div class="fa-plan-body">
          ${progressRing(stats.percent, 132, 10)}
          <div class="fa-plan-stats">
            <div><span>还差</span><strong>${fmtMoney(stats.remaining, state.data.base)}</strong></div>
            <div><span>每月投入</span><strong>${fmtMoney(stats.monthly, state.data.base)}</strong></div>
            <div><span>预计达成</span><strong>${stats.eta ? esc(stats.eta) : '—'}</strong></div>
          </div>
        </div>
        <p class="fa-plan-hint">${stats.targetDate ? `目标日期 ${esc(fmtMonth(stats.targetDate))}${stats.dateDelta !== null ? ` · ${stats.dateDelta > 0 ? `晚约 ${stats.dateDelta} 个月` : `早约 ${Math.abs(stats.dateDelta)} 个月`}` : ''}` : (stats.months ? `按当前计划约 ${stats.months} 个月达成` : '填一个每月投入，就能估算时间')}</p>` : `<div class="fa-empty-plan"><strong>还没有目标</strong><p>设一个目标，总览会帮你盯着进度。</p><button class="fa-ghost" type="button" data-action="edit-plan">设置目标</button></div>`}
      </section>

      <section class="fa-panel fa-panel-cur">
        <header class="fa-panel-head"><div><span class="fa-panel-label">币种敞口</span><small>${currencies.length} 种</small></div></header>
        ${currencies.length ? stackedBar(displayCurrencies, total) : '<div class="fa-empty-chart fa-small">还没有资产</div>'}
        <div class="fa-cur-legend">${displayCurrencies.map((item, index) => `<div><span class="fa-dot fa-cur-${index % CHART_COLORS.length}"></span><b>${escapeAttr(item.code)}</b><span>${fmtPct(total > 0 ? (item.base / total) * 100 : 0)}</span><small>${fmtMoney(item.base, state.data.base)}</small></div>`).join('')}</div>
        ${currencies.length > displayCurrencies.length ? `<p class="fa-note">另有 ${currencies.length - displayCurrencies.length} 种小额币种未展开</p>` : ''}
      </section>

      <section class="fa-panel fa-panel-alloc">
        <header class="fa-panel-head"><div><span class="fa-panel-label">和目标比例差多少</span><small>只看最需要调的</small></div></header>
        ${!state.data.categories.length ? '<p class="fa-note">还没有资产类型。点上面的“管理类型”建一个。</p>' : total <= 0 ? '<div class="fa-drift-empty"><strong>还没有资产</strong><p>先记一笔，才能和你的目标比例对比。</p></div>' : visibleDrifts.length ? `<div class="fa-drift-list">${visibleDrifts.map(driftRow).join('')}</div>${drifts.length > visibleDrifts.length ? `<p class="fa-drift-note">另有 ${drifts.length - visibleDrifts.length} 类偏离较小</p>` : ''}` : `<div class="fa-drift-empty"><strong>现在和目标基本一致</strong><p>各类偏离都在 3 个点以内，不用动。</p></div>`}
      </section>
    </div>

    ${historyChart()}

    <section class="fa-panel fa-panel-accounts">
      <header class="fa-panel-head"><div><span class="fa-panel-label">资产明细</span><small>${accounts.length} 项</small></div><button class="fa-ghost fa-compact" type="button" data-action="add-account">${icon('plus', 14)} 添加资产</button></header>
      ${state.editing ? accountEditor() : ''}
      ${shownAccounts.length ? `<div class="fa-account-list">${shownAccounts.map(accountRowDashboard).join('')}</div>` : `<div class="fa-empty-accounts"><p>还没有资产。先记一笔，图表就会动起来。</p><button class="fa-primary fa-compact" type="button" data-action="add-account">添加第一笔</button></div>`}
      ${sortedAccounts.length > 6 ? `<button class="fa-link fa-show-all" type="button" data-action="toggle-accounts">${state.showAll ? '收起' : `显示全部 ${sortedAccounts.length} 项`}</button>` : ''}
    </section>

    <footer class="fa-foot">
      <span data-fa-live-footer>${footerSummary()}</span>
      <button class="fa-link" type="button" data-action="restart">重新走一遍引导</button>
    </footer>
  </div>`;
}

function accountRowDashboard(account) {
  const native = accountNative(account);
  const converted = accountBaseValue(account);
  const total = totals().total;
  const pct = converted !== null && total > 0 ? (converted / total) * 100 : null;
  const category = categoryOf(account);
  const deleting = state.pendingDelete === account.id;
  const pnl = accountPnl(account);
  const daily = dailyChangeFor(account);
  const market = account.mode === 'market';
  const interestLine = !market ? interestSummary(account) : '';
  const sub = market
    ? `${MARKET_LABELS[account.market] || '投资'} · ${esc(account.symbol || '未填代码')} · ${fmtNumber(account.quantity, 4)} ${account.market === 'crypto' ? esc(account.symbol || '') : account.market === 'cn_stock' || account.market === 'global_stock' ? '股' : '份'}`
    : `${currencyLabel(native.currency)}${interestLine ? ` · ${esc(interestLine)}` : ''}`;
  const cashInterest = !market && native.interest > 0
    ? `<small class="fa-cash-interest">本金 ${fmtMoney(native.principal, native.currency)} · 应计 ${fmtMoney(native.interest, native.currency)}</small>`
    : '';
  const quoteState = native.live ? (native.stale ? '旧价' : (account.market === 'cn_fund' ? '净值' : '行情')) : '待行情';
  const quoteTitle = native.quote?.source ? `${native.quote.source}${native.quote.as_of ? ` · ${native.quote.as_of}` : ''}${native.stale ? ' · 已超过 5 分钟' : ''}` : quoteState;
  return `<div class="fa-account-row${deleting ? ' is-confirming' : ''}" data-account-id="${escapeAttr(account.id)}">
    <span class="fa-account-type ${categoryToneClass(category)}">${esc(category.label)}</span>
    <div class="fa-account-name"><strong>${esc(account.name || '未命名资产')}</strong><span>${sub}</span></div>
    <div class="fa-account-native"><span data-fa-row-value>${fmtMoney(native.value, native.currency)}</span>${cashInterest}${market ? `<small class="fa-market-dot ${native.live ? 'is-live' : ''} ${native.stale ? 'is-stale' : ''}" data-fa-row-dot title="${escapeAttr(quoteTitle)}">${quoteState}</small>` : ''}</div>
    <div class="fa-account-base">${converted === null ? '<span class="fa-warn-text" data-fa-row-base>汇率待补</span>' : `<span class="fa-account-base-value" data-fa-row-base>≈ ${fmtMoney(converted, state.data.base)}</span>`}<small class="fa-account-weight" data-fa-row-weight>${pct === null ? '' : fmtPct(pct, 1)}</small>${pnl ? `<em class="fa-account-pnl ${pnl.value >= 0 ? 'is-up' : 'is-down'}" data-fa-row-pnl>${pnl.value >= 0 ? '+' : ''}${fmtMoney(pnl.value, state.data.base)} · ${pnl.pct >= 0 ? '+' : ''}${fmtPct(pnl.pct, 1)}</em>` : ''}${daily ? `<em class="fa-account-daily ${daily.base >= 0 ? 'is-up' : 'is-down'}" data-fa-row-daily>今日 ${daily.base >= 0 ? '+' : ''}${fmtMoney(daily.base, state.data.base)}${daily.pct === null ? '' : ` · ${daily.pct >= 0 ? '+' : ''}${fmtPct(daily.pct, 2)}`}</em>` : ''}</div>
    <div class="fa-account-actions">${deleting
      ? `<button class="fa-confirm-danger" type="button" data-action="confirm-delete" data-id="${escapeAttr(account.id)}">确认删除</button><button class="fa-cancel-delete" type="button" data-action="cancel-delete">取消</button>`
      : `<button class="fa-icon-btn" type="button" data-action="edit-account" data-id="${escapeAttr(account.id)}" title="编辑" aria-label="编辑">${icon('edit', 14)}</button><button class="fa-icon-btn fa-danger" type="button" data-action="delete-account" data-id="${escapeAttr(account.id)}" title="删除" aria-label="删除">${icon('trash', 14)}</button>`}</div>
  </div>`;
}

function marketPreviewHtml(draft) {
  if (!draft.symbol) return '<span class="fa-market-empty">填代码后点“查询”，保存后也会自动刷新。</span>';
  const native = accountNative(draft);
  const cost = accountCostNative(draft);
  const pnl = accountPnl(draft);
  const quote = liveQuoteFor(draft);
  if (!quote) {
    return `<span class="fa-market-empty">行情未加载${cost > 0 ? ` · 成本 ${fmtMoney(cost, native.currency)}` : ''}；保存后自动刷新。</span>`;
  }
  const quoteTime = draft.market === 'cn_fund' ? quote.as_of : (fmtTime(quote.as_of) || quote.as_of || '');
  const priceLabel = draft.market === 'cn_fund' ? '净值' : '现价';
  const changePct = quote.change_pct === null || quote.change_pct === undefined ? null : Number(quote.change_pct);
  return `<span class="fa-market-live">${priceLabel} <b>${fmtMoney(quote.price, native.currency)}</b>${quoteTime ? ` · ${esc(quoteTime)}` : ''}</span>
    ${Number.isFinite(changePct) ? `<span class="fa-pnl ${changePct >= 0 ? 'is-up' : 'is-down'}">今日 ${changePct >= 0 ? '+' : ''}${fmtPct(changePct, 2)}</span>` : ''}
    <span>市值 <b>${fmtMoney(native.value, native.currency)}</b></span>
    ${cost > 0 ? `<span>成本 <b>${fmtMoney(cost, native.currency)}</b></span><span class="fa-pnl ${pnl && pnl.value >= 0 ? 'is-up' : 'is-down'}">${pnl ? `${pnl.value >= 0 ? '+' : ''}${fmtMoney(pnl.value, native.currency)} · ${pnl.pct >= 0 ? '+' : ''}${fmtPct(pnl.pct, 1)}` : ''}</span>` : ''}`;
}

function interestPreviewHtml(draft) {
  const info = interestData(draft);
  if (!info?.enabled) return '不计息，只按本金计入总资产。';
  const days = interestDays(draft);
  const value = accruedInterest(draft);
  const total = Math.max(0, number(draft.amount)) + value;
  const mode = info.compound ? '按日复利' : '单利';
  const expiry = info.type === 'fixed' && info.maturity && dateTimestamp(info.maturity) !== null && dateTimestamp(info.maturity) < dateTimestamp(todayISO())
    ? ' · 已到期，利息截至到期日'
    : '';
  return `按实际天数 / 365，${mode}估算${expiry}。当前应计 <b>${fmtMoney(value, draft.currency || 'CNY')}</b>，本息合计 <b>${fmtMoney(total, draft.currency || 'CNY')}</b>${days ? ` · 已计 ${days} 天` : ' · 今天起息'}。`;
}

function interestEditor(draft) {
  const info = interestData(draft) || normalizeInterest(null);
  return `<div class="fa-interest-box">
    <div class="fa-interest-head">
      <label class="fa-check"><input type="checkbox" data-field="edit-interest-enabled"${info.enabled ? ' checked' : ''}> 这笔存款计息</label>
      <span>活期、定期都按年化利率估算</span>
    </div>
    ${info.enabled ? `<div class="fa-interest-fields">
      <label><span>存款方式</span><select class="fa-input" data-field="edit-interest-type">
        <option value="demand"${info.type === 'demand' ? ' selected' : ''}>活期</option>
        <option value="fixed"${info.type === 'fixed' ? ' selected' : ''}>定期</option>
      </select></label>
      <label><span>年化利率 · %</span><input class="fa-input" type="number" inputmode="decimal" min="0" max="100" step="0.01" data-field="edit-interest-rate" value="${info.rate ? String(info.rate) : ''}" placeholder="例如 2.15"></label>
      <label><span>起息日</span><input class="fa-input" type="date" data-field="edit-interest-start" value="${escapeAttr(info.start)}"></label>
      ${info.type === 'fixed' ? `<label><span>到期日 · 可选</span><input class="fa-input" type="date" data-field="edit-interest-maturity" value="${escapeAttr(info.maturity)}"></label>` : ''}
      <label class="fa-check fa-interest-compound"><input type="checkbox" data-field="edit-interest-compound"${info.compound ? ' checked' : ''}> 按日复利</label>
    </div>
    <p class="fa-interest-preview" data-fa-interest-preview>${interestPreviewHtml(draft)}</p>` : '<p class="fa-interest-preview">不计息就只按本金计入总资产；以后想加利息，勾上即可。</p>'}
  </div>`;
}

function accountEditor() {
  const draft = state.editorDraft || normalizeAccount({ type: 'cash', currency: state.data.base });
  const editing = state.editing !== 'new';
  const market = draft.mode === 'market';
  const currency = market ? (liveQuoteFor(draft)?.currency || draft.currency || MARKET_CURRENCY[draft.market] || 'CNY') : draft.currency;
  return `<div class="fa-editor" data-fa-editor>
    <div class="fa-editor-head"><strong>${editing ? '编辑资产' : '添加资产'}</strong><span>${market ? '按持有数量和成本算市值与盈亏。' : '金额按原币种录入，下面会显示折算值。'}</span></div>
    <div class="fa-editor-mode"><span>这笔是</span><div class="fa-mode-switch">
      <button type="button" class="${market ? '' : 'is-active'}" data-action="editor-mode" data-mode="cash">现金 / 存款</button>
      <button type="button" class="${market ? 'is-active' : ''}" data-action="editor-mode" data-mode="market">投资持仓</button>
    </div></div>
    <div class="fa-editor-grid">
      <label><span>名称</span><input class="fa-input" data-field="edit-name" value="${escapeAttr(draft.name)}" maxlength="60" placeholder="例如 招行活期 / Binance"></label>
      <label><span>资产类型</span><select class="fa-input" data-field="edit-type">${typeOptions(draft.type)}</select></label>
      ${market ? `
        <label><span>行情来源</span><select class="fa-input" data-field="edit-market">
          ${Object.entries(MARKET_LABELS).map(([value, label]) => `<option value="${value}"${draft.market === value ? ' selected' : ''}>${label}</option>`).join('')}
        </select></label>
        <label><span>代码</span><div class="fa-symbol-row"><input class="fa-input" data-field="edit-symbol" value="${escapeAttr(draft.symbol)}" maxlength="40" placeholder="${MARKET_HINTS[draft.market] || '600519 / 161725 / BTC'}"><button class="fa-ghost fa-query" type="button" data-action="query-draft">查询</button></div></label>
        <label><span>持有数量</span><input class="fa-input" type="number" inputmode="decimal" min="0" step="any" data-field="edit-quantity" value="${number(draft.quantity) || ''}" placeholder="股 / 份 / 币"></label>
        <label><span>成本单价 · <b data-fa-currency>${currency}</b></span><input class="fa-input" type="number" inputmode="decimal" min="0" step="any" data-field="edit-cost-price" value="${number(draft.cost_price) || ''}" placeholder="0.00"></label>
        <label><span>总成本 · <b data-fa-currency>${currency}</b></span><input class="fa-input" type="number" inputmode="decimal" min="0" step="any" data-field="edit-cost-amount" value="${number(draft.cost_amount) || ''}" placeholder="留空则按单价 × 数量"></label>
        <div class="fa-editor-readonly"><span>计价</span><b data-fa-currency>${currency}</b></div>
      ` : `
        <label><span>金额</span><input class="fa-input" type="number" inputmode="decimal" min="0" step="any" data-field="edit-amount" value="${number(draft.amount) || ''}" placeholder="0.00"></label>
        <label><span>币种</span>${currencyInput('edit-currency', draft.currency)}</label>
      `}
    </div>
    ${!market ? interestEditor(draft) : ''}
    ${market ? `<div class="fa-market-preview" data-fa-market-preview>${marketPreviewHtml(draft)}</div>` : ''}
    ${!state.data.categories.length && !state.typesOpen ? '<div class="fa-editor-type-empty"><span>还没有资产类型，先建一个再保存。</span><button class="fa-link" type="button" data-action="manage-types">新建类型</button></div>' : ''}
    ${state.typesOpen ? typeManager() : ''}
    <div class="fa-editor-foot"><span data-fa-edit-conv>${market ? '' : (number(draft.amount) > 0 ? (toBase(draft.amount, draft.currency) === null ? '汇率待补' : `≈ ${fmtMoney(toBase(draft.amount, draft.currency), state.data.base)}`) : '')}</span><div><button class="fa-ghost" type="button" data-action="cancel-editor">取消</button><button class="fa-primary fa-compact" type="button" data-action="save-account">保存</button></div></div>
  </div>`;
}

/* --------------------------------------------------------------------------
 * 渲染与动画
 * ----------------------------------------------------------------------- */

function setView(view) {
  state.view = view;
  render();
}

function render() {
  if (!state.body || state.disposed) return;
  if (state.root) state.root.classList.toggle('is-onboarding', state.view === 'onboarding');
  if (state.view === 'loading') {
    state.body.innerHTML = `<div class="fa-loading"><span class="fa-spinner"></span><p>正在整理你的资产…</p></div>`;
    updateHeader();
    return;
  }
  if (state.view === 'error') {
    state.body.innerHTML = `<div class="fa-error"><strong>加载失败</strong><p>${esc(state.loadError || '请稍后重试')}</p><button class="fa-primary fa-compact" type="button" data-action="retry-load">重试</button></div>`;
    updateHeader();
    return;
  }
  state.body.innerHTML = state.view === 'onboarding' ? onboardingBody() : dashboardBody();
  bindHistoryChart();
  state.liveReady = state.view === 'dashboard';
  updateHeader();
  requestAnimationFrame(() => {
    animateCharts();
    animateCounts();
  });
}

function updateHeader() {
  if (!state.root) return;
  const sub = state.root.querySelector('[data-fa-sub]');
  if (sub) {
    if (state.view === 'onboarding') {
      sub.textContent = '支持 160+ 法币与加密货币 · 约 3 分钟';
    } else if (state.view === 'dashboard') {
      const count = activeAccounts().length;
      const time = fmtTime(state.rates?.fetched_at);
      sub.textContent = `${count} 项资产 · ${state.data.base} 计价${time ? ` · 汇率 ${time}` : ''}${state.saveState === 'saved' ? ' · 已保存' : ''}`;
    } else {
      sub.textContent = '把散落的钱，放到一张图上';
    }
  }
  const refresh = state.root.querySelector('[data-fa-refresh]');
  if (refresh) {
    refresh.classList.toggle('is-spinning', state.ratesLoading);
    refresh.disabled = state.ratesLoading;
  }
  const add = state.root.querySelector('[data-fa-add]');
  if (add) add.hidden = state.view === 'loading' || state.view === 'error';
}

function updateDashboardLive() {
  if (!state.body || state.disposed || state.view !== 'dashboard' || !state.liveReady) return;
  const t = totals();
  const totalNode = state.body.querySelector('[data-fa-live-total]');
  if (totalNode) {
    totalNode.textContent = fmtMoney(t.total, state.data.base);
    totalNode.dataset.target = String(t.total);
    totalNode.dataset.value = String(t.total);
  }
  const pnlNode = state.body.querySelector('[data-fa-live-pnl]');
  if (pnlNode && t.cost > 0) {
    pnlNode.classList.toggle('is-up', t.pnl >= 0);
    pnlNode.classList.toggle('is-down', t.pnl < 0);
    const value = pnlNode.querySelector('[data-fa-live-pnl-value]');
    if (value) value.textContent = `${t.pnl >= 0 ? '+' : ''}${fmtMoney(t.pnl, state.data.base)}`;
    const pct = pnlNode.querySelector('[data-fa-live-pnl-pct]');
    if (pct) pct.textContent = `${t.pnl >= 0 ? '+' : ''}${fmtPct((t.pnl / t.cost) * 100, 1)}`;
  }
  const dailyNode = state.body.querySelector('[data-fa-live-daily]');
  if (dailyNode) {
    dailyNode.classList.remove('is-muted', 'is-up', 'is-down');
    if (t.dailyCount) dailyNode.classList.add(t.daily >= 0 ? 'is-up' : 'is-down');
    else dailyNode.classList.add('is-muted');
    const value = dailyNode.querySelector('[data-fa-live-daily-value]');
    if (value) value.textContent = t.dailyCount ? `${t.daily >= 0 ? '+' : ''}${fmtMoney(t.daily, state.data.base)}` : '待行情';
    let pct = dailyNode.querySelector('[data-fa-live-daily-pct]');
    if (t.dailyCount && t.dailyPct !== null) {
      if (!pct) {
        pct = document.createElement('em');
        pct.dataset.faLiveDailyPct = '';
        dailyNode.querySelector('[data-fa-live-daily-value]')?.after(pct);
      }
      pct.textContent = `${t.dailyPct >= 0 ? '+' : ''}${fmtPct(t.dailyPct, 2)}`;
    } else if (pct) {
      pct.remove();
    }
    const count = dailyNode.querySelector('[data-fa-live-daily-count]');
    if (count) count.textContent = t.dailyCount ? `${t.dailyCount}/${t.marketCount} 项有今日数据` : '行情接口返回涨跌后显示';
  }
  const interestNode = state.body.querySelector('[data-fa-live-interest-value]');
  if (interestNode) interestNode.textContent = `+${fmtMoney(t.interest, state.data.base)}`;
  const meta = state.body.querySelector('[data-fa-live-meta]');
  if (meta) {
    const missingNote = t.missing ? ` · ${t.missing} 笔缺少汇率，暂未计入` : '';
    meta.innerHTML = `${activeAccounts().length} 项资产 · ${escapeAttr(state.data.base)} 计价${t.marketCount ? ` · 行情 ${t.liveCount}/${t.marketCount} 实时` : ''}${missingNote}`;
  }
  const accountTotal = t.total;
  state.body.querySelectorAll('.fa-account-row[data-account-id]').forEach((row) => {
    const account = findAccount(row.dataset.accountId);
    if (!account) return;
    const native = accountNative(account);
    const converted = accountBaseValue(account);
    const value = row.querySelector('[data-fa-row-value]');
    if (value) value.textContent = fmtMoney(native.value, native.currency);
    const base = row.querySelector('[data-fa-row-base]');
    if (base) {
      base.classList.toggle('fa-warn-text', converted === null);
      base.classList.toggle('fa-account-base-value', converted !== null);
      base.textContent = converted === null ? '汇率待补' : `≈ ${fmtMoney(converted, state.data.base)}`;
    }
    const weight = row.querySelector('[data-fa-row-weight]');
    if (weight) weight.textContent = converted !== null && accountTotal > 0 ? fmtPct((converted / accountTotal) * 100, 1) : '';
    const pnl = accountPnl(account);
    const pnlNode = row.querySelector('[data-fa-row-pnl]');
    if (pnlNode) {
      if (pnl) {
        pnlNode.classList.toggle('is-up', pnl.value >= 0);
        pnlNode.classList.toggle('is-down', pnl.value < 0);
        pnlNode.textContent = `${pnl.value >= 0 ? '+' : ''}${fmtMoney(pnl.value, state.data.base)} · ${pnl.pct >= 0 ? '+' : ''}${fmtPct(pnl.pct, 1)}`;
      } else {
        pnlNode.remove();
      }
    }
    const daily = dailyChangeFor(account);
    let dailyNode = row.querySelector('[data-fa-row-daily]');
    if (daily) {
      if (!dailyNode) {
        dailyNode = document.createElement('em');
        dailyNode.className = 'fa-account-daily';
        dailyNode.dataset.faRowDaily = '';
        row.querySelector('.fa-account-base')?.appendChild(dailyNode);
      }
      dailyNode.classList.toggle('is-up', daily.base >= 0);
      dailyNode.classList.toggle('is-down', daily.base < 0);
      dailyNode.textContent = `今日 ${daily.base >= 0 ? '+' : ''}${fmtMoney(daily.base, state.data.base)}${daily.pct === null ? '' : ` · ${daily.pct >= 0 ? '+' : ''}${fmtPct(daily.pct, 2)}`}`;
    } else if (dailyNode) {
      dailyNode.remove();
    }
    const dot = row.querySelector('[data-fa-row-dot]');
    if (dot) {
      dot.classList.toggle('is-live', native.live);
      dot.classList.toggle('is-stale', native.stale);
      dot.textContent = native.live ? (native.stale ? '旧价' : (account.market === 'cn_fund' ? '净值' : '行情')) : '待行情';
      dot.title = native.quote?.source ? `${native.quote.source}${native.quote.as_of ? ` · ${native.quote.as_of}` : ''}${native.stale ? ' · 已超过 5 分钟' : ''}` : dot.textContent;
    }
  });
  const footer = state.body.querySelector('[data-fa-live-footer]');
  if (footer) footer.textContent = footerSummary();
  state.lastTotal = t.total;
  updateHeader();
}

function animateCharts() {
  if (state.disposed) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  state.body.querySelectorAll('[data-fa-donut-seg]').forEach((node) => {
    if (reduce) node.style.strokeDasharray = node.dataset.dash;
    else node.style.strokeDasharray = node.dataset.dash;
  });
  state.body.querySelectorAll('[data-fa-ring]').forEach((node) => {
    if (reduce) node.style.strokeDashoffset = node.dataset.offset;
    else node.style.strokeDashoffset = node.dataset.offset;
  });
}

function animateCounts() {
  if (state.disposed) return;
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
  state.body.querySelectorAll('[data-fa-count]').forEach((node) => {
    const target = number(node.dataset.target);
    const from = number(node.dataset.value);
    node.dataset.value = String(target);
    if (reduce || !Number.isFinite(target)) {
      node.textContent = fmtMoney(target, state.data.base);
      return;
    }
    const started = performance.now();
    const duration = 650;
    const tick = (now) => {
      if (state.disposed) return;
      const progress = clamp((now - started) / duration, 0, 1);
      const eased = 1 - (1 - progress) ** 3;
      node.textContent = fmtMoney(from + (target - from) * eased, state.data.base);
      if (progress < 1) requestAnimationFrame(tick);
      else node.textContent = fmtMoney(target, state.data.base);
    };
    requestAnimationFrame(tick);
  });
  state.lastTotal = totals().total;
}

/* --------------------------------------------------------------------------
 * 事件
 * ----------------------------------------------------------------------- */

function findAccount(id) {
  return state.data.accounts.find((account) => account.id === id) || null;
}

function updateLiveTotal() {
  const node = state.body?.querySelector('[data-fa-live-total]');
  if (!node) return;
  const { total, missing } = totals();
  node.innerHTML = liveTotalHtml(total, missing);
  const note = state.body?.querySelector('[data-fa-rate-note]');
  if (note) note.textContent = rateNote();
}

function updateRowConversion(row) {
  const id = row?.dataset.rowId;
  const account = findAccount(id);
  const node = row?.querySelector('[data-fa-conv]');
  if (!account || !node) return;
  const converted = toBase(account.amount, account.currency);
  node.textContent = number(account.amount) <= 0 ? '填一笔金额' : converted === null ? '汇率待补' : `≈ ${fmtMoney(converted, state.data.base)}`;
}

function updateAllocRow(cat, value) {
  const row = state.body?.querySelector(`[data-alloc-cat="${cat}"]`);
  if (!row) return;
  const safe = clamp(round(number(value), 0), 0, 100);
  state.data.plan.allocation[cat] = safe;
  row.querySelectorAll('[data-field="alloc"]').forEach((input) => {
    input.value = String(safe);
  });
  const sumNode = state.body.querySelector('[data-fa-alloc-sum]');
  if (sumNode) sumNode.innerHTML = allocSumText();
}

function updatePlanPreview() {
  const node = state.body?.querySelector('[data-fa-plan-live]');
  if (!node) return;
  node.innerHTML = planPreviewHtml(planStats(totals().total));
  requestAnimationFrame(() => {
    state.body.querySelectorAll('[data-fa-plan-live] [data-fa-ring]').forEach((ring) => {
      ring.style.strokeDashoffset = ring.dataset.offset;
    });
  });
}

function setEditorCurrency(currency) {
  if (!currency) return;
  state.body?.querySelectorAll('[data-fa-currency]').forEach((node) => { node.textContent = currency; });
}

function updateEditorConversion() {
  const draft = state.editorDraft;
  if (!draft) return;
  if (draft.mode === 'market') {
    const preview = state.body?.querySelector('[data-fa-market-preview]');
    if (preview) preview.innerHTML = marketPreviewHtml(draft);
    return;
  }
  const node = state.body?.querySelector('[data-fa-edit-conv]');
  if (!node) return;
  const converted = toBase(draft.amount, draft.currency);
  node.textContent = number(draft.amount) > 0 ? (converted === null ? '汇率待补' : `≈ ${fmtMoney(converted, state.data.base)}`) : '';
}

function updateInterestPreview() {
  const node = state.body?.querySelector('[data-fa-interest-preview]');
  if (node && state.editorDraft) node.innerHTML = interestPreviewHtml(state.editorDraft);
}

function openEditor(id) {
  const account = id ? findAccount(id) : null;
  state.typesOpen = false;
  state.editing = account ? account.id : 'new';
  state.editorDraft = account ? { ...account } : {
    id: uid(), name: '', type: defaultAccountType(), currency: state.data.base, amount: 0,
    mode: 'cash', market: '', symbol: '', quantity: 0, cost_price: 0, cost_amount: 0,
  };
  if (state.view !== 'dashboard') setView('dashboard');
  else render();
  requestAnimationFrame(() => {
    state.body?.querySelector('[data-field="edit-name"]')?.focus();
  });
}

function closeEditor() {
  state.editing = null;
  state.editorDraft = null;
  state.typesOpen = false;
  render();
}

async function saveNow() {
  if (!state.endpoint || state.disposed) return true;
  window.clearTimeout(state.historySaveTimer);
  state.historySaveTimer = null;
  recordSnapshot();
  state.saveState = 'saving';
  updateHeader();
  try {
    const payload = {
      version: STORE_VERSION,
      onboarded: state.data.onboarded,
      draftStep: state.data.onboarded ? 0 : state.step,
      base: state.data.base,
      categories: state.data.categories.map((category) => ({
        id: category.id,
        label: String(category.label || '').trim().slice(0, 24),
        tone: category.tone,
      })),
      accounts: state.data.accounts
        .map((account) => ({
          id: account.id,
          name: String(account.name || '').trim().slice(0, 60),
          type: categoryMeta(account.type).id,
          currency: normalizeCode(account.currency) || 'CNY',
          amount: Math.max(0, number(account.amount)),
          mode: account.mode === 'market' ? 'market' : 'cash',
          market: ['cn_stock', 'cn_fund', 'crypto', 'global_stock'].includes(account.market) ? account.market : '',
          symbol: String(account.symbol || '').trim().slice(0, 40),
          quantity: Math.max(0, number(account.quantity)),
          cost_price: Math.max(0, number(account.cost_price)),
          cost_amount: Math.max(0, number(account.cost_amount)),
          interest: account.mode === 'market' ? null : normalizeInterest(account.interest),
        }))
        .filter((account) => account.mode === 'market' ? account.quantity > 0 : account.amount > 0 || account.name)
        .slice(0, 120),
      history: (state.data.history || []).slice(-HISTORY_MAX),
      plan: {
        monthly: Math.max(0, number(state.data.plan.monthly)),
        target: Math.max(0, number(state.data.plan.target)),
        targetDate: String(state.data.plan.targetDate || '').slice(0, 7),
        allocation: normalizeAllocation(state.data.plan.allocation, state.data.categories),
      },
      updatedAt: new Date().toISOString(),
    };
    await state.ctx.api(state.endpoint, 'PUT', { data: payload });
    state.saveState = 'saved';
    updateHeader();
    return true;
  } catch (error) {
    state.saveState = 'error';
    updateHeader();
    toast(`保存失败：${error?.message || '请稍后重试'}`, true);
    return false;
  }
}

function scheduleSave() {
  if (!state.endpoint || state.disposed) return;
  state.saveState = 'saving';
  updateHeader();
  window.clearTimeout(state.saveTimer);
  state.saveTimer = window.setTimeout(() => { saveNow(); }, 700);
}

function toast(message, error = false) {
  if (typeof state.ctx?.toast === 'function') {
    state.ctx.toast(message, error);
    return;
  }
  const node = state.root?.querySelector('[data-fa-toast]');
  if (!node) return;
  node.textContent = message;
  node.hidden = false;
  node.classList.toggle('is-error', error);
  window.clearTimeout(toast.timer);
  toast.timer = window.setTimeout(() => { node.hidden = true; }, 2600);
}

function goNext() {
  if (state.step === 0) {
    state.step = 1;
    ensureAccountRow();
    render();
    return;
  }
  if (state.step === 1) {
    const usable = activeAccounts().filter((account) => number(account.amount) > 0);
    if (!usable.length) {
      toast('先填一笔大于 0 的资产', true);
      return;
    }
    if (usable.some((account) => !categoryMeta(account.type).id)) {
      toast('先给每笔资产选一个类型；没有类型就新建一个', true);
      state.typesOpen = true;
      render();
      return;
    }
    state.data.accounts = usable;
    state.step = 2;
    scheduleSave();
    render();
    return;
  }
  if (state.step === 2) {
    const before = sum(state.data.categories.map((category) => number(state.data.plan.allocation?.[category.id])));
    if (!state.data.categories.length) {
      toast('先回到上一步建一个资产类型', true);
      state.step = 1;
      render();
      return;
    }
    state.data.plan.allocation = normalizeAllocation(state.data.plan.allocation, state.data.categories);
    if (Math.round(before) !== 100) toast('已按比例归一到 100%');
    state.step = 3;
    scheduleSave();
    render();
    return;
  }
  finishOnboarding();
}

async function finishOnboarding() {
  const usable = activeAccounts().filter((account) => number(account.amount) > 0);
  if (!usable.length) {
    toast('至少填一笔资产，才能生成总览', true);
    state.step = 1;
    render();
    return;
  }
  state.data.accounts = usable;
  state.data.plan.allocation = normalizeAllocation(state.data.plan.allocation, state.data.categories);
  state.data.onboarded = true;
  state.data.updatedAt = new Date().toISOString();
  const saved = await saveNow();
  state.editingPlan = false;
  state.view = 'dashboard';
  state.step = 0;
  render();
  if (!saved) toast('已显示总览，但保存失败；请稍后重试', true);
}

function applyAllocationMode(mode) {
  if (!state.data.categories.length) return;
  if (mode === 'even') {
    state.data.plan.allocation = evenAllocation(state.data.categories);
    render();
    return;
  }
  const actual = categoryTotals();
  if (!(actual.total > 0)) {
    state.data.plan.allocation = evenAllocation(state.data.categories);
  } else {
    state.data.plan.allocation = normalizeAllocation(
      Object.fromEntries(state.data.categories.map((category) => [category.id, (actual.map[category.id] || 0) / actual.total * 100])),
      state.data.categories,
    );
  }
  render();
}

function saveAccount() {
  const draft = state.editorDraft;
  if (!draft) return;
  if (!categoryMeta(draft.type).id) {
    toast('先建一个资产类型', true);
    state.typesOpen = true;
    render();
    return;
  }
  const market = draft.mode === 'market';
  if (market) {
    if (!draft.symbol || !normalizeCode(draft.symbol)) {
      toast('先填行情代码', true);
      return;
    }
    if (!(number(draft.quantity) > 0)) {
      toast('持有数量要大于 0', true);
      return;
    }
    if (!(number(draft.cost_amount) > 0) && !(number(draft.cost_price) > 0)) {
      toast('填成本单价或总成本，才能算盈亏', true);
      return;
    }
    if (!MARKET_LABELS[draft.market]) draft.market = 'cn_stock';
    draft.currency = draft.market === 'global_stock'
      ? (liveQuoteFor(draft)?.currency || currencyForGlobalSymbol(draft.symbol) || draft.currency || 'USD')
      : MARKET_CURRENCY[draft.market] || 'CNY';
    const native = accountNative(draft);
    draft.amount = native.live ? native.value : (accountCostNative(draft) || native.value);
  } else {
    const amount = number(draft.amount);
    if (!(amount > 0)) {
      toast('金额要大于 0', true);
      return;
    }
    const interest = interestData(draft);
    if (interest?.enabled) {
      if (!(interest.rate > 0)) {
        toast('填一个大于 0 的年化利率', true);
        return;
      }
      const start = dateTimestamp(interest.start);
      if (start === null) {
        toast('起息日格式不对', true);
        return;
      }
      if (interest.type === 'fixed' && interest.maturity) {
        const maturity = dateTimestamp(interest.maturity);
        if (maturity === null || maturity <= start) {
          toast('到期日要晚于起息日', true);
          return;
        }
      }
    }
  }
  const account = normalizeAccount({
    ...draft,
    name: String(draft.name || '').trim() || categoryMeta(draft.type).label,
    amount: Math.max(0, number(draft.amount)),
    interest: draft.mode === 'market' ? null : interestData(draft),
  });
  if (state.editing === 'new') {
    state.data.accounts.push(account);
  } else {
    const index = state.data.accounts.findIndex((item) => item.id === state.editing);
    if (index >= 0) state.data.accounts[index] = account;
    else state.data.accounts.push(account);
  }
  state.data.onboarded = true;
  state.editing = null;
  state.editorDraft = null;
  state.showAll = true;
  render();
  saveNow();
  if (market) loadMarketData();
}

function requestDelete(id) {
  if (!findAccount(id)) return;
  state.pendingDelete = id;
  if (state.deleteTimer) clearTimeout(state.deleteTimer);
  state.deleteTimer = setTimeout(() => {
    state.deleteTimer = null;
    if (state.pendingDelete !== id) return;
    state.pendingDelete = null;
    render();
  }, 6000);
  render();
}

function cancelDelete() {
  if (state.deleteTimer) clearTimeout(state.deleteTimer);
  state.deleteTimer = null;
  state.pendingDelete = null;
  render();
}

function deleteAccount(id) {
  const account = findAccount(id);
  if (!account) return;
  if (state.deleteTimer) clearTimeout(state.deleteTimer);
  state.deleteTimer = null;
  state.pendingDelete = null;
  state.data.accounts = state.data.accounts.filter((item) => item.id !== id);
  render();
  saveNow();
}

function nextCategoryTone() {
  const used = new Set(state.data.categories.map((category) => category.tone));
  for (let tone = 0; tone < CHART_COLORS.length; tone += 1) {
    if (!used.has(tone)) return tone;
  }
  return state.data.categories.length % CHART_COLORS.length;
}

function focusCategoryInput(id) {
  requestAnimationFrame(() => {
    const input = state.body?.querySelector(`[data-field="cat-label"][data-cat="${id}"]`);
    if (!input) return;
    input.focus();
    input.select();
  });
}

function addCategory() {
  if (state.data.categories.length >= MAX_CATEGORIES) {
    toast(`最多 ${MAX_CATEGORIES} 个类型`, true);
    return;
  }
  const category = { id: uid(), label: '新类型', tone: nextCategoryTone() };
  state.data.categories.push(category);
  const allocation = state.data.plan.allocation || (state.data.plan.allocation = {});
  const hasAllocation = sum(state.data.categories.map((item) => number(allocation[item.id]))) > 0;
  allocation[category.id] = hasAllocation ? 0 : 100;
  state.data.accounts.forEach((account) => {
    if (!categoryMeta(account.type).id) account.type = category.id;
  });
  if (state.editorDraft && !categoryMeta(state.editorDraft.type).id) state.editorDraft.type = category.id;
  state.typesOpen = true;
  state.focusCategory = category.id;
  render();
  focusCategoryInput(category.id);
  scheduleSave();
}

function cycleCategoryTone(id) {
  const category = state.data.categories.find((item) => item.id === id);
  if (!category) return;
  category.tone = (Number(category.tone) + 1) % CHART_COLORS.length;
  render();
  scheduleSave();
}

function deleteCategory(id) {
  const category = state.data.categories.find((item) => item.id === id);
  if (!category) return;
  const used = state.data.accounts.filter((account) => account.type === id).length;
  if (used > 0) {
    toast(`还有 ${used} 笔资产在用「${category.label}」，先把它们改到别的类型`, true);
    return;
  }
  state.data.categories = state.data.categories.filter((item) => item.id !== id);
  if (state.data.plan.allocation) delete state.data.plan.allocation[id];
  if (state.focusCategory === id) state.focusCategory = '';
  render();
  scheduleSave();
  toast(`已删除「${category.label}」`);
}

function handleClick(event) {
  try {
    handleClickInner(event);
  } catch (error) {
    console.error('[finance-assets] click failed', error);
    toast(`操作失败：${error?.message || '未知错误'}`, true);
  }
}

function handleClickInner(event) {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  if (action === 'next') { goNext(); return; }
  if (action === 'prev') {
    if (state.editingPlan && state.step === 3) {
      state.editingPlan = false;
      state.view = 'dashboard';
      render();
      return;
    }
    state.step = Math.max(0, state.step - 1);
    render();
    return;
  }
  if (action === 'finish') { finishOnboarding(); return; }
  if (action === 'manage-types') { state.typesOpen = true; render(); return; }
  if (action === 'close-types') { state.typesOpen = false; render(); return; }
  if (action === 'add-category') { addCategory(); return; }
  if (action === 'cycle-tone') { cycleCategoryTone(button.dataset.cat); return; }
  if (action === 'delete-category') { deleteCategory(button.dataset.cat); return; }
  if (action === 'alloc-current') { applyAllocationMode('current'); return; }
  if (action === 'alloc-even') { applyAllocationMode('even'); return; }
  if (action === 'add-row') {
    state.data.accounts.push({ id: uid(), name: '', type: defaultAccountType(), currency: state.data.base, amount: 0 });
    render();
    requestAnimationFrame(() => {
      const rows = state.body?.querySelectorAll('[data-row-id]');
      rows?.[rows.length - 1]?.querySelector('[data-field="name"]')?.focus();
    });
    return;
  }
  if (action === 'remove-row') {
    const row = button.closest('[data-row-id]');
    const id = row?.dataset.rowId;
    if (!id) return;
    if (state.data.accounts.length <= 1) {
      state.data.accounts = [{ id: uid(), name: '', type: defaultAccountType(), currency: state.data.base, amount: 0 }];
    } else {
      state.data.accounts = state.data.accounts.filter((account) => account.id !== id);
    }
    render();
    return;
  }
  if (action === 'quick-add' || action === 'add-account') {
    if (state.view === 'onboarding') {
      state.step = 1;
      ensureAccountRow();
      render();
    } else {
      openEditor(null);
    }
    return;
  }
  if (action === 'delete-account') { requestDelete(button.dataset.id); return; }
  if (action === 'confirm-delete') { deleteAccount(button.dataset.id); return; }
  if (action === 'cancel-delete') { cancelDelete(); return; }
  if (action === 'edit-account') { openEditor(button.dataset.id); return; }
  if (action === 'delete-account') { deleteAccount(button.dataset.id); return; }
  if (action === 'save-account') { saveAccount(); return; }
  if (action === 'cancel-editor') { closeEditor(); return; }
  if (action === 'editor-mode') {
    const draft = state.editorDraft;
    if (!draft) return;
    const mode = button.dataset.mode === 'market' ? 'market' : 'cash';
    if (mode === draft.mode) return;
    draft.mode = mode;
    if (mode === 'market') {
      draft.market = draft.market || suggestedMarket(categoryMeta(draft.type).label) || 'cn_stock';
      draft.currency = MARKET_CURRENCY[draft.market] || 'CNY';
    } else if (!(number(draft.amount) > 0) && number(draft.cost_amount) > 0) {
      draft.amount = number(draft.cost_amount);
    }
    render();
    if (mode === 'market') {
      requestAnimationFrame(() => state.body?.querySelector('[data-field="edit-symbol"]')?.focus());
    }
    return;
  }
  if (action === 'query-draft') { queryDraftQuote(); return; }
  if (action === 'history-range') {
    const days = Number(button.dataset.days);
    if (!HISTORY_RANGES.includes(days) || days === state.historyDays) return;
    state.historyDays = days;
    persistHistoryDays(days);
    render();
    return;
  }
  if (action === 'toggle-accounts') { state.showAll = !state.showAll; render(); return; }
  if (action === 'edit-plan') {
    state.editingPlan = true;
    state.view = 'onboarding';
    state.step = 3;
    render();
    return;
  }
  if (action === 'restart') {
    state.editingPlan = false;
    state.view = 'onboarding';
    state.step = 0;
    render();
    return;
  }
  if (action === 'retry-load') { loadData(); return; }
}

function handleInput(event) {
  const input = event.target;
  const field = input?.dataset?.field;
  if (!field) return;
  if (field === 'base') {
    const oldBase = state.data.base;
    const next = normalizeCode(input.value);
    if (!next) return;
    state.data.base = next;
    state.data.accounts.forEach((account) => {
      if (account.currency === oldBase && !(number(account.amount) > 0) && !account.name) account.currency = next;
    });
    updateLiveTotal();
    scheduleSave();
    return;
  }
  if (field === 'name' || field === 'currency' || field === 'type' || field === 'amount') {
    const row = input.closest('[data-row-id]');
    const account = findAccount(row?.dataset.rowId);
    if (!account) return;
    if (field === 'name') account.name = input.value.slice(0, 60);
    if (field === 'amount') account.amount = Math.max(0, number(input.value));
    if (field === 'currency') account.currency = normalizeCode(input.value) || account.currency;
    if (field === 'type') {
      account.type = categoryMeta(input.value).id;
      if (!account.type) account.type = defaultAccountType();
    }
    updateRowConversion(row);
    updateLiveTotal();
    scheduleSave();
    return;
  }
  if (field === 'alloc') {
    const cat = input.dataset.cat;
    if (!cat) return;
    updateAllocRow(cat, input.value);
    scheduleSave();
    return;
  }
  if (field === 'monthly' || field === 'target' || field === 'targetDate') {
    state.data.plan[field] = field === 'targetDate' ? input.value.slice(0, 7) : Math.max(0, number(input.value));
    updatePlanPreview();
    scheduleSave();
    return;
  }
  if (field === 'cat-label') {
    const category = state.data.categories.find((item) => item.id === input.dataset.cat);
    if (!category) return;
    category.label = input.value.slice(0, 24);
    return;
  }
  if (field.startsWith('edit-')) {
    const draft = state.editorDraft;
    if (!draft) return;
    if (field === 'edit-name') draft.name = input.value.slice(0, 60);
    if (field === 'edit-amount') draft.amount = Math.max(0, number(input.value));
    if (field === 'edit-type') {
      const category = categoryMeta(input.value);
      draft.type = category.id || defaultAccountType();
      if (state.editing === 'new' && draft.mode === 'cash' && !(number(draft.amount) > 0)) {
        const market = suggestedMarket(category.label);
        if (market) {
          draft.mode = 'market';
          draft.market = market;
          draft.currency = MARKET_CURRENCY[market];
        }
      }
    }
    if (field === 'edit-market') {
      draft.market = MARKET_LABELS[input.value] ? input.value : 'cn_stock';
      draft.currency = draft.market === 'global_stock'
        ? currencyForGlobalSymbol(draft.symbol) || 'USD'
        : MARKET_CURRENCY[draft.market] || 'CNY';
    }
    if (field === 'edit-symbol') {
      draft.symbol = String(input.value || '').trim().slice(0, 40);
      if (draft.market === 'global_stock' && !liveQuoteFor(draft)) {
        draft.currency = currencyForGlobalSymbol(draft.symbol) || 'USD';
        setEditorCurrency(draft.currency);
      }
    }
    if (field === 'edit-quantity') {
      draft.quantity = Math.max(0, number(input.value));
      if (number(draft.cost_price) > 0) draft.cost_amount = draft.quantity * number(draft.cost_price);
      const totalInput = state.body?.querySelector('[data-field="edit-cost-amount"]');
      if (totalInput && document.activeElement !== totalInput) totalInput.value = draft.cost_amount > 0 ? String(round(draft.cost_amount, 6)) : '';
    }
    if (field === 'edit-cost-price') {
      draft.cost_price = Math.max(0, number(input.value));
      draft.cost_amount = draft.quantity * draft.cost_price;
      const totalInput = state.body?.querySelector('[data-field="edit-cost-amount"]');
      if (totalInput) totalInput.value = draft.cost_amount > 0 ? String(round(draft.cost_amount, 6)) : '';
    }
    if (field === 'edit-cost-amount') {
      draft.cost_amount = Math.max(0, number(input.value));
      if (number(draft.quantity) > 0) draft.cost_price = draft.cost_amount / number(draft.quantity);
      const priceInput = state.body?.querySelector('[data-field="edit-cost-price"]');
      if (priceInput && document.activeElement !== priceInput) priceInput.value = draft.cost_price > 0 ? String(round(draft.cost_price, 6)) : '';
    }
    if (field === 'edit-currency') draft.currency = normalizeCode(input.value) || draft.currency;
    if (field.startsWith('edit-interest-')) {
      const interest = normalizeInterest(draft.interest);
      if (field === 'edit-interest-rate') interest.rate = clamp(number(input.value), 0, 100);
      if (field === 'edit-interest-start') interest.start = String(input.value || '').slice(0, 10) || interest.start;
      if (field === 'edit-interest-maturity') interest.maturity = String(input.value || '').slice(0, 10);
      draft.interest = interest;
      updateInterestPreview();
      return;
    }
    updateEditorConversion();
    return;
  }
}

function handleChange(event) {
  const input = event.target;
  const field = input?.dataset?.field;
  if (!field) return;
  if (field === 'base' || field === 'dash-base' || field === 'currency' || field === 'edit-currency') {
    const next = normalizeCode(input.value);
    if (next && input.value !== next) input.value = next;
    if (field === 'dash-base' && next) {
      state.data.base = next;
      recordSnapshot();
      render();
      saveNow();
    }
    if (field === 'base' && next) {
      state.data.base = next;
      updateLiveTotal();
      scheduleSave();
    }
    if (field === 'edit-currency' && next && state.editorDraft) {
      state.editorDraft.currency = next;
      updateEditorConversion();
    }
    return;
  }
  if (field === 'type') {
    handleInput(event);
    return;
  }
  if (field === 'edit-type') {
    handleInput(event);
    render();
    return;
  }
  if (field === 'edit-market') {
    handleInput(event);
    render();
    requestAnimationFrame(() => {
      const draft = state.editorDraft;
      if (draft?.symbol) queryDraftQuote();
    });
    return;
  }
  if (field === 'edit-symbol') {
    handleInput(event);
    const draft = state.editorDraft;
    if (draft?.symbol) queryDraftQuote();
    return;
  }
  if (field === 'edit-interest-enabled' || field === 'edit-interest-compound') {
    const draft = state.editorDraft;
    if (!draft) return;
    const interest = normalizeInterest(draft.interest);
    if (field === 'edit-interest-enabled') interest.enabled = input.checked;
    if (field === 'edit-interest-compound') interest.compound = input.checked;
    draft.interest = interest;
    if (field === 'edit-interest-enabled') render();
    else updateInterestPreview();
    return;
  }
  if (field === 'edit-interest-type') {
    const draft = state.editorDraft;
    if (!draft) return;
    const interest = normalizeInterest(draft.interest);
    interest.type = input.value === 'fixed' ? 'fixed' : 'demand';
    draft.interest = interest;
    render();
    return;
  }
  if (field === 'cat-label') {
    const category = state.data.categories.find((item) => item.id === input.dataset.cat);
    if (!category) return;
    category.label = String(input.value || '').trim().slice(0, 24) || '未命名类型';
    input.value = category.label;
    render();
    scheduleSave();
    return;
  }
}

async function loadRates(force = false) {
  if (state.ratesLoading || state.disposed) return;
  state.ratesLoading = true;
  updateHeader();
  try {
    const response = await state.ctx.api(`/api/finance/rates${force ? '?refresh=1' : ''}`);
    if (!response?.ok || !response?.fiat) throw new Error(response?.error || '汇率返回为空');
    state.rates = response;
    state.ratesError = '';
    const datalist = state.body?.querySelector(`#${listId}`);
    if (datalist) datalist.outerHTML = currencyDatalist();
  } catch (error) {
    state.ratesError = error?.message || '汇率暂不可用';
  } finally {
    state.ratesLoading = false;
    updateHeader();
    if (state.view === 'dashboard') render();
    else if (state.view === 'onboarding' && state.step !== 1) render();
    else if (state.view === 'onboarding') {
      updateLiveTotal();
      const note = state.body?.querySelector('[data-fa-rate-note]');
      if (note) note.textContent = rateNote();
    }
  }
}

function marketRequestSymbols() {
  const stocks = new Set();
  const funds = new Set();
  const globals = new Set();
  const accounts = [...state.data.accounts];
  if (state.editorDraft) accounts.push(state.editorDraft);
  for (const account of accounts) {
    if (account?.mode !== 'market') continue;
    if (account.market === 'cn_stock') {
      const symbol = normalizeCnSymbol(account.symbol);
      if (symbol) stocks.add(symbol);
    }
    if (account.market === 'cn_fund') {
      const code = normalizeFundCode(account.symbol);
      if (code) funds.add(code);
    }
    if (account.market === 'global_stock') {
      const symbol = normalizeGlobalSymbol(account.symbol);
      if (symbol) globals.add(symbol);
    }
  }
  return {
    stocks: [...stocks].slice(0, 40),
    funds: [...funds].slice(0, 40),
    globals: [...globals].slice(0, 40),
  };
}

function apiShared(url, force = false) {
  const key = String(url);
  if (!force && window.__faSharedApi?.has(key)) {
    const hit = window.__faSharedApi.get(key);
    if (hit && Date.now() - hit.at < 6000) return hit.promise;
  }
  if (!window.__faSharedApi) window.__faSharedApi = new Map();
  const promise = state.ctx.api(url).catch((error) => {
    if (window.__faSharedApi?.get(key)?.promise === promise) window.__faSharedApi.delete(key);
    throw error;
  });
  window.__faSharedApi.set(key, { at: Date.now(), promise });
  return promise;
}

async function loadMarketData(force = false) {
  if (state.market.loading || state.disposed) return;
  const { stocks, funds, globals } = marketRequestSymbols();
  if (!stocks.length && !funds.length && !globals.length) {
    state.market.at = Date.now();
    state.market.error = '';
    if (state.view === 'dashboard' && !state.editing && state.typesOpen !== true) updateDashboardLive();
    else updateEditorConversion();
    if (state.marketTimer) touchTodaySnapshot();
    return;
  }
  state.market.loading = true;
  state.market.error = '';
  const jobs = [];
  const refresh = force ? '&refresh=1' : '';
  if (stocks.length) jobs.push({ kind: 'stocks', request: apiShared(`/api/cn-market/quotes?symbols=${encodeURIComponent(stocks.join(','))}${refresh}`, force) });
  if (funds.length) jobs.push({ kind: 'funds', request: apiShared(`/api/cn-market/funds?codes=${encodeURIComponent(funds.join(','))}${refresh}`, force) });
  if (globals.length) jobs.push({ kind: 'globals', request: apiShared(`/api/global-market/quotes?symbols=${encodeURIComponent(globals.join(','))}${refresh}`, force) });
  const results = await Promise.all(jobs.map((job) => job.request.then((value) => ({ ...job, value })).catch((error) => ({ ...job, error }))));
  let failed = 0;
  let success = 0;
  for (const result of results) {
    if (result.error || !result.value?.ok || !Array.isArray(result.value.items)) {
      failed += 1;
      continue;
    }
    success += 1;
    if (result.kind === 'stocks') {
      const quotes = { ...state.market.quotes };
      for (const item of result.value.items) {
        const symbol = normalizeCnSymbol(item.symbol || item.code);
        if (symbol) quotes[symbol] = { ...item, _fetched_at: Date.now() };
      }
      state.market.quotes = quotes;
    }
    if (result.kind === 'funds') {
      const fundMap = { ...state.market.funds };
      for (const item of result.value.items) {
        const code = normalizeFundCode(item.code || item.symbol);
        if (code) fundMap[code] = { ...item, price: number(item.nav), as_of: item.date || '', _fetched_at: Date.now() };
      }
      state.market.funds = fundMap;
    }
    if (result.kind === 'globals') {
      const globalMap = { ...state.market.globals };
      for (const item of result.value.items) {
        const symbol = normalizeGlobalSymbol(item.symbol);
        if (symbol && number(item.price) > 0) globalMap[symbol] = { ...item, _fetched_at: Date.now() };
      }
      state.market.globals = globalMap;
    }
  }
  if (failed) state.market.error = success ? '部分行情暂不可用' : '行情刷新失败';
  state.market.loading = false;
  if (success || !state.market.at) state.market.at = Date.now();
  const draftQuote = state.editorDraft?.market === 'global_stock' ? liveQuoteFor(state.editorDraft) : null;
  if (draftQuote?.currency && state.editorDraft.currency !== draftQuote.currency) {
    state.editorDraft.currency = draftQuote.currency;
    setEditorCurrency(state.editorDraft.currency);
  }
  if (state.view === 'dashboard' && !state.editing && state.typesOpen !== true) updateDashboardLive();
  else updateEditorConversion();
  if (state.marketTimer) touchTodaySnapshot();
}

async function queryDraftQuote() {
  const draft = state.editorDraft;
  if (!draft || draft.mode !== 'market' || !draft.symbol) {
    toast('先填一个行情代码', true);
    return;
  }
  if (draft.market === 'crypto' && !state.rates) await loadRates(false);
  await loadMarketData(true);
  const quote = liveQuoteFor(draft);
  if (quote?.currency && quote.currency !== draft.currency) {
    draft.currency = quote.currency;
    setEditorCurrency(draft.currency);
  }
  updateEditorConversion();
}

function startMarketPolling() {
  if (state.marketTimer) window.clearInterval(state.marketTimer);
  state.marketTimer = window.setInterval(() => {
    if (!state.disposed && state.view === 'dashboard' && document.visibilityState !== 'hidden') loadMarketData(false);
  }, 30000);
}

async function loadData() {
  state.view = 'loading';
  state.loadError = '';
  render();
  try {
    const response = await state.ctx.api(state.endpoint);
    const saved = response?.data;
    state.data = normalizeData(saved);
    if (state.data.onboarded) {
      state.view = 'dashboard';
    } else {
      state.step = saved && state.data.accounts.length ? state.data.draftStep : 0;
      ensureAccountRow();
      state.view = 'onboarding';
    }
    state.lastTotal = totals().total;
  } catch (error) {
    state.loadError = error?.message || '无法读取模块数据';
    state.view = 'error';
  }
  render();
}

/* --------------------------------------------------------------------------
 * 模块入口
 * ----------------------------------------------------------------------- */

export {
  dateTimestamp,
  normalizeInterest,
  normalizeData,
  interestDays,
  accruedInterest,
};

export default {
  id: 'finance-assets',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('article');
    root.className = 'module-card fa-card';
    root.innerHTML = `<div class="module-card-head fa-head">
      <div class="fa-head-copy">
        <h3 class="module-card-title">资产总览</h3>
        <p class="module-card-sub" data-fa-sub>把散落的钱，放到一张图上</p>
      </div>
      <div class="fa-head-actions">
        <button class="fa-icon-btn" type="button" data-fa-refresh title="刷新汇率" aria-label="刷新汇率">${icon('refresh', 15)}</button>
        <button class="fa-ghost fa-head-add" type="button" data-fa-add>${icon('plus', 15)}<span>记一笔</span></button>
      </div>
    </div>
    <div class="fa-body" data-fa-body></div>
    <div class="fa-toast" data-fa-toast hidden></div>`;
    return root;
  },

  mount(element, ctx) {
    state.ctx = ctx;
    state.root = element;
    state.body = element.querySelector('[data-fa-body]');
    state.endpoint = ctx.dataUrl || '';
    state.disposed = false;
    state.data = emptyData();
    state.rates = null;
    state.ratesError = '';
    state.ratesLoading = false;
    state.market = { quotes: {}, funds: {}, globals: {}, loading: false, error: '', at: null };
    state.marketTimer = null;
    state.step = 0;
    state.view = 'loading';
    state.editing = null;
    state.editorDraft = null;
    state.editingPlan = false;
    state.showAll = false;
    state.historyDays = readHistoryDays();
    state.historyView = null;
    state.historyHover = null;
    state.historyPinned = false;
    state.historySaveTimer = null;
    state.saveState = 'idle';
    state.lastTotal = 0;
    esc = typeof ctx.escape === 'function' ? ctx.escape : esc;
    listId = `fa-cur-${String(ctx.instance?.instance_id || 'x').replace(/[^a-zA-Z0-9_-]/g, '').slice(-12) || 'x'}`;

    const refresh = element.querySelector('[data-fa-refresh]');
    const add = element.querySelector('[data-fa-add]');
    refresh?.addEventListener('click', async () => {
      await loadRates(true);
      await loadMarketData(true);
    });
    add?.addEventListener('click', () => {
      if (state.view === 'onboarding') {
        state.step = 1;
        ensureAccountRow();
        render();
      } else if (state.view === 'dashboard') {
        openEditor(null);
      }
    });
    state.body.addEventListener('click', handleClick);
    state.body.addEventListener('input', handleInput);
    state.body.addEventListener('change', handleChange);

    loadData().then(async () => {
      await loadRates(false);
      await loadMarketData();
      if (recordSnapshot()) {
        render();
        scheduleSave();
      }
      startMarketPolling();
    });

    return () => {
      state.disposed = true;
      window.clearTimeout(state.saveTimer);
      window.clearTimeout(state.historySaveTimer);
      if (state.marketTimer) window.clearInterval(state.marketTimer);
    };
  },
};
