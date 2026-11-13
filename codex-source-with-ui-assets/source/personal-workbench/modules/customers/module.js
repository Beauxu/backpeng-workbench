/* 客户档案模块：自由层级树 + 自定义字段 + 搜索。
 *
 * - 左边是树（随便建层级，比如 5栋/3楼/404），右边是该节点的客户列表；
 * - 字段可自己管理（房号/面积/户型…），真正杂的信息进备注；
 * - 顶部搜索框全文搜（姓名/电话/字段值/备注）。
 * 后端走 /api/customers/*，按身份隔离。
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
    let selectedNode = null; // null = 全部
    let query = '';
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

    function renderTree() {
      const total = customers.length;
      let html = `<button class="cust-node ${selectedNode === null ? 'active' : ''}" data-node="">全部客户</button>`;
      function walk(parentId, depth) {
        nodeChildren(parentId).forEach((n) => {
          html += `<button class="cust-node ${selectedNode === n.id ? 'active' : ''}" data-node="${n.id}" style="padding-left:${10 + depth * 14}px"><span class="cust-node-name">${esc(n.name)}</span><span class="cust-count">${n.customer_count || ''}</span></button>`;
          walk(n.id, depth + 1);
        });
      }
      walk(null, 0);
      treeEl.innerHTML = html;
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
            <button type="button" data-cust-edit="${c.id}">编辑</button>
            <button type="button" data-cust-del="${c.id}">删除</button>
          </div>
        </div>`).join('');
    }

    function customerForm(c) {
      const cust = c || {};
      const cf = cust.fields || {};
      const fieldInputs = fields.map((f) => `
        <label class="cust-field"><span>${esc(f.name)}</span>
          <input class="module-input" name="field_${f.id}" value="${esc(cf[f.name] || '')}"></label>`).join('');
      return `
        <form class="cust-form" data-cust-form data-cust-id="${cust.id || ''}">
          <div class="cust-two"><input class="module-input" name="name" placeholder="姓名" value="${esc(cust.name || '')}" required>
          <input class="module-input" name="phone" placeholder="电话" value="${esc(cust.phone || '')}"></div>
          <label class="cust-field"><span>分组</span><select class="module-input" name="node_id">${nodeOptions(cust.node_id)}</select></label>
          ${fieldInputs}
          <label class="cust-field"><span>备注</span><textarea class="module-input" name="note" rows="2" placeholder="真正杂的、特殊的信息写这里">${esc(cust.note || '')}</textarea></label>
          <div class="cust-form-foot">
            <button class="module-icon-button" type="button" data-cust-back>${ctx.icon('arrowLeft')}</button>
            <button class="module-primary-button" type="submit">${cust.id ? '保存' : '添加'}</button>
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

    function renderFieldManage() {
      contentEl.innerHTML = `
        <div class="cust-fields-manage">
          <p class="cust-fields-tip">自定义信息类别（如 房号 / 面积 / 户型 / 缴费状态）。客户表单会按这些字段来填。</p>
          ${fields.map((f) => `<div class="cust-field-row"><span>${esc(f.name)}</span><button type="button" data-cust-delfield="${f.id}">删除</button></div>`).join('') || '<p class="module-empty">还没有字段。</p>'}
          <form class="cust-field-add" data-cust-fieldform>
            <input class="module-input" name="name" placeholder="新字段名" required>
            <button class="module-primary-button" type="submit">加</button>
          </form>
          <button class="module-icon-button" type="button" data-cust-back>${ctx.icon('arrowLeft')} 返回</button>
        </div>`;
    }

    element.addEventListener('click', async (event) => {
      const nodeBtn = event.target.closest('[data-node]');
      if (nodeBtn_guard(event)) return;
      function nodeBtn_guard(e) { return false; }
      if (event.target.closest('[data-cust-add]')) { contentEl.innerHTML = customerForm(null); return; }
      if (event.target.closest('[data-cust-addnode]')) {
        const name = prompt('分组名（比如 5栋 / 3楼 / 404）：');
        if (!name) return;
        try {
          await ctx.api('/api/customers/nodes', 'POST', { identity_id: identityId, parent_id: selectedNode, name });
          await loadAll();
        } catch (err) { ctx.toast(err.message || '添加失败', 'error'); }
        return;
      }
      if (event.target.closest('[data-cust-fields]')) { renderFieldManage(); return; }
      if (event.target.closest('[data-cust-back]')) { loadAll(); return; }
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
      if (nodeBtn) {
        selectedNode = nodeBtn.dataset.node ? Number(nodeBtn.dataset.node) : null;
        query = '';
        searchInput.value = '';
        await loadAll();
      }
    });

    // 搜索
    let searchTimer = null;
    searchInput.addEventListener('input', () => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => { query = searchInput.value.trim(); selectedNode = null; loadAll(); }, 400);
    });

    // 表单提交（加/改客户 + 加字段）
    contentEl.addEventListener('submit', async (event) => {
      event.preventDefault();
      const custForm = event.target.closest('[data-cust-form]');
      if (custForm) {
        const f = custForm.elements;
        const fieldsPayload = {};
        fields.forEach((fd) => { const v = f[`field_${fd.id}`]?.value.trim(); if (v) fieldsPayload[fd.name] = v; });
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
        const name = fieldForm.elements.name.value.trim();
        if (!name) return;
        try {
          await ctx.api('/api/customers/fields', 'POST', { identity_id: identityId, name });
          await loadAll();
          renderFieldManage();
        } catch (err) { ctx.toast(err.message || '添加失败', 'error'); }
      }
    });

    loadAll();
    return () => { disposed = true; clearTimeout(searchTimer); };
  },
};
