// BACK/3 插件入口（阶段4全量迁移）：卡片/页面实现仍由 module.js 提供，经 canvas.tile 插槽接入。
import impl from './module.js?v=2.1.4';

export default {
  id: 'trading-market',
  name: '行情',
  protocol: 'back/3',
  apiVersion: 3,
  apply(ctx) {
    ctx.slot('canvas.tile', { id: 'trading-market', card: impl });
  },
};
