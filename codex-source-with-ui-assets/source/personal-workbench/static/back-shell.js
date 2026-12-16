/* BACK shell plugin — 工作台外壳插件：提供 shell 服务并贡献内置插槽内容。
 * 不 import back-core，避免不同 URL 产生第二个内核实例；插件定义就是纯对象。
 */
export const shellPlugin = {
  id: 'back.shell',
  protocol: 'back/3',
  name: '工作台外壳',
  apply(ctx) {
    const getState = typeof ctx.getState === 'function' ? ctx.getState : () => ({});
    const navigate = typeof ctx.navigate === 'function' ? ctx.navigate : () => {};

    ctx.provide('shell', {
      version: ctx.back?.protocol || 'back/3',
      getState,
      navigate,
      routeKind: () => getState()?.route?.kind || 'overview',
      openSettings: () => navigate({ kind: 'settings' }),
      notify: (...args) => ctx.notify?.(...args),
    });
    ctx.provide('shell.slots', ['shell.sidebar.footer', 'shell.topbar.actions', 'settings.section']);

    ctx.slot('settings.section', {
      id: 'back.shell.kernel',
      order: 90,
      render: () => {
        const info = ctx.back.diagnostics();
        const section = document.createElement('section');
        section.className = 'settings-card back-kernel-card';
        const title = document.createElement('h2');
        title.textContent = '插件内核';
        const sub = document.createElement('p');
        sub.className = 'settings-card-sub';
        sub.textContent = `${info.protocol} · 已注册 ${info.pluginCount} 个插件 · ${info.serviceCount} 项服务`;
        const kv = document.createElement('dl');
        kv.className = 'settings-kv';
        const addRow = (key, value) => {
          const dt = document.createElement('dt');
          dt.textContent = key;
          const dd = document.createElement('dd');
          dd.textContent = value;
          kv.append(dt, dd);
        };
        addRow('协议', info.protocol);
        addRow('插件', String(info.pluginCount));
        addRow('服务', info.services.join('、') || '暂无');
        const slotSummary = Object.entries(info.slots).map(([name, count]) => `${name} (${count})`).join('、');
        addRow('插槽', slotSummary || '暂无');
        const list = document.createElement('div');
        list.className = 'back-kernel-plugins';
        list.dataset.backKernelPlugins = '';
        for (const plugin of info.plugins) {
          const row = document.createElement('div');
          row.className = 'settings-row';
          const copy = document.createElement('div');
          copy.className = 'settings-row-copy';
          const strong = document.createElement('strong');
          strong.textContent = plugin.name || plugin.id;
          const small = document.createElement('small');
          small.textContent = `${plugin.id} · ${plugin.protocol}${plugin.active ? '' : ' · 已停用'}`;
          copy.append(strong, small);
          row.append(copy);
          list.append(row);
        }
        section.append(title, sub, kv, list);
        return section;
      },
    });
  },
};

export default shellPlugin;
