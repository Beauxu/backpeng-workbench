import impl from './module.js?v=1.0.0';
export default {
  id: 'study-exam', name: '学习·考试', protocol: 'back/3', apiVersion: 3,
  apply(ctx) { ctx.slot('canvas.tile', { id: 'study-exam', card: impl }); },
};
