(() => {
  'use strict';
  const prefix = '/openlist';
  if (location.pathname !== prefix && !location.pathname.startsWith(prefix + '/')) return;
  if (window.__workbenchOpenListHistory) return;
  window.__workbenchOpenListHistory = true;

  const scopedTarget = (value) => {
    if (value === undefined || value === null) return null;
    const target = new URL(String(value), location.href);
    if (target.origin !== location.origin) return null;
    if (target.pathname === prefix || target.pathname.startsWith(prefix + '/')) return null;
    // OpenList v4.2.9 uses root-absolute navigation for these SPA routes.
    // Deliberately do not rewrite /api, /assets, arbitrary files, or other apps.
    if (target.pathname !== '/' && !/^\/@(?:init|login|manage)(?:\/|$)/.test(target.pathname)) return null;
    target.pathname = prefix + target.pathname;
    return target.pathname + target.search + target.hash;
  };

  const replace = history.replaceState.bind(history);
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name].bind(history);
    history[name] = function (state, title, value) {
      const target = scopedTarget(value);
      // The mandatory init redirect must not trap Back in a redirect loop.
      const initRedirect = target !== null && new URL(target, location.href).pathname === prefix + '/@init';
      const write = name === 'pushState' && initRedirect ? replace : original;
      const result = write(state, title, target === null ? value : target);
      if (target !== null) {
        // Re-sync SPA routers that cached the unprefixed path before the write.
        queueMicrotask(() => window.dispatchEvent(new PopStateEvent('popstate', { state: history.state })));
      }
      return result;
    };
  }
})();
