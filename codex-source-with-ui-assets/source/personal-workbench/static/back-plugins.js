/* BACK Protocol v3 — 插件管理界面（阶段4）.
 * 作为 v3 插件挂在 settings.section，列出后端插件与前端内核插件，
 * 管理员可启用/停用/重新加载后端插件。前端 v3 模块停用后刷新页面生效。
 */
const STATUS_TEXT = {
  active: ['运行中', 'ok'],
  disabled: ['已停用', 'warn'],
  inactive: ['未激活', 'bad'],
  invalid: ['配置错误', 'bad'],
};

const make = (tag, className, text) => {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
};

export const pluginManager = {
  id: 'back.manager',
  protocol: 'back/3',
  name: '插件管理',
  apply(ctx) {
    ctx.slot('settings.section', {
      id: 'back.manager.section',
      order: 80,
      render(args = {}) {
        const section = make('section', 'settings-card back-plugin-manager');
        section.dataset.backPluginManager = '';
        const head = make('div', 'back-plugin-manager-head');
        const copy = make('div', 'back-plugin-manager-copy');
        const title = make('h2', '', '插件管理');
        const sub = make('p', 'settings-card-sub', '查看 BACK/3 插件与兼容模块，管理员可启用、停用或重新加载后端插件。');
        copy.append(title, sub);
        const refresh = make('button', 'button small', '刷新');
        refresh.type = 'button';
        refresh.dataset.pluginRefresh = '';
        head.append(copy, refresh);

        const summary = make('div', 'back-plugin-summary');
        summary.dataset.pluginSummary = '';
        const errorLine = make('p', 'back-plugin-error');
        errorLine.dataset.pluginError = '';
        errorLine.hidden = true;
        const v3List = make('div', 'back-plugin-list');
        v3List.dataset.pluginList = 'backend';
        const frontendList = make('div', 'back-plugin-frontend');
        frontendList.dataset.pluginList = 'frontend';
        const compat = make('details', 'back-plugin-compat');
        const compatSummary = make('summary', '', '兼容模块');
        const compatList = make('div', 'back-plugin-compat-list');
        compat.append(compatSummary, compatList);
        section.append(head, summary, errorLine, v3List, frontendList, compat);

        let backend = {plugins: [], can_manage: false};
        let backendLoaded = false;
        let loadSeq = 0;

        const showError = (message) => {
          errorLine.textContent = message || '';
          errorLine.hidden = !message;
        };
        const statusPill = (plugin) => {
          const [label, tone] = STATUS_TEXT[plugin.status] || [plugin.status || '未知', 'warn'];
          const pill = make('span', `settings-status-pill ${tone}`, label);
          return pill;
        };
        const pluginCopy = (plugin, kind) => {
          const copyNode = make('div', 'settings-row-copy');
          const strong = make('strong', '', plugin.name || plugin.id);
          const meta = [
            plugin.id,
            plugin.version ? `v${plugin.version}` : '',
            kind,
          ].filter(Boolean).join(' · ');
          copyNode.append(strong, make('small', '', meta));
          if (plugin.error) copyNode.append(make('small', 'back-plugin-meta', plugin.error));
          if (plugin.routes?.length) {
            copyNode.append(make('small', 'back-plugin-meta',
              plugin.routes.map((route) => `${route.method} ${route.path}`).join(' · ')));
          }
          return copyNode;
        };
        const admin = () => Boolean(backend.can_manage || (typeof ctx.getState === 'function' && ctx.getState()?.user?.role === 'admin'));

        const renderLists = () => {
          const diagnostics = typeof ctx.back?.diagnostics === 'function'
            ? ctx.back.diagnostics()
            : {plugins: []};
          const diagPlugins = diagnostics.plugins || [];
          const backendPlugins = backend.plugins || [];
          const backendIds = new Set(backendPlugins.map((item) => item.id));
          const enabledCount = backendPlugins.filter((item) => item.enabled).length;
          const disabledCount = backendPlugins.filter((item) => !item.enabled).length;
          const errorCount = backendPlugins.filter((item) => item.status === 'invalid' || item.status === 'inactive').length;
          const compatPlugins = diagPlugins.filter((item) => item.protocol !== 'back/3');
          const frontendOnly = diagPlugins.filter((item) => item.protocol === 'back/3' && !backendIds.has(item.id));

          summary.replaceChildren(
            make('span', 'settings-status-pill ok', `已启用 ${enabledCount}`),
            make('span', 'settings-status-pill warn', `已停用 ${disabledCount}`),
            make('span', `settings-status-pill ${errorCount ? 'bad' : ''}`, `异常 ${errorCount}`),
          );
          if (loadSeq === 1 && !backendLoaded) {
            summary.append(make('span', 'settings-status-pill warn', '后端列表加载失败'));
          }

          v3List.replaceChildren();
          if (!backendPlugins.length) {
            v3List.append(make('p', 'back-plugin-empty',
              backendLoaded ? '暂无已安装的 BACK/3 后端插件。' : '正在读取插件...'));
          }
          for (const plugin of backendPlugins) {
            const row = make('div', 'settings-row');
            row.dataset.pluginId = plugin.id;
            row.append(pluginCopy(plugin, plugin.has_server ? '后端插件' : '前端贡献'), statusPill(plugin));
            const actions = make('div', 'back-plugin-actions');
            if (admin() && plugin.status !== 'invalid') {
              const toggle = make('button', `button small${plugin.enabled ? '' : ' subtle'}`,
                plugin.enabled ? '停用' : '启用');
              toggle.type = 'button';
              toggle.dataset.pluginToggle = plugin.id;
              toggle.dataset.pluginEnabled = String(Boolean(plugin.enabled));
              actions.append(toggle);
              if (plugin.enabled && plugin.status === 'active') {
                const reload = make('button', 'button small', '重新加载');
                reload.type = 'button';
                reload.dataset.pluginReload = plugin.id;
                actions.append(reload);
              }
            }
            if (actions.childElementCount) row.append(actions);
            v3List.append(row);
          }

          frontendList.replaceChildren();
          if (frontendOnly.length) {
            frontendList.append(make('h3', 'back-plugin-subhead', '前端内核插件'));
            for (const plugin of frontendOnly) {
              const row = make('div', 'settings-row');
              row.dataset.frontendPluginId = plugin.id;
              const copyNode = make('div', 'settings-row-copy');
              copyNode.append(make('strong', '', plugin.name || plugin.id),
                make('small', '', `${plugin.id} · ${plugin.protocol} · 前端插槽`));
              row.append(copyNode, make('span', `settings-status-pill ${plugin.active ? 'ok' : 'warn'}`,
                plugin.active ? '运行中' : '已停用'));
              frontendList.append(row);
            }
          }

          compatSummary.textContent = `兼容模块（${compatPlugins.length}）— 经 back/2 适配器运行`;
          compatList.replaceChildren();
          for (const plugin of compatPlugins) {
            const row = make('div', 'settings-row');
            row.dataset.compatPluginId = plugin.id;
            const copyNode = make('div', 'settings-row-copy');
            copyNode.append(make('strong', '', plugin.name || plugin.id),
              make('small', '', `${plugin.id} · ${plugin.protocol}`));
            row.append(copyNode, make('span', `settings-status-pill ${plugin.active ? 'ok' : 'warn'}`,
              plugin.active ? '运行中' : '已停用'));
            compatList.append(row);
          }
        };

        const load = async () => {
          const seq = ++loadSeq;
          showError('');
          try {
            const payload = await ctx.api('/api/plugins');
            if (seq !== loadSeq) return;
            backend = {
              plugins: Array.isArray(payload?.plugins) ? payload.plugins : [],
              can_manage: Boolean(payload?.can_manage),
            };
            backendLoaded = true;
          } catch (error) {
            if (seq !== loadSeq) return;
            backendLoaded = false;
            showError(`后端插件列表读取失败：${error.message || error}`);
          }
          if (seq === loadSeq) renderLists();
        };

        refresh.addEventListener('click', () => load());
        section.addEventListener('click', async (event) => {
          const target = event.target.closest('button');
          if (!target || !section.contains(target)) return;
          const toggleId = target.dataset.pluginToggle;
          const reloadId = target.dataset.pluginReload;
          if (!toggleId && !reloadId) return;
          target.disabled = true;
          showError('');
          try {
            if (toggleId) {
              const next = target.dataset.pluginEnabled !== 'true';
              if (!next && !window.confirm(`停用插件「${toggleId}」？依赖该插件的功能会暂时不可用。`)) {
                target.disabled = false;
                return;
              }
              await ctx.api(`/api/plugins/${encodeURIComponent(toggleId)}`, 'PATCH', {enabled: next});
              ctx.notify?.(`已${next ? '启用' : '停用'}：${toggleId}${next ? '' : '；刷新页面后前端模块会隐藏'}`);
            } else {
              await ctx.api(`/api/plugins/${encodeURIComponent(reloadId)}/_reload`, 'POST', {});
              ctx.notify?.(`已重新加载：${reloadId}`);
            }
            await load();
          } catch (error) {
            showError(error.message || String(error));
            target.disabled = false;
          }
        });

        renderLists();
        load();
        return section;
      },
    });
  },
};

export default pluginManager;
