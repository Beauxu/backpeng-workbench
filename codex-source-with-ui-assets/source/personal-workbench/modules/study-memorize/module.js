// 背记卡片：卡组管理、手动/题库生成卡片、FSRS 间隔复习。
import {
  esc, qs, api, fmtDateTime, stemText, openDialog, downloadJson,
} from '../study/common.js?v=1.1.1';

export default {
  id: 'study-memorize',
  apiVersion: 2,
  render(ctx) {
    const root = document.createElement('div');
    root.className = 'st-page sm-root';
    const identityId = ctx.identity?.id;
    const E = (value) => esc(ctx, value);
    let tab = 'decks';
    let decks = [];
    let cards = [];
    let activeDeckId = null;
    let review = null;
    let busy = false;

    if (!identityId) {
      root.innerHTML = '<div class="st-empty"><strong>学习模块需要放在身份页</strong>请把这个模块添加到某个身份下再使用。</div>';
      return root;
    }
    root.innerHTML = '<div class="st-loading">读取背记卡片…</div>';
    const call = (path, method, body) => api(ctx, path, method, body);

    async function refreshDecks() {
      try {
        const res = await call(`/decks${qs({ identity_id: identityId })}`);
        decks = res.items || [];
      } catch (error) { ctx.toast?.(error.message || '读取卡组失败'); }
    }

    async function refreshCards(deckId) {
      try {
        const res = await call(`/cards${qs({ identity_id: identityId, deck_id: deckId })}`);
        cards = res.items || [];
      } catch (error) { ctx.toast?.(error.message || '读取卡片失败'); }
    }

    function render() {
      if (tab === 'review') root.innerHTML = reviewHtml();
      else if (activeDeckId) root.innerHTML = deckDetailHtml();
      else root.innerHTML = decksHtml();
    }

    function tabsHtml() {
      const due = decks.reduce((sum, d) => sum + (Number(d.due_count) || 0), 0);
      return `<div class="st-tabs" role="tablist">
        <button class="st-tab ${tab === 'decks' ? 'active' : ''}" data-act="tab" data-tab="decks" type="button">卡组</button>
        <button class="st-tab ${tab === 'review' ? 'active' : ''}" data-act="tab" data-tab="review" type="button">复习${due ? ` (${due})` : ''}</button>
      </div>`;
    }

    function decksHtml() {
      const totalDue = decks.reduce((sum, d) => sum + (Number(d.due_count) || 0), 0);
      const totalCards = decks.reduce((sum, d) => sum + (Number(d.card_count) || 0), 0);
      const list = decks.length ? decks.map((deck) => `
        <div class="st-row">
          <div class="st-row-main">
            <div class="st-meta"><span class="st-chip ${deck.due_count ? 'warn' : 'muted'}">待复习 ${deck.due_count || 0}</span><span class="st-chip muted">共 ${deck.card_count || 0} 张</span></div>
            <div class="st-row-title">${E(deck.name)}</div>
            ${deck.description ? `<div class="st-row-sub">${E(deck.description)}</div>` : ''}
          </div>
          <div class="st-row-actions">
            <button class="st-btn small primary" data-act="start-review" data-id="${deck.id}" type="button" ${(deck.due_count || 0) > 0 ? '' : 'disabled'}>复习</button>
            <button class="st-btn small ghost" data-act="open-deck" data-id="${deck.id}" type="button">卡片</button>
            <button class="st-btn small danger" data-act="delete-deck" data-id="${deck.id}" type="button">删除</button>
          </div>
        </div>`).join('') : `<div class="st-empty"><strong>还没有卡组</strong>新建一个卡组手动添加卡片，或从题库按标签一键生成卡片。
          <div class="st-empty-actions"><button class="st-btn small primary" data-act="new-deck" type="button">新建卡组</button><button class="st-btn small" data-act="from-questions" type="button">从题库生成</button></div>
        </div>`;
      return `<div class="st-head"><div><h2>背记卡片</h2><p>卡组、卡片与 FSRS 间隔复习</p></div>
        <div class="st-head-actions"><button class="st-btn small primary" data-act="new-deck" type="button">新建卡组</button><button class="st-btn small" data-act="from-questions" type="button">从题库生成</button><button class="st-btn small" data-act="export-data" type="button">导出</button></div>
      </div>${tabsHtml()}
      <div class="st-stats">
        <div class="st-stat"><b>${decks.length}</b><span>卡组</span></div>
        <div class="st-stat"><b>${totalCards}</b><span>卡片总数</span></div>
        <div class="st-stat"><b>${totalDue}</b><span>今日待复习</span></div>
      </div>
      <div class="st-list st-scroll sm-scroll">${list}</div>`;
    }

    function deckDetailHtml() {
      const deck = decks.find((d) => d.id === activeDeckId);
      if (!deck) return `${tabsHtml()}<div class="st-empty">卡组不存在。</div>`;
      const list = cards.length ? cards.map((card) => {
        const type = (card.card_type || 'qa').toLowerCase();
        const typeName = type === 'choice' ? '选择题' : (type === 'cloze' ? '填空卡' : '问答卡');
        const cardOptions = type === 'choice' && (card.options || []).length
          ? `<div class="sm-card-options">${card.options.map((opt) => `<span class="sm-card-opt"><b>${E(opt.id)}</b>${E(opt.text)}</span>`).join('')}</div>` : '';
        return `
        <div class="st-row">
          <div class="st-row-main">
            <div class="st-meta"><span class="st-chip muted">${E(typeName)}</span><span class="st-chip muted">复习 ${card.reps || 0} 次</span>${card.source_question_id ? '<span class="st-chip">来源题库</span>' : ''}<span class="st-chip muted">下次 ${E(fmtDateTime(card.due_at))}</span></div>
            <div class="st-row-title">${E(card.front)}</div>
            ${cardOptions}
            <div class="st-row-sub">答案：${E(card.back.length > 120 ? card.back.slice(0, 120) + '…' : card.back)}</div>
          </div>
          <div class="st-row-actions"><button class="st-btn small ghost" data-act="edit-card" data-id="${card.id}" type="button">编辑</button><button class="st-btn small danger" data-act="delete-card" data-id="${card.id}" type="button">删除</button></div>
        </div>`;
      }).join('') : `<div class="st-empty"><strong>这个卡组还是空的</strong>手动添加卡片，或从题库按标签导入。<div class="st-empty-actions"><button class="st-btn small" data-act="add-card" type="button">添加卡片</button><button class="st-btn small" data-act="from-questions" data-deck="${deck.id}" type="button">从题库生成</button></div></div>`;
      return `<div class="st-head"><div><h2>${E(deck.name)}</h2><p>共 ${deck.card_count || 0} 张 · 待复习 ${deck.due_count || 0} 张</p></div>
        <div class="st-head-actions">
          <button class="st-btn small" data-act="back-decks" type="button">返回卡组</button>
          <button class="st-btn small" data-act="rename-deck" data-id="${deck.id}" type="button">改名</button>
          <button class="st-btn small" data-act="add-card" type="button">添加卡片</button>
          <button class="st-btn small primary" data-act="start-review" data-id="${deck.id}" type="button" ${(deck.due_count || 0) > 0 ? '' : 'disabled'}>开始复习</button>
        </div>
      </div>${tabsHtml()}<div class="st-list st-scroll sm-scroll">${list}</div>`;
    }

    function reviewHtml() {
      if (!review) {
        const dueDecks = decks.filter((d) => (d.due_count || 0) > 0);
        const list = dueDecks.length ? dueDecks.map((deck) => `
          <div class="st-row"><div class="st-row-main"><div class="st-row-title">${E(deck.name)}</div><div class="st-row-sub">待复习 ${deck.due_count} 张 · 共 ${deck.card_count} 张</div></div>
          <div class="st-row-actions"><button class="st-btn small primary" data-act="start-review" data-id="${deck.id}" type="button">开始</button></div></div>`).join('') : `<div class="st-empty"><strong>现在没有到期卡片</strong>可以先去卡组里添加卡片或从题库生成；到期的卡片会按 FSRS 调度自动出现。</div>`;
        return `<div class="st-head"><div><h2>复习</h2><p>按 FSRS 调度复习到期卡片</p></div>
          <div class="st-head-actions"><button class="st-btn small" data-act="start-review" data-id="" type="button" ${decks.some((d) => (d.due_count || 0) > 0) ? '' : 'disabled'}>复习全部到期</button></div>
        </div>${tabsHtml()}<div class="st-list st-scroll sm-scroll">${list}</div>`;
      }
      if (review.done) {
        const stats = review.stats;
        return `<div class="st-head"><div><h2>复习完成</h2><p>本轮复习 ${review.reviewed} 张卡片</p></div>
          <div class="st-head-actions"><button class="st-btn small" data-act="review-back" type="button">返回卡组</button></div>
        </div>
        <div class="st-stats">
          <div class="st-stat"><b>${review.reviewed}</b><span>已复习</span></div>
          <div class="st-stat"><b>${stats.again || 0}</b><span>重来</span></div>
          <div class="st-stat"><b>${stats.hard || 0}</b><span>困难</span></div>
          <div class="st-stat"><b>${stats.good || 0}</b><span>良好</span></div>
          <div class="st-stat"><b>${stats.easy || 0}</b><span>轻松</span></div>
        </div>
        <div class="st-empty"><strong>做得不错</strong>下一次到期时间已按 FSRS 自动安排；稍后回来继续复习即可。
          <div class="st-empty-actions"><button class="st-btn small primary" data-act="review-back" type="button">返回卡组</button></div>
        </div>`;
      }
      const card = review.cards[review.index];
      if (!card) { review.done = true; render(); return ''; }
      const percent = Math.round((review.reviewed / Math.max(1, review.cards.length)) * 100);
      const optionsHtml = (card.options || []).length ? `<div class="sm-options">${card.options.map((opt) => `<div class="sm-option"><span class="sm-option-id">${E(opt.id)}</span><span class="sm-option-text">${E(opt.text)}</span></div>`).join('')}</div>` : '';
      return `<div class="st-head"><div><h2>复习中</h2><p>${review.deckName ? E(review.deckName) + ' · ' : ''}第 ${review.index + 1} / ${review.cards.length} 张</p></div>
        <div class="st-head-actions"><button class="st-btn small" data-act="review-exit" type="button">退出</button></div>
      </div>
      <progress class="st-progress" max="100" value="${percent}"></progress>
      <div class="st-card sm-flashcard" data-card-id="${card.id}">
        <div class="st-meta"><span class="st-chip muted">${E(card.deck_name || '')}</span><span class="st-chip">${E((card.card_type === 'choice') ? '选择题' : (card.card_type === 'cloze' ? '填空卡' : '问答卡'))}</span><span class="st-chip muted">复习 ${card.reps || 0} 次</span><span class="st-chip muted">遗漏 ${card.lapses || 0} 次</span></div>
        <div class="sm-front">${E(card.front)}</div>
        ${optionsHtml}
        ${review.flipped ? `<div class="sm-divider"></div><div class="sm-back"><div class="st-muted">答案</div><div>${E(card.back)}</div></div>` : ''}
      </div>
      ${review.flipped ? `<div class="st-panel sm-rate">
        <div class="st-inline st-between st-mb6"><span class="st-muted">这次回忆得怎么样？</span>${review.lastGrade ? `<button class="st-btn small" data-act="undo-review" type="button">撤销上一张</button>` : ''}</div>
        <div class="sm-rate-grid">
          <button class="st-btn sm-rate-again" data-act="rate" data-rating="again" type="button"><b>重来</b><span>没想起来</span></button>
          <button class="st-btn sm-rate-hard" data-act="rate" data-rating="hard" type="button"><b>困难</b><span>勉强记得</span></button>
          <button class="st-btn sm-rate-good" data-act="rate" data-rating="good" type="button"><b>良好</b><span>正常回忆</span></button>
          <button class="st-btn sm-rate-easy" data-act="rate" data-rating="easy" type="button"><b>轻松</b><span>非常熟练</span></button>
        </div>
      </div>` : `<div class="st-inline st-center"><button class="st-btn primary" data-act="flip" type="button">显示答案</button></div>`}`;
    }

    function openDeckModal() {
      const dialog = openDialog({ title: '新建卡组', subtitle: '一个卡组可以包含问答、填空、选择题卡片' });
      dialog.body.innerHTML = `<form class="st-page" data-form="deck">
        <label class="st-field"><span>卡组名称</span><input class="st-input" name="name" required placeholder="如：英语单词"></label>
        <label class="st-field"><span>说明（可选）</span><input class="st-input" name="description" placeholder="复习范围或备注"></label>
        <div class="st-modal-actions"><button class="st-btn" type="button" data-st-modal-close>取消</button><button class="st-btn primary" type="submit">创建卡组</button></div>
      </form>`;
      const form = dialog.body.querySelector('form');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        const fd = new FormData(form);
        const name = String(fd.get('name') || '').trim();
        if (!name) { ctx.toast?.('填写卡组名称'); return; }
        busy = true;
        try {
          await call('/decks', 'POST', { identity_id: identityId, name, description: String(fd.get('description') || '').trim() });
          ctx.toast?.('卡组已创建');
          dialog.close();
          await refreshDecks(); render();
        } catch (error) { ctx.toast?.(error.message || '创建卡组失败'); }
        finally { busy = false; }
      });
    }

    function openRenameDeckModal(deckId) {
      const deck = decks.find((d) => d.id === Number(deckId));
      if (!deck) return;
      const dialog = openDialog({ title: '改名 / 修改说明', subtitle: '卡片与复习进度不受影响' });
      dialog.body.innerHTML = `<form class="st-page" data-form="deck-rename">
        <label class="st-field"><span>卡组名称</span><input class="st-input" name="name" required value="${E(deck.name)}"></label>
        <label class="st-field"><span>说明（可选）</span><input class="st-input" name="description" value="${E(deck.description || '')}"></label>
        <div class="st-modal-actions"><button class="st-btn" type="button" data-st-modal-close>取消</button><button class="st-btn primary" type="submit">保存</button></div>
      </form>`;
      const form = dialog.body.querySelector('form');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        const fd = new FormData(form);
        const name = String(fd.get('name') || '').trim();
        if (!name) { ctx.toast?.('卡组名称不能为空'); return; }
        busy = true;
        try {
          await call(`/decks/${deck.id}`, 'PUT', {
            identity_id: identityId, name, description: String(fd.get('description') || '').trim(),
          });
          ctx.toast?.('卡组已更新');
          dialog.close();
          await refreshDecks(); render();
        } catch (error) { ctx.toast?.(error.message || '保存失败'); }
        finally { busy = false; }
      });
    }

    async function exportData() {
      if (busy) return;
      busy = true;
      try {
        const bundle = await call(`/export${qs({ identity_id: identityId })}`);
        downloadJson(`study-export-${new Date().toISOString().slice(0, 10)}.json`, bundle);
        ctx.toast?.('已导出学习数据');
      } catch (error) { ctx.toast?.(error.message || '导出失败'); }
      finally { busy = false; }
    }

    function openCardModal(existing = null) {
      if (!activeDeckId) { ctx.toast?.('先进入一个卡组'); return; }
      const card = existing || null;
      const initialType = (card?.card_type || 'qa').toLowerCase();
      const dialog = openDialog({ title: card ? '编辑卡片' : '添加卡片', subtitle: '先选卡片类型，表单会只保留该类型需要的字段', wide: true });
      dialog.body.innerHTML = `<form class="st-page" data-form="card">
        <div class="st-form-grid">
          <div class="st-field span2"><span>卡片类型</span>
            <div class="sm-type-grid" role="radiogroup" aria-label="卡片类型">
              <label class="sm-type-card ${initialType === 'qa' ? 'is-on' : ''}" data-type-card="qa">
                <input type="radio" name="card_type" value="qa" ${initialType === 'qa' ? 'checked' : ''}>
                <b>问答卡</b><span>正面是问题，背面是答案</span>
              </label>
              <label class="sm-type-card ${initialType === 'cloze' ? 'is-on' : ''}" data-type-card="cloze">
                <input type="radio" name="card_type" value="cloze" ${initialType === 'cloze' ? 'checked' : ''}>
                <b>填空卡</b><span>正面留空，背面填缺失内容</span>
              </label>
              <label class="sm-type-card ${initialType === 'choice' ? 'is-on' : ''}" data-type-card="choice">
                <input type="radio" name="card_type" value="choice" ${initialType === 'choice' ? 'checked' : ''}>
                <b>选择题</b><span>正面题干 + 选项，背面答案</span>
              </label>
            </div>
          </div>
          <div class="st-field span2" data-choice-only ${initialType === 'choice' ? '' : 'hidden'}>
            <span>选项（每行一个，如 A. 选项内容）</span>
            <textarea class="st-input st-textarea" name="options" rows="3" placeholder="A. 选项一&#10;B. 选项二">${E((card?.options || []).map((opt) => `${opt.id}. ${opt.text}`).join('\n'))}</textarea>
            <small class="st-muted" data-options-preview></small>
          </div>
          <label class="st-field span2"><span data-front-label>${initialType === 'cloze' ? '正面（含挖空）' : (initialType === 'choice' ? '题干' : '正面（问题/提示）')}</span>
            <textarea class="st-input st-textarea" name="front" rows="3" required placeholder="${initialType === 'cloze' ? '如：中国的首都是____。' : (initialType === 'choice' ? '选择题的题干' : '问题或提示')}">${E(card?.front || '')}</textarea>
          </label>
          <label class="st-field span2"><span data-back-label>${initialType === 'choice' ? '背面（答案解析）' : '背面（答案）'}</span>
            <textarea class="st-input st-textarea" name="back" rows="3" placeholder="${initialType === 'choice' ? '为什么选这个答案' : '答案或解释'}">${E(card?.back || '')}</textarea>
          </label>
        </div>
        <div class="st-modal-actions"><button class="st-btn" type="button" data-st-modal-close>取消</button><button class="st-btn primary" type="submit">${card ? '保存修改' : '保存卡片'}</button></div>
      </form>`;
      const form = dialog.body.querySelector('form');
      const optionsField = form.querySelector('[data-choice-only]');
      const optionsInput = form.querySelector('[name="options"]');
      const optionsPreview = form.querySelector('[data-options-preview]');
      const frontLabel = form.querySelector('[data-front-label]');
      const backLabel = form.querySelector('[data-back-label]');
      const frontInput = form.querySelector('[name="front"]');
      const backInput = form.querySelector('[name="back"]');

      function parseOptions(text) {
        return String(text || '').split('\n').map((line) => line.trim()).filter(Boolean).map((line, idx) => {
          const m = line.match(/^([A-Za-z])[\.、\)．:：]\s*(.+)$/);
          return m ? { id: m[1].toUpperCase(), text: m[2].trim() } : { id: String.fromCharCode(65 + idx), text: line };
        });
      }

      function applyType(type) {
        form.querySelectorAll('[data-type-card]').forEach((el) => el.classList.toggle('is-on', el.dataset.typeCard === type));
        optionsField.hidden = type !== 'choice';
        frontLabel.textContent = type === 'cloze' ? '正面（含挖空）' : (type === 'choice' ? '题干' : '正面（问题/提示）');
        backLabel.textContent = type === 'choice' ? '背面（答案解析）' : '背面（答案）';
        frontInput.placeholder = type === 'cloze' ? '如：中国的首都是____。' : (type === 'choice' ? '选择题的题干' : '问题或提示');
        backInput.placeholder = type === 'choice' ? '为什么选这个答案' : '答案或解释';
        updatePreview();
      }

      function updatePreview() {
        const list = parseOptions(optionsInput.value);
        if (!list.length) { optionsPreview.textContent = ''; return; }
        optionsPreview.textContent = `已识别 ${list.length} 个选项：${list.map((o) => o.id).join(' / ')}`;
      }

      form.addEventListener('change', (event) => {
        if (event.target.matches('input[name="card_type"]')) applyType(event.target.value);
      });
      optionsInput.addEventListener('input', updatePreview);
      applyType(initialType);

      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        const fd = new FormData(form);
        const front = String(fd.get('front') || '').trim();
        if (!front) { ctx.toast?.('填写卡片正面'); return; }
        const type = String(fd.get('card_type') || 'qa');
        const options = type === 'choice' ? parseOptions(fd.get('options')) : [];
        busy = true;
        try {
          if (card) {
            await call(`/cards/${card.id}`, 'PUT', {
              identity_id: identityId, card_type: type, front,
              back: String(fd.get('back') || '').trim(), options,
            });
          } else {
            await call('/cards', 'POST', {
              identity_id: identityId, deck_id: activeDeckId, card_type: type, front,
              back: String(fd.get('back') || '').trim(), options,
            });
          }
          ctx.toast?.(card ? '卡片已更新' : '卡片已保存');
          dialog.close();
          await refreshDecks(); await refreshCards(activeDeckId); render();
        } catch (error) { ctx.toast?.(error.message || '保存卡片失败'); }
        finally { busy = false; }
      });
    }

    function openFromQuestionsModal(presetDeckId = null) {
      const deckOptions = ['<option value="">新建卡组「题库卡片」</option>', ...decks.map((d) => `<option value="${d.id}" ${Number(presetDeckId) === d.id ? 'selected' : ''}>${E(d.name)}</option>`)].join('');
      const tags = Object.keys((decks.__tags || []));
      // 标签需要从 context 接口读取，打开时异步填充。先使用已知标签占位。
      const dialog = openDialog({ title: '从题库生成卡片', subtitle: '按标签或全部题目生成问答/选择题卡片；已生成的题目不会重复添加' });
      dialog.body.innerHTML = `<form class="st-page" data-form="from-questions">
        <div class="st-form-grid">
          <label class="st-field"><span>目标卡组</span><select class="st-input" name="deck_id">${deckOptions}</select></label>
          <label class="st-field"><span>新卡组名称（选新建时使用）</span><input class="st-input" name="deck_name" placeholder="题库卡片"></label>
          <label class="st-field"><span>按标签筛选（可选）</span><select class="st-input" name="tag"><option value="">全部题目</option></select></label>
          <label class="st-field"><span>最多生成数量</span><input class="st-input" name="limit" type="number" min="1" max="500" value="50"></label>
        </div>
        <div class="st-modal-actions"><button class="st-btn" type="button" data-st-modal-close>取消</button><button class="st-btn primary" type="submit">生成卡片</button></div>
      </form>`;
      const form = dialog.body.querySelector('form');
      const tagSelect = form.querySelector('[name="tag"]');
      call(`/context${qs({ identity_id: identityId })}`).then((data) => {
        const tags = Object.keys(data.by_tag || {});
        tagSelect.innerHTML = '<option value="">全部题目</option>' + tags.map((tag) => `<option value="${E(tag)}">${E(tag)} (${data.by_tag[tag]})</option>`).join('');
      }).catch(() => {});
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        if (busy) return;
        const fd = new FormData(form);
        const body = {
          identity_id: identityId,
          limit: Number(fd.get('limit')) || 50,
          tag: String(fd.get('tag') || '').trim() || undefined,
        };
        const deckId = Number(fd.get('deck_id')) || null;
        if (deckId) body.deck_id = deckId;
        else body.deck_name = String(fd.get('deck_name') || '').trim() || '题库卡片';
        busy = true;
        try {
          const res = await call('/cards/from-questions', 'POST', body);
          ctx.toast?.(`已生成 ${res.created} 张卡片${res.skipped ? `，跳过已存在 ${res.skipped} 张` : ''}`);
          dialog.close();
          await refreshDecks();
          if (activeDeckId) await refreshCards(activeDeckId);
          render();
        } catch (error) { ctx.toast?.(error.message || '生成卡片失败'); }
        finally { busy = false; }
      });
    }

    async function startReview(deckId) {
      if (busy) return;
      busy = true;
      try {
        const res = await call(`/review/queue${qs({ identity_id: identityId, deck_id: deckId || '', limit: 50 })}`);
        if (!res.cards?.length) { ctx.toast?.('当前没有到期的卡片'); return; }
        const deck = decks.find((d) => d.id === Number(deckId));
        review = { cards: res.cards, index: 0, flipped: false, reviewed: 0, done: false, stats: { again: 0, hard: 0, good: 0, easy: 0 }, deckName: deck?.name || '', lastGrade: null };
        tab = 'review';
        render();
      } catch (error) { ctx.toast?.(error.message || '读取复习队列失败'); }
      finally { busy = false; }
    }

    async function rate(rating) {
      if (!review || busy) return;
      const card = review.cards[review.index];
      busy = true;
      try {
        await call('/reviews', 'POST', { identity_id: identityId, card_id: card.id, rating, duration_ms: 0 });
        review.lastGrade = { cardId: card.id, rating };
        review.stats[rating] = (review.stats[rating] || 0) + 1;
        review.reviewed += 1;
        review.index += 1;
        review.flipped = false;
        if (review.index >= review.cards.length) {
          review.done = true;
          await refreshDecks();
        }
        render();
      } catch (error) { ctx.toast?.(error.message || '提交复习失败'); }
      finally { busy = false; }
    }

    async function handleAction(act, target) {
      if (act === 'tab') {
        const next = target.dataset.tab;
        if (next === tab) return;
        tab = next;
        if (tab === 'decks') { activeDeckId = null; await refreshDecks(); render(); }
        else { if (!review) await refreshDecks(); render(); }
        return;
      }
      if (act === 'new-deck') { openDeckModal(); return; }
      if (act === 'open-deck') {
        activeDeckId = Number(target.dataset.id);
        await refreshCards(activeDeckId); render(); return;
      }
      if (act === 'back-decks') { activeDeckId = null; await refreshDecks(); render(); return; }
      if (act === 'delete-deck') {
        const id = Number(target.dataset.id);
        if (!window.confirm('确定删除这个卡组？卡组内卡片和复习记录也会删除。')) return;
        try {
          await call(`/decks/${id}${qs({ identity_id: identityId })}`, 'DELETE');
          ctx.toast?.('卡组已删除');
          await refreshDecks(); render();
        } catch (error) { ctx.toast?.(error.message || '删除失败'); }
        return;
      }
      if (act === 'add-card') { openCardModal(); return; }
      if (act === 'edit-card') {
        const id = Number(target.dataset.id);
        const found = cards.find((c) => c.id === id);
        if (found) openCardModal(found);
        return;
      }
      if (act === 'rename-deck') { openRenameDeckModal(target.dataset.id); return; }
      if (act === 'export-data') { await exportData(); return; }
      if (act === 'undo-review') {
        if (!review || !review.lastGrade || busy) return;
        busy = true;
        try {
          await call('/reviews/undo', 'POST', { identity_id: identityId, card_id: review.lastGrade.cardId });
          const rating = review.lastGrade.rating;
          review.stats[rating] = Math.max(0, (review.stats[rating] || 0) - 1);
          review.reviewed = Math.max(0, review.reviewed - 1);
          review.index = Math.max(0, review.index - 1);
          review.flipped = false;
          review.done = false;
          review.lastGrade = null;
          ctx.toast?.('已撤销上一张的评分');
          await refreshDecks();
          render();
        } catch (error) { ctx.toast?.(error.message || '撤销失败'); }
        finally { busy = false; }
        return;
      }
      if (act === 'delete-card') {
        const id = Number(target.dataset.id);
        if (!window.confirm('确定删除这张卡片？')) return;
        try {
          await call(`/cards/${id}${qs({ identity_id: identityId })}`, 'DELETE');
          ctx.toast?.('卡片已删除');
          await refreshCards(activeDeckId); await refreshDecks(); render();
        } catch (error) { ctx.toast?.(error.message || '删除失败'); }
        return;
      }
      if (act === 'from-questions') { openFromQuestionsModal(Number(target.dataset.deck) || null); return; }
      if (act === 'start-review') { await startReview(Number(target.dataset.id) || null); return; }
      if (act === 'flip') { if (review) { review.flipped = true; render(); } return; }
      if (act === 'rate') { await rate(target.dataset.rating); return; }
      if (act === 'review-back') { review = null; tab = 'decks'; activeDeckId = null; await refreshDecks(); render(); return; }
      if (act === 'review-exit') {
        if (!window.confirm('退出本轮复习？已评分的卡片会保留进度。')) return;
        review = null; tab = 'review'; await refreshDecks(); render(); return;
      }
    }

    root.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-act]');
      if (!btn || !root.contains(btn)) return;
      handleAction(btn.dataset.act, btn).catch((error) => ctx.toast?.(error.message || '操作失败'));
    });

    (async () => { await refreshDecks(); render(); })();
    return root;
  },
};
