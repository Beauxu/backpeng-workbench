import impl from './module.js?v=1.0.0';
export default {
  id: 'study-practice', name: '学习·练习', protocol: 'back/3', apiVersion: 3,
  apply(ctx) { ctx.slot('canvas.tile', { id: 'study-practice', card: impl }); },
};
