/* 客户档案模块：自由层级树 + 自定义字段 + 搜索。
 *
 * - 左边是树（可展开/收起，带缩进和文件夹图标），右边是客户列表；
 * - 字段可自己管理（增/改/删），字段支持「文本」和「下拉选择」两种类型；
 * - 真正杂的信息进备注；顶部搜索框全文搜（姓名/电话/字段值/备注）。
 */

export default {
  id: 'customers',
  apiVersion: 2,

  render(ctx) {
    const root = document.createElement('article');
    root.className = 'module-card cust-card';
    root.innerHTML = `
      <div class="module-card-head">
        <div>
          <h3 class="module-card-title">${ctx.escape(ctx.config?.label || '客户档案')}</h3>
          <p class="module-card-sub" data-cust-sub>读取中…</p>
        </div>
        <div class="cust-actions">
          <button class="module-icon-button" type="button" data-cust-fields title="管理信息字段">${ctx.icon('settings')}</button>
          <button class="module-icon-button" type="button" data-cust-addnode title="加分组">${ctx.icon('folderPlus')}</button>
          <button class="module-icon-button" type="button" data-cust-add title="加客户">${ctx.icon('plus')}</button>
        </div>
      </div>
      <input class="module-input cust-search" data-cust-search placeholder="搜索姓名/电话/字段/备注…">
      <div class="cust-ai-row">
        <input class="module-input" data-cust-ai placeholder="对 AI 说：比如「5栋404王阿姨，养猫，性别女」" aria-label="对 AI 说">
        <button class="module-icon-button" type="button" data-cust-ai-send title="发给档案助手">${ctx.icon('sparkles')}</button>
      </div>
      <div class="cust-ai-reply" data-cust-ai-reply hidden></div>
      <div class="cust-main">
        <div class="cust-tree" data-cust-tree></div>
        <div class="cust-content" data-cust-content><p class="module-empty">读取中…</p></div>
      </div>`;
    return root;
  },

  mount(element, ctx) {
    const identityId = Number(ctx.identity.id);
    const sub = element.querySelector('[data-cust-sub]');
    const treeEl = element.querySelector('[data-cust-tree]');
    const contentEl = element.querySelector('[data-cust-content]');
    const searchInput = element.querySelector('[data-cust-search]');

    let nodes = [];
    let fields = [];
    let customers = [];
    let selectedNode = null;
    let query = '';
    let collapsed = new Set();
    let disposed = false;
    const esc = ctx.escape;

    async function loadAll() {
      try {
        const [t, f, l] = await Promise.all([
          ctx.api(`/api/customers/tree?identity=${identityId}`),
          ctx.api(`/api/customers/fields?identity=${identityId}`),
          ctx.api(`/api/customers/list?identity=${identityId}${selectedNode ? `&node=${selectedNode}` : ''}${query ? `&q=${encodeURIComponent(query)}` : ''}`),
        ]);
        if (disposed) return;
        nodes = t.nodes || [];
        fields = f.fields || [];
        customers = l.customers || [];
        renderTree();
        renderList();
      } catch (err) {
        sub.textContent = '读取失败';
      }
    }

    function nodeChildren(parentId) { return nodes.filter((n) => (n.parent_id || null) === parentId); }
    /* CSP 的 style-src 不含 'unsafe-inline'：HTML 里的 style 属性会被浏览器丢弃，
     * 树的层级缩进只能通过 CSSOM 赋值。 */
    function paintIndent(scope) {
      scope.querySelectorAll('[data-cust-pad]').forEach((el) => {
        el.style.setProperty('padding-left', `${Number(el.getAttribute('data-cust-pad')) || 0}px`);
      });
      scope.querySelectorAll('[data-cust-margin]').forEach((el) => {
        el.style.setProperty('margin-left', `${Number(el.getAttribute('data-cust-margin')) || 0}px`);
      });
    }

    function hasChildren(id) { return nodes.some((n) => (n.parent_id || null) === id); }

    /* ---------- 树（带展开/收起 + 缩进 + 文件夹图标） ---------- */
    function renderTree() {
      let html = `<button class="cust-node ${selectedNode === null ? 'active' : ''}" data-node="">
        <span class="cust-node-tw">${ctx.icon('identity')}</span><span class="cust-node-name">全部客户</span></button>`;
      function walk(parentId, depth) {
        nodeChildren(parentId).forEach((n) => {
          const kids = hasChildren(n.id);
          const isCollapsed = collapsed.has(n.id);
          const arrow = kids
            ? `<span class="cust-tw" data-cust-toggle="${n.id}">${isCollapsed ? '▸' : '▾'}</span>`
            : '<span class="cust-tw cust-tw-empty"></span>';
          const lv = Math.min(depth + 1, 3);
          html += `<div class="cust-node-row" data-cust-pad="${depth * 16}">
            ${arrowOrLeaf(kids, isCollapsed, n)}
            <button class="cust-node cust-lv${lv} ${selectedNode === n.id ? 'active' : ''}" data-node="${n.id}">
              <span class="cust-node-icon">${ctx.icon(kids ? 'folderPlus' : 'identity')}</span>
              <span class="cust-node-name">${esc(n.name)}</span>
              <span class="cust-count">${n.customer_count || ''}</span>
            </button>
          </div>`;
          if (!isCollapsed) walk(n.id, depth + 1);
        });
      }
      function arrowOrLeaf(kids, isCollapsed, n) {
        return kids ? `<span class="cust-tw" data-cust-toggle="${n.id}">${isCollapsed ? '▸' : '▾'}</span>` : '<span class="cust-tw"></span>';
      }
      walk(null, 0);
      treeEl.innerHTML = html;
      paintIndent(treeEl);
      sub.textContent = `${nodes.length} 个分组 · ${customers.length} 位客户`;
    }

    function fieldSummary(c) {
      const parts = [];
      for (const f of fields) {
        const v = (c.fields || {})[f.name];
        if (v) parts.push(`${f.name}：${v}`);
      }
      return parts.join(' · ');
    }

    function renderList() {
      if (!customers.length) {
        contentEl.innerHTML = `<p class="module-empty">${query ? '没有找到匹配的客户。' : '这个分组还没有客户，点右上角 ＋ 添加。'}</p>`;
        return;
      }
      contentEl.innerHTML = customers.map((c) => `
        <div class="cust-item" data-cust-open="${c.id}">
          <div class="cust-item-head">
            <strong>${esc(c.name)}</strong>
            ${c.phone ? `<span class="cust-phone">${esc(c.phone)}</span>` : ''}
          </div>
          ${fieldSummary(c) ? `<div class="cust-fields-line">${esc(fieldSummary(c))}</div>` : ''}
          ${c.note ? `<div class="cust-note">${esc(c.note)}</div>` : ''}
          <div class="cust-item-actions">
            <button type="button" data-cust-edit="${c.id}">${ctx.icon('penLine')} 编辑</button>
            <button type="button" data-cust-del="${c.id}">${ctx.icon('trash2')} 删除</button>
          </div>
        </div>`).join('');
    }

    /* ---------- 客户表单（字段按类型渲染：文本 / 下拉） ---------- */
    function customerForm(c) {
      const cust = c || {};
      const cf = cust.fields || {};
      const fieldInputs = fields.map((f) => {
        const val = cf[f.name] || '';
        if (f.type === 'select') {
          const opts = String(f.options || '').split(',').map((s) => s.trim()).filter(Boolean);
          return `<label class="cust-field"><span>${esc(f.name)}</span>
            <select class="module-input" name="field_${f.id}">
              <option value="">（未选）</option>
              ${opts.map((o) => `<option value="${esc(o)}" ${val === o ? 'selected' : ''}>${esc(o)}</option>`).join('')}
            </select></label>`;
        }
        return `<label class="cust-field"><span>${esc(f.name)}</span>
          <input class="module-input" name="field_${f.id}" value="${esc(val)}"></label>`;
      }).join('');
      return `
        <form class="cust-form" data-cust-form data-cust-id="${cust.id || ''}">
          <div class="cust-two"><input class="module-input" name="name" placeholder="姓名" value="${esc(cust.name || '')}" required>
          <input class="module-input" name="phone" placeholder="电话" value="${esc(cust.phone || '')}"></div>
          <label class="cust-field"><span>分组</span><select class="module-input" name="node_id">${nodeOptions(cust.node_id)}</select></label>
          ${fieldInputs}
          <label class="cust-field"><span>备注</span><textarea class="module-input" name="note" rows="2" placeholder="真正杂的、特殊的信息写这里">${esc(cust.note || '')}</textarea></label>
          <div class="cust-form-foot">
            <button class="button" type="button" data-cust-back>${ctx.icon('arrowLeft')} 返回</button>
            <button class="button primary" type="submit">${cust.id ? '保存' : '添加'}</button>
          </div>
        </form>`;
    }

    function nodeOptions(selected) {
      let opts = `<option value="">（未分组）</option>`;
      function walk(parentId, depth) {
        nodeChildren(parentId).forEach((n) => {
          opts += `<option value="${n.id}" ${selected === n.id ? 'selected' : ''}>${'　'.repeat(depth)}${esc(n.name)}</option>`;
          walk(n.id, depth + 1);
        });
      }
      walk(null, 0);
      return opts;
    }

    /* ---------- 字段管理（增/改/删 + 类型） ---------- */
    function fieldForm(f) {
      const fld = f || {};
      const isSelect = fld.type === 'select';
      return `
        <form class="cust-form" data-cust-fieldform data-field-id="${fld.id || ''}">
          <label class="cust-field"><span>字段名</span><input class="module-input" name="name" placeholder="如 房号 / 面积 / 性别" value="${esc(fld.name || '')}" required></label>
          <label class="cust-field"><span>类型</span><select class="module-input" name="type">
            <option value="text" ${!isSelect ? 'selected' : ''}>文本</option>
            <option value="select" ${isSelect ? 'selected' : ''}>下拉选择</option>
          </select></label>
          <label class="cust-field" data-cust-options-row ${isSelect ? '' : 'hidden'}><span>选项（逗号隔开，如 男,女）</span>
            <input class="module-input" name="options" value="${esc(fld.options || '')}" placeholder="男,女"></label>
          <div class="cust-form-foot">
            <button class="button" type="button" data-cust-back>${ctx.icon('arrowLeft')} 返回</button>
            <button class="button primary" type="submit">${fld.id ? '保存' : '加字段'}</button>
          </div>
        </form>`;
    }

    /* ---------- 分组管理（内容区表单式，跟加客户/加字段一个套路） ---------- */
    function nodePath(n) {
      const byId = Object.fromEntries(nodes.map((x) => [x.id, x]));
      const parts = [];
      let cur = n;
      const seen = new Set();
      while (cur && !seen.has(cur.id)) { seen.add(cur.id); parts.unshift(cur.name); cur = byId[cur.parent_id]; }
      return parts.join(' / ');
    }

    function renderNodeManage() {
      // 树状展示：按层级缩进，子分组直接嵌在父分组下面
      let rows = '';
      function walk(parentId, depth) {
        nodeChildren(parentId).forEach((n) => {
          const lv = Math.min(depth + 1, 3);
          rows += `<div class="cust-field-row cust-node-lv${lv}" data-cust-margin="${depth * 18}">
            <span class="cust-field-name">${ctx.icon(hasChildren(n.id) ? 'folderPlus' : 'identity')} ${esc(n.name)}</span>
            <span class="cust-field-type">${n.customer_count || 0} 位</span>
            <span class="cust-field-ops">
              <button type="button" data-cust-editnode="${n.id}" title="改名">${ctx.icon('penLine')}</button>
              <button type="button" data-cust-delnode="${n.id}" title="删除分组">${ctx.icon('trash2')}</button>
            </span>
          </div>`;
          walk(n.id, depth + 1);
        });
      }
      walk(null, 0);
      contentEl.innerHTML = `
        <div class="cust-fields-manage">
          <p class="cust-fields-tip">分组就是左边的层级（如 5栋 / 3楼 / 404）。改名、删除都在这里；要加就在下面填，选个父分组。</p>
          ${rows || '<p class="module-empty">还没有分组。</p>'}
          <form class="cust-form" data-cust-nodeform>
            <label class="cust-field"><span>分组名</span><input class="module-input" name="name" placeholder="如 5栋 / 3楼 / 404" required></label>
            <label class="cust-field"><span>父分组（不选 = 顶级）</span><select class="module-input" name="parent_id">${nodeOptions(null)}</select></label>
            <div class="cust-form-foot">
              <button class="button" type="button" data-cust-back>${ctx.icon('arrowLeft')} 返回</button>
              <button class="button primary" type="submit">${ctx.icon('plus')} 加分组</button>
            </div>
          </form>
        </div>`;
      paintIndent(contentEl);
    }

    function renderFieldManage() {
      contentEl.innerHTML = `
        <div class="cust-fields-manage">
          <p class="cust-fields-tip">自定义信息类别（如 房号 / 面积 / 性别）。「下拉选择」类型的字段在客户表单里会变成下拉框。</p>
          ${fields.map((f) => `<div class="cust-field-row">
            <span class="cust-field-name">${esc(f.name)}</span>
            <span class="cust-field-type">${f.type === 'select' ? '下拉' : '文本'}</span>
            <span class="cust-field-ops">
              <button type="button" data-cust-editfield="${f.id}">${ctx.icon('penLine')}</button>
              <button type="button" data-cust-delfield="${f.id}">${ctx.icon('trash2')}</button>
            </span>
          </div>`).join('') || '<p class="module-empty">还没有字段。</p>'}
          <div class="cust-field-manage-foot"><button class="button primary" type="button" data-cust-addfield>${ctx.icon('plus')} 加字段</button>
          <button class="button" type="button" data-cust-back>${ctx.icon('arrowLeft')} 返回</button></div>
        </div>`;
    }

    element.addEventListener('click', async (event) => {
      const toggle = event.target.closest('[data-cust-toggle]');
      if (toggle) {
        const id = Number(toggle.dataset.custToggle);
        if (collapsed.has(id)) collapsed.delete(id); else collapsed.add(id);
        renderTree();
        return;
      }
      if (event.target.closest('[data-cust-add]')) { contentEl.innerHTML = customerForm(null); return; }
      if (event.target.closest('[data-cust-addnode]')) { renderNodeManage(); return; }
      if (event.target.closest('[data-cust-fields]')) { renderFieldManage(); return; }


      if (event.target.closest('[data-cust-back]')) { loadAll(); return; }
      if (event.target.closest('[data-cust-addfield]')) { contentEl.innerHTML = fieldForm(null); return; }
      const editNodeBtn = event.target.closest('[data-cust-editnode]');
      if (editNodeBtn) {
        const id = Number(editNodeBtn.dataset.custEditnode);
        const node = nodes.find((n) => n.id === id);
        if (!node) return;
        const row = editNodeBtn.closest('.cust-field-row');
        const nameEl = row.querySelector('.cust-field-name');
        const current = node.name;
        nameEl.innerHTML = `<input class="module-input cust-rename" value="${esc(node.name)}" data-node-rename="${id}">`;
        const input = nameEl.querySelector('input');
        input.focus();
        input.select();
        const commit = async () => {
          const v = input.value.trim();
          if (v && v !== current) {
            try { await ctx.api(`/api/customers/nodes/${id}`, 'PUT', { name: v }); } catch (err) { ctx.toast(err.message || '改名失败', 'error'); }
          }
          await loadAll();
          renderNodeManage();
        };
        input.addEventListener('keydown', (e) => { if (e.key === 'Enter') commit(); if (e.key === 'Escape') { loadAll().then(renderNodeManage); } });
        input.addEventListener('blur', commit);
        return;
      }
      const delNodeBtn = event.target.closest('[data-cust-delnode]');
      if (delNodeBtn) {
        const id = Number(delNodeBtn.dataset.custDelnode);
        const node = nodes.find((n) => n.id === id);
        if (!node) return;
        const cnt = node.customer_count || 0;
        if (!confirm(`删除分组「${node.name}」？${cnt ? `（里面的 ${cnt} 位客户会移到未分组）` : ''}子分组会一并删除。`)) return;
        try { await ctx.api(`/api/customers/nodes/${id}`, 'DELETE'); if (selectedNode === id) selectedNode = null; await loadAll(); renderNodeManage(); }
        catch (err) { ctx.toast(err.message || '删除失败', 'error'); }
        return;
      }
      const editFieldBtn = event.target.closest('[data-cust-editfield]');
      if (editFieldBtn) {
        const fld = fields.find((f) => f.id === Number(editFieldBtn.dataset.custEditfield));
        if (fld) contentEl.innerHTML = fieldForm(fld);
        return;
      }
      const editBtn = event.target.closest('[data-cust-edit]');
      if (editBtn) {
        const cust = customers.find((c) => c.id === Number(editBtn.dataset.custEdit));
        if (cust) contentEl.innerHTML = customerForm(cust);
        return;
      }
      const delBtn = event.target.closest('[data-cust-del]');
      if (delBtn) {
        if (!confirm('删除这位客户？')) return;
        try { await ctx.api(`/api/customers/${delBtn.dataset.custDel}`, 'DELETE'); await loadAll(); }
        catch (err) { ctx.toast(err.message || '删除失败', 'error'); }
        return;
      }
      const delField = event.target.closest('[data-cust-delfield]');
      if (delField) {
        try { await ctx.api(`/api/customers/fields/${delField.dataset.custDelfield}`, 'DELETE'); await loadAll(); renderFieldManage(); }
        catch (err) { ctx.toast(err.message || '删除失败', 'error'); }
        return;
      }
      const nodeBtn = event.target.closest('[data-node]');
      if (nodeBtn) {
        selectedNode = nodeBtn.dataset.node ? Number(nodeBtn.dataset.node) : null;
        query = '';
        searchInput.value = '';
        await loadAll();
      }
    });

    // 字段类型切换时显示/隐藏选项输入
    contentEl.addEventListener('change', (event) => {
      if (event.target.matches('select[name="type"]')) {
        const row = contentEl.querySelector('[data-cust-options-row]');
        if (row) row.hidden = event.target.value !== 'select';
      }
    });

    /* ---------- AI 档案助手（专用 Ekko 会话） ---------- */
    const aiInput = element.querySelector('[data-cust-ai]');
    const aiReply = element.querySelector('[data-cust-ai-reply]');
    let aiBusy = false;

    async function askAi() {
      const text = aiInput.value.trim();
      if (!text || aiBusy) return;
      aiBusy = true;
      aiReply.hidden = false;
      aiReply.textContent = '档案助手正在处理…';
      try {
        const res = await ctx.api('/api/ekko/chat', 'POST', { key: `customers:${identityId}`, text, timeout_ms: 120000 });
        if (disposed) return;
        if (res.pending) { aiReply.textContent = res.message || '还在处理，稍后可到 Ekko 会话里看。'; return; }
        aiReply.textContent = res.reply || '';
        aiInput.value = '';
        await loadAll(); // agent 可能改了档案，刷新
      } catch (err) {
        aiReply.textContent = err.message || '助手出错了';
      } finally {
        aiBusy = false;
      }
    }
    element.querySelector('[data-cust-ai-send]').addEventListener('click', askAi);
    aiInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') askAi(); });

    let searchTimer = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { query = searchInput.value.trim(); selectedNode = null; loadAll(); }, 400);
    });


    contentEl.addEventListener('submit', async (event) => {
      event.preventDefault();
      const custForm = event.target.closest('[data-cust-form]');
      if (custForm) {
        const f = custForm.elements;
        const fieldsPayload = {};
        fields.forEach((fd) => { const v = f[`field_${fd.id}`]?.value.trim?.() ?? f[`field_${fd.id}`]?.value; if (v) fieldsPayload[fd.name] = v; });
        const custId = custForm.dataset.custId;
        const payload = {
          identity_id: identityId,
          node_id: f.node_id.value || null,
          name: f.name.value.trim(),
          phone: f.phone.value.trim(),
          fields: fieldsPayload,
          note: f.note.value.trim(),
        };
        try {
          if (custId) await ctx.api(`/api/customers/${custId}`, 'PUT', payload);
          else await ctx.api('/api/customers', 'POST', payload);
          ctx.toast(custId ? '已保存。' : '已添加。');
          await loadAll();
        } catch (err) { ctx.toast(err.message || '保存失败', 'error'); }
        return;
      }
      const fieldForm = event.target.closest('[data-cust-fieldform]');
      if (fieldForm) {
        const f = fieldForm.elements;
        const fieldId = fieldForm.dataset.fieldId;
        const payload = { identity_id: identityId, name: f.name.value.trim(), type: f.type.value, options: f.options?.value.trim() || '' };
        try {
          if (fieldId) await ctx.api(`/api/customers/fields/${fieldId}`, 'PUT', payload);
          else await ctx.api('/api/customers/fields', 'POST', payload);
          await loadAll();
          renderFieldManage();
        } catch (err) { ctx.toast(err.message || '保存失败', 'error'); }
        return;
      }
      const nodeForm = event.target.closest('[data-cust-nodeform]');
      if (nodeForm) {
        const f = nodeForm.elements;
        const name = f.name.value.trim();
        if (!name) return;
        try {
          await ctx.api('/api/customers/nodes', 'POST', { identity_id: identityId, parent_id: f.parent_id.value || null, name });
          ctx.toast('分组已添加。');
          await loadAll();
          renderNodeManage();
        } catch (err) { ctx.toast(err.message || '添加失败', 'error'); }
      }
    });

    loadAll();
    return () => { disposed = true; clearTimeout(searchTimer); };
  },
};
