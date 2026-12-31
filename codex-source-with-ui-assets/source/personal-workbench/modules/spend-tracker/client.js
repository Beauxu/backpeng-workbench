// BACK/3 插件入口：卡片实现由 module.js 提供，经 canvas.tile 插槽接入。
import impl from './module.js?v=1.1.1';

export default {
  id: 'spend-tracker',
  name: '花销管家',
  protocol: 'back/3',
  apiVersion: 3,
  apply(ctx) {
    ctx.slot('canvas.tile', { id: 'spend-tracker', card: impl });
  },
};
