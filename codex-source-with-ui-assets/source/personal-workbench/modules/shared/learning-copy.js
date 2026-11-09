import { mountCanvas as mountFlexibleLayout } from '/canvas.js';

export const COPY = {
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

export const VIDEO_EXTENSIONS = new Set(['mp4', 'm4v', 'webm', 'ogv', 'mov', 'mkv', 'avi', 'wmv', 'flv', 'ts', 'm2ts', 'mpg', 'mpeg', '3gp']);
export const TEXT_EXTENSIONS = new Set(['txt', 'md', 'csv', 'json', 'log']);
export const PAGE_SIZE = 100;
export const OPENLIST_URL = '/openlist/@manage/settings';

export const copyFor = locale => ({...COPY.en, ...(COPY[locale] || COPY['zh-CN'])});

export function classify(item) {
  if (item?.is_dir) return {labelKey: 'folder', supported: true, kind: 'folder'};
  const ext = String(item?.name || '').split('.').pop().toLowerCase();
  if (ext === 'pdf') return {labelKey: 'pdf', supported: true, kind: 'pdf'};
  if (VIDEO_EXTENSIONS.has(ext)) return {labelKey: 'video', supported: true, kind: 'video'};
  if (TEXT_EXTENSIONS.has(ext)) return {labelKey: 'text', supported: true, kind: 'text'};
  return {labelKey: 'other', supported: false, kind: 'other'};
}

export function formatSize(value, locale) {
  const size = Number(value);
  if (!Number.isFinite(size) || size < 0) return '';
  if (size < 1024) return `${size} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let amount = size / 1024, unit = 0;
  while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit++; }
  return `${new Intl.NumberFormat(locale || 'zh-CN', {maximumFractionDigits: 1}).format(amount)} ${units[unit]}`;
}

export function safeEntryName(name) {
  return typeof name === 'string' && name.length > 0 && name.length <= 1024 &&
    name !== '.' && name !== '..' && !/[\\/\u0000-\u001f\u007f]/.test(name);
}

export function isBaiduMountPath(path) {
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

export function buildPath(parent, name) {
  if (!isBaiduMountPath(parent) || !safeEntryName(name)) throw new Error('Invalid mounted path');
  const next = `${parent.replace(/\/$/, '')}/${name}`;
  if (!isBaiduMountPath(next) || next === '/baidu') throw new Error('Invalid mounted path');
  return next;
}
