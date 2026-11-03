(() => {
  'use strict';
  // Runs only inside the OpenList page embedded by this workbench. It never
  // reads a password. A missing browser token is exchanged for the short-lived
  // alias already bound to the current workbench session.
  const prefix = '/openlist';
  if (location.pathname !== prefix && !location.pathname.startsWith(prefix + '/')) return;
  let token = '';
  try { token = localStorage.getItem('token') || ''; } catch (_) { return; }
  if (token) return;
  // A workbench session can outlive an OpenList token or gateway restart.
  // Retry on each token-less page load; failures do not reload the page.
  fetch(prefix + '/_workbench/sso', {
    method: 'POST', credentials: 'same-origin',
    headers: {'Accept': 'application/json', 'Content-Type': 'application/json'},
    body: '{}'
  }).then(async response => {
    if (!response.ok) return;
    const result = await response.json();
    const alias = result?.data?.token;
    if (typeof alias !== 'string' || !alias.startsWith('wb-openlist-v1.')) return;
    if (localStorage.getItem('token')) return;
    localStorage.setItem('token', alias);
    location.reload();
  }).catch(() => {});
})();
