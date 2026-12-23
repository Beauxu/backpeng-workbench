// 学习模块共享前端工具：API、题型展示、答题输入、格式化和弹窗。
export const API_BASE = '/api/plugins/study/v1';

export const TYPE_LABELS = {
  single_choice: '单选',
  multiple_choice: '多选',
  true_false: '判断',
  fill_blank: '填空',
  short_answer: '简答',
  essay: '论述',
  cloze: '完形填空',
};

export const TYPE_OPTIONS = Object.entries(TYPE_LABELS).map(([value, label]) => ({ value, label }));

export function typeLabel(type) {
  return TYPE_LABELS[type] || type || '题目';
}

export function esc(ctx, value) {
  const text = value == null ? '' : String(value);
  if (ctx && typeof ctx.escape === 'function') return ctx.escape(text);
  return text.replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

export function qs(params = {}) {
  const search = new URLSearchParams();
  Object.entries(params).forEach(([key, value]) => {
    if (value !== undefined && value !== null && value !== '') search.set(key, String(value));
  });
  const text = search.toString();
  return text ? `?${text}` : '';
}

export async function api(ctx, path, method = 'GET', body) {
  return ctx.api(`${API_BASE}${path}`, method, body);
}

export function fmtDateTime(value) {
  if (!value) return '';
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return String(value);
  const pad = (n) => String(n).padStart(2, '0');
  return `${date.getMonth() + 1}/${date.getDate()} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function fmtDuration(seconds) {
  const total = Math.max(0, Math.floor(Number(seconds) || 0));
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

export function stemText(payload) {
  const stem = payload?.stem;
  if (stem && typeof stem === 'object') return String(stem.text || '');
  return String(stem || '');
}

export function stemHtml(ctx, payload) {
  const stem = payload?.stem;
  const text = esc(ctx, stemText(payload)).replace(/\n/g, '<br>');
  const images = Array.isArray(stem?.images) ? stem.images : [];
  const imgHtml = images
    .filter((url) => /^https?:\/\//i.test(url) || String(url).startsWith('/'))
    .map((url) => `<img class="st-stem-image" src="${esc(ctx, url)}" alt="">`)
    .join('');
  return `<div class="st-stem-text">${text}</div>${imgHtml}`;
}

export function optionTextMap(payload) {
  const map = {};
  (payload?.options || []).forEach((opt) => { map[String(opt.id)] = String(opt.text || ''); });
  return map;
}

export function formatAnswer(payload, answer) {
  if (!answer) return '（未作答）';
  const type = payload?.question_type;
  const options = optionTextMap(payload);
  if (type === 'single_choice' || type === 'multiple_choice') {
    const ids = Array.isArray(answer.option_ids) ? answer.option_ids : [];
    return ids.length ? ids.map((id) => `${id}. ${options[id] || ''}`).join('；') : '（未作答）';
  }
  if (type === 'true_false') {
    if (answer.value === true) return '正确';
    if (answer.value === false) return '错误';
    return '（未作答）';
  }
  if (type === 'fill_blank' || type === 'cloze') {
    if (Array.isArray(answer.blanks) && answer.blanks.length) {
      return answer.blanks.map((blank) => (Array.isArray(blank) ? blank : [blank]).join(' / ')).join('；');
    }
    const texts = Array.isArray(answer.texts) ? answer.texts : (answer.text ? [answer.text] : []);
    return texts.join(' / ') || '（未作答）';
  }
  const reference = answer.reference || answer.text || '';
  return reference || '（无参考答案）';
}

let answerFormSeq = 0;

function initialRawValue(initialValue) {
  if (!initialValue) return null;
  if (Array.isArray(initialValue)) return initialValue;
  return initialValue;
}

// 创建答题输入控件；返回 { el, getValue, setValue, setDisabled, focus }。
export function createAnswerForm(payload, initialValue = null) {
  const type = payload?.question_type || 'single_choice';
  const seq = ++answerFormSeq;
  const wrap = document.createElement('div');
  wrap.className = 'st-answer-form';
  const raw = initialRawValue(initialValue);
  let getValue = () => null;
  let setValue = () => {};
  let setDisabled = () => {};
  let focus = () => {};

  if (type === 'single_choice' || type === 'multiple_choice') {
    const multiple = type === 'multiple_choice';
    const selected = new Set();
    if (raw) {
      const ids = Array.isArray(raw) ? raw : (Array.isArray(raw.option_ids) ? raw.option_ids : []);
      ids.forEach((id) => selected.add(String(id)));
    }
    const name = `st-opt-${seq}`;
    wrap.innerHTML = (payload.options || []).map((opt, index) => {
      const id = String(opt.id);
      const inputType = multiple ? 'checkbox' : 'radio';
      return `<label class="st-option" data-opt="${esc(document, id)}">
        <input type="${inputType}" name="${name}" value="${esc(document, id)}" ${selected.has(id) ? 'checked' : ''}>
        <span class="st-option-id">${esc(document, id)}</span>
        <span class="st-option-text">${esc(document, opt.text || '')}</span>
      </label>`;
    }).join('');
    const inputs = [...wrap.querySelectorAll('input')];
    const sync = () => {
      const picked = new Set(inputs.filter((i) => i.checked).map((i) => i.value));
      wrap.querySelectorAll('.st-option').forEach((node) => {
        node.classList.toggle('is-selected', picked.has(node.dataset.opt));
      });
    };
    inputs.forEach((input) => input.addEventListener('change', () => {
      if (!multiple && input.checked) {
        inputs.forEach((other) => { if (other !== input) other.checked = false; });
      }
      sync();
    }));
    sync();
    getValue = () => {
      const ids = inputs.filter((i) => i.checked).map((i) => i.value);
      return ids.length ? { option_ids: ids } : null;
    };
    setValue = (value) => {
      const ids = new Set(Array.isArray(value?.option_ids) ? value.option_ids.map(String) : []);
      inputs.forEach((i) => { i.checked = ids.has(i.value); });
      sync();
    };
    setDisabled = (disabled) => inputs.forEach((i) => { i.disabled = !!disabled; });
    focus = () => inputs[0]?.focus();
  } else if (type === 'true_false') {
    const name = `st-tf-${seq}`;
    const chosen = raw && typeof raw === 'object' ? raw.value : raw;
    wrap.innerHTML = `<div class="st-tf-row">
      <label class="st-option st-tf-option"><input type="radio" name="${name}" value="true" ${chosen === true || chosen === 'true' ? 'checked' : ''}><span class="st-option-text">正确</span></label>
      <label class="st-option st-tf-option"><input type="radio" name="${name}" value="false" ${chosen === false || chosen === 'false' ? 'checked' : ''}><span class="st-option-text">错误</span></label>
    </div>`;
    const inputs = [...wrap.querySelectorAll('input')];
    getValue = () => {
      const picked = inputs.find((i) => i.checked);
      return picked ? { value: picked.value === 'true' } : null;
    };
    setValue = (value) => {
      const picked = value && typeof value === 'object' ? value.value : value;
      inputs.forEach((i) => { i.checked = (i.value === 'true') === picked; });
    };
    setDisabled = (disabled) => inputs.forEach((i) => { i.disabled = !!disabled; });
    focus = () => inputs[0]?.focus();
  } else if (type === 'fill_blank' || type === 'cloze') {
    const count = Math.max(1, Number(payload.blank_count) || 1);
    let values = [];
    if (raw && typeof raw === 'object') {
      if (Array.isArray(raw.blanks)) values = raw.blanks.map((b) => (Array.isArray(b) ? b[0] || '' : b || ''));
      else if (Array.isArray(raw.texts)) values = raw.texts.map(String);
      else if (raw.text) values = [String(raw.text)];
    } else if (Array.isArray(raw)) values = raw.map(String);
    wrap.innerHTML = `<div class="st-blanks">${Array.from({ length: count }).map((_, idx) => `
      <label class="st-blank-row"><span>第 ${idx + 1} 空</span><input class="st-input" type="text" data-blank="${idx}" value="${esc(document, values[idx] || '')}" placeholder="输入答案"></label>
    `).join('')}</div>`;
    const inputs = [...wrap.querySelectorAll('input')];
    getValue = () => {
      const texts = inputs.map((i) => i.value.trim());
      return texts.some(Boolean) ? { texts } : null;
    };
    setValue = (value) => {
      let next = [];
      if (Array.isArray(value?.texts)) next = value.texts.map(String);
      else if (value?.text) next = [String(value.text)];
      inputs.forEach((i, idx) => { i.value = next[idx] || ''; });
    };
    setDisabled = (disabled) => inputs.forEach((i) => { i.disabled = !!disabled; });
    focus = () => inputs[0]?.focus();
  } else {
    const text = raw && typeof raw === 'object' ? (raw.text || raw.reference || '') : (raw || '');
    wrap.innerHTML = `<textarea class="st-input st-textarea" rows="4" placeholder="写下你的答案…">${esc(document, text)}</textarea>`;
    const textarea = wrap.querySelector('textarea');
    getValue = () => (textarea.value.trim() ? { text: textarea.value.trim() } : null);
    setValue = (value) => {
      const next = value && typeof value === 'object' ? (value.text || value.reference || '') : (value || '');
      textarea.value = next;
    };
    setDisabled = (disabled) => { textarea.disabled = !!disabled; };
    focus = () => textarea.focus();
  }
  return { el: wrap, getValue, setValue, setDisabled, focus };
}

// 轻量弹窗：返回 { root, body, close }。
export function openDialog({ title, subtitle = '', wide = false, onClose = null }) {
  const backdrop = document.createElement('div');
  backdrop.className = 'st-modal-backdrop';
  backdrop.innerHTML = `<section class="st-modal ${wide ? 'is-wide' : ''}" role="dialog" aria-modal="true">
    <header class="st-modal-head">
      <div><h3>${esc(document, title)}</h3>${subtitle ? `<p>${esc(document, subtitle)}</p>` : ''}</div>
      <button class="st-icon-btn" type="button" data-st-modal-close aria-label="关闭">✕</button>
    </header>
    <div class="st-modal-body"></div>
  </section>`;
  const close = () => {
    try { onClose?.(); } catch (_) {}
    backdrop.remove();
    document.removeEventListener('keydown', onKey);
  };
  const onKey = (event) => { if (event.key === 'Escape') close(); };
  backdrop.addEventListener('click', (event) => {
    if (event.target.closest?.('[data-st-modal-close]')) { close(); return; }
    if (event.target === backdrop) close();
  });
  document.addEventListener('keydown', onKey);
  document.body.appendChild(backdrop);
  return { root: backdrop, body: backdrop.querySelector('.st-modal-body'), close };
}

export function renderAnswerFigure(ctx, payload, answer) {
  const options = payload?.options || [];
  if (payload?.question_type === 'single_choice' || payload?.question_type === 'multiple_choice') {
    const picked = new Set(answer?.option_ids || []);
    return `<div class="st-result-options">${options.map((opt) => `
      <div class="st-result-option ${picked.has(opt.id) ? 'is-picked' : ''}"><span class="st-option-id">${esc(ctx, opt.id)}</span><span>${esc(ctx, opt.text)}</span></div>
    `).join('')}</div>`;
  }
  return `<div class="st-result-answer">${esc(ctx, formatAnswer(payload, answer))}</div>`;
}

// 触发浏览器下载一个 JSON 文件（用于数据导出）。
export function downloadJson(filename, data) {
  const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// 从题库多选题目；返回选中的题目 ID 数组。
// questions: 已加载的题目数组（含 id / stem / question_type / tags）。
export function openQuestionPicker(ctx, { questions = [], selected = [], title = '从题库选题', onConfirm } = {}) {
  const chosen = new Set((selected || []).map((id) => Number(id)).filter(Boolean));
  let search = '';
  let typeFilter = '';

  const dialog = openDialog({ title, subtitle: '搜索或按题型筛选，勾选要加入的题目', wide: true });
  const body = dialog.body;

  function visible() {
    const keyword = search.trim().toLowerCase();
    return questions.filter((q) => {
      if (typeFilter && q.question_type !== typeFilter) return false;
      if (!keyword) return true;
      const hay = `${q.id} ${stemText(q)} ${(q.tags || []).join(' ')}`.toLowerCase();
      return hay.includes(keyword);
    });
  }

  function renderBody() {
    const typeOptions = ['<option value="">全部题型</option>',
      ...Object.entries(TYPE_LABELS).map(([value, label]) => `<option value="${value}" ${typeFilter === value ? 'selected' : ''}>${esc(document, label)}</option>`)].join('');
    const list = visible();
    const rows = list.length ? list.map((q) => {
      const checked = chosen.has(Number(q.id));
      const tags = (q.tags || []).map((tag) => `<span class="st-chip muted">${esc(document, tag)}</span>`).join('');
      return `<label class="st-pick-row ${checked ? 'is-picked' : ''}">
        <input type="checkbox" data-qid="${q.id}" ${checked ? 'checked' : ''}>
        <span class="st-pick-id">#${q.id}</span>
        <span class="st-pick-main">
          <span class="st-pick-stem">${esc(document, stemText(q)) || '（无题干）'}</span>
          <span class="st-meta"><span class="st-chip">${esc(document, typeLabel(q.question_type))}</span>${tags}</span>
        </span>
      </label>`;
    }).join('') : '<div class="st-empty">没有匹配的题目。</div>';
    body.innerHTML = `<div class="st-pick">
      <div class="st-inline">
        <input class="st-input st-grow" data-pick-search type="search" value="${esc(document, search)}" placeholder="搜索题干 / 标签 / 编号" aria-label="搜索题目">
        <select class="st-input st-w130" data-pick-type aria-label="题型">${typeOptions}</select>
      </div>
      <div class="st-row-sub">共 ${list.length} 道 · 已选 <b data-pick-count>${chosen.size}</b> 道</div>
      <div class="st-list st-scroll st-pick-list">${rows}</div>
      <div class="st-modal-actions">
        <button class="st-btn" type="button" data-st-modal-close>取消</button>
        <button class="st-btn" type="button" data-pick-clear>清空已选</button>
        <button class="st-btn primary" type="button" data-pick-ok>确定（${chosen.size} 道）</button>
      </div>
    </div>`;
  }

  body.addEventListener('click', (event) => {
    const check = event.target.closest('input[data-qid]');
    if (check) {
      const id = Number(check.dataset.qid);
      if (check.checked) chosen.add(id); else chosen.delete(id);
      check.closest('.st-pick-row')?.classList.toggle('is-picked', check.checked);
      const countEl = body.querySelector('[data-pick-count]');
      if (countEl) countEl.textContent = String(chosen.size);
      const okBtn = body.querySelector('[data-pick-ok]');
      if (okBtn) okBtn.textContent = `确定（${chosen.size} 道）`;
      return;
    }
    if (event.target.closest('[data-pick-clear]')) {
      chosen.clear();
      renderBody();
      return;
    }
    if (event.target.closest('[data-pick-ok]')) {
      dialog.close();
      onConfirm?.([...chosen], questions.filter((q) => chosen.has(Number(q.id))));
    }
  });
  body.addEventListener('input', (event) => {
    if (!event.target.matches('[data-pick-search]')) return;
    search = event.target.value;
    const caret = event.target.selectionStart;
    renderBody();
    const next = body.querySelector('[data-pick-search]');
    if (next) { next.focus(); try { next.setSelectionRange(caret, caret); } catch (_) {} }
  });
  body.addEventListener('change', (event) => {
    if (!event.target.matches('[data-pick-type]')) return;
    typeFilter = event.target.value;
    renderBody();
  });

  renderBody();
  return dialog;
}

// 标签输入：逗号分隔 + 实时下拉联想（按已输入的片段做前缀/包含匹配）。
// root: 容器元素；input: 文本框；candidates: 已有标签数组（可带计数对象 {标签: 次数}）。
export function attachTagSuggest({ input, listHost, candidates = [] }) {
  if (!input || !listHost) return null;
  const nameList = Array.isArray(candidates) ? candidates : Object.keys(candidates || {});
  const pool = [...new Set(nameList.map((n) => String(n)).filter(Boolean))];
  let active = -1;
  let shown = [];

  function currentFragment() {
    const raw = input.value;
    const parts = raw.split(/[,，]/);
    const last = parts[parts.length - 1] || '';
    return { text: last.trim(), start: parts.slice(0, -1).join(','), hasPrev: parts.length > 1 };
  }

  function matches(fragment) {
    if (!fragment) return pool.slice(0, 8);
    const low = fragment.toLowerCase();
    const picked = new Set(input.value.split(/[,，]/).map((s) => s.trim()).filter(Boolean));
    return pool.filter((tag) => !picked.has(tag) && tag.toLowerCase().includes(low))
      .sort((a, b) => (a.startsWith(fragment) === b.startsWith(fragment) ? a.length - b.length : (a.startsWith(fragment) ? -1 : 1)))
      .slice(0, 8);
  }

  function hide() {
    listHost.innerHTML = '';
    listHost.hidden = true;
    active = -1;
  }

  function paint() {
    const { text, hasPrev } = currentFragment();
    shown = matches(text);
    if (!shown.length) { hide(); return; }
    listHost.innerHTML = shown.map((tag, i) => `<button type="button" class="st-tag-option ${i === active ? 'is-active' : ''}" data-tag-option="${escapeHtml(tag)}">${escapeHtml(tag)}</button>`).join('');
    listHost.hidden = false;
  }

  function apply(tag) {
    const { start } = currentFragment();
    const parts = input.value.split(/[,，]/);
    parts.pop();
    parts.push(tag);
    input.value = parts.join(', ');
    input.dispatchEvent(new Event('input', { bubbles: true }));
    hide();
  }

  input.addEventListener('input', paint);
  input.addEventListener('focus', paint);
  input.addEventListener('keydown', (event) => {
    if (listHost.hidden) return;
    if (event.key === 'ArrowDown') { event.preventDefault(); active = (active + 1) % shown.length; paint(); }
    else if (event.key === 'ArrowUp') { event.preventDefault(); active = (active - 1 + shown.length) % shown.length; paint(); }
    else if (event.key === 'Enter' && active >= 0) { event.preventDefault(); apply(shown[active]); }
    else if (event.key === 'Escape') { hide(); }
  });
  listHost.addEventListener('mousedown', (event) => {
    const btn = event.target.closest('[data-tag-option]');
    if (btn) { event.preventDefault(); apply(btn.dataset.tagOption); }
  });
  input.addEventListener('blur', () => setTimeout(hide, 120));
  return { hide };
}

function escapeHtml(value) {
  return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => (
    { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}
