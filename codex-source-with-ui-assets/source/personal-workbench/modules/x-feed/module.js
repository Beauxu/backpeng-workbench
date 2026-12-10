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
        </div>
      </header>
      <form class="xf-add" data-xf-form autocomplete="off">
        <input class="xf-input" data-xf-input type="text" inputmode="url" maxlength="240" placeholder="粘贴 X 主页链接，如 https://x.com/OpenAI" aria-label="X 博主主页链接或用户名" />
        <button class="xf-add-btn" type="submit">添加</button>
      </form>
      <p class="xf-form-error" data-xf-form-error hidden></p>
      <div class="xf-sources" data-xf-sources></div>
      <div class="xf-feed" data-xf-feed aria-live="polite"></div>
      <footer class="xf-foot">
        <span data-xf-status>正在加载关注列表…</span>
        <span>公开内容 · RSSHub</span>
      </footer>`;
    return article;
  },

  mount(root, ctx) {
    const form = root.querySelector('[data-xf-form]');
    const input = root.querySelector('[data-xf-input]');
    const formError = root.querySelector('[data-xf-form-error]');
    const sourcesNode = root.querySelector('[data-xf-sources]');
    const feedNode = root.querySelector('[data-xf-feed]');
    const countNode = root.querySelector('[data-xf-count]');
    const statusNode = root.querySelector('[data-xf-status]');
    const refreshButton = root.querySelector('[data-xf-refresh]');
    if (!form || !input || !sourcesNode || !feedNode || !refreshButton) return;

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

    function setFormError(message) {
      if (!formError) return;
      formError.textContent = message || '';
      formError.hidden = !message;
    }

    function renderSources() {
      if (!state.sources.length) {
        sourcesNode.innerHTML = '';
        return;
      }
      sourcesNode.innerHTML = state.sources.map((source) => {
        const handle = source.handle;
        const key = handle.toLowerCase();
        const stat = state.stats.get(key);
        const failed = stat && stat.ok === false;
        const count = stat && stat.ok ? `${Number(stat.count) || 0} 条` : failed ? '读取失败' : state.loading ? '读取中…' : '';
        return `<span class="xf-source${failed ? ' is-error' : ''}" data-xf-source="${esc(key)}">
          <a class="xf-source-link" href="https://x.com/${encodeURIComponent(handle)}" target="_blank" rel="noopener noreferrer" title="打开 @${esc(handle)} 的主页">@${esc(handle)}</a>
          ${count ? `<span class="xf-source-count">${esc(count)}</span>` : ''}
          <button class="xf-source-remove" type="button" data-xf-remove="${esc(handle)}" aria-label="取消关注 @${esc(handle)}" title="取消关注 @${esc(handle)}">×</button>
        </span>`;
      }).join('');
    }

    function renderMedia(item) {
      const images = item.media.filter((row) => row.type === 'image').slice(0, 2);
      const hasVideo = item.media.some((row) => row.type === 'video');
      const imageHtml = images.length
        ? `<div class="xf-media${images.length > 1 ? ' is-grid' : ''}">${images.map((row) => `<a class="xf-media-link" href="${esc(row.url)}" target="_blank" rel="noopener noreferrer"><img src="${esc(`/api/x-feed/image?url=${encodeURIComponent(row.url)}`)}" alt="推文图片" loading="lazy" referrerpolicy="no-referrer" /></a>`).join('')}</div>`
        : '';
      const videoHtml = hasVideo
        ? `<a class="xf-video-link" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer">▶ 含视频，在 X 查看</a>`
        : '';
      return `${imageHtml}${videoHtml}`;
    }

    function renderFeed() {
      if (!state.sources.length) {
        feedNode.innerHTML = `<div class="xf-empty">
          <div class="xf-empty-icon" aria-hidden="true">✦</div>
          <strong>先添加你想关注的博主</strong>
          <p>把 X 主页链接粘贴到上面，添加后会读取最近几条原创推文。</p>
        </div>`;
        return;
      }
      if (!state.loaded && state.loading && !state.items.length) {
        feedNode.innerHTML = `<div class="xf-empty"><div class="xf-loading">正在读取推文…</div></div>`;
        return;
      }
      const failed = state.sources.filter((source) => state.stats.get(source.handle.toLowerCase())?.ok === false);
      const notice = state.error
        ? `<div class="xf-alert"><span>${esc(state.error)}</span><button type="button" class="xf-retry" data-xf-retry>重试</button></div>`
        : failed.length
          ? `<div class="xf-note">${failed.map((source) => `@${esc(source.handle)}`).join('、')} 暂时读取失败，稍后会重试。</div>`
          : '';
      if (!state.items.length) {
        feedNode.innerHTML = `${notice}<div class="xf-empty">
          <div class="xf-empty-icon" aria-hidden="true">◌</div>
          <strong>${state.loading ? '正在读取推文…' : '还没有读到原创推文'}</strong>
          <p>${state.loading ? '稍等片刻，正在从公开主页读取。' : '博主近期可能没有原创推文，或公开主页暂时不可用，稍后再刷新。'}</p>
        </div>`;
        return;
      }
      const posts = state.items.slice(0, MAX_CACHED_ITEMS).map((item) => {
        const when = relativeTime(item.published_at);
        const full = fullTime(item.published_at);
        return `<article class="xf-post" data-xf-post="${esc(item.id)}">
          <header class="xf-post-head">
            <a class="xf-avatar" href="https://x.com/${encodeURIComponent(item.handle)}" target="_blank" rel="noopener noreferrer" aria-label="打开 @${esc(item.handle)} 的主页">${esc(item.handle.slice(0, 1).toUpperCase())}</a>
            <div class="xf-post-meta">
              <a class="xf-post-author" href="https://x.com/${encodeURIComponent(item.handle)}" target="_blank" rel="noopener noreferrer">@${esc(item.handle)}</a>
              ${when ? `<time datetime="${esc(item.published_at)}" title="${esc(full)}">${esc(when)}</time>` : ''}
            </div>
            <a class="xf-post-open" href="${esc(item.url)}" target="_blank" rel="noopener noreferrer" aria-label="在 X 打开这条推文" title="在 X 打开">↗</a>
          </header>
          <p class="xf-post-text">${esc(item.text)}</p>
          ${renderMedia(item)}
        </article>`;
      }).join('');
      feedNode.innerHTML = `${notice}<div class="xf-posts">${posts}</div>`;
    }

    function render() {
      countNode.textContent = state.sources.length ? `${state.sources.length} 位` : '未关注';
      refreshButton.classList.toggle('is-spinning', state.loading);
      refreshButton.disabled = state.loading || !state.sources.length;
      if (state.loading) statusNode.textContent = state.items.length ? '正在更新…' : '正在读取推文…';
      else if (state.error) statusNode.textContent = '读取失败';
      else if (state.lastFetch) statusNode.textContent = `更新于 ${relativeTime(state.lastFetch) || '刚刚'}${state.saveError ? ' · 保存失败' : ''}`;
      else if (state.sources.length) statusNode.textContent = '等待读取…';
      else statusNode.textContent = '添加博主后自动读取';
      renderSources();
      renderFeed();
    }

    function saveNow() {
      if (!endpoint || !state.dirty) return;
      state.dirty = false;
      const payload = {
        version: 1,
        sources: state.sources.map((source) => ({handle: source.handle})),
        items: state.items.slice(0, MAX_CACHED_ITEMS).map((item) => ({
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
      for (const row of next) {
        const handle = parseHandle(row?.handle ?? row);
        if (!handle || seen.has(handle.toLowerCase())) continue;
        seen.add(handle.toLowerCase());
        state.sources.push({handle});
      }
    }

    async function refresh(force = false) {
      if (!state.sources.length) {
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
          sources: state.sources.map((source) => source.handle),
          force,
        });
        if (state.disposed) return;
        const current = new Set(state.sources.map((source) => source.handle.toLowerCase()));
        state.items = normalizeItems(result?.items).filter((item) => current.has(item.handle.toLowerCase()));
        state.stats.clear();
        for (const row of Array.isArray(result?.sources) ? result.sources : []) {
          const handle = parseHandle(row?.handle);
          if (!handle) continue;
          const key = handle.toLowerCase();
          if (!current.has(key)) continue;
          state.stats.set(key, {
            ok: row.ok !== false,
            count: Number(row.count) || 0,
          });
        }
        const invalid = Array.isArray(result?.errors) ? result.errors.filter((row) => row && row.error) : [];
        if (invalid.length && !state.items.length) state.error = invalid[0].error;
        const failed = [...state.stats.values()].filter((row) => row.ok === false);
        if (failed.length && failed.length === state.sources.length && !state.items.length) {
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
          if (state.queuedRefresh && state.sources.length) {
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
          state.lastFetch = typeof saved.updated_at === 'string' ? saved.updated_at : '';
        }
      } catch (_) {
        // A fresh module has no saved data; the live fetch below is still useful.
      }
      state.loaded = true;
      render();
      if (state.sources.length) refresh(false);
    }

    function addSource(raw) {
      const handle = parseHandle(raw);
      if (!handle) {
        setFormError('请粘贴 X 主页链接，或输入 @用户名。');
        input.focus();
        return;
      }
      if (state.sources.some((source) => source.handle.toLowerCase() === handle.toLowerCase())) {
        setFormError(`@${handle} 已经在关注列表里。`);
        return;
      }
      if (state.sources.length >= MAX_SOURCES) {
        setFormError(`一次最多关注 ${MAX_SOURCES} 位博主。`);
        return;
      }
      setFormError('');
      state.sources.push({handle});
      state.error = '';
      input.value = '';
      scheduleSave();
      render();
      refresh(false);
      notify(`已添加 @${handle}`);
    }

    function removeSource(handle) {
      const target = String(handle || '').toLowerCase();
      const source = state.sources.find((row) => row.handle.toLowerCase() === target);
      if (!source) return;
      state.sources = state.sources.filter((row) => row.handle.toLowerCase() !== target);
      state.items = state.items.filter((item) => item.handle.toLowerCase() !== target);
      state.stats.delete(target);
      if (!state.sources.length) {
        state.error = '';
        state.lastFetch = '';
      }
      scheduleSave();
      render();
      notify(`已取消关注 @${source.handle}`);
    }

    const onSubmit = (event) => {
      event.preventDefault();
      addSource(input.value);
    };
    const onSourceClick = (event) => {
      const button = event.target.closest('[data-xf-remove]');
      if (!button || !sourcesNode.contains(button)) return;
      removeSource(button.dataset.xfRemove);
    };
    const onFeedClick = (event) => {
      if (event.target.closest('[data-xf-retry]')) refresh(true);
    };
    const onInput = () => setFormError('');
    const onRefresh = () => refresh(true);
    const onVisibility = () => {
      if (document.visibilityState === 'visible' && state.sources.length && state.lastFetch) {
        const age = Date.now() - Date.parse(state.lastFetch);
        if (!Number.isFinite(age) || age > REFRESH_MS) refresh(false);
      }
    };
    const onOnline = () => {
      if (state.sources.length) refresh(false);
    };

    form.addEventListener('submit', onSubmit);
    input.addEventListener('input', onInput);
    sourcesNode.addEventListener('click', onSourceClick);
    feedNode.addEventListener('click', onFeedClick);
    refreshButton.addEventListener('click', onRefresh);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('online', onOnline);
    autoTimer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && state.sources.length) refresh(false);
    }, REFRESH_MS);

    render();
    loadSaved();

    return () => {
      state.disposed = true;
      window.clearTimeout(state.saveTimer);
      window.clearInterval(autoTimer);
      if (state.dirty) saveNow();
      form.removeEventListener('submit', onSubmit);
      input.removeEventListener('input', onInput);
      sourcesNode.removeEventListener('click', onSourceClick);
      feedNode.removeEventListener('click', onFeedClick);
      refreshButton.removeEventListener('click', onRefresh);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('online', onOnline);
    };
  },
};
