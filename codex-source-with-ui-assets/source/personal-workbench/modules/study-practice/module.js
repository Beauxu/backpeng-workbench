// 刷题：题库管理、导入、练习（立即判分/整卷交卷）与错题本。
import {
  TYPE_LABELS, TYPE_OPTIONS, typeLabel, esc, qs, api, fmtDateTime,
  stemText, stemHtml, formatAnswer, createAnswerForm, openDialog, downloadJson, attachTagSuggest,
} from '../study/common.js?v=1.1.1';

export default {
  id: 'study-practice',
  apiVersion: 2,
  render(ctx) {
    const root = document.createElement('div');
    root.className = 'st-page sp-root';
    const identityId = ctx.identity?.id;
    let tab = 'bank';
    let contextData = null;
    let questions = [];
    let wrongItems = [];
    let filters = { search: '', tag: '', type: '' };
    let practice = null;
    let practiceResult = null;
    let currentForm = null;
    let currentItemId = null;
    let busy = false;
    let loading = false;
    const E = (value) => esc(ctx, value);

    if (!identityId) {
      root.innerHTML = '<div class="st-empty"><strong>学习模块需要放在身份页</strong>请把这个模块添加到某个身份下再使用。</div>';
      return root;
    }

    root.innerHTML = '<div class="st-loading">读取学习数据…</div>';

    async function call(path, method, body) {
      return api(ctx, path, method, body);
    }

    async function refreshBank() {
      loading = true;
      try {
        const [ctxData, list] = await Promise.all([
          call(`/context${qs({ identity_id: identityId })}`),
          call(`/questions${qs({ identity_id: identityId, limit: 200, search: filters.search, tag: filters.tag, type: filters.type, status: 'active' })}`),
        ]);
        contextData = ctxData;
        questions = list.items || [];
      } catch (error) {
        ctx.toast?.(error.message || '读取题库失败');
      } finally {
        loading = false;
      }
    }

    async function refreshWrong() {
      try {
        const res = await call(`/wrong-book${qs({ identity_id: identityId })}`);
        wrongItems = res.items || [];
      } catch (error) {
        ctx.toast?.(error.message || '读取错题本失败');
      }
    }

    function render() {
      if (tab === 'bank') {
        root.innerHTML = bankHtml();
      } else if (tab === 'practice') {
        root.innerHTML = practiceHtml();
      } else {
        root.innerHTML = wrongHtml();
      }
      bindPracticeForm();
    }

    function tabsHtml() {
      return `<div class="st-tabs" role="tablist">
        <button class="st-tab ${tab === 'bank' ? 'active' : ''}" data-act="tab" data-tab="bank" type="button">题库</button>
        <button class="st-tab ${tab === 'practice' ? 'active' : ''}" data-act="tab" data-tab="practice" type="button">练习</button>
        <button class="st-tab ${tab === 'wrong' ? 'active' : ''}" data-act="tab" data-tab="wrong" type="button">错题本${wrongItems.length ? ` (${wrongItems.length})` : ''}</button>
      </div>`;
    }

    function bankHtml() {
      const stats = contextData || {};
      const tags = Object.keys(stats.by_tag || {});
      const typeOptions = [['', '全部题型'], ...Object.entries(TYPE_LABELS)].map(([value, label]) =>
        `<option value="${E(value)}" ${filters.type === value ? 'selected' : ''}>${E(label)}</option>`).join('');
      const tagOptions = ['<option value="">全部标签</option>', ...tags.map((tag) =>
        `<option value="${E(tag)}" ${filters.tag === tag ? 'selected' : ''}>${E(tag)} (${stats.by_tag[tag]})</option>`)].join('');
      const list = questions.length ? questions.map(questionRowHtml).join('') : `
        <div class="st-empty"><strong>题库还是空的</strong>
          可以先新建题目、粘贴 JSON/Markdown 导入，或用 AI 按约定 JSON 批量写入。
          <div class="st-empty-actions">
            <button class="st-btn small" data-act="new-question" type="button">新建题目</button>
            <button class="st-btn small" data-act="open-import" type="button">批量导入</button>
          </div>
        </div>`;
      return `
        <div class="st-head">
          <div><h2>刷题</h2><p>题库、练习与错题复习</p></div>
          <div class="st-head-actions">
            <button class="st-btn small primary" data-act="open-practice-config" type="button">开始练习</button>
            <button class="st-btn small" data-act="new-question" type="button">新建</button>
            <button class="st-btn small" data-act="open-import" type="button">导入</button>
            <button class="st-btn small" data-act="export-data" type="button">导出</button>
          </div>
        </div>
        ${tabsHtml()}
        <div class="st-stats">
          <div class="st-stat"><b>${Number(stats.question_count) || 0}</b><span>题库题目</span></div>
          <div class="st-stat"><b>${Number(stats.wrong_count) || 0}</b><span>错题</span></div>
          <div class="st-stat"><b>${Number(stats.cards_due) || 0}</b><span>待背卡片</span></div>
        </div>
        <div class="st-inline">
          <input class="st-input st-grow" data-field="search" type="search" value="${E(filters.search)}" placeholder="搜索题干 / 标签" aria-label="搜索题库">
          <select class="st-input st-w110" data-field="type" aria-label="题型筛选">${typeOptions}</select>
          <select class="st-input st-w130" data-field="tag" aria-label="标签筛选">${tagOptions}</select>
          <button class="st-btn small" data-act="search" type="button">筛选</button>
        </div>
        <div class="st-row-sub">共 ${questions.length} 道${filters.search || filters.tag || filters.type ? '（已筛选）' : ''}${loading ? ' · 读取中…' : ''}</div>
        <div class="st-list st-scroll sp-scroll" data-bank-list>${list}</div>`;
    }

    function questionRowHtml(q) {
      const payload = { stem: q.stem, question_type: q.question_type, options: q.options };
      const tags = (q.tags || []).map((tag) => `<button class="st-chip" data-act="filter-tag" data-tag="${E(tag)}" type="button">${E(tag)}</button>`).join('');
      const answerHint = formatAnswer(payload, q.answer);
      return `<div class="st-row">
        <div class="st-row-main">
          <div class="st-meta">
            <span class="st-chip id">#${q.id}</span>
            <span class="st-chip">${E(typeLabel(q.question_type))}</span>
            <span class="st-chip muted">难度 ${Number(q.difficulty) || 3}</span>
            ${q.version > 1 ? `<span class="st-chip muted">v${q.version}</span>` : ''}
            ${tags}
          </div>
          <div class="st-row-title">${E(stemText(q))}</div>
          <div class="st-row-sub">答案：${E(answerHint.length > 80 ? answerHint.slice(0, 80) + '…' : answerHint)}</div>
        </div>
        <div class="st-row-actions">
          <button class="st-btn small ghost" data-act="edit-question" data-id="${q.id}" type="button">编辑</button>
          <button class="st-btn small danger" data-act="delete-question" data-id="${q.id}" type="button">删除</button>
        </div>
      </div>`;
    }

    function practiceLandingHtml() {
      return `<div class="st-panel">
        <div class="st-inline st-between">
          <div><b>开始一组练习</b><div class="st-row-sub">可立即判分或整卷交卷；错题会自动进入错题本。</div></div>
          <button class="st-btn small primary" data-act="open-practice-config" type="button">配置练习</button>
        </div>
        <div class="st-inline st-mt9">
          <button class="st-btn small" data-act="quick-practice" data-scope="all" type="button">练全部题库</button>
          <button class="st-btn small" data-act="quick-practice" data-scope="wrong" type="button">练错题本</button>
        </div>
      </div>`;
    }

    function practiceHtml() {
      if (practiceResult) return practiceResultHtml();
      if (!practice) {
        return `<div class="st-head"><div><h2>刷题</h2><p>答题并查看解析</p></div></div>${tabsHtml()}${practiceLandingHtml()}`;
      }
      const { attempt } = practice;
      const items = attempt.items || [];
      const item = items[practice.index];
      if (!item) return `${tabsHtml()}<div class="st-empty">本次练习没有题目。</div>`;
      const answered = items.filter((it) => it.answer || practice.drafts?.[it.id]).length;
      const percent = items.length ? Math.round((answered / items.length) * 100) : 0;
      const feedback = practice.results?.[item.id];
      const isImmediate = practice.mode === 'immediate';
      const locked = isImmediate && !!feedback;
      const payload = item.payload;
      const tags = (payload.tags || []).map((tag) => `<span class="st-chip muted">${E(tag)}</span>`).join('');
      const navButtons = isImmediate
        ? (locked
            ? `<button class="st-btn primary" data-act="practice-next" type="button">${practice.index >= items.length - 1 ? '完成练习' : '下一题'}</button>`
            : `<button class="st-btn" data-act="practice-skip" type="button">跳过</button><button class="st-btn primary" data-act="practice-answer" type="button">提交答案</button>`)
        : `<button class="st-btn small" data-act="practice-prev" type="button" ${practice.index <= 0 ? 'disabled' : ''}>上一题</button>
           <button class="st-btn small" data-act="practice-next" type="button">${practice.index >= items.length - 1 ? '检查并交卷' : '下一题'}</button>
           <button class="st-btn small primary" data-act="practice-finish" type="button">交卷</button>`;
      return `
        <div class="st-head">
          <div><h2>${E(attempt.title || '练习')}</h2><p>${isImmediate ? '立即判分' : '整卷交卷'} · 第 ${practice.index + 1} / ${items.length} 题 · 已答 ${answered} 题</p></div>
          <div class="st-head-actions">
            <button class="st-btn small" data-act="practice-stop" type="button">结束练习</button>
          </div>
        </div>
        <progress class="st-progress" max="100" value="${percent}"></progress>
        <div class="st-card st-question-card" data-practice-item="${item.id}">
          <div class="st-question-head">
            <span class="st-question-index">第 ${practice.index + 1} 题</span>
            <span class="st-chip">${E(typeLabel(payload.question_type))}</span>
            ${tags}
            ${item.max_score && item.max_score !== 1 ? `<span class="st-chip muted">${item.max_score} 分</span>` : ''}
          </div>
          <div class="st-stem">${stemHtml(ctx, payload)}</div>
          <div data-answer-slot></div>
          ${feedback ? feedbackHtml(feedback) : ''}
        </div>
        <div class="st-inline st-between">
          <div class="st-muted">${isImmediate ? (locked ? '已判定，查看解析后继续。' : '作答后点「提交答案」。') : '答案暂存，交卷后统一判分。'}</div>
          <div class="st-inline">${navButtons}</div>
        </div>`;
    }

    function feedbackHtml(feedback) {
      const result = feedback.result || {};
      const graded = !result.pending && result.correct !== null && result.correct !== undefined;
      const cls = result.pending ? 'pending' : (result.correct === true ? 'ok' : 'bad');
      const title = result.pending ? '待自评' : (result.correct === true ? '回答正确' : (graded ? '回答错误' : '已评分'));
      const answerHtml = feedback.answer ? `<div class="st-feedback-body"><span class="st-feedback-label">正确答案：</span>${E(formatAnswer(feedback.payload || {}, feedback.answer))}</div>` : '';
      const explainHtml = feedback.explanation ? `<div class="st-feedback-body"><span class="st-feedback-label">解析：</span>${E(feedback.explanation)}</div>` : '';
      const gradeHtml = result.pending
        ? `<div class="st-self-grade">
            <span class="st-muted">主观题请自评（满分 ${Number(feedback.maxScore || 0) || 0} 分）：</span>
            <input class="st-input st-w90" type="number" min="0" max="${Number(feedback.maxScore || 0) || 100}" step="0.5" value="${Number(result.score || 0)}" data-grade-input data-item="${feedback.itemId || ''}">
            <button class="st-btn small primary" data-act="self-grade" data-item="${feedback.itemId || ''}" type="button">提交自评</button>
          </div>`
        : '';
      return `<div class="st-feedback ${cls}">
        <b>${title}${result.score != null && result.max_score ? ` · ${result.score} / ${result.max_score} 分` : ''}</b>
        ${result.detail ? `<div class="st-feedback-body">${E(result.detail)}</div>` : ''}
        ${answerHtml}${explainHtml}${gradeHtml}
      </div>`;
    }

    function practiceResultHtml() {
      const attempt = practiceResult;
      const items = attempt.items || [];
      const correct = items.filter((it) => it.correct === true).length;
      const pending = items.filter((it) => it.pending).length;
      const score = Number(attempt.score || 0);
      const max = Number(attempt.max_score || 0);
      const list = items.map((item) => {
        const payload = item.payload;
        const sol = item.solution || {};
        const graded = !item.pending && item.correct !== null && item.correct !== undefined;
        const cls = item.pending ? 'pending' : (item.correct === true ? 'ok' : 'bad');
        const title = item.pending ? '待自评' : (item.correct === true ? '正确' : (graded ? '错误' : '已评分'));
        return `<div class="st-card st-question-card">
          <div class="st-question-head"><span class="st-question-index">第 ${item.position} 题</span><span class="st-chip">${E(typeLabel(payload.question_type))}</span><span class="st-chip ${cls === 'ok' ? 'ok' : (cls === 'bad' ? 'danger' : 'warn')}">${title}</span><span class="st-chip muted">${Number(item.score || 0)} / ${item.max_score} 分</span></div>
          <div class="st-stem">${stemHtml(ctx, payload)}</div>
          <div class="st-row-sub"><b>你的答案：</b>${E(formatAnswer(payload, item.answer))}</div>
          <div class="st-row-sub"><b>正确答案：</b>${E(formatAnswer(payload, sol.answer))}</div>
          ${sol.explanation ? `<div class="st-row-sub"><b>解析：</b>${E(sol.explanation)}</div>` : ''}
          ${item.pending ? `<div class="st-self-grade"><span class="st-muted">主观题请自评（满分 ${item.max_score} 分）：</span>
            <input class="st-input st-w90" type="number" min="0" max="${item.max_score}" step="0.5" value="${Number(item.score || 0)}" data-grade-input data-item="${item.id}">
            <button class="st-btn small primary" data-act="self-grade" data-item="${item.id}" type="button">提交自评</button></div>` : ''}
        </div>`;
      }).join('');
      return `
        <div class="st-head"><div><h2>练习结果</h2><p>${E(attempt.title || '练习')} · ${fmtDateTime(attempt.submitted_at)}</p></div>
          <div class="st-head-actions"><button class="st-btn small" data-act="result-bank" type="button">返回题库</button><button class="st-btn small primary" data-act="open-practice-config" type="button">再练一组</button></div>
        </div>
        <div class="st-stats">
          <div class="st-stat"><b>${score}</b><span>得分 / ${max}</span></div>
          <div class="st-stat"><b>${correct}</b><span>答对</span></div>
          <div class="st-stat"><b>${Math.max(0, items.length - correct)}</b><span>未对</span></div>
          ${pending ? `<div class="st-stat"><b>${pending}</b><span>待自评</span></div>` : ''}
        </div>
        <div class="st-list st-scroll sp-scroll">${list}</div>`;
    }

    function wrongHtml() {
      const list = wrongItems.length ? wrongItems.map((q) => `
        <div class="st-row">
          <div class="st-row-main">
            <div class="st-meta"><span class="st-chip id">#${q.id}</span><span class="st-chip">${E(typeLabel(q.question_type))}</span>${(q.tags || []).map((tag) => `<span class="st-chip muted">${E(tag)}</span>`).join('')}<span class="st-chip warn">错 ${q.wrong_count} 次</span></div>
            <div class="st-row-title">${E(stemText(q))}</div>
            <div class="st-row-sub">最近答错：${E(fmtDateTime(q.last_wrong_at))}</div>
          </div>
          <div class="st-row-actions">
            <button class="st-btn small ghost" data-act="edit-question" data-id="${q.id}" type="button">编辑</button>
            <button class="st-btn small" data-act="wrong-remove" data-id="${q.id}" type="button">移出</button>
          </div>
        </div>`).join('') : `<div class="st-empty"><strong>错题本是空的</strong>练习中答错或考试中失分的题目会自动收集到这里。</div>`;
      return `
        <div class="st-head"><div><h2>错题本</h2><p>答错后自动收录，可单题移出</p></div>
          <div class="st-head-actions"><button class="st-btn small primary" data-act="quick-practice" data-scope="wrong" type="button" ${wrongItems.length ? '' : 'disabled'}>练错题</button><button class="st-btn small" data-act="reload-wrong" type="button">刷新</button></div>
        </div>
        ${tabsHtml()}
        <div class="st-list st-scroll sp-scroll">${list}</div>`;
    }

    function bindPracticeForm() {
      if (tab !== 'practice' || practiceResult || !practice) {
        currentForm = null; currentItemId = null; return;
      }
      const item = practice.attempt.items[practice.index];
      if (!item) return;
      const slot = root.querySelector('[data-answer-slot]');
      if (!slot) return;
      const feedback = practice.results?.[item.id];
      const isImmediate = practice.mode === 'immediate';
      const initial = item.answer || practice.drafts?.[item.id] || null;
      const form = createAnswerForm(item.payload, initial);
      currentForm = form;
      currentItemId = item.id;
      slot.appendChild(form.el);
      if (isImmediate && feedback) form.setDisabled(true);
    }

    function saveDraft() {
      if (!practice || !currentForm || !currentItemId) return;
      const value = currentForm.getValue();
      if (!practice.drafts) practice.drafts = {};
      if (value) practice.drafts[currentItemId] = value;
      else delete practice.drafts[currentItemId];
    }

    async function startPractice(body) {
      if (busy) return;
      busy = true;
      try {
        const res = await call('/practice/start', 'POST', { identity_id: identityId, ...body });
        const attempt = res.attempt;
        const items = attempt.items || [];
        let idx = items.findIndex((it) => it.answer == null);
        if (idx < 0) idx = 0;
        practice = { attempt, index: idx, mode: attempt.mode || body.mode || 'immediate', results: {}, drafts: {} };
        for (const item of items) {
          if (item.answer) practice.drafts[item.id] = item.answer;
        }
        practiceResult = null;
        tab = 'practice';
        render();
      } catch (error) {
        ctx.toast?.(error.message || '无法开始练习');
      } finally {
        busy = false;
      }
    }

    async function submitAnswer() {
      if (!practice || busy) return;
      const item = practice.attempt.items[practice.index];
      const value = currentForm?.getValue();
      if (!value) { ctx.toast?.('先作答再提交'); return; }
      busy = true;
      try {
        const res = await call(`/attempts/${practice.attempt.id}/answer`, 'POST', {
          item_id: item.id, answer: value,
        });
        if (res.expired) {
          practiceResult = res.attempt;
          render();
          return;
        }
        item.answer = value;
        item.correct = res.result?.correct;
        item.pending = res.result?.pending;
        item.score = res.result?.score;
        practice.results[item.id] = {
          result: res.result,
          answer: res.answer,
          explanation: res.explanation,
          payload: item.payload,
          itemId: item.id,
          maxScore: item.max_score,
        };
        render();
      } catch (error) {
        ctx.toast?.(error.message || '提交答案失败');
      } finally {
        busy = false;
      }
    }

    async function finishPractice() {
      if (!practice || busy) return;
      saveDraft();
      const items = practice.attempt.items || [];
      const answers = practice.mode === 'sheet'
        ? items.filter((it) => practice.drafts?.[it.id]).map((it) => ({ item_id: it.id, answer: practice.drafts[it.id] }))
        : [];
      busy = true;
      try {
        const res = await call(`/attempts/${practice.attempt.id}/submit`, 'POST', { answers });
        practiceResult = res.attempt;
        practice = null;
        render();
      } catch (error) {
        ctx.toast?.(error.message || '交卷失败');
      } finally {
        busy = false;
      }
    }

    async function selfGrade(itemId, maxScore, button) {
      const attemptId = practiceResult ? practiceResult.id : practice?.attempt?.id;
      if (!attemptId || busy) return;
      const holder = button?.closest('.st-self-grade') || root;
      const input = holder.querySelector('[data-grade-input]');
      const raw = Number(input?.value);
      if (!Number.isFinite(raw) || raw < 0) { ctx.toast?.('填写 0 到满分的分数'); return; }
      if (maxScore && raw > Number(maxScore)) { ctx.toast?.(`分数不能超过 ${maxScore}`); return; }
      busy = true;
      button && (button.disabled = true);
      try {
        const res = await call(`/attempts/${attemptId}/self-grade`, 'POST', { item_id: itemId, score: raw });
        if (practiceResult) {
          practiceResult = res.attempt;
        } else if (practice) {
          const fresh = (res.attempt.items || []).find((it) => it.id === itemId);
          const item = practice.attempt.items.find((it) => it.id === itemId);
          if (item && fresh) {
            item.correct = fresh.correct; item.pending = fresh.pending; item.score = fresh.score;
          }
          const fb = practice.results?.[itemId];
          if (fb && fresh) {
            fb.result = { ...(fb.result || {}), correct: fresh.correct, pending: fresh.pending,
              score: fresh.score, max_score: fresh.max_score, detail: fb.result?.detail };
          }
        }
        ctx.toast?.('已记录自评');
        render();
      } catch (error) {
        ctx.toast?.(error.message || '自评失败');
        button && (button.disabled = false);
      } finally {
        busy = false;
      }
    }

    async function exportData() {
      if (busy) return;
      busy = true;
      try {
        const bundle = await call(`/export${qs({ identity_id: identityId })}`);
        const stamp = new Date().toISOString().slice(0, 10);
        downloadJson(`study-export-${stamp}.json`, bundle);
        ctx.toast?.('已导出学习数据');
      } catch (error) {
        ctx.toast?.(error.message || '导出失败');
      } finally {
        busy = false;
      }
    }

    async function stopPractice() {
      if (!practice) return;
      if (!window.confirm('结束本次练习并查看结果？未作答题目按未答处理。')) return;
      saveDraft();
      await finishPractice();
    }

    function goNext() {
      if (!practice) return;
      saveDraft();
      const items = practice.attempt.items || [];
      if (practice.index >= items.length - 1) {
        finishPractice();
        return;
      }
      practice.index += 1;
      render();
    }

    function openPracticeConfig(defaults = {}) {
      const tags = Object.keys(contextData?.by_tag || {});
      const options = tags.map((tag) => `<option value="${E(tag)}" ${defaults.tag === tag ? 'selected' : ''}>${E(tag)}</option>`).join('');
      const dialog = openDialog({ title: '配置练习', subtitle: '选择题库范围、数量与判分方式' });
      dialog.body.innerHTML = `<form class="st-page" data-form="practice-config">
        <div class="st-form-grid">
          <label class="st-field"><span>练习范围</span>
            <select class="st-input" name="scope">
              <option value="all" ${(!defaults.scope || defaults.scope === 'all') ? 'selected' : ''}>全部题库</option>
              <option value="wrong" ${defaults.scope === 'wrong' ? 'selected' : ''}>错题本</option>
              <option value="tag" ${defaults.scope === 'tag' ? 'selected' : ''}>按标签</option>
            </select>
          </label>
          <label class="st-field"><span>标签（按标签时生效）</span>
            <select class="st-input" name="tag"><option value="">-- 选择标签 --</option>${options}</select>
          </label>
          <label class="st-field"><span>题目数量</span>
            <select class="st-input" name="count">
              ${[10, 20, 30, 50, 100].map((n) => `<option value="${n}" ${Number(defaults.count) === n ? 'selected' : ''}>${n} 题</option>`).join('')}
            </select>
          </label>
          <label class="st-field"><span>判分方式</span>
            <select class="st-input" name="mode">
              <option value="immediate" ${defaults.mode !== 'sheet' ? 'selected' : ''}>立即判分</option>
              <option value="sheet" ${defaults.mode === 'sheet' ? 'selected' : ''}>整卷交卷</option>
            </select>
          </label>
        </div>
        <div class="st-modal-actions">
          <button class="st-btn" type="button" data-st-modal-close>取消</button>
          <button class="st-btn primary" type="submit">开始练习</button>
        </div>
      </form>`;
      dialog.body.querySelector('form').addEventListener('submit', async (event) => {
        event.preventDefault();
        const fd = new FormData(event.currentTarget);
        const body = { scope: fd.get('scope'), count: Number(fd.get('count')), mode: fd.get('mode') };
        if (body.scope === 'tag') {
          body.tag = fd.get('tag');
          if (!body.tag) { ctx.toast?.('选择一个标签'); return; }
        }
        dialog.close();
        await startPractice(body);
      });
    }

    function parseOptionsText(text) {
      const lines = String(text || '').split('\n').map((line) => line.trim()).filter(Boolean);
      return lines.map((line, index) => {
        const m = line.match(/^([A-Za-z])[\.、\)．:：]\s*(.+)$/);
        if (m) return { id: m[1].toUpperCase(), text: m[2].trim() };
        return { id: String.fromCharCode(65 + index), text: line };
      });
    }

    function answerEditorHtml(type, existingAnswer) {
      const ans = existingAnswer || {};
      if (type === 'single_choice' || type === 'multiple_choice') {
        const ids = Array.isArray(ans.option_ids) ? ans.option_ids.join(',') : '';
        return `<input class="st-input" name="answer" value="${E(ids)}" placeholder="${type === 'single_choice' ? '如：B' : '如：A,C'}">`;
      }
      if (type === 'true_false') {
        const value = ans.value === false ? 'false' : 'true';
        return `<select class="st-input" name="answer"><option value="true" ${value === 'true' ? 'selected' : ''}>正确</option><option value="false" ${value === 'false' ? 'selected' : ''}>错误</option></select>`;
      }
      if (type === 'fill_blank' || type === 'cloze') {
        let text = '';
        if (Array.isArray(ans.blanks)) text = ans.blanks.map((b) => (Array.isArray(b) ? b.join('|') : b)).join('；');
        else if (Array.isArray(ans.texts)) text = ans.texts.join('|');
        return `<textarea class="st-input st-textarea" name="answer" rows="2" placeholder="一个空直接写答案，多种写法用 |；多个空用分号分隔">${E(text)}</textarea>`;
      }
      return `<textarea class="st-input st-textarea" name="answer" rows="3" placeholder="参考答案">${E(ans.reference || '')}</textarea>`;
    }

    function answerHelp(type) {
      if (type === 'single_choice' || type === 'multiple_choice') return '答案填选项字母；多选用英文逗号分隔。';
      if (type === 'true_false') return '选择正确或错误。';
      if (type === 'fill_blank' || type === 'cloze') return '一个空直接写答案；同一空多种写法用 |；多个空用分号分隔。';
      return '填写参考答案；可在解析中写关键词，用于关键词评分。';
    }

    function openQuestionModal(existing = null) {
      const isEdit = !!existing;
      const payload = existing || { question_type: 'single_choice', stem: { text: '' }, options: [], answer: {}, explanation: '', tags: [], difficulty: 3, external_id: '' };
      const type = payload.question_type || 'single_choice';
      const optionsText = (payload.options || []).map((opt) => `${opt.id}. ${opt.text}`).join('\n');
      const dialog = openDialog({ title: isEdit ? '编辑题目' : '新建题目', subtitle: '题干、选项与答案会按题型校验', wide: true });
      dialog.body.innerHTML = `<form class="st-page" data-form="question">
        <div class="st-form-grid">
          <label class="st-field"><span>题型</span>
            <select class="st-input" name="question_type">${TYPE_OPTIONS.map((o) => `<option value="${o.value}" ${o.value === type ? 'selected' : ''}>${o.label}</option>`).join('')}</select>
          </label>
          <label class="st-field"><span>难度（1–5）</span>
            <select class="st-input" name="difficulty">${[1,2,3,4,5].map((n) => `<option value="${n}" ${Number(payload.difficulty) === n ? 'selected' : ''}>${n}</option>`).join('')}</select>
          </label>
          <label class="st-field span2"><span>题干</span>
            <textarea class="st-input st-textarea" name="stem" rows="3" required placeholder="题目内容">${E(stemText(payload))}</textarea>
          </label>
          <label class="st-field span2" data-options-field ${type === 'single_choice' || type === 'multiple_choice' ? '' : 'hidden'}><span>选项（每行一个，如 A. 选项内容）</span>
            <textarea class="st-input st-textarea" name="options" rows="4" placeholder="A. 选项一&#10;B. 选项二">${E(optionsText)}</textarea>
          </label>
          <label class="st-field span2"><span>答案</span>
            <div data-answer-editor>${answerEditorHtml(type, payload.answer)}</div>
            <small class="st-muted" data-answer-help>${E(answerHelp(type))}</small>
          </label>
          <label class="st-field span2"><span>解析（可选）</span>
            <textarea class="st-input st-textarea" name="explanation" rows="2" placeholder="解析、依据或记忆提示">${E(payload.explanation || '')}</textarea>
          </label>
          <label class="st-field"><span>标签（逗号分隔，输入时会提示已有标签）</span>
            <input class="st-input" name="tags" value="${E((payload.tags || []).join(', '))}" placeholder="如 高等数学, 极限" autocomplete="off" data-tag-input>
            <div class="st-tag-suggest" hidden data-tag-list></div></label>
          <label class="st-field"><span>外部编号（可选 · 导入/更新时的去重键）</span>
            <input class="st-input" name="external_id" value="${E(payload.external_id || '')}" placeholder="如 math-001；留空则按内容去重"></label>
        </div>
        <div class="st-modal-actions">
          <button class="st-btn" type="button" data-st-modal-close>取消</button>
          <button class="st-btn primary" type="submit">${isEdit ? '保存修改' : '保存题目'}</button>
        </div>
      </form>`;
      const form = dialog.body.querySelector('form');
      attachTagSuggest({
        input: form.querySelector('[data-tag-input]'),
        listHost: form.querySelector('[data-tag-list]'),
        candidates: Object.keys(contextData?.by_tag || {}),
      });
      const typeSelect = form.querySelector('[name="question_type"]');
      const optionsField = form.querySelector('[data-options-field]');
      const answerEditor = form.querySelector('[data-answer-editor]');
      const answerHelpEl = form.querySelector('[data-answer-help]');
      typeSelect.addEventListener('change', () => {
        const nextType = typeSelect.value;
        optionsField.hidden = !(nextType === 'single_choice' || nextType === 'multiple_choice');
        answerEditor.innerHTML = answerEditorHtml(nextType, {});
        answerHelpEl.textContent = answerHelp(nextType);
      });
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        const fd = new FormData(form);
        const qtype = fd.get('question_type');
        const stem = String(fd.get('stem') || '').trim();
        if (!stem) { ctx.toast?.('题干不能为空'); return; }
        const options = (qtype === 'single_choice' || qtype === 'multiple_choice') ? parseOptionsText(fd.get('options')) : [];
        if ((qtype === 'single_choice' || qtype === 'multiple_choice') && options.length < 2) { ctx.toast?.('选择题至少需要 2 个选项'); return; }
        const rawAnswer = String(fd.get('answer') || '').trim();
        let answer;
        if (qtype === 'single_choice' || qtype === 'multiple_choice') {
          answer = { option_ids: rawAnswer.split(/[,，\s]+/).map((s) => s.trim().toUpperCase()).filter(Boolean) };
        } else if (qtype === 'true_false') {
          answer = { value: rawAnswer === 'true' };
        } else if (qtype === 'fill_blank' || qtype === 'cloze') {
          const parts = rawAnswer.split(/[;；]/).map((s) => s.trim()).filter(Boolean);
          if (parts.length <= 1) answer = { texts: (parts[0] || '').split(/[|｜]/).map((s) => s.trim()).filter(Boolean) };
          else answer = { blanks: parts.map((part) => part.split(/[|｜]/).map((s) => s.trim()).filter(Boolean)) };
        } else {
          answer = { reference: rawAnswer };
        }
        const body = {
          identity_id: identityId,
          question_type: qtype,
          stem: { text: stem },
          options,
          answer,
          explanation: String(fd.get('explanation') || '').trim(),
          tags: String(fd.get('tags') || '').split(/[,，]/).map((s) => s.trim()).filter(Boolean),
          difficulty: Number(fd.get('difficulty') || 3),
          external_id: String(fd.get('external_id') || '').trim(),
        };
        busy = true;
        try {
          if (isEdit) await call(`/questions/${existing.id}`, 'PUT', body);
          else await call('/questions', 'POST', body);
          ctx.toast?.(isEdit ? '题目已更新' : '题目已保存');
          dialog.close();
          await refreshBank();
          render();
        } catch (error) {
          ctx.toast?.(error.message || '保存失败');
        } finally {
          busy = false;
        }
      });
    }

    function openImportModal() {
      const dialog = openDialog({
        title: '批量导入题目',
        subtitle: '支持 JSON 数组或简单 Markdown；默认按 external_id / 内容幂等去重',
        wide: true,
      });
      dialog.body.innerHTML = `<form class="st-page" data-form="import">
        <div class="st-inline">
          <label class="st-field st-w140"><span>格式</span>
            <select class="st-input" name="format"><option value="json">JSON</option><option value="markdown">Markdown</option></select>
          </label>
          <label class="st-inline st-mt16"><input type="checkbox" name="upsert" checked> <span class="st-muted">同 external_id 内容变化时更新版本</span></label>
        </div>
        <label class="st-field"><span>内容</span>
          <textarea class="st-input st-textarea" name="content" rows="11" placeholder='[{"question_type":"single_choice","stem":"1+1=?","options":["1","2"],"answer":"B","tags":["数学"]}]'></textarea>
        </label>
        <div data-import-result></div>
        <div class="st-modal-actions">
          <button class="st-btn" type="button" data-import-preview>校验预览</button>
          <button class="st-btn" type="button" data-st-modal-close>取消</button>
          <button class="st-btn primary" type="submit">导入</button>
        </div>
      </form>`;
      const form = dialog.body.querySelector('form');
      const resultBox = dialog.body.querySelector('[data-import-result]');
      const contentInput = form.querySelector('[name="content"]');
      const formatSelect = form.querySelector('[name="format"]');
      const upsertInput = form.querySelector('[name="upsert"]');
      async function runImport(dryRun) {
        const content = contentInput.value.trim();
        if (!content) { ctx.toast?.('粘贴要导入的内容'); return; }
        busy = true;
        resultBox.innerHTML = '<div class="st-muted">处理中…</div>';
        try {
          const res = await call('/questions/import', 'POST', {
            identity_id: identityId,
            format: formatSelect.value,
            content,
            dry_run: dryRun,
            upsert: upsertInput.checked,
          });
          const s = res.summary || {};
          const errors = (res.results || []).filter((r) => r.status === 'error');
          resultBox.innerHTML = `<div class="st-panel">
            <b>${dryRun ? '预览结果' : '导入结果'}</b>
            <div class="st-row-sub">共 ${s.total || 0} 条 · 新增 ${s.created || 0}${dryRun ? `（将新增 ${s.would_create || 0}）` : ''} · 更新 ${s.updated || 0}${dryRun ? `（将更新 ${s.would_update || 0}）` : ''} · 跳过 ${s.skipped || 0} · 错误 ${s.errors || 0}</div>
            ${errors.length ? `<div class="st-error st-mt6">${errors.slice(0, 5).map((e) => `第 ${e.index + 1} 条：${E(e.error)}`).join('<br>')}</div>` : ''}
          </div>`;
          if (!dryRun && !errors.length) {
            ctx.toast?.(`导入完成：新增 ${s.created || 0}，更新 ${s.updated || 0}`);
            await refreshBank();
            dialog.close();
            render();
          }
        } catch (error) {
          resultBox.innerHTML = `<div class="st-error">${E(error.message || '导入失败')}</div>`;
        } finally {
          busy = false;
        }
      }
      dialog.root.querySelector('[data-import-preview]').addEventListener('click', () => runImport(true));
      form.addEventListener('submit', (event) => { event.preventDefault(); runImport(false); });
      const sampleBtn = document.createElement('button');
      sampleBtn.type = 'button';
      sampleBtn.className = 'st-link';
      sampleBtn.textContent = '填入 JSON 示例';
      sampleBtn.addEventListener('click', () => {
        formatSelect.value = 'json';
        contentInput.value = JSON.stringify([
          { external_id: 'demo-001', question_type: 'single_choice', stem: '示例：1+1=?', options: ['1', '2', '3'], answer: 'B', explanation: '基础算术', tags: ['示例'], difficulty: 1 },
          { external_id: 'demo-002', question_type: 'true_false', stem: '示例：地球是圆的。', answer: true, tags: ['示例'], difficulty: 1 },
        ], null, 2);
      });
      form.querySelector('.st-inline').appendChild(sampleBtn);
    }

    async function handleAction(act, target) {
      if (act === 'tab') {
        const next = target.dataset.tab;
        if (next === tab) return;
        if (practice && next !== 'practice' && !practiceResult) {
          ctx.toast?.('请先结束当前练习');
          return;
        }
        tab = next;
        if (tab === 'bank') { await refreshBank(); render(); }
        else if (tab === 'wrong') { await refreshWrong(); render(); }
        else { render(); }
        return;
      }
      if (act === 'search') {
        filters.search = root.querySelector('[data-field="search"]')?.value.trim() || '';
        filters.type = root.querySelector('[data-field="type"]')?.value || '';
        filters.tag = root.querySelector('[data-field="tag"]')?.value || '';
        await refreshBank(); render(); return;
      }
      if (act === 'filter-tag') {
        filters.tag = filters.tag === target.dataset.tag ? '' : target.dataset.tag;
        await refreshBank(); render(); return;
      }
      if (act === 'new-question') { openQuestionModal(); return; }
      if (act === 'edit-question') {
        const id = Number(target.dataset.id);
        const found = questions.find((q) => q.id === id) || wrongItems.find((q) => q.id === id);
        if (found) openQuestionModal(found);
        else {
          try {
            const full = await call(`/questions/${id}`);
            openQuestionModal(full);
          } catch (error) { ctx.toast?.(error.message || '读取题目失败'); }
        }
        return;
      }
      if (act === 'delete-question') {
        const id = Number(target.dataset.id);
        if (!window.confirm('确定删除这道题？已有答题记录的题目会改为停用以保留历史。')) return;
        try {
          const res = await call(`/questions/${id}`, 'DELETE');
          ctx.toast?.(res.deleted ? '题目已删除' : '题目已停用（保留历史答题）');
          await refreshBank(); await refreshWrong(); render();
        } catch (error) { ctx.toast?.(error.message || '删除失败'); }
        return;
      }
      if (act === 'open-import') { openImportModal(); return; }
      if (act === 'export-data') { await exportData(); return; }
      if (act === 'self-grade') {
        const holder = target.closest('.st-self-grade');
        const itemId = Number(target.dataset.item || holder?.querySelector('[data-grade-input]')?.dataset.item);
        const maxScore = practiceResult
          ? (practiceResult.items || []).find((it) => it.id === itemId)?.max_score
          : (practice?.attempt.items || []).find((it) => it.id === itemId)?.max_score;
        await selfGrade(itemId, maxScore, target);
        return;
      }
      if (act === 'open-practice-config') { openPracticeConfig(); return; }
      if (act === 'quick-practice') {
        const scope = target.dataset.scope || 'all';
        await startPractice({ scope, count: scope === 'wrong' ? 20 : 20, mode: 'immediate' });
        return;
      }
      if (act === 'reload-wrong') { await refreshWrong(); render(); return; }
      if (act === 'wrong-remove') {
        const id = Number(target.dataset.id);
        try {
          await call(`/wrong-book/${id}${qs({ identity_id: identityId })}`, 'DELETE');
          ctx.toast?.('已移出错题本');
          await refreshWrong(); render();
        } catch (error) { ctx.toast?.(error.message || '操作失败'); }
        return;
      }
      if (act === 'result-bank') {
        practiceResult = null; practice = null; tab = 'bank';
        await refreshBank(); await refreshWrong(); render(); return;
      }
      if (act === 'practice-answer') { await submitAnswer(); return; }
      if (act === 'practice-next') { goNext(); return; }
      if (act === 'practice-prev') {
        saveDraft();
        if (practice && practice.index > 0) { practice.index -= 1; render(); }
        return;
      }
      if (act === 'practice-skip') { goNext(); return; }
      if (act === 'practice-finish') { await finishPractice(); return; }
      if (act === 'practice-stop') { await stopPractice(); return; }
    }

    root.addEventListener('click', (event) => {
      const target = event.target.closest('[data-act]');
      if (!target || !root.contains(target)) return;
      handleAction(target.dataset.act, target).catch((error) => ctx.toast?.(error.message || '操作失败'));
    });
    root.addEventListener('change', (event) => {
      const field = event.target.closest('[data-field]');
      if (!field) return;
      if (field.dataset.field === 'tag' || field.dataset.field === 'type') {
        handleAction('search', field).catch(() => {});
      }
    });
    root.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter') return;
      const field = event.target.closest('[data-field="search"]');
      if (field) { event.preventDefault(); handleAction('search', field).catch(() => {}); }
    });

    (async () => {
      await refreshBank();
      render();
    })();
    return root;
  },
};
