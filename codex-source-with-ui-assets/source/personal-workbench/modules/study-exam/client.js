import impl from './module.js?v=1.0.2';
export default {
  id: 'study-exam', name: '模拟考试', protocol: 'back/3', apiVersion: 3,
  apply(ctx) { ctx.slot('canvas.tile', { id: 'study-exam', card: impl }); },
};
