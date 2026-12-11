const REFRESH_MS = 5 * 60 * 1000;
const MAX_SOURCES = 50;
const MAX_CACHED_ITEMS = 120;
const MAX_SAVED_ITEMS = 60;

const PLATFORMS = {
  x: {label: 'X', badge: 'X', hint: '粘贴 X 主页链接或 @用户名', placeholder: 'https://x.com/OpenAI 或 @OpenAI'},
  rss: {label: 'RSS', badge: 'RSS', hint: 'RSS / Atom 链接，也可以粘贴博客首页', placeholder: 'https://example.com/feed.xml'},
  youtube: {label: 'YouTube', badge: 'YT', hint: '频道链接、@handle 或 UC 频道 ID', placeholder: 'https://youtube.com/@OpenAI'},
  bilibili: {label: 'B站', badge: 'B', hint: 'UP 主空间链接或 UID', placeholder: 'https://space.bilibili.com/2'},
  github: {label: 'GitHub', badge: 'GH', hint: '仓库 releases 或用户动态', placeholder: 'https://github.com/openai/openai-python'},
  telegram: {label: 'Telegram', badge: 'TG', hint: '公开频道 @username 或 t.me 链接', placeholder: 'https://t.me/durov'},
  instagram: {label: 'Instagram', badge: 'IG', hint: '公开主页 @username 或链接', placeholder: 'https://instagram.com/openai'},
};

const RESERVED = new Set([
  'about', 'account', 'compose', 'download', 'explore', 'home', 'i',
  'intent', 'login', 'logout', 'messages', 'notifications', 'privacy',
  'search', 'settings', 'share', 'signup', 'tos', 'hashtag', 'help',
]);

function escAttr(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[char]));
}

function platformLabel(platform) {
  return PLATFORMS[platform]?.label || '来源';
}

function platformBadge(platform) {
  const meta = PLATFORMS[platform] || PLATFORMS.rss;
  return `<span class="xf-platform xf-platform-${escAttr(platform)}" title="${escAttr(meta.label)}">${escAttr(meta.badge)}</span>`;
}

function parseHandle(raw) {
  let value = String(raw ?? '').trim().replace(/^@+/, '');
  if (!value) return null;
  if (/(?:^|\.)(?:x|twitter)\.com\//i.test(value) || /^(?:https?:\/\/)?(?:www\.|mobile\.|m\.)?(?:x|twitter)\.com\//i.test(value)) {
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    let url;
    try {
      url = new URL(value);
    } catch (_) {
      return null;
    }
    let host = String(url.hostname || '').toLowerCase();
    for (const prefix of ['www.', 'mobile.', 'm.']) {
      if (host.startsWith(prefix)) host = host.slice(prefix.length);
    }
    if (!['x.com', 'twitter.com'].includes(host)) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (!parts.length) return null;
    value = parts[0].replace(/^@+/, '');
  }
  if (!/^[A-Za-z0-9_]{1,15}$/.test(value)) return null;
  if (RESERVED.has(value.toLowerCase())) return null;
  return value;
}

function parseYoutube(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return null;
  if (/youtube\.com|youtu\.be/i.test(value)) {
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    let url;
    try {
      url = new URL(value);
    } catch (_) {
      return null;
    }
    const host = String(url.hostname || '').toLowerCase().replace(/^www\./, '');
    const parts = url.pathname.split('/').filter(Boolean);
    if (host === 'youtu.be' || !parts.length) return null;
    if (parts[0] === 'channel' && parts[1]) value = parts[1];
    else if (parts[0].startsWith('@')) value = parts[0];
    else if (parts[0] === 'user' && parts[1]) value = `user:${parts[1]}`;
    else if (parts[0] === 'c' && parts[1]) value = parts[1];
    else return null;
  }
  value = value.replace(/^@+/, '');
  if (/^UC[A-Za-z0-9_-]{22}$/.test(value)) return value;
  if (/^user:[A-Za-z0-9._-]{1,80}$/.test(value)) return value;
  if (/^[A-Za-z0-9._-]{1,80}$/.test(value)) return `@${value}`;
  return null;
}

function parseBilibili(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return null;
  if (/bilibili\.com|b23\.tv/i.test(value)) {
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    let url;
    try {
      url = new URL(value);
    } catch (_) {
      return null;
    }
    const parts = url.pathname.split('/').filter(Boolean);
    if (!parts.length) return null;
    if (parts[0] === 'space' && parts[1]) value = parts[1];
    else if (/^\d+$/.test(parts[0])) value = parts[0];
    else return null;
  }
  return /^\d{1,20}$/.test(value) ? value : null;
}

function parseGithub(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return null;
  if (/github\.com/i.test(value)) {
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    let url;
    try {
      url = new URL(value);
    } catch (_) {
      return null;
    }
    const host = String(url.hostname || '').toLowerCase().replace(/^www\./, '');
    if (host !== 'github.com') return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (!parts.length) return null;
    value = parts.slice(0, 2).join('/');
  }
  value = value.replace(/^\/+|\/+$/g, '');
  return /^[A-Za-z0-9_.-]{1,39}(?:\/[A-Za-z0-9_.-]{1,100})?$/.test(value) ? value : null;
}

function parseTelegram(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return null;
  if (/t\.me|telegram\.me/i.test(value)) {
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    let url;
    try {
      url = new URL(value);
    } catch (_) {
      return null;
    }
    const parts = url.pathname.split('/').filter((part) => part && part !== 's');
    if (!parts.length) return null;
    value = parts[0];
  }
  value = value.replace(/^@+/, '');
  return /^[A-Za-z0-9_]{4,64}$/.test(value) ? value : null;
}

function parseInstagram(raw) {
  let value = String(raw ?? '').trim();
  if (!value) return null;
  if (/instagram\.com/i.test(value)) {
    if (!/^https?:\/\//i.test(value)) value = `https://${value}`;
    let url;
    try {
      url = new URL(value);
    } catch (_) {
      return null;
    }
    const host = String(url.hostname || '').toLowerCase().replace(/^www\./, '');
    if (!['instagram.com', 'm.instagram.com'].includes(host)) return null;
    const parts = url.pathname.split('/').filter(Boolean);
    if (!parts.length || ['p', 'reel', 'stories', 'explore', 'accounts'].includes(parts[0])) return null;
    value = parts[0];
  }
  value = value.replace(/^@+/, '');
  return /^[A-Za-z0-9._]{1,30}$/.test(value) ? value : null;
}

function parseRss(raw) {
  const value = String(raw ?? '').trim();
  if (!/^https?:\/\//i.test(value)) return null;
  try {
    const url = new URL(value);
    if (!['http:', 'https:'].includes(url.protocol)) return null;
    return url.toString();
  } catch (_) {
    return null;
  }
}

function detectPlatform(raw) {
  const value = String(raw ?? '').trim();
  if (!value) return '';
  if (/(?:^|\.)(?:x|twitter)\.com\//i.test(value)) return 'x';
  if (/youtube\.com|youtu\.be/i.test(value)) return 'youtube';
  if (/bilibili\.com|b23\.tv/i.test(value)) return 'bilibili';
  if (/github\.com/i.test(value)) return 'github';
  if (/t\.me|telegram\.me/i.test(value)) return 'telegram';
  if (/instagram\.com/i.test(value)) return 'instagram';
  if (/^https?:\/\//i.test(value)) return 'rss';
  return 'x';
}

function sourceId(platform, key) {
  return platform === 'rss' ? `rss:${key}` : `${platform}:${String(key).toLowerCase()}`;
}

function parseSourceValue(raw, platform = 'auto') {
  const value = String(raw ?? '').trim();
  if (!value) return null;
  const target = platform === 'auto' || !PLATFORMS[platform] ? detectPlatform(value) : platform;
  let key = null;
  if (target === 'x') key = parseHandle(value);
  else if (target === 'rss') key = parseRss(value);
  else if (target === 'youtube') key = parseYoutube(value);
  else if (target === 'bilibili') key = parseBilibili(value);
  else if (target === 'github') key = parseGithub(value);
  else if (target === 'telegram') key = parseTelegram(value);
  else if (target === 'instagram') key = parseInstagram(value);
  if (!key) return null;
  return {platform: target, key, id: sourceId(target, key)};
}

function safeAnyUrl(value) {
  try {
    const url = new URL(String(value || ''));
    if (!['http:', 'https:'].includes(url.protocol)) throw new Error('bad protocol');
    return url.toString();
  } catch (_) {
    return '';
  }
}

function safeMedia(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const type = row.type === 'video' ? 'video' : row.type === 'image' ? 'image' : '';
    if (!type) continue;
    let href = '';
    try {
      const url = new URL(String(row.url || ''));
      if (url.protocol !== 'https:') continue;
      href = url.toString();
    } catch (_) {
      continue;
    }
    if (seen.has(href)) continue;
    seen.add(href);
    out.push({type, url: href});
    if (out.length >= 4) break;
  }
  return out;
}

function normalizeItems(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const platform = PLATFORMS[row.platform] ? row.platform : (row.handle ? 'x' : '');
    if (!platform) continue;
    const key = String(row.source_key || (platform === 'x' ? row.handle : '') || '').trim();
    const sid = String(row.source_id || (key ? sourceId(platform, key) : '')).trim();
    const text = String(row.text ?? row.summary ?? row.title ?? '').trim();
    if (!text) continue;
    const title = String(row.title ?? '').trim();
    const id = String(row.id ?? '').trim() || `${sid}:${text.slice(0, 40)}`;
    const uid = id.includes(':') ? id : `${sid}:${id}`;
    if (seen.has(uid)) continue;
    seen.add(uid);
    const handle = platform === 'x' ? parseHandle(row.handle || key) : null;
    out.push({
      id: uid.slice(0, 220),
      platform,
      source_id: sid,
      source_key: key,
      source_label: String(row.source_label || row.author || key || '').trim(),
      handle,
      author: String(row.author || row.source_label || key || '').trim(),
      author_handle: String(row.author_handle || key || '').trim(),
      title: title.slice(0, 300),
      text: text.slice(0, 4000),
      url: safeAnyUrl(row.url) || (platform === 'x' && handle ? `https://x.com/${handle}` : ''),
      published_at: typeof row.published_at === 'string' ? row.published_at : '',
      media: safeMedia(row.media),
    });
  }
  out.sort((a, b) => String(b.published_at).localeCompare(String(a.published_at)));
  return out;
}

function relativeTime(value) {
  const stamp = Date.parse(value || '');
  if (!Number.isFinite(stamp)) return '';
  const seconds = Math.max(0, Math.round((Date.now() - stamp) / 1000));
  if (seconds < 60) return '刚刚';
  if (seconds < 3600) return `${Math.floor(seconds / 60)} 分钟前`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)} 小时前`;
  if (seconds < 7 * 86400) return `${Math.floor(seconds / 86400)} 天前`;
  const date = new Date(stamp);
  return `${date.getMonth() + 1}月${date.getDate()}日`;
}

function fullTime(value) {
  const stamp = Date.parse(value || '');
  if (!Number.isFinite(stamp)) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      year: 'numeric', month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit',
    }).format(new Date(stamp));
  } catch (_) {
    return new Date(stamp).toLocaleString('zh-CN');
  }
}

function normalizeSource(row) {
  if (typeof row === 'string') {
    const parsed = parseSourceValue(row, 'x');
    if (!parsed) return null;
    return {...parsed, alias: '', note: '', enabled: true, remoteLabel: ''};
  }
  const parsed = parseSourceValue(row?.key ?? row?.handle ?? row?.url ?? '', row?.platform || (row?.handle ? 'x' : 'auto'));
  if (!parsed) return null;
  return {
    ...parsed,
    alias: String(row?.alias ?? '').trim().slice(0, 40),
    note: String(row?.note ?? '').trim().slice(0, 200),
    enabled: row?.enabled !== false,
    remoteLabel: String(row?.label ?? row?.source_label ?? '').trim().slice(0, 120),
  };
}

export default {
  id: 'x-feed',
  apiVersion: 2,

  render(ctx) {
    const article = document.createElement('article');
    article.className = 'xf-card';
    const title = ctx.settings?.title || '灵感源';
    article.innerHTML = `
      <header class="xf-head">
        <div class="xf-head-copy">
          <h2 class="module-card-title">${ctx.escape(title)}</h2>
          <p class="module-card-sub">X、RSS、视频与代码灵感 · 只读公开内容</p>
        </div>
        <div class="xf-head-actions">
          <span class="xf-count" data-xf-count>未添加</span>
          <button class="xf-icon-btn" type="button" data-xf-refresh aria-label="刷新灵感" title="刷新灵感">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/></svg>
          </button>
          <button class="xf-icon-btn" type="button" data-xf-manage aria-label="管理来源" title="管理来源">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.14.36.35.7.6 1 .3.3.7.45 1.1.4H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51.6Z"/></svg>
          </button>
        </div>
      </header>
      <div class="xf-body">
        <aside class="xf-side" aria-label="灵感来源">
          <div class="xf-side-head">
            <span>来源</span>
            <button class="xf-side-manage" type="button" data-xf-manage>管理</button>
          </div>
          <div class="xf-side-scroll">
            <button class="xf-side-all is-active" type="button" data-xf-filter="all">
              <span>全部</span><span class="xf-side-count" data-xf-all-count>0</span>
            </button>
            <div class="xf-side-list" data-xf-side-list></div>
            <button class="xf-side-add" type="button" data-xf-manage>＋ 添加来源</button>
          </div>
        </aside>
        <section class="xf-main" aria-label="聚合灵感">
          <div class="xf-main-head">
            <div class="xf-main-copy">
              <strong data-xf-view-title>全部灵感</strong>
              <span data-xf-view-sub>按时间倒序</span>
            </div>
            <span class="xf-main-count" data-xf-main-count></span>
          </div>
          <div class="xf-feed" data-xf-feed aria-live="polite"></div>
        </section>
      </div>
      <footer class="xf-foot">
        <span data-xf-status>正在加载来源…</span>
        <span>公开内容 · RSSHub / RSS</span>
      </footer>`;
    return article;
  },

  mount(root, ctx) {
    const nodes = {
      count: root.querySelector('[data-xf-count]'),
      refresh: root.querySelector('[data-xf-refresh]'),
      all: root.querySelector('[data-xf-filter="all"]'),
      allCount: root.querySelector('[data-xf-all-count]'),
      sideList: root.querySelector('[data-xf-side-list]'),
      feed: root.querySelector('[data-xf-feed]'),
      status: root.querySelector('[data-xf-status]'),
      viewTitle: root.querySelector('[data-xf-view-title]'),
      viewSub: root.querySelector('[data-xf-view-sub]'),
      mainCount: root.querySelector('[data-xf-main-count]'),
    };
    if (Object.values(nodes).some((node) => !node)) return;

    root.addEventListener('error', (event) => {
      const image = event.target;
      if (!(image instanceof HTMLImageElement)) return;
      const box = image.closest('.xf-media-link, .xf-reader-image');
      if (box) box.remove();
      else image.remove();
    }, true);

    const instanceId = ctx.instance?.instance_id || '';
    const endpoint = ctx.dataUrl || (instanceId
      ? (ctx.identity?.id
        ? `/api/identities/${Number(ctx.identity.id)}/module-data/${encodeURIComponent(instanceId)}`
        : `/api/overview/module-data/${encodeURIComponent(instanceId)}`)
      : null);
    const esc = (value) => ctx.escape(String(value ?? ''));
    const notify = (message, tone = 'info') => {
      if (typeof ctx.notify === 'function') ctx.notify(message, tone);
      else if (typeof ctx.toast === 'function') ctx.toast(message, tone === 'error');
    };

    const state = {
      sources: [],
      items: [],
      stats: new Map(),
      filter: 'all',
      loading: false,
      loaded: false,
      error: '',
      lastFetch: '',
      queuedRefresh: false,
      saveTimer: null,
      dirty: false,
      saveError: false,
      disposed: false,
    };
    let autoTimer = null;
    const openDialogs = new Set();

    function sourceFor(id) {
      const key = String(id || '');
      return state.sources.find((source) => source.id === key) || null;
    }

    function sourceForItem(item) {
      return sourceFor(item.source_id)
        || state.sources.find((source) => source.platform === item.platform && source.key.toLowerCase() === String(item.source_key).toLowerCase())
        || (item.platform === 'x' && item.handle ? state.sources.find((source) => source.platform === 'x' && source.key.toLowerCase() === item.handle.toLowerCase()) : null);
    }

    function enabledSources() {
      return state.sources.filter((source) => source.enabled !== false);
    }

    function fallbackLabel(source) {
      if (!source) return '来源';
      if (['x', 'youtube', 'telegram', 'instagram'].includes(source.platform)) return `@${source.key.replace(/^user:/, '').replace(/^@+/, '')}`;
      if (source.platform === 'rss') {
        try { return new URL(source.key).hostname.replace(/^www\./, ''); } catch (_) { return source.key; }
      }
      if (source.platform === 'bilibili') return `UID ${source.key}`;
      return source.key;
    }

    function displayName(source) {
      return source?.alias || source?.remoteLabel || fallbackLabel(source);
    }

    function sourceSub(source) {
      if (source?.note) return source.note;
      return `${platformLabel(source?.platform)} · ${source?.platform === 'rss' ? fallbackLabel(source) : source?.key || ''}`;
    }

    function toneFor(seed) {
      let total = 0;
      for (const char of String(seed || '')) total = (total * 31 + char.charCodeAt(0)) % 9973;
      return total % 6;
    }

    function avatarHtml(label, seed = '', extra = '') {
      return `<span class="xf-avatar xf-tone-${toneFor(seed || label)} ${extra}" aria-hidden="true">${esc(String(label || '?').trim().slice(0, 1).toUpperCase() || '?')}</span>`;
    }

    function sourceStat(source) {
      return state.stats.get(source.id);
    }

    function syncFilter() {
      if (state.filter === 'all') return;
      const source = sourceFor(state.filter);
      if (!source || source.enabled === false) state.filter = 'all';
    }

    function renderSide() {
      const enabled = enabledSources();
      nodes.allCount.textContent = String(enabled.length);
      nodes.all.classList.toggle('is-active', state.filter === 'all');
      if (!enabled.length) {
        nodes.sideList.innerHTML = '<span class="xf-side-empty">还没有添加来源</span>';
        return;
      }
      nodes.sideList.innerHTML = enabled.map((source) => {
        const stat = sourceStat(source);
        const failed = stat && stat.ok === false;
        const count = stat && stat.ok ? Number(stat.count) || 0 : null;
        const active = state.filter === source.id;
        const sub = source.note || fallbackLabel(source);
        return `<button class="xf-side-item${active ? ' is-active' : ''}${failed ? ' is-error' : ''}" type="button" data-xf-filter-source="${escAttr(source.id)}" title="${escAttr(sourceSub(source))}">
          ${avatarHtml(displayName(source), source.id)}
          ${platformBadge(source.platform)}
          <span class="xf-side-copy"><strong>${esc(displayName(source))}</strong><small>${esc(sub || (count === null ? '等待读取' : `${count} 条`))}</small></span>
          ${count === null ? '' : `<span class="xf-side-count">${esc(failed ? '!' : String(count))}</span>`}
        </button>`;
      }).join('');
    }

    function renderHeader() {
      const enabled = enabledSources();
      nodes.count.textContent = enabled.length ? `${enabled.length} 个` : '未添加';
      nodes.refresh.disabled = state.loading || !enabled.length;
      nodes.refresh.classList.toggle('is-spinning', state.loading);
      if (state.filter === 'all') {
        nodes.viewTitle.textContent = '全部灵感';
        nodes.viewSub.textContent = enabled.length ? `${enabled.length} 个来源 · 按时间倒序` : '按时间倒序';
      } else {
        const source = sourceFor(state.filter);
        nodes.viewTitle.textContent = source ? displayName(source) : '全部灵感';
        nodes.viewSub.textContent = source ? `${platformLabel(source.platform)} · ${source.note || fallbackLabel(source)}` : '按时间倒序';
      }
      if (state.loading) nodes.status.textContent = state.items.length ? '正在更新…' : '正在读取灵感…';
      else if (state.error) nodes.status.textContent = '读取失败';
      else if (state.lastFetch) nodes.status.textContent = `更新于 ${relativeTime(state.lastFetch) || '刚刚'}${state.saveError ? ' · 保存失败' : ''}`;
      else if (enabled.length) nodes.status.textContent = '等待读取…';
      else nodes.status.textContent = '添加来源后自动读取';
    }

    function linkify(value) {
      const raw = String(value || '');
      return raw.split(/(https?:\/\/[^\s<>\"']+)/gi).map((part) => {
        if (!/^https?:\/\//i.test(part)) return esc(part);
        const match = part.match(/^(.*?)([.,;:!?\])}]+)?$/s);
        const href = match ? match[1] : part;
        const tail = match ? (match[2] || '') : '';
        if (!href) return esc(part);
        return `<a class="xf-inline-link" href="${esc(href)}" data-xf-link="${esc(href)}" rel="noopener noreferrer">${esc(href)}</a>${esc(tail)}`;
      }).join('');
    }

    function videoInfo(item) {
      const row = item.media.find((media) => media.type === 'video');
      const urls = [row?.url, item.url].filter(Boolean);
      for (const url of urls) {
        const youtube = String(url).match(/(?:youtube(?:-nocookie)?\.com\/(?:watch\?(?:[^#]*&)?v=|embed\/|shorts\/|v\/)|youtu\.be\/)([A-Za-z0-9_-]{6,})/i);
        if (youtube) {
          return {
            kind: 'iframe',
            src: `https://www.youtube-nocookie.com/embed/${youtube[1]}?autoplay=1&rel=0&playsinline=1`,
            label: 'YouTube',
          };
        }
        const bilibili = String(url).match(/\/video\/(BV[0-9A-Za-z]+)/i);
        if (bilibili) {
          return {
            kind: 'iframe',
            src: `https://player.bilibili.com/player.html?bvid=${bilibili[1]}&autoplay=1&high_quality=1`,
            label: 'B站',
          };
        }
      }
      if (row?.url) {
        const source = row.url.replace(/^http:\/\//i, 'https://');
        const clean = source.split('?', 1)[0].toLowerCase();
        if (/\.(mp4|webm|ogg|ogv|m4v)$/.test(clean)) return { kind: 'video', src: source, label: '视频' };
        return { kind: 'external', src: source, label: '视频' };
      }
      return null;
    }

    function renderMedia(item) {
      const images = item.media.filter((row) => row.type === 'image').slice(0, 2);
      const video = videoInfo(item);
      const imageHtml = images.length
        ? `<div class="xf-media${images.length > 1 ? ' is-grid' : ''}">${images.map((row) => `<button class="xf-media-link" type="button" data-xf-image="${escAttr(row.url)}" data-xf-post-id="${escAttr(item.id)}" aria-label="查看图片"><img src="${escAttr(`/api/x-feed/image?url=${encodeURIComponent(row.url)}`)}" alt="配图" loading="lazy" referrerpolicy="no-referrer" /></button>`).join('')}</div>`
        : '';
      if (images.length) {
        const videoButton = video
          ? `<button class="xf-video-launch" type="button" data-xf-video="${escAttr(item.id)}" aria-label="在工作台播放视频">▶ 播放视频</button>`
          : '';
        return `<div class="xf-media-block">${imageHtml}${videoButton}</div>`;
      }
      if (video) {
        return `<button class="xf-video-card" type="button" data-xf-video="${escAttr(item.id)}" aria-label="在工作台播放视频">
          <span class="xf-video-card-icon" aria-hidden="true">▶</span>
          <span><strong>${video.kind === 'external' ? '打开视频' : '在工作台播放视频'}</strong><small>${esc(video.label)}${video.kind === 'iframe' ? ' · 内嵌播放器' : ''}</small></span>
        </button>`;
      }
      return '';
    }

    function renderFeed() {
      const enabled = enabledSources();
      const focus = state.filter === 'all' ? null : sourceFor(state.filter);
      const visibleSources = focus ? [focus] : enabled;
      const visibleIds = new Set(visibleSources.map((source) => source.id));
      const items = state.items.filter((item) => {
        const source = sourceForItem(item);
        return source ? visibleIds.has(source.id) : visibleIds.has(item.source_id);
      });
      nodes.mainCount.textContent = items.length ? `${items.length} 条` : '';

      if (!state.sources.length) {
        nodes.feed.innerHTML = `<div class="xf-empty xf-empty-action">
          <div class="xf-empty-icon" aria-hidden="true">✦</div>
          <strong>先添加几个灵感来源</strong>
          <p>X 博主、RSS 博客、YouTube 频道、B站 UP 主、GitHub 仓库、Telegram 频道和 Instagram 主页都可以。</p>
          <button class="xf-empty-btn" type="button" data-xf-manage>添加来源</button>
        </div>`;
        return;
      }
      if (!enabled.length) {
        nodes.feed.innerHTML = `<div class="xf-empty xf-empty-action">
          <div class="xf-empty-icon" aria-hidden="true">◌</div>
          <strong>所有来源都已隐藏</strong>
          <p>在管理页重新打开显示，就能继续看到聚合内容。</p>
          <button class="xf-empty-btn" type="button" data-xf-manage>打开管理</button>
        </div>`;
        return;
      }
      if (!state.loaded && state.loading && !items.length) {
        nodes.feed.innerHTML = `<div class="xf-empty"><div class="xf-loading">正在读取灵感…</div></div>`;
        return;
      }
      const failed = visibleSources.filter((source) => sourceStat(source)?.ok === false);
      const notice = state.error
        ? `<div class="xf-alert"><span>${esc(state.error)}</span><button type="button" class="xf-retry" data-xf-retry>重试</button></div>`
        : failed.length
          ? `<div class="xf-note">${failed.map((source) => esc(displayName(source))).join('、')} 暂时读取失败，稍后会重试。</div>`
          : '';
      if (!items.length) {
        const title = focus ? `${esc(displayName(focus))} 还没有读到内容` : (state.loading ? '正在读取灵感…' : '还没有读到公开内容');
        const copy = focus ? '这个来源近期可能没有新内容，或公开页面暂时不可用。' : '来源近期可能没有新内容，或公开页面暂时不可用，稍后再刷新。';
        nodes.feed.innerHTML = `${notice}<div class="xf-empty">
          <div class="xf-empty-icon" aria-hidden="true">◌</div>
          <strong>${title}</strong><p>${copy}</p>
        </div>`;
        return;
      }
      const posts = items.slice(0, MAX_CACHED_ITEMS).map((item) => {
        const source = sourceForItem(item);
        const when = relativeTime(item.published_at);
        const full = fullTime(item.published_at);
        const name = source ? displayName(source) : (item.author || item.source_label || fallbackLabel({platform: item.platform, key: item.source_key}));
        const keyLabel = item.platform === 'x' ? `@${item.source_key}` : (source?.alias ? fallbackLabel(source) : '');
        const showHandle = keyLabel ? `<span class="xf-post-handle">${esc(keyLabel)}</span>` : '';
        const title = item.title && item.title !== item.text ? `<h3 class="xf-post-title">${esc(item.title)}</h3>` : '';
        const showText = item.text && item.text !== item.title;
        return `<article class="xf-post" data-xf-post-id="${escAttr(item.id)}" tabindex="0" role="button" aria-label="打开 ${escAttr(name)} 的内容">
          <header class="xf-post-head">
            ${avatarHtml(name, item.source_id || item.id)}
            <div class="xf-post-meta">
              <span class="xf-post-author">${esc(name)}</span>${platformBadge(item.platform)}${showHandle}
              ${when ? `<time datetime="${escAttr(item.published_at)}" title="${escAttr(full)}">${esc(when)}</time>` : ''}
            </div>
            <span class="xf-post-open" aria-hidden="true">↗</span>
          </header>
          ${title}
          ${showText ? `<p class="xf-post-text">${linkify(item.text)}</p>` : ''}
          ${renderMedia(item)}
        </article>`;
      }).join('');
      nodes.feed.innerHTML = `${notice}<div class="xf-posts">${posts}</div>`;
    }

    function render() {
      syncFilter();
      renderHeader();
      renderSide();
      renderFeed();
    }

    function saveNow() {
      if (!endpoint || !state.dirty) return;
      state.dirty = false;
      const ids = new Set(state.sources.map((source) => source.id));
      const payload = {
        version: 3,
        sources: state.sources.map((source) => ({
          platform: source.platform,
          key: source.key,
          label: source.remoteLabel || '',
          alias: source.alias,
          note: source.note,
          enabled: source.enabled !== false,
        })),
        items: state.items.filter((item) => ids.has(item.source_id)).slice(0, MAX_SAVED_ITEMS).map((item) => ({
          id: item.id,
          platform: item.platform,
          source_id: item.source_id,
          source_key: item.source_key,
          source_label: item.source_label,
          author: item.author,
          author_handle: item.author_handle,
          title: item.title,
          text: item.text.slice(0, 1000),
          url: item.url,
          published_at: item.published_at,
          media: item.media,
        })),
        updated_at: state.lastFetch || '',
      };
      ctx.api(endpoint, 'PUT', {data: payload}).then(() => {
        state.saveError = false;
      }).catch(() => {
        state.dirty = true;
        state.saveError = true;
        render();
      });
    }

    function scheduleSave() {
      if (!endpoint) return;
      state.dirty = true;
      window.clearTimeout(state.saveTimer);
      state.saveTimer = window.setTimeout(saveNow, 400);
    }

    function setSources(next) {
      const seen = new Set();
      state.sources = [];
      for (const row of Array.isArray(next) ? next : []) {
        const source = normalizeSource(row);
        if (!source || seen.has(source.id)) continue;
        seen.add(source.id);
        state.sources.push(source);
      }
    }

    async function refresh(force = false) {
      const enabled = enabledSources();
      if (!enabled.length) {
        state.items = [];
        state.stats.clear();
        state.error = '';
        render();
        return;
      }
      if (state.loading) {
        state.queuedRefresh = true;
        return;
      }
      state.loading = true;
      state.queuedRefresh = false;
      state.error = '';
      render();
      try {
        const result = await ctx.api('/api/x-feed/feed', 'POST', {
          sources: enabled.map((source) => ({platform: source.platform, key: source.key})),
          force,
        });
        if (state.disposed) return;
        const current = new Set(enabledSources().map((source) => source.id));
        state.items = normalizeItems(result?.items).filter((item) => current.has(item.source_id));
        state.stats.clear();
        for (const row of Array.isArray(result?.sources) ? result.sources : []) {
          const id = String(row?.id || '').trim();
          if (!id || !current.has(id)) continue;
          const source = sourceFor(id);
          if (source && row.label) source.remoteLabel = String(row.label).slice(0, 120);
          state.stats.set(id, { ok: row.ok !== false, count: Number(row.count) || 0 });
        }
        const invalid = Array.isArray(result?.errors) ? result.errors.filter((row) => row && row.error) : [];
        if (invalid.length && !state.items.length) state.error = invalid[0].error;
        const failed = [...state.stats.values()].filter((row) => row.ok === false);
        if (failed.length && failed.length === enabledSources().length && !state.items.length) {
          state.error = '暂时无法读取这些来源，稍后再试。';
        }
        state.lastFetch = result?.fetched_at || new Date().toISOString();
        scheduleSave();
      } catch (err) {
        if (!state.disposed) {
          state.error = '读取失败，请检查网络后再试。';
          notify('灵感源读取失败', 'error');
        }
      } finally {
        if (!state.disposed) {
          state.loading = false;
          if (state.queuedRefresh && enabledSources().length) {
            state.queuedRefresh = false;
            refresh(true);
          } else {
            render();
          }
        }
      }
    }

    async function loadSaved() {
      if (!endpoint) {
        state.loaded = true;
        render();
        return;
      }
      try {
        const result = await ctx.api(endpoint);
        const saved = result?.data && typeof result.data === 'object' ? result.data : null;
        if (saved) {
          if (Array.isArray(saved.sources)) setSources(saved.sources);
          state.items = normalizeItems(saved.items);
          state.stats.clear();
          for (const item of state.items) {
            const id = item.source_id;
            const stat = state.stats.get(id) || {ok: true, count: 0};
            stat.count += 1;
            state.stats.set(id, stat);
          }
          state.lastFetch = typeof saved.updated_at === 'string' ? saved.updated_at : '';
        }
      } catch (_) {
        // A fresh module has no saved data; the live fetch below is still useful.
      }
      state.loaded = true;
      render();
      if (enabledSources().length) refresh(false);
    }


    function closeDialog(dialog) {
      if (dialog?.open) dialog.close();
    }

    function makeDialog(className) {
      const dialog = document.createElement('dialog');
      dialog.className = `xf-dialog ${className}`;
      document.body.appendChild(dialog);
      openDialogs.add(dialog);
      dialog.addEventListener('close', () => {
        openDialogs.delete(dialog);
        dialog.remove();
      });
      return dialog;
    }

    async function copyText(text) {
      try {
        await navigator.clipboard.writeText(String(text || ''));
        notify('链接已复制');
      } catch (_) {
        notify('复制失败，请手动选择链接', 'error');
      }
    }

    function openLinkDialog(url) {
      let parsed;
      try {
        parsed = new URL(url);
      } catch (_) {
        notify('链接地址无效', 'error');
        return;
      }
      if (!['http:', 'https:'].includes(parsed.protocol)) return;
      const dialog = makeDialog('xf-link-dialog');
      const shell = (body) => `<div class="xf-dialog-shell">
        <header class="xf-dialog-head">
          <div><span class="xf-dialog-kicker">站内阅读</span><h2 data-xf-link-title>${esc(parsed.hostname)}</h2></div>
          <button class="xf-dialog-close" type="button" data-xf-close aria-label="关闭">×</button>
        </header>
        ${body}
        <footer class="xf-dialog-foot">
          <button class="xf-btn xf-btn-ghost" type="button" data-xf-copy>复制链接</button>
          <button class="xf-btn xf-btn-primary" type="button" data-xf-open>在浏览器打开 ↗</button>
        </footer>
      </div>`;
      const draw = (body) => {
        dialog.innerHTML = shell(body);
        dialog.querySelector('[data-xf-close]').addEventListener('click', () => closeDialog(dialog));
        dialog.querySelector('[data-xf-copy]').addEventListener('click', () => copyText(parsed.href));
        dialog.querySelector('[data-xf-open]').addEventListener('click', () => window.open(parsed.href, '_blank', 'noopener,noreferrer'));
      };
      draw(`<div class="xf-link-body"><p class="xf-link-url">${esc(parsed.href)}</p><p class="xf-link-loading">正在站内读取…</p></div>`);
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(dialog); });
      dialog.showModal();

      const previewBody = (payload) => {
        const paragraphs = Array.isArray(payload.paragraphs) ? payload.paragraphs : [];
        const image = payload.image
          ? `<img class="xf-link-image" src="/api/x-feed/image?url=${encodeURIComponent(payload.image)}" alt="" loading="lazy" referrerpolicy="no-referrer" />`
          : '';
        return `<div class="xf-link-body">
          <p class="xf-link-url">${esc(parsed.href)}</p>
          <article class="xf-link-preview">
            ${image}
            <p class="xf-link-site">${esc(payload.site || parsed.hostname)}</p>
            <h3 class="xf-link-title">${esc(payload.title || parsed.hostname)}</h3>
            ${payload.description ? `<p class="xf-link-desc">${esc(payload.description)}</p>` : ''}
            ${paragraphs.length ? `<div class="xf-link-copy">${paragraphs.map((row) => `<p>${esc(row)}</p>`).join('')}</div>` : ''}
          </article>
        </div>`;
      };

      fetch('/api/x-feed/link', {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: parsed.href }),
      })
        .then(async (response) => {
          let payload = {};
          try { payload = await response.json(); } catch (_) { /* ignore */ }
          if (!response.ok) throw new Error(payload.error || `读取失败（${response.status}）`);
          if (!dialog.open) return;
          draw(previewBody(payload));
        })
        .catch((error) => {
          if (!dialog.open) return;
          draw(`<div class="xf-link-body">
            <p class="xf-link-url">${esc(parsed.href)}</p>
            <p class="xf-link-error">${esc(error.message || '站内读取失败。')}</p>
            <p class="xf-link-hint">有些站点禁止抓取，可以复制链接，或在浏览器里打开。</p>
          </div>`);
        });
    }

    function openVideo(item) {
      const video = videoInfo(item);
      if (!video) {
        openReader(item);
        return;
      }
      const source = sourceForItem(item);
      const name = source ? displayName(source) : (item.author || item.source_label || fallbackLabel({ platform: item.platform, key: item.source_key }));
      const title = item.title || item.text || name;
      const dialog = makeDialog('xf-video-dialog');
      const player = video.kind === 'iframe'
        ? `<div class="xf-video-frame"><iframe src="${escAttr(video.src)}" title="${escAttr(title)}" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
           <p class="xf-video-note">播放器由 ${esc(video.label)} 提供；如果画面空白，点下方在原平台打开。</p>`
        : video.kind === 'video'
          ? `<video class="xf-video-player" src="${escAttr(video.src)}" controls autoplay playsinline></video>`
          : `<div class="xf-video-fallback"><p>这个视频不支持内嵌播放。</p><button class="xf-btn xf-btn-primary" type="button" data-xf-open>在原帖打开视频 ↗</button></div>`;
      dialog.innerHTML = `<div class="xf-dialog-shell">
        <header class="xf-dialog-head">
          <div><span class="xf-dialog-kicker">站内播放</span><h2>${esc(name)}</h2><p class="xf-video-title">${esc(title)}</p></div>
          <button class="xf-dialog-close" type="button" data-xf-close aria-label="关闭">×</button>
        </header>
        <div class="xf-video-body">${player}</div>
        <footer class="xf-dialog-foot">
          <button class="xf-btn xf-btn-ghost" type="button" data-xf-copy>复制链接</button>
          <button class="xf-btn xf-btn-primary" type="button" data-xf-open>在原平台查看 ↗</button>
        </footer>
      </div>`;
      dialog.querySelector('[data-xf-close]').addEventListener('click', () => closeDialog(dialog));
      dialog.querySelector('[data-xf-copy]').addEventListener('click', () => copyText(item.url));
      dialog.querySelectorAll('[data-xf-open]').forEach((button) => {
        button.addEventListener('click', () => window.open(item.url, '_blank', 'noopener,noreferrer'));
      });
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(dialog); });
      dialog.showModal();
    }

    function openLightbox(item, startUrl) {
      const images = item.media.filter((row) => row.type === 'image').map((row) => row.url);
      if (!images.length) return;
      let index = Math.max(0, images.indexOf(startUrl));
      const dialog = makeDialog('xf-lightbox-dialog');
      dialog.innerHTML = `<div class="xf-lightbox">
        <header class="xf-lightbox-head">
          <span class="xf-lightbox-count" data-xf-lb-count></span>
          <button class="xf-lightbox-close" type="button" data-xf-close aria-label="关闭">×</button>
        </header>
        <div class="xf-lightbox-stage">
          <button class="xf-lightbox-nav is-prev" type="button" data-xf-prev aria-label="上一张">‹</button>
          <img data-xf-lb-image alt="配图" referrerpolicy="no-referrer" />
          <button class="xf-lightbox-nav is-next" type="button" data-xf-next aria-label="下一张">›</button>
        </div>
        <footer class="xf-lightbox-foot">
          <button class="xf-btn xf-btn-ghost" type="button" data-xf-open>在原平台查看 ↗</button>
        </footer>
      </div>`;
      const image = dialog.querySelector('[data-xf-lb-image]');
      const count = dialog.querySelector('[data-xf-lb-count]');
      const prev = dialog.querySelector('[data-xf-prev]');
      const next = dialog.querySelector('[data-xf-next]');
      const paint = () => {
        const url = images[index];
        image.src = `/api/x-feed/image?url=${encodeURIComponent(url)}`;
        count.textContent = `${index + 1} / ${images.length}`;
        prev.disabled = images.length < 2;
        next.disabled = images.length < 2;
      };
      const move = (delta) => {
        index = (index + delta + images.length) % images.length;
        paint();
      };
      dialog.querySelector('[data-xf-close]').addEventListener('click', () => closeDialog(dialog));
      prev.addEventListener('click', () => move(-1));
      next.addEventListener('click', () => move(1));
      dialog.querySelector('[data-xf-open]').addEventListener('click', () => window.open(item.url, '_blank', 'noopener,noreferrer'));
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(dialog); });
      dialog.addEventListener('keydown', (event) => {
        if (event.key === 'ArrowLeft') move(-1);
        if (event.key === 'ArrowRight') move(1);
      });
      paint();
      dialog.showModal();
    }

    function openReader(item) {
      const source = sourceForItem(item);
      const name = source ? displayName(source) : (item.author || item.source_label || fallbackLabel({platform: item.platform, key: item.source_key}));
      const keyLabel = fallbackLabel(source || {platform: item.platform, key: item.source_key});
      const images = item.media.filter((row) => row.type === 'image').map((row) => row.url);
      const video = videoInfo(item);
      const when = fullTime(item.published_at);
      const dialog = makeDialog('xf-reader-dialog');
      dialog.innerHTML = `<div class="xf-dialog-shell">
        <header class="xf-dialog-head xf-reader-head">
          <div class="xf-reader-author">
            ${avatarHtml(name, item.source_id || item.id)}
            <div><strong>${esc(name)}</strong><small>${platformBadge(item.platform)} ${esc(keyLabel)}${when ? ` · ${esc(when)}` : ''}</small></div>
          </div>
          <button class="xf-dialog-close" type="button" data-xf-close aria-label="关闭">×</button>
        </header>
        <div class="xf-reader-body">
          ${item.title && item.title !== item.text ? `<h3 class="xf-reader-title">${esc(item.title)}</h3>` : ''}
          <p class="xf-reader-text">${linkify(item.text)}</p>
          ${images.length ? `<div class="xf-reader-media${images.length > 1 ? ' is-grid' : ''}">${images.map((url, i) => `<button type="button" class="xf-reader-image" data-xf-reader-image="${i}" aria-label="查看第 ${i + 1} 张图片"><img src="/api/x-feed/image?url=${encodeURIComponent(url)}" alt="配图" referrerpolicy="no-referrer" /></button>`).join('')}</div>` : ''}
          ${video ? `<button class="xf-reader-video" type="button" data-xf-video="${escAttr(item.id)}"><span aria-hidden="true">▶</span> ${video.kind === 'external' ? '打开视频' : '在工作台播放视频'}<small>${esc(video.label)}</small></button>` : ''}
        </div>
        <footer class="xf-dialog-foot">
          <button class="xf-btn xf-btn-ghost" type="button" data-xf-copy>复制链接</button>
          <button class="xf-btn xf-btn-primary" type="button" data-xf-open>在原平台查看 ↗</button>
        </footer>
      </div>`;
      dialog.querySelector('[data-xf-close]').addEventListener('click', () => closeDialog(dialog));
      dialog.querySelector('[data-xf-copy]').addEventListener('click', () => copyText(item.url));
      dialog.querySelector('[data-xf-open]').addEventListener('click', () => window.open(item.url, '_blank', 'noopener,noreferrer'));
      dialog.querySelectorAll('[data-xf-reader-image]').forEach((button) => {
        button.addEventListener('click', () => openLightbox(item, images[Number(button.dataset.xfReaderImage)]));
      });
      dialog.querySelector('[data-xf-video]')?.addEventListener('click', () => {
        closeDialog(dialog);
        openVideo(item);
      });
      dialog.querySelectorAll('[data-xf-link]').forEach((link) => {
        link.addEventListener('click', (event) => {
          event.preventDefault();
          event.stopPropagation();
          openLinkDialog(link.dataset.xfLink);
        });
      });
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(dialog); });
      dialog.showModal();
    }

    function openSettings() {
      const draft = state.sources.map((source) => ({ ...source }));
      const dialog = makeDialog('xf-settings-dialog');
      const options = Object.entries(PLATFORMS).map(([value, meta]) => `<option value="${value}">${escAttr(meta.label)}</option>`).join('');
      dialog.innerHTML = `<div class="xf-dialog-shell">
        <header class="xf-dialog-head">
          <div><span class="xf-dialog-kicker">来源管理</span><h2>管理灵感来源</h2><p>支持 X、RSS、YouTube、B站、GitHub、Telegram、Instagram。名字和备注只保存在工作台。</p></div>
          <button class="xf-dialog-close" type="button" data-xf-close aria-label="关闭">×</button>
        </header>
        <div class="xf-settings-body">
          <form class="xf-settings-add" data-xf-settings-add autocomplete="off">
            <select class="xf-select" data-xf-platform aria-label="来源平台">
              <option value="auto">自动识别</option>${options}
            </select>
            <input class="xf-input" data-xf-settings-input type="text" maxlength="500" placeholder="粘贴链接，或选择平台后输入账号" aria-label="添加来源" />
            <button class="xf-btn xf-btn-primary" type="submit">添加</button>
          </form>
          <p class="xf-add-hint" data-xf-add-hint>粘贴网址会自动识别平台；只输入账号时请选择平台。</p>
          <p class="xf-form-error" data-xf-settings-error hidden></p>
          <div class="xf-settings-list" data-xf-settings-list></div>
        </div>
        <footer class="xf-dialog-foot">
          <span class="xf-dialog-note">支持排序、备注、隐藏和删除；保存后生效。</span>
          <button class="xf-btn xf-btn-ghost" type="button" data-xf-cancel>取消</button>
          <button class="xf-btn xf-btn-primary" type="button" data-xf-save>保存</button>
        </footer>
      </div>`;
      const list = dialog.querySelector('[data-xf-settings-list]');
      const input = dialog.querySelector('[data-xf-settings-input]');
      const platformSelect = dialog.querySelector('[data-xf-platform]');
      const hint = dialog.querySelector('[data-xf-add-hint]');
      const form = dialog.querySelector('[data-xf-settings-add]');
      const error = dialog.querySelector('[data-xf-settings-error]');
      const setError = (message) => {
        error.textContent = message || '';
        error.hidden = !message;
      };
      const collect = () => {
        for (const row of list.querySelectorAll('[data-row-index]')) {
          const index = Number(row.dataset.rowIndex);
          const source = draft[index];
          if (!source) continue;
          source.alias = String(row.querySelector('[data-field="alias"]')?.value || '').trim().slice(0, 40);
          source.note = String(row.querySelector('[data-field="note"]')?.value || '').trim().slice(0, 200);
          source.enabled = Boolean(row.querySelector('[data-field="enabled"]')?.checked);
        }
      };
      const syncHint = () => {
        const platform = platformSelect.value;
        const meta = PLATFORMS[platform];
        hint.textContent = meta ? `${meta.hint}。` : '粘贴网址会自动识别平台；只输入账号时请选择平台。';
        input.placeholder = meta?.placeholder || '粘贴链接，或选择平台后输入账号';
      };
      const renderList = () => {
        if (!draft.length) {
          list.innerHTML = '<div class="xf-settings-empty">还没有添加任何来源，先在上方添加一个。</div>';
          return;
        }
        list.innerHTML = draft.map((source, index) => {
          const stat = sourceStat(source);
          const count = stat?.ok ? Number(stat.count) || 0 : 0;
          const stateLabel = source.enabled === false ? '已隐藏' : (stat?.ok === false ? '读取失败' : `${count} 条`);
          const name = displayName(source);
          const key = fallbackLabel(source);
          return `<div class="xf-manage-row" data-row-index="${index}">
            ${avatarHtml(name, source.id)}
            ${platformBadge(source.platform)}
            <div class="xf-manage-fields">
              <div class="xf-manage-top"><strong>${esc(name)}</strong><span class="xf-manage-key">${esc(key)}</span><span class="xf-manage-state${source.enabled === false ? ' is-off' : ''}">${esc(stateLabel)}</span></div>
              <input class="xf-input" data-field="alias" type="text" maxlength="40" value="${escAttr(source.alias || '')}" placeholder="自定义名字（可选）" aria-label="${escAttr(name)} 的自定义名字" />
              <input class="xf-input" data-field="note" type="text" maxlength="200" value="${escAttr(source.note || '')}" placeholder="备注（可选，仅自己可见）" aria-label="${escAttr(name)} 的备注" />
            </div>
            <div class="xf-manage-actions">
              <label class="xf-switch"><input type="checkbox" data-field="enabled" ${source.enabled !== false ? 'checked' : ''} /> <span>显示</span></label>
              <button class="xf-icon-btn xf-manage-btn" type="button" data-xf-move="up" aria-label="上移" ${index === 0 ? 'disabled' : ''}>↑</button>
              <button class="xf-icon-btn xf-manage-btn" type="button" data-xf-move="down" aria-label="下移" ${index === draft.length - 1 ? 'disabled' : ''}>↓</button>
              <button class="xf-manage-delete" type="button" data-xf-delete aria-label="删除 ${escAttr(name)}">删除</button>
            </div>
          </div>`;
        }).join('');
      };
      const close = () => closeDialog(dialog);
      dialog.querySelector('[data-xf-close]').addEventListener('click', close);
      dialog.querySelector('[data-xf-cancel]').addEventListener('click', close);
      dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
      platformSelect.addEventListener('change', syncHint);
      list.addEventListener('change', (event) => {
        if (!event.target.matches('[data-field="enabled"]')) return;
        collect();
        renderList();
      });
      list.addEventListener('click', (event) => {
        const move = event.target.closest('[data-xf-move]');
        const remove = event.target.closest('[data-xf-delete]');
        if (!move && !remove) return;
        collect();
        const row = event.target.closest('[data-row-index]');
        const index = Number(row?.dataset.rowIndex);
        if (!Number.isInteger(index) || !draft[index]) return;
        if (remove) {
          draft.splice(index, 1);
        } else {
          const target = move.dataset.xfMove === 'up' ? index - 1 : index + 1;
          if (target >= 0 && target < draft.length) {
            [draft[index], draft[target]] = [draft[target], draft[index]];
          }
        }
        renderList();
      });
      form.addEventListener('submit', (event) => {
        event.preventDefault();
        const raw = input.value.trim();
        const platform = platformSelect.value;
        const source = parseSourceValue(raw, platform);
        if (!source) {
          const meta = PLATFORMS[platform];
          setError(meta ? `这不是有效的 ${meta.label} 地址或账号。` : '无法识别这个地址，请选择具体的来源平台。');
          input.focus();
          return;
        }
        if (draft.some((row) => row.id === source.id)) {
          setError(`${displayName({...source, remoteLabel: ''})} 已经添加过了。`);
          return;
        }
        if (draft.length >= MAX_SOURCES) {
          setError(`一次最多添加 ${MAX_SOURCES} 个来源。`);
          return;
        }
        setError('');
        draft.push({...source, alias: '', note: '', enabled: true, remoteLabel: ''});
        input.value = '';
        renderList();
        input.focus();
      });
      dialog.querySelector('[data-xf-save]').addEventListener('click', () => {
        collect();
        const previousEnabled = new Set(enabledSources().map((source) => source.id));
        const next = draft.map((source) => ({ ...source }));
        const nextEnabled = new Set(next.filter((source) => source.enabled !== false).map((source) => source.id));
        state.sources = next;
        const ids = new Set(next.map((source) => source.id));
        state.items = state.items.filter((item) => ids.has(item.source_id));
        for (const key of [...state.stats.keys()]) if (!ids.has(key)) state.stats.delete(key);
        if (state.filter !== 'all' && !ids.has(state.filter)) state.filter = 'all';
        scheduleSave();
        saveNow();
        close();
        render();
        const changed = previousEnabled.size !== nextEnabled.size || [...previousEnabled].some((id) => !nextEnabled.has(id));
        if (changed) refresh(true);
        notify('来源设置已保存');
      });
      syncHint();
      renderList();
      dialog.showModal();
      input.focus();
    }

    function onCardClick(event) {
      if (event.target.closest('[data-xf-manage]')) {
        openSettings();
        return;
      }
      if (event.target.closest('[data-xf-refresh]')) {
        refresh(true);
        return;
      }
      if (event.target.closest('[data-xf-retry]')) {
        refresh(true);
        return;
      }
      if (event.target.closest('[data-xf-filter="all"]')) {
        state.filter = 'all';
        render();
        return;
      }
      const filter = event.target.closest('[data-xf-filter-source]');
      if (filter) {
        state.filter = filter.dataset.xfFilterSource;
        render();
        return;
      }
      const link = event.target.closest('[data-xf-link]');
      if (link) {
        event.preventDefault();
        event.stopPropagation();
        openLinkDialog(link.dataset.xfLink);
        return;
      }
      const video = event.target.closest('[data-xf-video]');
      if (video) {
        const item = state.items.find((row) => row.id === video.dataset.xfVideo);
        if (item) openVideo(item);
        return;
      }
      const image = event.target.closest('[data-xf-image]');
      if (image) {
        const item = state.items.find((row) => row.id === image.dataset.xfPostId);
        if (item) openLightbox(item, image.dataset.xfImage);
        return;
      }
      const post = event.target.closest('[data-xf-post-id]');
      if (post) {
        const item = state.items.find((row) => row.id === post.dataset.xfPostId);
        if (item) openReader(item);
      }
    }

    function onCardKeydown(event) {
      if (!['Enter', ' '].includes(event.key)) return;
      const post = event.target.closest('[data-xf-post-id]');
      if (!post || event.target !== post) return;
      event.preventDefault();
      const item = state.items.find((row) => row.id === post.dataset.xfPostId);
      if (item) openReader(item);
    }

    const onVisibility = () => {
      if (document.visibilityState === 'visible' && enabledSources().length && state.lastFetch) {
        const age = Date.now() - Date.parse(state.lastFetch);
        if (!Number.isFinite(age) || age > REFRESH_MS) refresh(false);
      }
    };
    const onOnline = () => {
      if (enabledSources().length) refresh(false);
    };

    root.addEventListener('click', onCardClick);
    root.addEventListener('keydown', onCardKeydown);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    autoTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && enabledSources().length) refresh(false);
    }, REFRESH_MS);

    render();
    loadSaved();

    return () => {
      state.disposed = true;
      window.clearTimeout(state.saveTimer);
      window.clearInterval(autoTimer);
      for (const dialog of [...openDialogs]) if (dialog.open) dialog.close();
      if (state.dirty) saveNow();
      root.removeEventListener('click', onCardClick);
      root.removeEventListener('keydown', onCardKeydown);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  },
};
