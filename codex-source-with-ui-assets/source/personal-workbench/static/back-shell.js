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
    ctx.provide('shell.slots', ['shell.sidebar.footer', 'shell.topbar.actions']);
  },
};

export default shellPlugin;
