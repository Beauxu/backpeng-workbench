const DEFAULT_COPY = {
  'zh-CN': {edit: '调整布局', done: '完成', reset: '恢复默认', saving: '正在保存…', saved: '已保存', saveError: '保存失败', desktop: '电脑布局', mobile: '手机布局', move: '拖动以移动此区域', resize: '拖动以调整高度', displaced: '该位置已被占用'},
  en: {edit: 'Arrange layout', done: 'Done', reset: 'Reset', saving: 'Saving…', saved: 'Saved', saveError: 'Save failed', desktop: 'Desktop layout', mobile: 'Phone layout', move: 'Drag to move this section', resize: 'Drag to adjust height', displaced: 'That spot is taken'},
  ja: {edit: 'レイアウトを調整', done: '完了', reset: '初期配置に戻す', saving: '保存中…', saved: '保存済み', saveError: '保存できません', desktop: 'デスクトップ', mobile: 'スマートフォン', move: 'ドラッグして移動', resize: 'ドラッグして高さを調整', displaced: 'その位置は使用中です'},
  ko: {edit: '레이아웃 조정', done: '완료', reset: '기본값으로 재설정', saving: '저장 중…', saved: '저장됨', saveError: '저장 실패', desktop: '데스크톱 레이아웃', mobile: '휴대폰 레이아웃', move: '드래그하여 이동', resize: '드래그하여 높이 조절', displaced: '해당 위치가 사용 중입니다'},
  fr: {edit: 'Organiser la disposition', done: 'Terminé', reset: 'Réinitialiser', saving: 'Enregistrement…', saved: 'Enregistré', saveError: 'Échec de l’enregistrement', desktop: 'Disposition ordinateur', mobile: 'Disposition mobile', move: 'Faire glisser pour déplacer', resize: 'Faire glisser pour régler la hauteur', displaced: 'Place déjà occupée'},
  es: {edit: 'Ajustar diseño', done: 'Listo', reset: 'Restablecer', saving: 'Guardando…', saved: 'Guardado', saveError: 'No se pudo guardar', desktop: 'Diseño de escritorio', mobile: 'Diseño de móvil', move: 'Arrastra para mover esta sección', resize: 'Arrastra para ajustar la altura', displaced: 'Ese hueco está ocupado'},
  de: {edit: 'Layout anpassen', done: 'Fertig', reset: 'Zurücksetzen', saving: 'Wird gespeichert…', saved: 'Gespeichert', saveError: 'Speichern fehlgeschlagen', desktop: 'Desktop-Layout', mobile: 'Mobiles Layout', move: 'Zum Verschieben ziehen', resize: 'Zum Anpassen der Höhe ziehen', displaced: 'Platz bereits belegt'}
};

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
    widgets[key] = {x, y, w, h};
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
    widgets[key] = {order: item.order, height: item.height};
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
  toolbar.className = `workbench-layout-toolbar ${classPrefix}-layout-toolbar`;
  toolbar.innerHTML = `<span class="workbench-layout-profile ${classPrefix}-layout-profile" data-layout-profile>${context.escape(layoutCopy[mobileProfile ? 'mobile' : 'desktop'])}</span><button type="button" class="button workbench-layout-toggle ${classPrefix}-layout-toggle" data-layout-action="toggle"${layoutReady ? '' : ' disabled'}>${context.escape(layoutCopy.edit)}</button><button type="button" class="button workbench-layout-reset ${classPrefix}-layout-reset" data-layout-action="reset" hidden>${context.escape(layoutCopy.reset)}</button><span class="workbench-layout-status ${classPrefix}-layout-status" data-layout-status role="status" aria-live="polite"></span>`;
  const grid = document.createElement('div');
  grid.className = `workbench-layout-grid ${classPrefix}-layout-grid`;
  heading.after(toolbar, grid);
  const originalParents = new Set(cards.map(({element}) => element.parentElement).filter(Boolean));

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

  function persistLayout() {
    layoutProfiles[mobileProfile ? 'mobile' : 'desktop'] = cloneLayout(layout);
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
    resetButton.hidden = !editing;
  }

  const onToolbarClick = event => {
    const button = event.target.closest('[data-layout-action]');
    if (!button || !layoutReady) return;
    if (button.dataset.layoutAction === 'toggle') setEditing(!editing);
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
  grid.addEventListener('pointerdown', startLayoutPointer);

  const onLayoutKeydown = event => {
    const handle = event.target.closest('[data-layout-drag], [data-layout-resize]');
    if (!handle || !editing || !layoutReady || !['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(event.key)) return;
    const key = handle.dataset.layoutDrag || handle.dataset.layoutResize;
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
      applyLayout();
    });
  }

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
    grid.removeEventListener('pointerdown', startLayoutPointer);
    grid.removeEventListener('keydown', onLayoutKeydown);
    toolbar.removeEventListener('click', onToolbarClick);
    layoutMedia.removeEventListener?.('change', onLayoutMediaChange);
    if (!layoutMedia.removeEventListener) layoutMedia.removeListener(onLayoutMediaChange);
  };
}
