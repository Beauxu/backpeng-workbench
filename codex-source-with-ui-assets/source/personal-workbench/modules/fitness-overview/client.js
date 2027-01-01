// BACK/3 插件入口：总览砖实现由 module.js 提供，经 canvas.tile 插槽接入。
import impl from './module.js?v=1.0.0';

export default {
  id: 'fitness-overview',
  name: '健康总览',
  protocol: 'back/3',
  apiVersion: 3,
  apply(ctx) {
    ctx.slot('canvas.tile', { id: 'fitness-overview', card: impl });
  },
};
