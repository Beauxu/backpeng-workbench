import { mountCanvas as mountFlexibleLayout } from '/canvas.js';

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
  id: 'identity',
  apiVersion: 1,
  render(context) {
    return `<section class="module-frame generic-module" data-module-id="identity">
      <div class="module-content">${context.renderDefault()}</div>
    </section>`;
  },
  mount(root, context) {
    const moduleRoot = root.querySelector('.generic-module[data-module-id="identity"]');
    const content = moduleRoot?.querySelector(':scope > .module-content');
    const heading = content?.querySelector(':scope > .identity-page-head');
    const stats = content?.querySelector(':scope > .identity-stats');
    const detail = content?.querySelector(':scope > .identity-detail-grid');
    const taskCard = detail?.querySelector(':scope > .identity-tasks-card');
    const planCard = detail?.querySelector(':scope > .identity-side-card');

    // The generic plugin can wrap alternate/future host content. Only arrange the
    // known fallback widgets; leave any other registered module markup untouched.
    if (!moduleRoot || !heading || !stats || !taskCard || !planCard) return () => {};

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
      moduleId: 'identity',
      endpoint: '/api/layouts/identity',
      defaults: DEFAULT_LAYOUT,
      minWidths: {summary: 6, tasks: 4, plan: 3},
      classPrefix: 'identity'
    });
  }
};
