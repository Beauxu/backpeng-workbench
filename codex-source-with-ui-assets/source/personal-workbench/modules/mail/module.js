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
          <button class="module-icon-button" type="button" data-mail-refresh title="刷新">${ctx.icon('refreshCw')}</button>
          <button class="module-icon-button" type="button" data-mail-compose title="写信">${ctx.icon('penLine')}</button>
          <button class="module-icon-button" type="button" data-mail-manage title="管理邮箱">${ctx.icon('settings')}</button>
          <button class="module-icon-button" type="button" data-mail-add title="添加邮箱">${ctx.icon('plus')}</button>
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
    let view = 'inbox';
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

    function skeletonRows() {
      return `<div class="mail-list">${Array.from({ length: 6 }, () => '<div class="mail-skel"><i></i><i></i></div>').join('')}</div>`;
    }

    async function loadInbox(silent = false) {
      view = 'inbox';
      if (!silent) sub.textContent = '正在收信…';
      // 首次加载给骨架屏；静默刷新（自动轮询/手动刷新）不清空旧内容，避免闪
      const hadContent = body.querySelector('.mail-list');
      if (!hadContent) body.innerHTML = skeletonRows();
      try {
        const accountParam = isAll() ? 'all' : String(currentId);
        const data = await ctx.api(`/api/mail/inbox?account=${accountParam}&limit=${limit}`);
        if (disposed) return;
        const items = data.items || [];
        const failed = data.failed || [];
        sub.textContent = isAll() ? `全部邮箱 · ${items.length} 封` : `${current()?.name || ''} · ${items.length} 封`;
        const failNote = failed.length ? `<p class="mail-failnote">「${esc(failed.join('、'))}」这次没连上，其他邮箱不受影响。</p>` : '';
        body.innerHTML = (items.length
          ? `<div class="mail-list">${items.map((m) => `
              <button class="mail-item ${m.seen ? '' : 'unread'}" type="button" data-mail-open="${esc(m.uid)}" data-mail-account="${m.account_id || (isAll() ? '' : currentId)}">
                <span class="mail-from">${m.seen ? '' : '<i class="mail-dot"></i>'}${esc(shortFrom(m.from))}</span>
                <span class="mail-subject">${esc(m.subject)}</span>
                <span class="mail-date">${esc(shortDate(m.date))}${isAll() && m.account_name ? ` · ${esc(m.account_name)}` : ''}</span>
              </button>`).join('')}</div>`
          : '<p class="module-empty">收件箱是空的。</p>') + failNote;
      } catch (err) {
        sub.textContent = '收信失败';
        if (!hadContent) body.innerHTML = `<p class="module-empty">${esc(err.message || '收信失败')}</p>`;
      }
    }

    function arrayBufferToBase64(buf) {
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    }

    function shortFrom(from) { const m = from.match(/^([^<]+)</); return (m ? m[1].trim() : from) || from; }
    function shortDate(d) { const t = new Date(d); return isNaN(t) ? d.slice(0, 16) : `${t.getMonth() + 1}/${t.getDate()}`; }

    async function openMessage(uid, accountId) {
      const accId = accountId || currentId;
      if (!accId || accId === 'all') { ctx.toast('这封来自聚合收件箱，请切到对应邮箱再看正文。'); return; }
      view = 'message';
      body.innerHTML = '<p class="module-empty">正在打开…</p>';
      // 总览上没有身份上下文，读信时提前把身份列表拿来给「＋待办」用
      let identities = [];
      if (isAll() || !ctx.identity) {
        try { identities = (await ctx.api('/api/data')).identities || []; } catch { /* 忽略 */ }
      }
      try {
        const m = await ctx.api(`/api/mail/message?account=${accId}&uid=${encodeURIComponent(uid)}`);
        if (disposed) return;
        sub.textContent = current()?.name || '';
        const htmlPart = m.html
          ? `<iframe class="mail-html-frame" sandbox="allow-popups" title="邮件正文" src="/api/mail/message-html?account=${accId}&uid=${encodeURIComponent(uid)}"></iframe>`
          : `<pre class="mail-message-body">${esc(m.body || '(无正文)')}</pre>`;
        const attachments = (m.attachments || []).length
          ? `<div class="mail-attach-list"><strong>附件（${m.attachments.length}）</strong>${m.attachments.map((a) => `
              <a class="mail-attach" href="/api/mail/attachment?account=${accId}&uid=${encodeURIComponent(uid)}&index=${a.index}" download="${esc(a.filename)}">
                📎 ${esc(a.filename)} <small>${formatSize(a.size)}</small></a>`).join('')}</div>`
          : '';
        body.innerHTML = `
          <div class="mail-message">
            <div class="mail-message-head">
              <button class="module-icon-button" type="button" data-mail-back title="返回">${ctx.icon('arrowLeft')}</button>
              <div class="mail-message-meta">
                <strong>${esc(m.subject)}</strong>
                <small>${esc(m.from)} · ${esc(m.date)}</small>
              </div>
              <button class="sp-add-btn mail-add-task" type="button" data-mail-add-task="${esc(m.subject)}">＋待办</button>
            </div>
            ${(!ctx.identity) ? `<div class="mail-task-target">加到身份：<select class="module-input" data-mail-task-identity>${identities.map((i) => `<option value="${Number(i.id)}">${esc(i.name)}</option>`).join('')}</select></div>` : ''}
            ${htmlPart}
            ${attachments}
          </div>`;
      } catch (err) {
        body.innerHTML = `<p class="module-empty">${esc(err.message || '读取失败')}</p>`;
      }
    }

    function formatSize(n) {
      n = Number(n) || 0;
      if (n > 1048576) return (n / 1048576).toFixed(1) + ' MB';
      if (n > 1024) return Math.round(n / 1024) + ' KB';
      return n + ' B';
    }

    function renderCompose() {
      view = 'compose';
      const acc = current() || accounts[0];
      body.innerHTML = `
        <form class="mail-compose" data-mail-compose-form>
          <div class="mail-two"><select class="module-input" name="fromAccount" aria-label="用哪个邮箱发">${accounts.map((a) => `<option value="${a.id}" ${acc && acc.id === a.id ? 'selected' : ''}>${esc(a.name)}</option>`).join('')}</select>
          <input class="module-input" name="to" type="email" placeholder="收件人（多个逗号隔开）" required></div>
          <input class="module-input" name="subject" placeholder="主题" required>
          <textarea class="module-input" name="body" rows="6" placeholder="正文…"></textarea>
          <label class="mail-attach-pick"><input type="file" name="files" multiple hidden><span>📎 添加附件（单个 ≤10MB）</span><span data-mail-files class="mail-files"></span></label>
          <div class="mail-compose-foot">
            <button class="module-icon-button" type="button" data-mail-back title="返回">${ctx.icon('arrowLeft')}</button>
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
            <button class="module-icon-button" type="button" data-mail-back title="返回">${ctx.icon('arrowLeft')}</button>
            <button class="module-primary-button" type="submit">${a.id ? '保存修改' : '保存'}</button>
          </div>
        </form>`;
    }

    function renderManage() {
      view = 'manage';
      sub.textContent = '管理邮箱';
      body.innerHTML = accounts.length
        ? `<div class="mail-manage-list">${accounts.map((a) => `
            <div class="mail-manage-row">
              <div class="mail-manage-copy"><strong>${esc(a.name)}</strong><small>${esc(a.username)}</small></div>
              <button class="module-icon-button" type="button" data-mail-edit="${a.id}" title="修改">✎</button>
              <button class="module-icon-button module-tile-button-danger" type="button" data-mail-del="${a.id}" title="删除">${ctx.icon('trash2')}</button>
            </div>`).join('')}</div>`
        : '<p class="module-empty">还没有邮箱。</p>';
    }

    element.addEventListener('click', async (event) => {
      const addTask = event.target.closest('[data-mail-add-task]');
      if (addTask) {
        const title = addTask.dataset.mailAddTask;
        // 身份页直接归当前身份；总览用读信页里的下拉选
        let identityId = ctx.identity ? Number(ctx.identity.id) : 0;
        if (!identityId) {
          const sel = body.querySelector('[data-mail-task-identity]');
          identityId = sel ? Number(sel.value) : 0;
        }
        if (!identityId) { ctx.toast('选择归属身份。', 'error'); return; }
        addTask.disabled = true;
        try {
          await ctx.api('/api/tasks', 'POST', { identity_id: identityId, title, due_at: '' });
          ctx.toast('已加入待办。');
        } catch (err) { ctx.toast(err.message || '加入失败', 'error'); }
        finally { addTask.disabled = false; }
        return;
      }
      const open = event.target.closest('[data-mail-open]');
      if (open) { openMessage(open.dataset.mailOpen, open.dataset.mailAccount); return; }
      if (event.target.closest('[data-mail-back]')) { loadInbox(); return; }
      if (event.target.closest('[data-mail-refresh]')) { loadInbox(); return; }
      if (event.target.closest('[data-mail-compose]')) { renderCompose(); return; }
      if (event.target.closest('[data-mail-add]')) { view = 'addAccount'; body.innerHTML = accountForm(null); sub.textContent = '添加邮箱'; return; }
      if (event.target.closest('[data-mail-manage]')) { renderManage(); return; }
      const editBtn = event.target.closest('[data-mail-edit]');
      if (editBtn) {
        const acc = accounts.find((a) => a.id === Number(editBtn.dataset.mailEdit));
        if (acc) { view = 'addAccount'; body.innerHTML = accountForm(acc); sub.textContent = '修改邮箱'; }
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
        // 附件转 base64（单个 ≤10MB）
        const files = [...(f.files?.files || [])];
        const attachments = [];
        for (const file of files) {
          if (file.size > 10 * 1024 * 1024) { ctx.toast(`${file.name} 超过 10MB，没带上`, 'error'); continue; }
          const buf = await file.arrayBuffer();
          attachments.push({ name: file.name, type: file.type || 'application/octet-stream', content_base64: arrayBufferToBase64(buf) });
        }
        try {
          await ctx.api('/api/mail/send', 'POST', { account: Number(f.fromAccount.value), to: f.to.value.trim(), subject: f.subject.value.trim(), body: f.body.value, attachments });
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

    // 附件选择后显示文件名
    body.addEventListener('change', (event) => {
      if (event.target.matches('input[type="file"][name="files"]')) {
        const label = body.querySelector('[data-mail-files]');
        const files = [...(event.target.files || [])];
        if (label) label.textContent = files.length ? ' · ' + files.map((f) => f.name).join('、') : '';
      }
    });

    // 近实时收件：停在收件箱视图时每 60 秒自动拉一次（真正的推送要用 IMAP IDLE，后面有需要再说）
    const refreshTimer = setInterval(() => {
      if (!disposed && view === 'inbox') loadInbox(true);
    }, 30000);

    loadAccounts();
    return () => { disposed = true; clearInterval(refreshTimer); };
  },
};
