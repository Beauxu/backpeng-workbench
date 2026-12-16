// BACK/3 插件入口：卡片实现仍由 module.js 提供，经 canvas.tile 插槽接入。
import impl from './module.js?v=1.2.0';

export default {
  id: 'shortcuts',
  name: '快捷访问',
  protocol: 'back/3',
  apiVersion: 3,
  apply(ctx) {
    ctx.slot('canvas.tile', { id: 'shortcuts', card: impl });
  },
};
