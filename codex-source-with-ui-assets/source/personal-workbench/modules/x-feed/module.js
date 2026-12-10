const REFRESH_MS = 5 * 60 * 1000;
const MAX_SOURCES = 30;
const MAX_CACHED_ITEMS = 80;
const RESERVED = new Set([
  'about', 'account', 'compose', 'download', 'explore', 'home', 'i',
  'intent', 'login', 'logout', 'messages', 'notifications', 'privacy',
  'search', 'settings', 'share', 'signup', 'tos', 'hashtag', 'help',
]);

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

function safeTweetUrl(value, handle) {
  try {
    const url = new URL(String(value || ''));
    if (url.protocol !== 'https:') throw new Error('bad protocol');
    if (!['x.com', 'twitter.com'].includes(url.hostname.toLowerCase())) throw new Error('bad host');
    return url.toString();
  } catch (_) {
    return `https://x.com/${encodeURIComponent(handle)}`;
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
    try {
      const url = new URL(String(row.url || ''));
      if (url.protocol !== 'https:') continue;
      const host = url.hostname.toLowerCase();
      if (host !== 'twimg.com' && !host.endsWith('.twimg.com')) continue;
      const href = url.toString();
      if (seen.has(href)) continue;
      seen.add(href);
      out.push({type, url: href});
      if (out.length >= 4) break;
    } catch (_) {
      // Ignore malformed media URLs supplied by a third-party feed.
    }
  }
  return out;
}

function normalizeItems(rows) {
  if (!Array.isArray(rows)) return [];
  const out = [];
  const seen = new Set();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const handle = parseHandle(row.handle);
    const text = String(row.text ?? '').trim();
    if (!handle || !text) continue;
    const id = String(row.id ?? '').trim() || `${handle}:${text.slice(0, 40)}`;
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({
      id: id.slice(0, 180),
      handle,
      text: text.slice(0, 4000),
      url: safeTweetUrl(row.url, handle),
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
  const handle = parseHandle(row?.handle ?? row);
  if (!handle) return null;
  return {
    handle,
    alias: String(row?.alias ?? '').trim().slice(0, 40),
    note: String(row?.note ?? '').trim().slice(0, 200),
    enabled: row?.enabled !== false,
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
          <p class="module-card-sub">关注 X 上的教育博主 · 只读最新原创推文</p>
        </div>
        <div class="xf-head-actions">
          <span class="xf-count" data-xf-count>未关注</span>
          <button class="xf-icon-btn" type="button" data-xf-refresh aria-label="刷新推文" title="刷新推文">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/></svg>
          </button>
          <button class="xf-icon-btn" type="button" data-xf-manage aria-label="管理关注" title="管理关注">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 15.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z"/><path d="M19.4 15a1.7 1.7 0 0 0 .34 1.88l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06A1.7 1.7 0 0 0 15 19.4a1.7 1.7 0 0 0-1 .6 1.7 1.7 0 0 0-.4 1.1V21a2 2 0 1 1-4 0v-.09A1.7 1.7 0 0 0 8.6 19.4a1.7 1.7 0 0 0-1.88.34l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.7 1.7 0 0 0 4.6 15a1.7 1.7 0 0 0-.6-1 1.7 1.7 0 0 0-1.1-.4H3a2 2 0 1 1 0-4h.09A1.7 1.7 0 0 0 4.6 8.6a1.7 1.7 0 0 0-.34-1.88l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.7 1.7 0 0 0 9 4.6a1.7 1.7 0 0 0 1-.6 1.7 1.7 0 0 0 .4-1.1V3a2 2 0 1 1 4 0v.09A1.7 1.7 0 0 0 15 4.6a1.7 1.7 0 0 0 1.88-.34l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.7 1.7 0 0 0 19.4 9c.14.36.35.7.6 1 .3.3.7.45 1.1.4H21a2 2 0 1 1 0 4h-.09a1.7 1.7 0 0 0-1.51.6Z"/></svg>
          </button>
        </div>
      </header>
      <div class="xf-body">
        <aside class="xf-side" aria-label="关注的博主">
          <div class="xf-side-head">
            <span>关注</span>
            <button class="xf-side-manage" type="button" data-xf-manage>管理</button>
          </div>
          <div class="xf-side-scroll">
            <button class="xf-side-all is-active" type="button" data-xf-filter="all">
              <span>全部</span><span class="xf-side-count" data-xf-all-count>0</span>
            </button>
            <div class="xf-side-list" data-xf-side-list></div>
            <button class="xf-side-add" type="button" data-xf-manage>＋ 添加博主</button>
          </div>
        </aside>
        <section class="xf-main" aria-label="聚合推文">
          <div class="xf-main-head">
            <div class="xf-main-copy">
              <strong data-xf-view-title>全部动态</strong>
              <span data-xf-view-sub>按时间倒序</span>
            </div>
            <span class="xf-main-count" data-xf-main-count></span>
          </div>
          <div class="xf-feed" data-xf-feed aria-live="polite"></div>
        </section>
      </div>
      <footer class="xf-foot">
        <span data-xf-status>正在加载关注列表…</span>
        <span>公开内容 · RSSHub</span>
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

    function sourceFor(handle) {
      const key = String(handle || '').toLowerCase();
      return state.sources.find((source) => source.handle.toLowerCase() === key) || null;
    }

    function enabledSources() {
      return state.sources.filter((source) => source.enabled !== false);
    }

    function displayName(source) {
      return source?.alias || (source ? `@${source.handle}` : '博主');
    }

    function toneFor(handle) {
      let total = 0;
      for (const char of String(handle || '')) total = (total * 31 + char.charCodeAt(0)) % 9973;
      return total % 6;
    }

    function avatarHtml(handle, extra = '') {
      return `<span class="xf-avatar xf-tone-${toneFor(handle)} ${extra}" aria-hidden="true">${esc(String(handle || '?').slice(0, 1).toUpperCase())}</span>`;
    }

    function sourceStat(source) {
      return state.stats.get(source.handle.toLowerCase());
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
        nodes.sideList.innerHTML = '<span class="xf-side-empty">还没有关注博主</span>';
        return;
      }
      nodes.sideList.innerHTML = enabled.map((source) => {
        const stat = sourceStat(source);
        const failed = stat && stat.ok === false;
        const count = stat && stat.ok ? Number(stat.count) || 0 : null;
        const active = state.filter === source.handle;
        const sub = source.alias ? `@${source.handle}` : (source.note || (failed ? '读取失败' : ''));
        return `<button class="xf-side-item${active ? ' is-active' : ''}${failed ? ' is-error' : ''}" type="button" data-xf-filter-source="${esc(source.handle)}" title="${esc(source.note || `@${source.handle}`)}">
          ${avatarHtml(source.handle)}
          <span class="xf-side-copy"><strong>${esc(displayName(source))}</strong><small>${esc(sub || (count === null ? '等待读取' : `${count} 条`))}</small></span>
          ${count === null ? '' : `<span class="xf-side-count">${esc(failed ? '!' : String(count))}</span>`}
        </button>`;
      }).join('');
    }

    function renderHeader() {
      const enabled = enabledSources();
      nodes.count.textContent = enabled.length ? `${enabled.length} 位` : '未关注';
      nodes.refresh.disabled = state.loading || !enabled.length;
      nodes.refresh.classList.toggle('is-spinning', state.loading);
      if (state.filter === 'all') {
        nodes.viewTitle.textContent = '全部动态';
        nodes.viewSub.textContent = enabled.length ? `${enabled.length} 位博主的聚合时间线` : '按时间倒序';
      } else {
        const source = sourceFor(state.filter);
        nodes.viewTitle.textContent = source ? displayName(source) : '全部动态';
        nodes.viewSub.textContent = source ? `@${source.handle}${source.note ? ` · ${source.note}` : ''}` : '按时间倒序';
      }
      if (state.loading) nodes.status.textContent = state.items.length ? '正在更新…' : '正在读取推文…';
      else if (state.error) nodes.status.textContent = '读取失败';
      else if (state.lastFetch) nodes.status.textContent = `更新于 ${relativeTime(state.lastFetch) || '刚刚'}${state.saveError ? ' · 保存失败' : ''}`;
      else if (enabled.length) nodes.status.textContent = '等待读取…';
      else nodes.status.textContent = '添加博主后自动读取';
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

    function renderMedia(item) {
      const images = item.media.filter((row) => row.type === 'image').slice(0, 2);
      const hasVideo = item.media.some((row) => row.type === 'video');
      const imageHtml = images.length
        ? `<div class="xf-media${images.length > 1 ? ' is-grid' : ''}">${images.map((row) => `<button class="xf-media-link" type="button" data-xf-image="${esc(row.url)}" data-xf-post-id="${esc(item.id)}" aria-label="查看推文图片"><img src="${esc(`/api/x-feed/image?url=${encodeURIComponent(row.url)}`)}" alt="推文图片" loading="lazy" referrerpolicy="no-referrer" /></button>`).join('')}</div>`
        : '';
      const videoHtml = hasVideo
        ? `<span class="xf-video-link">▶ 含视频，打开详情查看</span>`
        : '';
      return `${imageHtml}${videoHtml}`;
    }

    function renderFeed() {
      const enabled = enabledSources();
      const focus = state.filter === 'all' ? null : sourceFor(state.filter);
      const visibleSources = focus ? [focus] : enabled;
      const handles = new Set(visibleSources.map((source) => source.handle.toLowerCase()));
      const items = state.items.filter((item) => handles.has(item.handle.toLowerCase()));
      nodes.mainCount.textContent = items.length ? `${items.length} 条` : '';

      if (!state.sources.length) {
        nodes.feed.innerHTML = `<div class="xf-empty xf-empty-action">
          <div class="xf-empty-icon" aria-hidden="true">✦</div>
          <strong>先添加你想关注的博主</strong>
          <p>把 X 主页链接粘贴到管理页，添加后会读取最近几条原创推文。</p>
          <button class="xf-empty-btn" type="button" data-xf-manage>添加博主</button>
        </div>`;
        return;
      }
      if (!enabled.length) {
        nodes.feed.innerHTML = `<div class="xf-empty xf-empty-action">
          <div class="xf-empty-icon" aria-hidden="true">◌</div>
          <strong>所有博主都已隐藏</strong>
          <p>在管理页重新打开显示，就能继续看到聚合推文。</p>
          <button class="xf-empty-btn" type="button" data-xf-manage>打开管理</button>
        </div>`;
        return;
      }
      if (!state.loaded && state.loading && !items.length) {
        nodes.feed.innerHTML = `<div class="xf-empty"><div class="xf-loading">正在读取推文…</div></div>`;
        return;
      }
      const failed = visibleSources.filter((source) => sourceStat(source)?.ok === false);
      const notice = state.error
        ? `<div class="xf-alert"><span>${esc(state.error)}</span><button type="button" class="xf-retry" data-xf-retry>重试</button></div>`
        : failed.length
          ? `<div class="xf-note">${failed.map((source) => `@${esc(source.handle)}`).join('、')} 暂时读取失败，稍后会重试。</div>`
          : '';
      if (!items.length) {
        const title = focus ? `@${esc(focus.handle)} 还没有读到推文` : (state.loading ? '正在读取推文…' : '还没有读到原创推文');
        const copy = focus ? '这位博主近期可能没有原创推文，或公开主页暂时不可用。' : '博主近期可能没有原创推文，或公开主页暂时不可用，稍后再刷新。';
        nodes.feed.innerHTML = `${notice}<div class="xf-empty">
          <div class="xf-empty-icon" aria-hidden="true">◌</div>
          <strong>${title}</strong><p>${copy}</p>
        </div>`;
        return;
      }
      const posts = items.slice(0, MAX_CACHED_ITEMS).map((item) => {
        const source = sourceFor(item.handle);
        const when = relativeTime(item.published_at);
        const full = fullTime(item.published_at);
        const name = source ? displayName(source) : `@${item.handle}`;
        const showHandle = source?.alias ? `<span class="xf-post-handle">@${esc(item.handle)}</span>` : '';
        return `<article class="xf-post" data-xf-post-id="${esc(item.id)}" tabindex="0" role="button" aria-label="打开 ${esc(name)} 的推文">
          <header class="xf-post-head">
            ${avatarHtml(item.handle)}
            <div class="xf-post-meta">
              <span class="xf-post-author">${esc(name)}</span>${showHandle}
              ${when ? `<time datetime="${esc(item.published_at)}" title="${esc(full)}">${esc(when)}</time>` : ''}
            </div>
            <span class="xf-post-open" aria-hidden="true">↗</span>
          </header>
          <p class="xf-post-text">${esc(item.text)}</p>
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
      const handles = new Set(state.sources.map((source) => source.handle.toLowerCase()));
      const payload = {
        version: 2,
        sources: state.sources.map((source) => ({
          handle: source.handle,
          alias: source.alias,
          note: source.note,
          enabled: source.enabled !== false,
        })),
        items: state.items.filter((item) => handles.has(item.handle.toLowerCase())).slice(0, MAX_CACHED_ITEMS).map((item) => ({
          id: item.id,
          handle: item.handle,
          text: item.text.slice(0, 2000),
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
        if (!source || seen.has(source.handle.toLowerCase())) continue;
        seen.add(source.handle.toLowerCase());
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
          sources: enabled.map((source) => source.handle),
          force,
        });
        if (state.disposed) return;
        const current = new Set(enabledSources().map((source) => source.handle.toLowerCase()));
        state.items = normalizeItems(result?.items).filter((item) => current.has(item.handle.toLowerCase()));
        state.stats.clear();
        for (const row of Array.isArray(result?.sources) ? result.sources : []) {
          const handle = parseHandle(row?.handle);
          if (!handle) continue;
          const key = handle.toLowerCase();
          if (!current.has(key)) continue;
          state.stats.set(key, { ok: row.ok !== false, count: Number(row.count) || 0 });
        }
        const invalid = Array.isArray(result?.errors) ? result.errors.filter((row) => row && row.error) : [];
        if (invalid.length && !state.items.length) state.error = invalid[0].error;
        const failed = [...state.stats.values()].filter((row) => row.ok === false);
        if (failed.length && failed.length === enabledSources().length && !state.items.length) {
          state.error = '暂时无法读取这些博主的主页，稍后再试。';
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
            const key = item.handle.toLowerCase();
            const stat = state.stats.get(key) || {ok: true, count: 0};
            stat.count += 1;
            state.stats.set(key, stat);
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
      dialog.innerHTML = `<div class="xf-dialog-shell">
        <header class="xf-dialog-head">
          <div><span class="xf-dialog-kicker">站内链接中转</span><h2>${esc(parsed.hostname)}</h2></div>
          <button class="xf-dialog-close" type="button" data-xf-close aria-label="关闭">×</button>
        </header>
        <div class="xf-link-body">
          <p class="xf-link-url">${esc(parsed.href)}</p>
          <p class="xf-link-hint">先在工作台内确认这个链接。完整网页可能禁止站内嵌入，需要时再在浏览器打开。</p>
        </div>
        <footer class="xf-dialog-foot">
          <button class="xf-btn xf-btn-ghost" type="button" data-xf-copy>复制链接</button>
          <button class="xf-btn xf-btn-primary" type="button" data-xf-open>在浏览器打开 ↗</button>
        </footer>
      </div>`;
      dialog.querySelector('[data-xf-close]').addEventListener('click', () => closeDialog(dialog));
      dialog.querySelector('[data-xf-copy]').addEventListener('click', () => copyText(parsed.href));
      dialog.querySelector('[data-xf-open]').addEventListener('click', () => window.open(parsed.href, '_blank', 'noopener,noreferrer'));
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
          <img data-xf-lb-image alt="推文图片" referrerpolicy="no-referrer" />
          <button class="xf-lightbox-nav is-next" type="button" data-xf-next aria-label="下一张">›</button>
        </div>
        <footer class="xf-lightbox-foot">
          <button class="xf-btn xf-btn-ghost" type="button" data-xf-open>在 X 查看 ↗</button>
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
      const source = sourceFor(item.handle);
      const name = source ? displayName(source) : `@${item.handle}`;
      const images = item.media.filter((row) => row.type === 'image').map((row) => row.url);
      const hasVideo = item.media.some((row) => row.type === 'video');
      const when = fullTime(item.published_at);
      const dialog = makeDialog('xf-reader-dialog');
      dialog.innerHTML = `<div class="xf-dialog-shell">
        <header class="xf-dialog-head xf-reader-head">
          <div class="xf-reader-author">
            ${avatarHtml(item.handle)}
            <div><strong>${esc(name)}</strong><small>@${esc(item.handle)}${when ? ` · ${esc(when)}` : ''}</small></div>
          </div>
          <button class="xf-dialog-close" type="button" data-xf-close aria-label="关闭">×</button>
        </header>
        <div class="xf-reader-body">
          <p class="xf-reader-text">${linkify(item.text)}</p>
          ${images.length ? `<div class="xf-reader-media${images.length > 1 ? ' is-grid' : ''}">${images.map((url, i) => `<button type="button" class="xf-reader-image" data-xf-reader-image="${i}" aria-label="查看第 ${i + 1} 张图片"><img src="/api/x-feed/image?url=${encodeURIComponent(url)}" alt="推文图片" referrerpolicy="no-referrer" /></button>`).join('')}</div>` : ''}
          ${hasVideo ? '<p class="xf-reader-video">这条推文包含视频，视频请在原帖查看。</p>' : ''}
        </div>
        <footer class="xf-dialog-foot">
          <button class="xf-btn xf-btn-ghost" type="button" data-xf-copy>复制链接</button>
          <button class="xf-btn xf-btn-primary" type="button" data-xf-open>在 X 查看 ↗</button>
        </footer>
      </div>`;
      dialog.querySelector('[data-xf-close]').addEventListener('click', () => closeDialog(dialog));
      dialog.querySelector('[data-xf-copy]').addEventListener('click', () => copyText(item.url));
      dialog.querySelector('[data-xf-open]').addEventListener('click', () => window.open(item.url, '_blank', 'noopener,noreferrer'));
      dialog.querySelectorAll('[data-xf-reader-image]').forEach((button) => {
        button.addEventListener('click', () => openLightbox(item, images[Number(button.dataset.xfReaderImage)]));
      });
      dialog.querySelectorAll('[data-xf-link]').forEach((link) => {
        link.addEventListener('click', (event) => {
          event.preventDefault();
          openLinkDialog(link.dataset.xfLink);
        });
      });
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(dialog); });
      dialog.showModal();
    }

    function openSettings() {
      const draft = state.sources.map((source) => ({ ...source }));
      const dialog = makeDialog('xf-settings-dialog');
      dialog.innerHTML = `<div class="xf-dialog-shell">
        <header class="xf-dialog-head">
          <div><span class="xf-dialog-kicker">关注管理</span><h2>管理博主</h2><p>自定义名字和备注只保存在工作台，不会发给 X。</p></div>
          <button class="xf-dialog-close" type="button" data-xf-close aria-label="关闭">×</button>
        </header>
        <div class="xf-settings-body">
          <form class="xf-settings-add" data-xf-settings-add autocomplete="off">
            <input class="xf-input" data-xf-settings-input type="text" maxlength="240" placeholder="粘贴 X 主页链接或 @用户名" aria-label="添加博主" />
            <button class="xf-btn xf-btn-primary" type="submit">添加</button>
          </form>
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
      const renderList = () => {
        if (!draft.length) {
          list.innerHTML = '<div class="xf-settings-empty">还没有关注任何博主，先在上方添加一个。</div>';
          return;
        }
        list.innerHTML = draft.map((source, index) => {
          const stat = sourceStat(source);
          const count = stat?.ok ? Number(stat.count) || 0 : 0;
          const stateLabel = source.enabled === false ? '已隐藏' : (stat?.ok === false ? '读取失败' : `${count} 条`);
          return `<div class="xf-manage-row" data-row-index="${index}">
            ${avatarHtml(source.handle)}
            <div class="xf-manage-fields">
              <div class="xf-manage-top"><strong>@${esc(source.handle)}</strong><span class="xf-manage-state${source.enabled === false ? ' is-off' : ''}">${esc(stateLabel)}</span></div>
              <input class="xf-input" data-field="alias" type="text" maxlength="40" value="${esc(source.alias || '')}" placeholder="自定义名字（可选）" aria-label="@${esc(source.handle)} 的自定义名字" />
              <input class="xf-input" data-field="note" type="text" maxlength="200" value="${esc(source.note || '')}" placeholder="备注（可选，仅自己可见）" aria-label="@${esc(source.handle)} 的备注" />
            </div>
            <div class="xf-manage-actions">
              <label class="xf-switch"><input type="checkbox" data-field="enabled" ${source.enabled !== false ? 'checked' : ''} /> <span>显示</span></label>
              <button class="xf-icon-btn xf-manage-btn" type="button" data-xf-move="up" aria-label="上移" ${index === 0 ? 'disabled' : ''}>↑</button>
              <button class="xf-icon-btn xf-manage-btn" type="button" data-xf-move="down" aria-label="下移" ${index === draft.length - 1 ? 'disabled' : ''}>↓</button>
              <button class="xf-manage-delete" type="button" data-xf-delete aria-label="删除 @${esc(source.handle)}">删除</button>
            </div>
          </div>`;
        }).join('');
      };
      const close = () => closeDialog(dialog);
      dialog.querySelector('[data-xf-close]').addEventListener('click', close);
      dialog.querySelector('[data-xf-cancel]').addEventListener('click', close);
      dialog.addEventListener('click', (event) => { if (event.target === dialog) close(); });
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
        const handle = parseHandle(input.value);
        if (!handle) {
          setError('请粘贴 X 主页链接，或输入 @用户名。');
          input.focus();
          return;
        }
        if (draft.some((source) => source.handle.toLowerCase() === handle.toLowerCase())) {
          setError(`@${handle} 已经在关注列表里。`);
          return;
        }
        if (draft.length >= MAX_SOURCES) {
          setError(`一次最多关注 ${MAX_SOURCES} 位博主。`);
          return;
        }
        setError('');
        draft.push({ handle, alias: '', note: '', enabled: true });
        input.value = '';
        renderList();
        input.focus();
      });
      dialog.querySelector('[data-xf-save]').addEventListener('click', () => {
        collect();
        const previousEnabled = new Set(enabledSources().map((source) => source.handle.toLowerCase()));
        const next = draft.map((source) => ({ ...source }));
        const nextEnabled = new Set(next.filter((source) => source.enabled !== false).map((source) => source.handle.toLowerCase()));
        state.sources = next;
        const handles = new Set(next.map((source) => source.handle.toLowerCase()));
        state.items = state.items.filter((item) => handles.has(item.handle.toLowerCase()));
        for (const key of [...state.stats.keys()]) if (!handles.has(key)) state.stats.delete(key);
        if (state.filter !== 'all' && !handles.has(state.filter.toLowerCase())) state.filter = 'all';
        scheduleSave();
        saveNow();
        close();
        render();
        const changed = previousEnabled.size !== nextEnabled.size || [...previousEnabled].some((handle) => !nextEnabled.has(handle));
        if (changed) refresh(true);
        notify('关注设置已保存');
      });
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
