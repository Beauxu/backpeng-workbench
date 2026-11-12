/* 邮箱模块：多账号收信 / 读信 / 写信 / 账号管理（改/删）+ 聚合收件箱。
 * 后端走 /api/mail/*（IMAP 收 + SMTP 发，授权码加密存储）。
 * 「全部邮箱」= 聚合收件箱：所有账号并发拉取合并，按日期倒序。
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
          <button class="module-icon-button" type="button" data-mail-manage title="管理邮箱">⚙</button>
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
    let currentId = 'all'; // 'all' = 聚合收件箱
    let disposed = false;
    const esc = ctx.escape;

    function current() { return accounts.find((a) => a.id === currentId) || null; }
    function isAll() { return currentId === 'all'; }

    function renderAccounts() {
      accountRow.hidden = accounts.length <= 1;
      const options = [`<option value="all" ${isAll() ? 'selected' : ''}>全部邮箱（聚合）</option>`]
        .concat(accounts.map((a) => `<option value="${a.id}" ${currentId === a.id ? 'selected' : ''}>${esc(a.name)}（${esc(a.username)}）</option>`));
      accountSelect.innerHTML = options.join('');
    }

    async function loadAccounts(goInbox = true) {
      try {
        const data = await ctx.api('/api/mail/accounts');
        if (disposed) return;
        accounts = data.accounts || [];
        if (!accounts.length) {
          sub.textContent = '还没有邮箱';
          body.innerHTML = '<p class="module-empty">点右上角 ＋ 添加第一个邮箱（用「客户端授权码」，不是登录密码）。</p>';
          return;
        }
        renderAccounts();
        if (goInbox) await loadInbox();
      } catch (err) {
        sub.textContent = '读取失败';
        body.innerHTML = `<p class="module-empty">${esc(err.message || '读取失败')}</p>`;
      }
    }

    async function loadInbox() {
      sub.textContent = '正在收信…';
      try {
        const accountParam = isAll() ? 'all' : String(currentId);
        const data = await ctx.api(`/api/mail/inbox?account=${accountParam}&limit=${limit}`);
        if (disposed) return;
        const items = data.items || [];
        sub.textContent = isAll() ? `全部邮箱 · ${items.length} 封` : `${current()?.name || ''} · ${items.length} 封`;
        body.innerHTML = items.length
          ? `<div class="mail-list">${items.map((m) => `
              <button class="mail-item" type="button" data-mail-open="${esc(m.uid)}" data-mail-account="${m.account_id || (isAll() ? '' : currentId)}">
                <span class="mail-from">${esc(shortFrom(m.from))}</span>
                <span class="mail-subject">${esc(m.subject)}</span>
                <span class="mail-date">${esc(shortDate(m.date))}${isAll() && m.account_name ? ` · ${esc(m.account_name)}` : ''}</span>
              </button>`).join('')}</div>`
          : '<p class="module-empty">收件箱是空的。</p>';
      } catch (err) {
        sub.textContent = '收信失败';
        body.innerHTML = `<p class="module-empty">${esc(err.message || '收信失败')}</p>`;
      }
    }

    function shortFrom(from) { const m = from.match(/^([^<]+)</); return (m ? m[1].trim() : from) || from; }
    function shortDate(d) { const t = new Date(d); return isNaN(t) ? d.slice(0, 16) : `${t.getMonth() + 1}/${t.getDate()}`; }

    async function openMessage(uid, accountId) {
      const accId = accountId || currentId;
      if (!accId || accId === 'all') { ctx.toast('这封来自聚合收件箱，请切到对应邮箱再看正文。'); return; }
      body.innerHTML = '<p class="module-empty">正在打开…</p>';
      try {
        const m = await ctx.api(`/api/mail/message?account=${accId}&uid=${encodeURIComponent(uid)}`);
        if (disposed) return;
        sub.textContent = current()?.name || '';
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
      const acc = current() || accounts[0];
      body.innerHTML = `
        <form class="mail-compose" data-mail-compose-form>
          <div class="mail-two"><select class="module-input" name="fromAccount" aria-label="用哪个邮箱发">${accounts.map((a) => `<option value="${a.id}" ${acc && acc.id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
          <input class="module-input" name="to" type="email" placeholder="收件人（多个逗号隔开）" required></div>
          <input class="module-input" name="subject" placeholder="主题" required>
          <textarea class="module-input" name="body" rows="6" placeholder="正文…"></textarea>
          <div class="mail-compose-foot">
            <button class="module-icon-button" type="button" data-mail-back title="返回">←</button>
            <button class="module-primary-button" type="submit">发送</button>
          </div>
        </form>`;
    }

    function accountForm(account) {
      const a = account || {};
      return `
        <form class="mail-add" data-mail-add-form data-account-id="${a.id || ''}">
          <input class="module-input" name="name" placeholder="备注名，如「我的 Gmail」" value="${esc(a.name || '')}" required>
          <input class="module-input" name="username" type="email" placeholder="邮箱地址（登录账号）" value="${esc(a.username || '')}" required>
          <input class="module-input" name="password" type="password" placeholder="${a.id ? '授权码（留空 = 不变）' : '客户端授权码（不是登录密码）'}" ${a.id ? '' : 'required'}>
          <div class="mail-two"><input class="module-input" name="imap_host" placeholder="收件服务器 imap.xxx.com" value="${esc(a.imap_host || '')}" required><input class="module-input" name="imap_port" type="number" placeholder="993" value="${a.imap_port || 993}"></div>
          <div class="mail-two"><input class="module-input" name="smtp_host" placeholder="发件服务器 smtp.xxx.com" value="${esc(a.smtp_host || '')}" required><input class="module-input" name="smtp_port" type="number" placeholder="465" value="${a.smtp_port || 465}"></div>
          <div class="mail-compose-foot">
            <button class="module-icon-button" type="button" data-mail-back title="返回">←</button>
            <button class="module-primary-button" type="submit">${a.id ? '保存修改' : '保存'}</button>
          </div>
        </form>`;
    }

    function renderManage() {
      sub.textContent = '管理邮箱';
      body.innerHTML = accounts.length
        ? `<div class="mail-manage-list">${accounts.map((a) => `
            <div class="mail-manage-row">
              <div class="mail-manage-copy"><strong>${esc(a.name)}</strong><small>${esc(a.username)}</small></div>
              <button class="module-icon-button" type="button" data-mail-edit="${a.id}" title="修改">✎</button>
              <button class="module-icon-button module-tile-button-danger" type="button" data-mail-del="${a.id}" title="删除">×</button>
            </div>`).join('')}</div>`
        : '<p class="module-empty">还没有邮箱。</p>';
    }

    element.addEventListener('click', async (event) => {
      const open = event.target.closest('[data-mail-open]');
      if (open) { openMessage(open.dataset.mailOpen, open.dataset.mailAccount); return; }
      if (event.target.closest('[data-mail-back]')) { loadInbox(); return; }
      if (event.target.closest('[data-mail-refresh]')) { loadInbox(); return; }
      if (event.target.closest('[data-mail-compose]')) { renderCompose(); return; }
      if (event.target.closest('[data-mail-add]')) { body.innerHTML = accountForm(null); sub.textContent = '添加邮箱'; return; }
      if (event.target.closest('[data-mail-manage]')) { renderManage(); return; }
      const editBtn = event.target.closest('[data-mail-edit]');
      if (editBtn) {
        const acc = accounts.find((a) => a.id === Number(editBtn.dataset.mailEdit));
        if (acc) { body.innerHTML = accountForm(acc); sub.textContent = '修改邮箱'; }
        return;
      }
      const delBtn = event.target.closest('[data-mail-del]');
      if (delBtn) {
        if (!confirm('删除这个邮箱账号？（只删配置，不影响服务器上的邮件）')) return;
        try {
          await ctx.api(`/api/mail/accounts/${delBtn.dataset.mailDel}`, 'DELETE');
          ctx.toast('已删除。');
          if (currentId === Number(delBtn.dataset.mailDel)) currentId = 'all';
          await loadAccounts();
        } catch (err) { ctx.toast(err.message || '删除失败', 'error'); }
      }
    });

    accountSelect.addEventListener('change', () => {
      currentId = accountSelect.value === 'all' ? 'all' : Number(accountSelect.value);
      loadInbox();
    });

    body.addEventListener('submit', async (event) => {
      const composeForm = event.target.closest('[data-mail-compose-form]');
      if (composeForm) {
        event.preventDefault();
        const f = composeForm.elements;
        try {
          await ctx.api('/api/mail/send', 'POST', { account: Number(f.fromAccount.value), to: f.to.value.trim(), subject: f.subject.value.trim(), body: f.body.value });
          ctx.toast('已发送。');
          loadInbox();
        } catch (err) { ctx.toast(err.message || '发送失败', 'error'); }
        return;
      }
      const addForm = event.target.closest('[data-mail-add-form]');
      if (addForm) {
        event.preventDefault();
        const f = addForm.elements;
        const accountId = addForm.dataset.accountId;
        const payload = {
          name: f.name.value.trim(), username: f.username.value.trim(), password: f.password.value,
          imap_host: f.imap_host.value.trim(), imap_port: Number(f.imap_port.value) || 993,
          smtp_host: f.smtp_host.value.trim(), smtp_port: Number(f.smtp_port.value) || 465,
        };
        try {
          if (accountId) {
            await ctx.api(`/api/mail/accounts/${accountId}`, 'PUT', payload);
            ctx.toast('已保存。');
          } else {
            await ctx.api('/api/mail/accounts', 'POST', payload);
            ctx.toast('邮箱已添加。');
          }
          await loadAccounts();
        } catch (err) { ctx.toast(err.message || '保存失败', 'error'); }
      }
    });

    loadAccounts();
    return () => { disposed = true; };
  },
};
