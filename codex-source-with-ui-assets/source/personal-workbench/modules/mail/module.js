/* 邮箱模块：多账号收信 / 读信 / 写信。
 * 视图在一个卡片里切换：inbox（收件箱）→ message（读信）/ compose（写信）/ addAccount（加账号）。
 * 后端走 /api/mail/*（IMAP 收 + SMTP 发，密码授权码加密存储在服务端）。
 */

export default {
  id: 'mail',
  apiVersion: 2,

  render(ctx) {
    const settings = ctx.settings || {};
    const root = document.createElement('article');
    root.className = 'module-card mail-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">${ctx.escape(ctx.config?.label || settings.title || '邮箱')}</h3>
          <p class="module-card-sub" data-mail-sub>读取中…</p>
        </div>
        <div class="mail-actions">
          <button class="module-icon-button" type="button" data-mail-refresh title="刷新">↻</button>
          <button class="module-icon-button" type="button" data-mail-compose title="写信">✎</button>
          <button class="module-icon-button" type="button" data-mail-add title="添加邮箱">＋</button>
        </div>
      </div>
      <div class="mail-account-row" data-mail-account-row hidden>
        <select class="module-input" data-mail-accounts aria-label="选择邮箱"></select>
      </div>
      <div class="mail-body" data-mail-body><p class="module-empty">读取中…</p></div>`;
    return root;
  },

  mount(element, ctx) {
    const sub = element.querySelector('[data-mail-sub]');
    const body = element.querySelector('[data-mail-body]');
    const accountRow = element.querySelector('[data-mail-account-row]');
    const accountSelect = element.querySelector('[data-mail-accounts]');
    const settings = ctx.settings || {};
    const limit = Math.max(1, Math.min(50, Number(settings.limit) || 15));

    let accounts = [];
    let currentAccount = null;
    let view = 'inbox';
    let disposed = false;

    const esc = ctx.escape;

    function setSub(text) { sub.textContent = text; }

    function renderAccounts() {
      accountRow.hidden = accounts.length <= 1;
      accountSelect.innerHTML = accounts.map((a) =>
        `<option value="${a.id}" ${current() && current().id === a.id ? 'selected' : ''}>${esc(a.name)}（${esc(a.username)}）</option>`).join('');
    }
    function current() { return accounts.find((a) => a.id === currentId()) || accounts[0] || null; }
    let currentId = null;
    function currentIdFn() { return currentId; }
    function currentById() { return accounts.find((a) => a.id === currentId) || accounts[0] || null; }

    async function loadAccounts() {
      try {
        const data = await ctx.api('/api/mail/accounts');
        if (disposed) return;
        accounts = data.accounts || [];
        if (!accounts.length) {
          setSub('还没有邮箱');
          body.innerHTML = '<p class="module-empty">点右上角 ＋ 添加第一个邮箱（用「客户端授权码」，不是登录密码）。</p>';
          return;
        }
        if (!currentId || !accounts.some((a) => a.id === currentId)) currentId = accounts[0].id;
        renderAccounts();
        await loadInbox();
      } catch (err) {
        setSub('读取失败');
        body.innerHTML = `<p class="module-empty">${esc(err.message || '读取失败')}</p>`;
      }
    }

    async function loadInbox() {
      const acc = currentById();
      if (!acc) return;
      view = 'inbox';
      setSub('正在收信…');
      try {
        const data = await ctx.api(`/api/mail/inbox?account=${acc.id}&limit=${limit}`);
        if (disposed) return;
        const items = data.items || [];
        setSub(`${acc.name} · ${items.length} 封`);
        body.innerHTML = items.length
          ? `<div class="mail-list">${items.map((m) => `
              <button class="mail-item" type="button" data-mail-open="${esc(m.uid)}">
                <span class="mail-from">${esc(shortFrom(m.from))}</span>
                <span class="mail-subject">${esc(m.subject)}</span>
                <span class="mail-date">${esc(shortDate(m.date))}</span>
              </button>`).join('')}</div>`
          : '<p class="module-empty">收件箱是空的。</p>';
      } catch (err) {
        setSub('收信失败');
        body.innerHTML = `<p class="module-empty">${esc(err.message || '收信失败')}</p>`;
      }
    }

    function shortFrom(from) { const m = from.match(/^([^<]+)</); return (m ? m[1].trim() : from) || from; }
    function shortDate(d) { const t = new Date(d); return isNaN(t) ? d.slice(0, 16) : `${t.getMonth() + 1}/${t.getDate()}`; }

    async function openMessage(uid) {
      const acc = currentById();
      if (!acc) return;
      view = 'message';
      body.innerHTML = '<p class="module-empty">正在打开…</p>';
      try {
        const m = await ctx.api(`/api/mail/message?account=${acc.id}&uid=${encodeURIComponent(uid)}`);
        if (disposed) return;
        setSub(acc.name);
        body.innerHTML = `
          <div class="mail-message">
            <div class="mail-message-head">
              <button class="module-icon-button" type="button" data-mail-back title="返回">←</button>
              <div class="mail-message-meta">
                <strong>${esc(m.subject)}</strong>
                <small>${esc(m.from)} · ${esc(m.date)}</small>
              </div>
            </div>
            <pre class="mail-message-body">${esc(m.body || '(无正文)')}</pre>
          </div>`;
      } catch (err) {
        body.innerHTML = `<p class="module-empty">${esc(err.message || '读取失败')}</p>`;
      }
    }

    function renderCompose() {
      const acc = currentById();
      view = 'compose';
      body.innerHTML = `
        <form class="mail-compose" data-mail-compose-form>
          <input class="module-input" name="to" type="email" placeholder="收件人（多个用逗号隔开）" required>
          <input class="module-input" name="subject" placeholder="主题" required>
          <textarea class="module-input" name="body" rows="6" placeholder="正文…"></textarea>
          <div class="mail-compose-foot">
            <button class="module-icon-button" type="button" data-mail-back title="返回">←</button>
            <button class="module-primary-button" type="submit">发送（${esc(acc ? acc.name : '')}）</button>
          </div>
        </form>`;
    }

    function renderAddAccount() {
      view = 'addAccount';
      body.innerHTML = `
        <form class="mail-add" data-mail-add-form>
          <input class="module-input" name="name" placeholder="备注名，如「我的 Gmail」" required>
          <input class="module-input" name="username" type="email" placeholder="邮箱地址（登录账号）" required>
          <input class="module-input" name="password" type="password" placeholder="客户端授权码（不是登录密码）" required>
          <div class="mail-two"><input class="module-input" name="imap_host" placeholder="收件服务器 imap.xxx.com" required><input class="module-input" name="imap_port" type="number" placeholder="993" value="993"></div>
          <div class="mail-two"><input class="module-input" name="smtp_host" placeholder="发件服务器 smtp.xxx.com" required><input class="module-input" name="smtp_port" type="number" placeholder="465" value="465"></div>
          <div class="mail-compose-foot">
            <button class="module-icon-button" type="button" data-mail-back title="返回">←</button>
            <button class="module-primary-button" type="submit">保存并验证</button>
          </div>
        </form>`;
    }

    element.addEventListener('click', (event) => {
      const open = event.target.closest('[data-mail-open]');
      if (open) { openMessage(open.dataset.mailOpen); return; }
      const back = event.target.closest('[data-mail-back]');
      if (back) { loadInbox(); return; }
      if (event.target.closest('[data-mail-refresh]')) { loadInbox(); return; }
      if (event.target.closest('[data-mail-compose]')) { renderCompose(); return; }
      if (event.target.closest('[data-mail-add]')) { renderAddAccount(); return; }
    });

    accountSelect.addEventListener('change', () => { currentId = Number(accountSelect.value); loadInbox(); });

    // 写信提交
    body.addEventListener('submit', async (event) => {
      const composeForm = event.target.closest('[data-mail-compose-form]');
      if (composeForm) {
        event.preventDefault();
        const acc = currentById();
        if (!acc) return;
        const f = composeForm.elements;
        try {
          await ctx.api('/api/mail/send', 'POST', { account: acc.id, to: f.to.value.trim(), subject: f.subject.value.trim(), body: f.body.value });
          ctx.toast('已发送。');
          loadInbox();
        } catch (err) { ctx.toast(err.message || '发送失败', 'error'); }
        return;
      }
      const addForm = event.target.closest('[data-mail-add-form]');
      if (addForm) {
        event.preventDefault();
        const f = addForm.elements;
        try {
          await ctx.api('/api/mail/accounts', 'POST', {
            name: f.name.value.trim(), username: f.username.value.trim(), password: f.password.value,
            imap_host: f.imap_host.value.trim(), imap_port: Number(f.imap_port.value) || 993,
            smtp_host: f.smtp_host.value.trim(), smtp_port: Number(f.smtp_port.value) || 465,
          });
          ctx.toast('邮箱已添加。');
          await loadAccounts();
        } catch (err) { ctx.toast(err.message || '添加失败', 'error'); }
      }
    });

    loadAccounts();
    return () => { disposed = true; };
  },
};
