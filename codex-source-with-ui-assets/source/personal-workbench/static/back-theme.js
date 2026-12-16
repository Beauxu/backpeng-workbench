/* BACK Protocol v3 — 主题包运行时（阶段2）.
 * theme.json 的语义 token 写入 --back-*；同时桥接现有 --wb-* 旧变量，
 * 让尚未迁移完的 CSS 也立即跟随主题包。主题切换由设置页「外观」槽位驱动。
 */
const LEGACY_MAP = {
  'color.bg.canvas': ['--wb-canvas'],
  'color.bg.surface': ['--wb-surface'],
  'color.bg.surface-soft': ['--wb-surface-soft'],
  'color.bg.surface-card': ['--wb-surface-card'],
  'color.bg.surface-raised': ['--wb-surface-raised'],
  'color.surface.sidebar': ['--wb-sidebar-bg'],
  'color.surface.topbar': ['--wb-topbar-bg'],
  'color.input.bg': ['--wb-input-bg'],
  'color.ink.primary': ['--wb-ink'],
  'color.ink.strong': ['--wb-ink-strong'],
  'color.ink.hero': ['--wb-ink-hero'],
  'color.ink.muted': ['--wb-muted'],
  'color.line.base': ['--wb-line'],
  'color.line.soft': ['--wb-line-soft'],
  'color.line.hover': ['--wb-line-hover'],
  'color.accent.primary': ['--wb-accent'],
  'color.accent.strong': ['--wb-accent-strong'],
  'color.accent.soft': ['--wb-accent-soft'],
  'color.accent.hover-bg': ['--wb-hover-bg'],
  'color.accent.nav-active-bg': ['--wb-nav-active-bg'],
  'color.accent.gradient': ['--wb-gradient-primary'],
  'color.feedback.success': ['--wb-success'],
  'color.feedback.warning': ['--wb-warning'],
  'color.feedback.danger': ['--wb-danger'],
  'color.feedback.info': ['--wb-info'],
  'color.feedback.info-soft': ['--wb-info-soft'],
  'color.feedback.pilot-ink': ['--wb-pilot-ink'],
  'shadow.card': ['--wb-shadow-card'],
  'shadow.module': ['--wb-module-shadow'],
  'shadow.hover': ['--wb-shadow-hover'],
  'shadow.hero': ['--wb-shadow-hero'],
  'radius.xs': ['--wb-radius-xs'],
  'radius.sm': ['--wb-radius-sm'],
  'radius.module': ['--wb-module-radius'],
  'typography.font.sans': ['--wb-font-family'],
  'motion.duration.base': ['--wb-motion-normal'],
  'motion.duration.fast': ['--wb-motion-fast'],
};

const appliedProps = new WeakMap();

export function tokenCssName(key) {
  return `--back-${key.replace(/\./g, '-')}`;
}

export function applyTheme(theme, root = document.documentElement) {
  const previous = appliedProps.get(root) || [];
  for (const name of previous) root.style.removeProperty(name);
  appliedProps.set(root, []);
  if (!theme) {
    delete root.dataset.backTheme;
    return [];
  }
  const written = [];
  const set = (name, value) => {
    root.style.setProperty(name, value);
    written.push(name);
  };
  for (const [key, value] of Object.entries(theme.tokens || {})) {
    set(tokenCssName(key), value);
    for (const legacy of LEGACY_MAP[key] || []) set(legacy, value);
  }
  root.dataset.backTheme = theme.id;
  appliedProps.set(root, written);
  return written;
}

export async function loadThemePacks(fetchApi) {
  try {
    const data = await fetchApi('/api/themes');
    return Array.isArray(data?.themes) ? data.themes : [];
  } catch (error) {
    console.warn('[back] theme packs unavailable:', error);
    return [];
  }
}

export const themePlugin = {
  id: 'back.theme',
  protocol: 'back/3',
  name: '主题包',
  apply(ctx) {
    const labels = ctx.labels || {};
    ctx.provide('themes', {
      list: () => (typeof ctx.getThemes === 'function' ? ctx.getThemes() : []),
      active: () => (typeof ctx.getActiveThemeId === 'function' ? ctx.getActiveThemeId() : null),
      select: (id) => (typeof ctx.selectTheme === 'function' ? ctx.selectTheme(id) : undefined),
      apply: applyTheme,
    });

    ctx.slot('settings.appearance', {
      id: 'back.theme.picker',
      order: 10,
      render: () => {
        const themes = typeof ctx.getThemes === 'function' ? ctx.getThemes() : [];
        const activeId = typeof ctx.getActiveThemeId === 'function' ? ctx.getActiveThemeId() : null;
        const wrap = document.createElement('div');
        wrap.className = 'back-theme-packs';
        const head = document.createElement('div');
        head.className = 'back-theme-packs-head';
        const strong = document.createElement('strong');
        strong.textContent = labels.title || '主题包';
        const small = document.createElement('small');
        small.textContent = labels.sub || '';
        head.append(strong, small);

        const grid = document.createElement('div');
        grid.className = 'back-theme-packs-grid';
        const addChoice = (id, name, mode, tokens) => {
          const button = document.createElement('button');
          button.type = 'button';
          button.className = `back-theme-choice${(activeId || '') === (id || '') ? ' selected' : ''}`;
          button.dataset.backThemeChoice = id || '';
          const swatch = document.createElement('span');
          swatch.className = 'back-theme-swatch';
          const canvas = tokens?.['color.bg.canvas'] || 'var(--back-color-bg-canvas)';
          const accent = tokens?.['color.accent.primary'] || 'var(--back-color-accent-primary)';
          swatch.style.background = `linear-gradient(135deg, ${canvas} 0 52%, ${accent} 52% 100%)`;
          const copy = document.createElement('span');
          copy.className = 'back-theme-choice-copy';
          const title = document.createElement('strong');
          title.textContent = name;
          const meta = document.createElement('small');
          meta.textContent = mode === 'dark' ? (labels.dark || '深色') : (labels.light || '浅色');
          copy.append(title, meta);
          button.append(swatch, copy);
          button.addEventListener('click', () => {
            if (typeof ctx.selectTheme === 'function') ctx.selectTheme(id || null);
          });
          grid.append(button);
        };
        addChoice('', labels.defaultName || '默认', 'light', null);
        for (const theme of themes) addChoice(theme.id, theme.name || theme.id, theme.mode, theme.tokens || {});
        wrap.append(head, grid);
        return wrap;
      },
    });
  },
};

export default themePlugin;
