import impl from './module.js?v=1.0.0';
export default {
  id: 'study-memorize', name: '学习·背记', protocol: 'back/3', apiVersion: 3,
  apply(ctx) { ctx.slot('canvas.tile', { id: 'study-memorize', card: impl }); },
};
