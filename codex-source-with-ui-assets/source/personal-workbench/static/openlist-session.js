(() => {
  'use strict';
  // Runs only inside the authenticated OpenList management page. Learner code
  // never reads OpenList localStorage, passwords or administrator credentials.
  const prefix = '/openlist';
  if (location.pathname !== prefix && !location.pathname.startsWith(prefix + '/')) return;
  let token;
  try { token = localStorage.getItem('token'); } catch (_) { return; }
  if (!token) return;
  fetch(prefix + '/_workbench/session', {
    method: 'POST', credentials: 'same-origin',
    headers: {'Accept': 'application/json', 'Authorization': token}
  }).then(async response => {
    if (response.ok) {
      const result = await response.json();
      const alias = result?.data?.token;
      if (typeof alias !== 'string' || !alias.startsWith('wb-openlist-v1.')) return;
      if (localStorage.getItem('token') === token && alias !== token) {
        localStorage.setItem('token', alias);
        location.reload(); // Reinitialize the vendor client's Authorization header.
      }
    } else if (response.status === 401 && token.startsWith('wb-openlist-v1.') && localStorage.getItem('token') === token) {
      // Recover through the current authenticated workbench session before
      // reloading, avoiding a token-less page and a second full application load.
      const recovery = await fetch(prefix + '/_workbench/sso', {
        method: 'POST', credentials: 'same-origin',
        headers: {'Accept': 'application/json', 'Content-Type': 'application/json'},
        body: '{}'
      });
      if (!recovery.ok) return;
      const replacement = (await recovery.json())?.data?.token;
      if (typeof replacement !== 'string' || !replacement.startsWith('wb-openlist-v1.')) return;
      if (localStorage.getItem('token') !== token) return;
      localStorage.setItem('token', replacement);
      location.reload();
    }
  }).catch(() => {}); // A temporary outage must not destroy an existing login.
})();
