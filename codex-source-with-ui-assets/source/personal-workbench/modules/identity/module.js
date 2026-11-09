import { mountModuleCanvas } from '/module-canvas.js?v=20261109-ui15';

function colorValue(value) {
  if (/^#[0-9a-fA-F]{6}$/.test(value || '')) return value;
  const palette = {
    violet: '#e1b36d',
    blue: '#5799db',
    green: '#4ca483',
    amber: '#d3a64d',
    rose: '#d1848d',
    orange: '#f99732',
    sage: '#8ab9a0',
    sky: '#8aaecb',
    ink: '#5b5147',
  };
  return palette[value] || '#e1b36d';
}

export default {
  id: 'identity',
  apiVersion: 1,

  render(context) {
    const item = context.identity;
    const initial = (item.name || '?').trim().slice(0, 1).toUpperCase();
    return `<section class="module-frame identity-modules-page" data-module-id="identity">
      <header class="identity-module-head">
        <span class="identity-module-avatar" data-identity-avatar>${context.escape(initial)}</span>
        <div class="identity-module-copy">
          <h1>${context.escape(item.name)}</h1>
          <p>${item.description ? context.escape(item.description) : '把想做的事，放到这里。'}</p>
        </div>
        <div class="identity-module-actions" data-identity-actions></div>
        <button class="button" id="editIdentityBtn">${context.escape(context.locale?.startsWith('en') ? 'Edit' : '编辑')}</button>
      </header>
      <div class="identity-module-canvas" data-identity-canvas></div>
    </section>`;
  },

  mount(root, context) {
    if (!document.querySelector('link[data-module-style="module-canvas"]')) {
      const link = document.createElement('link');
      link.rel = 'stylesheet';
      link.href = '/module-canvas.css?v=20261109-ui15';
      link.dataset.moduleStyle = 'module-canvas';
      document.head.appendChild(link);
    }
    const host = root.querySelector('[data-identity-canvas]');
    if (!host) return;
    const avatar = root.querySelector('[data-identity-avatar]');
    if (avatar) avatar.style.setProperty('--identity-accent', colorValue(context.identity.color));
    return mountModuleCanvas({
      root: host,
      context: {
        api: context.api,
        identity: context.identity,
        locale: context.locale,
        escape: context.escape,
        notify: context.notify,
      },
      canvasId: `identity:${Number(context.identity.id)}`,
      headerActions: root.querySelector('[data-identity-actions]'),
    });
  },
};
