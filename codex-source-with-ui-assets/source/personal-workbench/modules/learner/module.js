import { mountCanvas as mountFlexibleLayout } from '/canvas.js';

const COPY = {
  'zh-CN': {
    title: '课程资料', intro: '浏览已挂载的百度网盘资料；视频、PDF 和文本可在工作台内打开。',
    refresh: '刷新', back: '返回上级', root: '课程资料', loading: '正在读取资料…', empty: '此文件夹暂时没有内容。',
    login: '请先登录 OpenList，再回来刷新资料。', loginAction: '打开 OpenList', retry: '重试', loadMore: '加载更多',
    folder: '文件夹', video: '视频', pdf: 'PDF', text: '文本', other: '其他文件', open: '打开', preview: '预览',
    openInList: '在 OpenList 中打开', close: '关闭预览', loadingPreview: '正在准备预览…', unsupported: '此文件类型暂不支持工作台内预览。',
    previewError: '无法在当前浏览器中播放或显示此文件，可转到 OpenList 打开。', tooLargeText: '文本超过 5 MB，已为避免加载过大内容而停止预览。',
    listError: '读取资料失败，请稍后重试。', noPreview: '此文件无法生成安全的工作台预览链接。', size: '大小', modified: '修改时间',
    count: '{count} 项', loginRequired: '需要 OpenList 登录', openFailed: '打开文件失败，请检查 OpenList 登录状态。',
    shortcutsTitle: '快捷访问', shortcutsIntro: '把常用文件和文件夹固定在这里，随时直达。', shortcutsEmpty: '还没有快捷访问；可在下方资料列表中添加。', shortcutsLoading: '正在读取快捷访问…',
    shortcutOpen: '打开', pin: '加入快捷访问', unpin: '移除快捷访问', pinError: '添加快捷访问失败，请重试。', unpinError: '移除快捷访问失败，请重试。',
    cache: '缓存更新于 {time}', cacheHint: '当前显示本地缓存；点击“刷新”可从网盘重新获取并更新缓存。'
  },
  en: {
    title: 'Course materials', intro: 'Browse the mounted Baidu Netdisk. Videos, PDFs, and text can open inside the workbench.',
    refresh: 'Refresh', back: 'Up one level', root: 'Course materials', loading: 'Loading files…', empty: 'This folder is empty.',
    login: 'Sign in to OpenList, then return and refresh.', loginAction: 'Open OpenList', retry: 'Retry', loadMore: 'Load more',
    folder: 'Folder', video: 'Video', pdf: 'PDF', text: 'Text', other: 'Other file', open: 'Open', preview: 'Preview',
    openInList: 'Open in OpenList', close: 'Close preview', loadingPreview: 'Preparing preview…', unsupported: 'This file type cannot be previewed inside the workbench.',
    previewError: 'This browser could not play or display the file. Try opening it in OpenList.', tooLargeText: 'Text file exceeds 5 MB; preview stopped to avoid loading an oversized file.',
    listError: 'Could not load files. Please try again.', noPreview: 'A safe workbench preview link could not be created.', size: 'Size', modified: 'Modified',
    count: '{count} items', loginRequired: 'OpenList sign-in required', openFailed: 'Could not open the file. Check your OpenList sign-in.',
    shortcutsTitle: 'Quick access', shortcutsIntro: 'Pin frequently used files and folders for one-tap access.', shortcutsEmpty: 'Nothing pinned yet. Add items from the list below.', shortcutsLoading: 'Loading shortcuts…',
    shortcutOpen: 'Open', pin: 'Add shortcut', unpin: 'Remove shortcut', pinError: 'Could not add this shortcut. Try again.', unpinError: 'Could not remove this shortcut. Try again.',
    cache: 'Cached {time}', cacheHint: 'Showing saved folder data. Refresh to fetch it again from the cloud drive and update the cache.'
  },
  ja: {
    title: 'コース資料', intro: 'マウント済みの Baidu Netdisk を閲覧できます。動画、PDF、テキストはワークベンチ内で開けます。',
    refresh: '更新', back: '上の階層へ', root: 'コース資料', loading: '資料を読み込み中…', empty: 'このフォルダーは空です。',
    login: 'OpenList にログインしてから、戻って更新してください。', loginAction: 'OpenList を開く', retry: '再試行', loadMore: 'さらに読み込む',
    folder: 'フォルダー', video: '動画', pdf: 'PDF', text: 'テキスト', other: 'その他のファイル', open: '開く', preview: 'プレビュー',
    openInList: 'OpenList で開く', close: 'プレビューを閉じる', loadingPreview: 'プレビューを準備中…', unsupported: 'このファイル形式はワークベンチ内でプレビューできません。',
    previewError: 'このブラウザーでは再生または表示できません。OpenList で開いてください。', tooLargeText: 'テキストが 5 MB を超えるため、読み込みを停止しました。',
    listError: '資料を読み込めませんでした。もう一度お試しください。', noPreview: '安全なプレビューリンクを作成できませんでした。', size: 'サイズ', modified: '更新日時',
    count: '{count} 件', loginRequired: 'OpenList へのログインが必要です', openFailed: 'ファイルを開けませんでした。OpenList のログインを確認してください。',
    shortcutsTitle: 'クイックアクセス', shortcutsIntro: 'よく使うファイルやフォルダーを固定して、すぐに開けます。', shortcutsEmpty: 'まだ登録されていません。下の一覧から追加できます。', shortcutsLoading: 'ショートカットを読み込み中…',
    shortcutOpen: '開く', pin: '追加', unpin: '削除', pinError: '追加できませんでした。もう一度お試しください。', unpinError: '削除できませんでした。もう一度お試しください。',
    cache: 'キャッシュ更新: {time}', cacheHint: '保存済みの一覧を表示中です。「更新」でクラウドから再取得してキャッシュを更新できます。'
  },
  ko: {
    title: '강의 자료', intro: '마운트된 Baidu Netdisk를 둘러보세요. 동영상, PDF, 텍스트는 워크벤치에서 열 수 있습니다.',
    refresh: '새로고침', back: '상위 폴더', root: '강의 자료', loading: '자료를 불러오는 중…', empty: '이 폴더는 비어 있습니다.',
    login: 'OpenList에 로그인한 다음 돌아와 새로고침하세요.', loginAction: 'OpenList 열기', retry: '다시 시도', loadMore: '더 불러오기',
    folder: '폴더', video: '동영상', pdf: 'PDF', text: '텍스트', other: '기타 파일', open: '열기', preview: '미리보기',
    openInList: 'OpenList에서 열기', close: '미리보기 닫기', loadingPreview: '미리보기 준비 중…', unsupported: '이 파일 형식은 워크벤치에서 미리 볼 수 없습니다.',
    previewError: '현재 브라우저에서 재생하거나 표시할 수 없습니다. OpenList에서 열어 보세요.', tooLargeText: '텍스트 파일이 5MB를 초과해 미리보기를 중단했습니다.',
    listError: '자료를 불러오지 못했습니다. 다시 시도해 주세요.', noPreview: '안전한 워크벤치 미리보기 링크를 만들 수 없습니다.', size: '크기', modified: '수정 시간',
    count: '{count}개', loginRequired: 'OpenList 로그인 필요', openFailed: '파일을 열 수 없습니다. OpenList 로그인을 확인하세요.',
    shortcutsTitle: '빠른 액세스', shortcutsIntro: '자주 쓰는 파일과 폴더를 고정해 바로 여세요.', shortcutsEmpty: '아직 고정한 항목이 없습니다. 아래 목록에서 추가하세요.', shortcutsLoading: '바로가기를 불러오는 중…',
    shortcutOpen: '열기', pin: '바로가기 추가', unpin: '바로가기 제거', pinError: '바로가기를 추가하지 못했습니다. 다시 시도하세요.', unpinError: '바로가기를 제거하지 못했습니다. 다시 시도하세요.',
    cache: '캐시 업데이트: {time}', cacheHint: '저장된 폴더 목록을 표시 중입니다. 새로고침하면 클라우드에서 다시 가져와 캐시를 업데이트합니다.'
  },
  fr: {
    title: 'Supports de cours', intro: 'Parcourez le Baidu Netdisk monté. Les vidéos, PDF et fichiers texte peuvent s’ouvrir dans l’espace de travail.',
    refresh: 'Actualiser', back: 'Dossier parent', root: 'Supports de cours', loading: 'Chargement des fichiers…', empty: 'Ce dossier est vide.',
    login: 'Connectez-vous à OpenList, puis revenez actualiser.', loginAction: 'Ouvrir OpenList', retry: 'Réessayer', loadMore: 'Charger plus',
    folder: 'Dossier', video: 'Vidéo', pdf: 'PDF', text: 'Texte', other: 'Autre fichier', open: 'Ouvrir', preview: 'Aperçu',
    openInList: 'Ouvrir dans OpenList', close: 'Fermer l’aperçu', loadingPreview: 'Préparation de l’aperçu…', unsupported: 'Ce type de fichier ne peut pas être prévisualisé dans l’espace de travail.',
    previewError: 'Ce navigateur ne peut pas lire ou afficher ce fichier. Essayez OpenList.', tooLargeText: 'Le fichier texte dépasse 5 Mo ; l’aperçu a été arrêté.',
    listError: 'Impossible de charger les fichiers. Réessayez.', noPreview: 'Impossible de créer un lien d’aperçu sécurisé.', size: 'Taille', modified: 'Modifié',
    count: '{count} éléments', loginRequired: 'Connexion OpenList requise', openFailed: 'Impossible d’ouvrir le fichier. Vérifiez votre connexion OpenList.',
    shortcutsTitle: 'Accès rapide', shortcutsIntro: 'Épinglez vos fichiers et dossiers fréquents pour y accéder en un geste.', shortcutsEmpty: 'Aucun élément épinglé. Ajoutez-en depuis la liste ci-dessous.', shortcutsLoading: 'Chargement des raccourcis…',
    shortcutOpen: 'Ouvrir', pin: 'Ajouter un raccourci', unpin: 'Supprimer', pinError: 'Impossible d’ajouter ce raccourci. Réessayez.', unpinError: 'Impossible de supprimer ce raccourci. Réessayez.',
    cache: 'Cache mis à jour : {time}', cacheHint: 'La liste enregistrée est affichée. Actualisez pour la récupérer à nouveau depuis le cloud et mettre à jour le cache.'
  },
  es: {
    title: 'Material del curso', intro: 'Explora el Baidu Netdisk montado. Los vídeos, PDF y textos se pueden abrir dentro del espacio de trabajo.',
    refresh: 'Actualizar', back: 'Carpeta superior', root: 'Material del curso', loading: 'Cargando archivos…', empty: 'Esta carpeta está vacía.',
    login: 'Inicia sesión en OpenList y vuelve para actualizar.', loginAction: 'Abrir OpenList', retry: 'Reintentar', loadMore: 'Cargar más',
    folder: 'Carpeta', video: 'Vídeo', pdf: 'PDF', text: 'Texto', other: 'Otro archivo', open: 'Abrir', preview: 'Vista previa',
    openInList: 'Abrir en OpenList', close: 'Cerrar vista previa', loadingPreview: 'Preparando vista previa…', unsupported: 'Este tipo de archivo no se puede previsualizar dentro del espacio de trabajo.',
    previewError: 'Este navegador no pudo reproducir ni mostrar el archivo. Prueba en OpenList.', tooLargeText: 'El texto supera los 5 MB; se detuvo la vista previa para evitar cargar un archivo grande.',
    listError: 'No se pudieron cargar los archivos. Inténtalo de nuevo.', noPreview: 'No se pudo crear un enlace seguro de vista previa.', size: 'Tamaño', modified: 'Modificado',
    count: '{count} elementos', loginRequired: 'Se requiere iniciar sesión en OpenList', openFailed: 'No se pudo abrir el archivo. Comprueba la sesión de OpenList.',
    shortcutsTitle: 'Acceso rápido', shortcutsIntro: 'Fija archivos y carpetas frecuentes para abrirlos al instante.', shortcutsEmpty: 'Aún no hay elementos fijados. Añádelos desde la lista de abajo.', shortcutsLoading: 'Cargando accesos directos…',
    shortcutOpen: 'Abrir', pin: 'Añadir acceso', unpin: 'Quitar acceso', pinError: 'No se pudo añadir el acceso. Inténtalo de nuevo.', unpinError: 'No se pudo quitar el acceso. Inténtalo de nuevo.',
    cache: 'Caché actualizada: {time}', cacheHint: 'Se muestra la lista guardada. Actualiza para volver a obtenerla de la nube y renovar la caché.'
  },
  de: {
    title: 'Kursmaterialien', intro: 'Durchsuche das eingebundene Baidu Netdisk. Videos, PDFs und Textdateien lassen sich in der Workbench öffnen.',
    refresh: 'Aktualisieren', back: 'Übergeordneter Ordner', root: 'Kursmaterialien', loading: 'Dateien werden geladen…', empty: 'Dieser Ordner ist leer.',
    login: 'Melde dich bei OpenList an und aktualisiere danach hier.', loginAction: 'OpenList öffnen', retry: 'Erneut versuchen', loadMore: 'Mehr laden',
    folder: 'Ordner', video: 'Video', pdf: 'PDF', text: 'Text', other: 'Andere Datei', open: 'Öffnen', preview: 'Vorschau',
    openInList: 'In OpenList öffnen', close: 'Vorschau schließen', loadingPreview: 'Vorschau wird vorbereitet…', unsupported: 'Dieser Dateityp kann nicht in der Workbench angezeigt werden.',
    previewError: 'Dieser Browser kann die Datei nicht abspielen oder anzeigen. Öffne sie in OpenList.', tooLargeText: 'Die Textdatei ist größer als 5 MB; die Vorschau wurde gestoppt.',
    listError: 'Dateien konnten nicht geladen werden. Bitte erneut versuchen.', noPreview: 'Es konnte kein sicherer Workbench-Vorschau-Link erstellt werden.', size: 'Größe', modified: 'Geändert',
    count: '{count} Elemente', loginRequired: 'OpenList-Anmeldung erforderlich', openFailed: 'Datei konnte nicht geöffnet werden. Prüfe deine OpenList-Anmeldung.',
    shortcutsTitle: 'Schnellzugriff', shortcutsIntro: 'Hefte häufig verwendete Dateien und Ordner an, um sie direkt zu öffnen.', shortcutsEmpty: 'Noch nichts angeheftet. Füge unten Elemente hinzu.', shortcutsLoading: 'Kurzbefehle werden geladen…',
    shortcutOpen: 'Öffnen', pin: 'Verknüpfung hinzufügen', unpin: 'Entfernen', pinError: 'Verknüpfung konnte nicht hinzugefügt werden. Bitte erneut versuchen.', unpinError: 'Verknüpfung konnte nicht entfernt werden. Bitte erneut versuchen.',
    cache: 'Cache aktualisiert: {time}', cacheHint: 'Die gespeicherte Liste wird angezeigt. Aktualisieren lädt sie erneut aus dem Cloud-Laufwerk und erneuert den Cache.'
  }
};

const MILESTONE_COPY = {
  'zh-CN': {
    milestonesTitle: '重要节点', milestonesIntro: '先确定考试目标，再核对官网与可靠来源。点击检索后，考试名称和目标场次会发送给已配置的 AI 服务；节点单独保存在当前学习者身份里。',
    askTarget: '我先问你：准备考哪一年、哪一场？', selectExisting: '已有目标', newPlan: '新建考试目标',
    examLabel: '考试 / 证书', examPlaceholder: '例如：研究生入学考试、公务员考试', sessionLabel: '目标年份 / 场次', sessionPlaceholder: '例如：2027 或 2027年12月',
    research: '搜索时间并整理节点', researching: '正在请求 AI 网页检索…', sourceUnavailable: '当前 AI 接口未返回可核验网页引用，因此没有生成日期。可配置支持网页搜索的 AI 服务，或手动添加并粘贴来源。',
    candidateIntro: '以下是带真实网页引用的 AI 草稿；请核对来源、编辑日期后，再确认加入节点表。', official: 'AI判断：目标年份已有公告（仍请核验）', estimate: '估算：依据往年来源推算，非官方日期',
    manual: '手动录入', sourceLabel: '来源', noSource: '未提供来源链接', noSourceDate: '来源未注明发布日期', fetchedAt: '检索时间', aiSummaryDisclaimer: 'AI整理摘要（不是网页原文）',
    saveCandidate: '确认保存节点', skipCandidate: '跳过', noCandidates: '目前没有可保存的检索草稿。', savedTitle: '已保存节点', noSaved: '还没有节点。可搜索来源，或手动录入并添加链接。',
    manualAdd: '手动添加节点', milestoneTitle: '节点名称', date: '日期 / 时间', datePlaceholder: 'YYYY-MM-DD、YYYY-MM 或年份', sourceUrl: '来源链接（HTTPS）', sourceTitle: '来源标题', sourceDate: '来源发布日期', evidence: '依据摘要', evidencePlaceholder: '记录公告中的相关说明；手动录入内容请标为待核验。',
    save: '保存修改', delete: '删除', complete: '标记完成', reopen: '恢复未完成', reviewed: '我已核对来源', notReviewed: '尚未核验来源', manualStatus: '手动录入 · 待核验', saved: '节点已保存。', saveError: '保存失败，请检查日期和来源链接。',
    planSaveError: '目标保存失败，请补全考试名称和目标年份 / 场次。', planLoadError: '无法读取当前身份的节点。', targetRequired: '请先选择考试目标。', status: '状态', deleteConfirm: '确定删除这个节点吗？'
  },
  en: {
    milestonesTitle: 'Important milestones', milestonesIntro: 'Set an exam target, then review official and reliable sources. When you search, the exam name and target session are sent to your configured AI service. Milestones are stored only under this learner identity.',
    askTarget: 'First, which year or session are you preparing for?', selectExisting: 'Existing target', newPlan: 'New exam target',
    examLabel: 'Exam / certification', examPlaceholder: 'For example: postgraduate entrance exam', sessionLabel: 'Target year / session', sessionPlaceholder: 'For example: 2027 or Dec 2027',
    research: 'Find dates and milestones', researching: 'Requesting AI web research…', sourceUnavailable: 'The configured AI did not return verifiable web citations, so no dates were generated. Configure an AI service with web search, or add a milestone and source manually.',
    candidateIntro: 'These are AI drafts with real provider citations. Check each source and edit dates before confirming them into your table.', official: 'AI classifies this as an announced date (verify it)', estimate: 'Estimate from prior-year sources; not official',
    manual: 'Manual', sourceLabel: 'Source', noSource: 'No source link provided', noSourceDate: 'Publication date not stated', fetchedAt: 'Retrieved', aiSummaryDisclaimer: 'AI-organized summary, not a verbatim quote',
    saveCandidate: 'Confirm and save', skipCandidate: 'Skip', noCandidates: 'No research drafts are ready to save.', savedTitle: 'Saved milestones', noSaved: 'No milestones yet. Search sources or add one with a link.',
    manualAdd: 'Add manually', milestoneTitle: 'Milestone', date: 'Date / time', datePlaceholder: 'YYYY-MM-DD, YYYY-MM, or year', sourceUrl: 'Source URL (HTTPS)', sourceTitle: 'Source title', sourceDate: 'Source publication date', evidence: 'Evidence summary', evidencePlaceholder: 'Summarize the relevant notice; manually entered information remains unverified.',
    save: 'Save changes', delete: 'Delete', complete: 'Mark complete', reopen: 'Reopen', reviewed: 'I checked the source', notReviewed: 'Source not checked', manualStatus: 'Manual entry · unverified', saved: 'Milestone saved.', saveError: 'Could not save. Check the date and source URL.',
    planSaveError: 'Could not save target. Enter an exam and target year / session.', planLoadError: 'Could not load milestones for this identity.', targetRequired: 'Choose an exam target first.', status: 'Status', deleteConfirm: 'Delete this milestone?'
  }
};

const DEFAULT_DESKTOP_LAYOUT = {
  widgets: {
    progress: {x: 1, y: 1, w: 6, h: 5},
    arrangements: {x: 7, y: 1, w: 6, h: 8},
    shortcuts: {x: 1, y: 7, w: 6, h: 7},
    materials: {x: 7, y: 11, w: 6, h: 10}
  }
};
const DEFAULT_MOBILE_LAYOUT = {
  widgets: {
    progress: {order: 1, height: null},
    arrangements: {order: 2, height: null},
    shortcuts: {order: 3, height: null},
    materials: {order: 4, height: null}
  }
};
const DEFAULT_LAYOUT = {version: 2, desktop: DEFAULT_DESKTOP_LAYOUT, mobile: DEFAULT_MOBILE_LAYOUT};
const WIDGET_MIN_WIDTH = {progress: 3, arrangements: 4, shortcuts: 3, materials: 4};

const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'webm', 'ogv', 'mov', 'mkv', 'avi', 'wmv', 'flv', 'ts', 'm2ts', 'mpg', 'mpeg', '3gp']);
const TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'json', 'log']);
const PAGE_SIZE = 100;
const OPENLIST_URL = '/openlist/@manage/settings';
const copyFor = locale => ({...COPY['en'], ...(COPY[locale] || COPY['zh-CN']), ...MILESTONE_COPY.en, ...(MILESTONE_COPY[locale] || {})});
const extensionOf = name => String(name || '').split('.').pop().toLowerCase();

function classify(item) {
  if (item?.is_dir) return {labelKey: 'folder', supported: true, kind: 'folder'};
  const ext = extensionOf(item?.name);
  if (ext === 'pdf') return {labelKey: 'pdf', supported: true, kind: 'pdf'};
  if (VIDEO_EXTENSIONS.has(ext)) return {labelKey: 'video', supported: true, kind: 'video'};
  if (TEXT_EXTENSIONS.has(ext)) return {labelKey: 'text', supported: true, kind: 'text'};
  return {labelKey: 'other', supported: false, kind: 'other'};
}

function formatSize(value, locale) {
  const size = Number(value);
  if (!Number.isFinite(size) || size < 0) return '';
  if (size < 1024) return `${size} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = size / 1024, unit = 0;
  while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit++; }
  return `${new Intl.NumberFormat(locale || 'zh-CN', {maximumFractionDigits: 1}).format(amount)} ${units[unit]}`;
}

function safeEntryName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 1024 &&
    name !== '.' && name !== '..' && !/[\\/\u0000-\u001f\u007f]/.test(name);
}

function isBaiduMountPath(path) {
  if (typeof path !== 'string' || path.length > 4096) return false;
  let decoded = path;
  for (let i = 0; i < 3; i++) {
    try {
      const next = decodeURIComponent(decoded);
      if (next === decoded) break;
      decoded = next;
    } catch (_) { return false; }
  }
  return (decoded === '/baidu' || decoded.startsWith('/baidu/')) && !decoded.includes('\\') &&
    !/[\u0000-\u001f\u007f]/.test(decoded) && !decoded.split('/').some(part => part === '.' || part === '..');
}

function buildPath(parent, name) {
  if (!isBaiduMountPath(parent) || !safeEntryName(name)) throw new Error('Invalid mounted path');
  const next = `${parent.replace(/\/$/, '')}/${name}`;
  if (!isBaiduMountPath(next) || next === '/baidu') throw new Error('Invalid mounted path');
  return next;
}

function mountLearnerMilestones(root, context) {
  const panel = root.querySelector('[data-learner-milestones]');
  if (!panel) return () => {};
  const copy = copyFor(context.locale);
  const planSelect = panel.querySelector('[data-milestone-plan]');
  const examInput = panel.querySelector('[data-milestone-exam]');
  const sessionInput = panel.querySelector('[data-milestone-session]');
  const targetForm = panel.querySelector('[data-milestone-form]');
  const statusNode = panel.querySelector('[data-milestone-status]');
  const reviewNode = panel.querySelector('[data-milestone-review]');
  const candidatesNode = panel.querySelector('[data-milestone-candidates]');
  const savedNode = panel.querySelector('[data-milestone-list]');
  let disposed = false;
  const state = {plans: [], activePlan: null, draftId: '', candidates: [], loading: false};

  function status(message, error = false) {
    statusNode.textContent = message || '';
    statusNode.classList.toggle('error', Boolean(error));
  }

  function planOptions() {
    planSelect.innerHTML = `<option value="">${context.escape(copy.newPlan)}</option>${state.plans.map(plan =>
      `<option value="${Number(plan.id)}">${context.escape(plan.exam_name)} · ${context.escape(plan.target_session)}</option>`
    ).join('')}`;
    planSelect.value = state.activePlan ? String(state.activePlan.id) : '';
  }

  function setTarget(plan) {
    state.activePlan = plan || null;
    examInput.value = plan?.exam_name || '';
    sessionInput.value = plan?.target_session || '';
    planOptions();
    renderSaved();
  }

  function sourceLink(url, title) {
    if (typeof url !== 'string' || !url.startsWith('https://')) return context.escape(copy.noSource);
    return `<a href="${context.escape(url)}" target="_blank" rel="noopener noreferrer">${context.escape(title || url)}</a>`;
  }

  function candidateHtml(candidate, index) {
    const dateKind = candidate.date_kind === 'estimate' ? 'estimate' : 'official';
    const fetched = candidate.fetched_at ? new Date(candidate.fetched_at).toLocaleString(context.locale || 'zh-CN') : '';
    return `<article class="learner-milestone-candidate" data-candidate-index="${index}">
      <div class="learner-milestone-candidate-head"><strong>${context.escape(copy[dateKind])}</strong><button class="button" type="button" data-milestone-action="skip-candidate">${context.escape(copy.skipCandidate)}</button></div>
      <label class="learner-milestone-field"><span>${context.escape(copy.milestoneTitle)}</span><input class="text-input" data-candidate-title maxlength="160" value="${context.escape(candidate.title || '')}"></label>
      <div class="learner-milestone-edit-grid"><label class="learner-milestone-field"><span>${context.escape(copy.date)}</span><input class="text-input" data-candidate-date maxlength="10" value="${context.escape(candidate.date || '')}" placeholder="${context.escape(copy.datePlaceholder)}"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.status)}</span><select class="select-input" data-candidate-kind><option value="official"${dateKind === 'official' ? ' selected' : ''}>${context.escape(copy.official)}</option><option value="estimate"${dateKind === 'estimate' ? ' selected' : ''}>${context.escape(copy.estimate)}</option></select></label></div>
      <p class="learner-milestone-source">${context.escape(copy.sourceLabel)}：${sourceLink(candidate.source_url, candidate.source_title)} · ${context.escape(candidate.source_date || copy.noSourceDate)}${fetched ? ` · ${context.escape(copy.fetchedAt)} ${context.escape(fetched)}` : ''}</p>
      <label class="learner-milestone-field"><span>${context.escape(copy.aiSummaryDisclaimer)}</span><textarea class="text-input" data-candidate-evidence maxlength="1000">${context.escape(candidate.evidence || '')}</textarea></label>
      <button class="button primary" type="button" data-milestone-action="save-candidate">${context.escape(copy.saveCandidate)}</button>
    </article>`;
  }

  function renderCandidates() {
    const available = state.candidates.map((candidate, index) => ({candidate, index})).filter(item => item.candidate);
    reviewNode.hidden = !available.length;
    candidatesNode.innerHTML = available.length
      ? available.map(({candidate, index}) => candidateHtml(candidate, index)).join('')
      : '';
  }

  function milestoneHtml(item) {
    const dateKind = ['official', 'estimate', 'manual'].includes(item.date_kind) ? item.date_kind : 'manual';
    const source = item.source_url ? sourceLink(item.source_url, item.source_title || item.source_url) : context.escape(copy.noSource);
    const reviewLabel = item.reviewed ? copy.reviewed : copy.notReviewed;
    return `<article class="learner-milestone-item${item.completed ? ' completed' : ''}" data-milestone-id="${Number(item.id)}">
      <div class="learner-milestone-edit-grid"><label class="learner-milestone-field"><span>${context.escape(copy.milestoneTitle)}</span><input class="text-input" data-field="title" maxlength="160" value="${context.escape(item.title)}"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.date)}</span><input class="text-input" data-field="target_date" maxlength="10" value="${context.escape(item.target_date || '')}" placeholder="${context.escape(copy.datePlaceholder)}"></label></div>
      <label class="learner-milestone-field"><span>${context.escape(copy.status)}</span><select class="select-input" data-field="date_kind"><option value="official"${dateKind === 'official' ? ' selected' : ''}>${context.escape(copy.official)}</option><option value="estimate"${dateKind === 'estimate' ? ' selected' : ''}>${context.escape(copy.estimate)}</option><option value="manual"${dateKind === 'manual' ? ' selected' : ''}>${context.escape(copy.manualStatus)}</option></select></label>
      <p class="learner-milestone-source">${context.escape(copy.sourceLabel)}：${source}${item.source_date ? ` · ${context.escape(item.source_date)}` : ` · ${context.escape(copy.noSourceDate)}`}${item.fetched_at ? ` · ${context.escape(copy.fetchedAt)} ${context.escape(new Date(item.fetched_at).toLocaleString(context.locale || 'zh-CN'))}` : ''}</p>
      <label class="learner-milestone-field"><span>${context.escape(copy.sourceTitle)}</span><input class="text-input" data-field="source_title" maxlength="240" value="${context.escape(item.source_title || '')}"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.sourceUrl)}</span><input class="text-input" data-field="source_url" maxlength="2048" value="${context.escape(item.source_url || '')}"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.sourceDate)}</span><input class="text-input" data-field="source_date" maxlength="10" value="${context.escape(item.source_date || '')}" placeholder="YYYY-MM-DD / YYYY-MM"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.evidence)}</span><textarea class="text-input" data-field="evidence" maxlength="1000">${context.escape(item.evidence || '')}</textarea></label>
      <div class="learner-milestone-actions"><label class="learner-milestone-reviewed"><input type="checkbox" data-field="reviewed"${item.reviewed ? ' checked' : ''}>${context.escape(reviewLabel)}</label><button class="button primary" type="button" data-milestone-action="save-edit">${context.escape(copy.save)}</button><button class="button" type="button" data-milestone-action="toggle-completed">${context.escape(item.completed ? copy.reopen : copy.complete)}</button><button class="button" type="button" data-milestone-action="delete">${context.escape(copy.delete)}</button></div>
    </article>`;
  }

  function renderSaved() {
    const milestones = state.activePlan?.milestones || [];
    savedNode.innerHTML = milestones.length
      ? milestones.map(milestoneHtml).join('')
      : `<p class="learner-milestone-empty">${context.escape(copy.noSaved)}</p>`;
  }

  async function load() {
    try {
      const result = await context.api(`/api/learner/milestones?identity_id=${encodeURIComponent(context.identity.id)}`);
      if (disposed) return;
      state.plans = Array.isArray(result.plans) ? result.plans : [];
      const active = state.activePlan && state.plans.find(plan => Number(plan.id) === Number(state.activePlan.id));
      setTarget(active || state.plans[0] || null);
    } catch (_) {
      if (!disposed) status(copy.planLoadError, true);
    }
  }

  function manualFormHtml() {
    if (!state.activePlan) {
      status(copy.targetRequired, true);
      return '';
    }
    return `<article class="learner-milestone-candidate learner-milestone-manual" data-manual-form>
      <div class="learner-milestone-candidate-head"><strong>${context.escape(copy.manualStatus)}</strong><button class="button" type="button" data-milestone-action="cancel-manual">${context.escape(copy.skipCandidate)}</button></div>
      <label class="learner-milestone-field"><span>${context.escape(copy.milestoneTitle)}</span><input class="text-input" data-manual-title maxlength="160" required></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.date)}</span><input class="text-input" data-manual-date maxlength="10" placeholder="${context.escape(copy.datePlaceholder)}"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.sourceUrl)}</span><input class="text-input" data-manual-url maxlength="2048" placeholder="https://"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.sourceTitle)}</span><input class="text-input" data-manual-source-title maxlength="240"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.sourceDate)}</span><input class="text-input" data-manual-source-date maxlength="10" placeholder="YYYY-MM-DD / YYYY-MM"></label>
      <label class="learner-milestone-field"><span>${context.escape(copy.evidence)}</span><textarea class="text-input" data-manual-evidence maxlength="1000"></textarea></label>
      <button class="button primary" type="button" data-milestone-action="save-manual">${context.escape(copy.saveCandidate)}</button>
    </article>`;
  }

  async function saveCandidate(article) {
    const index = Number(article.dataset.candidateIndex);
    const candidate = state.candidates[index];
    if (!candidate || !state.draftId) return;
    const button = article.querySelector('[data-milestone-action="save-candidate"]');
    button.disabled = true;
    try {
      await context.api('/api/learner/milestones', 'POST', {
        draft_id: state.draftId, candidate_index: index,
        title: article.querySelector('[data-candidate-title]').value,
        target_date: article.querySelector('[data-candidate-date]').value,
        date_kind: article.querySelector('[data-candidate-kind]').value,
        evidence: article.querySelector('[data-candidate-evidence]').value
      });
      state.candidates[index] = null;
      renderCandidates();
      status(copy.saved);
      await load();
    } catch (_) {
      button.disabled = false;
      status(copy.saveError, true);
    }
  }

  async function saveEdited(article) {
    const id = Number(article.dataset.milestoneId);
    const read = name => article.querySelector(`[data-field="${name}"]`);
    const reviewed = read('reviewed');
    try {
      await context.api(`/api/learner/milestones/${id}`, 'PUT', {
        title: read('title').value, target_date: read('target_date').value,
        date_kind: read('date_kind').value, source_title: read('source_title').value,
        source_url: read('source_url').value, source_date: read('source_date').value,
        evidence: read('evidence').value, reviewed: Boolean(reviewed.checked)
      });
      status(copy.saved);
      await load();
    } catch (_) { status(copy.saveError, true); }
  }

  async function onClick(event) {
    const button = event.target.closest('[data-milestone-action]');
    if (!button || !panel.contains(button)) return;
    const action = button.dataset.milestoneAction;
    const candidate = button.closest('[data-candidate-index]');
    if (action === 'manual-add') {
      panel.querySelector('[data-manual-form]')?.remove();
      const html = manualFormHtml();
      if (html) savedNode.insertAdjacentHTML('afterbegin', html);
      return;
    }
    if (action === 'cancel-manual') { button.closest('[data-manual-form]')?.remove(); return; }
    if (action === 'skip-candidate') {
      const index = Number(candidate?.dataset.candidateIndex);
      if (Number.isInteger(index)) state.candidates[index] = null;
      renderCandidates();
      return;
    }
    if (action === 'save-candidate' && candidate) { await saveCandidate(candidate); return; }
    if (action === 'save-manual') {
      const form = button.closest('[data-manual-form]');
      try {
        await context.api('/api/learner/milestones', 'POST', {
          plan_id: Number(state.activePlan?.id), title: form.querySelector('[data-manual-title]').value,
          target_date: form.querySelector('[data-manual-date]').value, source_url: form.querySelector('[data-manual-url]').value,
          source_title: form.querySelector('[data-manual-source-title]').value,
          source_date: form.querySelector('[data-manual-source-date]').value,
          evidence: form.querySelector('[data-manual-evidence]').value
        });
        form.remove(); status(copy.saved); await load();
      } catch (_) { status(copy.saveError, true); }
      return;
    }
    const item = button.closest('[data-milestone-id]');
    if (!item) return;
    if (action === 'save-edit') await saveEdited(item);
    else if (action === 'toggle-completed') {
      const id = Number(item.dataset.milestoneId);
      const planItem = state.activePlan?.milestones.find(m => Number(m.id) === id);
      try { await context.api(`/api/learner/milestones/${id}`, 'PUT', {completed: !planItem?.completed}); await load(); }
      catch (_) { status(copy.saveError, true); }
    } else if (action === 'delete') {
      if (!window.confirm(copy.deleteConfirm)) return;
      try { await context.api(`/api/learner/milestones/${Number(item.dataset.milestoneId)}`, 'DELETE'); await load(); }
      catch (_) { status(copy.saveError, true); }
    }
  }

  async function onSubmit(event) {
    if (event.target !== targetForm) return;
    event.preventDefault();
    const examName = examInput.value.trim();
    const targetSession = sessionInput.value.trim();
    if (!examName || !targetSession) { status(copy.targetRequired, true); return; }
    const submit = targetForm.querySelector('[type="submit"]');
    submit.disabled = true;
    status(copy.researching);
    try {
      const result = await context.api('/api/learner/milestone-plans', 'POST', {
        identity_id: Number(context.identity.id), exam_name: examName, target_session: targetSession
      });
      state.activePlan = result.plan;
      await load();
      const research = await context.api(`/api/learner/milestone-plans/${Number(result.plan.id)}/research`, 'POST', {});
      state.draftId = research.draft_id || '';
      state.candidates = Array.isArray(research.candidates) ? research.candidates : [];
      renderCandidates();
      status(research.message || (state.candidates.length ? copy.candidateIntro : copy.sourceUnavailable), !state.candidates.length);
    } catch (_) {
      status(copy.planSaveError, true);
    } finally {
      submit.disabled = false;
    }
  }

  function onPlanChange() {
    const plan = state.plans.find(item => String(item.id) === planSelect.value);
    setTarget(plan || null);
    status('');
  }

  panel.addEventListener('click', onClick);
  targetForm.addEventListener('submit', onSubmit);
  planSelect.addEventListener('change', onPlanChange);
  load();
  return () => {
    disposed = true;
    panel.removeEventListener('click', onClick);
    targetForm.removeEventListener('submit', onSubmit);
    planSelect.removeEventListener('change', onPlanChange);
  };
}

export default {
  id: 'learner',
  apiVersion: 1,
  render(context) {
    const copy = copyFor(context.locale);
    return `<section class="module-frame learner-module" data-module-id="learner">
      <div class="module-content">${context.renderDefault()}
        <section class="card learner-shortcuts" data-learner-shortcuts aria-labelledby="learnerShortcutsTitle">
          <div class="learner-shortcuts-heading"><div class="learner-shortcuts-heading-copy"><span class="learner-shortcuts-icon" aria-hidden="true">☆</span><div><h2 id="learnerShortcutsTitle">${context.escape(copy.shortcutsTitle)}</h2><p>${context.escape(copy.shortcutsIntro)}</p></div></div></div>
          <div class="learner-shortcuts-list" data-shortcuts-list><p class="learner-shortcuts-empty">${context.escape(copy.shortcutsLoading)}</p></div>
        </section>
        <section class="card learner-materials" data-learner-materials aria-labelledby="learnerMaterialsTitle">
          <div class="learner-materials-heading">
            <div class="learner-materials-heading-copy"><span class="learner-materials-icon" aria-hidden="true">▤</span><div><h2 id="learnerMaterialsTitle">${context.escape(copy.title)}</h2><p>${context.escape(copy.intro)}</p></div></div>
            <div class="learner-materials-actions"><button class="button learner-materials-up" type="button" data-material-action="up" disabled>${context.escape(copy.back)}</button><button class="button" type="button" data-material-action="refresh">${context.escape(copy.refresh)}</button></div>
          </div>
          <div class="learner-materials-location"><nav class="learner-materials-breadcrumb" aria-label="${context.escape(copy.title)}" data-material-breadcrumb></nav><span class="learner-materials-count" data-material-count></span><span class="learner-materials-cache" data-material-cache hidden title="${context.escape(copy.cacheHint)}"></span></div>
          <div class="learner-materials-status" data-material-status role="status" aria-live="polite">${context.escape(copy.loading)}</div>
          <div class="learner-materials-list" data-material-list></div>
          <div class="learner-materials-more" data-material-more></div>
          <div class="learner-materials-preview" data-material-preview hidden></div>
        </section>
      </div>
      <section class="card learner-milestones" data-learner-milestones aria-labelledby="learnerMilestonesTitle">
        <div class="learner-milestones-heading"><div><span class="learner-milestones-icon" aria-hidden="true">✦</span><div><h2 id="learnerMilestonesTitle">${context.escape(copy.milestonesTitle)}</h2><p>${context.escape(copy.milestonesIntro)}</p></div></div><button class="button" type="button" data-milestone-action="manual-add">${context.escape(copy.manualAdd)}</button></div>
        <form class="learner-milestone-target" data-milestone-form>
          <label class="learner-milestone-field"><span>${context.escape(copy.selectExisting)}</span><select class="select-input" data-milestone-plan><option value="">${context.escape(copy.newPlan)}</option></select></label>
          <label class="learner-milestone-field"><span>${context.escape(copy.examLabel)}</span><input class="text-input" data-milestone-exam maxlength="120" required placeholder="${context.escape(copy.examPlaceholder)}"></label>
          <label class="learner-milestone-field"><span>${context.escape(copy.sessionLabel)}</span><input class="text-input" data-milestone-session maxlength="60" required placeholder="${context.escape(copy.sessionPlaceholder)}"></label>
          <button class="button primary" type="submit" data-milestone-action="research">${context.escape(copy.research)}</button>
        </form>
        <p class="learner-milestone-question">${context.escape(copy.askTarget)}</p>
        <p class="learner-milestone-status" data-milestone-status role="status" aria-live="polite"></p>
        <section class="learner-milestone-review" data-milestone-review hidden aria-label="${context.escape(copy.candidateIntro)}"><p class="learner-milestone-section-hint">${context.escape(copy.candidateIntro)}</p><div data-milestone-candidates></div></section>
        <section class="learner-milestone-saved"><h3>${context.escape(copy.savedTitle)}</h3><div data-milestone-list><p class="learner-milestone-empty">${context.escape(copy.noSaved)}</p></div></section>
      </section>
    </section>`;
  },
  mount(root, context) {
    const milestoneCleanup = mountLearnerMilestones(root, context);
    const panel = root.querySelector('[data-learner-materials]');
    if (!panel) { milestoneCleanup(); return; }
    const moduleRoot = root.querySelector('.learner-module');
    const content = moduleRoot?.querySelector('.module-content');
    const head = content?.querySelector('.learner-page-head');
    const cards = [
      ['progress', content?.querySelector('.learner-progress-card')],
      ['arrangements', content?.querySelector('.learner-arrangements-card')],
      ['shortcuts', content?.querySelector('[data-learner-shortcuts]')],
      ['materials', panel],
      ['milestones', root.querySelector('[data-learner-milestones]')]
    ];
    if (!moduleRoot || !content || !head || cards.some(([, card]) => !card)) { milestoneCleanup(); return; }
    let disposed = false;
    const layoutCleanup = mountFlexibleLayout({
      moduleRoot,
      heading: head,
      cards: cards.map(([key, element]) => ({key, element})),
      context,
      canvasId: 'identity:'+context.identity.id,
      moduleId: 'learner',
      endpoint: '/api/learner/layout',
      defaults: DEFAULT_LAYOUT,
      minWidths: WIDGET_MIN_WIDTH,
      classPrefix: 'learner'
    });
    const shortcutsPanel = root.querySelector('[data-learner-shortcuts]');
    const copy = copyFor(context.locale);
    const shortcutsNode = shortcutsPanel?.querySelector('[data-shortcuts-list]');
    const listNode = panel.querySelector('[data-material-list]');
    const statusNode = panel.querySelector('[data-material-status]');
    const countNode = panel.querySelector('[data-material-count]');
    const cacheNode = panel.querySelector('[data-material-cache]');
    const crumbNode = panel.querySelector('[data-material-breadcrumb]');
    const moreNode = panel.querySelector('[data-material-more]');
    const previewNode = panel.querySelector('[data-material-preview]');
    const upButton = panel.querySelector('[data-material-action="up"]');
    const state = {path: '/baidu', entries: [], page: 1, total: 0, shortcuts: [], cacheUpdatedAt: '', loading: false, requestId: 0, previewRequestId: 0};

    function managementLink() {
      return `<a class="button learner-materials-fallback" href="${OPENLIST_URL}" target="_blank" rel="noopener noreferrer">${context.escape(copy.loginAction)}</a>`;
    }

    function setStatus(message, kind = '') {
      statusNode.className = `learner-materials-status${kind ? ` ${kind}` : ''}`;
      statusNode.textContent = message;
    }

    function renderCacheStatus() {
      if (!cacheNode) return;
      if (!state.cacheUpdatedAt) {
        cacheNode.hidden = true;
        cacheNode.textContent = '';
        return;
      }
      const date = new Date(state.cacheUpdatedAt);
      const time = Number.isNaN(date.getTime()) ? state.cacheUpdatedAt : date.toLocaleString(context.locale || 'zh-CN', {dateStyle: 'short', timeStyle: 'short'});
      cacheNode.textContent = copy.cache.replace('{time}', time);
      cacheNode.hidden = false;
    }

    function renderShortcuts() {
      if (!shortcutsNode) return;
      if (!state.shortcuts.length) {
        shortcutsNode.innerHTML = `<p class="learner-shortcuts-empty">${context.escape(copy.shortcutsEmpty)}</p>`;
        return;
      }
      shortcutsNode.innerHTML = state.shortcuts.map(shortcut => {
        const name = context.escape(shortcut.name);
        const path = context.escape(shortcut.path);
        const kind = shortcut.is_dir ? 'folder' : classify({name: shortcut.name}).labelKey;
        const icon = shortcut.is_dir ? '▰' : kind === 'video' ? '▶' : kind === 'pdf' ? 'PDF' : kind === 'text' ? 'TXT' : 'FILE';
        return `<article class="learner-shortcut-row" data-shortcut-id="${Number(shortcut.id)}">
          <span class="learner-shortcut-icon ${shortcut.is_dir ? 'folder' : kind}" aria-hidden="true">${icon}</span>
          <div class="learner-shortcut-main"><strong title="${name}">${name}</strong><span title="${path}">${path}</span></div>
          <div class="learner-shortcut-actions"><button class="button learner-shortcut-open" type="button" data-shortcut-action="open" data-shortcut-id="${Number(shortcut.id)}">${context.escape(copy.shortcutOpen)}</button><button class="button learner-shortcut-remove" type="button" data-shortcut-action="remove" data-shortcut-id="${Number(shortcut.id)}" aria-label="${context.escape(copy.unpin)}" title="${context.escape(copy.unpin)}">×</button></div>
        </article>`;
      }).join('');
    }

    function renderLocation() {
      const labels = state.path.split('/').filter(Boolean);
      const parts = ['<button type="button" data-material-path="/baidu">' + context.escape(copy.root) + '</button>'];
      let current = '/baidu';
      for (const label of labels.slice(1)) {
        current += `/${label}`;
        parts.push(`<span aria-hidden="true">/</span><button type="button" data-material-path="${context.escape(current)}">${context.escape(label)}</button>`);
      }
      crumbNode.innerHTML = parts.join('');
      upButton.disabled = state.path === '/baidu' || state.loading;
      renderCacheStatus();
    }

    function renderList() {
      const ordered = [...state.entries].sort((a, b) => Number(Boolean(b.is_dir)) - Number(Boolean(a.is_dir)) || String(a.name).localeCompare(String(b.name), context.locale || 'zh-CN', {numeric: true, sensitivity: 'base'}));
      listNode.innerHTML = ordered.map(item => {
        const kind = classify(item);
        const name = safeEntryName(item.name) ? item.name : '';
        if (!name) return '';
        const meta = [formatSize(item.size, context.locale), item.modified || item.time].filter(Boolean);
        const escapedName = context.escape(name);
        const action = kind.supported ? (kind.kind === 'folder' ? 'folder' : 'open') : 'fallback';
        const buttonLabel = kind.kind === 'folder' ? copy.open : kind.supported ? copy.preview : copy.openInList;
        const itemIndex = state.entries.indexOf(item);
        let pinned = false;
        try { pinned = state.shortcuts.some(shortcut => shortcut.path === buildPath(state.path, item.name)); } catch (_) {}
        return `<article class="learner-material-row" data-material-row="${itemIndex}">
          <span class="learner-material-file-icon ${kind.kind}" aria-hidden="true">${kind.kind === 'folder' ? '▰' : kind.kind === 'video' ? '▶' : kind.kind === 'pdf' ? 'PDF' : kind.kind === 'text' ? 'TXT' : 'FILE'}</span>
          <div class="learner-material-file-main"><strong title="${escapedName}">${escapedName}</strong><div class="learner-material-file-meta"><span>${context.escape(copy[kind.labelKey])}</span>${meta.map(value => `<span>${context.escape(value)}</span>`).join('')}</div></div>
          <div class="learner-material-row-actions"><button class="button learner-material-open" type="button" data-material-action="${action}" data-material-index="${itemIndex}"${state.loading ? ' disabled' : ''}>${context.escape(buttonLabel)}</button><button class="button learner-material-pin${pinned ? ' pinned' : ''}" type="button" data-material-action="${pinned ? 'unpin' : 'pin'}" data-material-index="${itemIndex}"${state.loading ? ' disabled' : ''} title="${context.escape(pinned ? copy.unpin : copy.pin)}" aria-label="${context.escape(pinned ? copy.unpin : copy.pin)}">${pinned ? '★' : '☆'}</button></div>
        </article>`;
      }).join('');
      moreNode.innerHTML = state.entries.length < state.total
        ? `<button class="button" type="button" data-material-action="more"${state.loading ? ' disabled' : ''}>${context.escape(copy.loadMore)}</button>` : '';
      countNode.textContent = state.total ? copy.count.replace('{count}', String(state.total)) : '';
      renderLocation();
    }

    function openListLoginError(payload) {
      const message = String(payload?.message || payload?.error || '');
      return Number(payload?.code) === 401 || /unauthori[sz]ed|not logged|login|sign in|登录/i.test(message);
    }

    async function loadFolder({path = state.path, page = 1, append = false, refresh = false} = {}) {
      if (!isBaiduMountPath(path)) {
        state.loading = false;
        setStatus(copy.listError, 'error');
        return;
      }
      const requestId = ++state.requestId;
      let listLoaded = false;
      state.path = path;
      state.loading = true;
      statusNode.hidden = false;
      setStatus(copy.loading);
      panel.querySelectorAll('[data-material-action]').forEach(button => { button.disabled = true; });
      upButton.disabled = path === '/baidu';
      if (!append && !refresh) { state.entries = []; state.total = 0; state.cacheUpdatedAt = ''; listNode.innerHTML = ''; moreNode.innerHTML = ''; }
      renderLocation();
      try {
        if (!refresh) {
          try {
            const cacheUrl = `/api/learner/material-cache?path=${encodeURIComponent(path)}&page=${page}&per_page=${PAGE_SIZE}`;
            const cached = await context.api(cacheUrl);
            if (disposed || requestId !== state.requestId) return;
            if (cached?.cached && cached?.data && Array.isArray(cached.data.content)) {
              const incoming = cached.data.content.filter(item => item && safeEntryName(item.name));
              state.page = page;
              state.total = Number(cached.data.total) || (append ? state.entries.length + incoming.length : incoming.length);
              state.entries = append ? [...state.entries, ...incoming] : incoming;
              state.cacheUpdatedAt = cached.updated_at || '';
              listLoaded = true;
              statusNode.hidden = !state.entries.length;
              setStatus(state.entries.length ? '' : copy.empty);
              renderList();
              return;
            }
          } catch (_) {
            // A missing or unavailable cache falls through to the authenticated source request.
          }
        }
        const result = await context.api('/openlist/api/fs/list', 'POST', {path, password: '', page, per_page: PAGE_SIZE, refresh});
        if (disposed || requestId !== state.requestId) return;
        if (openListLoginError(result)) {
          if (!state.entries.length) state.entries = [];
          setStatus(copy.login, 'error');
          countNode.textContent = '';
          moreNode.innerHTML = managementLink();
          return;
        }
        if (Number(result?.code) !== 200 || !result?.data || (result.data.content != null && !Array.isArray(result.data.content))) {
          throw new Error(result?.message || copy.listError);
        }
        const data = result.data;
        const incoming = (Array.isArray(data.content) ? data.content : []).filter(item => item && safeEntryName(item.name));
        state.page = page;
        state.total = Number(data.total) || (append ? state.entries.length + incoming.length : incoming.length);
        state.entries = append ? [...state.entries, ...incoming] : incoming;
        state.cacheUpdatedAt = '';
        listLoaded = true;
        statusNode.hidden = true;
        setStatus('');
        if (!state.entries.length) {
          statusNode.hidden = false;
          setStatus(copy.empty);
        }
        renderList();
        try {
          const cacheUrl = `/api/learner/material-cache?path=${encodeURIComponent(path)}&page=${page}&per_page=${PAGE_SIZE}`;
          const cached = await context.api(cacheUrl);
          if (!disposed && requestId === state.requestId && cached?.cached) {
            state.cacheUpdatedAt = cached.updated_at || '';
            renderLocation();
          }
        } catch (_) {}
      } catch (error) {
        if (disposed || requestId !== state.requestId) return;
        if (!append && !refresh) state.entries = [];
        setStatus(error?.status === 401 ? copy.login : (error?.message || copy.listError), 'error');
        moreNode.innerHTML = `${error?.status === 401 ? managementLink() : ''}<button class="button" type="button" data-material-action="retry">${context.escape(copy.retry)}</button>`;
      } finally {
        if (!disposed && requestId === state.requestId) {
          state.loading = false;
          panel.querySelector('[data-material-action="refresh"]')?.removeAttribute('disabled');
          renderLocation();
          if (listLoaded) renderList();
        }
      }
    }

    function safePreviewUrl(rawUrl) {
      if (typeof rawUrl !== 'string' || !rawUrl) return '';
      try {
        const url = new URL(rawUrl, window.location.href);
        if (url.origin !== window.location.origin || !url.pathname.startsWith('/openlist/p/baidu/') || !url.searchParams.get('sign')) return '';
        return url.pathname + url.search;
      } catch (_) { return ''; }
    }

    function previewShell(item, kind, url) {
      const filename = context.escape(item.name);
      const urlAttr = context.escape(url);
      let viewer = '';
      if (kind.kind === 'video') {
        viewer = `<video class="learner-material-video" controls playsinline preload="metadata" src="${urlAttr}" aria-label="${filename}" referrerpolicy="no-referrer"></video>`;
      } else if (kind.kind === 'pdf') {
        viewer = `<iframe class="learner-material-frame pdf" title="${filename}" src="${urlAttr}" referrerpolicy="no-referrer"></iframe>`;
      } else {
        viewer = `<iframe class="learner-material-frame text" title="${filename}" src="${urlAttr}" sandbox referrerpolicy="no-referrer"></iframe>`;
      }
      previewNode.hidden = false;
      previewNode.innerHTML = `<div class="learner-material-preview-heading"><div><strong>${filename}</strong><span>${context.escape(copy[kind.labelKey])}</span></div><div><a class="button" href="${OPENLIST_URL}" target="_blank" rel="noopener noreferrer">${context.escape(copy.openInList)}</a><button class="button" type="button" data-material-action="close-preview">${context.escape(copy.close)}</button></div></div><div class="learner-material-viewer">${viewer}</div><p class="learner-material-preview-error" data-preview-error hidden></p>`;
      const media = previewNode.querySelector('video, iframe');
      if (media?.tagName === 'VIDEO') {
        media.addEventListener('error', () => {
          const error = previewNode.querySelector('[data-preview-error]');
          error.textContent = copy.previewError;
          error.hidden = false;
        }, {once: true});
      }
      previewNode.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    }

    async function openFile(item, explicitPath = '') {
      const requestId = ++state.previewRequestId;
      const kind = classify(item);
      if (!kind.supported || kind.kind === 'folder') return;
      previewNode.hidden = false;
      previewNode.innerHTML = `<div class="learner-material-loading">${context.escape(copy.loadingPreview)}</div>`;
      try {
        const path = explicitPath || buildPath(state.path, item.name);
        if (!isBaiduMountPath(path) || path === '/baidu') throw new Error(copy.openFailed);
        if (kind.kind === 'text' && Number(item.size) > 5 * 1024 * 1024) {
          previewNode.innerHTML = `<p class="learner-material-preview-error">${context.escape(copy.tooLargeText)}</p><a class="button" href="${OPENLIST_URL}" target="_blank" rel="noopener noreferrer">${context.escape(copy.openInList)}</a>`;
          return;
        }
        const result = await context.api('/openlist/api/fs/get', 'POST', {path, password: ''});
        if (disposed || requestId !== state.previewRequestId) return;
        if (openListLoginError(result)) throw new Error(copy.login);
        if (Number(result?.code) !== 200 || !result?.data || result.data.is_dir) throw new Error(result?.message || copy.openFailed);
        const url = safePreviewUrl(result.data.raw_url);
        if (!url) throw new Error(copy.noPreview);
        previewShell(item, kind, url);
      } catch (error) {
        if (disposed || requestId !== state.previewRequestId) return;
        const message = error?.message || copy.openFailed;
        previewNode.hidden = false;
        previewNode.innerHTML = `<p class="learner-material-preview-error">${context.escape(message)}</p><a class="button" href="${OPENLIST_URL}" target="_blank" rel="noopener noreferrer">${context.escape(copy.openInList)}</a>`;
      }
    }

    async function loadShortcuts() {
      if (!shortcutsNode) return;
      try {
        const result = await context.api('/api/learner/shortcuts');
        if (disposed) return;
        state.shortcuts = Array.isArray(result.shortcuts) ? result.shortcuts.filter(item => item && isBaiduMountPath(item.path) && Number.isInteger(Number(item.id))) : [];
        renderShortcuts();
        renderList();
      } catch (_) {
        if (!disposed) shortcutsNode.innerHTML = `<p class="learner-shortcuts-empty">${context.escape(copy.shortcutsEmpty)}</p>`;
      }
    }

    async function toggleShortcut(item) {
      if (!item || !safeEntryName(item.name)) return;
      let path;
      try { path = buildPath(state.path, item.name); } catch (_) { return; }
      const existing = state.shortcuts.find(shortcut => shortcut.path === path);
      try {
        if (existing) {
          await context.api(`/api/learner/shortcuts/${Number(existing.id)}`, 'DELETE');
          state.shortcuts = state.shortcuts.filter(shortcut => Number(shortcut.id) !== Number(existing.id));
        } else {
          const result = await context.api('/api/learner/shortcuts', 'POST', {path, name: item.name, is_dir: Boolean(item.is_dir)});
          if (result.shortcut) state.shortcuts = [result.shortcut, ...state.shortcuts.filter(shortcut => shortcut.path !== path)];
        }
        renderShortcuts();
        renderList();
      } catch (_) {
        context.notify(existing ? copy.unpinError : copy.pinError, 'error');
      }
    }

    async function onShortcutClick(event) {
      const button = event.target.closest('[data-shortcut-action]');
      if (!button || !shortcutsPanel?.contains(button)) return;
      const shortcut = state.shortcuts.find(item => Number(item.id) === Number(button.dataset.shortcutId));
      if (!shortcut || !isBaiduMountPath(shortcut.path) || shortcut.path === '/baidu') return;
      if (button.dataset.shortcutAction === 'remove') {
        button.disabled = true;
        try {
          await context.api(`/api/learner/shortcuts/${Number(shortcut.id)}`, 'DELETE');
          state.shortcuts = state.shortcuts.filter(item => Number(item.id) !== Number(shortcut.id));
          renderShortcuts();
          renderList();
        } catch (_) {
          button.disabled = false;
          context.notify(copy.unpinError, 'error');
        }
      } else if (button.dataset.shortcutAction === 'open') {
        if (shortcut.is_dir) loadFolder({path: shortcut.path, page: 1});
        else {
          const item = {name: shortcut.name, is_dir: false};
          const kind = classify(item);
          if (kind.supported) openFile(item, shortcut.path);
          else window.open(OPENLIST_URL, '_blank', 'noopener,noreferrer');
        }
      }
    }

    function navigateUp() {
      if (state.path === '/baidu') return;
      const parent = state.path.slice(0, state.path.lastIndexOf('/')) || '/baidu';
      loadFolder({path: parent, page: 1});
    }

    const onClick = event => {
      const button = event.target.closest('[data-material-action], [data-material-path]');
      if (!button || !panel.contains(button)) return;
      if (button.dataset.materialPath) { loadFolder({path: button.dataset.materialPath, page: 1}); return; }
      const action = button.dataset.materialAction;
      if (action === 'up') navigateUp();
      else if (action === 'refresh') loadFolder({path: state.path, page: 1, refresh: true});
      else if (action === 'retry') loadFolder({path: state.path, page: 1});
      else if (action === 'more') loadFolder({path: state.path, page: state.page + 1, append: true});
      else if (action === 'close-preview') { state.previewRequestId++; previewNode.hidden = true; previewNode.innerHTML = ''; }
      else if (action === 'folder') {
        const item = state.entries[Number(button.dataset.materialIndex)];
        if (item) { try { loadFolder({path: buildPath(state.path, item.name), page: 1}); } catch (error) { setStatus(error.message, 'error'); } }
      } else if (action === 'open') {
        const item = state.entries[Number(button.dataset.materialIndex)];
        if (item) openFile(item);
      } else if (action === 'fallback') {
        window.open(OPENLIST_URL, '_blank', 'noopener,noreferrer');
      } else if (action === 'pin' || action === 'unpin') {
        const item = state.entries[Number(button.dataset.materialIndex)];
        if (item) toggleShortcut(item);
      }
    };
    panel.addEventListener('click', onClick);
    shortcutsPanel?.addEventListener('click', onShortcutClick);
    loadShortcuts();
    loadFolder();
    return () => {
      disposed = true;
      layoutCleanup();
      state.requestId++;
      state.previewRequestId++;
      panel.removeEventListener('click', onClick);
      shortcutsPanel?.removeEventListener('click', onShortcutClick);
      milestoneCleanup();
    };
  }
};
