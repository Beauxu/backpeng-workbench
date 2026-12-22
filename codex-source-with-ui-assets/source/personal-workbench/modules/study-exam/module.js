// 模拟考试：考试模板、限时答题、本地草稿、交卷判分与历史记录。
import {
  TYPE_LABELS, TYPE_OPTIONS, typeLabel, esc, qs, api, fmtDateTime, fmtDuration,
  stemHtml, formatAnswer, createAnswerForm, openDialog, openQuestionPicker, downloadJson,
} from '../study/common.js?v=1.1.0';

export default {
  id: 'study-exam',
  apiVersion: 2,
  render(ctx) {
    const root = document.createElement('div');
    root.className = 'st-page se-root';
    const identityId = ctx.identity?.id;
    const E = (value) => esc(ctx, value);
    let tab = 'templates';
    let contextData = null;
    let templates = [];
    let history = [];
    let exam = null;          // { attempt, index, answers, flagged, deadline }
    let examResult = null;
    let currentForm = null;
    let currentItemId = null;
    let timerId = null;
    let busy = false;

    if (!identityId) {
      root.innerHTML = '<div class="st-empty"><strong>学习模块需要放在身份页</strong>请把这个模块添加到某个身份下再使用。</div>';
      return root;
    }
    root.innerHTML = '<div class="st-loading">读取考试数据…</div>';

    const call = (path, method, body) => api(ctx, path, method, body);
    const draftKey = (attemptId) => `study-exam-draft-${attemptId}`;

    let saveTimer = null;
    let saveChain = Promise.resolve();
    let savedAt = 0;

    function queueServerSave(itemId, value) {
      exam.pendingAnswers = exam.pendingAnswers || {};
      exam.pendingAnswers[itemId] = value;
      if (saveTimer) clearTimeout(saveTimer);
      saveTimer = setTimeout(flushServerSave, 700);
    }

    function flushServerSave() {
      if (saveTimer) { clearTimeout(saveTimer); saveTimer = null; }
      if (!exam || !exam.pendingAnswers) return saveChain;
      const entries = Object.entries(exam.pendingAnswers);
      if (!entries.length) return saveChain;
      exam.pendingAnswers = {};
      const attemptId = exam.attempt.id;
      for (const [itemId, value] of entries) {
        saveChain = saveChain.then(async () => {
          try {
            const res = await call(`/attempts/${attemptId}/answer`, 'POST', { item_id: Number(itemId), answer: value });
            if (res.expired) { ctx.toast?.('考试已到时，已自动交卷'); examResult = res.attempt; exam = null; render(); return; }
            savedAt = Date.now();
            const tag = root.querySelector('[data-saved-hint]');
            if (tag) tag.textContent = '已保存';
          } catch (error) {
            // 409 => 已交卷，忽略；其他提示一次
            if (String(error.message || '').includes('结束')) return;
            ctx.toast?.(error.message || '保存答案失败');
          }
        });
      }
      return saveChain;
    }

    function saveDraft(immediate = false) {
      if (!exam) return;
      if (currentForm && currentItemId) {
        const value = currentForm.getValue();
        if (value) exam.answers[currentItemId] = value;
        else delete exam.answers[currentItemId];
        queueServerSave(currentItemId, value);
      }
      try { localStorage.setItem(draftKey(exam.attempt.id), JSON.stringify({ index: exam.index, flagged: [...(exam.flagged || [])] })); } catch (_) {}
      if (immediate) flushServerSave();
    }

    function clearTimer() {
      if (timerId) { clearInterval(timerId); timerId = null; }
    }

    function startTimer() {
      clearTimer();
      if (!exam) return;
      timerId = setInterval(() => {
        if (!exam) { clearTimer(); return; }
        const remain = Math.max(0, Math.round((exam.deadline - Date.now()) / 1000));
        const el = root.querySelector('[data-exam-timer]');
        if (el) el.textContent = `剩余 ${fmtDuration(remain)}`;
        if (remain <= 0) {
          clearTimer();
          ctx.toast?.('考试时间到，正在自动交卷…');
          submitExam(true);
        }
      }, 1000);
    }

    async function refreshTemplates() {
      try {
        const [ctxData, list] = await Promise.all([
          call(`/context${qs({ identity_id: identityId })}`),
          call(`/exam-templates${qs({ identity_id: identityId })}`),
        ]);
        contextData = ctxData;
        templates = list.items || [];
      } catch (error) { ctx.toast?.(error.message || '读取考试模板失败'); }
    }

    async function refreshHistory() {
      try {
        const res = await call(`/attempts${qs({ identity_id: identityId, kind: 'exam', limit: 30 })}`);
        history = res.items || [];
      } catch (error) { ctx.toast?.(error.message || '读取考试记录失败'); }
    }

    function render() {
      clearTimer();
      if (tab === 'exam') {
        if (examResult) root.innerHTML = resultHtml();
        else if (exam) root.innerHTML = examHtml();
        else root.innerHTML = landingHtml();
      } else if (tab === 'history') {
        root.innerHTML = historyHtml();
      } else {
        root.innerHTML = templatesHtml();
      }
      bindExamForm();
      if (tab === 'exam' && exam && !examResult) startTimer();
    }

    function tabsHtml() {
      return `<div class="st-tabs" role="tablist">
        <button class="st-tab ${tab === 'templates' ? 'active' : ''}" data-act="tab" data-tab="templates" type="button">考试模板</button>
        <button class="st-tab ${tab === 'exam' ? 'active' : ''}" data-act="tab" data-tab="exam" type="button">考试</button>
        <button class="st-tab ${tab === 'history' ? 'active' : ''}" data-act="tab" data-tab="history" type="button">记录</button>
      </div>`;
    }

    function templatesHtml() {
      const list = templates.length ? templates.map((tpl) => {
        const spec = tpl.spec || {};
        const sectionSummary = (spec.sections || []).map((s) => `${s.title || '分节'}：${s.question_ids?.length || s.count || 0} 题 × ${s.score_per} 分`).join('；');
        return `<div class="st-row">
          <div class="st-row-main">
            <div class="st-meta"><span class="st-chip">${Number(spec.duration_minutes) || 60} 分钟</span><span class="st-chip muted">${tpl.question_count || 0} 题</span><span class="st-chip muted">满分 ${tpl.total_score || 0}</span></div>
            <div class="st-row-title">${E(tpl.title)}</div>
            ${tpl.description ? `<div class="st-row-sub">${E(tpl.description)}</div>` : ''}
            <div class="st-row-sub">${E(sectionSummary || '未设置分节')}</div>
          </div>
          <div class="st-row-actions">
            <button class="st-btn small primary" data-act="start-template" data-id="${tpl.id}" type="button">开始考试</button>
            <button class="st-btn small ghost" data-act="edit-template" data-id="${tpl.id}" type="button">编辑</button>
            <button class="st-btn small danger" data-act="delete-template" data-id="${tpl.id}" type="button">删除</button>
          </div>
        </div>`;
      }).join('') : `<div class="st-empty"><strong>还没有考试模板</strong>模板由多个分节组成，可以按标签/题型随机抽题，也可以指定题目；配置好后一键开考。
        <div class="st-empty-actions"><button class="st-btn small primary" data-act="new-template" type="button">新建考试模板</button></div>
      </div>`;
      return `<div class="st-head"><div><h2>模拟考试</h2><p>模板组卷、限时答题与成绩留档</p></div>
        <div class="st-head-actions"><button class="st-btn small primary" data-act="new-template" type="button">新建模板</button><button class="st-btn small" data-act="export-data" type="button">导出</button><button class="st-btn small" data-act="reload-templates" type="button">刷新</button></div>
      </div>
      ${tabsHtml()}
      <div class="st-stats">
        <div class="st-stat"><b>${Number(contextData?.question_count) || 0}</b><span>可选题库</span></div>
        <div class="st-stat"><b>${templates.length}</b><span>考试模板</span></div>
        <div class="st-stat"><b>${history.filter((h) => h.status === 'submitted').length}</b><span>已完成考试</span></div>
      </div>
      <div class="st-list st-scroll se-scroll">${list}</div>`;
    }

    function landingHtml() {
      return `<div class="st-head"><div><h2>模拟考试</h2><p>选择模板开始一场限时考试</p></div></div>
      ${tabsHtml()}
      ${templates.length ? `<div class="st-panel"><b>从模板开考</b><div class="st-list st-mt8">${templates.map((tpl) => `
        <div class="st-row"><div class="st-row-main"><div class="st-row-title">${E(tpl.title)}</div><div class="st-row-sub">${tpl.question_count || 0} 题 · ${tpl.spec?.duration_minutes || 60} 分钟 · 满分 ${tpl.total_score || 0}</div></div>
        <div class="st-row-actions"><button class="st-btn small primary" data-act="start-template" data-id="${tpl.id}" type="button">开始考试</button></div></div>`).join('')}</div></div>` : `<div class="st-empty"><strong>还没有考试模板</strong>先到「考试模板」新建一个模板，再回来开考。<div class="st-empty-actions"><button class="st-btn small" data-act="tab" data-tab="templates" type="button">去建模板</button></div></div>`}`;
    }

    function examHtml() {
      const { attempt } = exam;
      const items = attempt.items || [];
      const item = items[exam.index];
      if (!item) return `${tabsHtml()}<div class="st-empty">考试中没有题目。</div>`;
      const answered = Object.keys(exam.answers || {}).filter((id) => exam.answers[id]).length;
      const remain = Math.max(0, Math.round((exam.deadline - Date.now()) / 1000));
      const palette = items.map((it, idx) => {
        const cls = [idx === exam.index ? 'is-current' : '', exam.answers?.[it.id] ? 'is-answered' : '', exam.flagged?.has(it.id) ? 'is-flagged' : ''].filter(Boolean).join(' ');
        return `<button class="se-palette-btn ${cls}" data-act="exam-jump" data-index="${idx}" type="button">${idx + 1}</button>`;
      }).join('');
      const tags = (item.payload.tags || []).map((tag) => `<span class="st-chip muted">${E(tag)}</span>`).join('');
      return `<div class="st-head">
          <div><h2>${E(attempt.title || '考试')}</h2><p>第 ${exam.index + 1} / ${items.length} 题 · 已答 ${answered} 题</p></div>
          <div class="st-head-actions"><span class="st-muted" data-saved-hint>答案自动保存</span><span class="st-chip warn" data-exam-timer>剩余 ${fmtDuration(remain)}</span><button class="st-btn small primary" data-act="exam-submit" type="button">交卷</button></div>
        </div>
        ${tabsHtml()}
        <div class="se-exam-grid">
          <div class="st-card st-question-card">
            <div class="st-question-head"><span class="st-question-index">第 ${exam.index + 1} 题</span><span class="st-chip">${E(typeLabel(item.payload.question_type))}</span><span class="st-chip muted">${item.max_score} 分</span>${tags}</div>
            <div class="st-stem">${stemHtml(ctx, item.payload)}</div>
            <div data-answer-slot></div>
            <div class="st-inline st-between">
              <button class="st-btn small" data-act="exam-flag" type="button">${exam.flagged?.has(item.id) ? '取消标记' : '标记本题'}</button>
              <div class="st-inline"><button class="st-btn small" data-act="exam-prev" type="button" ${exam.index <= 0 ? 'disabled' : ''}>上一题</button><button class="st-btn small" data-act="exam-next" type="button" ${exam.index >= items.length - 1 ? 'disabled' : ''}>下一题</button></div>
            </div>
          </div>
          <aside class="st-panel se-palette"><div class="st-muted st-mb6">答题卡</div><div class="se-palette-grid">${palette}</div></aside>
        </div>`;
    }

    function resultHtml() {
      const attempt = examResult;
      const items = attempt.items || [];
      const correct = items.filter((it) => it.correct === true).length;
      const pending = items.filter((it) => it.pending).length;
      const list = items.map((item) => {
        const payload = item.payload;
        const sol = item.solution || {};
        const graded = !item.pending && item.correct !== null && item.correct !== undefined;
        const cls = item.pending ? 'pending' : (item.correct === true ? 'ok' : 'bad');
        const label = item.pending ? '待自评' : (item.correct === true ? '正确' : (graded ? '错误' : '已评分'));
        return `<div class="st-card st-question-card">
          <div class="st-question-head"><span class="st-question-index">第 ${item.position} 题</span><span class="st-chip">${E(typeLabel(payload.question_type))}</span><span class="st-chip ${cls === 'ok' ? 'ok' : (cls === 'bad' ? 'danger' : 'warn')}">${label}</span><span class="st-chip muted">${Number(item.score || 0)} / ${item.max_score} 分</span></div>
          <div class="st-stem">${stemHtml(ctx, payload)}</div>
          <div class="st-row-sub"><b>你的答案：</b>${E(formatAnswer(payload, item.answer))}</div>
          <div class="st-row-sub"><b>正确答案：</b>${E(formatAnswer(payload, sol.answer))}</div>
          ${sol.explanation ? `<div class="st-row-sub"><b>解析：</b>${E(sol.explanation)}</div>` : ''}
          ${item.pending ? `<div class="st-self-grade"><span class="st-muted">主观题请自评（满分 ${item.max_score} 分）：</span>
            <input class="st-input st-w90" type="number" min="0" max="${item.max_score}" step="0.5" value="${Number(item.score || 0)}" data-grade-input data-item="${item.id}">
            <button class="st-btn small primary" data-act="self-grade" data-item="${item.id}" type="button">提交自评</button></div>` : ''}
        </div>`;
      }).join('');
      return `<div class="st-head"><div><h2>考试结果</h2><p>${E(attempt.title || '考试')} · ${E(fmtDateTime(attempt.submitted_at))}</p></div>
        <div class="st-head-actions"><button class="st-btn small" data-act="result-back" type="button">返回记录</button><button class="st-btn small primary" data-act="tab" data-tab="templates" type="button">再考一次</button></div>
      </div>
      <div class="st-stats">
        <div class="st-stat"><b>${Number(attempt.score || 0)}</b><span>得分 / ${Number(attempt.max_score || 0)}</span></div>
        <div class="st-stat"><b>${correct}</b><span>答对</span></div>
        <div class="st-stat"><b>${Math.max(0, items.length - correct)}</b><span>未对</span></div>
        ${pending ? `<div class="st-stat"><b>${pending}</b><span>待自评</span></div>` : ''}
      </div>
      <div class="st-list st-scroll se-scroll">${list}</div>`;
    }

    function historyHtml() {
      const list = history.length ? history.map((h) => `
        <div class="st-row">
          <div class="st-row-main">
            <div class="st-meta"><span class="st-chip ${h.status === 'submitted' ? 'ok' : 'warn'}">${h.status === 'submitted' ? '已交卷' : '进行中'}</span><span class="st-chip muted">${h.question_count || 0} 题</span><span class="st-chip muted">${Number(h.score || 0)} / ${Number(h.max_score || 0)} 分</span></div>
            <div class="st-row-title">${E(h.title || '考试')}</div>
            <div class="st-row-sub">${E(fmtDateTime(h.started_at))}${h.submitted_at ? ` · 交卷 ${E(fmtDateTime(h.submitted_at))}` : ''}</div>
          </div>
          <div class="st-row-actions"><button class="st-btn small" data-act="view-attempt" data-id="${h.id}" type="button">${h.status === 'submitted' ? '查看结果' : '继续答题'}</button></div>
        </div>`).join('') : `<div class="st-empty"><strong>还没有考试记录</strong>从模板开考后，成绩和解析会保存在这里。</div>`;
      return `<div class="st-head"><div><h2>考试记录</h2><p>每次考试都有固定快照与成绩</p></div>
        <div class="st-head-actions"><button class="st-btn small" data-act="reload-history" type="button">刷新</button></div>
      </div>${tabsHtml()}<div class="st-list st-scroll se-scroll">${list}</div>`;
    }

    function bindExamForm() {
      if (tab !== 'exam' || !exam || examResult) { currentForm = null; currentItemId = null; return; }
      const item = exam.attempt.items?.[exam.index];
      const slot = root.querySelector('[data-answer-slot]');
      if (!item || !slot) return;
      const value = exam.answers?.[item.id] || item.answer || null;
      const form = createAnswerForm(item.payload, value);
      currentForm = form;
      currentItemId = item.id;
      slot.appendChild(form.el);
      form.el.addEventListener('change', () => { saveDraft(); updatePalette(); });
      form.el.addEventListener('input', () => { saveDraft(); updatePalette(); });
    }

    function updatePalette() {
      if (!exam) return;
      const items = exam.attempt.items || [];
      const buttons = root.querySelectorAll('.se-palette-btn');
      buttons.forEach((btn, idx) => {
        const item = items[idx];
        btn.classList.toggle('is-answered', !!exam.answers?.[item.id]);
        btn.classList.toggle('is-flagged', !!exam.flagged?.has(item.id));
      });
      const answered = items.filter((it) => exam.answers?.[it.id]).length;
      const sub = root.querySelector('.st-head p');
      if (sub) sub.textContent = `第 ${exam.index + 1} / ${items.length} 题 · 已答 ${answered} 题`;
    }

    async function enterExamAttempt(attempt) {
      let draft = null;
      try { draft = JSON.parse(localStorage.getItem(draftKey(attempt.id)) || 'null'); } catch (_) {}
      const answers = {};
      for (const item of attempt.items || []) {
        if (item.answer) answers[item.id] = item.answer;
      }
      const flagged = new Set(draft?.flagged || []);
      const remaining = attempt.remaining_seconds != null ? Number(attempt.remaining_seconds) : 3600;
      let index = Number.isInteger(draft?.index) && draft.index >= 0 && draft.index < (attempt.items || []).length ? draft.index : 0;
      exam = { attempt, index, answers, flagged, deadline: Date.now() + Math.max(0, remaining) * 1000 };
      examResult = null;
      tab = 'exam';
      render();
    }

    async function startTemplate(templateId) {
      if (busy) return;
      if (exam && !window.confirm('当前还有一场考试未交卷，开始新考试会先交卷当前考试，继续吗？')) return;
      if (exam) await submitExam(true);
      busy = true;
      try {
        const res = await call('/exams/start', 'POST', { identity_id: identityId, template_id: templateId });
        await enterExamAttempt(res.attempt);
      } catch (error) { ctx.toast?.(error.message || '无法开始考试'); }
      finally { busy = false; }
    }

    async function submitExam(auto = false) {
      if (!exam || busy) return;
      saveDraft(true);
      if (!auto) {
        const total = (exam.attempt.items || []).length;
        const answered = Object.keys(exam.answers || {}).filter((id) => exam.answers[id]).length;
        if (!window.confirm(`确定交卷？共 ${total} 题，已答 ${answered} 题，未答按 0 分计。`)) return;
      }
      busy = true;
      clearTimer();
      try {
        const answers = Object.entries(exam.answers || {}).filter(([, value]) => value).map(([itemId, answer]) => ({
          item_id: Number(itemId), answer,
        }));
        const res = await call(`/attempts/${exam.attempt.id}/submit`, 'POST', { answers });
        try { localStorage.removeItem(draftKey(exam.attempt.id)); } catch (_) {}
        examResult = res.attempt;
        exam = null;
        await refreshHistory();
        render();
      } catch (error) {
        ctx.toast?.(error.message || '交卷失败，请重试');
        if (exam) startTimer();
      } finally { busy = false; }
    }

    function goTo(index) {
      if (!exam) return;
      saveDraft(true);
      const items = exam.attempt.items || [];
      exam.index = Math.max(0, Math.min(items.length - 1, index));
      render();
    }

    function sectionRowHtml(section, index, tags) {
      const tagOptions = ['<option value="">不限标签</option>', ...tags.map((tag) => `<option value="${E(tag)}" ${section.tag === tag ? 'selected' : ''}>${E(tag)}</option>`)].join('');
      const typeOptions = ['<option value="">不限题型</option>', ...Object.entries(TYPE_LABELS).map(([value, label]) => `<option value="${value}" ${section.question_type === value ? 'selected' : ''}>${E(label)}</option>`)].join('');
      return `<section class="st-panel se-section" data-section="${index}">
        <div class="st-inline st-between"><b>分节 ${index + 1}</b><button class="st-link danger" data-act="remove-section" data-index="${index}" type="button">移除</button></div>
        <div class="st-form-grid">
          <label class="st-field"><span>分节标题</span><input class="st-input" data-sec="title" value="${E(section.title || '')}" placeholder="如：第一部分 基础题"></label>
          <label class="st-field"><span>每题分值</span><input class="st-input" data-sec="score_per" type="number" min="0.5" step="0.5" value="${Number(section.score_per) || 5}"></label>
          <label class="st-field"><span>抽题标签</span><select class="st-input" data-sec="tag">${tagOptions}</select></label>
          <label class="st-field"><span>抽题题型</span><select class="st-input" data-sec="question_type">${typeOptions}</select></label>
          <label class="st-field"><span>随机抽题数量</span><input class="st-input" data-sec="count" type="number" min="1" max="200" value="${Number(section.count) || 5}"></label>
          <div class="st-field"><span>或从题库选题（选了题目则忽略抽题条件）</span>
            <div class="st-inline">
              <input type="hidden" data-sec="question_ids" value="${E((section.question_ids || []).join(','))}">
              <button class="st-btn small" data-act="pick-questions" data-index="${index}" type="button">从题库选题</button>
              <span class="st-chip muted" data-picked-count="${index}">已选 ${(section.question_ids || []).length} 题</span>
              ${(section.question_ids || []).length ? `<button class="st-link danger" data-act="clear-picked" data-index="${index}" type="button">清空</button>` : ''}
            </div>
            ${(section.question_ids || []).length ? `<div class="st-row-sub" data-picked-ids="${index}">#${E((section.question_ids || []).join('、#'))}</div>` : ''}
          </div>
        </div>
      </section>`;
    }

    function readSectionsFromContainer(container, sections) {
      container.querySelectorAll('[data-section]').forEach((node) => {
        const idx = Number(node.dataset.section);
        if (!sections[idx]) return;
        const get = (key) => node.querySelector(`[data-sec="${key}"]`)?.value ?? '';
        sections[idx].title = String(get('title')).trim();
        sections[idx].score_per = Number(get('score_per')) || 5;
        sections[idx].tag = String(get('tag')).trim();
        sections[idx].question_type = String(get('question_type')).trim();
        sections[idx].count = Number(get('count')) || 0;
        const idsText = String(get('question_ids')).trim();
        sections[idx].question_ids = idsText ? idsText.split(/[,，\s]+/).map((x) => Number(x)).filter((n) => Number.isInteger(n) && n > 0) : [];
      });
    }

    function openTemplateModal(existing = null) {
      const tpl = existing || null;
      const spec = tpl?.spec || {};
      const tags = Object.keys(contextData?.by_tag || {});
      let sections = (spec.sections || [{ title: '第一部分', score_per: 5, tag: '', question_type: '', count: 5, question_ids: [] }]).map((s) => ({
        title: s.title || '', score_per: s.score_per || 5, tag: s.tag || '', question_type: s.question_type || '',
        count: s.count || (s.question_ids?.length || 5), question_ids: s.question_ids || [],
      }));
      const dialog = openDialog({ title: tpl ? '编辑考试模板' : '新建考试模板', subtitle: '分节可按标签/题型抽题，也可指定题目 ID', wide: true });
      dialog.body.innerHTML = `<form class="st-page" data-form="template">
        <div class="st-form-grid">
          <label class="st-field"><span>模板标题</span><input class="st-input" name="title" value="${E(tpl?.title || '')}" required placeholder="如：每周小测"></label>
          <label class="st-field"><span>考试时长（分钟）</span><input class="st-input" name="duration_minutes" type="number" min="1" max="600" value="${Number(spec.duration_minutes) || 60}"></label>
          <label class="st-field span2"><span>说明（可选）</span><input class="st-input" name="description" value="${E(tpl?.description || '')}" placeholder="考试范围或注意事项"></label>
        </div>
        <div class="st-inline st-between"><b>分节</b><button class="st-btn small" data-act="add-section" type="button">添加分节</button></div>
        <div class="st-list" data-sections>${sections.map((s, i) => sectionRowHtml(s, i, tags)).join('')}</div>
        <div class="st-hint">指定题目 ID 可以在题库列表中查看；若抽题条件匹配的题目不足，开考时会提示。</div>
        <div class="st-modal-actions">
          <button class="st-btn" type="button" data-st-modal-close>取消</button>
          <button class="st-btn primary" type="submit">${tpl ? '保存模板' : '创建模板'}</button>
        </div>
      </form>`;
      const form = dialog.body.querySelector('form');
      const sectionsBox = form.querySelector('[data-sections]');
      let pickerQuestions = null;
      async function ensureQuestions() {
        if (pickerQuestions) return pickerQuestions;
        const res = await call(`/questions${qs({ identity_id: identityId, limit: 500, status: 'active' })}`);
        pickerQuestions = res.items || [];
        return pickerQuestions;
      }
      sectionsBox.addEventListener('click', async (event) => {
        const btn = event.target.closest('[data-act]');
        if (!btn) return;
        readSectionsFromContainer(sectionsBox, sections);
        const act = btn.dataset.act;
        if (act === 'remove-section') {
          sections.splice(Number(btn.dataset.index), 1);
          if (!sections.length) sections.push({ title: '第一部分', score_per: 5, tag: '', question_type: '', count: 5, question_ids: [] });
        } else if (act === 'clear-picked') {
          const idx = Number(btn.dataset.index);
          if (sections[idx]) sections[idx].question_ids = [];
        } else if (act === 'pick-questions') {
          const idx = Number(btn.dataset.index);
          const section = sections[idx];
          if (!section) return;
          let list;
          try { list = await ensureQuestions(); } catch (error) { ctx.toast?.(error.message || '读取题库失败'); return; }
          openQuestionPicker(ctx, {
            questions: list,
            selected: section.question_ids || [],
            title: `为「${section.title || `分节 ${idx + 1}`}」选题`,
            onConfirm: (ids) => {
              section.question_ids = ids;
              sectionsBox.innerHTML = sections.map((x, i) => sectionRowHtml(x, i, tags)).join('');
            },
          });
          return;
        }
        sectionsBox.innerHTML = sections.map((x, i) => sectionRowHtml(x, i, tags)).join('');
      });
      form.querySelector('[data-act="add-section"]').addEventListener('click', () => {
        readSectionsFromContainer(sectionsBox, sections);
        sections.push({ title: `第 ${sections.length + 1} 部分`, score_per: 5, tag: '', question_type: '', count: 5, question_ids: [] });
        sectionsBox.innerHTML = sections.map((s, i) => sectionRowHtml(s, i, tags)).join('');
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        readSectionsFromContainer(sectionsBox, sections);
        const title = String(form.querySelector('[name="title"]').value || '').trim();
        if (!title) { ctx.toast?.('填写模板标题'); return; }
        if (!sections.length) { ctx.toast?.('至少需要一个分节'); return; }
        const normalizedSections = [];
        for (const [idx, s] of sections.entries()) {
          const out = { title: s.title || `第 ${idx + 1} 部分`, score_per: Number(s.score_per) || 5 };
          if (s.question_ids?.length) { out.question_ids = s.question_ids; }
          else {
            if (!s.count || s.count < 1) { ctx.toast?.(`第 ${idx + 1} 分节抽题数量必须大于 0`); return; }
            out.count = s.count;
            if (s.tag) out.tag = s.tag;
            if (s.question_type) out.question_type = s.question_type;
          }
          normalizedSections.push(out);
        }
        const body = {
          identity_id: identityId,
          title,
          description: String(form.querySelector('[name="description"]').value || '').trim(),
          spec: {
            duration_minutes: Number(form.querySelector('[name="duration_minutes"]').value) || 60,
            randomize: true,
            sections: normalizedSections,
          },
        };
        busy = true;
        try {
          if (tpl) await call(`/exam-templates/${tpl.id}`, 'PUT', body);
          else await call('/exam-templates', 'POST', body);
          ctx.toast?.(tpl ? '模板已更新' : '模板已创建');
          dialog.close();
          await refreshTemplates();
          render();
        } catch (error) { ctx.toast?.(error.message || '保存模板失败'); }
        finally { busy = false; }
      });
    }

    async function handleAction(act, target) {
      if (act === 'tab') {
        const next = target.dataset.tab;
        if (exam && next !== 'exam' && !examResult) {
          ctx.toast?.('考试进行中，请先交卷');
          return;
        }
        tab = next;
        if (tab === 'templates') { await refreshTemplates(); render(); }
        else if (tab === 'history') { await refreshHistory(); render(); }
        else {
          // 进入考试页时尝试恢复进行中的考试
          if (!exam && !examResult) {
            try {
              const res = await call(`/attempts${qs({ identity_id: identityId, kind: 'exam', limit: 5 })}`);
              const active = (res.items || []).find((a) => a.status === 'active');
              if (active) {
                const detail = await call(`/attempts/${active.id}`);
                await enterExamAttempt(detail.attempt);
                return;
              }
            } catch (_) {}
          }
          render();
        }
        return;
      }
      if (act === 'export-data') {
        try {
          const bundle = await call(`/export${qs({ identity_id: identityId })}`);
          downloadJson(`study-export-${new Date().toISOString().slice(0, 10)}.json`, bundle);
          ctx.toast?.('已导出学习数据');
        } catch (error) { ctx.toast?.(error.message || '导出失败'); }
        return;
      }
      if (act === 'self-grade') {
        const itemId = Number(target.dataset.item);
        const maxScore = (examResult.items || []).find((it) => it.id === itemId)?.max_score;
        const input = target.closest('.st-self-grade')?.querySelector('[data-grade-input]');
        const raw = Number(input?.value);
        if (!Number.isFinite(raw) || raw < 0) { ctx.toast?.('填写有效分数'); return; }
        if (maxScore && raw > Number(maxScore)) { ctx.toast?.(`分数不能超过 ${maxScore}`); return; }
        if (busy) return;
        busy = true; target.disabled = true;
        try {
          const res = await call(`/attempts/${examResult.id}/self-grade`, 'POST', { item_id: itemId, score: raw });
          examResult = res.attempt;
          ctx.toast?.('已记录自评');
          render();
        } catch (error) { ctx.toast?.(error.message || '自评失败'); target.disabled = false; }
        finally { busy = false; }
        return;
      }
      if (act === 'reload-templates') { await refreshTemplates(); render(); return; }
      if (act === 'reload-history') { await refreshHistory(); render(); return; }
      if (act === 'new-template') { openTemplateModal(); return; }
      if (act === 'edit-template') {
        const tpl = templates.find((t) => t.id === Number(target.dataset.id));
        if (tpl) openTemplateModal(tpl);
        return;
      }
      if (act === 'delete-template') {
        const id = Number(target.dataset.id);
        if (!window.confirm('确定删除这个考试模板？已有考试记录不受影响。')) return;
        try {
          await call(`/exam-templates/${id}`, 'DELETE');
          ctx.toast?.('模板已删除');
          await refreshTemplates(); render();
        } catch (error) { ctx.toast?.(error.message || '删除失败'); }
        return;
      }
      if (act === 'start-template') { await startTemplate(Number(target.dataset.id)); return; }
      if (act === 'exam-jump') { goTo(Number(target.dataset.index)); return; }
      if (act === 'exam-prev') { goTo(exam.index - 1); return; }
      if (act === 'exam-next') { goTo(exam.index + 1); return; }
      if (act === 'exam-flag') {
        saveDraft();
        const item = exam.attempt.items[exam.index];
        if (exam.flagged.has(item.id)) exam.flagged.delete(item.id); else exam.flagged.add(item.id);
        render();
        return;
      }
      if (act === 'exam-submit') { await submitExam(false); return; }
      if (act === 'result-back') {
        examResult = null; tab = 'history';
        await refreshHistory(); render(); return;
      }
      if (act === 'view-attempt') {
        const id = Number(target.dataset.id);
        try {
          const res = await call(`/attempts/${id}`);
          if (res.attempt.status === 'submitted') {
            examResult = res.attempt; exam = null; tab = 'exam'; render();
          } else if (res.attempt.remaining_seconds === 0) {
            ctx.toast?.('这场考试已超时，请重新开始');
          } else {
            await enterExamAttempt(res.attempt);
          }
        } catch (error) { ctx.toast?.(error.message || '读取记录失败'); }
        return;
      }
    }

    root.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-act]');
      if (!btn || !root.contains(btn)) return;
      handleAction(btn.dataset.act, btn).catch((error) => ctx.toast?.(error.message || '操作失败'));
    });

    (async () => {
      await refreshTemplates();
      render();
    })();
    return root;
  },
};
