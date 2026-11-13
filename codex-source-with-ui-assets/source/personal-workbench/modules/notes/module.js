/* 便签（notes）：随手记 + 语音输入 + 一键整理。
 *
 * - 自动保存：通用实例 KV（ctx.dataUrl），输入防抖 600ms 落库；
 * - 语音输入：Web Speech API（浏览器原生），仅 https/localhost 显示按钮；
 * - 一键整理：POST /api/ekko/chat（general 会话），把随手记的内容拆成
 *   【情绪】【事实】【需求】【待办】四段；待办条目可勾选后一键加入任务列表。
 */

export default {
  id: 'notes',
  apiVersion: 2,

  render(ctx) {
    const settings = ctx.settings || {};
    const root = document.createElement('article');
    root.className = 'module-card sp-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">${ctx.escape(settings.title || '便签')}</h3>
          <p class="sp-status" data-sp-status hidden></p>
        </div>
        <div class="sp-actions">
          <button class="module-icon-button" type="button" data-sp-mic title="语音输入" aria-label="语音输入">
            <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="22"/></svg>
          </button>
          <button class="module-icon-button sp-organize" type="button" data-sp-organize title="一键整理：拆出情绪/事实/需求/待办" aria-label="一键整理">${ctx.icon('sparkles')}</button>
        </div>
      </div>
      <textarea class="sp-editor" rows="7"
        placeholder="${ctx.escape(settings.placeholder || '')}"
        aria-label="${ctx.escape(settings.title || '便签')}"></textarea>
      <div class="sp-result" data-sp-result hidden>
        <div class="sp-result-head">
          <strong>整理结果</strong>
          <span class="sp-result-actions">
            <button class="sp-add-btn" type="button" data-sp-add-tasks hidden>加入待办（<span data-sp-add-count>0</span>）</button>
            <button type="button" data-sp-apply>替换原文</button>
            <button type="button" data-sp-close>收起</button>
          </span>
        </div>
        <div class="sp-result-body" data-sp-result-body></div>
        <div class="sp-result-foot" data-sp-foot hidden>
          <select class="module-input sp-identity" data-sp-identity hidden aria-label="待办归属身份"></select>
        </div>
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const editor = element.querySelector('.sp-editor');
    const status = element.querySelector('[data-sp-status]');
    const micButton = element.querySelector('[data-sp-mic]');
    const organizeButton = element.querySelector('[data-sp-organize]');
    const organizeIcon = organizeButton.innerHTML;
    const resultBox = element.querySelector('[data-sp-result]');
    const resultBody = element.querySelector('[data-sp-result-body]');
    const resultFoot = element.querySelector('[data-sp-foot]');
    const identitySelect = element.querySelector('[data-sp-identity]');
    const addTasksButton = element.querySelector('[data-sp-add-tasks]');
    const settings = ctx.settings || {};
    const isOverview = !ctx.identity;

    const endpoint = ctx.dataUrl;
    let disposed = false;
    let saveTimer = null;
    let rawReply = '';

    const showSaved = (stamp) => {
      if (!settings.showTimestamp) return;
      status.hidden = false;
      status.textContent = stamp ? `已保存 · ${new Date(stamp).toLocaleString(ctx.locale)}` : '';
    };

    ctx.api(endpoint)
      .then((res) => {
        if (disposed) return;
        const text = res?.data?.text;
        if (typeof text === 'string') editor.value = text;
        showSaved(res?.updated_at);
      })
      .catch(() => { /* 首次使用没有数据 */ });

    const save = () => {
      const text = editor.value;
      ctx.api(endpoint, 'PUT', { data: { text } })
        .then((res) => { if (!disposed) showSaved(res?.updated_at || new Date().toISOString()); })
        .catch((err) => ctx.toast(err.message || '保存失败', 'error'));
    };
    const onInput = () => {
      clearTimeout(saveTimer);
      saveTimer = setTimeout(save, 600);
    };
    editor.addEventListener('input', onInput);

    /* ---------------- 语音输入（Web Speech API） ---------------- */
    const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    let recognition = null;
    let listening = false;
    if (!recognition || !window.isSecureContext) {
      micButton.hidden = true;
    } else {
      micButton.addEventListener('click', () => {
        if (listening) { recognition.stop(); return; }
        recognition = new Recognition();
        recognition.lang = (ctx.locale || 'zh-CN');
        recognition.continuous = true;
        recognition.interimResults = true;
        recognition.onresult = (event) => {
          let finalText = '';
          for (let i = event.resultIndex; i < event.results.length; i += 1) {
            if (event.results[i].isFinal) finalText += event.results[i][0].transcript;
          }
          if (finalText) {
            const start = editor.selectionStart ?? editor.value.length;
            const end = editor.selectionEnd ?? editor.value.length;
            editor.value = editor.value.slice(0, start) + finalText + editor.value.slice(end);
            editor.selectionStart = editor.selectionEnd = start + finalText.length;
            onInput();
          }
        };
        recognition.onerror = (event) => {
          listening = false;
          micButton.classList.remove('is-listening');
          if (event.error === 'not-allowed') ctx.toast('麦克风权限被拒绝了，请在浏览器设置里允许。', 'error');
          else if (event.error !== 'aborted') ctx.toast(`语音识别中断：${event.error}`, 'error');
        };
        recognition.onend = () => {
          if (listening) recognition.start();
          else micButton.classList.remove('is-listening');
        };
        try {
          recognition.start();
          listening = true;
          micButton.classList.add('is-listening');
        } catch {
          ctx.toast('语音识别启动失败。', 'error');
        }
      });
    }

    /* ---------------- 整理结果的解析与展示 ---------------- */

    // 把「【标题】内容」切成 [{name, text}]；待办段里的条目以 - 开头逐行拆出
    function parseSections(text) {
      const re = /【([^】]+)】/g;
      const heads = [];
      let m;
      while ((m = re.exec(text)) !== null) heads.push({ name: m[1].trim(), end: re.lastIndex, start: m.index });
      if (!heads.length) return null;
      return heads.map((head, index) => {
        const stop = index + 1 < heads.length ? heads[index + 1].start : text.length;
        return { name: head.name, text: text.slice(head.end, stop).trim() };
      });
    }

    function parseTodos(sectionText) {
      return sectionText.split('\n')
        .map((line) => line.replace(/^\s*(?:[-•·*]|\d+[.、])\s*/, '').trim())
        .filter((line) => line && line !== '无');
    }

    function renderResult(reply) {
      rawReply = reply;
      element.classList.add('has-result');
      const sections = parseSections(reply);
      const todoSection = sections?.find((s) => /待办|行动/.test(s.name));
      const todos = todoSection ? parseTodos(todoSection.text) : [];
      if (!sections) {
        resultBody.innerHTML = `<pre class="sp-raw">${ctx.escape(reply)}</pre>`;
        resultFoot.hidden = true;
        addTasksButton.hidden = true;
      } else {
        resultBody.innerHTML = sections.map((section) => {
          const isTodo = /待办|行动/.test(section.name);
          if (isTodo && todos.length) {
            return `<div class="sp-sec"><div class="sp-sec-name">${ctx.escape(section.name)}</div>
              ${todos.map((todo, i) => `<label class="sp-todo"><input type="checkbox" data-sp-task="${i}" checked><span>${ctx.escape(todo)}</span></label>`).join('')}
            </div>`;
          }
          return `<div class="sp-sec"><div class="sp-sec-name">${ctx.escape(section.name)}</div><div class="sp-sec-text">${ctx.escape(section.text)}</div></div>`;
        }).join('');
        addTasksButton.hidden = !todos.length;
        // 身份下拉只在总览且有待办时出现在底部
        resultFoot.hidden = !(isOverview && todos.length);
        if (todos.length) {
          element.querySelector('[data-sp-add-count]').textContent = String(todos.length);
          if (isOverview) {
            identitySelect.hidden = false;
            if (!identitySelect.dataset.loaded) {
              identitySelect.dataset.loaded = '1';
              ctx.api('/api/data').then((data) => {
                const identities = data.identities || [];
                identitySelect.innerHTML = identities.map((item) =>
                  `<option value="${Number(item.id)}">${ctx.escape(item.name)}</option>`).join('');
              }).catch(() => {});
            }
          } else {
            identitySelect.hidden = true;
          }
        }
      }
      resultBox.hidden = false;
    }

    async function addTasks() {
      const titles = [...resultBody.querySelectorAll('[data-sp-task]:checked')]
        .map((box) => box.nextElementSibling?.textContent?.trim() || '')
        .filter(Boolean);
      if (!todos_valid(todos_empty_guard(titles))) return;
      const identityId = isOverview ? Number(identitySelect.value) : Number(ctx.identity.id);
      if (!identityId) { ctx.toast('请选择待办归属的身份。', 'error'); return; }
      addTasksButton.disabled = true;
      let added = 0;
      try {
        for (const title of titles) {
          await ctx.api('/api/tasks', 'POST', { identity_id: identityId, title, due_at: '' });
          added += 1;
        }
        ctx.toast(`已把 ${added} 项待办加入任务列表。`);
        resultBox.hidden = true;
      } catch (err) {
        ctx.toast(`加入了 ${added} 项后出错：${err.message || '未知错误'}`, 'error');
      } finally {
        addTasksButton.disabled = false;
      }
    }
    // 简单守卫，防止空提交
    function todos_valid(list) { return Array.isArray(list) && list.length > 0; }
    function todos_empty_guard(list) { if (!todos_valid(list)) ctx.toast('没有选中的待办条目。'); return list; }

    /* ---------------- 一键整理（含超时轮询补拉） ---------------- */
    let pollTimer = null;

    function showPendingState() {
      element.classList.add('has-result');
      resultBody.innerHTML = '<p class="sp-pending">Ekko 正在整理，结果出来会自动显示…</p>';
      resultFoot.hidden = true;
      addTasksButton.hidden = true;
      resultBox.hidden = false;
    }

    function pollForResult(since, attempt = 0) {
      // agent 慢的时候消息先落在会话里；每 4s 补拉一次，最多约 4 分钟
      if (disposed || attempt > 60) return;
      pollTimer = setTimeout(async () => {
        if (disposed) return;
        try {
          const res = await ctx.api(`/api/ekko/poll?key=general&since=${since}`);
          if (disposed) return;
          if (res.reply) { renderResult(res.reply); return; }
        } catch { /* 网络抖动就等下一轮 */ }
        pollForResult(since, attempt + 1);
      }, 4000);
    }

    organizeButton.addEventListener('click', async () => {
      const text = editor.value.trim();
      if (!text) { ctx.toast('先写点内容再整理。', 'error'); return; }
      clearTimeout(pollTimer);
      organizeButton.disabled = true;
      organizeButton.textContent = '…';
      try {
        const res = await ctx.api('/api/ekko/chat', 'POST', {
          key: 'general',
          text: '请把下面这段随手记下的内容（可能来自语音转写、比较口语）忠实整理成四段，每段以对应的【】标题开头：'
            + '【情绪】当事人的情绪状态（如着急、不满、放心），没有明确情绪就写「无」；'
            + '【事实】客观发生的事实；'
            + '【需求】对方想要什么、希望我做什么；'
            + '【待办】我接下来要做的行动项，每条一行、以「- 」开头（提到时间要带上）。'
            + '不要编造事实；某段没有内容就写「无」。\n\n' + text,
          timeout_ms: 90000,
        });
        if (disposed) return;
        if (res.pending) {
          showPendingState();
          pollForResult(res.started_at || Date.now());
          return;
        }
        renderResult(res.reply || '');
      } catch (err) {
        ctx.toast(err.message || '整理失败', 'error');
      } finally {
        organizeButton.disabled = false;
      organizeButton.innerHTML = organizeIcon;
      }
    });
    addTasksButton.addEventListener('click', addTasks);
    resultBox.querySelector('[data-sp-apply]').addEventListener('click', () => {
      editor.value = rawReply;
      resultBox.hidden = true;
      element.classList.remove('has-result');
      onInput();
      ctx.toast('已用整理结果替换原文。');
    });
    resultBox.querySelector('[data-sp-close]').addEventListener('click', () => { resultBox.hidden = true; element.classList.remove('has-result'); });

    return () => {
      disposed = true;
      clearTimeout(saveTimer);
      if (recognition && listening) { try { recognition.stop(); } catch { /* noop */ } }
      editor.removeEventListener('input', onInput);
    };
  },

  update(element, instance) {
    const settings = instance?.config?.settings || instance?.settings || {};
    const titleEl = element.querySelector('.module-card-title');
    const editor = element.querySelector('.sp-editor');
    if (titleEl && settings.title) titleEl.textContent = settings.title;
    if (editor && typeof settings.placeholder === 'string') editor.placeholder = settings.placeholder;
  },
};
