import { mountCanvas as mountFlexibleLayout } from '/canvas.js?v=20261224a';

const DEFAULT_LAYOUT = {
  version: 2,
  desktop: {
    widgets: {
      summary: {x: 1, y: 1, w: 12, h: 5},
      tasks: {x: 1, y: 7, w: 8, h: 14},
      plan: {x: 9, y: 7, w: 4, h: 12}
    }
  },
  mobile: {
    widgets: {
      summary: {order: 1, height: null},
      tasks: {order: 2, height: null},
      plan: {order: 3, height: null}
    }
  }
};

export default {
  id: 'worker',
  apiVersion: 1,
  render(context) {
    return `<section class="module-frame worker-module" data-module-id="worker">
      <div class="module-content">${context.renderDefault()}</div>
    </section>`;
  },
  mount(root, context) {
    const moduleRoot = root.querySelector('.worker-module');
    const content = moduleRoot?.querySelector('.module-content');
    const heading = content?.querySelector('.identity-page-head');
    const stats = content?.querySelector('.identity-stats');
    const taskCard = content?.querySelector('.identity-detail-grid .identity-tasks-card');
    const planCard = content?.querySelector('.identity-detail-grid .identity-side-card');
    if (!moduleRoot || !heading || !stats || !taskCard || !planCard) return;

    return mountFlexibleLayout({
      moduleRoot,
      heading,
      cards: [
        {key: 'summary', element: stats},
        {key: 'tasks', element: taskCard},
        {key: 'plan', element: planCard}
      ],
      context,
      canvasId: 'identity:'+context.identity.id,
      moduleId: 'worker',
      endpoint: '/api/layouts/worker',
      defaults: DEFAULT_LAYOUT,
      minWidths: {summary: 6, tasks: 4, plan: 3},
      classPrefix: 'worker'
    });
  }
};
