import {copyFor, classify, isBaiduMountPath} from '/modules/shared/learning-copy.js?v=20261109-ui13';

export default {
  id: 'shortcuts',
  apiVersion: 2,

  render(context) {
    const copy = copyFor(context.locale);
    const title = context.settings?.title || copy.shortcutsTitle;
    const article = document.createElement('article');
    article.className = 'learner-module identity-shortcuts-module';
    article.innerHTML = `<section class="learner-shortcuts" data-learner-shortcuts aria-labelledby="learnerShortcutsTitle-${context.escape(context.instance?.instance_id || '')}">
      <div class="learner-shortcuts-heading"><div class="learner-shortcuts-heading-copy"><span class="learner-shortcuts-icon" aria-hidden="true">☆</span><div><h2 id="learnerShortcutsTitle-${context.escape(context.instance?.instance_id || '')}">${context.escape(title)}</h2><p>${context.escape(copy.shortcutsIntro)}</p></div></div></div>
      <div class="learner-shortcuts-list" data-shortcuts-list><p class="learner-shortcuts-empty">${context.escape(copy.shortcutsLoading)}</p></div>
    </section>`;
    return article;
  },

  mount(root, context) {
    const panel = root.querySelector('[data-learner-shortcuts]');
    const listNode = panel?.querySelector('[data-shortcuts-list]');
    if (!panel || !listNode) return;
    const copy = copyFor(context.locale);
    const state = {shortcuts: [], loading: false};
    let disposed = false;

    function render() {
      if (!state.shortcuts.length) {
        listNode.innerHTML = `<p class="learner-shortcuts-empty">${context.escape(copy.shortcutsEmpty)}</p>`;
        return;
      }
      listNode.innerHTML = state.shortcuts.map(shortcut => {
        const name = context.escape(shortcut.name);
        const path = context.escape(shortcut.path);
        const kind = shortcut.is_dir ? 'folder' : classify({name: shortcut.name}).labelKey;
        const icon = shortcut.is_dir ? '▰' : kind === 'video' ? '▶' : kind === 'pdf' ? 'PDF' : kind === 'text' ? 'TXT' : 'FILE';
        return `<article class="learner-shortcut-row" data-shortcut-id="${Number(shortcut.id)}">
          <span class="learner-shortcut-icon ${shortcut.is_dir ? 'folder' : kind}" aria-hidden="true">${icon}</span>
          <div class="learner-shortcut-main"><strong title="${name}">${name}</strong><span title="${path}">${path}</span></div>
          <div class="learner-shortcut-actions"><button class="button learner-shortcut-open" type="button" data-shortcut-action="open" data-shortcut-id="${Number(shortcut.id)}">${context.escape(copy.shortcutOpen)}</button><button class="button learner-shortcut-remove" type="button" data-shortcut-action="remove" data-shortcut-id="${Number(shortcut.id)}" aria-label="${context.escape(copy.unpin)}" title="${context.escape(copy.unpin)}">×</button></div>
        </article>`;
      }).join('');
    }

    async function load() {
      if (state.loading) return;
      state.loading = true;
      try {
        const result = await context.api('/api/learner/shortcuts');
        if (disposed) return;
        state.shortcuts = Array.isArray(result.shortcuts) ? result.shortcuts.filter(item => item && isBaiduMountPath(item.path) && Number.isInteger(Number(item.id))) : [];
        render();
      } catch (_) {
        if (!disposed) listNode.innerHTML = `<p class="learner-shortcuts-empty">${context.escape(copy.shortcutsEmpty)}</p>`;
      } finally {
        state.loading = false;
      }
    }

    async function onClick(event) {
      const button = event.target.closest('[data-shortcut-action]');
      if (!button || !panel.contains(button)) return;
      const shortcut = state.shortcuts.find(item => Number(item.id) === Number(button.dataset.shortcutId));
      if (!shortcut || !isBaiduMountPath(shortcut.path) || shortcut.path === '/baidu') return;
      if (button.dataset.shortcutAction === 'remove') {
        button.disabled = true;
        try {
          await context.api(`/api/learner/shortcuts/${Number(shortcut.id)}`, 'DELETE');
          state.shortcuts = state.shortcuts.filter(item => Number(item.id) !== Number(shortcut.id));
          render();
          window.dispatchEvent(new CustomEvent('wb:shortcuts-changed', {detail: {identityId: Number(context.identity.id)}}));
        } catch (_) {
          button.disabled = false;
          context.notify(copy.unpinError, 'error');
        }
      } else if (button.dataset.shortcutAction === 'open') {
        window.dispatchEvent(new CustomEvent('wb:open-material', {detail: {
          identityId: Number(context.identity.id),
          path: shortcut.path,
          isDir: Boolean(shortcut.is_dir),
        }}));
      }
    }

    const onChanged = event => {
      if (Number(event.detail?.identityId) === Number(context.identity.id)) load();
    };
    panel.addEventListener('click', onClick);
    window.addEventListener('wb:shortcuts-changed', onChanged);
    load();
    return () => {
      disposed = true;
      panel.removeEventListener('click', onClick);
      window.removeEventListener('wb:shortcuts-changed', onChanged);
    };
  },
};