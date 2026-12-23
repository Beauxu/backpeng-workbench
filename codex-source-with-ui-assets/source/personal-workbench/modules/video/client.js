import impl from './module.js?v=1.2.1';

export default {
  id: 'video',
  name: '视频',
  protocol: 'back/3',
  apiVersion: 3,
  apply(ctx) {
    ctx.slot('canvas.tile', { id: 'video', card: impl });
  },
};
