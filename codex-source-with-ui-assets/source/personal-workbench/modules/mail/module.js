/* 邮箱模块：多账号收信 / 读信 / 写信 / 回复 / 转发 / AI 翻译 / 账号管理。
 * 后端走 /api/mail/*（IMAP 收 + SMTP 发，授权码加密存储）。
 * 「全部邮箱」= 聚合收件箱：所有账号并发拉取合并，按日期倒序。
 * 界面参考 Gmail：左侧邮箱导航 + 列表 + 阅读页，写信用右下角浮层。
 */

const MAIL_PRESETS = [
  {
    test: /@(gmail|googlemail)\.com$/i,
    imap: 'imap.gmail.com', imapPort: 993, smtp: 'smtp.gmail.com', smtpPort: 465,
    hint: 'Gmail：先开启两步验证，再生成「应用专用密码」；登录密码不能用。',
  },
  {
    test: /@(outlook|hotmail|live|msn)\.com$/i,
    imap: 'outlook.office365.com', imapPort: 993, smtp: 'smtp-mail.outlook.com', smtpPort: 587,
    hint: 'Outlook：部分账号要求 OAuth；先用应用密码/授权码试，失败的话需要另接 OAuth。',
  },
  {
    test: /@(qq|foxmail)\.com$/i,
    imap: 'imap.qq.com', imapPort: 993, smtp: 'smtp.qq.com', smtpPort: 465,
    hint: 'QQ 邮箱：在设置里开启 IMAP/SMTP，并使用生成的授权码。',
  },
  {
    test: /@163\.com$/i,
    imap: 'imap.163.com', imapPort: 993, smtp: 'smtp.163.com', smtpPort: 465,
    hint: '163 邮箱：开启 IMAP/SMTP 后使用客户端授权码。',
  },
  {
    test: /@126\.com$/i,
    imap: 'imap.126.com', imapPort: 993, smtp: 'smtp.126.com', smtpPort: 465,
    hint: '126 邮箱：开启 IMAP/SMTP 后使用客户端授权码。',
  },
  {
    test: /@yeah\.net$/i,
    imap: 'imap.yeah.net', imapPort: 993, smtp: 'smtp.yeah.net', smtpPort: 465,
    hint: 'Yeah 邮箱：开启 IMAP/SMTP 后使用客户端授权码。',
  },
  {
    test: /@(icloud|me|mac)\.com$/i,
    imap: 'imap.mail.me.com', imapPort: 993, smtp: 'smtp.mail.me.com', smtpPort: 587,
    hint: 'iCloud：需要 Apple ID 的「App 专用密码」，不是 Apple ID 登录密码。',
  },
  {
    test: /@yahoo\.com$/i,
    imap: 'imap.mail.yahoo.com', imapPort: 993, smtp: 'smtp.mail.yahoo.com', smtpPort: 465,
    hint: 'Yahoo：需要在账号安全设置里生成 App Password。',
  },
];

export default {
  id: 'mail',
  apiVersion: 2,

  render(ctx) {
    const settings = ctx.settings || {};
    const root = document.createElement('article');
    root.className = 'module-card mail-card';
    root.innerHTML = `
      <div class="module-card-head mail-head">
        <div class="mail-heading">
          <h3 class="module-card-title">${ctx.escape(ctx.config?.label || settings.title || '邮箱')}</h3>
          <p class="module-card-sub" data-mail-sub>读取中…</p>
        </div>
        <div class="mail-actions">
          <button class="module-icon-button" type="button" data-mail-manage title="管理邮箱">${ctx.icon('settings')}</button>
          <button class="module-icon-button" type="button" data-mail-add title="添加邮箱">${ctx.icon('plus')}</button>
        </div>
      </div>
      <div class="mail-app">
        <aside class="mail-rail" data-mail-rail aria-label="邮箱账号"></aside>
        <section class="mail-main">
          <div class="mail-toolbar">
            <label class="mail-search">
              <span class="mail-search-icon" aria-hidden="true">${ctx.icon('search')}</span>
              <input type="search" data-mail-search placeholder="搜索当前收件箱" aria-label="搜索当前收件箱" autocomplete="off">
            </label>
            <button class="mail-toolbar-button" type="button" data-mail-refresh title="刷新收件箱">${ctx.icon('refreshCw')}<span>刷新</span></button>
            <button class="mail-toolbar-button" type="button" data-mail-mark-all title="把当前收件箱的未读邮件全部标为已读"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 7 17l-5-5"/><path d="m22 10-7.5 7.5L13 16"/></svg><span>一键已读</span></button>
          </div>
          <div class="mail-body" data-mail-body><p class="module-empty">读取中…</p></div>
        </section>
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const sub = element.querySelector('[data-mail-sub]');
    const body = element.querySelector('[data-mail-body]');
    const rail = element.querySelector('[data-mail-rail]');
    const searchInput = element.querySelector('[data-mail-search]');
    const settings = ctx.settings || {};
    const limit = Math.max(1, Math.min(50, Number(settings.limit) || 15));

    let accounts = [];
    let currentId = 'all'; // 'all' = 聚合收件箱
    let view = 'inbox';
    let disposed = false;
    let opened = null; // { uid, accountId, accountName, message, translations }
    let currentItems = [];
    let failedAccounts = [];
    let unreadCounts = {};
    let searchQuery = '';
    let composeOpen = false;
    let loadToken = 0;
    let translationSettings = null;
    const esc = ctx.escape;

    const translateTargets = [
      ['zh-CN', '简体中文'], ['zh-TW', '繁體中文'], ['en', 'English'],
      ['ja', '日本語'], ['ko', '한국어'], ['fr', 'Français'],
      ['de', 'Deutsch'], ['es', 'Español'], ['ru', 'Русский'],
    ];

    function current() { return accounts.find((a) => a.id === currentId) || null; }
    function isAll() { return currentId === 'all'; }
    function shortFrom(from) { const m = String(from || '').match(/^([^<]+)</); return (m ? m[1].trim() : String(from || '')) || '未知发件人'; }
    function shortDate(d) {
      const t = new Date(d);
      if (isNaN(t)) return String(d || '').slice(0, 16);
      const now = new Date();
      if (t.toDateString() === now.toDateString()) return `${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`;
      if (t.getFullYear() === now.getFullYear()) return `${t.getMonth() + 1}/${t.getDate()}`;
      return `${t.getFullYear()}/${t.getMonth() + 1}/${t.getDate()}`;
    }
    function longDate(d) { const t = new Date(d); if (isNaN(t)) return String(d || ''); return `${t.getMonth() + 1}月${t.getDate()}日 ${String(t.getHours()).padStart(2, '0')}:${String(t.getMinutes()).padStart(2, '0')}`; }
    function addressOf(from) { const m = String(from || '').match(/<([^>]+)>/); return (m ? m[1] : String(from || '')).trim(); }
    function initialOf(value) { return (String(value || '?').trim().slice(0, 1) || '?').toUpperCase(); }
    function avatarColor(seed) {
      let h = 0;
      for (const ch of String(seed || '?')) h = (h * 31 + ch.charCodeAt(0)) % 360;
      return `hsl(${h} 42% 48%)`;
    }

    function renderAccounts() {
      if (!rail) return;
      const totalUnread = accounts.reduce((sum, a) => sum + (unreadCounts[a.id] || 0), 0);
      rail.innerHTML = `
        <button class="mail-rail-compose" type="button" data-mail-compose>${ctx.icon('penLine')}<span>写信</span></button>
        <button class="mail-rail-item ${isAll() ? 'active' : ''}" type="button" data-mail-account-pick="all" title="所有邮箱合在一起" aria-label="全部邮箱${totalUnread ? `，${totalUnread} 封未读` : ''}">
          <span class="mail-rail-all" aria-hidden="true">${ctx.icon('mail')}</span>
          <span class="mail-rail-name">全部邮箱</span>
          ${totalUnread ? `<span class="mail-badge">${totalUnread > 99 ? '99+' : totalUnread}</span>` : ''}
        </button>
        <div class="mail-rail-label">邮箱</div>
        ${accounts.length ? accounts.map((a) => {
          const count = unreadCounts[a.id] || 0;
          return `<button class="mail-rail-item mail-rail-account ${currentId === a.id ? 'active' : ''}" type="button" data-mail-account-pick="${a.id}" title="${esc(a.username)}" aria-label="${esc(a.name)}${count ? `，${count} 封未读` : ''}">
            <span class="mail-avatar mail-avatar-sm" style="--avatar-bg:${avatarColor(a.name || a.username)}">${esc(initialOf(a.name || a.username))}</span>
            <span class="mail-rail-name">${esc(a.name)}</span>
            ${count ? `<span class="mail-badge">${count > 99 ? '99+' : count}</span>` : ''}
          </button>`;
        }).join('') : '<p class="mail-rail-empty">还没有邮箱</p>'}
        <button class="mail-rail-manage" type="button" data-mail-manage>管理邮箱</button>`;
    }

    async function loadAccounts(goInbox = true) {
      try {
        const data = await ctx.api('/api/mail/accounts');
        if (disposed) return;
        accounts = data.accounts || [];
        if (currentId !== 'all' && !accounts.some((a) => a.id === currentId)) currentId = 'all';
        renderAccounts();
        if (!accounts.length) {
          sub.textContent = '还没有邮箱';
          if (view === 'manage') {
            await renderManage();
            return;
          }
          body.innerHTML = '<p class="module-empty">点右上角 ＋ 添加第一个邮箱（用「客户端授权码」，不是登录密码）。</p>';
          return;
        }
        if (goInbox) await loadInbox();
      } catch (err) {
        sub.textContent = '读取失败';
        body.innerHTML = `<p class="module-empty">${esc(err.message || '读取失败')}</p>`;
      }
    }

    function skeletonRows() {
      return `<div class="mail-list">${Array.from({ length: 6 }, () => '<div class="mail-skel"><i></i><i></i></div>').join('')}</div>`;
    }

    function updateUnreadCounts(items) {
      if (isAll()) {
        const counts = {};
        for (const m of items) if (!m.seen) counts[m.account_id] = (counts[m.account_id] || 0) + 1;
        unreadCounts = counts;
      } else {
        // 切到单账号时只更新这个账号的角标，保留其他账号上次的未读数；
        // 否则「全部邮箱」的总数会被当前页错误地缩小。
        unreadCounts[currentId] = items.filter((m) => !m.seen).length;
      }
      renderAccounts();
    }

    function noResultsMarkup() {
      return `<div class="mail-empty-state">
        <strong>没有匹配「${esc(searchQuery)}」的邮件</strong>
        <span>只搜索当前已加载的这一页收件箱。</span>
        <button class="mail-text-button" type="button" data-mail-clear-search>清除搜索</button>
      </div>`;
    }

    function renderList(items) {
      if (view !== 'inbox') return;
      const q = searchQuery.trim().toLowerCase();
      const shown = q
        ? items.filter((m) => `${m.from || ''} ${m.subject || ''} ${m.account_name || ''}`.toLowerCase().includes(q))
        : items;
      const failNote = failedAccounts.length
        ? `<p class="mail-failnote">「${esc(failedAccounts.join('、'))}」这次没连上，其他邮箱不受影响。</p>`
        : '';

      if (!items.length) {
        body.innerHTML = `<div class="mail-empty-state"><strong>收件箱是空的</strong><span>新邮件进来后会出现在这里。</span></div>${failNote}`;
        return;
      }
      if (!shown.length) {
        body.innerHTML = noResultsMarkup() + failNote;
        return;
      }

      body.innerHTML = `<div class="mail-list">${shown.map((m) => {
        const accountId = m.account_id || (isAll() ? '' : currentId);
        const accountName = m.account_name || '';
        const fromLabel = shortFrom(m.from);
        const subject = m.subject || '(无主题)';
        return `<button class="mail-item ${m.seen ? '' : 'unread'}" type="button" data-mail-open="${esc(m.uid)}" data-mail-account="${esc(accountId)}" data-mail-account-name="${esc(accountName)}">
          <span class="mail-avatar" style="--avatar-bg:${avatarColor(fromLabel)}">${esc(initialOf(fromLabel))}</span>
          <span class="mail-item-copy">
            <span class="mail-item-line">
              <span class="mail-from">${m.seen ? '' : '<i class="mail-unread-dot" aria-label="未读"></i>'}${esc(fromLabel)}</span>
              <span class="mail-item-meta">${isAll() && accountName ? `<span class="mail-account-chip">${esc(accountName)}</span>` : ''}<span class="mail-date">${esc(shortDate(m.date))}</span></span>
            </span>
            <span class="mail-subject">${esc(subject)}</span>
          </span>
        </button>`;
      }).join('')}</div>${failNote}`;
    }

    async function loadInbox(silent = false, force = false) {
      view = 'inbox';
      opened = null;
      const token = ++loadToken;
      if (!silent) sub.textContent = force ? '正在刷新…' : '正在收信…';
      const hadContent = body.querySelector('.mail-list, .mail-empty-state');
      if (!hadContent) body.innerHTML = skeletonRows();
      try {
        const accountParam = isAll() ? 'all' : String(currentId);
        const data = await ctx.api(`/api/mail/inbox?account=${accountParam}&limit=${limit}${force ? '&refresh=1' : ''}`);
        if (disposed || token !== loadToken || view !== 'inbox') return;
        const items = data.items || [];
        failedAccounts = data.failed || [];
        currentItems = items;
        updateUnreadCounts(items);
        const unread = items.filter((m) => !m.seen).length;
        const scope = isAll() ? '全部邮箱' : (current()?.name || '');
        sub.textContent = `${scope} · ${items.length} 封${unread ? ` · 本页 ${unread} 未读` : ''}`;
        renderList(items);
      } catch (err) {
        if (disposed || token !== loadToken) return;
        sub.textContent = '收信失败';
        if (!hadContent) body.innerHTML = `<p class="module-empty">${esc(err.message || '收信失败')}</p>`;
      }
    }

    async function markAllSeen(button) {
      if (!accounts.length) { ctx.toast('先添加一个邮箱。', 'error'); return; }
      const scope = isAll() ? '全部邮箱' : (current()?.name || '当前邮箱');
      if (button) button.disabled = true;
      try {
        const data = await ctx.api('/api/mail/mark-all-seen', 'POST', { account: isAll() ? 'all' : currentId });
        const marked = Number(data.marked) || 0;
        const failed = data.failed || [];
        if (failed.length) {
          ctx.toast(`已标记 ${marked} 封为已读；「${failed.join('、')}」这次没连上。`, 'error');
        } else if (marked) {
          ctx.toast(`已把${scope}的 ${marked} 封未读标为已读。`);
        } else {
          ctx.toast(`${scope}没有未读邮件。`);
        }
        await loadInbox(true, true);
      } catch (err) {
        ctx.toast(err.message || '标记已读失败', 'error');
      } finally {
        if (button) button.disabled = false;
      }
    }

    function arrayBufferToBase64(buf) {
      const bytes = new Uint8Array(buf);
      let binary = '';
      for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
      return btoa(binary);
    }

    async function openMessage(uid, accountId, accountName) {
      const accId = accountId || currentId;
      if (!accId || accId === 'all') { ctx.toast('这封来自聚合收件箱，请切到对应邮箱再看正文。'); return; }
      view = 'message';
      const token = ++loadToken;
      opened = null;
      body.innerHTML = '<p class="module-empty">正在打开…</p>';
      // 总览上没有身份上下文，读信时提前把身份列表拿来给「＋待办」用
      let identities = [];
      if (isAll() || !ctx.identity) {
        try { identities = (await ctx.api('/api/data')).identities || []; } catch { /* 忽略 */ }
      }
      try {
        const m = await ctx.api(`/api/mail/message?account=${accId}&uid=${encodeURIComponent(uid)}`);
        if (disposed || token !== loadToken || view !== 'message') return;
        const label = accountName || (isAll() ? '邮件' : (current()?.name || '邮箱'));
        sub.textContent = label;
        opened = { uid, accountId: accId, accountName: label, message: m, translations: {} };
        const htmlPart = m.html
          ? `<iframe class="mail-html-frame" sandbox="allow-popups" title="邮件正文" src="/api/mail/message-html?account=${accId}&uid=${encodeURIComponent(uid)}"></iframe>`
          : `<pre class="mail-message-body">${esc(m.body || '(无正文)')}</pre>`;
        const attachments = (m.attachments || []).length
          ? `<div class="mail-attach-list"><strong>附件（${m.attachments.length}）</strong>${m.attachments.map((a) => `
              <a class="mail-attach" href="/api/mail/attachment?account=${accId}&uid=${encodeURIComponent(uid)}&index=${a.index}" download="${esc(a.filename)}">
                📎 ${esc(a.filename)} <small>${formatSize(a.size)}</small></a>`).join('')}</div>`
          : '';
        const canTranslate = Boolean(String(m.body || '').trim());
        const translateBar = canTranslate
          ? `<div class="mail-translate-bar">
              <span class="mail-translate-label">翻译</span>
              <select class="module-input mail-translate-select" data-mail-translate-target aria-label="翻译成">${translateTargets.map(([id, label]) => `<option value="${id}" ${id === 'zh-CN' ? 'selected' : ''}>${label}</option>`).join('')}</select>
              <button class="mail-text-button" type="button" data-mail-translate>翻译正文</button>
              <span class="mail-translate-status" data-mail-translate-status>Google 优先，额度用完自动切换备用服务</span>
            </div>
            <div class="mail-translation" data-mail-translation hidden></div>`
          : `<p class="mail-translate-note">这封邮件没有可提取的文本正文，暂时无法翻译。</p>`;
        const fromLabel = shortFrom(m.from);
        body.innerHTML = `
          <div class="mail-read">
            <div class="mail-read-toolbar">
              <button class="mail-back-button" type="button" data-mail-back title="返回收件箱">${ctx.icon('arrowLeft')}<span>收件箱</span></button>
              <div class="mail-read-actions">
                <button class="mail-action-button" type="button" data-mail-reply>回复</button>
                <button class="mail-action-button" type="button" data-mail-forward>转发</button>
                <button class="mail-action-button" type="button" data-mail-add-task="${esc(m.subject)}">＋待办</button>
              </div>
            </div>
            <div class="mail-read-header">
              <div class="mail-read-subject-row">
                <h2>${esc(m.subject || '(无主题)')}</h2>
                ${label && isAll() ? `<span class="mail-account-chip">${esc(label)}</span>` : ''}
              </div>
              <div class="mail-read-sender">
                <span class="mail-avatar mail-avatar-lg" style="--avatar-bg:${avatarColor(fromLabel)}">${esc(initialOf(fromLabel))}</span>
                <div class="mail-read-from">
                  <strong>${esc(m.from)}</strong>
                  <small>收件人：${esc(m.to || '我')}</small>
                </div>
                <time title="${esc(m.date)}">${esc(longDate(m.date))}</time>
              </div>
            </div>
            ${(!ctx.identity) ? `<div class="mail-task-target">加到身份：<select class="module-input" data-mail-task-identity>${identities.map((i) => `<option value="${Number(i.id)}">${esc(i.name)}</option>`).join('')}</select></div>` : ''}
            ${translateBar}
            <div class="mail-read-body">${htmlPart}${attachments}</div>
          </div>`;
      } catch (err) {
        if (disposed || token !== loadToken) return;
        body.innerHTML = `<p class="module-empty">${esc(err.message || '读取失败')}</p>`;
      }
    }

    function formatSize(n) {
      n = Number(n) || 0;
      if (n > 1048576) return (n / 1048576).toFixed(1) + ' MB';
      if (n > 1024) return Math.round(n / 1024) + ' KB';
      return n + ' B';
    }

    function renderTranslation(data) {
      if (!opened) return;
      const panel = body.querySelector('[data-mail-translation]');
      if (!panel) return;
      panel.hidden = false;
      panel.innerHTML = `
        <div class="mail-translation-head">
          <strong>译文 · ${esc(data.target_label || data.target || '')}</strong>
          <small>${esc(data.provider_label || data.model || '翻译服务')} · 原文未改动</small>
        </div>
        ${data.subject ? `<div class="mail-translation-subject">${esc(data.subject)}</div>` : ''}
        <div class="mail-translation-body">${esc(data.body || '(无正文)')}</div>
        ${data.truncated ? '<p class="mail-translate-note">正文较长，只翻译了前面一部分。</p>' : ''}`;
    }

    async function translateMessage() {
      if (!opened) return;
      const target = body.querySelector('[data-mail-translate-target]')?.value || 'zh-CN';
      const button = body.querySelector('[data-mail-translate]');
      const status = body.querySelector('[data-mail-translate-status]');
      const m = opened.message;
      if (opened.translations[target]) {
        renderTranslation(opened.translations[target]);
        if (status) status.textContent = '已显示缓存译文';
        return;
      }
      if (!String(m.body || '').trim()) { ctx.toast('这封邮件没有可翻译的文本正文。', 'error'); return; }
      if (button) { button.disabled = true; button.textContent = '翻译中…'; }
      if (status) status.textContent = '正在调用免费翻译服务…';
      try {
        const data = await ctx.api('/api/mail/translate', 'POST', {
          subject: m.subject || '', text: m.body || '', target,
        });
        opened.translations[target] = data;
        renderTranslation(data);
        if (status) status.textContent = data.truncated ? '译文已生成（正文较长，只翻译了前面一部分）' : '译文已生成';
      } catch (err) {
        if (status) status.textContent = err.message || '翻译失败';
        ctx.toast(err.message || '翻译失败', 'error');
      } finally {
        if (button) { button.disabled = false; button.textContent = '翻译正文'; }
      }
    }

    function composeBodyFor(message) {
      const header = `\n\n--- 原邮件 ---\n发件人：${message.from || ''}\n时间：${message.date || ''}\n\n`;
      return header + (message.body || '');
    }

    function closeCompose() {
      const overlay = element.querySelector('[data-mail-compose-overlay]');
      if (overlay) overlay.remove();
      composeOpen = false;
    }

    function renderCompose(prefill = {}) {
      if (!accounts.length) { ctx.toast('先添加一个邮箱。', 'error'); return; }
      closeCompose();
      const acc = accounts.find((a) => a.id === Number(prefill.accountId)) || current() || accounts[0];
      const isReply = prefill.mode === 'reply';
      const isForward = prefill.mode === 'forward';
      const title = isReply ? '回复邮件' : isForward ? '转发邮件' : '新邮件';
      const overlay = document.createElement('div');
      overlay.className = 'mail-compose-overlay';
      overlay.setAttribute('data-mail-compose-overlay', '');
      overlay.innerHTML = `
        <form class="mail-compose-window" data-mail-compose-form>
          <div class="mail-compose-head">
            <strong>${title}</strong>
            <button class="mail-compose-close" type="button" data-mail-compose-close aria-label="关闭">×</button>
          </div>
          <div class="mail-compose-fields">
            <div class="mail-compose-field mail-compose-from">
              <label>发件人</label>
              <select class="module-input" name="fromAccount" aria-label="用哪个邮箱发">${accounts.map((a) => `<option value="${a.id}" ${acc && acc.id === a.id ? 'selected' : ''}>${esc(a.name)} · ${esc(a.username)}</option>`).join('')}</select>
            </div>
            <div class="mail-compose-field">
              <label>收件人</label>
              <input class="module-input" name="to" type="email" multiple placeholder="多个地址用逗号隔开" value="${esc(prefill.to || '')}" required>
            </div>
            <div class="mail-compose-cc">
              <input class="module-input" name="cc" type="email" multiple placeholder="抄送（可选）" value="${esc(prefill.cc || '')}">
              <input class="module-input" name="bcc" type="email" multiple placeholder="密送（可选）" value="${esc(prefill.bcc || '')}">
            </div>
            <input class="module-input mail-compose-subject" name="subject" placeholder="主题" value="${esc(prefill.subject || '')}" required>
            <textarea class="mail-compose-text" name="body" rows="10" placeholder="写点什么…">${esc(prefill.body || '')}</textarea>
            <input type="hidden" name="in_reply_to" value="${esc(prefill.inReplyTo || '')}">
            <input type="hidden" name="references" value="${esc(prefill.references || '')}">
            <label class="mail-attach-pick"><input type="file" name="files" multiple hidden><span>📎 添加附件（单个 ≤10MB）</span><span data-mail-files class="mail-files"></span></label>
          </div>
          <div class="mail-compose-foot">
            <button class="module-primary-button" type="submit">发送</button>
            <button class="mail-text-button" type="button" data-mail-compose-close>取消</button>
          </div>
        </form>`;
      element.appendChild(overlay);
      composeOpen = true;
      const focusTarget = overlay.querySelector(isReply || isForward ? 'textarea[name="body"]' : 'input[name="to"]');
      if (focusTarget) requestAnimationFrame(() => focusTarget.focus());
    }

    function replyOrForward(mode) {
      if (!opened) return;
      const m = opened.message;
      const quote = composeBodyFor(m);
      if (mode === 'reply') {
        const subject = /^re:/i.test(m.subject) ? m.subject : `Re: ${m.subject}`;
        renderCompose({
          accountId: opened.accountId,
          to: addressOf(m.from),
          subject,
          body: quote,
          inReplyTo: m.message_id || '',
          references: [m.references, m.message_id].filter(Boolean).join(' '),
          mode: 'reply',
        });
      } else {
        const subject = /^fwd:/i.test(m.subject) ? m.subject : `Fwd: ${m.subject}`;
        renderCompose({
          accountId: opened.accountId,
          to: '',
          subject,
          body: quote,
          mode: 'forward',
        });
      }
    }

    function presetFor(email) {
      return MAIL_PRESETS.find((p) => p.test.test(String(email || '').trim())) || null;
    }

    function applyPreset(form, force = false) {
      const preset = presetFor(form.elements.username?.value);
      const hint = form.querySelector('[data-mail-provider-hint]');
      if (!preset) {
        if (hint) hint.textContent = '没识别到服务商；请按邮箱帮助页填写 IMAP/SMTP，多数邮箱要用授权码。';
        return;
      }
      if (hint) hint.textContent = preset.hint;
      const fields = [
        ['imap_host', preset.imap], ['imap_port', preset.imapPort],
        ['smtp_host', preset.smtp], ['smtp_port', preset.smtpPort],
      ];
      for (const [name, value] of fields) {
        const input = form.elements[name];
        if (!input) continue;
        if (force || !String(input.value || '').trim()) input.value = value;
      }
    }

    function accountForm(account) {
      const a = account || {};
      const initialPreset = presetFor(a.username);
      const initialHint = initialPreset ? initialPreset.hint : '填邮箱地址后自动带出常见服务器。';
      return `
        <form class="mail-add" data-mail-add-form data-account-id="${a.id || ''}">
          <input class="module-input" name="name" placeholder="备注名，如「我的 Gmail」" value="${esc(a.name || '')}" required>
          <input class="module-input" name="username" type="email" placeholder="邮箱地址（登录账号）" value="${esc(a.username || '')}" autocomplete="username" required>
          <div class="mail-provider-hint" data-mail-provider-hint>${esc(initialHint)}</div>
          <input class="module-input" name="password" type="password" placeholder="${a.id ? '授权码（留空 = 不变）' : '客户端授权码（不是登录密码）'}" ${a.id ? '' : 'required'} autocomplete="current-password">
          <div class="mail-two mail-server-row"><input class="module-input" name="imap_host" placeholder="收件服务器 imap.xxx.com" value="${esc(a.imap_host || '')}" required><input class="module-input" name="imap_port" type="number" placeholder="993" value="${a.imap_port || 993}"></div>
          <div class="mail-two mail-server-row"><input class="module-input" name="smtp_host" placeholder="发件服务器 smtp.xxx.com" value="${esc(a.smtp_host || '')}" required><input class="module-input" name="smtp_port" type="number" placeholder="465" value="${a.smtp_port || 465}"></div>
          <div class="mail-provider-actions">
            <button class="mail-text-button" type="button" data-mail-autofill>自动填写服务器</button>
            <span class="mail-test-status" data-mail-test-status></span>
          </div>
          <div class="mail-compose-foot">
            <button class="module-icon-button" type="button" data-mail-back title="返回">${ctx.icon('arrowLeft')}</button>
            <div class="mail-foot-actions">
              <button class="mail-text-button" type="button" data-mail-test>测试连接</button>
              <button class="module-primary-button" type="submit">${a.id ? '保存修改' : '保存'}</button>
            </div>
          </div>
        </form>`;
    }

    function readAccountForm(form) {
      const f = form.elements;
      return {
        name: f.name.value.trim(), username: f.username.value.trim(), password: f.password.value,
        imap_host: f.imap_host.value.trim(), imap_port: Number(f.imap_port.value) || 993,
        smtp_host: f.smtp_host.value.trim(), smtp_port: Number(f.smtp_port.value) || 465,
      };
    }

    async function testAccount(button) {
      const form = button.closest('[data-mail-add-form]');
      if (!form) return;
      const status = form.querySelector('[data-mail-test-status]');
      const payload = readAccountForm(form);
      if (form.dataset.accountId && !payload.password) payload.account_id = Number(form.dataset.accountId);
      if (!payload.username || (!payload.password && !payload.account_id) || !payload.imap_host || !payload.smtp_host) {
        if (status) status.textContent = '先把账号、授权码和收发服务器填完整。';
        return;
      }
      button.disabled = true;
      if (status) status.textContent = '正在登录收发服务器…';
      try {
        await ctx.api('/api/mail/test', 'POST', payload);
        if (status) status.textContent = '收件和发件都连上了。';
        ctx.toast('连接正常。');
      } catch (err) {
        if (status) status.textContent = err.message || '连接失败';
        ctx.toast(err.message || '连接失败', 'error');
      } finally {
        button.disabled = false;
      }
    }

    function translationProviderCard(provider, label) {
      const info = translationSettings?.providers?.[provider] || {};
      const configured = Boolean(info.configured);
      const sourceLabel = info.source === 'environment' ? '环境变量' : (info.source === 'settings' ? '已保存' : '未配置');
      const statusClass = configured ? 'is-on' : (info.error ? 'is-error' : '');
      const hint = info.error || (configured
        ? `已配置${info.hint ? ` · 尾号 ${info.hint}` : ''}${info.source === 'environment' ? '（来自环境变量）' : ''}`
        : '未配置；保存后立即生效。');
      const placeholder = configured
        ? `已配置${info.hint ? ` · 尾号 ${info.hint}` : ''}（留空不修改）`
        : `粘贴 ${label} API key`;
      const region = provider === 'azure'
        ? `<div class="mail-translation-region"><input class="module-input" name="region" placeholder="Azure 区域，如 eastasia" value="${esc(info.region || '')}" autocomplete="off"><span>区域要和资源一致</span></div>`
        : '';
      const clear = info.source === 'settings'
        ? `<button class="mail-text-button mail-translation-clear" type="button" data-mail-translation-clear="${provider}">清除</button>`
        : '';
      return `
        <form class="mail-translation-provider" data-mail-translation-form="${provider}">
          <div class="mail-translation-provider-head">
            <strong>${label}</strong>
            <span class="mail-translation-badge ${statusClass}">${sourceLabel}</span>
          </div>
          <input class="module-input" name="api_key" type="password" autocomplete="new-password" placeholder="${esc(placeholder)}">
          ${region}
          <div class="mail-translation-actions">
            ${clear}
            <button class="mail-text-button" type="button" data-mail-translation-test="${provider}">测试</button>
            <button class="module-primary-button" type="submit">保存</button>
          </div>
          <div class="mail-provider-hint" data-mail-translation-status="${provider}">${esc(hint)}</div>
        </form>`;
    }

    function translationSettingsHtml() {
      return `
        <section class="mail-translation-settings" data-mail-translation-settings>
          <div class="mail-panel-head"><strong>翻译服务</strong><small>可选 · 保存后立即生效</small></div>
          <p class="mail-translation-note">Google 和 MyMemory 不需要 key。Azure / DeepL 的 key 会加密保存在本机，页面只显示尾号。</p>
          ${translationProviderCard('azure', 'Azure Translator')}
          ${translationProviderCard('deepl', 'DeepL')}
        </section>`;
    }

    async function loadTranslationSettings() {
      const holder = body.querySelector('[data-mail-translation-settings]');
      try {
        translationSettings = await ctx.api('/api/mail/translation-settings');
        if (holder) holder.outerHTML = translationSettingsHtml();
      } catch (err) {
        if (holder) holder.innerHTML = `<p class="module-empty">${esc(err.message || '翻译设置读取失败')}</p>`;
      }
    }

    async function testTranslation(button) {
      const form = button.closest('[data-mail-translation-form]');
      const provider = button.dataset.mailTranslationTest;
      const status = form?.querySelector(`[data-mail-translation-status="${provider}"]`);
      if (!form || !status) return;
      button.disabled = true;
      status.textContent = '正在测试…';
      try {
        const data = await ctx.api('/api/mail/translation-test', 'POST', {
          provider,
          api_key: form.elements.api_key?.value || '',
          region: form.elements.region?.value || '',
        });
        status.textContent = `${data.provider_label} 可用：${data.subject}`;
        ctx.toast(`${data.provider_label} 测试通过。`);
      } catch (err) {
        status.textContent = err.message || '测试失败';
        ctx.toast(err.message || '测试失败', 'error');
      } finally {
        button.disabled = false;
      }
    }

    async function renderManage() {
      closeCompose();
      view = 'manage';
      opened = null;
      sub.textContent = '管理邮箱';
      body.innerHTML = `
        <div class="mail-panel-head"><button class="mail-text-button" type="button" data-mail-back>← 收件箱</button><strong>账号</strong></div>
        ${accounts.length ? `<div class="mail-manage-list">${accounts.map((a) => `
          <div class="mail-manage-row">
            <span class="mail-avatar" style="--avatar-bg:${avatarColor(a.name || a.username)}">${esc(initialOf(a.name || a.username))}</span>
            <div class="mail-manage-copy"><strong>${esc(a.name)}</strong><small>${esc(a.username)}</small></div>
            <button class="module-icon-button" type="button" data-mail-edit="${a.id}" title="修改">✎</button>
            <button class="module-icon-button module-tile-button-danger" type="button" data-mail-del="${a.id}" title="删除">${ctx.icon('trash2')}</button>
          </div>`).join('')}</div>` : '<p class="module-empty">还没有邮箱。</p>'}
        <div data-mail-translation-settings><p class="module-empty">翻译服务读取中…</p></div>`;
      await loadTranslationSettings();
    }

    element.addEventListener('click', async (event) => {
      const composeClose = event.target.closest('[data-mail-compose-close]');
      if (composeClose) { closeCompose(); return; }

      const translationTest = event.target.closest('[data-mail-translation-test]');
      if (translationTest) { await testTranslation(translationTest); return; }
      const translationClear = event.target.closest('[data-mail-translation-clear]');
      if (translationClear) {
        const provider = translationClear.dataset.mailTranslationClear;
        const label = provider === 'azure' ? 'Azure Translator' : 'DeepL';
        if (!confirm(`清除 ${label} 的 key？之后会退回环境变量或跳过这个服务。`)) return;
        translationClear.disabled = true;
        try {
          translationSettings = await ctx.api(`/api/mail/translation-settings?provider=${encodeURIComponent(provider)}`, 'DELETE');
          const section = body.querySelector('[data-mail-translation-settings]');
          if (section) section.outerHTML = translationSettingsHtml();
          ctx.toast(`${label} 的 key 已清除。`);
        } catch (err) {
          ctx.toast(err.message || '清除失败', 'error');
        } finally {
          translationClear.disabled = false;
        }
        return;
      }
      const testBtn = event.target.closest('[data-mail-test]');
      if (testBtn) { await testAccount(testBtn); return; }
      const autofill = event.target.closest('[data-mail-autofill]');
      if (autofill) {
        const form = autofill.closest('[data-mail-add-form]');
        if (form) applyPreset(form, true);
        return;
      }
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
      if (open) { openMessage(open.dataset.mailOpen, open.dataset.mailAccount, open.dataset.mailAccountName); return; }
      const pick = event.target.closest('[data-mail-account-pick]');
      if (pick) {
        closeCompose();
        currentId = pick.dataset.mailAccountPick === 'all' ? 'all' : Number(pick.dataset.mailAccountPick);
        await loadInbox();
        return;
      }
      if (event.target.closest('[data-mail-clear-search]')) {
        searchQuery = '';
        if (searchInput) searchInput.value = '';
        renderList(currentItems);
        if (searchInput) searchInput.focus();
        return;
      }
      if (event.target.closest('[data-mail-back]')) { closeCompose(); loadInbox(); return; }
      if (event.target.closest('[data-mail-refresh]')) { loadInbox(false, true); return; }
      if (event.target.closest('[data-mail-mark-all]')) { markAllSeen(event.target.closest('[data-mail-mark-all]')); return; }
      if (event.target.closest('[data-mail-compose]')) { renderCompose(); return; }
      if (event.target.closest('[data-mail-reply]')) { replyOrForward('reply'); return; }
      if (event.target.closest('[data-mail-forward]')) { replyOrForward('forward'); return; }
      if (event.target.closest('[data-mail-translate]')) { translateMessage(); return; }
      if (event.target.closest('[data-mail-add]')) {
        closeCompose();
        view = 'addAccount'; opened = null; body.innerHTML = accountForm(null); sub.textContent = '添加邮箱'; return;
      }
      if (event.target.closest('[data-mail-manage]')) { renderManage(); return; }
      const editBtn = event.target.closest('[data-mail-edit]');
      if (editBtn) {
        const acc = accounts.find((a) => a.id === Number(editBtn.dataset.mailEdit));
        if (acc) { closeCompose(); view = 'addAccount'; opened = null; body.innerHTML = accountForm(acc); sub.textContent = '修改邮箱'; }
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

    element.addEventListener('submit', async (event) => {
      const translationForm = event.target.closest('[data-mail-translation-form]');
      if (translationForm) {
        event.preventDefault();
        const provider = translationForm.dataset.mailTranslationForm;
        const button = translationForm.querySelector('button[type="submit"]');
        const status = translationForm.querySelector(`[data-mail-translation-status="${provider}"]`);
        if (button) { button.disabled = true; button.textContent = '保存中…'; }
        try {
          translationSettings = await ctx.api('/api/mail/translation-settings', 'PUT', {
            provider,
            api_key: translationForm.elements.api_key?.value || '',
            region: translationForm.elements.region?.value || '',
          });
          const section = body.querySelector('[data-mail-translation-settings]');
          if (section) section.outerHTML = translationSettingsHtml();
          ctx.toast(provider === 'azure' ? 'Azure Translator 已保存。' : 'DeepL 已保存。');
        } catch (err) {
          if (status) status.textContent = err.message || '保存失败';
          if (button) { button.disabled = false; button.textContent = '保存'; }
          ctx.toast(err.message || '保存失败', 'error');
        }
        return;
      }
      const composeForm = event.target.closest('[data-mail-compose-form]');
      if (composeForm) {
        event.preventDefault();
        const f = composeForm.elements;
        const sendButton = composeForm.querySelector('button[type="submit"]');
        // 附件转 base64（单个 ≤10MB）
        const files = [...(f.files?.files || [])];
        const attachments = [];
        for (const file of files) {
          if (file.size > 10 * 1024 * 1024) { ctx.toast(`${file.name} 超过 10MB，没带上`, 'error'); continue; }
          const buf = await file.arrayBuffer();
          attachments.push({ name: file.name, type: file.type || 'application/octet-stream', content_base64: arrayBufferToBase64(buf) });
        }
        if (sendButton) { sendButton.disabled = true; sendButton.textContent = '发送中…'; }
        try {
          const result = await ctx.api('/api/mail/send', 'POST', {
            account: Number(f.fromAccount.value),
            to: f.to.value.trim(),
            cc: f.cc.value.trim(),
            bcc: f.bcc.value.trim(),
            subject: f.subject.value.trim(),
            body: f.body.value,
            in_reply_to: f.in_reply_to.value,
            references: f.references.value,
            attachments,
          });
          closeCompose();
          if (result.sent_copy === false) {
            ctx.toast('已发送；但没找到「已发送」文件夹，未保存副本。', 'error');
          } else {
            ctx.toast('已发送，并存入已发送。');
          }
          await loadInbox(false, true);
        } catch (err) {
          if (sendButton) { sendButton.disabled = false; sendButton.textContent = '发送'; }
          ctx.toast(err.message || '发送失败', 'error');
        }
        return;
      }
      const addForm = event.target.closest('[data-mail-add-form]');
      if (addForm) {
        event.preventDefault();
        const accountId = addForm.dataset.accountId;
        const payload = readAccountForm(addForm);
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

    // 搜索只过滤当前已加载页；输入邮箱地址时自动带出常见服务商。
    element.addEventListener('input', (event) => {
      if (event.target.matches('[data-mail-search]')) {
        searchQuery = event.target.value || '';
        if (view === 'inbox') renderList(currentItems);
        return;
      }
      if (event.target.matches('input[name="username"]')) {
        const form = event.target.closest('[data-mail-add-form]');
        if (form) applyPreset(form, false);
      }
    });

    // 附件选择后显示文件名
    element.addEventListener('change', (event) => {
      if (event.target.matches('input[type="file"][name="files"]')) {
        const form = event.target.closest('[data-mail-compose-form]');
        const label = form?.querySelector('[data-mail-files]');
        const files = [...(event.target.files || [])];
        if (label) label.textContent = files.length ? ' · ' + files.map((f) => f.name).join('、') : '';
      }
    });

    element.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return;
      if (composeOpen) { closeCompose(); return; }
      if (searchInput && searchInput.value) {
        searchQuery = '';
        searchInput.value = '';
        if (view === 'inbox') renderList(currentItems);
        return;
      }
      if (view !== 'inbox') loadInbox();
    });

    // 近实时收件：停在收件箱视图时每 30 秒自动拉一次（真正的推送要用 IMAP IDLE，后面有需要再说）
    const refreshTimer = setInterval(() => {
      if (!disposed && view === 'inbox' && !composeOpen) loadInbox(true);
    }, 30000);

    loadAccounts();
    return () => { disposed = true; closeCompose(); opened = null; clearInterval(refreshTimer); };
  },
};
