const DEFAULT_COPY = {
  'zh-CN': {edit: '调整布局', done: '完成', reset: '恢复默认', saving: '正在保存…', saved: '已保存', saveError: '保存失败', desktop: '电脑布局', mobile: '手机布局', move: '拖动以移动此区域', resize: '拖动以调整高度', displaced: '该位置已被占用', undo: '撤销', redo: '重做', more: '更多操作', cfgTitle: '模块设置', cfgName: '名称', cfgAppearance: '外观', cfgShell: '外壳', cfgAccent: '强调色', cfgBackground: '背景色', cfgRadius: '圆角', cfgOpacity: '透明度', cfgBehavior: '行为', cfgLocked: '锁定位置', cfgLockedSize: '锁定尺寸', cfgNote: '只影响当前页面模块的显示与排布，不会修改业务数据。', cfgSave: '保存', cfgCancel: '取消', cfgReset: '重置此项', shellSolid: '实心', shellSoft: '柔和', shellGlass: '玻璃', shellOutline: '描边', templateEdit: '编辑身份底板', templateFollow: '重新跟随底板', modeIndependent: '独立布局', modeFollowing: '跟随身份底板', cfgOpen: '模块设置', cfgDay: '白天', cfgNight: '黑夜', cfgBackgroundNight: '黑夜背景色'},
  en: {edit: 'Arrange layout', done: 'Done', reset: 'Reset', saving: 'Saving…', saved: 'Saved', saveError: 'Save failed', desktop: 'Desktop layout', mobile: 'Phone layout', move: 'Drag to move this section', resize: 'Drag to adjust height', displaced: 'That spot is taken', undo: 'Undo', redo: 'Redo', more: 'More actions', cfgTitle: 'Module settings', cfgName: 'Name', cfgAppearance: 'Appearance', cfgShell: 'Shell', cfgAccent: 'Accent', cfgBackground: 'Background', cfgRadius: 'Radius', cfgOpacity: 'Opacity', cfgBehavior: 'Behaviour', cfgLocked: 'Lock position', cfgLockedSize: 'Lock size', cfgNote: 'Only affects how this module looks and sits on the current page. Business data is untouched.', cfgSave: 'Save', cfgCancel: 'Cancel', cfgReset: 'Reset', shellSolid: 'Solid', shellSoft: 'Soft', shellGlass: 'Glass', shellOutline: 'Outline', templateEdit: 'Edit identity template', templateFollow: 'Follow template again', modeIndependent: 'Independent layout', modeFollowing: 'Following identity template', cfgOpen: 'Module settings', cfgDay: 'Day', cfgNight: 'Night', cfgBackgroundNight: 'Night background'},
  ja: {edit: 'レイアウトを調整', done: '完了', reset: '初期配置に戻す', saving: '保存中…', saved: '保存済み', saveError: '保存できません', desktop: 'デスクトップ', mobile: 'スマートフォン', move: 'ドラッグして移動', resize: 'ドラッグして高さを調整', displaced: 'その位置は使用中です', undo: '元に戻す', redo: 'やり直す', more: 'その他の操作', cfgTitle: 'モジュール設定', cfgName: '名前', cfgAppearance: '外観', cfgShell: 'シェル', cfgAccent: 'アクセント色', cfgBackground: '背景色', cfgRadius: '角丸', cfgOpacity: '不透明度', cfgBehavior: '動作', cfgLocked: '位置を固定', cfgLockedSize: 'サイズを固定', cfgNote: 'このページのモジュールの表示と配置にのみ影響します。ビジネスデータは変更しません。', cfgSave: '保存', cfgCancel: 'キャンセル', cfgReset: 'リセット', shellSolid: 'ソリッド', shellSoft: 'ソフト', shellGlass: 'ガラス', shellOutline: 'アウトライン', templateEdit: 'ロールテンプレートを編集', templateFollow: 'テンプレートに再追従', modeIndependent: '独立レイアウト', modeFollowing: 'ロールテンプレートに追従', cfgOpen: 'モジュール設定', cfgDay: '昼', cfgNight: '夜', cfgBackgroundNight: '夜の背景色'},
  ko: {edit: '레이아웃 조정', done: '완료', reset: '기본값으로 재설정', saving: '저장 중…', saved: '저장됨', saveError: '저장 실패', desktop: '데스크톱 레이아웃', mobile: '휴대폰 레이아웃', move: '드래그하여 이동', resize: '드래그하여 높이 조절', displaced: '해당 위치가 사용 중입니다', undo: '실행 취소', redo: '다시 실행', more: '기타 작업', cfgTitle: '모듈 설정', cfgName: '이름', cfgAppearance: '모양', cfgShell: '셸', cfgAccent: '강조색', cfgBackground: '배경색', cfgRadius: '모서리', cfgOpacity: '불투명도', cfgBehavior: '동작', cfgLocked: '위치 고정', cfgLockedSize: '크기 고정', cfgNote: '현재 페이지 모듈의 표시와 배치에만 영향이 있으며 업무 데이터는 수정하지 않습니다.', cfgSave: '저장', cfgCancel: '취소', cfgReset: '초기화', shellSolid: '솔리드', shellSoft: '소프트', shellGlass: '글래스', shellOutline: '아웃라인', templateEdit: '역할 템플릿 편집', templateFollow: '템플릿 다시 따르기', modeIndependent: '독립 레이아웃', modeFollowing: '역할 템플릿 따름', cfgOpen: '모듈 설정', cfgDay: '낮', cfgNight: '밤', cfgBackgroundNight: '밤 배경색'},
  fr: {edit: 'Organiser la disposition', done: 'Terminé', reset: 'Réinitialiser', saving: 'Enregistrement…', saved: 'Enregistré', saveError: 'Échec de l’enregistrement', desktop: 'Disposition ordinateur', mobile: 'Disposition mobile', move: 'Faire glisser pour déplacer', resize: 'Faire glisser pour régler la hauteur', displaced: 'Place déjà occupée', undo: 'Annuler', redo: 'Rétablir', more: 'Plus d’actions', cfgTitle: 'Réglages du module', cfgName: 'Nom', cfgAppearance: 'Apparence', cfgShell: 'Habillage', cfgAccent: 'Accent', cfgBackground: 'Fond', cfgRadius: 'Arrondi', cfgOpacity: 'Opacité', cfgBehavior: 'Comportement', cfgLocked: 'Verrouiller la position', cfgLockedSize: 'Verrouiller la taille', cfgNote: 'N’affecte que l’apparence et la position du module sur cette page. Aucune donnée métier n’est modifiée.', cfgSave: 'Enregistrer', cfgCancel: 'Annuler', cfgReset: 'Réinitialiser', shellSolid: 'Plein', shellSoft: 'Doux', shellGlass: 'Verre', shellOutline: 'Contour', templateEdit: 'Modifier le gabarit de rôle', templateFollow: 'Suivre à nouveau le gabarit', modeIndependent: 'Disposition indépendante', modeFollowing: 'Suit le gabarit de rôle', cfgOpen: 'Réglages du module', cfgDay: 'Jour', cfgNight: 'Nuit', cfgBackgroundNight: 'Fond de nuit'},
  es: {edit: 'Ajustar diseño', done: 'Listo', reset: 'Restablecer', saving: 'Guardando…', saved: 'Guardado', saveError: 'No se pudo guardar', desktop: 'Diseño de escritorio', mobile: 'Diseño de móvil', move: 'Arrastra para mover esta sección', resize: 'Arrastra para ajustar la altura', displaced: 'Ese hueco está ocupado', undo: 'Deshacer', redo: 'Rehacer', more: 'Más acciones', cfgTitle: 'Ajustes del módulo', cfgName: 'Nombre', cfgAppearance: 'Apariencia', cfgShell: 'Cubierta', cfgAccent: 'Acento', cfgBackground: 'Fondo', cfgRadius: 'Radio', cfgOpacity: 'Opacidad', cfgBehavior: 'Comportamiento', cfgLocked: 'Bloquear posición', cfgLockedSize: 'Bloquear tamaño', cfgNote: 'Solo afecta a cómo se ve y se coloca el módulo en esta página. No toca los datos.', cfgSave: 'Guardar', cfgCancel: 'Cancelar', cfgReset: 'Restablecer', shellSolid: 'Sólido', shellSoft: 'Suave', shellGlass: 'Cristal', shellOutline: 'Contorno', templateEdit: 'Editar plantilla de identidad', templateFollow: 'Volver a seguir la plantilla', modeIndependent: 'Diseño independiente', modeFollowing: 'Sigue la plantilla de identidad', cfgOpen: 'Ajustes del módulo', cfgDay: 'Día', cfgNight: 'Noche', cfgBackgroundNight: 'Fondo nocturno'},
  de: {edit: 'Layout anpassen', done: 'Fertig', reset: 'Zurücksetzen', saving: 'Wird gespeichert…', saved: 'Gespeichert', saveError: 'Speichern fehlgeschlagen', desktop: 'Desktop-Layout', mobile: 'Mobiles Layout', move: 'Zum Verschieben ziehen', resize: 'Zum Anpassen der Höhe ziehen', displaced: 'Platz bereits belegt', undo: 'Rückgängig', redo: 'Wiederholen', more: 'Weitere Aktionen', cfgTitle: 'Modul-Einstellungen', cfgName: 'Name', cfgAppearance: 'Darstellung', cfgShell: 'Hülle', cfgAccent: 'Akzentfarbe', cfgBackground: 'Hintergrund', cfgRadius: 'Radius', cfgOpacity: 'Deckkraft', cfgBehavior: 'Verhalten', cfgLocked: 'Position sperren', cfgLockedSize: 'Größe sperren', cfgNote: 'Beeinflusst nur Darstellung und Anordnung des Moduls auf dieser Seite. Geschäftsdaten bleiben unverändert.', cfgSave: 'Speichern', cfgCancel: 'Abbrechen', cfgReset: 'Zurücksetzen', shellSolid: 'Massiv', shellSoft: 'Weich', shellGlass: 'Glas', shellOutline: 'Kontur', templateEdit: 'Rollen-Vorlage bearbeiten', templateFollow: 'Vorlage wieder folgen', modeIndependent: 'Eigenes Layout', modeFollowing: 'Folgt der Rollen-Vorlage', cfgOpen: 'Modul-Einstellungen', cfgDay: 'Tag', cfgNight: 'Nacht', cfgBackgroundNight: 'Hintergrund (Nacht)'}
};

export const MODULE_CONFIG_DEFAULTS = {label: '', variant: 'solid', accent: '#e1b36d', background: '#ffffff', backgroundNight: '', radius: 18, opacity: 1, locked: false, lockedSize: false};

// Strip values equal to the defaults so stored layouts stay small and never
// pin a light-theme background onto night mode.
export function normalizeModuleConfig(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {};
  const out = {};
  if (typeof value.label === 'string' && value.label.trim()) out.label = value.label.trim().slice(0, 80);
  if (['solid', 'soft', 'glass', 'outline'].includes(value.variant)) out.variant = value.variant;
  if (typeof value.accent === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.accent)) out.accent = value.accent.toLowerCase();
  if (typeof value.background === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.background)) out.background = value.background.toLowerCase();
  if (typeof value.backgroundNight === 'string' && /^#[0-9a-fA-F]{6}$/.test(value.backgroundNight)) out.backgroundNight = value.backgroundNight.toLowerCase();
  if (Number.isInteger(value.radius) && value.radius >= 0 && value.radius <= 40) out.radius = value.radius;
  if (typeof value.opacity === 'number' && value.opacity >= 0.55 && value.opacity <= 1) out.opacity = value.opacity;
  if (value.locked === true) out.locked = true;
  if (value.lockedSize === true) out.lockedSize = true;
  if (value.hiddenDesktop === true) out.hiddenDesktop = true;
  if (value.hiddenMobile === true) out.hiddenMobile = true;
  if (out.variant === MODULE_CONFIG_DEFAULTS.variant) delete out.variant;
  if (out.accent === MODULE_CONFIG_DEFAULTS.accent) delete out.accent;
  if (out.background === MODULE_CONFIG_DEFAULTS.background) delete out.background;
  if (out.radius === MODULE_CONFIG_DEFAULTS.radius) delete out.radius;
  if (out.opacity === MODULE_CONFIG_DEFAULTS.opacity) delete out.opacity;
  return out;
}

export const MODULE_NIGHT_SURFACE = '#262220';

export function applyModuleConfigStyles(element, config = {}) {
  if (!element) return;
  const cfg = {...MODULE_CONFIG_DEFAULTS, ...config};
  const night = document.documentElement.dataset.wbTheme === 'night';
  element.dataset.variant = cfg.variant;
  element.style.setProperty('--module-accent', cfg.accent);
  element.style.setProperty('--module-bg', night ? (cfg.backgroundNight || MODULE_NIGHT_SURFACE) : cfg.background);
  if (cfg.backgroundNight) element.style.setProperty('--module-bg-night', cfg.backgroundNight); else element.style.removeProperty('--module-bg-night');
  element.style.setProperty('--module-radius', `${cfg.radius}px`);
  element.style.setProperty('--module-opacity', String(cfg.opacity));
  element.dataset.locked = String(cfg.locked === true);
  element.dataset.lockedsize = String(cfg.lockedSize === true);
}

// Shared module-settings dialog with live preview. `onApply` receives the
// preview config on every change (and the original config on cancel).
export function openModuleConfigDialog({config = {}, copy = {}, anchor, onApply, onSave}) {
  const t = key => copy[key] || key;
  const original = normalizeModuleConfig(config);
  const current = {...original};
  const dialog = document.createElement('dialog');
  dialog.className = 'wb-config-dialog';
  dialog.innerHTML = `
    <div class="wb-config-head"><h2>${t('cfgTitle')}</h2><button type="button" data-cfg-close aria-label="${t('cfgCancel')}">×</button></div>
    <div class="wb-config-body">
      <div class="wb-config-group"><h3>${t('cfgName')}</h3>
        <div class="wb-config-row"><label for="wb-cfg-label">${t('cfgName')}</label><input id="wb-cfg-label" class="text-input" data-cfg="label" maxlength="80"></div>
      </div>
      <div class="wb-config-group"><h3>${t('cfgAppearance')}</h3>
        <div class="wb-config-row"><label>${t('cfgShell')}</label><div class="wb-config-variants" data-cfg-variants></div></div>
        <div class="wb-config-row"><label>${t('cfgAccent')}</label><div class="wb-config-swatches">
          <input type="color" data-cfg="accent" aria-label="${t('cfgAccent')}">
          <input type="number" data-cfg="radius" min="0" max="40" step="1" aria-label="${t('cfgRadius')}">
          <span class="wb-config-value" data-cfg-radius-value></span>
        </div></div>
        <div class="wb-config-row"><label>${t('cfgBackground')}</label><div class="wb-config-swatches">
          <input type="color" data-cfg="background" aria-label="${t('cfgBackground')}">
          <span class="wb-config-value">${t('cfgDay')}</span>
          <input type="color" data-cfg="backgroundNight" aria-label="${t('cfgBackgroundNight')}">
          <span class="wb-config-value">${t('cfgNight')}</span>
        </div></div>
        <div class="wb-config-row"><label>${t('cfgOpacity')}</label><div class="wb-config-swatches">
          <input type="range" data-cfg="opacity" min="0.55" max="1" step="0.05" aria-label="${t('cfgOpacity')}">
          <span class="wb-config-value" data-cfg-opacity-value></span>
        </div></div>
      </div>
      <div class="wb-config-group"><h3>${t('cfgBehavior')}</h3>
        <div class="wb-config-checks">
          <label><input type="checkbox" data-cfg="locked"> ${t('cfgLocked')}</label>
          <label><input type="checkbox" data-cfg="lockedSize"> ${t('cfgLockedSize')}</label>
        </div>
        <p class="wb-config-note">${t('cfgNote')}</p>
      </div>
    </div>
    <div class="wb-config-foot">
      <button type="button" class="wb-layout-btn is-ghost" data-cfg-reset>${t('cfgReset')}</button>
      <span class="spacer"></span>
      <button type="button" class="wb-layout-btn" data-cfg-cancel>${t('cfgCancel')}</button>
      <button type="button" class="wb-layout-btn is-primary" data-cfg-save>${t('cfgSave')}</button>
    </div>`;
  const variantsBox = dialog.querySelector('[data-cfg-variants]');
  for (const value of ['solid', 'soft', 'glass', 'outline']) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.variantOption = value;
    button.textContent = t(`shell${value[0].toUpperCase()}${value.slice(1)}`);
    variantsBox.append(button);
  }
  const fields = {
    label: dialog.querySelector('[data-cfg="label"]'),
    accent: dialog.querySelector('[data-cfg="accent"]'),
    background: dialog.querySelector('[data-cfg="background"]'),
    backgroundNight: dialog.querySelector('[data-cfg="backgroundNight"]'),
    radius: dialog.querySelector('[data-cfg="radius"]'),
    opacity: dialog.querySelector('[data-cfg="opacity"]'),
    locked: dialog.querySelector('[data-cfg="locked"]'),
    lockedSize: dialog.querySelector('[data-cfg="lockedSize"]')
  };
  const radiusValue = dialog.querySelector('[data-cfg-radius-value]');
  const opacityValue = dialog.querySelector('[data-cfg-opacity-value]');
  function syncControls() {
    fields.label.value = current.label || '';
    fields.accent.value = current.accent || MODULE_CONFIG_DEFAULTS.accent;
    fields.background.value = current.background || MODULE_CONFIG_DEFAULTS.background;
    fields.backgroundNight.value = current.backgroundNight || '#262220';
    fields.radius.value = current.radius ?? MODULE_CONFIG_DEFAULTS.radius;
    fields.opacity.value = current.opacity ?? MODULE_CONFIG_DEFAULTS.opacity;
    fields.locked.checked = current.locked === true;
    fields.lockedSize.checked = current.lockedSize === true;
    for (const button of variantsBox.children) button.classList.toggle('selected', (current.variant || 'solid') === button.dataset.variantOption);
    radiusValue.textContent = `${current.radius ?? MODULE_CONFIG_DEFAULTS.radius}px`;
    opacityValue.textContent = `${Math.round((current.opacity ?? 1) * 100)}%`;
  }
  function emit() { onApply?.(normalizeModuleConfig(current)); }
  function readControl(name) {
    if (name === 'label') current.label = fields.label.value.trim();
    else if (name === 'radius') current.radius = Math.max(0, Math.min(40, Number(fields.radius.value) || 0));
    else if (name === 'opacity') current.opacity = Number(fields.opacity.value);
    else if (name === 'locked') current.locked = fields.locked.checked;
    else if (name === 'lockedSize') current.lockedSize = fields.lockedSize.checked;
    else current[name] = fields[name].value;
  }
  dialog.addEventListener('input', event => {
    const name = event.target.dataset?.cfg;
    if (!name) return;
    readControl(name);
    syncControls();
    emit();
  });
  variantsBox.addEventListener('click', event => {
    const button = event.target.closest('[data-variant-option]');
    if (!button) return;
    current.variant = button.dataset.variantOption;
    syncControls();
    emit();
  });
  dialog.querySelector('[data-cfg-reset]').addEventListener('click', () => {
    for (const key of Object.keys(current)) delete current[key];
    syncControls();
    emit();
  });
  const close = () => { dialog.close(); };
  dialog.querySelector('[data-cfg-close]').addEventListener('click', close);
  dialog.querySelector('[data-cfg-cancel]').addEventListener('click', close);
  let committed = false;
  dialog.querySelector('[data-cfg-save]').addEventListener('click', () => {
    const saved = normalizeModuleConfig(current);
    committed = true;
    dialog.close();
    onSave?.(saved);
  });
  dialog.addEventListener('close', () => {
    // The close event fires asynchronously; without this guard it would
    // roll the just-saved config back to the original value.
    if (!committed) onApply?.(original);
    dialog.remove();
  });
  dialog.addEventListener('cancel', event => { event.preventDefault(); close(); });
  syncControls();
  (anchor || document.body).append(dialog);
  dialog.showModal();
  return dialog;
}

const layoutCaches = new Map();
const saveQueues = new Map();
const saveSequences = new Map();

function cloneLayout(layout) {
  return JSON.parse(JSON.stringify(layout));
}

function normalizeDesktopLayout(value, keys, minWidths) {
  const sourceWidgets = value?.widgets;
  if (!sourceWidgets || typeof sourceWidgets !== 'object' || Array.isArray(sourceWidgets) ||
      keys.some(key => !sourceWidgets[key]) || Object.keys(sourceWidgets).length !== keys.length) return null;
  const widgets = {};
  for (const key of keys) {
    const source = sourceWidgets[key];
    if (!source || ['x', 'y', 'w', 'h'].some(field => !Number.isInteger(source[field]))) return null;
    const {x, y, w, h} = source;
    if (x < 1 || x + w > 13 || y < 1 || y > 150 || w < (minWidths[key] || 1) || w > 12 ||
        h < 3 || h > 40 || y + h > 181) return null;
    widgets[key] = {x, y, w, h, config: normalizeModuleConfig(source.config)};
  }
  const values = Object.values(widgets);
  for (let i = 0; i < values.length; i++) {
    for (let j = i + 1; j < values.length; j++) {
      const a = values[i], b = values[j];
      if (a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h) return null;
    }
  }
  return {widgets};
}

function normalizeMobileLayout(value, keys) {
  const source = value?.widgets;
  if (!source || typeof source !== 'object' || Array.isArray(source) ||
      keys.some(key => !source[key]) || Object.keys(source).length !== keys.length) return null;
  const widgets = {};
  const orders = new Set();
  for (const key of keys) {
    const item = source[key];
    if (!item || !Number.isInteger(item.order) || item.order < 1 || item.order > keys.length ||
        (item.height !== null && (!Number.isInteger(item.height) || item.height < 120 || item.height > 1600)) ||
        orders.has(item.order)) return null;
    orders.add(item.order);
    widgets[key] = {order: item.order, height: item.height, config: normalizeModuleConfig(item.config)};
  }
  return {widgets};
}

// 手机端曾经发布过的默认顺序；停在旧默认的布局会升级到新默认（待办优先），
// 用户自己拖过的顺序则原样保留。
const LEGACY_MOBILE_ORDER = {'ai-search': 1, tasks: 2, plans: 3, openlist: 4};

function isLegacyMobileOrder(mobile) {
  const widgets = mobile?.widgets;
  if (!widgets) return false;
  return Object.entries(LEGACY_MOBILE_ORDER).every(([key, order]) => widgets[key]?.order === order);
}

function normalizeLayout(value, keys, minWidths, defaults) {
  if (!value || typeof value !== 'object') return null;
  if (value.version === 1 && value.widgets) {
    const desktop = normalizeDesktopLayout(value, keys, minWidths);
    return desktop ? {version: 2, desktop, mobile: cloneLayout(defaults.mobile)} : null;
  }
  if (value.version !== 2 || !value.desktop || !value.mobile) return null;
  const desktop = normalizeDesktopLayout(value.desktop, keys, minWidths);
  const mobile = normalizeMobileLayout(value.mobile, keys);
  if (!desktop || !mobile) return null;
  // Desktop config is the source of truth; mirror it onto mobile widgets so
  // both profiles render identically even if a client only sent one side.
  for (const key of Object.keys(mobile.widgets)) {
    const mobileConfig = mobile.widgets[key].config || {};
    const desktopConfig = desktop.widgets[key]?.config || {};
    if (!Object.keys(mobileConfig).length && Object.keys(desktopConfig).length) {
      mobile.widgets[key].config = cloneLayout(desktopConfig);
    }
  }
  return isLegacyMobileOrder(mobile)
    ? {version: 2, desktop, mobile: cloneLayout(defaults.mobile)}
    : {version: 2, desktop, mobile};
}

function layoutPositionIsFree(layout, key, candidate) {
  return Object.entries(layout.widgets).every(([otherKey, other]) => otherKey === key ||
    !(candidate.x < other.x + other.w && other.x < candidate.x + candidate.w &&
      candidate.y < other.y + other.h && other.y < candidate.y + candidate.h));
}

function nearestFreePosition(layout, key, targetX, targetY) {
  const widget = layout.widgets[key];
  targetX = Math.max(1, Math.min(13 - widget.w, targetX));
  targetY = Math.max(1, Math.min(150, targetY));
  let best = null, bestScore = Infinity;
  for (let y = 1; y <= 150; y++) {
    const rowScore = Math.abs(y - targetY);
    if (rowScore > bestScore) continue;
    for (let x = 1; x <= 13 - widget.w; x++) {
      const score = rowScore + Math.abs(x - targetX);
      if (score >= bestScore) continue;
      const candidate = {...widget, x, y};
      if (layoutPositionIsFree(layout, key, candidate)) {
        best = candidate;
        bestScore = score;
      }
    }
  }
  return best;
}

export function mountFlexibleLayout({
  moduleRoot, heading, cards, context, moduleId, endpoint, defaults, minWidths = {}, classPrefix = 'module'
}) {
  const keys = cards.map(card => card.key);
  if (!moduleRoot || !heading || !cards.length || !context || !moduleId || !endpoint || !defaults ||
      new Set(keys).size !== keys.length || cards.some(card => !card.element)) return () => {};
  const fallbackLayout = normalizeLayout(defaults, keys, minWidths, defaults);
  if (!fallbackLayout) throw new TypeError(`Invalid default layout for ${moduleId}`);
  const cacheKey = String(moduleId);
  const layoutCopy = DEFAULT_COPY[context.locale] || DEFAULT_COPY['zh-CN'];
  let layoutProfiles = normalizeLayout(layoutCaches.get(cacheKey), keys, minWidths, fallbackLayout) || cloneLayout(fallbackLayout);
  let mobileProfile = window.matchMedia('(max-width: 760px)').matches;
  let layout = cloneLayout(layoutProfiles[mobileProfile ? 'mobile' : 'desktop']);
  let layoutReady = Boolean(normalizeLayout(layoutCaches.get(cacheKey), keys, minWidths, fallbackLayout));
  let editing = false;
  let disposed = false;
  let endLayoutPointer = null;
  const tiles = {};

  const toolbar = document.createElement('div');
  toolbar.className = `workbench-layout-toolbar wb-layout-bar ${classPrefix}-layout-toolbar`;
  toolbar.innerHTML = `<span class="wb-layout-scope ${classPrefix}-layout-profile" data-layout-profile>${context.escape(layoutCopy[mobileProfile ? 'mobile' : 'desktop'])}</span><button type="button" class="wb-layout-btn is-primary workbench-layout-toggle ${classPrefix}-layout-toggle" data-layout-action="toggle" aria-pressed="false"${layoutReady ? '' : ' disabled'}>${context.escape(layoutCopy.edit)}</button><button type="button" class="wb-layout-btn" data-layout-action="undo" disabled>${context.escape(layoutCopy.undo)}</button><button type="button" class="wb-layout-btn" data-layout-action="redo" disabled>${context.escape(layoutCopy.redo)}</button><button type="button" class="wb-layout-btn is-ghost workbench-layout-reset ${classPrefix}-layout-reset" data-layout-action="reset" hidden>${context.escape(layoutCopy.reset)}</button><span class="wb-layout-status ${classPrefix}-layout-status" data-layout-status role="status" aria-live="polite"></span>`;
  const grid = document.createElement('div');
  grid.className = `workbench-layout-grid ${classPrefix}-layout-grid`;
  heading.after(toolbar, grid);
  const originalParents = new Set(cards.map(({element}) => element.parentElement).filter(Boolean));
  moduleRoot.classList.add('wb-layout-host');

  function addHandle(tile, card, key, isResize) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = `workbench-widget-${isResize ? 'resize' : 'drag'} ${classPrefix}-widget-${isResize ? 'resize' : 'drag'}`;
    button.dataset[isResize ? 'layoutResize' : 'layoutDrag'] = key;
    button.setAttribute('aria-label', context.escape(isResize ? layoutCopy.resize : layoutCopy.move));
    button.title = context.escape(isResize ? layoutCopy.resize : layoutCopy.move);
    if (isResize) button.innerHTML = '<span aria-hidden="true"></span>';
    else button.textContent = '⠿';
    const target = card.querySelector('.section-heading, .learner-shortcuts-heading, .learner-materials-heading, .identity-side-card h3');
    if (isResize) tile.append(button);
    else if (target) target.prepend(button);
    else tile.append(button);
  }

  for (const {key, element, editable = true} of cards) {
    const tile = document.createElement('div');
    tile.className = `workbench-layout-item ${classPrefix}-layout-item`;
    tile.setAttribute('data-layout-widget', key);
    tile.setAttribute(`data-${classPrefix}-widget`, key);
    tile.append(element);
    if (editable) {
      tile.classList.add('is-layout-editable');
      addHandle(tile, element, key, false);
      addHandle(tile, element, key, true);
    }
    const configButton = document.createElement('button');
    configButton.type = 'button';
    configButton.className = `workbench-widget-config ${classPrefix}-widget-config`;
    configButton.dataset.layoutConfig = key;
    configButton.setAttribute('aria-label', layoutCopy.cfgOpen);
    configButton.title = layoutCopy.cfgOpen;
    configButton.textContent = '⚙';
    const configTarget = element.querySelector('.section-heading, .learner-shortcuts-heading, .learner-materials-heading, .identity-side-card h3, .toolbox-section-heading');
    if (configTarget) configTarget.append(configButton);
    else tile.append(configButton);
    tiles[key] = tile;
    grid.append(tile);
  }
  // Absolute drop preview: shows exactly where the widget will land, and flags
  // when the requested slot was taken so nearestFreePosition() moved it.
  const ghost = document.createElement('div');
  ghost.className = 'layout-drop-ghost';
  ghost.setAttribute('aria-hidden', 'true');
  ghost.innerHTML = '<span class="layout-drop-ghost-note"></span>';
  grid.append(ghost);
  for (const parent of originalParents) {
    if (parent !== heading && !parent.children.length && !parent.textContent.trim()) parent.remove();
  }
  const toggleButton = toolbar.querySelector('[data-layout-action="toggle"]');
  const resetButton = toolbar.querySelector('[data-layout-action="reset"]');
  const layoutStatus = toolbar.querySelector('[data-layout-status]');
  const profileLabel = toolbar.querySelector('[data-layout-profile]');

  function applyLayout({syncOrder = true} = {}) {
    for (const [key, geometry] of Object.entries(layout.widgets)) {
      const tile = tiles[key];
      applyModuleConfigStyles(tile, geometry.config);
      if (mobileProfile) {
        tile.style.gridColumn = '';
        tile.style.gridRow = '';
        tile.style.order = String(geometry.order);
        tile.style.height = geometry.height === null ? '' : `${geometry.height}px`;
        tile.classList.toggle('has-fixed-layout-height', geometry.height !== null);
      } else {
        tile.style.gridColumn = `${geometry.x} / span ${geometry.w}`;
        tile.style.gridRow = `${geometry.y} / span ${geometry.h}`;
        tile.style.order = '';
        tile.style.height = '';
        tile.classList.remove('has-fixed-layout-height');
      }
    }
    // Keep the captured pointer's ancestors in place until a gesture ends.
    if (syncOrder) {
      const orderedKeys = Object.keys(tiles).sort((a, b) => mobileProfile
        ? layout.widgets[a].order - layout.widgets[b].order
        : layout.widgets[a].y - layout.widgets[b].y || layout.widgets[a].x - layout.widgets[b].x);
      orderedKeys.forEach((key, index) => {
        if (grid.children[index] !== tiles[key]) grid.insertBefore(tiles[key], grid.children[index] || null);
      });
    }
  }

  function gridPitch() {
    const styles = getComputedStyle(grid);
    const columnGap = parseFloat(styles.columnGap) || 12;
    const rowGap = parseFloat(styles.rowGap) || 12;
    return {
      columnGap, rowGap,
      columnPitch: (grid.clientWidth - columnGap * 11) / 12 + columnGap,
      rowPitch: (parseFloat(styles.gridAutoRows) || 32) + rowGap
    };
  }
  function showGhost(geometry, displaced) {
    if (mobileProfile || !geometry) return;
    const {columnGap, rowGap, columnPitch, rowPitch} = gridPitch();
    ghost.style.left = `${(geometry.x - 1) * columnPitch}px`;
    ghost.style.top = `${(geometry.y - 1) * rowPitch}px`;
    ghost.style.width = `${Math.max(0, geometry.w * columnPitch - columnGap)}px`;
    ghost.style.height = `${Math.max(0, geometry.h * rowPitch - rowGap)}px`;
    ghost.classList.toggle('is-displaced', Boolean(displaced));
    ghost.querySelector('.layout-drop-ghost-note').textContent = displaced ? layoutCopy.displaced : '';
    ghost.classList.add('is-active');
  }
  function hideGhost() {
    ghost.classList.remove('is-active', 'is-displaced');
  }

  let layoutHistory = [];
  let layoutHistoryIndex = -1;
  function updateHistoryButtons() {
    const undo = toolbar.querySelector('[data-layout-action="undo"]');
    const redo = toolbar.querySelector('[data-layout-action="redo"]');
    if (undo) undo.disabled = !layoutReady || layoutHistoryIndex <= 0;
    if (redo) redo.disabled = !layoutReady || layoutHistoryIndex < 0 || layoutHistoryIndex >= layoutHistory.length - 1;
  }
  function rememberLayout() {
    layoutHistory = layoutHistory.slice(0, layoutHistoryIndex + 1);
    layoutHistory.push(cloneLayout(layout));
    if (layoutHistory.length > 30) layoutHistory.shift();
    layoutHistoryIndex = layoutHistory.length - 1;
    updateHistoryButtons();
  }
  function setWidgetConfig(key, config) {
    const normalized = normalizeModuleConfig(config);
    for (const profile of ['desktop', 'mobile']) {
      if (layoutProfiles[profile]?.widgets?.[key]) layoutProfiles[profile].widgets[key].config = cloneLayout(normalized);
    }
    if (layout.widgets[key]) layout.widgets[key].config = cloneLayout(normalized);
    applyLayout();
  }

  function persistLayout(record = true) {
    layoutProfiles[mobileProfile ? 'mobile' : 'desktop'] = cloneLayout(layout);
    if (record) rememberLayout();
    const snapshot = cloneLayout(layoutProfiles);
    layoutCaches.set(cacheKey, snapshot);
    const sequence = (saveSequences.get(cacheKey) || 0) + 1;
    saveSequences.set(cacheKey, sequence);
    layoutStatus.textContent = layoutCopy.saving;
    const previous = saveQueues.get(cacheKey) || Promise.resolve();
    const next = previous.catch(() => {}).then(() => context.api(endpoint, 'PUT', {layout: snapshot}));
    saveQueues.set(cacheKey, next);
    next.then(() => {
      if (!disposed && sequence === saveSequences.get(cacheKey)) layoutStatus.textContent = layoutCopy.saved;
    }).catch(() => {
      if (!disposed && sequence === saveSequences.get(cacheKey)) layoutStatus.textContent = layoutCopy.saveError;
    });
  }

  function setEditing(value) {
    if (!value) endLayoutPointer?.();
    editing = Boolean(value);
    moduleRoot.classList.toggle('is-editing-layout', editing);
    toggleButton.textContent = context.escape(editing ? layoutCopy.done : layoutCopy.edit);
    toggleButton.setAttribute('aria-pressed', String(editing));
    resetButton.hidden = !editing;
  }

  const onToolbarClick = event => {
    const button = event.target.closest('[data-layout-action]');
    if (!button || !layoutReady) return;
    if (button.dataset.layoutAction === 'toggle') setEditing(!editing);
    else if (button.dataset.layoutAction === 'undo') {
      if (layoutHistoryIndex > 0) {
        layoutHistoryIndex--;
        layout = cloneLayout(layoutHistory[layoutHistoryIndex]);
        layoutProfiles[mobileProfile ? 'mobile' : 'desktop'] = cloneLayout(layout);
        applyLayout();
        persistLayout(false);
        updateHistoryButtons();
      }
    }
    else if (button.dataset.layoutAction === 'redo') {
      if (layoutHistoryIndex < layoutHistory.length - 1) {
        layoutHistoryIndex++;
        layout = cloneLayout(layoutHistory[layoutHistoryIndex]);
        layoutProfiles[mobileProfile ? 'mobile' : 'desktop'] = cloneLayout(layout);
        applyLayout();
        persistLayout(false);
        updateHistoryButtons();
      }
    }
    else if (button.dataset.layoutAction === 'reset') {
      layout = cloneLayout(layoutProfiles[mobileProfile ? 'mobile' : 'desktop']);
      const initialDefaults = cloneLayout(fallbackLayout[mobileProfile ? 'mobile' : 'desktop']);
      layout = initialDefaults;
      applyLayout();
      persistLayout();
    }
  };
  toolbar.addEventListener('click', onToolbarClick);

  function startMobileLayoutPointer(event, handle, key, isResize) {
    const initial = cloneLayout(layout);
    const start = initial.widgets[key];
    const pointerId = event.pointerId;
    const startY = event.clientY;
    const tile = tiles[key];
    const startRect = tile.getBoundingClientRect();
    const pointerOffsetY = startY - startRect.top;
    const initialOrder = keys.slice().sort((a, b) => initial.widgets[a].order - initial.widgets[b].order);
    const initialCenters = Object.fromEntries(initialOrder.filter(otherKey => otherKey !== key).map(otherKey => {
      const rect = tiles[otherKey].getBoundingClientRect();
      return [otherKey, rect.top + rect.height / 2];
    }));
    const startHeight = start.height ?? Math.round(startRect.height);
    const before = JSON.stringify(layout);
    tile.classList.add('is-pointer-active');
    let finished = false;

    const onMove = moveEvent => {
      if (moveEvent.pointerId !== pointerId) return;
      const deltaY = moveEvent.clientY - startY;
      if (isResize) {
        const candidate = Math.max(120, Math.min(1600, startHeight + deltaY));
        layout = cloneLayout(initial);
        layout.widgets[key].height = candidate;
        applyLayout({syncOrder: false});
      } else {
        const draggedCenter = moveEvent.clientY - pointerOffsetY + startRect.height / 2;
        const others = initialOrder.filter(otherKey => otherKey !== key);
        const insertionIndex = others.filter(otherKey => draggedCenter > initialCenters[otherKey]).length;
        const nextOrder = others.slice();
        nextOrder.splice(insertionIndex, 0, key);
        layout = cloneLayout(initial);
        nextOrder.forEach((widgetKey, index) => { layout.widgets[widgetKey].order = index + 1; });
        applyLayout({syncOrder: false});
        tile.style.transform = 'none';
        const reorderedTop = tile.getBoundingClientRect().top;
        const draggedTop = moveEvent.clientY - pointerOffsetY;
        tile.style.transform = `translateY(${draggedTop - reorderedTop}px)`;
      }
    };
    const finish = endEvent => {
      if (finished || (endEvent?.pointerId !== undefined && endEvent.pointerId !== pointerId)) return;
      finished = true;
      endLayoutPointer = null;
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', finish, true);
      document.removeEventListener('pointercancel', finish, true);
      handle.removeEventListener('lostpointercapture', finish);
      window.removeEventListener('blur', finish);
      tile.classList.remove('is-pointer-active');
      tile.style.transform = '';
      try { if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId); } catch (_) {}
      if (!disposed) {
        applyLayout();
        if (JSON.stringify(layout) !== before) persistLayout();
      }
    };
    endLayoutPointer = finish;
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', finish, true);
    document.addEventListener('pointercancel', finish, true);
    handle.addEventListener('lostpointercapture', finish);
    window.addEventListener('blur', finish);
    try { handle.setPointerCapture(pointerId); } catch (_) {}
  }

  function startLayoutPointer(event) {
    const handle = event.target.closest('[data-layout-drag], [data-layout-resize]');
    if (!handle || !editing || !layoutReady || endLayoutPointer || event.button !== 0) return;
    const key = handle.dataset.layoutDrag || handle.dataset.layoutResize;
    if (!layout.widgets[key]) return;
    event.preventDefault();
    event.stopPropagation();
    const isResize = handle.hasAttribute('data-layout-resize');
    const gestureConfig = layout.widgets[key]?.config || {};
    if (isResize ? gestureConfig.lockedSize : gestureConfig.locked) return;
    if (mobileProfile) {
      startMobileLayoutPointer(event, handle, key, isResize);
      return;
    }
    const initial = cloneLayout(layout);
    const start = initial.widgets[key];
    const styles = getComputedStyle(grid);
    const columnGap = parseFloat(styles.columnGap) || 12;
    const rowGap = parseFloat(styles.rowGap) || 12;
    const columnPitch = (grid.clientWidth - columnGap * 11) / 12 + columnGap;
    const rowPitch = (parseFloat(styles.gridAutoRows) || 32) + rowGap;
    const pointerId = event.pointerId;
    const startX = event.clientX, startY = event.clientY;
    const before = JSON.stringify(layout);
    const tile = tiles[key];
    tile.classList.add('is-pointer-active');
    let finished = false;

    const onMove = moveEvent => {
      if (moveEvent.pointerId !== pointerId) return;
      const dx = Math.round((moveEvent.clientX - startX) / columnPitch);
      const dy = Math.round((moveEvent.clientY - startY) / rowPitch);
      if (isResize) {
        const candidate = {...start,
          w: Math.max(minWidths[key] || 1, Math.min(13 - start.x, start.w + dx)),
          h: Math.max(3, Math.min(40, 181 - start.y, start.h + dy))};
        if (layoutPositionIsFree(initial, key, candidate)) {
          layout = cloneLayout(initial);
          layout.widgets[key] = candidate;
          applyLayout({syncOrder: false});
        }
      } else {
        const candidate = nearestFreePosition(initial, key, start.x + dx, start.y + dy);
        if (candidate) {
          layout = cloneLayout(initial);
          layout.widgets[key] = candidate;
          applyLayout({syncOrder: false});
          const wantedX = Math.max(1, Math.min(13 - start.w, start.x + dx));
          const wantedY = Math.max(1, Math.min(150, start.y + dy));
          showGhost(candidate, candidate.x !== wantedX || candidate.y !== wantedY);
        }
      }
    };
    const finish = endEvent => {
      if (finished || (endEvent?.pointerId !== undefined && endEvent.pointerId !== pointerId)) return;
      finished = true;
      endLayoutPointer = null;
      document.removeEventListener('pointermove', onMove, true);
      document.removeEventListener('pointerup', finish, true);
      document.removeEventListener('pointercancel', finish, true);
      handle.removeEventListener('lostpointercapture', finish);
      window.removeEventListener('blur', finish);
      tile.classList.remove('is-pointer-active');
      hideGhost();
      try { if (handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId); } catch (_) {}
      if (!disposed) {
        applyLayout();
        if (JSON.stringify(layout) !== before) persistLayout();
      }
    };
    endLayoutPointer = finish;
    document.addEventListener('pointermove', onMove, true);
    document.addEventListener('pointerup', finish, true);
    document.addEventListener('pointercancel', finish, true);
    handle.addEventListener('lostpointercapture', finish);
    window.addEventListener('blur', finish);
    try { handle.setPointerCapture(pointerId); } catch (_) {}
  }
  const onConfigClick = event => {
    const button = event.target.closest('[data-layout-config]');
    if (!button || !editing || !layoutReady) return;
    const key = button.dataset.layoutConfig;
    if (!layout.widgets[key]) return;
    event.preventDefault();
    event.stopPropagation();
    openModuleConfigDialog({
      config: layout.widgets[key].config,
      copy: layoutCopy,
      anchor: moduleRoot,
      onApply: preview => setWidgetConfig(key, preview),
      onSave: saved => { setWidgetConfig(key, saved); persistLayout(); }
    });
  };
  grid.addEventListener('click', onConfigClick);
  grid.addEventListener('pointerdown', startLayoutPointer);

  const onLayoutKeydown = event => {
    const handle = event.target.closest('[data-layout-drag], [data-layout-resize]');
    if (!handle || !editing || !layoutReady || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const key = handle.dataset.layoutDrag || handle.dataset.layoutResize;
    if (!layout.widgets[key]) return;
    const keyConfig = layout.widgets[key].config || {};
    if (handle.hasAttribute('data-layout-resize') ? keyConfig.lockedSize : keyConfig.locked) return;
    if (mobileProfile) {
      const order = keys.slice().sort((a, b) => layout.widgets[a].order - layout.widgets[b].order);
      const currentIndex = order.indexOf(key);
      const amount = event.shiftKey ? 2 : 1;
      if (handle.hasAttribute('data-layout-resize')) {
        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        const tileHeight = layout.widgets[key].height ?? Math.round(tiles[key].getBoundingClientRect().height);
        layout.widgets[key].height = Math.max(120, Math.min(1600, tileHeight + (event.key === 'ArrowDown' ? 32 : -32) * amount));
      } else {
        if (!['ArrowUp', 'ArrowDown'].includes(event.key)) return;
        const targetIndex = Math.max(0, Math.min(order.length - 1, currentIndex + (event.key === 'ArrowDown' ? amount : -amount)));
        order.splice(currentIndex, 1);
        order.splice(targetIndex, 0, key);
        order.forEach((widgetKey, index) => { layout.widgets[widgetKey].order = index + 1; });
      }
      event.preventDefault();
      applyLayout();
      persistLayout();
      return;
    }
    const start = layout.widgets[key];
    const amount = event.shiftKey ? 3 : 1;
    let candidate = {...start};
    if (handle.hasAttribute('data-layout-resize')) {
      if (event.key === 'ArrowRight') candidate.w += amount;
      if (event.key === 'ArrowLeft') candidate.w -= amount;
      if (event.key === 'ArrowDown') candidate.h += amount;
      if (event.key === 'ArrowUp') candidate.h -= amount;
      candidate.w = Math.max(minWidths[key] || 1, Math.min(13 - candidate.x, candidate.w));
      candidate.h = Math.max(3, Math.min(Math.min(40, 181 - candidate.y), candidate.h));
      if (!layoutPositionIsFree(layout, key, candidate)) { layoutStatus.textContent = layoutCopy.displaced; return; }
      if (candidate.w === start.w && candidate.h === start.h) { layoutStatus.textContent = layoutCopy.displaced; return; }
    } else {
      if (event.key === 'ArrowLeft') candidate.x -= amount;
      if (event.key === 'ArrowRight') candidate.x += amount;
      if (event.key === 'ArrowUp') candidate.y -= amount;
      if (event.key === 'ArrowDown') candidate.y += amount;
      candidate = nearestFreePosition(layout, key, candidate.x, candidate.y);
      // nearestFreePosition falls back to the current slot when everything
      // nearby is taken, so "no movement" means the target was occupied.
      if (!candidate || (candidate.x === start.x && candidate.y === start.y)) {
        layoutStatus.textContent = layoutCopy.displaced;
        return;
      }
    }
    event.preventDefault();
    layout.widgets[key] = candidate;
    applyLayout();
    persistLayout();
  };
  grid.addEventListener('keydown', onLayoutKeydown);

  applyLayout();
  if (layoutReady) { layoutHistory = [cloneLayout(layout)]; layoutHistoryIndex = 0; updateHistoryButtons(); }
  if (!layoutReady) {
    context.api(endpoint).then(result => {
      if (disposed) return;
      layoutProfiles = normalizeLayout(result?.layout, keys, minWidths, fallbackLayout) || cloneLayout(fallbackLayout);
      layoutCaches.set(cacheKey, cloneLayout(layoutProfiles));
      layout = cloneLayout(layoutProfiles[mobileProfile ? 'mobile' : 'desktop']);
    }).catch(() => {
      layoutProfiles = normalizeLayout(layoutCaches.get(cacheKey), keys, minWidths, fallbackLayout) || cloneLayout(fallbackLayout);
      layoutCaches.set(cacheKey, cloneLayout(layoutProfiles));
      layout = cloneLayout(layoutProfiles[mobileProfile ? 'mobile' : 'desktop']);
    }).finally(() => {
      if (disposed) return;
      layoutReady = true;
      toggleButton.disabled = false;
      layoutHistory = [cloneLayout(layout)];
      layoutHistoryIndex = 0;
      updateHistoryButtons();
      applyLayout();
    });
  }

  const onThemeApplied = () => applyLayout();
  window.addEventListener('wb-theme-applied', onThemeApplied);
  const layoutMedia = window.matchMedia('(max-width: 760px)');
  const onLayoutMediaChange = () => {
    const nextMobileProfile = layoutMedia.matches;
    if (nextMobileProfile === mobileProfile) return;
    endLayoutPointer?.();
    setEditing(false);
    mobileProfile = nextMobileProfile;
    profileLabel.textContent = context.escape(layoutCopy[mobileProfile ? 'mobile' : 'desktop']);
    layoutStatus.textContent = '';
    layout = cloneLayout(layoutProfiles[mobileProfile ? 'mobile' : 'desktop']);
    applyLayout();
  };
  layoutMedia.addEventListener?.('change', onLayoutMediaChange);
  if (!layoutMedia.addEventListener) layoutMedia.addListener(onLayoutMediaChange);

  return () => {
    disposed = true;
    endLayoutPointer?.();
    moduleRoot.classList.remove('is-editing-layout');
    moduleRoot.classList.remove('wb-layout-host');
    moduleRoot.querySelectorAll('.wb-config-dialog').forEach(dialog => dialog.remove());
    grid.removeEventListener('click', onConfigClick);
    grid.removeEventListener('pointerdown', startLayoutPointer);
    grid.removeEventListener('keydown', onLayoutKeydown);
    toolbar.removeEventListener('click', onToolbarClick);
    window.removeEventListener('wb-theme-applied', onThemeApplied);
    layoutMedia.removeEventListener?.('change', onLayoutMediaChange);
    if (!layoutMedia.removeEventListener) layoutMedia.removeListener(onLayoutMediaChange);
  };
}
