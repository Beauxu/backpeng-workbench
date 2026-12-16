// BACK/3 插件入口：卡片实现仍由 module.js 提供，经 canvas.tile 插槽接入。
import impl from './module.js?v=1.6.0';

export default {
  id: 'notes',
  name: '便签',
  protocol: 'back/3',
  apiVersion: 3,
  apply(ctx) {
    ctx.slot('canvas.tile', { id: 'notes', card: impl });
  },
};
