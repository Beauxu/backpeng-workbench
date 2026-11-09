import {copyFor, classify, formatSize, safeEntryName, isBaiduMountPath, buildPath, PAGE_SIZE, OPENLIST_URL} from '/modules/shared/learning-copy.js?v=20261109-ui13';

export default {
  id: 'materials',
  apiVersion: 2,

  render(context) {
    const copy = copyFor(context.locale);
    const title = context.settings?.title || copy.title;
    const article = document.createElement('article');
    article.className = 'learner-module identity-materials-module';
    article.innerHTML = `<section class="learner-materials" data-learner-materials aria-labelledby="learnerMaterialsTitle-${context.escape(context.instance?.instance_id || '')}">
      <div class="learner-materials-heading">
        <div class="learner-materials-heading-copy"><span class="learner-materials-icon" aria-hidden="true">▤</span><div><h2 id="learnerMaterialsTitle-${context.escape(context.instance?.instance_id || '')}">${context.escape(title)}</h2><p>${context.escape(copy.intro)}</p></div></div>
        <div class="learner-materials-actions"><button class="button learner-materials-up" type="button" data-material-action="up" disabled>${context.escape(copy.back)}</button><button class="button" type="button" data-material-action="refresh">${context.escape(copy.refresh)}</button></div>
      </div>
      <div class="learner-materials-location"><nav class="learner-materials-breadcrumb" aria-label="${context.escape(copy.title)}" data-material-breadcrumb></nav><span class="learner-materials-count" data-material-count></span><span class="learner-materials-cache" data-material-cache hidden title="${context.escape(copy.cacheHint)}"></span></div>
      <div class="learner-materials-status" data-material-status role="status" aria-live="polite">${context.escape(copy.loading)}</div>
      <div class="learner-materials-list" data-material-list></div>
      <div class="learner-materials-more" data-material-more></div>
      <div class="learner-materials-preview" data-material-preview hidden></div>
    </section>`;
    return article;
  },

  mount(root, context) {
    const panel = root.querySelector('[data-learner-materials]');
    if (!panel) return;
    const copy = copyFor(context.locale);
    const listNode = panel.querySelector('[data-material-list]');
    const statusNode = panel.querySelector('[data-material-status]');
    const countNode = panel.querySelector('[data-material-count]');
    const cacheNode = panel.querySelector('[data-material-cache]');
    const crumbNode = panel.querySelector('[data-material-breadcrumb]');
    const moreNode = panel.querySelector('[data-material-more]');
    const previewNode = panel.querySelector('[data-material-preview]');
    const upButton = panel.querySelector('[data-material-action="up"]');
    const state = {path: '/baidu', entries: [], page: 1, total: 0, shortcuts: [], cacheUpdatedAt: '', loading: false, requestId: 0, previewRequestId: 0};
    let disposed = false;

    const managementLink = () => `<a class="button learner-materials-fallback" href="${OPENLIST_URL}" target="_blank" rel="noopener noreferrer">${context.escape(copy.loginAction)}</a>`;

    function setStatus(message, kind = '') {
      statusNode.className = `learner-materials-status${kind ? ` ${kind}` : ''}`;
      statusNode.textContent = message;
    }

    function renderCacheStatus() {
      if (!cacheNode) return;
      if (!state.cacheUpdatedAt) {
        cacheNode.hidden = true;
        cacheNode.textContent = '';
        return;
      }
      const date = new Date(state.cacheUpdatedAt);
      const time = Number.isNaN(date.getTime()) ? state.cacheUpdatedAt : date.toLocaleString(context.locale || 'zh-CN', {dateStyle: 'short', timeStyle: 'short'});
      cacheNode.textContent = copy.cache.replace('{time}', time);
      cacheNode.hidden = false;
    }

    function renderList() {
      const ordered = [...state.entries].sort((a, b) => Number(Boolean(b.is_dir)) - Number(Boolean(a.is_dir)) || String(a.name).localeCompare(String(b.name), context.locale || 'zh-CN', {numeric: true, sensitivity: 'base'}));
      listNode.innerHTML = ordered.map(item => {
        const kind = classify(item);
        const name = safeEntryName(item.name) ? item.name : '';
        if (!name) return '';
        const meta = [formatSize(item.size, context.locale), item.modified || item.time].filter(Boolean);
        const escapedName = context.escape(name);
        const action = kind.supported ? (kind.kind === 'folder' ? 'folder' : 'open') : 'fallback';
        const buttonLabel = kind.kind === 'folder' ? copy.open : kind.supported ? copy.preview : copy.openInList;
        const itemIndex = state.entries.indexOf(item);
        let pinned = false;
        try { pinned = state.shortcuts.some(shortcut => shortcut.path === buildPath(state.path, item.name)); } catch (_) {}
        return `<article class="learner-material-row" data-material-row="${itemIndex}">
          <span class="learner-material-file-icon ${kind.kind}" aria-hidden="true">${kind.kind === 'folder' ? '▰' : kind.kind === 'video' ? '▶' : kind.kind === 'pdf' ? 'PDF' : kind.kind === 'text' ? 'TXT' : 'FILE'}</span>
          <div class="learner-material-file-main"><strong title="${escapedName}">${escapedName}</strong><div class="learner-material-file-meta"><span>${context.escape(copy[kind.labelKey])}</span>${meta.map(value => `<span>${context.escape(value)}</span>`).join('')}</div></div>
          <div class="learner-material-row-actions"><button class="button learner-material-open" type="button" data-material-action="${action}" data-material-index="${itemIndex}"${state.loading ? ' disabled' : ''}>${context.escape(buttonLabel)}</button><button class="button learner-material-pin${pinned ? ' pinned' : ''}" type="button" data-material-action="${pinned ? 'unpin' : 'pin'}" data-material-index="${itemIndex}"${state.loading ? ' disabled' : ''} title="${context.escape(pinned ? copy.unpin : copy.pin)}" aria-label="${context.escape(pinned ? copy.unpin : copy.pin)}">${pinned ? '★' : '☆'}</button></div>
        </article>`;
      }).join('');
      moreNode.innerHTML = state.entries.length < state.total
        ? `<button class="button" type="button" data-material-action="more"${state.loading ? ' disabled' : ''}>${context.escape(copy.loadMore)}</button>` : '';
      countNode.textContent = state.total ? copy.count.replace('{count}', String(state.total)) : '';
      renderLocation();
    }

    function renderLocation() {
      const labels = state.path.split('/').filter(Boolean);
      const parts = ['<button type="button" data-material-path="/baidu">' + context.escape(copy.root) + '</button>'];
      let current = '/baidu';
      for (const label of labels.slice(1)) {
        current += `/${label}`;
        parts.push(`<span aria-hidden="true">/</span><button type="button" data-material-path="${context.escape(current)}">${context.escape(label)}</button>`);
      }
      crumbNode.innerHTML = parts.join('');
      upButton.disabled = state.path === '/baidu' || state.loading;
      renderCacheStatus();
    }

    function openListLoginError(payload) {
      const message = String(payload?.message || payload?.error || '');
      return Number(payload?.code) === 401 || /unauthori[sz]ed|not logged|login|sign in|登录/i.test(message);
    }

    async function loadFolder({path = state.path, page = 1, append = false, refresh = false} = {}) {
      if (!isBaiduMountPath(path)) {
        state.loading = false;
        setStatus(copy.listError, 'error');
        return;
      }
      const requestId = ++state.requestId;
      let listLoaded = false;
      state.path = path;
      state.loading = true;
      statusNode.hidden = false;
      setStatus(copy.loading);
      panel.querySelectorAll('[data-material-action]').forEach(button => { button.disabled = true; });
      upButton.disabled = path === '/baidu';
      if (!append && !refresh) { state.entries = []; state.total = 0; state.cacheUpdatedAt = ''; listNode.innerHTML = ''; moreNode.innerHTML = ''; }
      renderLocation();
      try {
        if (!refresh) {
          try {
            const cacheUrl = `/api/learner/material-cache?path=${encodeURIComponent(path)}&page=${page}&per_page=${PAGE_SIZE}`;
            const cached = await context.api(cacheUrl);
            if (disposed || requestId !== state.requestId) return;
            if (cached?.cached && cached?.data && Array.isArray(cached.data.content)) {
              const incoming = cached.data.content.filter(item => item && safeEntryName(item.name));
              state.page = page;
              state.total = Number(cached.data.total) || (append ? state.entries.length + incoming.length : incoming.length);
              state.entries = append ? [...state.entries, ...incoming] : incoming;
              state.cacheUpdatedAt = cached.updated_at || '';
              listLoaded = true;
              statusNode.hidden = !state.entries.length;
              setStatus(state.entries.length ? '' : copy.empty);
              renderList();
              return;
            }
          } catch (_) {}
        }
        const result = await context.api('/openlist/api/fs/list', 'POST', {path, password: '', page, per_page: PAGE_SIZE, refresh});
        if (disposed || requestId !== state.requestId) return;
        if (openListLoginError(result)) {
          if (!state.entries.length) state.entries = [];
          setStatus(copy.login, 'error');
          countNode.textContent = '';
          moreNode.innerHTML = managementLink();
          return;
        }
        if (Number(result?.code) !== 200 || !result?.data || (result.data.content != null && !Array.isArray(result.data.content))) {
          throw new Error(result?.message || copy.listError);
        }
        const data = result.data;
        const incoming = (Array.isArray(data.content) ? data.content : []).filter(item => item && safeEntryName(item.name));
        state.page = page;
        state.total = Number(data.total) || (append ? state.entries.length + incoming.length : incoming.length);
        state.entries = append ? [...state.entries, ...incoming] : incoming;
        state.cacheUpdatedAt = '';
        listLoaded = true;
        statusNode.hidden = true;
        setStatus('');
        if (!state.entries.length) {
          statusNode.hidden = false;
          setStatus(copy.empty);
        }
        renderList();
        try {
          const cacheUrl = `/api/learner/material-cache?path=${encodeURIComponent(path)}&page=${page}&per_page=${PAGE_SIZE}`;
          const cached = await context.api(cacheUrl);
          if (!disposed && requestId === state.requestId && cached?.cached) {
            state.cacheUpdatedAt = cached.updated_at || '';
            renderLocation();
          }
        } catch (_) {}
      } catch (error) {
        if (disposed || requestId !== state.requestId) return;
        if (!append && !refresh) state.entries = [];
        setStatus(error?.status === 401 ? copy.login : (error?.message || copy.listError), 'error');
        moreNode.innerHTML = `${error?.status === 401 ? managementLink() : ''}<button class="button" type="button" data-material-action="retry">${context.escape(copy.retry)}</button>`;
      } finally {
        if (!disposed && requestId === state.requestId) {
          state.loading = false;
          panel.querySelector('[data-material-action="refresh"]')?.removeAttribute('disabled');
          renderLocation();
          if (listLoaded) renderList();
        }
      }
    }

    function safePreviewUrl(rawUrl) {
      if (typeof rawUrl !== 'string' || !rawUrl) return '';
      try {
        const url = new URL(rawUrl, window.location.href);
        if (url.origin !== window.location.origin || !url.pathname.startsWith('/openlist/p/baidu/') || !url.searchParams.get('sign')) return '';
        return url.pathname + url.search;
      } catch (_) { return ''; }
    }

    function previewShell(item, kind, url) {
      const filename = context.escape(item.name);
      const urlAttr = context.escape(url);
      let viewer = '';
      if (kind.kind === 'video') {
        viewer = `<video class="learner-material-video" controls playsinline preload="metadata" src="${urlAttr}" aria-label="${filename}" referrerpolicy="no-referrer"></video>`;
      } else if (kind.kind === 'pdf') {
        viewer = `<iframe class="learner-material-frame pdf" title="${filename}" src="${urlAttr}" referrerpolicy="no-referrer"></iframe>`;
      } else {
        viewer = `<iframe class="learner-material-frame text" title="${filename}" src="${urlAttr}" sandbox referrerpolicy="no-referrer"></iframe>`;
      }
      previewNode.hidden = false;
      previewNode.innerHTML = `<div class="learner-material-preview-heading"><div><strong>${filename}</strong><span>${context.escape(copy[kind.labelKey])}</span></div><div><a class="button" href="${OPENLIST_URL}" target="_blank" rel="noopener noreferrer">${context.escape(copy.openInList)}</a><button class="button" type="button" data-material-action="close-preview">${context.escape(copy.close)}</button></div></div><div class="learner-material-viewer">${viewer}</div><p class="learner-material-preview-error" data-preview-error hidden></p>`;
      const media = previewNode.querySelector('video, iframe');
      if (media?.tagName === 'VIDEO') {
        media.addEventListener('error', () => {
          const error = previewNode.querySelector('[data-preview-error]');
          error.textContent = copy.previewError;
          error.hidden = false;
        }, {once: true});
      }
      previewNode.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    }

    async function openFile(item, explicitPath = '') {
      const requestId = ++state.previewRequestId;
      const kind = classify(item);
      if (!kind.supported || kind.kind === 'folder') return;
      previewNode.hidden = false;
      previewNode.innerHTML = `<div class="learner-material-loading">${context.escape(copy.loadingPreview)}</div>`;
      try {
        const path = explicitPath || buildPath(state.path, item.name);
        if (!isBaiduMountPath(path) || path === '/baidu') throw new Error(copy.openFailed);
        if (kind.kind === 'text' && Number(item.size) > 5 * 1024 * 1024) {
          previewNode.innerHTML = `<p class="learner-material-preview-error">${context.escape(copy.tooLargeText)}</p><a class="button" href="${OPENLIST_URL}" target="_blank" rel="noopener noreferrer">${context.escape(copy.openInList)}</a>`;
          return;
        }
        const result = await context.api('/openlist/api/fs/get', 'POST', {path, password: ''});
        if (disposed || requestId !== state.previewRequestId) return;
        if (openListLoginError(result)) throw new Error(copy.login);
        if (Number(result?.code) !== 200 || !result?.data || result.data.is_dir) throw new Error(result?.message || copy.openFailed);
        const url = safePreviewUrl(result.data.raw_url);
        if (!url) throw new Error(copy.noPreview);
        previewShell(item, kind, url);
      } catch (error) {
        if (disposed || requestId !== state.previewRequestId) return;
        const message = error?.message || copy.openFailed;
        previewNode.hidden = false;
        previewNode.innerHTML = `<p class="learner-material-preview-error">${context.escape(message)}</p><a class="button" href="${OPENLIST_URL}" target="_blank" rel="noopener noreferrer">${context.escape(copy.openInList)}</a>`;
      }
    }

    async function loadShortcuts() {
      try {
        const result = await context.api('/api/learner/shortcuts');
        if (disposed) return;
        state.shortcuts = Array.isArray(result.shortcuts) ? result.shortcuts.filter(item => item && isBaiduMountPath(item.path) && Number.isInteger(Number(item.id))) : [];
        renderList();
      } catch (_) {}
    }

    async function toggleShortcut(item) {
      if (!item || !safeEntryName(item.name)) return;
      let path;
      try { path = buildPath(state.path, item.name); } catch (_) { return; }
      const existing = state.shortcuts.find(shortcut => shortcut.path === path);
      try {
        if (existing) {
          await context.api(`/api/learner/shortcuts/${Number(existing.id)}`, 'DELETE');
          state.shortcuts = state.shortcuts.filter(shortcut => Number(shortcut.id) !== Number(existing.id));
        } else {
          const result = await context.api('/api/learner/shortcuts', 'POST', {path, name: item.name, is_dir: Boolean(item.is_dir)});
          if (result.shortcut) state.shortcuts = [result.shortcut, ...state.shortcuts.filter(shortcut => shortcut.path !== path)];
        }
        renderList();
        window.dispatchEvent(new CustomEvent('wb:shortcuts-changed', {detail: {identityId: Number(context.identity.id)}}));
      } catch (_) {
        context.notify(existing ? copy.unpinError : copy.pinError, 'error');
      }
    }

    function navigateUp() {
      if (state.path === '/baidu') return;
      const parent = state.path.slice(0, state.path.lastIndexOf('/')) || '/baidu';
      loadFolder({path: parent, page: 1});
    }

    const onClick = event => {
      const button = event.target.closest('[data-material-action], [data-material-path]');
      if (!button || !panel.contains(button)) return;
      if (button.dataset.materialPath) { loadFolder({path: button.dataset.materialPath, page: 1}); return; }
      const action = button.dataset.materialAction;
      if (action === 'up') navigateUp();
      else if (action === 'refresh') loadFolder({path: state.path, page: 1, refresh: true});
      else if (action === 'retry') loadFolder({path: state.path, page: 1});
      else if (action === 'more') loadFolder({path: state.path, page: state.page + 1, append: true});
      else if (action === 'close-preview') { state.previewRequestId++; previewNode.hidden = true; previewNode.innerHTML = ''; }
      else if (action === 'folder') {
        const item = state.entries[Number(button.dataset.materialIndex)];
        if (item) { try { loadFolder({path: buildPath(state.path, item.name), page: 1}); } catch (error) { setStatus(error.message, 'error'); } }
      } else if (action === 'open') {
        const item = state.entries[Number(button.dataset.materialIndex)];
        if (item) openFile(item);
      } else if (action === 'fallback') {
        window.open(OPENLIST_URL, '_blank', 'noopener,noreferrer');
      } else if (action === 'pin' || action === 'unpin') {
        const item = state.entries[Number(button.dataset.materialIndex)];
        if (item) toggleShortcut(item);
      }
    };

    const onShortcutsChanged = event => {
      if (Number(event.detail?.identityId) === Number(context.identity.id)) loadShortcuts();
    };
    const onOpenMaterial = event => {
      const path = event.detail?.path;
      if (!isBaiduMountPath(path) || path === '/baidu') return;
      if (event.detail?.isDir) loadFolder({path, page: 1});
      else {
        const name = path.split('/').pop();
        if (safeEntryName(name)) openFile({name, is_dir: false}, path);
      }
    };

    panel.addEventListener('click', onClick);
    window.addEventListener('wb:shortcuts-changed', onShortcutsChanged);
    window.addEventListener('wb:open-material', onOpenMaterial);
    loadShortcuts();
    loadFolder();
    return () => {
      disposed = true;
      state.requestId++;
      state.previewRequestId++;
      panel.removeEventListener('click', onClick);
      window.removeEventListener('wb:shortcuts-changed', onShortcutsChanged);
      window.removeEventListener('wb:open-material', onOpenMaterial);
    };
  },
};