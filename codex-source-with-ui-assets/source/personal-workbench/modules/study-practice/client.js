import impl from './module.js?v=1.0.2';
export default {
  id: 'study-practice', name: '刷题', protocol: 'back/3', apiVersion: 3,
  apply(ctx) { ctx.slot('canvas.tile', { id: 'study-practice', card: impl }); },
};
