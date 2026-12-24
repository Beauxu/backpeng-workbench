// 视频：订阅式资源站 + 搜索 + 站内播放（hls.js）+ 最近观看。
const API = '/api/plugins/video/v1';
const HLS_SRC = '/modules/video/hls.min.js';

const hlsState = { loaded: false, promise: null };
const artState = { loaded: false, promise: null, css: false };

// 苹果CMS 常见「网页播放页」线路（如 index.html）无法站内播放，只有媒体直链才行
const PLAYABLE_URL_RE = /\.(m3u8|mp4|flv|mkv|webm)(?:[?#]|$)/i;
function isPlayableUrl(url) {
  const text = String(url || '').trim();
  if (!text) return false;
  if (PLAYABLE_URL_RE.test(text)) return true;
  return /[?&](?:format|type)=(?:m3u8|mp4)\b/i.test(text);
}
function lineIsPlayable(line) {
  return Boolean(line && (line.episodes || []).some((ep) => isPlayableUrl(ep.url)));
}
const isM3u8Url = (url) => /\.m3u8(?:[?#]|$)/i.test(String(url || ''));

function playbackErrorMessage(data, kind = '视频') {
  const detail = data && data.details ? String(data.details) : '';
  const type = data && data.type ? String(data.type) : '';
  if (type === 'networkError' || detail.includes('LoadError') || detail.includes('LoadTimeOut')) {
    return `${kind}加载失败：线路无响应或已失效，请切换线路或换一个试试。`;
  }
  if (type === 'mediaError') return `${kind}播放出错：解码失败，请切换线路试试。`;
  return `${kind}播放出错${detail ? `：${detail}` : ''}`;
}

function loadArtCss() {
  if (artState.css || document.querySelector('link[data-vd-artplayer-css]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/modules/video/artplayer.css';
  link.dataset.vdArtplayerCss = '1';
  document.head.appendChild(link);
  artState.css = true;
}

function loadArtplayer() {
  loadArtCss();
  if (window.Artplayer) return Promise.resolve(window.Artplayer);
  if (artState.promise) return artState.promise;
  artState.promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = '/modules/video/artplayer.js';
    script.async = true;
    script.onload = () => {
      artState.loaded = true;
      resolve(window.Artplayer || null);
    };
    script.onerror = () => {
      artState.promise = null;
      reject(new Error('播放器脚本加载失败'));
    };
    document.head.appendChild(script);
  });
  return artState.promise;
}

function loadHls() {
  if (window.Hls) return Promise.resolve(window.Hls);
  if (hlsState.promise) return hlsState.promise;
  hlsState.promise = new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = HLS_SRC;
    script.async = true;
    script.onload = () => {
      hlsState.loaded = true;
      resolve(window.Hls || null);
    };
    script.onerror = () => {
      hlsState.promise = null;
      reject(new Error('播放器脚本加载失败'));
    };
    document.head.appendChild(script);
  });
  return hlsState.promise;
}

function fmtDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function fmtTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

function progressPercent(progress, duration) {
  const p = Number(progress) || 0;
  const d = Number(duration) || 0;
  if (d <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((p / d) * 100)));
}

export default {
  id: 'video',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('div');
    root.className = 'vd-card';
    const identityId = Number(ctx.identity?.id || 0);
    if (!identityId) {
      root.innerHTML = '<div class="vd-empty"><strong>视频模块需要放在身份页</strong>请把这个模块添加到某个身份下再使用。</div>';
      return root;
    }

    root.innerHTML = `
      <div class="vd-shell">
        <header class="vd-header">
          <div class="vd-title-wrap">
            <span class="vd-title-icon">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="5" width="14" height="14" rx="2"/><path d="m22 8-6 4 6 4V8z"/></svg>
            </span>
            <div class="vd-title-copy">
              <h2 class="module-card-title">视频</h2>
              <p class="module-card-sub" data-vd-sub>订阅资源站，推荐 / 搜索 / 播放</p>
            </div>
          </div>
          <div class="vd-header-actions">
            <button class="vd-icon-btn" type="button" data-vd-sources title="来源管理" aria-label="来源管理">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6h16"/><path d="M4 12h16"/><path d="M4 18h10"/></svg>
            </button>
            <button class="vd-icon-btn" type="button" data-vd-refresh title="刷新" aria-label="刷新">
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 12a9 9 0 0 1 15.36-6.36L21 9"/><path d="M21 3v6h-6"/><path d="M21 12a9 9 0 0 1-15.36 6.36L3 15"/><path d="M9 21H3v-6"/></svg>
            </button>
          </div>
        </header>
        <div class="vd-tabs" role="tablist">
          <button type="button" class="vd-tab is-active" data-vd-tab="recommend" role="tab">推荐</button>
          <button type="button" class="vd-tab" data-vd-tab="live" role="tab">直播</button>
          <button type="button" class="vd-tab" data-vd-tab="search" role="tab">搜索</button>
          <button type="button" class="vd-tab" data-vd-tab="history" role="tab">最近观看</button>
        </div>
        <div class="vd-searchbar">
          <span class="vd-search-icon" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/></svg>
          </span>
          <input class="vd-search-input" type="search" data-vd-input placeholder="搜索影片、剧名或关键词…" autocomplete="off" aria-label="搜索视频" />
          <select class="vd-source-select" data-vd-source aria-label="搜索来源"></select>
          <button type="button" class="vd-search-btn" data-vd-search>搜索</button>
        </div>
        <div class="vd-class-row" data-vd-classes hidden></div>
        <div class="vd-body" data-vd-body></div>
        <div class="vd-status" data-vd-status></div>
      </div>`;
    return root;
  },

  mount(root, ctx) {
    const identityId = Number(ctx.identity?.id || 0);
    if (!identityId) return null;

    const state = {
      tab: 'recommend',
      sources: [],
      items: [],
      recommendItems: [],
      recommendPage: 1,
      recommendHasMore: false,
      recommendLoading: false,
      classes: [],
      classFilter: '',
      liveItems: [],
      liveGroups: [],
      liveGroup: '',
      livePage: 1,
      liveHasMore: false,
      liveLoading: false,
      liveQuery: '',
      liveSeq: 0,
      livePlaylist: 'https://iptv-org.github.io/iptv/index.m3u',
      art: null,
      recommendSeq: 0,
      history: [],
      loading: false,
      error: '',
      query: '',
      page: 1,
      hasMore: false,
      sourceFilter: '',
      searching: false,
      playing: null,
      hls: null,
      progressTimer: null,
      saveTimer: null,
      disposed: false,
      dialog: null,
      lastProgress: 0,
    };

    const esc = (value) => ctx.escape(value == null ? '' : String(value));
    const notify = (message, tone = 'info') => {
      if (typeof ctx.notify === 'function') ctx.notify(message, tone);
      else if (typeof ctx.toast === 'function') ctx.toast(message, tone === 'error');
    };


    const els = {
      body: root.querySelector('[data-vd-body]'),
      classes: root.querySelector('[data-vd-classes]'),
      status: root.querySelector('[data-vd-status]'),
      input: root.querySelector('[data-vd-input]'),
      sourceSelect: root.querySelector('[data-vd-source]'),
      sub: root.querySelector('[data-vd-sub]'),
    };

    function setStatus(message, isError = false) {
      els.status.textContent = message || '';
      els.status.classList.toggle('is-error', Boolean(isError));
      if (message) {
        clearTimeout(setStatus.timer);
        setStatus.timer = setTimeout(() => {
          if (!state.disposed) els.status.textContent = '';
        }, 4200);
      }
    }

    function call(path, method = 'GET', body) {
      return ctx.api(`${API}${path}`, method, body);
    }

    function qs(params = {}) {
      const search = new URLSearchParams();
      Object.entries(params).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
      });
      const text = search.toString();
      return text ? `?${text}` : '';
    }

    // ---------------------------------------------------------------- data
    async function loadSources() {
      try {
        const data = await call(`/sources${qs({ identity_id: identityId })}`);
        state.sources = data.items || [];
      } catch (error) {
        state.sources = [];
        setStatus(error.message || '读取来源失败', true);
      }
      renderSourceOptions();
      render();
      if (state.tab === 'recommend' && state.sources.length && !state.recommendItems.length && !state.recommendLoading) {
        doRecommend(1);
      }
    }

    function renderSourceOptions() {
      const options = ['<option value="">全部来源</option>'];
      state.sources.forEach((source) => {
        options.push(`<option value="${source.id}">${esc(source.name)}</option>`);
      });
      els.sourceSelect.innerHTML = options.join('');
      if (state.sourceFilter) els.sourceSelect.value = String(state.sourceFilter);
      if (!state.sources.length) els.sourceSelect.disabled = true;
      else els.sourceSelect.disabled = false;
    }

    async function doLive(page = 1) {
      const seq = ++state.liveSeq;
      state.liveLoading = true;
      state.livePage = page;
      render();
      try {
        const data = await call(`/live/channels${qs({
          identity_id: identityId,
          playlist: state.livePlaylist,
          group: state.liveGroup,
          q: state.liveQuery,
          pg: page,
        })}`);
        if (seq !== state.liveSeq) return;
        const incoming = data.items || [];
        state.liveItems = page === 1 ? incoming : state.liveItems.concat(incoming);
        state.liveHasMore = Boolean(data.has_more);
        if (data.groups && data.groups.length) state.liveGroups = data.groups;
      } catch (error) {
        if (page === 1) state.liveItems = [];
        setStatus(error.message || '读取直播频道失败', true);
      } finally {
        if (seq === state.liveSeq) {
          state.liveLoading = false;
          render();
        }
      }
    }

    async function doRecommend(page = 1) {
      if (!state.sources.length) { render(); return; }
      const seq = ++state.recommendSeq;
      state.recommendLoading = true;
      state.recommendPage = page;
      render();
      try {
        const data = await call(`/recommend${qs({
          identity_id: identityId,
          pg: page,
          source_id: state.sourceFilter,
          type_id: state.classFilter,
        })}`);
        if (seq !== state.recommendSeq) return;
        const incoming = data.items || [];
        state.recommendItems = page === 1 ? incoming : state.recommendItems.concat(incoming);
        state.recommendHasMore = Boolean(data.has_more);
        if (data.classes && data.classes.length) state.classes = data.classes;
        if (data.errors && data.errors.length) {
          setStatus(`部分来源失败：${data.errors.map((e) => e.source_name).join('、')}`, true);
        }
      } catch (error) {
        if (page === 1) state.recommendItems = [];
        setStatus(error.message || '读取推荐失败', true);
      } finally {
        if (seq === state.recommendSeq) {
          state.recommendLoading = false;
          render();
        }
      }
    }

    async function doSearch(page = 1) {
      const keyword = els.input.value.trim();
      if (!keyword && !state.sourceFilter) {
        setStatus('输入关键词再搜索，或先添加一个来源。');
        return;
      }
      state.query = keyword;
      state.page = page;
      state.searching = true;
      state.error = '';
      render();
      try {
        const data = await call(`/search${qs({
          identity_id: identityId,
          wd: keyword,
          pg: page,
          source_id: state.sourceFilter,
        })}`);
        if (page === 1) state.items = data.items || [];
        else state.items = state.items.concat(data.items || []);
        state.hasMore = Boolean(data.has_more);
        if (data.errors && data.errors.length) {
          setStatus(`部分来源失败：${data.errors.map((e) => e.source_name).join('、')}`, true);
        } else if (!state.items.length) {
          setStatus('没有找到相关影片。');
        }
      } catch (error) {
        if (page === 1) state.items = [];
        setStatus(error.message || '搜索失败', true);
      } finally {
        state.searching = false;
        render();
      }
    }

    async function loadHistory() {
      try {
        const data = await call(`/history${qs({ identity_id: identityId })}`);
        state.history = data.items || [];
      } catch (error) {
        state.history = [];
        setStatus(error.message || '读取观看记录失败', true);
      }
      render();
    }

    async function refreshAll() {
      await loadSources();
      if (state.tab === 'history') await loadHistory();
      else if (state.tab === 'recommend') await doRecommend(1);
      else if (state.tab === 'live') await doLive(1);
      else if (state.tab === 'search' && state.query) await doSearch(1);
    }

    // ---------------------------------------------------------------- render
    function cardHtml(item) {
      const pic = item.pic ? `<img class="vd-poster-img" src="${esc(item.pic)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : '';
      const tags = [item.type_name, item.year].filter(Boolean).map((t) => `<span class="vd-tag">${esc(t)}</span>`).join('');
      const score = item.score ? `<span class="vd-score">${esc(item.score)}</span>` : '';
      return `<button type="button" class="vd-card-item" data-vd-open="${esc(item.vod_id)}" data-vd-src="${item.source_id}">
        <span class="vd-poster">${pic}<span class="vd-poster-fallback">${esc((item.name || '?').slice(0, 1))}</span>
          ${item.remarks ? `<span class="vd-remarks">${esc(item.remarks)}</span>` : ''}
          ${score}
        </span>
        <span class="vd-card-name">${esc(item.name)}</span>
        <span class="vd-card-meta">${tags}<span class="vd-card-source">${esc(item.source_name)}</span></span>
      </button>`;
    }

    function historyHtml() {
      if (!state.history.length) {
        return `<div class="vd-empty">
          <strong>还没有观看记录</strong>
          <span>搜索一部影片开始播放，进度会自动记住。</span>
        </div>`;
      }
      return `<div class="vd-history-list">${state.history.map((item) => {
        const pct = progressPercent(item.progress_seconds, item.duration_seconds);
        const pic = item.vod_pic ? `<img class="vd-history-poster" src="${esc(item.vod_pic)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="vd-history-poster vd-history-poster-empty">${esc((item.vod_name || '?').slice(0, 1))}</span>`;
        return `<div class="vd-history-item">
          <button type="button" class="vd-history-main" data-vd-continue="${esc(item.vod_id)}" data-vd-src="${item.source_id}">
            ${pic}
            <span class="vd-history-copy">
              <span class="vd-history-name">${esc(item.vod_name || item.vod_id)}</span>
              <span class="vd-history-sub">${esc(item.line_name)} ${esc(item.episode_name)} · ${fmtTime(item.updated_at)}</span>
              <span class="vd-history-bar"><progress class="vd-history-progress" max="100" value="${pct}"></progress></span>
              <span class="vd-history-time">${fmtDuration(item.progress_seconds)}${item.duration_seconds ? ` / ${fmtDuration(item.duration_seconds)}` : ''}</span>
            </span>
          </button>
          <button type="button" class="vd-history-del" data-vd-remove-history="${esc(item.vod_id)}" data-vd-src="${item.source_id}" title="移除记录" aria-label="移除记录">×</button>
        </div>`;
      }).join('')}</div>`;
    }

    function classChipsHtml() {
      const tops = state.classes.filter((c) => !c.type_pid || String(c.type_pid) === '0');
      if (!tops.length) return '';
      const chips = [{ type_id: '', type_name: '全部' }, ...tops].map((c) => `<button type="button" class="vd-class-chip ${String(state.classFilter) === String(c.type_id) ? 'is-active' : ''}" data-vd-class="${esc(c.type_id)}">${esc(c.type_name)}</button>`).join('');
      return `<div class="vd-chip-row vd-class-chips">${chips}</div>`;
    }

    function liveChipsHtml() {
      const chips = [{ name: '', label: '全部', count: 0 }].concat(state.liveGroups.map((g) => ({ name: g.name, label: g.name, count: g.count })));
      const playlists = [
        { url: 'https://iptv-org.github.io/iptv/index.m3u', label: '全部频道' },
        { url: 'https://data.famelack.com/tv/categories/series.json', label: '剧集频道' },
      ];
      const pl = playlists.map((p) => `<button type="button" class="vd-class-chip ${state.livePlaylist === p.url ? 'is-active' : ''}" data-vd-live-playlist="${p.url}">${p.label}</button>`).join('');
      return `<div class="vd-chip-row vd-class-chips vd-live-playlists">${pl}</div>
        <div class="vd-chip-row vd-class-chips">${chips.map((g) => `<button type="button" class="vd-class-chip ${String(state.liveGroup) === String(g.name) ? 'is-active' : ''}" data-vd-live-group="${esc(g.name)}">${esc(g.label)}${g.count ? ` ${g.count}` : ''}</button>`).join('')}</div>`;
    }

    function renderLive() {
      if (state.liveLoading && !state.liveItems.length) {
        els.body.innerHTML = `<div class="vd-empty"><strong>正在加载直播频道…</strong></div>`;
        return;
      }
      if (!state.liveItems.length) {
        els.body.innerHTML = `<div class="vd-empty">
          <strong>暂无直播频道</strong>
          <span>直播列表来自 iptv-org 公开播放列表，稍后再试或换一个分类。</span>
        </div>`;
        return;
      }
      const rows = state.liveItems.map((ch) => {
        const label = ch.name_zh || ch.name;
        const logo = ch.logo ? `<img class="vd-live-logo" src="${esc(ch.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" />` : `<span class="vd-live-logo vd-live-logo-fallback">${esc((label || '?').slice(0, 1))}</span>`;
        const sub = [ch.group || '未分类', ch.name_zh && ch.name && ch.name_zh !== ch.name ? ch.name : ''].filter(Boolean).join(' · ');
        return `<button type="button" class="vd-live-item" data-vd-live-open="${esc(ch.id)}">
          ${logo}
          <span class="vd-live-copy">
            <span class="vd-live-name">${esc(label)}</span>
            <span class="vd-live-group">${esc(sub)}</span>
          </span>
        </button>`;
      }).join('');
      els.body.innerHTML = `<div class="vd-live-grid">${rows}</div>
        ${state.liveHasMore ? '<div class="vd-more"><button type="button" class="vd-more-btn" data-vd-more>加载更多</button></div>' : ''}`;
    }

    function render() {
      if (state.disposed) return;
      root.querySelectorAll('.vd-tab').forEach((tab) => {
        tab.classList.toggle('is-active', tab.dataset.vdTab === state.tab);
      });
      els.sub.textContent = state.sources.length
        ? `${state.sources.length} 个来源已连接`
        : '还没有来源，点右上角添加';
      const searchSource = root.querySelector('.vd-searchbar');
      searchSource.classList.toggle('is-hidden', !(state.tab === 'search' || state.tab === 'live'));
      const srcSel = root.querySelector('.vd-source-select');
      if (srcSel) srcSel.style.display = state.tab === 'live' ? 'none' : '';
      els.input.placeholder = state.tab === 'live' ? '搜索直播频道（中英文均可）…' : '搜索影片、剧名或关键词…';
      if (state.tab === 'live') {
        els.classes.hidden = !state.liveGroups.length;
        els.classes.innerHTML = els.classes.hidden ? '' : liveChipsHtml();
      } else {
        els.classes.hidden = !(state.tab === 'recommend' && state.sources.length && state.classes.length);
        els.classes.innerHTML = els.classes.hidden ? '' : classChipsHtml();
      }

      if (state.tab === 'history') {
        els.body.innerHTML = historyHtml();
        return;
      }

      if (state.tab === 'live') {
        renderLive();
        return;
      }

      if (!state.sources.length) {
        els.body.innerHTML = `<div class="vd-empty">
          <strong>先添加一个资源站</strong>
          <span>点击右上角来源管理，填入苹果CMS接口地址；也可以一键导入 TVBox 配置。</span>
          <button type="button" class="vd-empty-btn" data-vd-sources>打开来源管理</button>
        </div>`;
        return;
      }

      if (state.tab === 'recommend') {
        if (state.recommendLoading && !state.recommendItems.length) {
          els.body.innerHTML = `<div class="vd-empty"><strong>正在加载推荐…</strong></div>`;
          return;
        }
        if (!state.recommendItems.length) {
          els.body.innerHTML = `<div class="vd-empty">
            <strong>暂无推荐内容</strong>
            <span>资源站没有返回最新列表，换个来源或稍后再试。</span>
          </div>`;
          return;
        }
        els.body.innerHTML = `<div class="vd-grid">${state.recommendItems.map(cardHtml).join('')}</div>
          ${state.recommendHasMore ? '<div class="vd-more"><button type="button" class="vd-more-btn" data-vd-more>加载更多</button></div>' : ''}`;
        return;
      }

      if (state.searching) {
        els.body.innerHTML = `<div class="vd-empty"><strong>正在搜索…</strong></div>`;
        return;
      }

      if (!state.items.length) {
        els.body.innerHTML = `<div class="vd-empty">
          <strong>搜索想看的影片</strong>
          <span>在上方输入片名，回车或点搜索。</span>
        </div>`;
        return;
      }

      els.body.innerHTML = `<div class="vd-grid">${state.items.map(cardHtml).join('')}</div>
        ${state.hasMore ? '<div class="vd-more"><button type="button" class="vd-more-btn" data-vd-more>加载更多</button></div>' : ''}`;
    }

    // ---------------------------------------------------------------- player
    function teardownPlayer() {
      stopSaveTimer();
      if (state.art) {
        try { state.art.destroy(); } catch (_) {}
        state.art = null;
      }
      if (state.hls) {
        try { state.hls.destroy(); } catch (_) {}
        state.hls = null;
      }
    }

    function removeDialogEl(dialog) {
      if (!dialog) return;
      try { if (dialog.open) dialog.close(); } catch (_) {}
      if (dialog.isConnected) dialog.remove();
    }

    // 关闭单个弹窗（只清它自己的播放器状态），保证多开时不会互相「抢」state.dialog
    function closeDialog(dialog) {
      if (!dialog) return;
      if (state.dialog === dialog) {
        state.dialog = null;
        teardownPlayer();
      }
      removeDialogEl(dialog);
    }

    // 同一时刻只允许一个播放弹窗：开新的之前先清掉旧的（含残留孤立弹窗）
    function closeAllDialogs() {
      const active = state.dialog;
      state.dialog = null;
      teardownPlayer();
      removeDialogEl(active);
      document.querySelectorAll('dialog.vd-player-dialog').forEach(removeDialogEl);
    }

    function closePlayer() {
      closeAllDialogs();
    }

    function stopSaveTimer() {
      if (state.saveTimer) {
        clearInterval(state.saveTimer);
        state.saveTimer = null;
      }
    }

    async function saveProgress(force = false) {
      const video = state.dialog?.querySelector('video');
      const playing = state.playing;
      if (!video || !playing) return;
      const progress = Number(video.currentTime) || 0;
      const duration = Number(video.duration) || 0;
      if (!force && Math.abs(progress - state.lastProgress) < 3) return;
      state.lastProgress = progress;
      try {
        await call('/history', 'POST', {
          identity_id: identityId,
          source_id: playing.source_id,
          source_name: playing.source_name,
          vod_id: playing.vod_id,
          vod_name: playing.vod_name,
          vod_pic: playing.vod_pic,
          line_name: playing.line_name,
          line_index: playing.line_index,
          episode_name: playing.episode_name,
          episode_index: playing.episode_index,
          episode_url: playing.url,
          progress_seconds: progress,
          duration_seconds: duration,
        });
      } catch (_) {}
    }

    function openLivePlayer(channel) {
      detailSeq += 1;
      closeAllDialogs();
      const dialog = document.createElement('dialog');
      dialog.className = 'vd-dialog vd-player-dialog vd-live-dialog';
      document.body.appendChild(dialog);
      state.dialog = dialog;
      const logo = channel.logo ? `<img class="vd-live-logo" src="${esc(channel.logo)}" alt="" />` : '';
      const label = channel.name_zh || channel.name;
      dialog.innerHTML = `<div class="vd-dialog-shell vd-player-shell">
        <header class="vd-dialog-head">
          <div>
            <span class="vd-dialog-kicker">直播 · ${esc(channel.group || '未分类')}</span>
            <h2>${esc(label)}</h2>
          </div>
          <button class="vd-dialog-close" type="button" data-vd-close aria-label="关闭">×</button>
        </header>
        <div class="vd-player-body">
          <div class="vd-player-stage">
            <div class="vd-art" data-vd-stage></div>
            <div class="vd-player-msg" data-vd-msg hidden></div>
          </div>
          <div class="vd-player-side">
            <div class="vd-detail-meta">${logo}<span class="vd-tag">LIVE</span></div>
            <p class="vd-detail-desc">${esc(label)}${channel.name_zh && channel.name && channel.name_zh !== channel.name ? `（${esc(channel.name)}）` : ''} · 直播频道</p>
            <div class="vd-line-row"><span class="vd-sub-label">地址</span><code class="vd-live-url">${esc(channel.url)}</code></div>
          </div>
        </div>
      </div>`;
      const stage = dialog.querySelector('[data-vd-stage]');
      const msgEl = dialog.querySelector('[data-vd-msg]');
      const setDialogMsg = (text, isError = true) => {
        if (!msgEl) return;
        msgEl.textContent = text || '';
        msgEl.hidden = !text;
        msgEl.classList.toggle('is-error', Boolean(isError));
      };
      dialog.addEventListener('close', () => {
        const mine = state.dialog === dialog;
        if (mine) state.dialog = null;
        if (mine) teardownPlayer();
        dialog.remove();
      });
      dialog.querySelector('[data-vd-close]').addEventListener('click', (event) => {
        event.preventDefault();
        closeDialog(dialog);
      });
      dialog.addEventListener('click', (event) => { if (event.target === dialog) closeDialog(dialog); });

      const proxied = `${API}/live/proxy${qs({ url: channel.url })}`;
      loadArtplayer().then((Artplayer) => {
        if (!Artplayer || !dialog.isConnected || state.disposed) return;
        const art = new Artplayer({
          container: stage,
          url: proxied,
          type: 'm3u8',
          autoplay: true,
          isLive: true,
          volume: 0.8,
          theme: '#e5a93e',
          lang: 'zh-cn',
          pip: true,
          fullscreen: true,
          fullscreenWeb: true,
          hotkey: true,
          setting: true,
          customType: {
            m3u8(video, targetUrl) {
              loadHls().then((Hls) => {
                if (!Hls || !dialog.isConnected) return;
                if (state.hls) { try { state.hls.destroy(); } catch (_) {} state.hls = null; }
                if (Hls.isSupported()) {
                  const hls = new Hls({ enableWorker: false, lowLatencyMode: false });
                  state.hls = hls;
                  hls.loadSource(targetUrl);
                  hls.attachMedia(video);
                  hls.on(Hls.Events.ERROR, (event, data) => {
                    if (data && data.fatal) setDialogMsg(playbackErrorMessage(data, '直播'));
                  });
                } else {
                  video.src = targetUrl;
                }
              }).catch((error) => setDialogMsg(error.message || '播放器加载失败'));
            },
          },
        });
        state.art = art;
        art.on('ready', () => setDialogMsg(''));
      }).catch((error) => setDialogMsg(error.message || '播放器加载失败'));
      dialog.showModal();
    }

    function renderPlayer(detail, playingState) {
      closeAllDialogs();
      const dialog = document.createElement('dialog');
      dialog.className = 'vd-dialog vd-player-dialog';
      document.body.appendChild(dialog);
      state.dialog = dialog;
      const item = detail;
      const lines = item.lines || [];
      let lineIndex = playingState.line_index;
      let episodeIndex = playingState.episode_index;
      if (!lines[lineIndex]) lineIndex = 0;
      // 默认优先可站内播放的线路（跳过 index.html 之类网页播放页）
      if (lines.length && !lineIsPlayable(lines[lineIndex])) {
        const playableLine = lines.findIndex(lineIsPlayable);
        if (playableLine >= 0) { lineIndex = playableLine; episodeIndex = 0; }
      }
      if (lines[lineIndex] && !lines[lineIndex].episodes[episodeIndex]) episodeIndex = 0;

      const lineButtons = lines.map((line, idx) => `<button type="button" class="vd-line-btn ${idx === lineIndex ? 'is-active' : ''}${lineIsPlayable(line) ? '' : ' is-unplayable'}" data-vd-line="${idx}"${lineIsPlayable(line) ? '' : ' title="网页播放页，无法站内播放"'}>${esc(line.name)}</button>`).join('');
      const episodes = (lines[lineIndex]?.episodes || []).map((ep, idx) => `<button type="button" class="vd-ep-btn ${idx === episodeIndex ? 'is-active' : ''}" data-vd-ep="${idx}">${esc(ep.name)}</button>`).join('');

      dialog.innerHTML = `<div class="vd-dialog-shell vd-player-shell">
        <header class="vd-dialog-head">
          <div>
            <span class="vd-dialog-kicker">${esc(item.source_name || '')}</span>
            <h2>${esc(item.name || item.vod_name)}</h2>
          </div>
          <button class="vd-dialog-close" type="button" data-vd-close aria-label="关闭">×</button>
        </header>
        <div class="vd-player-body">
          <div class="vd-player-stage">
            <div class="vd-art" data-vd-stage></div>
            <div class="vd-player-msg" data-vd-msg hidden></div>
          </div>
          <div class="vd-player-side">
            <div class="vd-detail-meta">
              ${item.remarks ? `<span class="vd-tag">${esc(item.remarks)}</span>` : ''}
              ${item.year ? `<span class="vd-tag">${esc(item.year)}</span>` : ''}
              ${item.type_name ? `<span class="vd-tag">${esc(item.type_name)}</span>` : ''}
              ${item.area ? `<span class="vd-tag">${esc(item.area)}</span>` : ''}
            </div>
            <p class="vd-detail-desc">${esc(item.content || item.remarks || '')}</p>
            <div class="vd-line-row"><span class="vd-sub-label">线路</span><div class="vd-chip-row">${lineButtons}</div></div>
            <div class="vd-line-row"><span class="vd-sub-label">选集</span><div class="vd-chip-row vd-ep-row">${episodes}</div></div>
          </div>
        </div>
      </div>`;

      const stage = dialog.querySelector('[data-vd-stage]');
      const msgEl = dialog.querySelector('[data-vd-msg]');
      const setDialogMsg = (text, isError = true) => {
        if (!msgEl) return;
        msgEl.textContent = text || '';
        msgEl.hidden = !text;
        msgEl.classList.toggle('is-error', Boolean(isError));
      };
      const beforeUnload = () => saveProgress(true);
      window.addEventListener('beforeunload', beforeUnload);
      dialog.addEventListener('close', () => {
        const mine = state.dialog === dialog;
        if (mine) { state.dialog = null; teardownPlayer(); }
        window.removeEventListener('beforeunload', beforeUnload);
        dialog.remove();
      });
      dialog.querySelector('[data-vd-close]').addEventListener('click', (event) => {
        event.preventDefault();
        closeDialog(dialog);
      });
      dialog.addEventListener('click', (event) => {
        if (event.target === dialog) closeDialog(dialog);
      });

      const playEpisode = (lIdx, eIdx, resumeAt = 0) => {
        const line = lines[lIdx];
        const ep = line?.episodes?.[eIdx];
        if (!ep) return;
        lineIndex = lIdx;
        episodeIndex = eIdx;
        if (!isPlayableUrl(ep.url)) {
          stopSaveTimer();
          if (state.art) { try { state.art.destroy(); } catch (_) {} state.art = null; }
          if (state.hls) { try { state.hls.destroy(); } catch (_) {} state.hls = null; }
          stage.innerHTML = '';
          dialog.querySelectorAll('.vd-line-btn').forEach((btn) => btn.classList.toggle('is-active', Number(btn.dataset.vdLine) === lIdx));
          dialog.querySelectorAll('.vd-ep-btn').forEach((btn) => btn.classList.toggle('is-active', Number(btn.dataset.vdEp) === eIdx));
          setDialogMsg('该线路是网页播放页，无法站内播放，请切换其他线路。');
          return;
        }
        setDialogMsg('');
        state.playing = {
          source_id: playingState.source_id,
          source_name: playingState.source_name,
          vod_id: playingState.vod_id,
          vod_name: playingState.vod_name,
          vod_pic: playingState.vod_pic,
          line_name: line.name,
          line_index: lIdx,
          episode_name: ep.name,
          episode_index: eIdx,
          url: ep.url,
        };
        dialog.querySelectorAll('.vd-line-btn').forEach((btn) => btn.classList.toggle('is-active', Number(btn.dataset.vdLine) === lIdx));
        dialog.querySelectorAll('.vd-ep-btn').forEach((btn) => btn.classList.toggle('is-active', Number(btn.dataset.vdEp) === eIdx));
        state.lastProgress = resumeAt;
        stopSaveTimer();
        state.saveTimer = setInterval(() => saveProgress(false), 15000);
        saveProgress(true);
        // m3u8 走同源代理：很多资源站 CDN 不带 CORS 头，hls.js 直连会被浏览器拦
        const isHls = isM3u8Url(ep.url);
        const playUrl = isHls ? `${API}/play/proxy${qs({ url: ep.url })}` : ep.url;
        const wantType = isHls ? 'm3u8' : '';
        if (state.art && state.artType === wantType) {
          try { state.art.currentTime = 0; } catch (_) {}
          pendingResume = resumeAt > 0 ? resumeAt : 0;
          state.art.url = playUrl;
          try {
            const playing = state.art.play();
            if (playing && typeof playing.catch === 'function') playing.catch(() => {});
          } catch (_) {}
        } else {
          if (state.art) { try { state.art.destroy(); } catch (_) {} state.art = null; }
          if (state.hls) { try { state.hls.destroy(); } catch (_) {} state.hls = null; }
          stage.innerHTML = '';
          createArt(playUrl, resumeAt, wantType);
        }
      };

      let pendingResume = 0;

      function createArt(url, resumeAt, type = isM3u8Url(url) ? 'm3u8' : '') {
        pendingResume = resumeAt > 0 ? resumeAt : 0;
        const isM3u8 = type === 'm3u8';
        loadArtplayer().then((Artplayer) => {
          if (!Artplayer || !dialog.isConnected || state.disposed) return;
          const art = new Artplayer({
            container: stage,
            url,
            type: isM3u8 ? 'm3u8' : '',
            autoplay: true,
            volume: 0.8,
            theme: '#e5a93e',
            lang: 'zh-cn',
            pip: true,
            fullscreen: true,
            fullscreenWeb: true,
            hotkey: true,
            setting: true,
            playbackRate: true,
            aspectRatio: true,
            customType: {
              m3u8(video, targetUrl) {
                loadHls().then((Hls) => {
                  if (!Hls || !dialog.isConnected) return;
                  if (state.hls) { try { state.hls.destroy(); } catch (_) {} state.hls = null; }
                  if (Hls.isSupported()) {
                    const hls = new Hls({ enableWorker: false, lowLatencyMode: false });
                    state.hls = hls;
                    hls.loadSource(targetUrl);
                    hls.attachMedia(video);
                    hls.on(Hls.Events.ERROR, (event, data) => {
                      if (data && data.fatal) setDialogMsg(playbackErrorMessage(data, '视频'));
                    });
                  } else {
                    video.src = targetUrl;
                  }
                }).catch((error) => setDialogMsg(error.message || '播放器加载失败'));
              },
            },
          });
          state.art = art;
          state.artType = isM3u8 ? 'm3u8' : '';
          const applyResume = () => {
            if (pendingResume > 0 && Number.isFinite(art.duration) && pendingResume < art.duration - 5) {
              try { art.currentTime = pendingResume; } catch (_) {}
            }
            pendingResume = 0;
          };
          art.on('ready', () => { setDialogMsg(''); applyResume(); });
          art.on('video:loadedmetadata', applyResume);
          art.on('video:timeupdate', () => {
            const duration = Number(art.duration) || 0;
            const current = Number(art.currentTime) || 0;
            if (duration > 0 && current >= duration - 1) saveProgress(true);
          });
        }).catch((error) => setDialogMsg(error.message || '播放器加载失败'));
      }

      dialog.querySelectorAll('.vd-line-btn').forEach((btn) => {
        btn.addEventListener('click', () => {
          const idx = Number(btn.dataset.vdLine);
          lineIndex = idx;
          episodeIndex = 0;
          dialog.querySelectorAll('.vd-line-btn').forEach((b) => b.classList.toggle('is-active', b === btn));
          const ep = lines[idx]?.episodes || [];
          dialog.querySelector('.vd-ep-row').innerHTML = ep.map((e, i) => `<button type="button" class="vd-ep-btn ${i === 0 ? 'is-active' : ''}" data-vd-ep="${i}">${esc(e.name)}</button>`).join('');
          dialog.querySelectorAll('.vd-ep-btn').forEach((eb) => eb.addEventListener('click', () => playEpisode(lineIndex, Number(eb.dataset.vdEp))));
          playEpisode(idx, 0);
        });
      });
      dialog.querySelectorAll('.vd-ep-btn').forEach((btn) => {
        btn.addEventListener('click', () => playEpisode(lineIndex, Number(btn.dataset.vdEp)));
      });

      const resume = Number(playingState.progress_seconds) || 0;
      playEpisode(lineIndex, episodeIndex, resume > 10 ? resume : 0);
      if (dialog.showModal) dialog.showModal();
    }

    let detailSeq = 0;

    async function openDetail(item) {
      const seq = ++detailSeq;
      closeAllDialogs();
      setStatus('');
      const playingState = {
        source_id: item.source_id,
        source_name: item.source_name,
        vod_id: item.vod_id,
        vod_name: item.vod_name || item.name,
        vod_pic: item.vod_pic || item.pic || '',
        line_name: item.line_name || '',
        line_index: Number(item.line_index) || 0,
        episode_name: item.episode_name || '',
        episode_index: Number(item.episode_index) || 0,
        progress_seconds: Number(item.progress_seconds) || 0,
      };
      try {
        const data = await call(`/detail${qs({
          identity_id: identityId,
          source_id: item.source_id,
          vod_id: item.vod_id,
        })}`);
        // 连点/点了别的片：只保留最后一次请求，避免叠出两层播放器
        if (seq !== detailSeq || state.disposed) return;
        const detail = { ...data.item, source_name: item.source_name || data.item.source_name };
        // 若历史记录指定了线路/集数，但超出范围，则重置
        if (detail.lines && detail.lines[playingState.line_index]) {
          const eps = detail.lines[playingState.line_index].episodes || [];
          if (!eps[playingState.episode_index]) playingState.episode_index = 0;
        } else {
          playingState.line_index = 0;
          playingState.episode_index = 0;
        }
        renderPlayer(detail, playingState);
      } catch (error) {
        if (seq !== detailSeq) return;
        setStatus(error.message || '读取详情失败', true);
      }
    }

    // ---------------------------------------------------------------- sources dialog
    function openSourcesDialog() {
      document.querySelectorAll('dialog.vd-sources-dialog').forEach(removeDialogEl);
      const dialog = document.createElement('dialog');
      dialog.className = 'vd-dialog vd-sources-dialog';
      document.body.appendChild(dialog);
      dialog.innerHTML = `<div class="vd-dialog-shell">
        <header class="vd-dialog-head">
          <div>
            <span class="vd-dialog-kicker">播放源</span>
            <h2>资源站管理</h2>
            <p>添加苹果CMS接口地址作为订阅源；支持一键导入 TVBox 配置。</p>
          </div>
          <button class="vd-dialog-close" type="button" data-vd-dialog-close aria-label="关闭">×</button>
        </header>
        <div class="vd-sources-body">
          <div class="vd-add-form">
            <input class="vd-input" data-vd-src-name placeholder="来源名称，如：量子资源" maxlength="40" />
            <input class="vd-input vd-input-wide" data-vd-src-url placeholder="接口地址，如 https://cj.lziapi.com/api.php/provide/vod/" />
            <button type="button" class="vd-primary-btn" data-vd-src-add>添加</button>
          </div>
          <div class="vd-tvbox-row">
            <input class="vd-input vd-input-wide" data-vd-tvbox-url placeholder="TVBox 配置地址（可选），如 https://…/tvbox.json" />
            <button type="button" class="vd-secondary-btn" data-vd-tvbox>导入 TVBox 配置</button>
            <button type="button" class="vd-secondary-btn" data-vd-test>测试接口</button>
          </div>
          <div class="vd-source-list" data-vd-source-list></div>
        </div>
      </div>`;
      const list = dialog.querySelector('[data-vd-source-list]');
      const nameInput = dialog.querySelector('[data-vd-src-name]');
      const urlInput = dialog.querySelector('[data-vd-src-url]');
      const tvboxInput = dialog.querySelector('[data-vd-tvbox-url]');

      function paintList() {
        if (!state.sources.length) {
          list.innerHTML = '<div class="vd-empty vd-empty-small"><strong>暂无来源</strong></div>';
          return;
        }
        list.innerHTML = state.sources.map((source) => `<div class="vd-source-row">
          <span class="vd-source-dot"></span>
          <span class="vd-source-copy">
            <strong>${esc(source.name)}</strong>
            <span class="vd-source-url">${esc(source.api_url)}</span>
          </span>
          <button type="button" class="vd-source-btn" data-vd-src-rename="${source.id}" title="重命名">改名</button>
          <button type="button" class="vd-source-btn is-danger" data-vd-src-del="${source.id}" title="删除">删除</button>
        </div>`).join('');
      }

      async function reloadSources() {
        await loadSources();
        paintList();
      }

      dialog.addEventListener('click', async (event) => {
        const close = event.target.closest('[data-vd-dialog-close]');
        if (close) { dialog.close(); return; }
        const add = event.target.closest('[data-vd-src-add]');
        if (add) {
          const name = nameInput.value.trim();
          const apiUrl = urlInput.value.trim();
          if (!name || !apiUrl) { notify('请填写名称和接口地址'); return; }
          add.disabled = true;
          try {
            await call('/sources', 'POST', { identity_id: identityId, name, api_url: apiUrl });
            nameInput.value = '';
            urlInput.value = '';
            notify('已添加来源');
            await reloadSources();
          } catch (error) {
            notify(error.message || '添加失败');
          } finally { add.disabled = false; }
          return;
        }
        const test = event.target.closest('[data-vd-test]');
        if (test) {
          const apiUrl = urlInput.value.trim();
          if (!apiUrl) { notify('先填接口地址再测试'); return; }
          test.disabled = true;
          try {
            const result = await call('/sources/test', 'POST', { api_url: apiUrl });
            if (result.ok) notify(`接口正常，示例：${result.sample?.name || '（空）'}`);
            else notify(result.error || '接口测试失败');
          } catch (error) {
            notify(error.message || '接口测试失败');
          } finally { test.disabled = false; }
          return;
        }
        const tvbox = event.target.closest('[data-vd-tvbox]');
        if (tvbox) {
          const url = tvboxInput.value.trim();
          if (!url) { notify('先填 TVBox 配置地址'); return; }
          tvbox.disabled = true;
          try {
            const result = await call('/sources/import-tvbox', 'POST', { identity_id: identityId, url });
            notify(`已导入 ${result.added?.length || 0} 个来源，跳过 ${result.skipped || 0} 个`);
            await reloadSources();
          } catch (error) {
            notify(error.message || '导入失败');
          } finally { tvbox.disabled = false; }
          return;
        }
        const del = event.target.closest('[data-vd-src-del]');
        if (del) {
          const id = Number(del.dataset.vdSrcDel);
          try {
            await call(`/sources/${id}${qs({ identity_id: identityId })}`, 'DELETE');
            await reloadSources();
          } catch (error) { notify(error.message || '删除失败'); }
          return;
        }
        const rename = event.target.closest('[data-vd-src-rename]');
        if (rename) {
          const id = Number(rename.dataset.vdSrcRename);
          const source = state.sources.find((s) => s.id === id);
          if (!source) return;
          const next = window.prompt('新的来源名称', source.name);
          if (!next || !next.trim()) return;
          try {
            await call(`/sources/${id}`, 'PUT', { identity_id: identityId, name: next.trim() });
            await reloadSources();
          } catch (error) { notify(error.message || '改名失败'); }
        }
      });
      dialog.addEventListener('close', () => dialog.remove());
      paintList();
      if (dialog.showModal) dialog.showModal();
    }

    // ---------------------------------------------------------------- events
    function onRootClick(event) {
      const tab = event.target.closest('[data-vd-tab]');
      if (tab) {
        const nextTab = tab.dataset.vdTab;
        if (nextTab !== state.tab) {
          els.input.value = '';
          if (nextTab === 'live') { state.liveQuery = ''; state.liveGroup = ''; }
        }
        state.tab = nextTab;
        render();
        if (state.tab === 'history') loadHistory();
        if (state.tab === 'recommend' && state.sources.length) doRecommend(1);
        if (state.tab === 'live') doLive(1);
        if (state.tab === 'search') setTimeout(() => els.input.focus(), 0);
        return;
      }
      if (event.target.closest('[data-vd-sources]')) { openSourcesDialog(); return; }
      if (event.target.closest('[data-vd-refresh]')) { refreshAll(); return; }
      if (event.target.closest('[data-vd-search]')) {
        if (state.tab === 'live') {
          state.liveQuery = els.input.value.trim();
          state.liveGroup = '';
          doLive(1);
        } else {
          doSearch(1);
        }
        return;
      }
      const cls = event.target.closest('[data-vd-class]');
      if (cls) {
        state.classFilter = cls.dataset.vdClass || '';
        doRecommend(1);
        return;
      }
      const lpl = event.target.closest('[data-vd-live-playlist]');
      if (lpl) {
        state.livePlaylist = lpl.dataset.vdLivePlaylist;
        state.liveGroup = '';
        state.liveQuery = '';
        doLive(1);
        return;
      }
      const lgroup = event.target.closest('[data-vd-live-group]');
      if (lgroup) {
        state.liveGroup = lgroup.dataset.vdLiveGroup || '';
        doLive(1);
        return;
      }
      if (event.target.closest('[data-vd-more]')) {
        if (state.tab === 'recommend') doRecommend(state.recommendPage + 1);
        else if (state.tab === 'live') doLive(state.livePage + 1);
        else doSearch(state.page + 1);
        return;
      }
      const liveOpen = event.target.closest('[data-vd-live-open]');
      if (liveOpen) {
        const ch = state.liveItems.find((row) => String(row.id) === liveOpen.dataset.vdLiveOpen);
        if (ch) openLivePlayer(ch);
        return;
      }
      const open = event.target.closest('[data-vd-open]');
      if (open) {
        const pool = state.tab === 'recommend' ? state.recommendItems : state.items;
        const item = pool.find((row) => String(row.vod_id) === open.dataset.vdOpen && Number(row.source_id) === Number(open.dataset.vdSrc))
          || state.recommendItems.concat(state.items).find((row) => String(row.vod_id) === open.dataset.vdOpen && Number(row.source_id) === Number(open.dataset.vdSrc));
        if (item) openDetail(item);
        return;
      }
      const cont = event.target.closest('[data-vd-continue]');
      if (cont) {
        const item = state.history.find((row) => String(row.vod_id) === cont.dataset.vdContinue && Number(row.source_id) === Number(cont.dataset.vdSrc));
        if (item) openDetail({
          source_id: item.source_id,
          source_name: item.source_name,
          vod_id: item.vod_id,
          vod_name: item.vod_name,
          vod_pic: item.vod_pic,
          line_name: item.line_name,
          line_index: item.line_index,
          episode_name: item.episode_name,
          episode_index: item.episode_index,
          progress_seconds: item.progress_seconds,
        });
        return;
      }
      const remove = event.target.closest('[data-vd-remove-history]');
      if (remove) {
        removeHistory(remove.dataset.vdRemoveHistory, remove.dataset.vdSrc);
      }
    }

    async function removeHistory(vodId, sourceId) {
      try {
        await call(`/history${qs({ identity_id: identityId, vod_id: vodId, source_id: sourceId })}`, 'DELETE');
        state.history = state.history.filter((row) => !(String(row.vod_id) === String(vodId) && Number(row.source_id) === Number(sourceId)));
        render();
      } catch (error) {
        setStatus(error.message || '删除记录失败', true);
      }
    }

    const onKeydown = (event) => {
      if (event.target !== els.input) return;
      if (event.key === 'Enter') {
        event.preventDefault();
        if (state.tab === 'live') {
          state.liveQuery = els.input.value.trim();
          state.liveGroup = '';
          doLive(1);
        } else {
          doSearch(1);
        }
      }
    };
    const onSourceChange = () => {
      state.sourceFilter = els.sourceSelect.value;
      if (state.tab === 'recommend' && state.sources.length) doRecommend(1);
    };

    root.addEventListener('click', onRootClick);
    els.input.addEventListener('keydown', onKeydown);
    els.sourceSelect.addEventListener('change', onSourceChange);

    render();
    loadSources();

    return () => {
      state.disposed = true;
      stopSaveTimer();
      if (state.art) { try { state.art.destroy(); } catch (_) {} state.art = null; }
      if (state.hls) { try { state.hls.destroy(); } catch (_) {} }
      root.removeEventListener('click', onRootClick);
      els.input.removeEventListener('keydown', onKeydown);
      els.sourceSelect.removeEventListener('change', onSourceChange);
    };
  },
};
