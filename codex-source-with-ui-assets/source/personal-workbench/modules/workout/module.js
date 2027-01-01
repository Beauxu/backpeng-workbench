// 训练（workout）：模板 -> 逐组记录（带上次成绩）-> 历史，外加有氧与统计。
// 数据全局一份；进行中的草稿存服务端，刷新/换设备都不丢。
const API = '/api/plugins/workout/v1';
const TABS = [['train', '开练'], ['templates', '模板'], ['history', '历史'], ['cardio', '有氧']];
const CARDIO_KINDS = ['快走', '慢跑', '跑步', '骑车', '跳绳', '游泳', '椭圆机', '爬楼梯', '划船机', '其他'];
const PART_COLORS = ['#a78bfa', '#38bdf8', '#34d399', '#fbbf24', '#f472b6', '#94a3b8', '#f97316'];

function pad2(n) { return String(n).padStart(2, '0'); }
function todayISO() { const d = new Date(); return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`; }
function dayLabel(iso) {
  if (!iso) return '';
  const [y, m, d] = String(iso).split('-').map(Number);
  const date = new Date(y, m - 1, d);
  const week = ['日', '一', '二', '三', '四', '五', '六'][date.getDay()];
  return `${m} 月 ${d} 日 周${week}`;
}
function fmtNum(value, digits = 1) {
  if (value == null) return '—';
  const n = Number(value);
  return Number.isInteger(n) ? String(n) : n.toFixed(digits);
}
function setLabel(row) {
  if (!row) return '—';
  const w = row.weight == null ? '' : fmtNum(row.weight, 1);
  const r = row.reps == null ? '' : String(row.reps);
  return `${w || '?'}×${r || '?'}`;
}
function elapsed(startedAt) {
  if (!startedAt) return '';
  const start = new Date(startedAt).getTime();
  if (!Number.isFinite(start)) return '';
  const mins = Math.max(0, Math.round((Date.now() - start) / 60000));
  return mins < 60 ? `${mins} 分钟` : `${Math.floor(mins / 60)} 小时 ${mins % 60} 分`;
}
function volumeOf(items) {
  return items.reduce((sum, item) => sum + (item.sets || []).reduce((acc, row) =>
    acc + (row.done ? (Number(row.weight) || 0) * (Number(row.reps) || 0) : 0), 0), 0);
}

export default {
  id: 'workout',
  apiVersion: 3,

  render(ctx) {
    const esc = ctx.escape;
    const article = document.createElement('article');
    article.className = 'module-card wto-card';
    article.innerHTML = `
      <header class="module-card-head wto-head">
        <span class="module-card-title">训练</span>
        <nav class="wto-tabs" data-wto-tabs>
          ${TABS.map(([key, label]) => `<button class="wto-tab" type="button" data-tab="${key}">${esc(label)}</button>`).join('')}
        </nav>
      </header>
      <div class="wto-hero" data-wto-hero></div>
      <div class="wto-scroll" data-wto-scroll></div>
      <footer class="wto-foot" data-wto-foot hidden></footer>
      <dialog class="wto-dialog" data-wto-editor>
        <form method="dialog" class="wto-dialog-inner">
          <header class="wto-dialog-head">
            <h3 data-editor-title>新建模板</h3>
            <button class="wto-ghost" type="button" data-editor-close aria-label="关闭">✕</button>
          </header>
          <div class="wto-dialog-body">
            <label class="wto-field"><span>模板名</span><input class="wto-input" data-editor-name maxlength="40" placeholder="比如：推 / 拉 / 腿"></label>
            <label class="wto-field"><span>备注（可选）</span><input class="wto-input" data-editor-note maxlength="200"></label>
            <div class="wto-picker">
              <input class="wto-input" data-search placeholder="搜动作：中文名 / 英文 / 目标肌群" autocomplete="off">
              <div class="wto-facets" data-facets></div>
              <div class="wto-results" data-results></div>
            </div>
            <div class="wto-editor-items" data-editor-items></div>
          </div>
          <footer class="wto-dialog-foot">
            <span class="wto-hint" data-editor-hint>至少放一个动作</span>
            <button class="wto-ghost" type="button" data-editor-cancel>取消</button>
            <button class="wto-primary" type="button" data-editor-save>保存模板</button>
          </footer>
        </form>
      </dialog>
      <dialog class="wto-dialog" data-wto-detail>
        <form method="dialog" class="wto-dialog-inner">
          <header class="wto-dialog-head">
            <h3 data-detail-name>动作要点</h3>
            <button class="wto-ghost" type="button" data-detail-close aria-label="关闭">✕</button>
          </header>
          <div class="wto-dialog-body" data-detail-body></div>
        </form>
      </dialog>
      <p class="wto-toast" data-wto-toast hidden></p>
    `;
    return article;
  },

  mount(element, ctx) {
    const esc = ctx.escape;
    const els = {
      tabs: element.querySelector('[data-wto-tabs]'),
      hero: element.querySelector('[data-wto-hero]'),
      scroll: element.querySelector('[data-wto-scroll]'),
      foot: element.querySelector('[data-wto-foot]'),
      toast: element.querySelector('[data-wto-toast]'),
      editor: element.querySelector('[data-wto-editor]'),
      editorTitle: element.querySelector('[data-editor-title]'),
      editorName: element.querySelector('[data-editor-name]'),
      editorNote: element.querySelector('[data-editor-note]'),
      editorItems: element.querySelector('[data-editor-items]'),
      editorHint: element.querySelector('[data-editor-hint]'),
      editorSave: element.querySelector('[data-editor-save]'),
      search: element.querySelector('[data-search]'),
      facets: element.querySelector('[data-facets]'),
      results: element.querySelector('[data-results]'),
      detail: element.querySelector('[data-wto-detail]'),
      detailName: element.querySelector('[data-detail-name]'),
      detailBody: element.querySelector('[data-detail-body]'),
    };
    const state = {
      tab: 'train',
      data: null,
      active: null,          // {template_id, name, day, started_at, items:[{exercise_id,name,sets}]}
      last: {},
      expanded: new Set(),
      editor: { id: null, items: [] },
      facets: { body_part: [], equipment: [] },
      facet: { body_part: '', equipment: '' },
      searchTimer: 0,
      draftTimer: 0,
      toastTimer: 0,
      clockTimer: 0,
      disposed: false,
    };
    const api = (path, method = 'GET', body) => ctx.api(`${API}${path}`, method, body);

    function toast(message, isError) {
      els.toast.textContent = message;
      els.toast.classList.toggle('is-error', Boolean(isError));
      els.toast.hidden = false;
      els.toast.classList.add('is-show');
      window.clearTimeout(state.toastTimer);
      state.toastTimer = window.setTimeout(() => {
        els.toast.classList.remove('is-show');
        els.toast.hidden = true;
      }, 2200);
    }

    // ---------------------------------------------------------------- 渲染
    function heroHTML() {
      const stats = (state.data && state.data.stats) || {};
      const chips = [
        { label: '本周训练', value: `${stats.week_sessions || 0} 次`, hint: `周容量 ${fmtNum(stats.week_volume || 0)}` },
        { label: '本周组数', value: `${stats.week_sets || 0} 组`, hint: `本月 ${stats.month_sessions || 0} 次训练` },
        { label: '连续周数', value: `${stats.streak_weeks || 0} 周`, hint: stats.last_day ? `上次 ${dayLabel(stats.last_day)}` : '还没记录过训练' },
        { label: '本周有氧', value: `${stats.week_cardio_minutes || 0} 分钟`, hint: `${stats.week_cardio_count || 0} 次` },
      ];
      return chips.map((chip) => `
        <div class="wto-chip">
          <span class="wto-chip-label">${esc(chip.label)}</span>
          <strong class="wto-chip-value">${esc(chip.value)}</strong>
          <span class="wto-chip-hint">${esc(chip.hint)}</span>
        </div>`).join('');
    }

    function partBars(parts) {
      if (!parts || !parts.length) return '';
      const max = Math.max(...parts.map((row) => row.sets), 1);
      const barH = 22;
      const rows = parts.map((row, index) => `
        <div class="wto-bar-row">
          <span class="wto-bar-label">${esc(row.part)}</span>
          <svg class="wto-bar" viewBox="0 0 100 ${barH}" preserveAspectRatio="none">
            <rect x="0" y="4" width="${(row.sets / max * 100).toFixed(1)}" height="${barH - 8}" rx="3"
                  fill="${PART_COLORS[index % PART_COLORS.length]}"></rect>
          </svg>
          <span class="wto-bar-value">${row.sets} 组</span>
        </div>`).join('');
      return `<div class="wto-bars"><p class="wto-section-title">近 28 天肌群组数</p>${rows}</div>`;
    }

    function draftItems(active) {
      return active.items.map((item) => ({ exercise_id: item.exercise_id, name: item.name, sets: item.sets }));
    }

    function trainHTML() {
      if (!state.active) {
        const templates = (state.data && state.data.templates) || [];
        const cards = templates.map((tpl) => `
          <button class="wto-tpl" type="button" data-start="${esc(tpl.id)}">
            <strong>${esc(tpl.name)}</strong>
            <span>${tpl.count} 个动作${tpl.note ? ` · ${esc(tpl.note)}` : ''}</span>
          </button>`).join('');
        return `
          <div class="wto-start">
            ${state.data && state.data.draft ? `<div class="wto-resume">
                <span>有未完成的一次：${esc(state.data.draft.name || '自由训练')}（${(state.data.draft.items || []).length} 个动作）</span>
                <button class="wto-primary" type="button" data-resume>继续</button>
                <button class="wto-ghost" type="button" data-discard-draft>丢掉</button>
              </div>` : ''}
            ${cards || '<p class="wto-empty">还没有模板。先去「模板」建一个，或直接自由训练（现编动作也能记组）。</p>'}
            <div class="wto-start-actions">
              <button class="wto-primary" type="button" data-start="free">自由训练</button>
              <button class="wto-ghost" type="button" data-new-tpl>新建模板</button>
            </div>
            <p class="wto-hint">库里 ${(state.data && state.data.exercises_total) || 0} 个动作，可搜中文、英文或目标肌群。</p>
            ${partBars(state.data && state.data.stats && state.data.stats.body_parts)}
          </div>`;
      }
      const active = state.active;
      const blocks = active.items.map((item, itemIndex) => {
        const previous = state.last[item.exercise_id];
        const lastText = previous && previous.sets && previous.sets.length
          ? `上次 ${previous.sets.map((row) => setLabel(row)).join(' / ')}`
          : '第一次练这个';
        const rows = item.sets.map((row, index) => `
          <div class="wto-set ${row.done ? 'is-done' : ''}">
            <span class="wto-set-no">${index + 1}</span>
            <input class="wto-input wto-set-weight" data-cell="${itemIndex}:${index}:weight" inputmode="decimal"
                   value="${row.weight == null ? '' : esc(fmtNum(row.weight, 2))}" aria-label="重量">
            <span class="wto-set-unit">kg</span>
            <input class="wto-input wto-set-reps" data-cell="${itemIndex}:${index}:reps" inputmode="numeric"
                   value="${row.reps == null ? '' : esc(String(row.reps))}" aria-label="次数">
            <span class="wto-set-unit">次</span>
            <button class="wto-check" type="button" data-toggle="${itemIndex}:${index}" aria-label="标记完成">${row.done ? '✓' : ''}</button>
            <button class="wto-ghost wto-tiny" type="button" data-delset="${itemIndex}:${index}">删</button>
          </div>`).join('');
        return `
          <section class="wto-exercise">
            <header class="wto-exercise-head">
              <button class="wto-ex-name" type="button" data-detail="${esc(item.exercise_id)}">${esc(item.name)}</button>
              <span class="wto-ex-last">${esc(lastText)}</span>
              <button class="wto-ghost wto-tiny" type="button" data-addset="${itemIndex}">+ 一组</button>
              <button class="wto-ghost wto-tiny" type="button" data-delitem="${itemIndex}">移除</button>
            </header>
            ${rows || '<p class="wto-hint">还没有组，点「+ 一组」。</p>'}
          </section>`;
      }).join('');
      const volume = volumeOf(active.items);
      const doneSets = active.items.reduce((sum, item) => sum + (item.sets.filter((row) => row.done).length), 0);
      return `
        <div class="wto-active">
          <header class="wto-active-head">
            <strong>${esc(active.name || '自由训练')}</strong>
            <span>${elapsed(active.started_at)} · ${doneSets} 组已完成 · 容量 ${fmtNum(volume)}</span>
            <button class="wto-ghost wto-tiny" type="button" data-pick>加动作</button>
          </header>
          ${blocks}
          <div class="wto-pick" data-pick-panel hidden>
            <input class="wto-input" data-pick-search placeholder="搜动作加进这次训练" autocomplete="off">
            <div class="wto-results" data-pick-results></div>
          </div>
        </div>`;
    }

    function templatesHTML() {
      const templates = (state.data && state.data.templates) || [];
      if (!templates.length) {
        return `<p class="wto-empty">还没有模板。模板 = 一组动作 + 目标组次，练的时候一键铺开。</p>
                <button class="wto-primary" type="button" data-new-tpl>新建模板</button>`;
      }
      return `
        <div class="wto-tpl-list">
          ${templates.map((tpl) => `
            <div class="wto-tpl-row">
              <div class="wto-tpl-main">
                <strong>${esc(tpl.name)}</strong>
                <span class="wto-tpl-meta">${tpl.count} 个动作${tpl.note ? ` · ${esc(tpl.note)}` : ''}</span>
                <span class="wto-tpl-items">${esc((tpl.items || []).map((item) => item.name || item.exercise_id).join('、'))}</span>
              </div>
              <div class="wto-tpl-actions">
                <button class="wto-primary wto-tiny" type="button" data-start="${esc(tpl.id)}">开练</button>
                <button class="wto-ghost wto-tiny" type="button" data-edit="${esc(tpl.id)}">编辑</button>
                <button class="wto-ghost wto-tiny" type="button" data-del-tpl="${esc(tpl.id)}">删除</button>
              </div>
            </div>`).join('')}
        </div>
        <button class="wto-ghost" type="button" data-new-tpl>新建模板</button>`;
    }

    function historyHTML() {
      const sessions = (state.data && state.data.sessions) || [];
      if (!sessions.length) return '<p class="wto-empty">还没有训练记录。练完一次就会有。</p>';
      return `<div class="wto-history">${sessions.map((session) => {
        const open = state.expanded.has(String(session.id));
        const items = open ? session.items.map((item) => `
          <div class="wto-h-item">
            <strong>${esc(item.name)}</strong>
            <span>${item.sets.map((row) => `${setLabel(row)}${row.done ? '' : '(未计数)'}`).join(' · ')}</span>
            <span class="wto-h-vol">容量 ${fmtNum(item.volume)}</span>
          </div>`).join('') : '';
        return `
          <div class="wto-h-row">
            <button class="wto-h-head" type="button" data-toggle-session="${esc(session.id)}">
              <span class="wto-h-day">${esc(dayLabel(session.day))}</span>
              <strong>${esc(session.name || '训练')}</strong>
              <span class="wto-h-meta">${session.set_count} 组 · 容量 ${fmtNum(session.volume)}${session.duration_min ? ` · ${session.duration_min} 分` : ''}</span>
              <span class="wto-h-caret">${open ? '▾' : '▸'}</span>
            </button>
            ${items ? `<div class="wto-h-items">${items}</div>` : ''}
            ${open ? `<div class="wto-h-actions"><button class="wto-ghost wto-tiny" type="button" data-del-session="${esc(session.id)}">删除这次训练</button></div>` : ''}
          </div>`;
      }).join('')}</div>`;
    }

    function cardioHTML() {
      const rows = (state.data && state.data.cardio) || [];
      return `
        <div class="wto-cardio-form">
          <select class="wto-input" data-cardio-kind>${CARDIO_KINDS.map((kind) => `<option>${esc(kind)}</option>`).join('')}</select>
          <input class="wto-input" data-cardio-day type="date" value="${todayISO()}">
          <input class="wto-input" data-cardio-minutes inputmode="numeric" placeholder="分钟">
          <input class="wto-input" data-cardio-distance inputmode="decimal" placeholder="公里">
          <button class="wto-primary" type="button" data-cardio-save>记一笔</button>
        </div>
        ${rows.length ? `<div class="wto-cardio-list">${rows.map((row) => `
          <div class="wto-cardio-row">
            <span class="wto-cardio-day">${esc(dayLabel(row.day))}</span>
            <strong>${esc(row.kind)}</strong>
            <span>${row.minutes ? `${row.minutes} 分钟` : ''}${row.distance_km ? ` · ${fmtNum(row.distance_km)} km` : ''}${row.note ? ` · ${esc(row.note)}` : ''}</span>
            <button class="wto-ghost wto-tiny" type="button" data-del-cardio="${esc(row.id)}">删</button>
          </div>`).join('')}</div>` : '<p class="wto-empty">还没有有氧记录。</p>'}`;
    }

    function editorItemsHTML() {
      if (!state.editor.items.length) return '<p class="wto-hint">从上面搜索里点动作加进来。</p>';
      return state.editor.items.map((item, index) => `
        <div class="wto-edit-row">
          <span class="wto-edit-name">${esc(item.name)}</span>
          <label class="wto-mini">组<input class="wto-input wto-input-tiny" data-edit-sets="${index}" inputmode="numeric" value="${item.target_sets}"></label>
          <label class="wto-mini">次<input class="wto-input wto-input-tiny" data-edit-reps="${index}" value="${esc(item.target_reps)}"></label>
          <button class="wto-ghost wto-tiny" type="button" data-edit-del="${index}">删</button>
        </div>`).join('');
    }

    function paintFoot() {
      if (!state.active) { els.foot.hidden = true; els.foot.innerHTML = ''; return; }
      const doneSets = state.active.items.reduce((sum, item) => sum + item.sets.filter((row) => row.done).length, 0);
      els.foot.hidden = false;
      els.foot.innerHTML = `
        <span class="wto-foot-hint">草稿自动保存在服务端，刷新不丢</span>
        <button class="wto-ghost" type="button" data-abort>放弃</button>
        <button class="wto-primary" type="button" data-finish>${doneSets ? `结束并保存（${doneSets} 组）` : '结束并保存'}</button>`;
    }

    function paint() {
      if (state.disposed || !state.data) return;
      els.hero.innerHTML = heroHTML();
      els.tabs.querySelectorAll('.wto-tab').forEach((btn) => {
        btn.classList.toggle('is-active', btn.getAttribute('data-tab') === state.tab);
      });
      const body = { train: trainHTML, templates: templatesHTML, history: historyHTML, cardio: cardioHTML }[state.tab]();
      els.scroll.innerHTML = body;
      paintFoot();
    }

    // ---------------------------------------------------------------- 数据
    async function load() {
      try {
        state.data = await api('/state');
        if (!state.active && state.data.draft) state.active = normalizeDraft(state.data.draft);
        paint();
        if (state.active) await loadLast();
      } catch (error) {
        toast(error && error.message ? error.message : '读取失败', true);
      }
    }

    function normalizeDraft(draft) {
      const items = (draft.items || []).map((item) => ({
        exercise_id: item.exercise_id,
        name: item.name || item.exercise_id,
        target_reps: item.target_reps || '8-12',
        sets: (item.sets || []).map((row, index) => ({
          position: index + 1,
          weight: row.weight == null ? null : Number(row.weight),
          reps: row.reps == null ? null : Number(row.reps),
          done: Boolean(row.done),
        })),
      }));
      return {
        template_id: draft.template_id || null,
        name: draft.name || '自由训练',
        day: draft.day || todayISO(),
        started_at: draft.started_at || new Date().toISOString(),
        items,
      };
    }

    async function loadLast() {
      const ids = state.active ? state.active.items.map((item) => item.exercise_id) : [];
      if (!ids.length) return;
      try {
        const result = await api(`/last?ids=${encodeURIComponent(ids.join(','))}`);
        state.last = { ...state.last, ...(result.items || {}) };
        paint();
      } catch (error) {
        // 上次成绩只是提示，失败不影响记录
      }
    }

    function queueDraft() {
      window.clearTimeout(state.draftTimer);
      state.draftTimer = window.setTimeout(saveDraft, 700);
    }

    function saveDraft() {
      if (!state.active) return;
      api('/draft', 'PUT', {
        template_id: state.active.template_id,
        name: state.active.name,
        day: state.active.day,
        started_at: state.active.started_at,
        items: draftItems(state.active),
      }).then(() => refreshActiveHead()).catch(() => {});
    }

    async function startTemplate(templateId) {
      if (state.active) { toast('先把这次练完或放弃', true); return; }
      const tpl = templateId === 'free' ? null
        : (state.data.templates || []).find((row) => String(row.id) === String(templateId));
      const items = tpl
        ? tpl.items.map((item) => ({
            exercise_id: item.exercise_id, name: item.name || item.exercise_id, target_reps: item.target_reps,
            sets: Array.from({ length: item.target_sets || 3 }, (_, index) => ({ position: index + 1, weight: null, reps: null, done: false })),
          }))
        : [];
      state.active = {
        template_id: tpl ? tpl.id : null,
        name: tpl ? tpl.name : '自由训练',
        day: todayISO(),
        started_at: new Date().toISOString(),
        items,
      };
      state.tab = 'train';
      paint();
      await loadLast();
      if (!state.active.items.length) toast('点「加动作」从库里挑第一个');
      queueDraft();
    }

    async function finish() {
      const sets = [];
      state.active.items.forEach((item) => {
        item.sets.forEach((row, index) => {
          if (!row.done && row.weight == null && !row.reps) return;
          sets.push({ exercise_id: item.exercise_id, position: index + 1, weight: row.weight, reps: row.reps, done: row.done ? 1 : 0 });
        });
      });
      if (!sets.filter((row) => row.done).length) { toast('至少勾完一组', true); return; }
      const minutes = Math.max(0, Math.round((Date.now() - new Date(state.active.started_at).getTime()) / 60000));
      try {
        await api('/sessions', 'POST', {
          day: state.active.day, name: state.active.name, template_id: state.active.template_id,
          duration_min: minutes, sets,
        });
        const volume = volumeOf(state.active.items);
        state.active = null;
        state.last = {};
        toast(`已保存 · ${sets.filter((row) => row.done).length} 组 / 容量 ${fmtNum(volume)}`);
        state.tab = 'history';
        await load();
      } catch (error) {
        toast(error && error.message ? error.message : '保存失败', true);
      }
    }

    async function abort() {
      if (!window.confirm('丢掉这次训练（含已填的组）？')) return;
      try { await api('/draft', 'DELETE'); } catch (error) { /* 草稿没了也没关系 */ }
      state.active = null;
      state.tab = 'train';
      await load();
      toast('已放弃这次训练');
    }

    // ---------------------------------------------------------------- 搜索
    function facetsHTML() {
      const chip = (kind, list, current) => list.map((value) =>
        `<button class="wto-facet ${value === current ? 'is-active' : ''}" type="button" data-facet="${kind}:${esc(value)}">${esc(value)}</button>`).join('');
      return `
        <span class="wto-facet-label">部位</span>${chip('body_part', state.facets.body_part || [], state.facet.body_part)}
        <span class="wto-facet-label">器械</span>${chip('equipment', (state.facets.equipment || []).slice(0, 8), state.facet.equipment)}`;
    }

    function resultsHTML(items) {
      if (!items.length) return '<p class="wto-hint">没搜到。换个词，或只输入 2 个字。</p>';
      return items.map((item) => `
        <button class="wto-result" type="button" data-pick-ex="${esc(item.id)}">
          <strong>${esc(item.name)}</strong>
          <span>${esc(item.body_part)} · ${esc(item.equipment)} · ${esc((item.primary || []).slice(0, 2).join('/'))}</span>
        </button>`).join('');
    }

    async function search(keyword, target) {
      const params = new URLSearchParams({ q: keyword || '', limit: '24' });
      if (state.facet.body_part) params.set('body_part', state.facet.body_part);
      if (state.facet.equipment) params.set('equipment', state.facet.equipment);
      try {
        const result = await api(`/library?${params.toString()}`);
        if (result.facets) state.facets = result.facets;
        target.innerHTML = resultsHTML(result.items);
        if (els.facets && els.editor.open) els.facets.innerHTML = facetsHTML();
      } catch (error) {
        target.innerHTML = `<p class="wto-hint">${esc(error.message || '搜索失败')}</p>`;
      }
    }

    function addEditorItem(item) {
      if (state.editor.items.some((row) => row.exercise_id === item.id)) { toast('这个动作已经在模板里'); return; }
      state.editor.items.push({ exercise_id: item.id, name: item.name, target_sets: 3, target_reps: '8-12' });
      els.editorItems.innerHTML = editorItemsHTML();
    }

    function addActiveItem(item) {
      if (!state.active) return;
      state.active.items.push({
        exercise_id: item.id, name: item.name, target_reps: '8-12',
        sets: [{ position: 1, weight: null, reps: null, done: false }],
      });
      paint();
      loadLast();
      queueDraft();
    }

    async function saveEditor() {
      const items = state.editor.items.map((item, index) => ({
        exercise_id: item.exercise_id,
        target_sets: Number(element.querySelector(`[data-edit-sets="${index}"]`)?.value) || item.target_sets,
        target_reps: element.querySelector(`[data-edit-reps="${index}"]`)?.value || item.target_reps,
      }));
      const payload = { name: els.editorName.value.trim(), note: els.editorNote.value.trim(), items };
      try {
        if (state.editor.id) await api(`/templates/${state.editor.id}`, 'PUT', payload);
        else await api('/templates', 'POST', payload);
        els.editor.close();
        toast('模板已保存');
        await load();
      } catch (error) {
        toast(error && error.message ? error.message : '保存失败', true);
      }
    }

    function openEditor(template) {
      state.editor = { id: template ? template.id : null, items: template ? (template.items || []).map((item) => ({ ...item })) : [] };
      els.editorTitle.textContent = template ? '编辑模板' : '新建模板';
      els.editorName.value = template ? template.name : '';
      els.editorNote.value = template ? (template.note || '') : '';
      els.editorItems.innerHTML = editorItemsHTML();
      els.facets.innerHTML = facetsHTML();
      els.results.innerHTML = '';
      els.search.value = '';
      els.editor.showModal();
    }

    async function showDetail(exerciseId) {
      try {
        const result = await api(`/exercises/${encodeURIComponent(exerciseId)}`);
        const item = result.item;
        els.detailName.textContent = item.name;
        els.detailBody.innerHTML = `
          <p class="wto-detail-meta">${esc(item.body_part)} · ${esc(item.equipment)} · ${esc(item.level)}${item.type_raw ? ` · ${esc(item.type_raw)}` : ''}</p>
          ${(item.primary || []).length ? `<p class="wto-hint">主目标：${esc(item.primary.join('、'))}${(item.secondary || []).length ? ` ｜ 协同：${esc(item.secondary.join('、'))}` : ''}</p>` : ''}
          ${(item.cues || []).length ? `<ol class="wto-cues">${item.cues.map((cue) => `<li>${esc(cue)}</li>`).join('')}</ol>` : ''}
          ${(item.mistakes || []).length ? `<p class="wto-section-title">常见错误</p><ul class="wto-mistakes">${item.mistakes.map((row) => `<li>${esc(row)}</li>`).join('')}</ul>` : ''}
          ${item.tip ? `<p class="wto-hint">${esc(item.tip)}</p>` : ''}`;
        els.detail.showModal();
      } catch (error) {
        toast(error.message || '这个动作没有详情', true);
      }
    }

    // ---------------------------------------------------------------- 事件
    function onClick(event) {
      const el = event.target instanceof Element ? event.target : null;
      if (!el) return;
      const btn = el.closest('button, select');
      if (!btn) return;
      const get = (name) => btn.getAttribute(name);
      const has = (name) => btn.hasAttribute(name);
      // 注意：布尔式属性（data-new-tpl=""）取出来是空字符串，只能用 hasAttribute 判断。

      if (get('data-tab')) { state.tab = get('data-tab'); paint(); return; }
      if (get('data-start')) { startTemplate(get('data-start')); return; }
      if (has('data-resume')) { if (state.data.draft) { state.active = normalizeDraft(state.data.draft); paint(); loadLast(); } return; }
      if (has('data-discard-draft')) { api('/draft', 'DELETE').then(load); return; }
      if (has('data-new-tpl')) { openEditor(null); return; }
      if (get('data-edit')) { openEditor((state.data.templates || []).find((row) => String(row.id) === get('data-edit'))); return; }
      if (get('data-del-tpl')) {
        if (!window.confirm('删除这个模板？历史训练记录不受影响。')) return;
        api(`/templates/${get('data-del-tpl')}`, 'DELETE').then(load).catch((error) => toast(error.message, true));
        return;
      }
      if (get('data-del-session')) {
        if (!window.confirm('删除这次训练？组数据会一起删掉。')) return;
        api(`/sessions/${get('data-del-session')}`, 'DELETE').then(load).catch((error) => toast(error.message, true));
        return;
      }
      if (get('data-toggle-session')) {
        const key = get('data-toggle-session');
        if (state.expanded.has(key)) state.expanded.delete(key); else state.expanded.add(key);
        paint();
        return;
      }
      if (get('data-detail')) { showDetail(get('data-detail')); return; }
      if (get('data-addset')) {
        const item = state.active.items[Number(get('data-addset'))];
        const lastRow = item.sets[item.sets.length - 1];
        item.sets.push({ position: item.sets.length + 1, weight: lastRow ? lastRow.weight : null, reps: lastRow ? lastRow.reps : null, done: false });
        paint(); queueDraft();
        return;
      }
      if (get('data-delset')) {
        const [itemIndex, setIndex] = get('data-delset').split(':').map(Number);
        state.active.items[itemIndex].sets.splice(setIndex, 1);
        paint(); queueDraft();
        return;
      }
      if (get('data-delitem')) { state.active.items.splice(Number(get('data-delitem')), 1); paint(); queueDraft(); return; }
      if (get('data-toggle')) {
        const [itemIndex, setIndex] = get('data-toggle').split(':').map(Number);
        const row = state.active.items[itemIndex].sets[setIndex];
        row.done = !row.done;
        paint(); queueDraft();
        return;
      }
      if (has('data-pick')) {
        const panel = element.querySelector('[data-pick-panel]');
        panel.hidden = !panel.hidden;
        if (!panel.hidden) {
          search(element.querySelector('[data-pick-search]').value, element.querySelector('[data-pick-results]'));
          element.querySelector('[data-pick-search]').focus();
        }
        return;
      }
      if (get('data-pick-ex')) {
        const id = get('data-pick-ex');
        const item = { id, name: btn.querySelector('strong') ? btn.querySelector('strong').textContent : id };
        if (els.editor.open) addEditorItem(item); else addActiveItem(item);
        return;
      }
      if (get('data-facet')) {
        const [kind, value] = get('data-facet').split(':');
        state.facet[kind] = state.facet[kind] === value ? '' : value;
        els.facets.innerHTML = facetsHTML();
        search(els.search.value, els.results);
        return;
      }
      if (get('data-edit-del')) { state.editor.items.splice(Number(get('data-edit-del')), 1); els.editorItems.innerHTML = editorItemsHTML(); return; }
      if (has('data-editor-close') || has('data-editor-cancel')) { els.editor.close(); return; }
      if (has('data-editor-save')) { saveEditor(); return; }
      if (has('data-detail-close')) { els.detail.close(); return; }
      if (has('data-cardio-save')) {
        const payload = {
          kind: element.querySelector('[data-cardio-kind]').value,
          day: element.querySelector('[data-cardio-day]').value || todayISO(),
          minutes: element.querySelector('[data-cardio-minutes]').value,
          distance_km: element.querySelector('[data-cardio-distance]').value,
        };
        api('/cardio', 'POST', payload).then(() => { toast('有氧已记录'); return load(); })
          .catch((error) => toast(error.message || '保存失败', true));
        return;
      }
      if (get('data-del-cardio')) {
        api(`/cardio/${get('data-del-cardio')}`, 'DELETE').then(load).catch((error) => toast(error.message, true));
        return;
      }
      if (btn === element.querySelector('[data-finish]')) { finish(); return; }
      if (btn === element.querySelector('[data-abort]')) { abort(); return; }
    }

    function onInput(event) {
      const el = event.target;
      if (!(el instanceof Element)) return;
      const cell = el.getAttribute && el.getAttribute('data-cell');
      if (cell && state.active) {
        const [itemIndex, setIndex, field] = cell.split(':');
        const row = state.active.items[Number(itemIndex)].sets[Number(setIndex)];
        const raw = String(el.value || '').trim();
        row[field] = raw === '' ? null : Number(raw);
        if (row[field] != null && Number.isNaN(row[field])) row[field] = null;
        if (field === 'reps' && row.reps != null && !row.done) {
          row.done = true;
          // 就地更新勾选态，整块重画会打断正在输入的输入框
          const rowEl = el.closest('.wto-set');
          if (rowEl) {
            rowEl.classList.add('is-done');
            const check = rowEl.querySelector('.wto-check');
            if (check) check.textContent = '✓';
          }
        }
        queueDraft();
        return;
      }
      if (el === els.search) {
        window.clearTimeout(state.searchTimer);
        state.searchTimer = window.setTimeout(() => search(els.search.value, els.results), 260);
        return;
      }
      if (el.getAttribute && el.hasAttribute('data-pick-search')) {
        window.clearTimeout(state.searchTimer);
        state.searchTimer = window.setTimeout(() => search(String(el.value || ''), element.querySelector('[data-pick-results]')), 260);
      }
    }

    // 输入时不整块重画（会打断焦点），只更新顶部的组数/容量和底部按钮
    function refreshActiveHead() {
      if (state.tab !== 'train' || !state.active) return;
      const active = state.active;
      const doneSets = active.items.reduce((sum, item) => sum + item.sets.filter((row) => row.done).length, 0);
      const head = element.querySelector('.wto-active-head span');
      if (head) head.textContent = `${elapsed(active.started_at)} · ${doneSets} 组已完成 · 容量 ${fmtNum(volumeOf(active.items))}`;
      paintFoot();
    }

    element.addEventListener('click', onClick);
    element.addEventListener('input', onInput);
    state.clockTimer = window.setInterval(refreshActiveHead, 60000);
    load();

    return () => {
      state.disposed = true;
      window.clearTimeout(state.toastTimer);
      window.clearTimeout(state.searchTimer);
      window.clearTimeout(state.draftTimer);
      window.clearInterval(state.clockTimer);
      element.removeEventListener('click', onClick);
      element.removeEventListener('input', onInput);
      if (els.editor.open) els.editor.close();
      if (els.detail.open) els.detail.close();
    };
  },
};
