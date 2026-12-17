(() => {
  'use strict';
  // Bumped whenever any lazily-imported static module changes; Cloudflare
  // rewrites our no-cache header to max-age=14400, so the URL must change.
  const ASSET_VERSION = '20261217c';

  const LOCALES = [
    {id:'zh-CN', label:'简体中文'}, {id:'en', label:'English'}, {id:'ja', label:'日本語'},
    {id:'ko', label:'한국어'}, {id:'fr', label:'Français'}, {id:'es', label:'Español'}, {id:'de', label:'Deutsch'}
  ];
  const AI_CHAT_COPY = {
	    'zh-CN': {placeholder:'问 AI 一个问题（需要时会联网搜索）',ask:'联网提问',asking:'正在搜索并回答…',sources:'来源',noSources:'本次回答没有可展示的网页来源。',evidence:'依据：'},
	    en: {placeholder:'Ask AI (it will search the web when useful)',ask:'Ask with web search',asking:'Searching and answering…',sources:'Sources',noSources:'No web sources to show for this answer.',evidence:'Evidence:'},
	    ja: {placeholder:'AI に質問（必要に応じてウェブ検索）',ask:'ウェブ検索して質問',asking:'検索して回答中…',sources:'出典',noSources:'表示できるウェブ出典はありません。',evidence:'根拠：'},
	    ko: {placeholder:'AI에게 질문 (필요한 경우 웹 검색)',ask:'웹 검색 질문',asking:'검색하고 답변하는 중…',sources:'출처',noSources:'표시할 웹 출처가 없습니다.',evidence:'근거:'},
	    fr: {placeholder:'Posez une question (recherche web si utile)',ask:'Demander avec recherche web',asking:'Recherche et réponse…',sources:'Sources',noSources:'Aucune source web à afficher.',evidence:'Éléments :'},
	    es: {placeholder:'Pregunta a la IA (buscará en la web si hace falta)',ask:'Preguntar con búsqueda web',asking:'Buscando y respondiendo…',sources:'Fuentes',noSources:'No hay fuentes web para mostrar.',evidence:'Evidencia:'},
	    de: {placeholder:'Frage die KI (sucht bei Bedarf im Web)',ask:'Mit Websuche fragen',asking:'Suche und Antwort…',sources:'Quellen',noSources:'Keine Webquellen zum Anzeigen.',evidence:'Beleg:'}
	  };
		  const ac = key => (AI_CHAT_COPY[state.data?.language] || AI_CHAT_COPY['zh-CN'])[key];
  const PILOT_COPY = {
    'zh-CN': {title:'工作台管家试点',badge:'只读试点',description:'固定测试 2027 考研日期：公开问题与官方摘录会发送至免费搜索及已配置的模型服务；不读取或更改工作台数据。',run:'测试官方检索',running:'正在检索…',connect:'请先连接 AI 服务。',loading:'正在调用普通检索工具并核验官方来源；模型首轮可能较慢，请勿重复点击。',answerLabel:'模型回复：',unavailable:'当前环境尚未启用此试点。',invalid:'本次未返回完整的工具调用和官方来源。',probeQuestion:'2027年全国硕士研究生招生考试初试日期是什么？请引用官方公告。',timingLabel:'耗时'},
    en: {title:'Workbench steward pilot',badge:'Read-only pilot',description:'Fixed 2027 exam-date test. Public questions and official excerpts go to free search and your model provider. No workbench data is read or changed.',run:'Test official search',running:'Searching…',connect:'Connect an AI service first.',loading:'Calling a regular search tool and verifying official sources. The first model response may be slow; do not click again.',answerLabel:'Model reply:',unavailable:'This pilot is not enabled here.',invalid:'A complete tool result and official sources were not returned.',probeQuestion:'Find the official 2027 Chinese postgraduate exam dates.',timingLabel:'Time'},
    ja: {title:'ワークベンチ管家パイロット',badge:'読み取り専用',description:'2027年の試験日を固定テスト。公開質問と公式抜粋を無料検索と設定済みモデルに送信します。作業データの読み書きはしません。',run:'公式検索をテスト',running:'検索中…',connect:'先に AI サービスを接続してください。',loading:'通常の検索ツールで公式出典を確認中。初回のモデル応答には時間がかかる場合があります。',answerLabel:'モデルの応答：',unavailable:'この環境では未有効です。',invalid:'完全なツール結果と公式出典がありません。',probeQuestion:'2027年中国大学院入試の公式日程を調べてください。',timingLabel:'所要時間'},
    ko: {title:'워크벤치 도우미 파일럿',badge:'읽기 전용',description:'2027년 시험일 고정 테스트. 공개 질문과 공식 발췌문을 무료 검색 및 설정된 모델로 전송하며 작업 데이터는 읽거나 바꾸지 않습니다.',run:'공식 검색 테스트',running:'검색 중…',connect:'먼저 AI 서비스를 연결하세요.',loading:'일반 검색 도구로 공식 출처 확인 중입니다. 첫 모델 응답은 느릴 수 있습니다.',answerLabel:'모델 응답:',unavailable:'이 환경에서는 비활성입니다.',invalid:'완전한 도구 결과와 공식 출처가 없습니다.',probeQuestion:'2027년 중국 대학원 입시 공식 날짜를 찾아주세요.',timingLabel:'시간'},
    fr: {title:'Pilote de l’assistant du bureau',badge:'Lecture seule',description:'Test fixe des dates 2027. Question publique et extraits officiels transmis à la recherche gratuite et au modèle configuré. Aucune donnée du bureau lue ou modifiée.',run:'Tester les sources officielles',running:'Recherche…',connect:'Connectez un service IA.',loading:'Vérification des sources par un outil classique. La première réponse peut être lente.',answerLabel:'Réponse du modèle :',unavailable:'Pilote non activé ici.',invalid:'Résultat complet et sources officielles absents.',probeQuestion:'Cherchez les dates officielles du concours chinois de master 2027.',timingLabel:'Durée'},
    es: {title:'Piloto del asistente del espacio',badge:'Solo lectura',description:'Prueba fija de fechas de 2027. La pregunta pública y extractos oficiales se envían a búsqueda gratuita y al modelo configurado. No lee ni cambia datos del espacio.',run:'Probar búsqueda oficial',running:'Buscando…',connect:'Conecta un servicio de IA.',loading:'Verificando fuentes con una herramienta normal. La primera respuesta puede tardar.',answerLabel:'Respuesta del modelo:',unavailable:'Piloto no activado aquí.',invalid:'Faltan el resultado completo y fuentes oficiales.',probeQuestion:'Busca las fechas oficiales del examen chino de posgrado de 2027.',timingLabel:'Tiempo'},
	    de: {title:'Pilot des Workbench-Assistenten',badge:'Nur lesend',description:'Fester Test der Prüfungstermine 2027. Öffentliche Frage und amtliche Auszüge gehen an kostenlose Suche und den gewählten Modellanbieter. Keine Workbench-Daten werden gelesen oder geändert.',run:'Amtliche Suche testen',running:'Suche…',connect:'Zuerst einen KI-Dienst verbinden.',loading:'Amtliche Quellen mit einem normalen Werkzeug prüfen. Die erste Modellantwort kann langsam sein.',answerLabel:'Modellantwort:',unavailable:'Pilot hier nicht aktiviert.',invalid:'Vollständiges Werkzeugergebnis und amtliche Quellen fehlen.',probeQuestion:'Suche die amtlichen Termine der chinesischen Masterprüfung 2027.',timingLabel:'Dauer'}
	  };
	  const pilotCopy = key => (PILOT_COPY[state.data?.language] || PILOT_COPY['zh-CN'])[key];
	  const HERMES_AGENT_COPY = {
    'zh-CN': {title:'Hermes Agent 试点',badge:'合成只读 / 写前确认',description:'Agent 会自行判断是否使用工具。仅访问合成试点数据；回答须通过计算校验或与实际工具结果核对，否则不显示。更改只生成精确提案，需你明确确认后才可另行执行。',placeholder:'直接向 Agent 提问…',ask:'问 Agent',asking:'Agent 正在处理…',connect:'请先连接 AI 服务。',direct:'本次直接回答，未调用工作台工具。',tools:'本次调用的工作台工具：',toolEvents:'工具状态：',toolStarted:'已启动',toolCompleted:'已完成',toolFailed:'失败'},
    en: {title:'Hermes Agent pilot',badge:'Synthetic read-only / confirm before writes',description:'The agent chooses whether to use tools. This pilot uses synthetic data only; answers must pass calculation checks or match an actual tool result, otherwise they are not shown. Changes remain exact proposals and require your explicit approval before any separate action.',placeholder:'Ask the Agent…',ask:'Ask Agent',asking:'Agent is working…',connect:'Connect an AI service first.',direct:'Answered directly without a workbench tool.',tools:'Workbench tools used:',toolEvents:'Tool status:',toolStarted:'started',toolCompleted:'completed',toolFailed:'failed'}
	  };
	  const hac = key => (HERMES_AGENT_COPY[state.data?.language] || HERMES_AGENT_COPY.en)[key];
	  const HERMES_TOOL_LABELS = {
    'zh-CN': {read_pilot_fixture:'读取合成示例任务（只读）',read_pilot_activity:'读取合成活动记录（只读）',propose_workbench_change:'生成变更提案（未写入）'},
    en: {read_pilot_fixture:'Read synthetic example task (read-only)',read_pilot_activity:'Read synthetic activity (read-only)',propose_workbench_change:'Prepare change proposal (not applied)'}
	  };
	  const hermesToolLabel = name => {
	    const key = String(name).split('__').pop();
	    return (HERMES_TOOL_LABELS[state.data?.language] || HERMES_TOOL_LABELS.en)[key] || key;
	  };
		  const OPENLIST_COPY = {
	    'zh-CN': {title:'网盘管理', description:'在工作台里管理网盘，登录工作台后自动进入。', action:'打开网盘'},
	    en: {title:'Cloud drive management', description:'Manage storage inside the workbench. Sign-in follows the workbench session.', action:'Open storage'},
    ja: {title:'クラウドドライブ管理', description:'OpenList の管理画面で初期設定またはログインを行います。学習者モジュールでは Baidu の資料閲覧と対応形式のプレビューができます。', action:'管理画面を開く'},
    ko: {title:'클라우드 드라이브 관리', description:'OpenList 관리 화면에서 초기 설정하거나 로그인하세요. 학습자 모듈에서 Baidu 파일 탐색과 지원 형식 미리보기를 사용할 수 있습니다.', action:'관리 화면 열기'},
    fr: {title:'Gestion du cloud', description:'Ouvrez l’interface OpenList pour la configuration ou la connexion. Le module Apprenant parcourt maintenant les fichiers Baidu et prévisualise les formats pris en charge.', action:'Ouvrir la gestion'},
    es: {title:'Gestión de la nube', description:'Abre la interfaz de OpenList para configurarla o iniciar sesión. El módulo Aprendiz ya permite explorar archivos de Baidu y previsualizar formatos compatibles.', action:'Abrir gestión'},
    de: {title:'Cloud-Laufwerk verwalten', description:'Öffne die OpenList-Verwaltung zur Einrichtung oder Anmeldung. Das Lernmodul kann jetzt Baidu-Dateien durchsuchen und unterstützte Formate anzeigen.', action:'Verwaltung öffnen'}
  };
  const openlistCopy = key => (OPENLIST_COPY[state.data?.language] || OPENLIST_COPY['zh-CN'])[key];
  const OPENLIST_URL = '/openlist/@manage/settings';
  const MODULE_UI = {
    'zh-CN': {field:'所属模块', learner:'学习者', worker:'工作者', identity:'通用身份'}, en:{field:'Module',learner:'Learner',worker:'Worker',identity:'Generic identity'},
    ja:{field:'モジュール',learner:'学習者',worker:'ワーカー',identity:'汎用アイデンティティ'}, ko:{field:'모듈',learner:'학습자',worker:'워커',identity:'일반 아이덴티티'},
    fr:{field:'Module associé',learner:'Apprenant',worker:'Professionnel',identity:'Identité générique'}, es:{field:'Módulo',learner:'Aprendiz',worker:'Profesional',identity:'Identidad genérica'},
    de:{field:'Zugehöriges Modul',learner:'Lernende',worker:'Arbeit',identity:'Allgemeine Identität'}
  };
  const moduleUi = () => MODULE_UI[state.data?.language] || MODULE_UI['zh-CN'];
  const moduleName = id => moduleUi()[id] || state.modules.find(x=>x.id===id)?.name || id;
  const L = {
    'zh-CN': {
      overview:'个人总览', overviewSubtitle:'跨身份计划与待办 · 由 AI 整理', aiOverview:'总览 AI', aiAggregated:'已汇总各身份的计划与未完成事项。', aiConfigured:'已连接', aiUnconfigured:'尚未连接', aiLocal:'本地整理', viewDetails:'查看详情', runAI:'生成建议', configureAI:'连接 AI',
      pendingTasks:'待处理事项', all:'全部', weeklyPlan:'身份计划', allPlans:'查看全部', weekPlan:'本周计划', completed:'已完成', remaining:'待完成', progress:'进度', addTask:'添加待办', addIdentity:'添加身份', globalSearch:'全局搜索', notifications:'通知', settings:'设置', home:'首页', identities:'身份', search:'搜索', me:'我的',
      today:'今天', tomorrow:'明天', yesterday:'昨天', noTasks:'暂时没有待处理事项', emptyTasks:'一切都已安排妥当。添加一项新待办，继续向前。', markDone:'标记完成', postpone:'延期', moveToIdentity:'移到身份', inThreeDays:'三天后', nextWeek:'下周', clearDue:'清除日期', undoAction:'撤销', quickAddPlaceholder:'明天下午三点 交周报 #工作者', quickAddHint:'回车创建 · #身份 指定身份', quickAddNoDue:'无截止时间', quickAddMore:'更多选项', quickAddEmpty:'先写点什么', undo:'恢复待办', delete:'删除', cancel:'取消', save:'保存', title:'名称', taskTitle:'待办内容', identity:'所属身份', dueAt:'截止时间', description:'描述', identityName:'身份名称', weeklyGoal:'每周计划数',
      taskCreated:'待办已添加', taskUpdated:'待办已更新', taskDeleted:'待办已删除', identityCreated:'身份已创建', identityUpdated:'身份已更新', identityDeleted:'身份已删除', settingsSaved:'设置已保存', taskDeleteConfirm:'确定删除这项待办吗？', identityDeleteConfirm:'删除此身份及其全部待办？此操作无法撤销。',
      language:'界面语言', aiSettings:'AI 服务', provider:'服务名称', baseUrl:'接口地址', model:'模型名称', apiKey:'API Key', apiKeyPlaceholder:'输入服务商提供的 API Key', apiKeyKeep:'已配置时留空即可保留当前 Key', saveAI:'保存 AI 配置', clearAI:'移除 AI 配置', aiSaved:'AI 配置已保存', aiCleared:'AI 配置已移除', aiMissing:'先连接 AI 服务', aiResult:'本周建议', aiFailed:'暂时无法取得 AI 建议', localSummary:'这是基于当前待办整理的概览。你可以在设置中连接 AI 服务，生成更个性化的建议。',
      logout:'退出登录', logoutConfirm:'确定退出当前工作台吗？', setupTitle:'创建你的工作台', setupCopy:'设置一个密码，之后用它登录。', setupPassword:'设置密码（至少 8 位）', confirmPassword:'再次输入密码', createWorkspace:'创建工作台', loginTitle:'欢迎回来', loginCopy:'输入工作台密码继续。', signIn:'登录', password:'密码', passwordHint:'你的密码只用于此工作台登录。',
      searchTitle:'搜索结果', noResults:'没有找到匹配的内容。', noSearch:'输入关键词，搜索待办和身份。', selectIdentity:'选择一个身份', taskHint:'把它放进合适的身份，稍后可以再调整。', identityDetails:'身份信息', editIdentity:'编辑身份', newIdentity:'新建身份', saveChanges:'保存更改', settingsTitle:'工作台设置', doneLabel:'已完成', overdue:'已逾期', dueSoon:'即将到期', openTasks:'未完成', allTasks:'全部待办', completedTasks:'已完成', todayAt:'今天', searchPlaceholder:'搜索内容、待办、身份…', greeting:'在不同的角色中，成为更完整的自己', overviewEmpty:'目前还没有身份计划，创建一个身份开始整理。', identityEmpty:'为这个身份添加第一项待办。', noDescription:'为这个身份添加一段简短描述。', logoutFailed:'退出失败，请再试一次。', authShort:'密码至少需要 8 个字符。', authMismatch:'两次输入的密码不一致。', nameRequired:'请填写工作台名称。', taskRequired:'请填写待办内容。', identityRequired:'请填写身份名称。', weeklyGoalHint:'用于显示每周进展。', customColor:'自定义', identityColorHint:'只影响这个身份的标识色，成功、警告等状态色保持固定。', deleting:'正在删除…', saving:'正在保存…', generating:'正在整理…', addFirstTask:'添加第一项待办', edit:'编辑', close:'关闭', openIdentity:'打开身份', appTagline:'你的计划，在这里汇聚', allIdentities:'所有身份', searchEmpty:'试试其他关键词。', taskCount:'项待办', taskAddedTo:'已加入', summaryIntro:'你有 {open} 项待处理，已完成 {done} 项。', summaryPriority:'优先安排「{task}」，为本周重点留出时间。', summaryClear:'目前没有未完成待办，做得不错。', workbench:'工作台', setGeneral:'通用', setGeneralSub:'界面语言等基础偏好。', setAppearance:'外观', setAppearanceSub:'主题与配色。', themeAuto:'自动·橙金', themeLight:'浅色·橙金', themeNight:'黑夜·橙金', themePack:'主题包', themePackSub:'来自 themes/ 的 BACK/3 主题包，切换后立即生效。', themePackDefault:'默认外观', themePackLight:'浅色', themePackDark:'深色', setStorage:'存储与网盘', setStorageSub:'网盘服务连接状态。', setStorageAdminOnly:'仅管理员可查看网盘状态。', setStorageReady:'服务就绪', setStorageDown:'未就绪', setStorageChecking:'检测中…', setStorageHint:'网盘服务未启动，入口暂时隐藏；服务启动后这里会自动显示打开入口。', setAccount:'账号与设备', setAccountSub:'登录信息与已信任设备。', setAccountName:'用户名', setAccountRole:'角色', setAccountAdmin:'管理员', setAccountMember:'普通账号', setAccountDevice:'当前设备', setAccountTrusted:'已信任设备', setAccountTrustedSub:'查看并撤销不再使用的浏览器。', setAccountTrustedBtn:'账号与设备', setNotifications:'通知', setNotificationsSub:'本设备后台推送状态。', setEkko:'Ekko 会话', setEkkoSub:'工作台与 Ekko 的专用会话清单。', ekkoSessionEmpty:'还没有专用会话。便签整理或身份对话用过后会自动出现在这里。', ekkoRebuild:'重建', ekkoRebuilt:'已重建映射，下次使用将开启全新会话。', ekkoSessionsLoadFailed:'会话清单读取失败。', setAbout:'关于', setAboutBrand:'品牌', setAboutVersion:'前端版本', setAboutRuntime:'运行说明', setAboutRuntimeValue:'个人工作台 · 本地服务'
    },
    en: {
      overview:'Overview', overviewSubtitle:'Plans and tasks across your identities, brought together by AI', aiOverview:'Overview AI', aiAggregated:'Plans and unfinished tasks from every identity, in one place.', aiConfigured:'Connected', aiUnconfigured:'Not connected', aiLocal:'Local overview', viewDetails:'View details', runAI:'Get suggestions', configureAI:'Connect AI',
      pendingTasks:'To do', all:'All', weeklyPlan:'Identity plans', allPlans:'View all', weekPlan:'This week', completed:'Completed', remaining:'Remaining', progress:'Progress', addTask:'Add task', addIdentity:'Add identity', globalSearch:'Search', notifications:'Notifications', settings:'Settings', home:'Home', identities:'Identities', search:'Search', me:'Me',
      today:'Today', tomorrow:'Tomorrow', yesterday:'Yesterday', noTasks:'Nothing waiting on you', emptyTasks:'You’re all caught up. Add a task whenever you’re ready.', markDone:'Mark complete', postpone:'Postpone', moveToIdentity:'Move to identity', inThreeDays:'In 3 days', nextWeek:'Next week', clearDue:'Clear date', undoAction:'Undo', quickAddPlaceholder:'tomorrow 3pm send the report #work', quickAddHint:'Enter to create · #identity to pick one', quickAddNoDue:'No due date', quickAddMore:'More options', quickAddEmpty:'Type something first', undo:'Reopen task', delete:'Delete', cancel:'Cancel', save:'Save', title:'Name', taskTitle:'Task', identity:'Identity', dueAt:'Due date', description:'Description', identityName:'Identity name', weeklyGoal:'Weekly goal',
      taskCreated:'Task added', taskUpdated:'Task updated', taskDeleted:'Task deleted', identityCreated:'Identity created', identityUpdated:'Identity updated', identityDeleted:'Identity deleted', settingsSaved:'Settings saved', taskDeleteConfirm:'Delete this task?', identityDeleteConfirm:'Delete this identity and all its tasks? This cannot be undone.',
      language:'Interface language', aiSettings:'AI service', provider:'Service name', baseUrl:'API base URL', model:'Model', apiKey:'API key', apiKeyPlaceholder:'Enter the API key from your provider', apiKeyKeep:'Leave blank to keep the current key', saveAI:'Save AI settings', clearAI:'Remove AI settings', aiSaved:'AI settings saved', aiCleared:'AI settings removed', aiMissing:'Connect an AI service first', aiResult:'Suggestions for this week', aiFailed:'Could not get suggestions right now', localSummary:'This overview is based on your current tasks. Connect an AI service in Settings for tailored suggestions.',
      logout:'Sign out', logoutConfirm:'Sign out of this workbench?', setupTitle:'Create your workbench', setupCopy:'Set a password to use when you sign in.', setupPassword:'Create password (at least 8 characters)', confirmPassword:'Confirm password', createWorkspace:'Create workbench', loginTitle:'Welcome back', loginCopy:'Enter your workbench password to continue.', signIn:'Sign in', password:'Password', passwordHint:'Your password is used to sign in to this workbench.',
      searchTitle:'Search results', noResults:'No matches found.', noSearch:'Search tasks and identities by keyword.', selectIdentity:'Choose an identity', taskHint:'Choose where this task belongs. You can change it later.', identityDetails:'Identity details', editIdentity:'Edit identity', newIdentity:'New identity', saveChanges:'Save changes', settingsTitle:'Workspace settings', doneLabel:'Done', overdue:'Overdue', dueSoon:'Due soon', openTasks:'Open', allTasks:'All tasks', completedTasks:'Completed', todayAt:'Today', searchPlaceholder:'Search tasks, plans, identities…', greeting:'Grow into every role you play', overviewEmpty:'No identity plans yet. Add an identity to get started.', identityEmpty:'Add the first task for this identity.', noDescription:'Add a short description for this identity.', logoutFailed:'Could not sign out. Please try again.', authShort:'Use at least 8 characters for your password.', authMismatch:'The passwords do not match.', nameRequired:'Enter a workspace name.', taskRequired:'Enter a task.', identityRequired:'Enter an identity name.', weeklyGoalHint:'Used to show weekly progress.', customColor:'Custom', identityColorHint:'Tints this identity’s tag and icon. Status colours stay fixed.', deleting:'Deleting…', saving:'Saving…', generating:'Working…', addFirstTask:'Add your first task', edit:'Edit', close:'Close', openIdentity:'Open identity', appTagline:'Your plans, gathered in one place', allIdentities:'All identities', searchEmpty:'Try another search term.', taskCount:'tasks', taskAddedTo:'Added to', summaryIntro:'You have {open} open tasks and {done} completed.', summaryPriority:'Prioritize “{task}” and save time for this week’s focus.', summaryClear:'Nothing is waiting on you right now. Nice work.', workbench:'Workbench', setGeneral:'General', setGeneralSub:'Language and basic preferences.', setAppearance:'Appearance', setAppearanceSub:'Theme and colours.', themeAuto:'Auto · amber', themeLight:'Light · amber', themeNight:'Night · amber', themePack:'Theme packs', themePackSub:'BACK/3 packs installed under themes/. Changes apply immediately.', themePackDefault:'Default look', themePackLight:'Light', themePackDark:'Dark', setStorage:'Storage & drive', setStorageSub:'Drive service connection state.', setStorageAdminOnly:'Only admins can see the drive status.', setStorageReady:'Service ready', setStorageDown:'Not ready', setStorageChecking:'Checking…', setStorageHint:'The drive service is not running, so its entry is hidden. It will appear here once the service is up.', setAccount:'Account & devices', setAccountSub:'Sign-in info and trusted devices.', setAccountName:'Username', setAccountRole:'Role', setAccountAdmin:'Admin', setAccountMember:'Member', setAccountDevice:'This device', setAccountTrusted:'Trusted devices', setAccountTrustedSub:'Review and revoke browsers you no longer use.', setAccountTrustedBtn:'Account & devices', setNotifications:'Notifications', setNotificationsSub:'Background push state for this device.', setEkko:'Ekko sessions', setEkkoSub:'Dedicated Ekko sessions used by the workbench.', ekkoSessionEmpty:'No dedicated sessions yet. They appear here after you use notes-organize or identity chats.', ekkoRebuild:'Rebuild', ekkoRebuilt:'Mapping reset; a fresh session starts on next use.', ekkoSessionsLoadFailed:'Could not load the session list.', setAbout:'About', setAboutBrand:'Brand', setAboutVersion:'Front-end version', setAboutRuntime:'Runtime', setAboutRuntimeValue:'Personal workbench · local service'
    },
    ja: {
      overview:'全体 overview', overviewSubtitle:'複数の役割の計画とタスクをまとめます', aiOverview:'概要 AI', aiAggregated:'すべての役割の計画と未完了タスクをまとめました。', aiConfigured:'接続済み', aiUnconfigured:'未接続', aiLocal:'ローカル概要', viewDetails:'詳細を見る', runAI:'提案を生成', configureAI:'AI を接続', pendingTasks:'未完了タスク', all:'すべて', weeklyPlan:'役割ごとの計画', allPlans:'すべて見る', weekPlan:'今週の計画', completed:'完了', remaining:'未完了', progress:'進捗', addTask:'タスクを追加', addIdentity:'役割を追加', globalSearch:'検索', notifications:'通知', settings:'設定', home:'ホーム', identities:'役割', search:'検索', me:'マイページ',
      today:'今日', tomorrow:'明日', yesterday:'昨日', noTasks:'未完了タスクはありません', emptyTasks:'すべて完了しました。必要なときにタスクを追加できます。', markDone:'完了にする', postpone:'延期', moveToIdentity:'役割へ移動', inThreeDays:'3日後', nextWeek:'来週', clearDue:'日付をクリア', undoAction:'元に戻す', quickAddPlaceholder:'明日15時 週報を提出 #仕事', quickAddHint:'Enter で作成 · #役割 で指定', quickAddNoDue:'期限なし', quickAddMore:'その他のオプション', quickAddEmpty:'何か入力してください', undo:'未完了に戻す', delete:'削除', cancel:'キャンセル', save:'保存', title:'名前', taskTitle:'タスク', identity:'役割', dueAt:'期限', description:'説明', identityName:'役割名', weeklyGoal:'週間目標', taskCreated:'タスクを追加しました', taskUpdated:'タスクを更新しました', taskDeleted:'タスクを削除しました', identityCreated:'役割を作成しました', identityUpdated:'役割を更新しました', identityDeleted:'役割を削除しました', settingsSaved:'設定を保存しました', taskDeleteConfirm:'このタスクを削除しますか？', identityDeleteConfirm:'この役割とすべてのタスクを削除しますか？元に戻せません。',
      language:'表示言語', aiSettings:'AI サービス', provider:'サービス名', baseUrl:'API ベース URL', model:'モデル', apiKey:'API キー', apiKeyPlaceholder:'プロバイダーの API キーを入力', apiKeyKeep:'現在のキーを保持するには空欄のままにします', saveAI:'AI 設定を保存', clearAI:'AI 設定を削除', aiSaved:'AI 設定を保存しました', aiCleared:'AI 設定を削除しました', aiMissing:'先に AI サービスを接続してください', aiResult:'今週の提案', aiFailed:'提案を取得できませんでした', localSummary:'現在のタスクから作成した概要です。設定で AI サービスを接続すると、提案を生成できます。',
      logout:'ログアウト', logoutConfirm:'このワークスペースからログアウトしますか？', setupTitle:'ワークスペースを作成', setupCopy:'ログイン用のパスワードを設定します。', setupPassword:'パスワードを設定（8文字以上）', confirmPassword:'パスワードを再入力', createWorkspace:'作成', loginTitle:'おかえりなさい', loginCopy:'パスワードを入力してください。', signIn:'ログイン', password:'パスワード', passwordHint:'このワークスペースへのログインに使用します。',
      searchTitle:'検索結果', noResults:'一致する項目がありません。', noSearch:'タスクや役割を検索します。', selectIdentity:'役割を選択', taskHint:'タスクの所属先を選択します。後から変更できます。', identityDetails:'役割の詳細', editIdentity:'役割を編集', newIdentity:'新しい役割', saveChanges:'変更を保存', settingsTitle:'ワークスペース設定', doneLabel:'完了', overdue:'期限切れ', dueSoon:'期限間近', openTasks:'未完了', allTasks:'すべてのタスク', completedTasks:'完了', todayAt:'今日', searchPlaceholder:'タスク、計画、役割を検索…', greeting:'さまざまな役割で、より自分らしく', overviewEmpty:'役割がまだありません。追加して始めましょう。', identityEmpty:'この役割に最初のタスクを追加します。', noDescription:'役割の説明を追加します。', logoutFailed:'ログアウトできませんでした。もう一度お試しください。', authShort:'パスワードは8文字以上にしてください。', authMismatch:'パスワードが一致しません。', nameRequired:'ワークスペース名を入力してください。', taskRequired:'タスクを入力してください。', identityRequired:'役割名を入力してください。', weeklyGoalHint:'週間の進捗表示に使用します。', customColor:'カスタム', identityColorHint:'この役割のタグとアイコンの色だけを変えます。状態色は変わりません。', deleting:'削除中…', saving:'保存中…', generating:'作成中…', addFirstTask:'最初のタスクを追加', edit:'編集', close:'閉じる', openIdentity:'役割を開く', appTagline:'計画をひとつに', allIdentities:'すべての役割', searchEmpty:'別のキーワードを試してください。', taskCount:'件', taskAddedTo:'追加先', summaryIntro:'未完了 {open} 件、完了 {done} 件です。', summaryPriority:'「{task}」を優先し、今週の重点に時間を確保しましょう。', summaryClear:'未完了タスクはありません。順調です。', workbench:'ワークスペース', setGeneral:'一般', setGeneralSub:'言語などの基本設定。', setAppearance:'外観', setAppearanceSub:'テーマと配色。', themeAuto:'自動・アンバー', themeLight:'ライト・アンバー', themeNight:'ナイト・アンバー', setStorage:'ストレージとドライブ', setStorageSub:'ドライブサービスの接続状態。', setStorageAdminOnly:'ドライブ状態は管理者のみ表示できます。', setStorageReady:'サービス稼働中', setStorageDown:'未稼働', setStorageChecking:'確認中…', setStorageHint:'ドライブサービスが起動していないため入口は非表示です。起動後にここへ表示されます。', setAccount:'アカウントとデバイス', setAccountSub:'サインイン情報と信頼済みデバイス。', setAccountName:'ユーザー名', setAccountRole:'役割', setAccountAdmin:'管理者', setAccountMember:'一般', setAccountDevice:'このデバイス', setAccountTrusted:'信頼済みデバイス', setAccountTrustedSub:'使用していないブラウザーを確認・取り消し。', setAccountTrustedBtn:'アカウントとデバイス', setNotifications:'通知', setNotificationsSub:'この端末のバックグラウンド通知状態。', setAbout:'について', setAboutBrand:'ブランド', setAboutVersion:'フロントエンド版', setAboutRuntime:'ランタイム', setAboutRuntimeValue:'個人ワークベンチ・ローカルサービス'
    },
    ko: {
      overview:'전체 보기', overviewSubtitle:'여러 역할의 계획과 할 일을 한곳에 모아요', aiOverview:'전체 요약 AI', aiAggregated:'모든 역할의 계획과 미완료 항목을 모았습니다.', aiConfigured:'연결됨', aiUnconfigured:'연결 안 됨', aiLocal:'로컬 요약', viewDetails:'자세히 보기', runAI:'제안 받기', configureAI:'AI 연결', pendingTasks:'할 일', all:'전체', weeklyPlan:'역할별 계획', allPlans:'모두 보기', weekPlan:'이번 주 계획', completed:'완료', remaining:'남음', progress:'진행률', addTask:'할 일 추가', addIdentity:'역할 추가', globalSearch:'검색', notifications:'알림', settings:'설정', home:'홈', identities:'역할', search:'검색', me:'내 정보',
      today:'오늘', tomorrow:'내일', yesterday:'어제', noTasks:'남은 할 일이 없어요', emptyTasks:'모든 일을 마쳤어요. 필요할 때 새 할 일을 추가하세요.', markDone:'완료로 표시', postpone:'미루기', moveToIdentity:'역할로 이동', inThreeDays:'3일 뒤', nextWeek:'다음 주', clearDue:'날짜 지우기', undoAction:'실행 취소', quickAddPlaceholder:'내일 오후 3시 보고서 제출 #업무', quickAddHint:'Enter로 생성 · #역할 로 지정', quickAddNoDue:'마감 없음', quickAddMore:'추가 옵션', quickAddEmpty:'먼저 입력하세요', undo:'미완료로 되돌리기', delete:'삭제', cancel:'취소', save:'저장', title:'이름', taskTitle:'할 일', identity:'역할', dueAt:'마감 시간', description:'설명', identityName:'역할 이름', weeklyGoal:'주간 목표', taskCreated:'할 일을 추가했어요', taskUpdated:'할 일을 수정했어요', taskDeleted:'할 일을 삭제했어요', identityCreated:'역할을 만들었어요', identityUpdated:'역할을 수정했어요', identityDeleted:'역할을 삭제했어요', settingsSaved:'설정을 저장했어요', taskDeleteConfirm:'이 할 일을 삭제할까요?', identityDeleteConfirm:'이 역할과 모든 할 일을 삭제할까요? 되돌릴 수 없어요.',
      language:'화면 언어', aiSettings:'AI 서비스', provider:'서비스 이름', baseUrl:'API 기본 주소', model:'모델', apiKey:'API 키', apiKeyPlaceholder:'서비스 제공자의 API 키 입력', apiKeyKeep:'기존 키를 유지하려면 비워 두세요', saveAI:'AI 설정 저장', clearAI:'AI 설정 삭제', aiSaved:'AI 설정을 저장했어요', aiCleared:'AI 설정을 삭제했어요', aiMissing:'먼저 AI 서비스를 연결하세요', aiResult:'이번 주 제안', aiFailed:'제안을 가져오지 못했어요', localSummary:'현재 할 일을 바탕으로 정리한 요약이에요. 설정에서 AI 서비스를 연결해 맞춤 제안을 받아보세요.',
      logout:'로그아웃', logoutConfirm:'이 워크스페이스에서 로그아웃할까요?', setupTitle:'워크스페이스 만들기', setupCopy:'로그인할 때 사용할 비밀번호를 설정하세요.', setupPassword:'비밀번호 설정 (8자 이상)', confirmPassword:'비밀번호 확인', createWorkspace:'워크스페이스 만들기', loginTitle:'다시 오셨네요', loginCopy:'워크스페이스 비밀번호를 입력하세요.', signIn:'로그인', password:'비밀번호', passwordHint:'이 워크스페이스에 로그인할 때 사용해요.',
      searchTitle:'검색 결과', noResults:'일치하는 항목이 없어요.', noSearch:'할 일과 역할을 검색해 보세요.', selectIdentity:'역할 선택', taskHint:'할 일이 속할 역할을 선택하세요. 나중에 바꿀 수 있어요.', identityDetails:'역할 정보', editIdentity:'역할 수정', newIdentity:'새 역할', saveChanges:'변경 저장', settingsTitle:'워크스페이스 설정', doneLabel:'완료', overdue:'기한 지남', dueSoon:'마감 임박', openTasks:'미완료', allTasks:'모든 할 일', completedTasks:'완료됨', todayAt:'오늘', searchPlaceholder:'할 일, 계획, 역할 검색…', greeting:'다양한 역할 속에서 더 온전한 나로', overviewEmpty:'아직 역할이 없어요. 역할을 추가해 시작하세요.', identityEmpty:'이 역할의 첫 할 일을 추가하세요.', noDescription:'역할에 대한 짧은 설명을 추가하세요.', logoutFailed:'로그아웃할 수 없어요. 다시 시도하세요.', authShort:'비밀번호는 8자 이상이어야 해요.', authMismatch:'비밀번호가 일치하지 않아요.', nameRequired:'워크스페이스 이름을 입력하세요.', taskRequired:'할 일을 입력하세요.', identityRequired:'역할 이름을 입력하세요.', weeklyGoalHint:'주간 진행률을 표시할 때 사용해요.', customColor:'사용자 지정', identityColorHint:'이 역할의 태그와 아이콘 색만 바꿔요. 상태 색은 그대로예요.', deleting:'삭제 중…', saving:'저장 중…', generating:'정리 중…', addFirstTask:'첫 할 일 추가', edit:'수정', close:'닫기', openIdentity:'역할 열기', appTagline:'계획을 한곳에 모아요', allIdentities:'모든 역할', searchEmpty:'다른 검색어를 입력해 보세요.', taskCount:'개', taskAddedTo:'추가됨', summaryIntro:'미완료 {open}개, 완료 {done}개예요.', summaryPriority:'“{task}”을(를) 먼저 하고 이번 주 중요한 일에 시간을 남겨 두세요.', summaryClear:'미완료 할 일이 없어요. 잘하고 있어요.', workbench:'워크스페이스', setGeneral:'일반', setGeneralSub:'언어 등 기본 설정.', setAppearance:'외관', setAppearanceSub:'테마와 색상.', themeAuto:'자동 · 엄버', themeLight:'라이트 · 엄버', themeNight:'나이트 · 엄버', setStorage:'저장소 및 드라이브', setStorageSub:'드라이브 서비스 연결 상태.', setStorageAdminOnly:'드라이브 상태는 관리자만 볼 수 있어요.', setStorageReady:'서비스 준비됨', setStorageDown:'준비 안 됨', setStorageChecking:'확인 중…', setStorageHint:'드라이브 서비스가 실행 중이 아니어 입구가 숨겨져 있어요. 서비스가 시작되면 여기에 표시됨', setAccount:'계정과 기기', setAccountSub:'계정 정보와 신뢰된 기기.', setAccountName:'사용자이름', setAccountRole:'역할', setAccountAdmin:'관리자', setAccountMember:'일반', setAccountDevice:'이 기기', setAccountTrusted:'신뢰된 기기', setAccountTrustedSub:'사용하지 않는 브라우저를 확인하고 취소.', setAccountTrustedBtn:'계정과 기기', setNotifications:'알림', setNotificationsSub:'이 기기의 백그라운드 푸시 상태.', setAbout:'정보', setAboutBrand:'브랜드', setAboutVersion:'프론트 버전', setAboutRuntime:'실행 환경', setAboutRuntimeValue:'개인 워크벤치 · 로컬 서비스'
    },
    fr: {
      overview:'Vue d’ensemble', overviewSubtitle:'Vos projets et tâches réunis, tous rôles confondus', aiOverview:'Assistant général', aiAggregated:'Les projets et tâches à terminer de chaque rôle sont réunis ici.', aiConfigured:'Connecté', aiUnconfigured:'Non connecté', aiLocal:'Résumé local', viewDetails:'Voir les détails', runAI:'Obtenir des conseils', configureAI:'Connecter l’IA', pendingTasks:'À faire', all:'Tout', weeklyPlan:'Projets par rôle', allPlans:'Tout voir', weekPlan:'Cette semaine', completed:'Terminés', remaining:'Restants', progress:'Progression', addTask:'Ajouter une tâche', addIdentity:'Ajouter un rôle', globalSearch:'Recherche', notifications:'Notifications', settings:'Paramètres', home:'Accueil', identities:'Rôles', search:'Recherche', me:'Mon espace',
      today:'Aujourd’hui', tomorrow:'Demain', yesterday:'Hier', noTasks:'Rien en attente', emptyTasks:'Tout est à jour. Ajoutez une tâche quand vous le souhaitez.', markDone:'Marquer comme terminée', postpone:'Reporter', moveToIdentity:'Déplacer vers un rôle', inThreeDays:'Dans 3 jours', nextWeek:'Semaine prochaine', clearDue:'Effacer la date', undoAction:'Annuler', quickAddPlaceholder:'demain 15h envoyer le rapport #travail', quickAddHint:'Entrée pour créer · #rôle pour choisir', quickAddNoDue:'Sans échéance', quickAddMore:"Plus d'options", quickAddEmpty:'Saisissez quelque chose', undo:'Rouvrir la tâche', delete:'Supprimer', cancel:'Annuler', save:'Enregistrer', title:'Nom', taskTitle:'Tâche', identity:'Rôle', dueAt:'Échéance', description:'Description', identityName:'Nom du rôle', weeklyGoal:'Objectif hebdomadaire', taskCreated:'Tâche ajoutée', taskUpdated:'Tâche modifiée', taskDeleted:'Tâche supprimée', identityCreated:'Rôle créé', identityUpdated:'Rôle modifié', identityDeleted:'Rôle supprimé', settingsSaved:'Paramètres enregistrés', taskDeleteConfirm:'Supprimer cette tâche ?', identityDeleteConfirm:'Supprimer ce rôle et toutes ses tâches ? Cette action est irréversible.',
      language:'Langue de l’interface', aiSettings:'Service IA', provider:'Nom du service', baseUrl:'URL de base de l’API', model:'Modèle', apiKey:'Clé API', apiKeyPlaceholder:'Saisissez la clé API de votre fournisseur', apiKeyKeep:'Laissez vide pour conserver la clé actuelle', saveAI:'Enregistrer la configuration IA', clearAI:'Supprimer la configuration IA', aiSaved:'Configuration IA enregistrée', aiCleared:'Configuration IA supprimée', aiMissing:'Connectez d’abord un service IA', aiResult:'Conseils pour la semaine', aiFailed:'Impossible d’obtenir des conseils pour le moment', localSummary:'Cet aperçu est basé sur vos tâches actuelles. Connectez un service IA dans les paramètres pour des suggestions personnalisées.',
      logout:'Déconnexion', logoutConfirm:'Se déconnecter de cet espace ?', setupTitle:'Créer votre espace', setupCopy:'Choisissez un mot de passe pour vous connecter.', setupPassword:'Créer un mot de passe (8 caractères minimum)', confirmPassword:'Confirmer le mot de passe', createWorkspace:'Créer l’espace', loginTitle:'Ravi de vous revoir', loginCopy:'Saisissez votre mot de passe pour continuer.', signIn:'Se connecter', password:'Mot de passe', passwordHint:'Il sert uniquement à accéder à cet espace.',
      searchTitle:'Résultats', noResults:'Aucun résultat.', noSearch:'Recherchez des tâches et des rôles.', selectIdentity:'Choisir un rôle', taskHint:'Choisissez le rôle auquel appartient cette tâche. Vous pourrez le modifier plus tard.', identityDetails:'Détails du rôle', editIdentity:'Modifier le rôle', newIdentity:'Nouveau rôle', saveChanges:'Enregistrer les modifications', settingsTitle:'Paramètres de l’espace', doneLabel:'Terminé', overdue:'En retard', dueSoon:'Bientôt dû', openTasks:'En cours', allTasks:'Toutes les tâches', completedTasks:'Terminées', todayAt:'Aujourd’hui', searchPlaceholder:'Rechercher des tâches, projets, rôles…', greeting:'Devenir pleinement soi dans chaque rôle', overviewEmpty:'Aucun projet de rôle pour le moment. Ajoutez un rôle pour commencer.', identityEmpty:'Ajoutez la première tâche de ce rôle.', noDescription:'Ajoutez une courte description à ce rôle.', logoutFailed:'Déconnexion impossible. Réessayez.', authShort:'Choisissez au moins 8 caractères.', authMismatch:'Les mots de passe ne correspondent pas.', nameRequired:'Saisissez le nom de l’espace.', taskRequired:'Saisissez une tâche.', identityRequired:'Saisissez un nom de rôle.', weeklyGoalHint:'Sert à afficher la progression hebdomadaire.', customColor:'Personnalisée', identityColorHint:'Teinte l’étiquette et l’icône de ce rôle ; les couleurs d’état restent fixes.', deleting:'Suppression…', saving:'Enregistrement…', generating:'Préparation…', addFirstTask:'Ajouter la première tâche', edit:'Modifier', close:'Fermer', openIdentity:'Ouvrir le rôle', appTagline:'Vos projets, au même endroit', allIdentities:'Tous les rôles', searchEmpty:'Essayez un autre terme.', taskCount:'tâches', taskAddedTo:'Ajouté à', summaryIntro:'Vous avez {open} tâches en cours et {done} terminées.', summaryPriority:'Priorisez « {task} » et gardez du temps pour vos objectifs de la semaine.', summaryClear:'Aucune tâche en attente pour le moment. Bravo.', workbench:'Espace', setGeneral:'Général', setGeneralSub:'Langue et préférences de base.', setAppearance:'Apparence', setAppearanceSub:'Thème et couleurs.', themeAuto:'Auto · ambre', themeLight:'Clair · ambre', themeNight:'Nuit · ambre', setStorage:'Stockage et disque', setStorageSub:'État du service de disque.', setStorageAdminOnly:'Seuls les administrateurs voient l’état du disque.', setStorageReady:'Service prêt', setStorageDown:'Non prêt', setStorageChecking:'Vérification…', setStorageHint:'Le service de disque n’est pas démarré : l’entrée est masquée. Elle apparaîtra ici une fois le service lancé.', setAccount:'Compte et appareils', setAccountSub:'Infos de connexion et appareils de confiance.', setAccountName:'Nom d’utilisateur', setAccountRole:'Rôle', setAccountAdmin:'Administrateur', setAccountMember:'Membre', setAccountDevice:'Cet appareil', setAccountTrusted:'Appareils de confiance', setAccountTrustedSub:'Vérifiez et révoquez les navigateurs inutilisés.', setAccountTrustedBtn:'Compte et appareils', setNotifications:'Notifications', setNotificationsSub:'État des notifications en arrière-plan.', setAbout:'À propos', setAboutBrand:'Marque', setAboutVersion:'Version front', setAboutRuntime:'Exécution', setAboutRuntimeValue:'Espace personnel · service local'
    },
    es: {
      overview:'Resumen', overviewSubtitle:'Planes y tareas de todas tus identidades, reunidos por IA', aiOverview:'IA de resumen', aiAggregated:'Aquí están los planes y tareas pendientes de cada identidad.', aiConfigured:'Conectada', aiUnconfigured:'Sin conectar', aiLocal:'Resumen local', viewDetails:'Ver detalles', runAI:'Obtener sugerencias', configureAI:'Conectar IA', pendingTasks:'Pendientes', all:'Todo', weeklyPlan:'Planes por identidad', allPlans:'Ver todos', weekPlan:'Esta semana', completed:'Completadas', remaining:'Pendientes', progress:'Progreso', addTask:'Añadir tarea', addIdentity:'Añadir identidad', globalSearch:'Buscar', notifications:'Notificaciones', settings:'Ajustes', home:'Inicio', identities:'Identidades', search:'Buscar', me:'Mi espacio',
      today:'Hoy', tomorrow:'Mañana', yesterday:'Ayer', noTasks:'No tienes tareas pendientes', emptyTasks:'Todo está al día. Añade una tarea cuando quieras.', markDone:'Marcar como completada', postpone:'Posponer', moveToIdentity:'Mover a identidad', inThreeDays:'En 3 días', nextWeek:'Próxima semana', clearDue:'Borrar fecha', undoAction:'Deshacer', quickAddPlaceholder:'mañana 15:00 enviar el informe #trabajo', quickAddHint:'Enter para crear · #identidad para elegir', quickAddNoDue:'Sin fecha límite', quickAddMore:'Más opciones', quickAddEmpty:'Escribe algo primero', undo:'Reabrir tarea', delete:'Eliminar', cancel:'Cancelar', save:'Guardar', title:'Nombre', taskTitle:'Tarea', identity:'Identidad', dueAt:'Fecha límite', description:'Descripción', identityName:'Nombre de identidad', weeklyGoal:'Objetivo semanal', taskCreated:'Tarea añadida', taskUpdated:'Tarea actualizada', taskDeleted:'Tarea eliminada', identityCreated:'Identidad creada', identityUpdated:'Identidad actualizada', identityDeleted:'Identidad eliminada', settingsSaved:'Ajustes guardados', taskDeleteConfirm:'¿Eliminar esta tarea?', identityDeleteConfirm:'¿Eliminar esta identidad y todas sus tareas? No se puede deshacer.',
      language:'Idioma de la interfaz', aiSettings:'Servicio de IA', provider:'Nombre del servicio', baseUrl:'URL base de API', model:'Modelo', apiKey:'Clave de API', apiKeyPlaceholder:'Introduce la clave de API de tu proveedor', apiKeyKeep:'Déjalo vacío para conservar la clave actual', saveAI:'Guardar ajustes de IA', clearAI:'Quitar ajustes de IA', aiSaved:'Ajustes de IA guardados', aiCleared:'Ajustes de IA eliminados', aiMissing:'Conecta primero un servicio de IA', aiResult:'Sugerencias para esta semana', aiFailed:'No se pudieron obtener sugerencias', localSummary:'Este resumen se basa en tus tareas actuales. Conecta un servicio de IA en Ajustes para obtener sugerencias personalizadas.',
      logout:'Cerrar sesión', logoutConfirm:'¿Cerrar sesión de este espacio?', setupTitle:'Crea tu espacio', setupCopy:'Elige una contraseña para iniciar sesión.', setupPassword:'Crear contraseña (mínimo 8 caracteres)', confirmPassword:'Confirmar contraseña', createWorkspace:'Crear espacio', loginTitle:'Qué bueno verte de nuevo', loginCopy:'Introduce la contraseña de tu espacio.', signIn:'Iniciar sesión', password:'Contraseña', passwordHint:'Se usa para iniciar sesión en este espacio.',
      searchTitle:'Resultados', noResults:'No se encontraron coincidencias.', noSearch:'Busca tareas e identidades.', selectIdentity:'Elige una identidad', taskHint:'Elige a qué identidad pertenece la tarea. Puedes cambiarlo luego.', identityDetails:'Detalles de identidad', editIdentity:'Editar identidad', newIdentity:'Nueva identidad', saveChanges:'Guardar cambios', settingsTitle:'Ajustes del espacio', doneLabel:'Hecho', overdue:'Atrasada', dueSoon:'Próxima', openTasks:'Pendientes', allTasks:'Todas las tareas', completedTasks:'Completadas', todayAt:'Hoy', searchPlaceholder:'Buscar tareas, planes e identidades…', greeting:'Crece en cada uno de tus roles', overviewEmpty:'Aún no hay planes. Añade una identidad para empezar.', identityEmpty:'Añade la primera tarea de esta identidad.', noDescription:'Añade una breve descripción a esta identidad.', logoutFailed:'No se pudo cerrar sesión. Inténtalo de nuevo.', authShort:'La contraseña debe tener al menos 8 caracteres.', authMismatch:'Las contraseñas no coinciden.', nameRequired:'Introduce el nombre del espacio.', taskRequired:'Introduce una tarea.', identityRequired:'Introduce un nombre de identidad.', weeklyGoalHint:'Se usa para mostrar el progreso semanal.', customColor:'Personalizado', identityColorHint:'Tiñe la etiqueta y el icono de este rol; los colores de estado no cambian.', deleting:'Eliminando…', saving:'Guardando…', generating:'Preparando…', addFirstTask:'Añadir primera tarea', edit:'Editar', close:'Cerrar', openIdentity:'Abrir identidad', appTagline:'Tus planes, en un solo lugar', allIdentities:'Todas las identidades', searchEmpty:'Prueba con otra palabra.', taskCount:'tareas', taskAddedTo:'Añadido a', summaryIntro:'Tienes {open} tareas pendientes y {done} completadas.', summaryPriority:'Prioriza «{task}» y reserva tiempo para lo más importante de esta semana.', summaryClear:'No tienes tareas pendientes ahora. ¡Buen trabajo!', workbench:'Espacio', setGeneral:'General', setGeneralSub:'Idioma y preferencias básicas.', setAppearance:'Apariencia', setAppearanceSub:'Tema y colores.', themeAuto:'Auto · ámbar', themeLight:'Claro · ámbar', themeNight:'Noche · ámbar', setStorage:'Almacenamiento y disco', setStorageSub:'Estado del servicio de disco.', setStorageAdminOnly:'Solo los administradores ven el estado del disco.', setStorageReady:'Servicio listo', setStorageDown:'No listo', setStorageChecking:'Comprobando…', setStorageHint:'El servicio de disco no está activo, por lo que su acceso está oculto. Aparecerá aquí cuando el servicio arranque.', setAccount:'Cuenta y dispositivos', setAccountSub:'Datos de acceso y dispositivos de confianza.', setAccountName:'Usuario', setAccountRole:'Rol', setAccountAdmin:'Administrador', setAccountMember:'Miembro', setAccountDevice:'Este dispositivo', setAccountTrusted:'Dispositivos de confianza', setAccountTrustedSub:'Revisa y revoca navegadores que ya no uses.', setAccountTrustedBtn:'Cuenta y dispositivos', setNotifications:'Avisos', setNotificationsSub:'Estado de los avisos en segundo plano.', setAbout:'Acerca de', setAboutBrand:'Marca', setAboutVersion:'Versión front', setAboutRuntime:'Entorno', setAboutRuntimeValue:'Espacio personal · servicio local'
    },
    de: {
      overview:'Übersicht', overviewSubtitle:'Pläne und Aufgaben aus allen Lebensbereichen, zentral gesammelt', aiOverview:'KI-Übersicht', aiAggregated:'Pläne und offene Aufgaben aus allen Bereichen an einem Ort.', aiConfigured:'Verbunden', aiUnconfigured:'Nicht verbunden', aiLocal:'Lokale Übersicht', viewDetails:'Details ansehen', runAI:'Vorschläge abrufen', configureAI:'KI verbinden', pendingTasks:'Offene Aufgaben', all:'Alle', weeklyPlan:'Pläne nach Bereich', allPlans:'Alle ansehen', weekPlan:'Diese Woche', completed:'Erledigt', remaining:'Offen', progress:'Fortschritt', addTask:'Aufgabe hinzufügen', addIdentity:'Bereich hinzufügen', globalSearch:'Suche', notifications:'Mitteilungen', settings:'Einstellungen', home:'Start', identities:'Bereiche', search:'Suche', me:'Mein Bereich',
      today:'Heute', tomorrow:'Morgen', yesterday:'Gestern', noTasks:'Keine offenen Aufgaben', emptyTasks:'Alles erledigt. Füge bei Bedarf eine neue Aufgabe hinzu.', markDone:'Als erledigt markieren', postpone:'Verschieben', moveToIdentity:'In Bereich verschieben', inThreeDays:'In 3 Tagen', nextWeek:'Nächste Woche', clearDue:'Datum entfernen', undoAction:'Rückgängig', quickAddPlaceholder:'morgen 15 Uhr Bericht senden #arbeit', quickAddHint:'Enter zum Anlegen · #bereich zum Wählen', quickAddNoDue:'Keine Frist', quickAddMore:'Weitere Optionen', quickAddEmpty:'Zuerst etwas eingeben', undo:'Wieder öffnen', delete:'Löschen', cancel:'Abbrechen', save:'Speichern', title:'Name', taskTitle:'Aufgabe', identity:'Bereich', dueAt:'Fällig am', description:'Beschreibung', identityName:'Name des Bereichs', weeklyGoal:'Wochenziel', taskCreated:'Aufgabe hinzugefügt', taskUpdated:'Aufgabe aktualisiert', taskDeleted:'Aufgabe gelöscht', identityCreated:'Bereich erstellt', identityUpdated:'Bereich aktualisiert', identityDeleted:'Bereich gelöscht', settingsSaved:'Einstellungen gespeichert', taskDeleteConfirm:'Diese Aufgabe löschen?', identityDeleteConfirm:'Diesen Bereich samt allen Aufgaben löschen? Das lässt sich nicht rückgängig machen.',
      language:'Anzeigesprache', aiSettings:'KI-Dienst', provider:'Dienstname', baseUrl:'API-Basis-URL', model:'Modell', apiKey:'API-Schlüssel', apiKeyPlaceholder:'API-Schlüssel deines Anbieters eingeben', apiKeyKeep:'Leer lassen, um den aktuellen Schlüssel beizubehalten', saveAI:'KI-Einstellungen speichern', clearAI:'KI-Einstellungen entfernen', aiSaved:'KI-Einstellungen gespeichert', aiCleared:'KI-Einstellungen entfernt', aiMissing:'Verbinde zuerst einen KI-Dienst', aiResult:'Vorschläge für diese Woche', aiFailed:'Vorschläge konnten nicht abgerufen werden', localSummary:'Diese Übersicht basiert auf deinen aktuellen Aufgaben. Verbinde in den Einstellungen einen KI-Dienst für persönliche Vorschläge.',
      logout:'Abmelden', logoutConfirm:'Von diesem Arbeitsbereich abmelden?', setupTitle:'Arbeitsbereich erstellen', setupCopy:'Lege ein Passwort für die Anmeldung fest.', setupPassword:'Passwort erstellen (mindestens 8 Zeichen)', confirmPassword:'Passwort bestätigen', createWorkspace:'Arbeitsbereich erstellen', loginTitle:'Willkommen zurück', loginCopy:'Gib dein Arbeitsbereich-Passwort ein.', signIn:'Anmelden', password:'Passwort', passwordHint:'Damit meldest du dich in diesem Arbeitsbereich an.',
      searchTitle:'Suchergebnisse', noResults:'Keine Treffer gefunden.', noSearch:'Aufgaben und Bereiche durchsuchen.', selectIdentity:'Bereich auswählen', taskHint:'Wähle den passenden Bereich für diese Aufgabe. Du kannst ihn später ändern.', identityDetails:'Bereichsdetails', editIdentity:'Bereich bearbeiten', newIdentity:'Neuer Bereich', saveChanges:'Änderungen speichern', settingsTitle:'Einstellungen des Arbeitsbereichs', doneLabel:'Erledigt', overdue:'Überfällig', dueSoon:'Demnächst fällig', openTasks:'Offen', allTasks:'Alle Aufgaben', completedTasks:'Erledigt', todayAt:'Heute', searchPlaceholder:'Aufgaben, Pläne und Bereiche suchen…', greeting:'In jeder Rolle ein Stück mehr du selbst', overviewEmpty:'Noch keine Pläne. Füge einen Bereich hinzu, um zu starten.', identityEmpty:'Füge die erste Aufgabe für diesen Bereich hinzu.', noDescription:'Füge eine kurze Beschreibung für diesen Bereich hinzu.', logoutFailed:'Abmelden fehlgeschlagen. Bitte versuche es erneut.', authShort:'Das Passwort muss mindestens 8 Zeichen lang sein.', authMismatch:'Die Passwörter stimmen nicht überein.', nameRequired:'Gib einen Namen für den Arbeitsbereich ein.', taskRequired:'Gib eine Aufgabe ein.', identityRequired:'Gib einen Bereichsnamen ein.', weeklyGoalHint:'Wird für die Wochenfortschrittsanzeige verwendet.', customColor:'Eigene', identityColorHint:'Färbt Tag und Symbol dieser Rolle; Statusfarben bleiben unverändert.', deleting:'Wird gelöscht…', saving:'Wird gespeichert…', generating:'Wird vorbereitet…', addFirstTask:'Erste Aufgabe hinzufügen', edit:'Bearbeiten', close:'Schließen', openIdentity:'Bereich öffnen', appTagline:'Deine Pläne an einem Ort', allIdentities:'Alle Bereiche', searchEmpty:'Versuche einen anderen Suchbegriff.', taskCount:'Aufgaben', taskAddedTo:'Hinzugefügt zu', summaryIntro:'Du hast {open} offene und {done} erledigte Aufgaben.', summaryPriority:'Priorisiere „{task}“ und halte Zeit für die wichtigsten Aufgaben dieser Woche frei.', summaryClear:'Aktuell ist nichts offen. Gut gemacht.', workbench:'Arbeitsbereich', setGeneral:'Allgemein', setGeneralSub:'Sprache und Grundeinstellungen.', setAppearance:'Darstellung', setAppearanceSub:'Theme und Farben.', themeAuto:'Auto · Amber', themeLight:'Hell · Amber', themeNight:'Nacht · Amber', setStorage:'Speicher & Laufwerk', setStorageSub:'Verbindungsstatus des Laufwerksdienstes.', setStorageAdminOnly:'Nur Administratoren sehen den Laufwerksstatus.', setStorageReady:'Dienst bereit', setStorageDown:'Nicht bereit', setStorageChecking:'Prüfung…', setStorageHint:'Der Laufwerksdienst läuft nicht, daher ist der Einstieg ausgeblendet. Er erscheint hier, sobald der Dienst startet.', setAccount:'Konto & Geräte', setAccountSub:'Anmeldedaten und vertraute Geräte.', setAccountName:'Benutzername', setAccountRole:'Rolle', setAccountAdmin:'Administrator', setAccountMember:'Mitglied', setAccountDevice:'Dieses Gerät', setAccountTrusted:'Vertraute Geräte', setAccountTrustedSub:'Nicht mehr genutzte Browser prüfen und widerrufen.', setAccountTrustedBtn:'Konto & Geräte', setNotifications:'Benachrichtigungen', setNotificationsSub:'Push-Status dieses Geräts.', setAbout:'Über', setAboutBrand:'Marke', setAboutVersion:'Frontend-Version', setAboutRuntime:'Laufzeit', setAboutRuntimeValue:'Persönliche Werkbank · lokaler Dienst'
    }
  };

  Object.assign(L['zh-CN'], {authLocked:'登录失败次数过多，此 IP 已封锁 {minutes} 分钟。', confirmTitle:'请确认', confirm:'确认'});
  Object.assign(L.en, {authLocked:'Too many failed attempts. This IP is blocked for {minutes} minutes.', confirmTitle:'Please confirm', confirm:'Confirm'});
  Object.assign(L.ja, {authLocked:'ログイン失敗が多すぎます。この IP は {minutes} 分間ブロックされています。', confirmTitle:'確認', confirm:'実行'});
  Object.assign(L.ko, {authLocked:'로그인 실패 횟수가 너무 많습니다. 이 IP는 {minutes}분 동안 차단됩니다.', confirmTitle:'확인', confirm:'확인'});
  Object.assign(L.fr, {authLocked:'Trop de tentatives échouées. Cette adresse IP est bloquée pendant {minutes} minutes.', confirmTitle:'Confirmation', confirm:'Confirmer'});
  Object.assign(L.es, {authLocked:'Demasiados intentos fallidos. Esta IP está bloqueada durante {minutes} minutos.', confirmTitle:'Confirma', confirm:'Confirmar'});
  Object.assign(L.de, {authLocked:'Zu viele fehlgeschlagene Anmeldeversuche. Diese IP ist {minutes} Minuten gesperrt.', confirmTitle:'Bestätigen', confirm:'Bestätigen'});

  // Settings page + AI pane tabs copy (S5/S6).
  Object.assign(L['zh-CN'], {settingsCatGeneral:'通用',settingsCatAppearance:'外观',settingsCatStorage:'存储与网盘',settingsCatAccount:'账号与设备',settingsCatNotifications:'通知',settingsCatAbout:'关于',themeTitle:'主题',themeAuto:'自动·橙金',themeLight:'浅色·橙金',themeNight:'黑夜·橙金', themePack:'主题包', themePackSub:'来自 themes/ 的 BACK/3 主题包，切换后立即生效。', themePackDefault:'默认外观', themePackLight:'浅色', themePackDark:'深色',themeToggleAuto:'自动（跟随系统）',themeToggleToLight:'切换浅色模式',themeToggleToNight:'切换黑夜模式',storageStatus:'服务状态',storageChecking:'检测中…',storageCheckingCopy:'正在探测网盘服务是否可用。',storageUp:'已就绪',storageUpCopy:'网盘服务运行中，可以直接打开管理。',storageDown:'未就绪',storageDownCopy:'网盘服务未启动，入口暂时隐藏。',accountUser:'用户名',accountRole:'角色',roleAdmin:'管理员',roleMember:'普通账号',accountDevice:'当前设备',accountDevicesBtn:'账号与设备',accountDevicesSub:'查看已信任的浏览器并撤销不再使用的设备。',settingsNotificationsSub:'事件通知会收进顶栏铃铛抽屉；后台推送需要在本设备单独订阅。',settingsPushTitle:'后台推送',settingsPushOn:'已开启',settingsPushOff:'未开启',settingsPushUnsupported:'不支持',settingsPushDenied:'权限被拒',aboutBrand:'品牌',aboutVersion:'版本',aboutRuntime:'运行时',aboutRuntimeValue:'自托管在你自己的设备上，数据保存在本地。',hermesTabChat:'AI 对话',hermesTabControl:'动作与审批'});

  // Settings page 4-group layout copy.
  Object.assign(L['zh-CN'], {settingsGroups:{general:'通用',account:'账号与安全',devices:'设备与通知',services:'服务与集成'},settingsBack:'返回设置',settingsLanguage:'界面语言',settingsLanguageSub:'选择界面显示语言。',settingsTheme:'主题',settingsThemeSub:'选择界面主题，切换后立即生效。',settingsAccountSecurity:'登录与安全',settingsAccountSecuritySub:'登录信息、已信任设备和退出登录。',settingsServicesSub:'网盘、Ekko 等服务与连接。',themePackDefault:'默认'});
  Object.assign(L.en, {settingsGroups:{general:'General',account:'Account & security',devices:'Devices & notifications',services:'Services & integrations'},settingsBack:'Back to settings',settingsLanguage:'Interface language',settingsLanguageSub:'Choose the language used in the interface.',settingsTheme:'Theme',settingsThemeSub:'Choose an interface theme. Changes apply immediately.',settingsAccountSecurity:'Sign-in & security',settingsAccountSecuritySub:'Sign-in details, trusted devices and sign-out.',settingsServicesSub:'Drive, Ekko and other connected services.',themePackDefault:'Default'});
  Object.assign(L.ja, {settingsGroups:{general:'一般',account:'アカウントとセキュリティ',devices:'デバイスと通知',services:'サービスと連携'},settingsBack:'設定に戻る',settingsLanguage:'表示言語',settingsLanguageSub:'画面に表示する言語を選択します。',settingsTheme:'テーマ',settingsThemeSub:'画面テーマを選択します。変更はすぐに反映されます。',settingsAccountSecurity:'ログインとセキュリティ',settingsAccountSecuritySub:'ログイン情報、信頼済みデバイス、ログアウト。',settingsServicesSub:'ドライブ、Ekko などの接続サービス。',themePackDefault:'デフォルト'});
  Object.assign(L.ko, {settingsGroups:{general:'일반',account:'계정과 보안',devices:'기기와 알림',services:'서비스와 연동'},settingsBack:'설정으로 돌아가기',settingsLanguage:'인터페이스 언어',settingsLanguageSub:'인터페이스에 표시할 언어를 선택하세요.',settingsTheme:'테마',settingsThemeSub:'인터페이스 테마를 선택하세요. 변경 즉시 적용됩니다.',settingsAccountSecurity:'로그인과 보안',settingsAccountSecuritySub:'로그인 정보, 신뢰된 기기, 로그아웃.',settingsServicesSub:'드라이브, Ekko 등 연결된 서비스.',themePackDefault:'기본'});
  Object.assign(L.fr, {settingsGroups:{general:'Général',account:'Compte et sécurité',devices:'Appareils et notifications',services:'Services et intégrations'},settingsBack:'Retour aux réglages',settingsLanguage:'Langue de l’interface',settingsLanguageSub:'Choisissez la langue de l’interface.',settingsTheme:'Thème',settingsThemeSub:'Choisissez un thème d’interface. Les changements s’appliquent immédiatement.',settingsAccountSecurity:'Connexion et sécurité',settingsAccountSecuritySub:'Informations de connexion, appareils de confiance et déconnexion.',settingsServicesSub:'Drive, Ekko et autres services connectés.',themePackDefault:'Par défaut'});
  Object.assign(L.es, {settingsGroups:{general:'General',account:'Cuenta y seguridad',devices:'Dispositivos y notificaciones',services:'Servicios e integraciones'},settingsBack:'Volver a ajustes',settingsLanguage:'Idioma de la interfaz',settingsLanguageSub:'Elige el idioma de la interfaz.',settingsTheme:'Tema',settingsThemeSub:'Elige un tema de interfaz. Los cambios se aplican al instante.',settingsAccountSecurity:'Inicio de sesión y seguridad',settingsAccountSecuritySub:'Datos de acceso, dispositivos de confianza y cierre de sesión.',settingsServicesSub:'Drive, Ekko y otros servicios conectados.',themePackDefault:'Predeterminado'});
  Object.assign(L.de, {settingsGroups:{general:'Allgemein',account:'Konto & Sicherheit',devices:'Geräte & Benachrichtigungen',services:'Dienste & Integrationen'},settingsBack:'Zurück zu den Einstellungen',settingsLanguage:'Sprache der Oberfläche',settingsLanguageSub:'Wähle die Sprache der Oberfläche.',settingsTheme:'Design',settingsThemeSub:'Wähle ein Oberflächendesign. Änderungen gelten sofort.',settingsAccountSecurity:'Anmeldung & Sicherheit',settingsAccountSecuritySub:'Anmeldedaten, vertrauenswürdige Geräte und Abmelden.',settingsServicesSub:'Laufwerk, Ekko und weitere verbundene Dienste.',themePackDefault:'Standard'});

  const NOTICE_COPY = {
    'zh-CN': {events:'通知消息',noNotifications:'暂时没有通知',readAll:'全部标为已读',markRead:'标为已读',enablePush:'开启本设备后台推送',disablePush:'关闭本设备推送',pushIntro:'授权后，本设备可在工作台未打开时收到后续事件通知。',pushUnsupported:'当前浏览器或连接方式不支持推送，请使用 HTTPS 和支持通知的浏览器。',pushDenied:'浏览器通知权限已关闭，请在浏览器设置中允许。',pushOn:'本设备已开启后台推送。',pushOff:'本设备后台推送已关闭。',openNotice:'打开'},
    en: {events:'Notifications',noNotifications:'No notifications yet',readAll:'Mark all as read',markRead:'Mark as read',enablePush:'Enable background push on this device',disablePush:'Turn off push on this device',pushIntro:'After permission is granted, this device can receive future event notifications while the workbench is closed.',pushUnsupported:'Push is unavailable in this browser or connection. Use HTTPS and a browser with notification support.',pushDenied:'Browser notifications are blocked. Allow them in browser settings.',pushOn:'Background push is enabled on this device.',pushOff:'Background push is turned off on this device.',openNotice:'Open'},
    ja: {events:'通知',noNotifications:'通知はまだありません',readAll:'すべて既読にする',markRead:'既読にする',enablePush:'この端末でバックグラウンド通知を有効化',disablePush:'この端末の通知を無効化',pushIntro:'許可すると、ワークベンチを閉じていても今後のイベント通知を受け取れます。',pushUnsupported:'このブラウザーまたは接続では通知を利用できません。HTTPS 対応ブラウザーをお使いください。',pushDenied:'ブラウザーの通知がブロックされています。設定で許可してください。',pushOn:'この端末のバックグラウンド通知は有効です。',pushOff:'この端末の通知を無効にしました。',openNotice:'開く'},
    ko: {events:'알림',noNotifications:'아직 알림이 없습니다',readAll:'모두 읽음으로 표시',markRead:'읽음으로 표시',enablePush:'이 기기에서 백그라운드 푸시 켜기',disablePush:'이 기기의 푸시 끄기',pushIntro:'허용하면 워크벤치가 닫혀 있어도 향후 이벤트 알림을 받을 수 있습니다.',pushUnsupported:'이 브라우저 또는 연결에서는 푸시를 사용할 수 없습니다. HTTPS를 사용하세요.',pushDenied:'브라우저 알림이 차단되었습니다. 브라우저 설정에서 허용하세요.',pushOn:'이 기기의 백그라운드 푸시가 켜져 있습니다.',pushOff:'이 기기의 푸시를 껐습니다.',openNotice:'열기'},
    fr: {events:'Notifications',noNotifications:'Aucune notification pour le moment',readAll:'Tout marquer comme lu',markRead:'Marquer comme lu',enablePush:'Activer les notifications en arrière-plan sur cet appareil',disablePush:'Désactiver les notifications sur cet appareil',pushIntro:'Après autorisation, cet appareil pourra recevoir les prochaines notifications même lorsque l’application est fermée.',pushUnsupported:'Les notifications ne sont pas disponibles ici. Utilisez HTTPS et un navigateur compatible.',pushDenied:'Les notifications du navigateur sont bloquées. Autorisez-les dans les paramètres.',pushOn:'Les notifications en arrière-plan sont activées sur cet appareil.',pushOff:'Les notifications sont désactivées sur cet appareil.',openNotice:'Ouvrir'},
    es: {events:'Notificaciones',noNotifications:'Aún no hay notificaciones',readAll:'Marcar todo como leído',markRead:'Marcar como leído',enablePush:'Activar avisos en segundo plano en este dispositivo',disablePush:'Desactivar avisos en este dispositivo',pushIntro:'Al conceder permiso, este dispositivo podrá recibir futuros avisos aunque la aplicación esté cerrada.',pushUnsupported:'Las notificaciones no están disponibles aquí. Usa HTTPS y un navegador compatible.',pushDenied:'Las notificaciones del navegador están bloqueadas. Permítelas en la configuración.',pushOn:'Los avisos en segundo plano están activados en este dispositivo.',pushOff:'Se han desactivado los avisos en este dispositivo.',openNotice:'Abrir'},
    de: {events:'Benachrichtigungen',noNotifications:'Noch keine Benachrichtigungen',readAll:'Alle als gelesen markieren',markRead:'Als gelesen markieren',enablePush:'Hintergrundbenachrichtigungen auf diesem Gerät aktivieren',disablePush:'Benachrichtigungen auf diesem Gerät deaktivieren',pushIntro:'Nach der Freigabe kann dieses Gerät künftige Hinweise erhalten, auch wenn der Arbeitsbereich geschlossen ist.',pushUnsupported:'Benachrichtigungen sind hier nicht verfügbar. Verwenden Sie HTTPS und einen kompatiblen Browser.',pushDenied:'Browserbenachrichtigungen sind blockiert. Erlauben Sie sie in den Einstellungen.',pushOn:'Hintergrundbenachrichtigungen sind auf diesem Gerät aktiviert.',pushOff:'Benachrichtigungen auf diesem Gerät sind deaktiviert.',openNotice:'Öffnen'}
  };

  const ICONS = {
    panelLeft:'<rect x="3" y="4" width="18" height="16" rx="2" fill="none" stroke="currentColor" stroke-width="2"></rect><path d="M9 4v16" fill="none" stroke="currentColor" stroke-width="2"></path>',
    arrow:'<path d="M5 12h14m-7-7l7 7l-7 7" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    bell:'<path d="M10.268 21a2 2 0 0 0 3.464 0m-10.47-5.674A1 1 0 0 0 4 17h16a1 1 0 0 0 .74-1.673C19.41 13.956 18 12.499 18 8A6 6 0 0 0 6 8c0 4.499-1.411 5.956-2.738 7.326" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    book:'<path d="M16 12v4m0-10V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v2m9 0a2 2 0 0 1 1.414.586l3 3A2 2 0 0 1 22 11v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-8a2 2 0 0 1 .586-1.414l3-3A2 2 0 0 1 7 6zM2 14h20M8 12v4" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    briefcase:'<path d="M16 20V4a2 2 0 0 0-2-2h-4a2 2 0 0 0-2 2v16"></path><rect height="14" rx="2" width="20" x="2" y="6"></rect>',
    calendar:'<path d="M8 2v3m8-3v3"></path><rect height="18" rx="2" width="18" x="3" y="3"></rect><path d="M3 9h18"></path>',
    chart:'<path d="M3 3v16a2 2 0 0 0 2 2h16m-3-4V9m-5 8V5M8 17v-3" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    check:'<path d="M20 6L9 17l-5-5" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    chevron:'<path d="m9 18l6-6l-6-6" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    clock:'<circle cx="12" cy="12" r="10"></circle><path d="M12 6v6l4 2"></path>',
    cloud:'<path d="M17.5 19H9a7 7 0 1 1 6.71-9h1.79a4.5 4.5 0 1 1 0 9" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    doc:'<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z"></path><path d="M14 2v5a1 1 0 0 0 1 1h5M10 9H8m8 4H8m8 4H8"></path>',
    edit:'<path d="M13 21h8m.174-14.188a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    globe:'<circle cx="12" cy="12" r="10"></circle><path d="M12 2a14.5 14.5 0 0 0 0 20a14.5 14.5 0 0 0 0-20M2 12h20"></path>',
    home:'<path d="M15 21v-8a1 1 0 0 0-1-1h-4a1 1 0 0 0-1 1v8"></path><path d="M3 10a2 2 0 0 1 .709-1.528l7-6a2 2 0 0 1 2.582 0l7 6A2 2 0 0 1 21 10v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"></path>',
    moon:'<path d="M20.985 12.486a9 9 0 1 1-9.473-9.472c.405-.022.617.46.402.803a6 6 0 0 0 8.268 8.268c.344-.215.825-.004.803.401" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    plus:'<path d="M5 12h14m-7-7v14" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    refresh:'<path d="M3 12a9 9 0 0 1 9-9a9.75 9.75 0 0 1 6.74 2.74L21 8"></path><path d="M21 3v5h-5m5 4a9 9 0 0 1-9 9a9.75 9.75 0 0 1-6.74-2.74L3 16"></path><path d="M8 16H3v5"></path>',
    search:'<path d="m21 21l-4.34-4.34"></path><circle cx="11" cy="11" r="8"></circle>',
    settings:'<path d="M9.671 4.136a2.34 2.34 0 0 1 4.659 0a2.34 2.34 0 0 0 3.319 1.915a2.34 2.34 0 0 1 2.33 4.033a2.34 2.34 0 0 0 0 3.831a2.34 2.34 0 0 1-2.33 4.033a2.34 2.34 0 0 0-3.319 1.915a2.34 2.34 0 0 1-4.659 0a2.34 2.34 0 0 0-3.32-1.915a2.34 2.34 0 0 1-2.33-4.033a2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915"></path><circle cx="12" cy="12" r="3"></circle>',
    sunmoon:'<path d="M12 2v2m2.837 12.385a6 6 0 1 1-7.223-7.222c.624-.147.97.66.715 1.248a4 4 0 0 0 5.26 5.259c.589-.255 1.396.09 1.248.715M16 12a4 4 0 0 0-4-4m7-3l-1.256 1.256M20 12h2" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    ai:'<path d="M12 8V4H8"></path><rect height="12" rx="2" width="16" x="4" y="8"></rect><path d="M2 14h2m16 0h2m-7-1v2m-6-2v2"></path>',
    trash:'<path d="M10 11v6m4-6v6m5-11v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6M3 6h18M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    user:'<path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle>',
    grad:'<path d="M21.42 10.922a1 1 0 0 0-.019-1.838L12.83 5.18a2 2 0 0 0-1.66 0L2.6 9.08a1 1 0 0 0 0 1.832l8.57 3.908a2 2 0 0 0 1.66 0zM22 10v6"></path><path d="M6 12.5V16a6 3 0 0 0 12 0v-3.5"></path>',
    close:'<path d="M18 6L6 18M6 6l12 12" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="2"></path>',
    lock:'<rect height="11" rx="2" ry="2" width="18" x="3" y="11"></rect><path d="M7 11V7a5 5 0 0 1 10 0v4"></path>',
    sun:'<circle cx="12" cy="12" r="4"></circle><path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32l1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"></path>',
    monitor:'<rect height="14" rx="2" width="20" x="2" y="3"></rect><path d="M8 21h8m-4-4v4"></path>',
    external:'<path d="M15 3h6v6"></path><path d="M10 14L21 3"></path><path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"></path>',
  };
  // Identity icons are picked from the same inline SVG set the rest of the
  // workbench uses, so no extra asset request is needed and the chosen icon
  // renders identically in the sidebar, tags and identity page.
  const IDENTITY_ICON_CHOICES = ['spark','grad','briefcase','book','calendar','chart','clock','cloud','doc','globe','home','moon','sun','user','settings','search','bell','lock','monitor'];
  const IDENTITY_ICON_LABELS = {
    'zh-CN': {spark:'星光',grad:'学位帽',briefcase:'公文包',book:'书本',calendar:'日历',chart:'图表',clock:'时钟',cloud:'云',doc:'文档',globe:'地球',home:'家',moon:'月亮',sun:'太阳',user:'人物',settings:'齿轮',search:'放大镜',bell:'铃铛',lock:'锁',monitor:'屏幕'},
    en: {spark:'Spark',grad:'Graduation cap',briefcase:'Briefcase',book:'Book',calendar:'Calendar',chart:'Chart',clock:'Clock',cloud:'Cloud',doc:'Document',globe:'Globe',home:'Home',moon:'Moon',sun:'Sun',user:'Person',settings:'Settings',search:'Search',bell:'Bell',lock:'Lock',monitor:'Monitor'}
  };
  const identityIconLabel = name => (IDENTITY_ICON_LABELS[state.data?.language] || IDENTITY_ICON_LABELS.en)[name] || name;
  const state = {data:null, modules:[], moduleImplementations:{}, route:{kind:'overview'}, hermesContext:{kind:'overview',identityId:null}, hermesFrameContextKey:'', hermesFrameURL:'', hermesRequestSeq:0, hermesLoading:false, query:'', taskFilter:'all', showAllTasks:false, identityFilter:'open', identityShowAll:false, aiConfig:null, aiText:'', aiIsRemote:false, aiChatQuestion:'', aiChatAnswer:'', aiChatSources:[], aiChatError:'', aiChatLoading:false, aiPilotLoading:false,  aiPilotAnswer:'',  aiPilotSources:[], aiPilotTimings:null, aiPilotError:'', aiAgentQuestion:'', aiAgentAnswer:'', aiAgentTools:[], aiAgentToolEvents:[], aiAgentError:'', aiAgentLoading:false, aiAgentRequestId:0, isLoading:false, activeModule:null, activeModuleContext:null, activeModuleCleanup:null, moduleAbortController:null, notifications:[], unreadNotifications:0, push:{supported:false,active:false,busy:false}};
  const HERMES_CONTEXT_TIMEOUT_MS = 15000;
  const HERMES_FRAME_TIMEOUT_MS = 30000;
  const HERMES_PANE_COPY = {
    'zh-CN':{loading:'正在打开 AI 会话…',failed:'无法打开 AI 会话。',contextTimeout:'连接会话服务超时。',frameTimeout:'AI 页面加载超时。',frameFailed:'AI 页面加载失败。',retry:'重试',openExternal:'在新标签页打开 Ekko'},
    en:{loading:'Opening AI conversation…',failed:'Could not open the AI conversation.',contextTimeout:'The conversation service timed out.',frameTimeout:'The AI page took too long to load.',frameFailed:'The AI page failed to load.',retry:'Retry',openExternal:'Open Ekko in a new tab'},
    ja:{loading:'AI 会話を開いています…',failed:'AI 会話を開けませんでした。',contextTimeout:'会話サービスがタイムアウトしました。',frameTimeout:'AI ページの読み込みがタイムアウトしました。',frameFailed:'AI ページを読み込めませんでした。',retry:'再試行',openExternal:'Ekko を新しいタブで開く'},
    ko:{loading:'AI 대화를 여는 중…',failed:'AI 대화를 열 수 없습니다.',contextTimeout:'대화 서비스 시간이 초과되었습니다.',frameTimeout:'AI 페이지 로드 시간이 초과되었습니다.',frameFailed:'AI 페이지를 불러오지 못했습니다.',retry:'다시 시도',openExternal:'새 탭에서 Ekko 열기'},
    fr:{loading:'Ouverture de la conversation IA…',failed:'Impossible d’ouvrir cette conversation IA.',contextTimeout:'Le service de conversation a expiré.',frameTimeout:'Le chargement de la page IA a expiré.',frameFailed:'La page IA n’a pas pu être chargée.',retry:'Réessayer',openExternal:'Ouvrir Ekko dans un nouvel onglet'},
    es:{loading:'Abriendo la conversación de IA…',failed:'No se pudo abrir la conversación de IA.',contextTimeout:'Se agotó el tiempo del servicio de conversación.',frameTimeout:'Se agotó el tiempo de carga de la página de IA.',frameFailed:'No se pudo cargar la página de IA.',retry:'Reintentar',openExternal:'Abrir Ekko en una pestaña nueva'},
    de:{loading:'KI-Unterhaltung wird geöffnet…',failed:'Die KI-Unterhaltung konnte nicht geöffnet werden.',contextTimeout:'Zeitüberschreitung beim Unterhaltungsdienst.',frameTimeout:'Zeitüberschreitung beim Laden der KI-Seite.',frameFailed:'Die KI-Seite konnte nicht geladen werden.',retry:'Erneut versuchen',openExternal:'Ekko in neuem Tab öffnen'}
  };
  const hermesPaneText = key => (HERMES_PANE_COPY[state.data?.language] || HERMES_PANE_COPY.en)[key];
  const HERMES_UI_DIAGNOSTIC_EVENTS = new Set(['context_timeout','context_client_error','iframe_src_assigned','iframe_load','iframe_error','iframe_mismatch','iframe_timeout','retry','leave']);
  function logHermesUi(event) {
    const attemptId=state.hermesDiagnosticId;
    if(!attemptId||!HERMES_UI_DIAGNOSTIC_EVENTS.has(event))return;
    const body={attempt_id:attemptId,event};
    state.hermesDiagnosticQueue=state.hermesDiagnosticQueue.catch(()=>{}).then(()=>api('/api/hermes/diagnostics/event','POST',body)).catch(()=>{});
  }
  async function startHermesDiagnosticAttempt(requestSeq) {
    if(state.hermesDiagnosticId)return state.hermesDiagnosticId;
    const controller=new AbortController();
    state.hermesContextController=controller;
    const timer=window.setTimeout(()=>controller.abort(),1500);
    try{
      const payload=await api('/api/hermes/diagnostics/start','POST',{}, {signal:controller.signal});
      if(requestSeq!==state.hermesRequestSeq||state.route.kind!=='hermes')return '';
      if(typeof payload.attempt_id==='string'&&/^[a-f0-9]{16}$/.test(payload.attempt_id)){
        state.hermesDiagnosticId=payload.attempt_id;
        return payload.attempt_id;
      }
    }catch(_){}
    finally{
      window.clearTimeout(timer);
      if(state.hermesContextController===controller)state.hermesContextController=null;
    }
    return '';
  }
  function clearHermesContextWait(controller) {
    if (state.hermesContextController !== controller) return;
    if (state.hermesContextTimer !== null) window.clearTimeout(state.hermesContextTimer);
    state.hermesContextTimer = null;
    state.hermesContextController = null;
  }
  function clearHermesFrameWait() {
    if (state.hermesFrameTimer !== null) window.clearTimeout(state.hermesFrameTimer);
    state.hermesFrameTimer = null;
    if(state.hermesReadyTimer){window.clearInterval(state.hermesReadyTimer);state.hermesReadyTimer=null;}
  }
  function hermesFrameDocumentReady(frame) {
    try {
      const doc=frame.contentDocument;
      const current=new URL(frame.contentWindow.location.href);
      const root=doc?.getElementById('app');
      return !!doc&&!!doc.body&&doc.contentType==='text/html'
        &&current.origin===window.location.origin&&current.pathname.startsWith('/ekko/')
        &&!!root?.hasAttribute('data-v-app');
    } catch (_) { return false; }
  }
  function setHermesPaneStatus(copyKey, showRetry=false) {
    $('#hermesFrameStatusText').textContent = hermesPaneText(copyKey);
    $('#hermesFrameRetry').hidden = !showRetry;
    $('#hermesFrameStatus').hidden = false;
  }
  function armHermesFrameWait(requestSeq, contextKey) {
    clearHermesFrameWait();
    state.hermesReadyTimer=window.setInterval(()=>{
      if(requestSeq!==state.hermesRequestSeq)return;
      const frame=$('#hermesFrame');
      if(!hermesFrameDocumentReady(frame))return;
      clearHermesFrameWait();
      frame.hidden=false;
      $('#hermesFrameStatus').hidden=true;
      $('#hermesFrameRetry').hidden=true;
      state.hermesLoading=false;state.hermesErrorStage='';
    },100);
    state.hermesFrameTimer = window.setTimeout(() => {
      clearHermesFrameWait();
      if (requestSeq !== state.hermesRequestSeq || state.route.kind !== 'hermes' || state.hermesFrameContextKey !== contextKey) return;
      state.hermesLoading = false;
      state.hermesErrorStage = 'iframe';
      $('#hermesFrame').hidden = true;
      setHermesPaneStatus('frameTimeout', true);
      logHermesUi('iframe_timeout');
    }, HERMES_FRAME_TIMEOUT_MS);
  }
  function failHermesFrameLoad() {
    const frame = $('#hermesFrame');
    if (!state.hermesFrameURL) return;
    if (state.route.kind !== 'hermes' || frame.src !== state.hermesFrameURL || state.hermesFrameContextKey !== hermesContextKey(state.hermesContext)) {
      logHermesUi('iframe_mismatch');
      return;
    }
    clearHermesFrameWait();
    state.hermesLoading = false;
    state.hermesErrorStage = 'iframe';
    frame.hidden = true;
    setHermesPaneStatus('frameFailed', true);
    logHermesUi('iframe_error');
  }
  function retryHermesFrame() {
    const frame = $('#hermesFrame');
    if (!state.hermesFrameURL || frame.src !== state.hermesFrameURL || state.hermesFrameContextKey !== hermesContextKey(state.hermesContext)) return false;
    logHermesUi('retry');
    clearHermesFrameWait();
    const requestSeq = ++state.hermesRequestSeq;
    const contextKey = hermesContextKey(state.hermesContext);
    state.hermesLoading = true;
    state.hermesErrorStage = '';
    frame.hidden = true;
    setHermesPaneStatus('loading');
    armHermesFrameWait(requestSeq, contextKey);
    try {
      if (!frame.contentWindow) throw new Error('Hermes frame is unavailable.');
      frame.contentWindow.location.reload();
    } catch (_) {
      frame.src = state.hermesFrameURL;
      logHermesUi('iframe_src_assigned');
    }
    return true;
  }
  let overviewLayoutCleanup = null;
  let overviewCanvasCleanup = null;
  let overviewLayoutGeneration = 0;
  let toolboxGeneration = 0;
  // S5/S6 UI state: settings page category and AI pane tab. Neither is a
  // route; both reset on their respective entry points.
  let hermesTab = 'chat';
  // The AI pane stacks a tab bar above frame/status/tabview. The frozen
  // stylesheets predate the tab bar and CSP blocks inline <style>, so the
  // flex-column layout is registered through the CSSOM like identity accents.
  (()=>{
    try{
      if(!('adoptedStyleSheets' in document))return;
      const sheet=new CSSStyleSheet();
      sheet.replaceSync('#hermesPane{display:flex;flex-direction:column}#hermesPane>.hermes-frame{flex:1 1 auto;min-height:0;height:auto}#hermesPane>.hermes-frame-status{position:static;flex:1 1 auto;min-height:0}');
      document.adoptedStyleSheets=[...document.adoptedStyleSheets,sheet];
    }catch(_){}
  })();
  state.toolboxDeviceId = '';
  state.toolboxCleanup = null;
  state.toolboxHeartbeat = null;
  state.hermesContextController = null;
  state.hermesContextTimer = null;
  state.hermesFrameTimer = null;
  state.hermesErrorStage = '';
  state.hermesDiagnosticId = '';
  state.hermesDiagnosticQueue = Promise.resolve();
  const TOOLBOX_LABELS = {'zh-CN':'工具箱',en:'Toolbox',ja:'ツール',ko:'도구',fr:'Outils',es:'Herramientas',de:'Werkzeuge'};
  const $ = (s, root=document) => root.querySelector(s);
  const $$ = (s, root=document) => [...root.querySelectorAll(s)];
  const t = (key, vars={}) => {
    const dict = L[state.data?.language || 'zh-CN'] || L['zh-CN'];
    let value = dict[key] ?? L['zh-CN'][key] ?? key;
    for (const [k,v] of Object.entries(vars)) value = value.replaceAll(`{${k}}`, String(v));
    return value;
  };
  const nc = key => (NOTICE_COPY[state.data?.language] || NOTICE_COPY['zh-CN'])[key] || NOTICE_COPY['zh-CN'][key];
  const IDENTITY_TERMS = {
    'zh-CN': {
      learner:{focusLabel:'学习方向',weeklyGoal:'每周学习目标',weekPlan:'本周安排',remaining:'待学习',progress:'学习进度',allTasks:'学习安排',openTasks:'待学习',completedTasks:'已完成',addTask:'添加学习安排',taskTitle:'学习安排',taskHint:'记录一个你想推进的学习步骤；学习内容由你设定。',taskRequired:'请填写学习安排。',noTasks:'目前没有学习安排',emptyTasks:'先聚焦你的学习计划，准备好后再添加学习安排。',identityEmpty:'为你的学习计划添加第一项安排。',weeklyGoalHint:'按你设定的每周目标显示进度。',taskCount:'项安排',showMore:'查看全部安排',showLess:'收起安排'},
      worker:{focusLabel:'工作重点',weeklyGoal:'每周工作目标',weekPlan:'本周工作',remaining:'待处理',progress:'工作进度',allTasks:'工作事项',openTasks:'待处理',completedTasks:'已完成',addTask:'添加工作事项',taskTitle:'工作事项',taskHint:'记录一项要推进的工作事项。',taskRequired:'请填写工作事项。',noTasks:'目前没有待处理工作事项',emptyTasks:'暂时没有工作事项。准备好时再添加一项。',identityEmpty:'为这个身份添加第一项工作事项。',weeklyGoalHint:'用于显示每周工作进展。',taskCount:'项事项',showMore:'查看全部事项',showLess:'收起事项'}
    },
    en:{
      learner:{focusLabel:'Learning focus',weeklyGoal:'Weekly learning goal',weekPlan:'This week',remaining:'To learn',progress:'Learning progress',allTasks:'Study arrangements',openTasks:'To learn',completedTasks:'Completed',addTask:'Add study item',taskTitle:'Study item',taskHint:'Record a learning step you choose to work on.',taskRequired:'Enter a study item.',noTasks:'No study arrangements yet',emptyTasks:'Start with your learning plan; add study items whenever you are ready.',identityEmpty:'Add the first item to your learning plan.',weeklyGoalHint:'Progress follows the weekly target you set.',taskCount:'items',showMore:'View all arrangements',showLess:'Show less'},
      worker:{focusLabel:'Work focus',weeklyGoal:'Weekly work goal',weekPlan:'This week',remaining:'Open',progress:'Work progress',allTasks:'Work items',openTasks:'Open',completedTasks:'Completed',addTask:'Add work item',taskTitle:'Work item',taskHint:'Record a work item you want to move forward.',taskRequired:'Enter a work item.',noTasks:'No open work items',emptyTasks:'No work items yet. Add one whenever you are ready.',identityEmpty:'Add the first work item for this identity.',weeklyGoalHint:'Used to show weekly work progress.',taskCount:'items',showMore:'View all items',showLess:'Show less'}
    },
    ja:{
      learner:{focusLabel:'学習の方向性',weeklyGoal:'週間学習目標',weekPlan:'今週の予定',remaining:'これから学ぶ',progress:'学習の進捗',allTasks:'学習の予定',openTasks:'これから学ぶ',completedTasks:'完了',addTask:'学習予定を追加',taskTitle:'学習予定',taskHint:'取り組みたい学習ステップを記録します。',taskRequired:'学習予定を入力してください。',noTasks:'学習予定はまだありません',emptyTasks:'まず学習計画を確認し、必要なときに予定を追加できます。',identityEmpty:'学習計画に最初の予定を追加しましょう。',weeklyGoalHint:'設定した週間目標に沿って進捗を表示します。',taskCount:'件',showMore:'すべての予定を見る',showLess:'折りたたむ'},
      worker:{focusLabel:'仕事の重点',weeklyGoal:'週間の仕事目標',weekPlan:'今週の仕事',remaining:'未対応',progress:'仕事の進捗',allTasks:'仕事の項目',openTasks:'未対応',completedTasks:'完了',addTask:'仕事の項目を追加',taskTitle:'仕事の項目',taskHint:'進めたい仕事の項目を記録します。',taskRequired:'仕事の項目を入力してください。',noTasks:'未対応の仕事はありません',emptyTasks:'仕事の項目はまだありません。必要なときに追加できます。',identityEmpty:'この役割に最初の仕事の項目を追加します。',weeklyGoalHint:'週間の仕事の進捗表示に使用します。',taskCount:'件',showMore:'すべての項目を見る',showLess:'折りたたむ'}
    },
    ko:{
      learner:{focusLabel:'학습 방향',weeklyGoal:'주간 학습 목표',weekPlan:'이번 주 일정',remaining:'학습 예정',progress:'학습 진행률',allTasks:'학습 일정',openTasks:'학습 예정',completedTasks:'완료',addTask:'학습 일정 추가',taskTitle:'학습 일정',taskHint:'진행하고 싶은 학습 단계를 기록하세요.',taskRequired:'학습 일정을 입력하세요.',noTasks:'아직 학습 일정이 없어요',emptyTasks:'먼저 학습 계획을 살펴보고, 필요할 때 일정을 추가하세요.',identityEmpty:'학습 계획에 첫 일정을 추가하세요.',weeklyGoalHint:'직접 설정한 주간 목표에 따라 진행률을 보여 줍니다.',taskCount:'개',showMore:'일정 모두 보기',showLess:'접기'},
      worker:{focusLabel:'업무 중점',weeklyGoal:'주간 업무 목표',weekPlan:'이번 주 업무',remaining:'대기 중',progress:'업무 진행률',allTasks:'업무 항목',openTasks:'대기 중',completedTasks:'완료',addTask:'업무 항목 추가',taskTitle:'업무 항목',taskHint:'진행할 업무 항목을 기록하세요.',taskRequired:'업무 항목을 입력하세요.',noTasks:'대기 중인 업무가 없어요',emptyTasks:'아직 업무 항목이 없어요. 필요할 때 추가하세요.',identityEmpty:'이 역할에 첫 업무 항목을 추가하세요.',weeklyGoalHint:'주간 업무 진행률을 보여 주는 데 사용합니다.',taskCount:'개',showMore:'모든 항목 보기',showLess:'접기'}
    },
    fr:{
      learner:{focusLabel:'Axe d’apprentissage',weeklyGoal:'Objectif hebdomadaire',weekPlan:'Cette semaine',remaining:'À apprendre',progress:'Progression',allTasks:'Activités d’apprentissage',openTasks:'À apprendre',completedTasks:'Terminées',addTask:'Ajouter une activité',taskTitle:'Activité d’apprentissage',taskHint:'Notez une étape d’apprentissage que vous souhaitez suivre.',taskRequired:'Saisissez une activité.',noTasks:'Aucune activité pour le moment',emptyTasks:'Commencez par votre plan ; ajoutez des activités quand vous le souhaitez.',identityEmpty:'Ajoutez la première activité à votre plan.',weeklyGoalHint:'La progression suit l’objectif hebdomadaire que vous avez défini.',taskCount:'activités',showMore:'Voir toutes les activités',showLess:'Réduire'},
      worker:{focusLabel:'Priorité professionnelle',weeklyGoal:'Objectif professionnel hebdomadaire',weekPlan:'Cette semaine',remaining:'À traiter',progress:'Avancement',allTasks:'Actions professionnelles',openTasks:'À traiter',completedTasks:'Terminées',addTask:'Ajouter une action',taskTitle:'Action professionnelle',taskHint:'Notez une action professionnelle à faire avancer.',taskRequired:'Saisissez une action.',noTasks:'Aucune action en attente',emptyTasks:'Aucune action pour le moment. Ajoutez-en une quand vous le souhaitez.',identityEmpty:'Ajoutez la première action pour cette identité.',weeklyGoalHint:'Utilisé pour afficher l’avancement professionnel de la semaine.',taskCount:'actions',showMore:'Voir toutes les actions',showLess:'Réduire'}
    },
    es:{
      learner:{focusLabel:'Enfoque de aprendizaje',weeklyGoal:'Meta semanal de aprendizaje',weekPlan:'Esta semana',remaining:'Por aprender',progress:'Progreso de aprendizaje',allTasks:'Actividades de aprendizaje',openTasks:'Por aprender',completedTasks:'Completadas',addTask:'Añadir actividad',taskTitle:'Actividad de aprendizaje',taskHint:'Anota un paso de aprendizaje que quieras avanzar.',taskRequired:'Escribe una actividad.',noTasks:'Aún no hay actividades',emptyTasks:'Empieza por tu plan y añade actividades cuando quieras.',identityEmpty:'Añade la primera actividad a tu plan.',weeklyGoalHint:'El progreso sigue la meta semanal que definiste.',taskCount:'actividades',showMore:'Ver todas las actividades',showLess:'Mostrar menos'},
      worker:{focusLabel:'Prioridad laboral',weeklyGoal:'Meta semanal de trabajo',weekPlan:'Trabajo de esta semana',remaining:'Pendiente',progress:'Progreso laboral',allTasks:'Asuntos de trabajo',openTasks:'Pendientes',completedTasks:'Completados',addTask:'Añadir asunto',taskTitle:'Asunto de trabajo',taskHint:'Anota un asunto de trabajo que quieras impulsar.',taskRequired:'Escribe un asunto de trabajo.',noTasks:'No hay asuntos pendientes',emptyTasks:'Aún no hay asuntos de trabajo. Añade uno cuando quieras.',identityEmpty:'Añade el primer asunto de trabajo para esta identidad.',weeklyGoalHint:'Se usa para mostrar el progreso laboral semanal.',taskCount:'asuntos',showMore:'Ver todos los asuntos',showLess:'Mostrar menos'}
    },
    de:{
      learner:{focusLabel:'Lernschwerpunkt',weeklyGoal:'Wöchentliches Lernziel',weekPlan:'Diese Woche',remaining:'Noch zu lernen',progress:'Lernfortschritt',allTasks:'Lernschritte',openTasks:'Noch zu lernen',completedTasks:'Abgeschlossen',addTask:'Lernschritt hinzufügen',taskTitle:'Lernschritt',taskHint:'Halte einen Lernschritt fest, an dem du arbeiten möchtest.',taskRequired:'Bitte einen Lernschritt eingeben.',noTasks:'Noch keine Lernschritte',emptyTasks:'Beginne mit deinem Lernplan und ergänze Lernschritte, wenn du möchtest.',identityEmpty:'Füge den ersten Lernschritt zu deinem Plan hinzu.',weeklyGoalHint:'Der Fortschritt richtet sich nach deinem Wochenziel.',taskCount:'Schritte',showMore:'Alle Lernschritte ansehen',showLess:'Weniger anzeigen'},
      worker:{focusLabel:'Arbeitsschwerpunkt',weeklyGoal:'Wöchentliches Arbeitsziel',weekPlan:'Diese Woche',remaining:'Offen',progress:'Arbeitsfortschritt',allTasks:'Arbeitsaufgaben',openTasks:'Offen',completedTasks:'Erledigt',addTask:'Arbeitsaufgabe hinzufügen',taskTitle:'Arbeitsaufgabe',taskHint:'Halte eine Arbeitsaufgabe fest, die du voranbringen möchtest.',taskRequired:'Bitte eine Arbeitsaufgabe eingeben.',noTasks:'Keine offenen Arbeitsaufgaben',emptyTasks:'Noch keine Arbeitsaufgaben. Ergänze eine, wenn du bereit bist.',identityEmpty:'Füge die erste Arbeitsaufgabe für diese Identität hinzu.',weeklyGoalHint:'Wird für den wöchentlichen Arbeitsfortschritt verwendet.',taskCount:'Aufgaben',showMore:'Alle Aufgaben ansehen',showLess:'Weniger anzeigen'}
    }
  };
  const IDENTITY_UI_COPY = {
    'zh-CN': {dragHint:'拖动调整身份顺序',color:'身份颜色',icon:'身份图标',iconHint:'选一个图标，显示在侧栏、标签和身份页。',orderSaved:'身份顺序已保存',orderFailed:'顺序保存失败，已恢复。'},
    en: {dragHint:'Drag to reorder identities',color:'Identity colour',icon:'Identity icon',iconHint:'Pick an icon for the sidebar, tags and identity page.',orderSaved:'Identity order saved.',orderFailed:'Could not save the order. Restored.'},
    ja: {dragHint:'ドラッグで役割の順序を変更',color:'役割の色',icon:'役割のアイコン',iconHint:'サイドバー、タグ、役割ページに表示するアイコンを選択します。',orderSaved:'役割の順序を保存しました。',orderFailed:'順序を保存できませんでした。元に戻しました。'},
    ko: {dragHint:'드래그하여 역할 순서 변경',color:'역할 색상',icon:'역할 아이콘',iconHint:'사이드바, 태그, 역할 페이지에 표시할 아이콘을 선택하세요.',orderSaved:'역할 순서를 저장했어요.',orderFailed:'순서를 저장하지 못했어요. 원래대로 되돌렸어요.'},
    fr: {dragHint:'Glisser pour réordonner les rôles',color:'Couleur du rôle',icon:'Icône du rôle',iconHint:'Choisissez une icône pour la barre latérale, les étiquettes et la page du rôle.',orderSaved:'Ordre des rôles enregistré.',orderFailed:'Impossible d’enregistrer l’ordre. Ordre restauré.'},
    es: {dragHint:'Arrastra para reordenar las identidades',color:'Color de la identidad',icon:'Icono de la identidad',iconHint:'Elige un icono para la barra lateral, las etiquetas y la página de la identidad.',orderSaved:'Orden de identidades guardado.',orderFailed:'No se pudo guardar el orden. Se ha restaurado.'},
    de: {dragHint:'Ziehen, um Bereiche zu sortieren',color:'Farbe des Bereichs',icon:'Symbol des Bereichs',iconHint:'Wähle ein Symbol für Seitenleiste, Tags und Bereichsseite.',orderSaved:'Reihenfolge gespeichert.',orderFailed:'Reihenfolge konnte nicht gespeichert werden. Wiederhergestellt.'}
  };
  const IDENTITY_UPLOAD_COPY = {
    'zh-CN': {uploadIcon:'上传图片',changeIcon:'更换图片',uploadHint:'支持 JPG、PNG、WebP；自动居中裁剪成 128×128 图标。',uploading:'正在处理…',uploadFailed:'图片处理失败，请换一张。'},
    en: {uploadIcon:'Upload image',changeIcon:'Change image',uploadHint:'JPG, PNG or WebP; automatically centre-cropped to a 128×128 icon.',uploading:'Processing…',uploadFailed:'Could not process the image. Try another one.'},
    ja: {uploadIcon:'画像をアップロード',changeIcon:'画像を変更',uploadHint:'JPG・PNG・WebP 対応。自動で中央切り抜きして 128×128 にします。',uploading:'処理中…',uploadFailed:'画像を処理できませんでした。別の画像を選んでください。'},
    ko: {uploadIcon:'이미지 업로드',changeIcon:'이미지 변경',uploadHint:'JPG, PNG, WebP 지원. 자동으로 가운데를 잘라 128×128로 만듭니다.',uploading:'처리 중…',uploadFailed:'이미지를 처리하지 못했어요. 다른 이미지를 선택하세요.'},
    fr: {uploadIcon:'Importer une image',changeIcon:'Changer d’image',uploadHint:'JPG, PNG ou WebP ; recadrage centré automatique en 128×128.',uploading:'Traitement…',uploadFailed:'Impossible de traiter l’image. Essayez-en une autre.'},
    es: {uploadIcon:'Subir imagen',changeIcon:'Cambiar imagen',uploadHint:'JPG, PNG o WebP; recorte centrado automático a 128×128.',uploading:'Procesando…',uploadFailed:'No se pudo procesar la imagen. Prueba con otra.'},
    de: {uploadIcon:'Bild hochladen',changeIcon:'Bild ändern',uploadHint:'JPG, PNG oder WebP; automatisch mittig auf 128×128 zugeschnitten.',uploading:'Wird verarbeitet…',uploadFailed:'Bild konnte nicht verarbeitet werden. Wähle ein anderes.'}
  };
  Object.entries(IDENTITY_UPLOAD_COPY).forEach(([lang,copy])=>Object.assign(IDENTITY_UI_COPY[lang],copy));
  const identityUi = key => (IDENTITY_UI_COPY[state.data?.language] || IDENTITY_UI_COPY['zh-CN'])[key] || IDENTITY_UI_COPY['zh-CN'][key];
  const identityTerm = (item,key) => IDENTITY_TERMS[state.data?.language || 'zh-CN']?.[item?.module_id]?.[key] || t(key);
  const IDENTITY_DELETE_COPY = {
    'zh-CN':{learner:'确定删除这项学习安排吗？',worker:'确定删除这项工作事项吗？'},en:{learner:'Delete this study item?',worker:'Delete this work item?'},
    ja:{learner:'この学習予定を削除しますか？',worker:'この仕事の項目を削除しますか？'},ko:{learner:'이 학습 일정을 삭제할까요?',worker:'이 업무 항목을 삭제할까요?'},
    fr:{learner:'Supprimer cette activité d’apprentissage ?',worker:'Supprimer cette action professionnelle ?'},es:{learner:'¿Eliminar esta actividad de aprendizaje?',worker:'¿Eliminar este asunto de trabajo?'},
    de:{learner:'Diesen Lernschritt löschen?',worker:'Diese Arbeitsaufgabe löschen?'}
  };
  const IDENTITY_ACTION_COPY = {
    'zh-CN':{learner:{created:'学习安排已添加',updated:'学习安排已更新',deleted:'学习安排已删除'},worker:{created:'工作事项已添加',updated:'工作事项已更新',deleted:'工作事项已删除'}},
    en:{learner:{created:'Study item added',updated:'Study item updated',deleted:'Study item deleted'},worker:{created:'Work item added',updated:'Work item updated',deleted:'Work item deleted'}},
    ja:{learner:{created:'学習予定を追加しました',updated:'学習予定を更新しました',deleted:'学習予定を削除しました'},worker:{created:'仕事の項目を追加しました',updated:'仕事の項目を更新しました',deleted:'仕事の項目を削除しました'}},
    ko:{learner:{created:'학습 일정을 추가했어요',updated:'학습 일정을 수정했어요',deleted:'학습 일정을 삭제했어요'},worker:{created:'업무 항목을 추가했어요',updated:'업무 항목을 수정했어요',deleted:'업무 항목을 삭제했어요'}},
    fr:{learner:{created:'Activité ajoutée',updated:'Activité mise à jour',deleted:'Activité supprimée'},worker:{created:'Action ajoutée',updated:'Action mise à jour',deleted:'Action supprimée'}},
    es:{learner:{created:'Actividad añadida',updated:'Actividad actualizada',deleted:'Actividad eliminada'},worker:{created:'Asunto añadido',updated:'Asunto actualizado',deleted:'Asunto eliminado'}},
    de:{learner:{created:'Lernschritt hinzugefügt',updated:'Lernschritt aktualisiert',deleted:'Lernschritt gelöscht'},worker:{created:'Arbeitsaufgabe hinzugefügt',updated:'Arbeitsaufgabe aktualisiert',deleted:'Arbeitsaufgabe gelöscht'}}
  };
  const identityAction = (item,action,fallback) => IDENTITY_ACTION_COPY[state.data?.language || 'zh-CN']?.[item?.module_id]?.[action] || fallback;
  const icon = (name, extra='') => `<svg ${extra} viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name] || ICONS.ai}</svg>`;
  const IDENTITY_ICON_DATA_RE = /^data:image\/(?:png|jpeg|webp);base64,/i;
  const isUploadedIdentityIcon = value => IDENTITY_ICON_DATA_RE.test(String(value||''));
  const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const locale = () => ({'zh-CN':'zh-CN',en:'en-US',ja:'ja-JP',ko:'ko-KR',fr:'fr-FR',es:'es-ES',de:'de-DE'}[state.data?.language || 'zh-CN']);
  const identity = id => state.data?.identities.find(x => Number(x.id) === Number(id));
  const taskById = id => state.data?.tasks.find(x => Number(x.id) === Number(id));
  const toast = (message, kind='', action=null) => {
    const el = document.createElement('div'); el.className = `toast ${kind}`;
    const text = document.createElement('span'); text.className='toast-text'; text.textContent = message; el.appendChild(text);
    if (action) {
      const button = document.createElement('button'); button.type='button'; button.className='toast-link';
      button.textContent = action.label;
      button.addEventListener('click', () => { el.remove(); action.onClick(); });
      el.appendChild(button);
    }
    $('#toastRoot').appendChild(el);
    // Undo needs to stay reachable a bit longer than a plain confirmation.
    setTimeout(() => el.remove(), action ? 7000 : 3200);
  };
  state.control={entries:[],pending:[],loading:false,error:'',timer:null,showReads:false};
  async function api(url, method='GET', body, options={}) {
    const opts = {method, credentials:'same-origin', headers:{'Accept':'application/json'}};
    if (body !== undefined) { opts.headers['Content-Type'] = 'application/json'; opts.body = JSON.stringify(body); }
    if (options.signal) opts.signal = options.signal;
    else if (state.moduleAbortController) opts.signal = state.moduleAbortController.signal;
    if (typeof options.hermesAttemptId==='string' && /^[a-f0-9]{16}$/.test(options.hermesAttemptId)) opts.headers['X-Workbench-Hermes-Attempt-ID'] = options.hermesAttemptId;
    const response = await fetch(url, opts);
    let payload = {};
    try { payload = await response.json(); } catch (_) {}
    if (!response.ok) { const err = new Error(payload.error || `HTTP ${response.status}`); err.status=response.status; err.retryAfter=Number(response.headers.get('Retry-After'))||0; err.toolEvents=Array.isArray(payload.tool_events)?payload.tool_events:[]; throw err; }
    return payload;
  }
  function updateStaticCopy() {
    $$('[data-i18n]').forEach(el => { const key=el.dataset.i18n; el.textContent=t(key); });
    $$('[data-icon]').forEach(el => { if (!el.querySelector('svg')) el.innerHTML=icon(el.dataset.icon); });
    $('#globalSearchInput').placeholder = t('searchPlaceholder');
    $('#globalSearchInput').setAttribute('aria-label', t('globalSearch'));
    const activeIdentity=state.route.kind==='identity'?identity(state.route.id):null;
    const addLabel=activeIdentity?identityTerm(activeIdentity,'addTask'):t('addTask');
    $('#quickAddBtn').title = addLabel; $('#quickAddBtn').setAttribute('aria-label', addLabel);
    $('#topNotifications').title=t('notifications'); $('#topSettings').title=t('settings');
    document.title='backon';
    document.documentElement.lang=state.data.language || 'zh-CN';
    const lang=LOCALES.find(x=>x.id===state.data.language); $('#languageCurrent').textContent=lang?.label || '简体中文';
    $('#identityLabel').textContent=t('identities');
    $('#sidebarCaption').textContent=t('appTagline');
    const admin=state.user?.role==='admin';
    $('#hermesNav').hidden=!admin;$('#mobileAiNav').hidden=!admin;
    const externalBtn=$('#hermesOpenExternal');
    if(externalBtn){const externalLabel=hermesPaneText('openExternal');externalBtn.hidden=!admin;externalBtn.title=externalLabel;externalBtn.setAttribute('aria-label',externalLabel);}
    $$('[data-open-openlist]').forEach(el=>el.hidden=!admin);
    const toolboxLabel=TOOLBOX_LABELS[state.data.language]||TOOLBOX_LABELS['zh-CN'];
    $('#toolboxNavLabel').textContent=toolboxLabel; $('#toolboxNav').setAttribute('aria-label',toolboxLabel);
    $('#topToolbox').title=toolboxLabel; $('#topToolbox').setAttribute('aria-label',toolboxLabel);
    const mobileToolboxLabel=$('#mobileToolboxLabel'); if(mobileToolboxLabel) mobileToolboxLabel.textContent=toolboxLabel;
    $$('[data-openlist-copy="title"]').forEach(el=>{el.textContent=openlistCopy('title');});
  }
  let trustedUi;
  let backCore=null;
  let backThemes=[];
  let activeBackThemeId=null;
  let backThemeModule=null;
  async function getBackThemeModule(){ if(!backThemeModule)backThemeModule=await import(`/back-theme.js?v=${ASSET_VERSION}`); return backThemeModule; }
  async function loadBackThemes(){
    try { const mod=await getBackThemeModule(); backThemes=await mod.loadThemePacks(api); } catch(error){ console.warn('BACK themes unavailable:',error); backThemes=[]; }
    try { activeBackThemeId=localStorage.getItem('back-theme')||null; } catch(_){ activeBackThemeId=null; }
    if(activeBackThemeId&&!backThemes.some(theme=>theme.id===activeBackThemeId)){ activeBackThemeId=null; try{localStorage.removeItem('back-theme');}catch(_){ } }
  }
  async function applyBackThemePack(){
    const mod=await getBackThemeModule();
    const theme=activeBackThemeId?backThemes.find(item=>item.id===activeBackThemeId):null;
    if(theme){
      applyWorkbenchTheme(theme.mode==='dark'?'night':'light',{fromPack:true,fromSync:true});
      document.documentElement.dataset.wbThemePreference=`pack:${theme.id}`;
      mod.applyTheme(theme,document.documentElement);
      if(backCore)backCore.emit('theme.changed',{theme:theme.id,mode:theme.mode,pack:true});
    } else {
      activeBackThemeId=null;
      mod.applyTheme(null,document.documentElement);
      loadWorkbenchTheme();
    }
  }
  async function selectBackTheme(id){
    activeBackThemeId=id||null;
    try { if(id)localStorage.setItem('back-theme',id); else localStorage.removeItem('back-theme'); } catch(_){ }
    await applyBackThemePack();
    render();
  }
  async function ensureBackCore(){
    if(!backCore){ const module=await import(`/back-core.js?v=${ASSET_VERSION}`); backCore=module.default; }
    return backCore;
  }
  async function ensureShellPlugin(){
    const kernel=await ensureBackCore();
    if(kernel.hasPlugin('back.shell'))return kernel;
    const {shellPlugin}=await import(`/back-shell.js?v=${ASSET_VERSION}`);
    kernel.registerPlugin(shellPlugin,{api, getState:()=>state, notify:toast, locale:state.data?.language||'zh-CN', navigate:route=>{state.route=route;render();}});
    const themeMod=await getBackThemeModule();
    kernel.registerPlugin(themeMod.themePlugin,{api, getThemes:()=>backThemes, getActiveThemeId:()=>activeBackThemeId, selectTheme:id=>selectBackTheme(id), labels:{title:t('themePack'), sub:t('themePackSub'), defaultName:t('themePackDefault'), light:t('themePackLight'), dark:t('themePackDark')}});
    return kernel;
  }
  async function boot() {
    try { await ensureBackCore(); } catch(error) { console.warn('BACK kernel unavailable:',error); }
    trustedUi=await import(`/trusted-login.js?v=${ASSET_VERSION}`);
    trustedUi.initTrustedLogin({api,onApproved:()=>enterApp()});
    try {
      let status;
      try { status=await api('/api/bootstrap'); }
      catch(error) {
        // During a rolling update an older backend may not expose bootstrap yet.
        if(error.status!==404)throw error;
        status=await api('/api/status');
      }
      if (status.needs_setup) { showAuth(true); return; }
      if (!status.authenticated) { showAuth(false); return; }
      await enterApp(status.data);
    } catch (e) { showAuth(false, e.message); }
  }
  function showAuth(setup, error='') {
    overviewLayoutGeneration++; toolboxGeneration++;
    disposeActiveModule(); overviewLayoutCleanup?.(); overviewLayoutCleanup=null; overviewCanvasCleanup?.(); overviewCanvasCleanup=null;
    state.toolboxCleanup?.(); state.toolboxCleanup=null;
    trustedUi?.stopTrustedPair();
    trustedUi?.refreshTrustedDevice({user:null});
    invalidateSessionUi();
    state.openlistLaunchGeneration=(state.openlistLaunchGeneration||0)+1;
    state.openlistLaunch=null;
    clearHermesFrameWait();
    state.hermesRequestSeq++;
    state.hermesLoading=false;
    state.hermesFrameURL='';
    state.hermesFrameContextKey='';
    state.hermesErrorStage='';
    $('#hermesFrame').src='about:blank';
    $('#openlistFrame').src='about:blank';
    delete $('#openlistFrame').dataset.loaded;
    $('#authScreen').hidden=false; $('#appShell').hidden=true;
    $('#bootSkeleton')?.remove();
    $('#authTitle').textContent=setup?t('setupTitle'):t('loginTitle');
    $('#authCopy').textContent=setup?t('setupCopy'):t('loginCopy');
    $('#passwordLabel').textContent=setup?t('setupPassword'):t('password');
    $('#authSubmit').textContent=setup?t('createWorkspace'):t('signIn');
    $('#authSubmit').disabled=false;
    $('#authPassword').autocomplete=setup?'new-password':'current-password';
    $('#confirmWrap').hidden=!setup; $('#authConfirm').required=setup;
    $('#authFoot').textContent=setup?t('passwordHint'):'';
    $('#authError').textContent=error;
    $('#authForm').dataset.setup=setup?'1':'0';
    if($('#authUsername')){$('#authUsername').value=setup?'Backpeng':$('#authUsername').value;$('#authUsername').readOnly=setup;}
    if($('#trustedPairRequest'))$('#trustedPairRequest').disabled=false;
    $('#authPassword').value=''; $('#authConfirm').value='';
    setTimeout(()=>$('#authPassword').focus(),30);
  }
  function startupStillActive(generation) {
    return state.bootGeneration===generation&&!!state.data;
  }
  function canRefreshStartupView() {
    const active=document.activeElement;
    return !$('#modalRoot').firstElementChild
      && !(active&&$('#mainContent').contains(active)&&active.matches('input,textarea,select,[contenteditable]'));
  }
  async function loadStartupDevice(generation) {
    try {
      const {ensureToolboxDevice}=await import(`/toolbox.js?v=${ASSET_VERSION}`);
      if(!startupStillActive(generation))return;
      const id=await ensureToolboxDevice();
      if(!startupStillActive(generation))return;
      state.toolboxDeviceId=id;
      if(state.toolboxHeartbeat)clearInterval(state.toolboxHeartbeat);
      state.toolboxHeartbeat=setInterval(()=>{
        if(!startupStillActive(generation)||!state.toolboxDeviceId)return;
        fetch('/api/toolbox/devices',{credentials:'same-origin',headers:{'X-Workbench-Device':state.toolboxDeviceId}}).catch(()=>{});
      },60000);
    } catch(error) { console.warn('Device registration failed:',error); }
  }
  async function loadStartupModules(generation) {
    try {
      const [registry, pluginRegistry]=await Promise.all([
        api('/api/modules'),
        api('/api/plugins').catch(()=>({plugins:[]})),
      ]);
      if(!startupStillActive(generation))return;
      const disabledV3=new Set((pluginRegistry.plugins||[]).filter(item=>item.enabled===false).map(item=>item.id));
      state.modules=(registry.modules||[]).filter(meta=>!disabledV3.has(meta.id));
      const moduleBase={api, getState:()=>state, notify:toast, locale:state.data?.language||'zh-CN', navigate:route=>{state.route=route;render();}};
      await Promise.all(state.modules.map(async meta=>{
        try {
          const loaded=await import(meta.entry); const plugin=loaded.default;
          if(!startupStillActive(generation))return;
          const isV3=Boolean(plugin&&plugin.id===meta.id&&plugin.protocol==='back/3'&&typeof plugin.apply==='function');
          const isLegacy=Boolean(plugin&&plugin.id===meta.id&&(plugin.apiVersion===registry.api_version||plugin.apiVersion===2)&&typeof plugin.render==='function');
          if(isV3||isLegacy) {
            let implementation=plugin;
            if(isV3){
              await ensureBackCore();
              implementation=backCore.resolveCard(plugin,moduleBase)||plugin;
              if(typeof implementation.render!=='function'&&typeof implementation.renderDetail!=='function')throw new Error('v3 模块未声明 canvas.tile 卡片');
            }
            state.moduleImplementations[meta.id]=implementation;
            if(isLegacy)backCore?.registerV2?.(meta,plugin);
            if(meta.style&&!document.querySelector(`link[data-module-style="${meta.id}"]`)) { const link=document.createElement('link'); link.rel='stylesheet'; link.href=meta.style; link.dataset.moduleStyle=meta.id; document.head.appendChild(link); }
            if(state.route.kind==='identity'&&identity(state.route.id)?.module_id===meta.id&&canRefreshStartupView())render();
          }
        } catch(error) { console.error('Module load failed:',meta.id,error); }
      }));
      if(backCore)backCore.refreshSlots();
    } catch(error) { console.warn('Module registry unavailable:',error); }
  }
  async function loadStartupAi(generation) {
    try {
      const config=await api('/api/ai/config');
      if(!startupStillActive(generation))return;
      // A settings interaction may already have loaded a newer configuration.
      if(state.aiConfig===null){
        state.aiConfig=config;
        if(state.route.kind==='overview'&&!state.query&&canRefreshStartupView())render();
      }
    } catch(error) { console.warn('AI configuration unavailable:',error); }
  }
  function invalidateSessionUi(){
    state.bootGeneration=(state.bootGeneration||0)+1;
    overviewLayoutGeneration++;
    toolboxGeneration++;
    overviewLayoutCleanup?.();overviewLayoutCleanup=null;overviewCanvasCleanup?.();overviewCanvasCleanup=null;
    state.toolboxCleanup?.();state.toolboxCleanup=null;
    disposeActiveModule();
    state.modules=[];state.moduleImplementations={};state.aiConfig=null;
  }
  async function enterApp(initialData) {
    const generation=state.bootGeneration=(state.bootGeneration||0)+1;
    $('#hermesNav').disabled=true;
    $('#mobileAiNav').disabled=true;
    // Do not display an inert shell: expose it only when its core data exists.
    resetAiChat();
    const data=initialData||await api('/api/data');
    if(state.bootGeneration!==generation)return;
    state.data=data;
    state.user=data.user;
    if(backCore){
      backCore.setLocale(data.language||'zh-CN');
      try { await loadBackThemes(); await ensureShellPlugin(); await applyBackThemePack(); backCore.emit('app.ready',{route:state.route.kind}); }
      catch(error) { console.warn('BACK shell plugin failed:',error); }
    }
    trustedUi?.stopTrustedPair();
    trustedUi?.refreshTrustedDevice({user:state.user});
    state.modules=[];state.moduleImplementations={};state.aiConfig=null;
    state.route={kind:'overview'}; state.query=''; state.aiText='';
    updateStaticCopy(); render();
    $('#authScreen').hidden=true; $('#appShell').hidden=false;
    const bootSkeleton=$('#bootSkeleton'); if(bootSkeleton){bootSkeleton.classList.add('is-done'); window.setTimeout(()=>bootSkeleton.remove(),260);}
    $('#hermesNav').disabled=state.user?.role!=='admin';
    $('#mobileAiNav').disabled=state.user?.role!=='admin';
    // Give the browser a paint/input opportunity before loading optional features.
    window.setTimeout(()=>{
      if(!startupStillActive(generation))return;
      void loadStartupDevice(generation);
      void loadStartupModules(generation);
      void loadStartupAi(generation);
      refreshNotifications().catch(()=>{});
      syncPushSubscription().catch(()=>{});
      void (async()=>{
        try {
          const {mountCommandPalette,mountShortcuts}=await import(`/command-palette.js?v=${ASSET_VERSION}`);
          const paletteLocale=state.data?.language||'zh-CN';
          state.commandPalette=mountCommandPalette({
            locale:paletteLocale,
            getTasks:()=>state.data?.tasks||[],
          });
          mountShortcuts({locale:paletteLocale});
        } catch(error) { console.error('Command palette failed to load:',error); }
      })();
    },0);
    if (new URLSearchParams(window.location.search).get('openlist') === '1') {
      openOpenList();
    }
  }
  function iconName(identityRow) {
    const raw=String(identityRow?.icon||'spark').trim();
    if(isUploadedIdentityIcon(raw)) return raw;
    const name=raw.toLowerCase();
    return name==='spark' || Object.prototype.hasOwnProperty.call(ICONS,name) ? name : 'spark';
  }
  function identityIconMarkup(identityRow) {
    const value=iconName(identityRow);
    return isUploadedIdentityIcon(value) ? `<img class="identity-uploaded-icon" src="${esc(value)}" alt="">` : icon(value);
  }
  const IDENTITY_ICON_SIZE=128;
  function loadIdentityImage(file) {
    return new Promise((resolve,reject)=>{
      const reader=new FileReader();
      reader.onload=()=>{
        const image=new Image();
        image.onload=()=>resolve(image);
        image.onerror=()=>reject(new Error('image load failed'));
        image.src=String(reader.result||'');
      };
      reader.onerror=()=>reject(new Error('image read failed'));
      reader.readAsDataURL(file);
    });
  }
  async function makeIdentityIcon(file) {
    if(!['image/png','image/jpeg','image/webp','image/gif','image/avif'].includes(file.type))throw new Error('unsupported image');
    if(file.size>15*1024*1024)throw new Error('image too large');
    const image=await loadIdentityImage(file);
    const size=IDENTITY_ICON_SIZE;
    const canvas=document.createElement('canvas'); canvas.width=size; canvas.height=size;
    const context=canvas.getContext('2d');
    if(!context){image.close?.();throw new Error('canvas unavailable');}
    const scale=Math.max(size/image.width,size/image.height);
    const width=Math.max(1,Math.round(image.width*scale));
    const height=Math.max(1,Math.round(image.height*scale));
    context.imageSmoothingEnabled=true; context.imageSmoothingQuality='high';
    context.drawImage(image,Math.round((size-width)/2),Math.round((size-height)/2),width,height);
    image.close?.();
    let data=canvas.toDataURL('image/webp',0.86);
    if(!data.startsWith('data:image/webp'))data=canvas.toDataURL('image/png');
    if(data.length>500*1024)data=canvas.toDataURL('image/jpeg',0.78);
    if(data.length>512*1024)throw new Error('processed image too large');
    return data;
  }
  // Preset palette names keep their hand-tuned CSS pairs; anything else is a
  // user-picked #rrggbb carried on --identity-accent and toned via color-mix.
  const IDENTITY_PRESETS=['violet','blue','green','amber','rose'];
  function identityColorValue(row){
    const value=String(row?.color||'').trim();
    if(IDENTITY_PRESETS.includes(value))return value;
    if(/^#[0-9a-f]{6}$/i.test(value))return value.toLowerCase();
    return 'violet';
  }
  function colorOf(identityRow) {
    const value=identityColorValue(identityRow);
    return IDENTITY_PRESETS.includes(value)?value:'custom';
  }
  // CSP here is style-src 'self' with no unsafe-inline, so an inline
  // style="--identity-accent:#hex" attribute is dropped before the CSSOM ever
  // sees it. Register each user colour as a one-declaration class in a
  // constructable stylesheet instead; CSSOM writes are not CSP-gated.
  const identityAccentSheet=(()=>{
    try{
      if(!('adoptedStyleSheets' in document))return null;
      const sheet=new CSSStyleSheet();
      document.adoptedStyleSheets=[...document.adoptedStyleSheets,sheet];
      return sheet;
    }catch(_){return null;}
  })();
  const identityAccentRules=new Set();
  function accentClass(value){
    const cls=`identity-accent-${value.slice(1)}`;
    if(!identityAccentRules.has(cls)){
      identityAccentRules.add(cls);
      if(identityAccentSheet){
        try{ identityAccentSheet.insertRule(`.${cls}{--identity-accent:${value};}`,identityAccentSheet.cssRules.length); }catch(_){}
      }
    }
    return cls;
  }
  function colorClass(identityRow) {
    const value=identityColorValue(identityRow);
    return IDENTITY_PRESETS.includes(value)?'':` ${accentClass(value)}`;
  }
  function identityTag(id) {
    const item=identity(id); if (!item) return '';
    const color=colorOf(item); return `<span class="identity-tag ${color}${colorClass(item)}">${identityIconMarkup(item)}<span>${esc(item.name)}</span></span>`;
  }
  function dueLabel(value) {
    if (!value) return '';
    const dateObj=new Date(value); if (Number.isNaN(dateObj.getTime())) return esc(value);
    const now=new Date(); const day=new Date(dateObj.getFullYear(),dateObj.getMonth(),dateObj.getDate());
    const today=new Date(now.getFullYear(),now.getMonth(),now.getDate()); const delta=Math.round((day-today)/86400000);
    const hasTime=/\d[T ]\d{1,2}:\d{2}/.test(value);
    const time=hasTime?` ${dateObj.toLocaleTimeString(locale(),{hour:'2-digit',minute:'2-digit'})}`:'';
    if (delta===0) return `${t('today')}${time}`;
    if (delta===1) return `${t('tomorrow')}${time}`;
    if (delta===-1) return `${t('yesterday')}${time}`;
    return dateObj.toLocaleDateString(locale(),{month:'short',day:'numeric'})+time;
  }
  function getStats(item) {
    const mine=state.data.tasks.filter(x=>Number(x.identity_id)===Number(item.id));
    const now=new Date(); const monday=new Date(now.getFullYear(),now.getMonth(),now.getDate()); monday.setDate(monday.getDate()-(monday.getDay()+6)%7);
    const next=new Date(monday); next.setDate(next.getDate()+7);
    const weekly=mine.filter(x=>{const d=new Date(x.due_at||x.created_at); return !Number.isNaN(d.getTime()) && d>=monday && d<next;});
    const completed=weekly.filter(x=>x.done).length;
    const open=weekly.filter(x=>!x.done).length;
    const goal=Number(item.weekly_goal)||3;
    return {mine,weekly,completed,open,goal,progress:Math.min(100,Math.round(completed/goal*100))};
  }
  function renderIdentityNav() {
    const holder=$('#identityNav');
    holder.innerHTML=state.data.identities.map(item=>{
      const active=state.route.kind==='identity'&&Number(state.route.id)===Number(item.id);
      const color=colorOf(item); const pending=state.data.tasks.filter(x=>Number(x.identity_id)===Number(item.id)&&!x.done).length;
      return `<button class="nav-item identity-nav-item ${active?'active':''}" draggable="true" title="${esc(identityUi('dragHint'))}" data-identity-route="${Number(item.id)}"><span class="identity-mini-icon ${color}${colorClass(item)}">${identityIconMarkup(item)}</span><span class="identity-nav-name">${esc(item.name)}</span>${pending?`<span class="nav-count">${pending}</span>`:''}</button>`;
    }).join('');
    const overview=$('#overviewNav'); overview.classList.toggle('active',state.route.kind==='overview');
    $('#hermesNav').classList.toggle('active',state.route.kind==='hermes');
    $('#settingsNav').classList.toggle('active',state.route.kind==='settings');
    $('#topSettings').classList.toggle('active',state.route.kind==='settings');
    const toolsActive=state.route.kind==='toolbox'; $('#toolboxNav').classList.toggle('active',toolsActive); $('#topToolbox').classList.toggle('active',toolsActive); $('#mobileToolboxNav')?.classList.toggle('active',toolsActive);
    $$('.mobile-nav-item').forEach(x=>x.classList.remove('active'));
    const mobileRoute=state.route.kind==='overview'?'[data-mobile-route="overview"]':state.route.kind==='search'?'#globalSearchInput':state.route.kind==='identity'?'#mobileIdentityNav':state.route.kind==='hermes'?'#mobileAiNav':state.route.kind==='toolbox'?'#mobileToolboxNav':null;
    if(mobileRoute) $(mobileRoute)?.classList.add('active');
    const mobileIdentity=state.route.kind==='identity'?identity(state.route.id):null;
    $('#mobileIdentityNav').querySelector('[data-i18n]').textContent=mobileIdentity?.name||t('identities');
    const pending=state.data.tasks.filter(x=>!x.done).length;
    const hasNotices=pending>0||state.unreadNotifications>0;
    const noticeDot=$('#noticeDot'); if(noticeDot)noticeDot.hidden=!hasNotices; $('#topNoticeDot').hidden=!hasNotices;
  }
  let identityOrderSaving=false;
  async function saveIdentityOrder(ids) {
    const before=state.data.identities.map(item=>Number(item.id));
    const next=ids.map(Number);
    if(next.join(',')===before.join(',')||identityOrderSaving)return;
    identityOrderSaving=true;
    try {
      await api('/api/settings','PUT',{identity_order:next});
      const byId=new Map(state.data.identities.map(item=>[Number(item.id),item]));
      state.data.identities=next.map(id=>byId.get(id)).filter(Boolean);
      toast(identityUi('orderSaved'),'success');
    } catch(error) {
      toast(identityUi('orderFailed'),'error');
      await reloadData();
    } finally { identityOrderSaving=false; }
  }
  function bindIdentityDrag() {
    const nav=$('#identityNav');
    if(!nav||nav.dataset.identityDragBound)return;
    nav.dataset.identityDragBound='1';
    let dragged=null;
    nav.addEventListener('dragstart',event=>{
      const item=event.target.closest('.identity-nav-item');
      if(!item)return;
      dragged=item; item.classList.add('is-dragging');
      if(event.dataTransfer){event.dataTransfer.effectAllowed='move';event.dataTransfer.setData('text/plain',item.dataset.identityRoute||'');}
    });
    nav.addEventListener('dragover',event=>{
      if(!dragged)return;
      event.preventDefault();
      if(event.dataTransfer)event.dataTransfer.dropEffect='move';
      const target=event.target.closest('.identity-nav-item');
      if(!target||target===dragged)return;
      const rect=target.getBoundingClientRect();
      const before=event.clientY < rect.top+rect.height/2;
      const reference=before?target:target.nextSibling;
      if(reference===dragged||reference===dragged.nextSibling)return;
      nav.insertBefore(dragged,reference);
    });
    nav.addEventListener('drop',event=>{
      if(!dragged)return;
      event.preventDefault();
      const ids=$$('.identity-nav-item',nav).map(item=>Number(item.dataset.identityRoute));
      void saveIdentityOrder(ids);
    });
    nav.addEventListener('dragend',()=>{
      if(dragged)dragged.classList.remove('is-dragging');
      dragged=null;
    });
  }
  function disposeActiveModule() {
    state.moduleAbortController?.abort(); state.moduleAbortController=null;
    if(state.activeModule) {
      try { if(state.activeModuleCleanup) state.activeModuleCleanup(); state.activeModule.unmount?.($('#mainContent'),state.activeModuleContext); }
      catch(error) { console.error('Module unmount failed:',state.activeModule.id,error); }
    }
    state.activeModule=null; state.activeModuleContext=null; state.activeModuleCleanup=null;
  }
  async function mountOverviewLayout(root, generation) {
    // 总览页 = hero + 自由模块画布。待办/身份计划都是模块（tasks/plans），
    // 由画布的默认布局提供，用户可自由增删移动，不再有固定卡片。
    const canvasHost=root.querySelector('[data-overview-canvas]');
    if(!canvasHost) return;
    try {
      if(!document.querySelector('link[data-module-style="module-canvas"]')){
        const link=document.createElement('link');
        link.rel='stylesheet';
        link.href=`/module-canvas.css?v=${ASSET_VERSION}`;
        link.dataset.moduleStyle='module-canvas';
        document.head.appendChild(link);
      }
      const {mountModuleCanvas}=await import(`/module-canvas.js?v=${ASSET_VERSION}`);
      if(generation!==overviewLayoutGeneration||state.route.kind!=='overview'||state.query.trim()||!root.contains(canvasHost)) return;
      overviewCanvasCleanup=mountModuleCanvas({
        root:canvasHost,
        context:{api,identity:null,locale:state.data?.language||'zh-CN',escape:esc,notify:toast},
        canvasId:'overview',
        emptyTitle:'还没有自定义模块',
        emptyCopy:'把便签、待办、身份计划或其他模块放到总览页，随手加减。',
      });
    } catch(error) {
      console.error('Overview module canvas mount failed:',error);
    }
  }
  function render() {
    if (!state.data) return;
    sendPresence(false);
    // The standalone control page is gone; legacy links land on the AI pane's approvals tab.
    if (state.route.kind==='control') { state.route={kind:'hermes'}; hermesTab='control'; }
    if(state.control.timer){clearInterval(state.control.timer);state.control.timer=null;}
    overviewLayoutCleanup?.();
    overviewLayoutCleanup=null;
    overviewCanvasCleanup?.();
    overviewCanvasCleanup=null;
    state.toolboxCleanup?.(); state.toolboxCleanup=null;
    const layoutGeneration=++overviewLayoutGeneration;
    if(state.route.kind!=='identity'||identity(state.route.id)?.module_id!=='learner') state.identityShowAll=false;
    disposeActiveModule();
    updateStaticCopy(); renderIdentityNav();
    const main=$('#mainContent');
    const hermesPane=$('#hermesPane');
    const openlistPane=$('#openlistPane');
    const showingHermes=state.route.kind==='hermes';
    const showingOpenlist=state.route.kind==='openlist';
    const wasShowingHermes=!hermesPane.hidden;
    $('#appShell').classList.toggle('hermes-active',showingHermes||showingOpenlist);
    main.hidden=showingHermes||showingOpenlist;
    hermesPane.hidden=!showingHermes;
    openlistPane.hidden=!showingOpenlist;
    if(showingHermes){ensureHermesTabs();switchHermesTab(hermesTab);}
    if(wasShowingHermes&&!showingHermes){logHermesUi('leave');state.hermesDiagnosticId='';}
    // Keep the embedded service loading while its pane is hidden. Switching
    // pages is not a failed navigation and must not force another full load.
    if(showingHermes||showingOpenlist){$('#globalSearchInput').value=state.query;return;}
    if (state.query.trim()) { state.route={kind:'search'}; main.innerHTML=renderSearch(); }
    else if (state.route.kind==='identity') {
      const item=identity(state.route.id); if (!item) {state.route={kind:'overview'}; main.innerHTML=renderOverview();}
      else {
        const fallback=()=>renderIdentity(item);
        const moduleId='identity';
        const plugin=state.moduleImplementations[moduleId]||state.moduleImplementations.identity;
        const meta=state.modules.find(x=>x.id===moduleId);
        const moduleController=new AbortController();
        state.moduleAbortController=moduleController;
        const moduleApi=(url,method='GET',body,options={})=>api(url,method,body,{...options,signal:options.signal||moduleController.signal});
        const context={identity:item,locale:state.data.language||'zh-CN',escape:esc,api:moduleApi,refresh:reloadData,notify:toast,tasks:state.data.tasks.filter(task=>Number(task.identity_id)===Number(item.id)),renderDefault:fallback,module:meta};
        main.innerHTML=plugin?plugin.render(context):fallback();
        if(plugin) {
          state.activeModule=plugin; state.activeModuleContext=context;
          try { const cleanup=plugin.mount?.(main,context); if(typeof cleanup==='function') state.activeModuleCleanup=cleanup; }
          catch(error) { console.error('Module mount failed:',plugin.id,error); }
        }
      }
    } else if (state.route.kind==='toolbox') {
      main.innerHTML='<div id="toolboxMount"></div>';
      const generation=++toolboxGeneration;
      const category=state.route.category||'';
      const loadToolboxModule=async()=>{
        try{return await import(`/toolbox.js?v=${ASSET_VERSION}`);}
        catch(firstError){ await new Promise(resolve=>setTimeout(resolve,700)); return import(`/toolbox.js?v=${ASSET_VERSION}`); }
      };
      loadToolboxModule().then(({mountToolbox})=>{
        if(generation!==toolboxGeneration||state.route.kind!=='toolbox')return;
        state.toolboxCleanup=mountToolbox($('#toolboxMount'),{api,language:state.data.language||'zh-CN',deviceId:state.toolboxDeviceId,category,notify:toast,confirm:confirmAction,navigate:nextCategory=>{state.route={kind:'toolbox',category:nextCategory||''};render();}});
      }).catch(error=>{console.error('Toolbox load failed:',error);const en=(state.data?.language||'zh-CN')==='en';main.innerHTML=`<div class="toolbox-loading">${en?'Toolbox could not be loaded.':'工具箱加载失败。'}<button type="button" class="button small" id="toolboxRetry">${en?'Retry':'重试'}</button></div>`;$('#toolboxRetry')?.addEventListener('click',()=>render());});
    } else if (state.route.kind==='control') {
      main.innerHTML=renderControl();
      mountControl(main);
    } else if (state.route.kind==='settings') {
      main.innerHTML=renderSettingsPage();
      bindSettingsPage();
    } else if (state.route.kind==='search') main.innerHTML=renderSearch();
    else main.innerHTML=renderOverview();
    $('#globalSearchInput').value=state.query;
    if(state.user?.role!=='admin'){$$('[data-open-openlist],#aiAgentPilot').forEach(el=>el.hidden=true);}
    if(state.route.kind==='overview'&&!state.query.trim()) {
      mountOverviewLayout(main,layoutGeneration);
    }
    if(backCore){
      backCore.setLocale(state.data?.language||'zh-CN');
      backCore.mountSlots(document,{api, state, notify:toast, navigate:route=>{state.route=route;render();}});
    }
  }
  function heroArt() {
    return `<div class="hero-art" aria-hidden="true"><svg viewBox="0 0 230 126" fill="none">
      <ellipse class="ha-shadow" cx="123" cy="112" rx="100" ry="7" opacity=".7"/>
      <path class="ha-book-soft" d="M23 91h97a4 4 0 0 1 4 4v9H23z"/><path class="ha-page" d="M18 82h95a4 4 0 0 1 4 4v8H18z"/>
      <path class="ha-book-strong" d="M54 66h91a4 4 0 0 1 4 4v11H54z"/><path class="ha-book-mid" d="M49 57h91a4 4 0 0 1 4 4v7H49z"/>
      <path class="ha-page" d="M75 42h74a4 4 0 0 1 4 4v11H75z"/><path class="ha-stack-top" d="M69 34h82a4 4 0 0 1 4 4v7H69z"/>
      <path class="ha-stem" d="M171 99c2-27 3-46 1-69" stroke-width="2" stroke-linecap="round"/>
      <path class="ha-leaf-1" d="M171 54c-20-1-29-10-31-23 16 0 28 7 31 23Z"/><path class="ha-leaf-2" d="M172 44c2-17 11-27 25-30 2 15-6 26-25 30Z"/>
      <path class="ha-leaf-3" d="M171 70c-19-1-28-8-32-20 16-2 27 5 32 20Z"/><path class="ha-leaf-4" d="M173 65c7-14 17-20 30-19-4 14-13 21-30 19Z"/>
      <path class="ha-leaf-2" d="M168 84c-12 0-20-5-23-14 11-1 19 4 23 14Z"/><path class="ha-leaf-3" d="M174 83c5-11 12-16 22-15-3 11-10 16-22 15Z"/>
      <path class="ha-pot" d="M156 105h31l-4 13h-24z"/><path class="ha-pot-rim" d="M156 105h31l-2 5h-28z"/>
      <circle class="ha-dot-a" cx="40" cy="28" r="2"/><circle class="ha-dot-b" cx="198" cy="84" r="2"/>
    </svg></div>`;
  }
  function localSummary() {
    const open=state.data.tasks.filter(x=>!x.done); const done=state.data.tasks.filter(x=>x.done);
    if(!open.length) return t('summaryClear');
    const first=[...open].sort((a,b)=>(a.due_at||'9999').localeCompare(b.due_at||'9999'))[0];
    return `${t('summaryIntro',{open:open.length,done:done.length})} ${t('summaryPriority',{task:first.title})}`;
  }
  function taskRows(tasks, options={}) {
    if(!tasks.length) return `<div class="empty-state">${esc(options.empty || t('noTasks'))}</div>`;
    return tasks.map(task=>{
      const item=identity(task.identity_id);
      return `<div class="task-row ${task.done?'is-done':''}" data-task-row="${task.id}" role="group" aria-label="${esc(task.title)}">
        <button class="task-check ${task.done?'done':''}" data-task-toggle="${task.id}" aria-pressed="${task.done?'true':'false'}" aria-label="${esc(task.done?t('undo'):t('markDone'))}">${task.done?icon('check'):''}</button>
        <span class="task-title" title="${esc(task.title)}">${esc(task.title)}</span>
        ${task.done?`<span class="task-done-badge">${icon('check')}<span>${esc(t('doneLabel'))}</span></span>`:''}
        ${task.due_at?`<span class="task-due">${icon('calendar')}${esc(dueLabel(task.due_at))}</span>`:''}
        ${options.showIdentity?identityTag(task.identity_id):''}
        <span class="task-actions"><button class="mini-icon-button neutral" data-task-postpone="${task.id}" aria-label="${esc(t('postpone'))}" title="${esc(t('postpone'))}">${icon('clock')}</button>${state.data.identities.length>1?`<button class="mini-icon-button neutral" data-task-move="${task.id}" aria-label="${esc(t('moveToIdentity'))}" title="${esc(t('moveToIdentity'))}">${icon('user')}</button>`:''}<button class="mini-icon-button" data-task-delete="${task.id}" aria-label="${esc(t('delete'))}" title="${esc(t('delete'))}">${icon('trash')}</button></span>
        ${options.showArrow&&item?`<button class="row-arrow" data-open-identity="${item.id}" aria-label="${esc(t('openIdentity'))}">${icon('chevron')}</button>`:''}
      </div>`;
    }).join('');
  }
  function planCard(item) {
    const s=getStats(item); const color=colorOf(item);
    return `<article class="plan-card" data-open-identity="${item.id}" tabindex="0" role="button" aria-label="${esc(t('openIdentity'))}: ${esc(item.name)}">
      <div class="plan-top"><span class="plan-icon ${color}${colorClass(item)}">${identityIconMarkup(item)}</span><div><div class="plan-name">${esc(item.name)}</div><div class="plan-desc">${esc(item.description||t('noDescription'))}</div></div><span class="plan-arrow">${icon('chevron')}</span></div>
      <div class="plan-metrics"><div class="plan-metric"><span>${esc(t('weekPlan'))}</span><strong>${s.weekly.length||0}</strong></div><div class="plan-metric"><span>${esc(t('completed'))}</span><strong>${s.completed}</strong></div><div class="plan-metric"><span>${esc(t('remaining'))}</span><strong>${s.open}</strong></div></div>
      <div class="plan-progress"><div class="progress-line"><progress class="native-progress" max="100" value="${s.progress}">${s.progress}%</progress></div><span class="plan-percent">${s.progress}%</span></div>
    </article>`;
  }
	  function renderOverview() {
    return `<section class="hero"><div class="hero-copy"><h1>${esc(t('overview'))}</h1><p>${esc(t('overviewSubtitle'))}</p></div><div class="hero-aside"><div class="hero-motto">${esc(t('greeting'))}<br><span class="hero-divider-mark">—</span></div>${heroArt()}</div></section>
      <section class="overview-modules" aria-label="自定义模块"><div data-overview-canvas></div></section>`;
  }
  function safePilotSources(sources) {
    if(!Array.isArray(sources))return [];
    return sources.slice(0,2).filter(source=>{
      try {
        const url=new URL(source.url);
        const hosts=['www.moe.gov.cn','moe.gov.cn','yankao.neea.edu.cn','yz.chsi.com.cn'];
        return hosts.includes(url.hostname)&&!url.username&&!url.password&&!url.hash&&!url.port&&
          (url.protocol==='https:'||(url.protocol==='http:'&&['www.moe.gov.cn','moe.gov.cn'].includes(url.hostname)))&&
          typeof source.excerpt==='string'&&source.excerpt.trim();
      } catch {return false;}
    });
  }
  function renderAiPilotFeedback() {
    if(state.aiPilotLoading) return `<p class="ai-pilot-status">${esc(pilotCopy('loading'))}</p>`;
    if(state.aiPilotError) return `<p class="ai-pilot-error" role="alert">${esc(state.aiPilotError)}</p>`;
    const sources=safePilotSources(state.aiPilotSources);
    if(state.aiPilotAnswer&&sources.length) {
      const seconds=Number(state.aiPilotTimings?.total_seconds);
      return `<p class="ai-pilot-answer"><strong>${esc(pilotCopy('answerLabel'))}</strong> ${esc(state.aiPilotAnswer)}</p><div class="ai-chat-sources"><strong>${esc(ac('sources'))}</strong>${sources.map(source=>`<div class="ai-chat-source"><a href="${esc(source.url)}" target="_blank" rel="noopener noreferrer">${esc(String(source.title||source.url).slice(0,160))}</a><p>${esc(ac('evidence'))} ${esc(source.excerpt.slice(0,900))}</p></div>`).join('')}</div>${Number.isFinite(seconds)?`<p>${esc(pilotCopy('timingLabel'))}: ${seconds.toFixed(1)} s</p>`:''}`;
    }
    return '';
  }

  function renderAiChatReply() {
	    if(state.aiChatLoading) return `<p class="ai-chat-status-line">${esc(ac('asking'))}</p>`;
	    if(state.aiChatError) return `<p class="ai-chat-error">${esc(state.aiChatError)}</p>`;
    if(!state.aiChatAnswer) return '';
    const citations=Array.isArray(state.aiChatSources)?state.aiChatSources:[];
    return `<div class="ai-chat-answer">${esc(state.aiChatAnswer)}</div>${citations.length?`<div class="ai-chat-sources"><strong>${esc(ac('sources'))}</strong>${citations.map(source=>`<div class="ai-chat-source"><a href="${esc(source.source_url)}" target="_blank" rel="noopener noreferrer">${esc(source.source_title||source.source_url)}</a>${source.source_date?`<span class="ai-chat-source-date">${esc(source.source_date)}</span>`:''}${source.cited_text?`<p>${esc(ac('evidence'))} ${esc(source.cited_text)}</p>`:''}</div>`).join('')}</div>`:`<p class="ai-chat-no-sources">${esc(ac('noSources'))}</p>`}`;
  }
  function renderAiAgentReply() {
    if(state.aiAgentLoading) return `<p class="ai-chat-status-line">${esc(hac('asking'))}</p>`;
    const allowed=new Set(['mcp__workbench__read_pilot_fixture','mcp__workbench__read_pilot_activity','mcp__workbench__propose_workbench_change']);
    const phases=new Set(['started','completed','failed']);
    const latest=new Map();
    if(Array.isArray(state.aiAgentToolEvents)) for(const event of state.aiAgentToolEvents){
      if(event&&allowed.has(event.tool)&&phases.has(event.phase))latest.set(event.tool,event.phase);
    }
    const statusLabel={started:hac('toolStarted'),completed:hac('toolCompleted'),failed:hac('toolFailed')};
    const eventSummary=[...latest.entries()].map(([tool,phase])=>`${hermesToolLabel(tool)}（${statusLabel[phase]}）`).join(' · ');
    const eventMarkup=eventSummary?`<p class="ai-agent-tools">${esc(hac('toolEvents'))} ${esc(eventSummary)}</p>`:'';
    if(state.aiAgentError) return `<p class="ai-chat-error" role="alert">${esc(state.aiAgentError)}</p>${eventMarkup}`;
    if(!state.aiAgentAnswer) return eventMarkup;
    const tools=Array.isArray(state.aiAgentTools)?state.aiAgentTools:[];
    const workbenchTools=tools.filter(name=>name.startsWith('mcp__workbench__'));
    const visibleTools=workbenchTools.length?workbenchTools:tools;
    const usage=visibleTools.length?`${hac('tools')} ${visibleTools.map(hermesToolLabel).join(' · ')}`:hac('direct');
    return `<div class="ai-chat-answer">${esc(state.aiAgentAnswer)}</div>${eventMarkup||`<p class="ai-agent-tools">${esc(usage)}</p>`}`;
  }
  function resetAiChat() {
    state.aiChatRequestId=(state.aiChatRequestId||0)+1;
    state.aiChatQuestion='';state.aiChatAnswer='';state.aiChatSources=[];state.aiChatError='';state.aiChatLoading=false;
  }
  function renderLearnerIdentity(item) {
    const s=getStats(item); let tasks=s.mine;
    if(state.identityFilter==='open') tasks=tasks.filter(x=>!x.done);
    else if(state.identityFilter==='done') tasks=tasks.filter(x=>x.done);
    const color=colorOf(item); const visible=state.identityShowAll?tasks:tasks.slice(0,3);
    const terms=key=>identityTerm(item,key);
    return `<div class="identity-page-head learner-page-head"><span class="identity-hero-icon ${color}${colorClass(item)}">${identityIconMarkup(item)}</span><div><h1>${esc(item.name)}</h1>${item.description?`<p>${esc(item.description)}</p>`:''}</div><div class="page-actions"><button class="button" id="editIdentityBtn">${icon('edit')}${esc(t('edit'))}</button><button class="button primary" id="identityAddTask">${icon('plus')}${esc(terms('addTask'))}</button></div></div>
      <section class="card learner-progress-card"><div class="section-heading"><span class="section-heading-icon">${icon('chart')}</span><h2>${esc(terms('weekPlan'))}</h2><span class="heading-spacer"></span><span class="learner-progress-summary">${s.progress}% ${esc(terms('progress'))}</span></div><div class="learner-plan-metrics"><div class="learner-plan-metric"><span>${esc(terms('weeklyGoal'))}</span><strong>${s.goal}</strong></div><div class="learner-plan-metric"><span>${esc(t('completed'))}</span><strong>${s.completed}</strong></div><div class="learner-plan-metric"><span>${esc(terms('remaining'))}</span><strong>${s.open}</strong></div></div><div class="plan-progress"><div class="progress-line"><progress class="native-progress" max="100" value="${s.progress}">${s.progress}%</progress></div><span class="plan-percent">${s.progress}%</span></div><p class="learner-goal-hint">${esc(terms('weeklyGoalHint'))}</p></section>
      <section class="card identity-tasks-card learner-arrangements-card"><div class="section-heading"><span class="section-heading-icon">${icon('doc')}</span><h2>${esc(terms('allTasks'))}</h2><span class="section-count">${tasks.length}</span><div class="filter-pills"><button class="filter-pill ${state.identityFilter==='open'?'active':''}" data-identity-filter="open">${esc(terms('openTasks'))}</button><button class="filter-pill ${state.identityFilter==='done'?'active':''}" data-identity-filter="done">${esc(terms('completedTasks'))}</button><button class="filter-pill ${state.identityFilter==='all'?'active':''}" data-identity-filter="all">${esc(t('all'))}</button></div></div><div class="task-list">${taskRows(visible,{empty:terms('noTasks')})}</div>${tasks.length>3?`<button class="tasks-more learner-tasks-more" id="learnerExpandTasks">${esc(state.identityShowAll?terms('showLess'):terms('showMore'))} ${icon(state.identityShowAll?'arrow':'chevron')}</button>`:''}</section>`;
  }
  function renderIdentity(item) {
    if(item.module_id==='learner') return renderLearnerIdentity(item);
    const s=getStats(item); let tasks=s.mine;
    if(state.identityFilter==='open') tasks=tasks.filter(x=>!x.done);
    else if(state.identityFilter==='done') tasks=tasks.filter(x=>x.done);
    const color=colorOf(item); const terms=key=>identityTerm(item,key);
    return `<div class="identity-page-head"><span class="identity-hero-icon ${color}${colorClass(item)}">${identityIconMarkup(item)}</span><div><h1>${esc(item.name)}</h1>${item.description?`<p>${esc(item.description)}</p>`:''}</div><div class="page-actions"><button class="button" id="editIdentityBtn">${icon('edit')}${esc(t('edit'))}</button><button class="button primary" id="identityAddTask">${icon('plus')}${esc(terms('addTask'))}</button></div></div>
      <div class="identity-stats"><div class="stat-card"><div class="stat-label">${esc(terms('weekPlan'))}</div><div class="stat-number">${s.weekly.length}</div><div class="stat-caption">${esc(terms('weeklyGoal'))}: ${s.goal}</div></div><div class="stat-card"><div class="stat-label">${esc(t('completed'))}</div><div class="stat-number">${s.completed}</div><div class="stat-caption">${s.progress}% ${esc(terms('progress'))}</div></div><div class="stat-card"><div class="stat-label">${esc(terms('remaining'))}</div><div class="stat-number">${s.open}</div><div class="stat-caption">${esc(terms('taskCount'))}</div></div></div>
      <div class="identity-detail-grid"><section class="card identity-tasks-card"><div class="section-heading"><span class="section-heading-icon">${icon('doc')}</span><h2>${esc(terms('allTasks'))}</h2><div class="filter-pills"><button class="filter-pill ${state.identityFilter==='open'?'active':''}" data-identity-filter="open">${esc(terms('openTasks'))}</button><button class="filter-pill ${state.identityFilter==='done'?'active':''}" data-identity-filter="done">${esc(terms('completedTasks'))}</button><button class="filter-pill ${state.identityFilter==='all'?'active':''}" data-identity-filter="all">${esc(t('all'))}</button></div></div><div class="task-list">${taskRows(tasks,{empty:terms('noTasks')})}</div></section><aside class="card identity-side-card"><h3>${esc(terms('weekPlan'))}</h3><div class="plan-metrics"><div class="plan-metric"><span>${esc(terms('weeklyGoal'))}</span><strong>${s.goal}</strong></div><div class="plan-metric"><span>${esc(t('completed'))}</span><strong>${s.completed}</strong></div><div class="plan-metric"><span>${esc(terms('remaining'))}</span><strong>${s.open}</strong></div></div><div class="plan-progress"><div class="progress-line"><progress class="native-progress" max="100" value="${s.progress}">${s.progress}%</progress></div><span class="plan-percent">${s.progress}%</span></div><div class="focus-empty progress-note">${s.open?`${esc(terms('remaining'))}: ${s.open} · ${esc(terms('progress'))}: ${s.progress}%`:esc(t('summaryClear'))}</div></aside></div>`;
  }
  function renderSearch() {
    const q=state.query.trim().toLocaleLowerCase(locale());
    if(!q) return `<div class="search-view-head"><h1>${esc(t('searchTitle'))}</h1></div><div class="card search-empty">${esc(t('noSearch'))}</div>`;
    const tasks=state.data.tasks.filter(x=>x.title.toLocaleLowerCase(locale()).includes(q));
    const identities=state.data.identities.filter(x=>(x.name+' '+x.description).toLocaleLowerCase(locale()).includes(q));
    const results=[...tasks.map(x=>({kind:'task',item:x})),...identities.map(x=>({kind:'identity',item:x}))];
    return `<div class="search-view-head"><h1>${esc(t('searchTitle'))}</h1><span class="search-query">“${esc(state.query)}”</span></div>${results.length?`<div class="search-results">${results.map(r=>r.kind==='task'?`<div class="search-result" data-open-identity="${r.item.identity_id}"><span class="section-heading-icon">${icon('doc')}</span><div class="search-result-main"><div class="search-result-title">${esc(r.item.title)}</div><div class="search-result-meta">${esc(dueLabel(r.item.due_at)||t('allTasks'))} · ${esc(identity(r.item.identity_id)?.name||'')}</div></div>${identityTag(r.item.identity_id)}${icon('chevron')}</div>`:`<div class="search-result" data-open-identity="${r.item.id}"><span class="plan-icon ${colorOf(r.item)}${colorClass(r.item)}">${icon(iconName(r.item))}</span><div class="search-result-main"><div class="search-result-title">${esc(r.item.name)}</div><div class="search-result-meta">${esc(r.item.description||'')}</div></div>${icon('chevron')}</div>`).join('')}</div>`:`<div class="card search-empty">${esc(t('noResults'))} ${esc(t('searchEmpty'))}</div>`}`;
  }
  // ------------------------------------------------------------- 在不在
  const presenceState={sentAt:0,lastInteraction:Date.now()};
  ['pointerdown','keydown','wheel','touchstart'].forEach(name=>document.addEventListener(name,()=>{presenceState.lastInteraction=Date.now();},true));
  function presencePayload(){
    const identityId=state.route.kind==='identity'?state.route.id:null;
    return {view:state.route.kind+(identityId?':'+identityId:''),identity_id:identityId||null,visible:!document.hidden,idle_seconds:Math.round((Date.now()-presenceState.lastInteraction)/1000)};
  }
  function sendPresence(force){
    if(!state.data)return;
    const now=Date.now();
    if(!force&&now-presenceState.sentAt<15000)return;
    presenceState.sentAt=now;
    api('/api/presence/heartbeat','POST',presencePayload()).catch(()=>{});
  }
  setInterval(()=>{if(!document.hidden)sendPresence(true);},30000);
  document.addEventListener('visibilitychange',()=>sendPresence(true));

  // --------------------------------------------------------------- AI 动作
  const CONTROL_LABELS={'workbench.search_capabilities':'发现能力','workbench.get_context':'读取上下文','workbench.get_presence':'读在不在','workbench.get_module':'读取模块','workbench.get_identity':'读取身份','workbench.list_tasks':'读待办','workbench.create_task':'新建任务','workbench.update_task':'修改任务','workbench.notify':'发通知','workbench.delete_task':'删除任务','workbench.undo':'撤销','workbench.apply_receipt':'确认执行'};
  function controlLabel(name){return CONTROL_LABELS[name]||String(name||'').replace('workbench.','');}
  function controlClock(ts){const d=new Date(ts);if(Number.isNaN(d.getTime()))return String(ts||'');const pad=n=>String(n).padStart(2,'0');const today=new Date();const sameDay=d.toDateString()===today.toDateString();return (sameDay?'':`${d.getMonth()+1}/${d.getDate()} `)+`${pad(d.getHours())}:${pad(d.getMinutes())}`;}
  function controlArgsText(args){if(!args)return '（无参数）';const keys=Object.keys(args);if(!keys.length)return '（无参数）';return keys.map(k=>`${k}=${typeof args[k]==='object'?JSON.stringify(args[k]):String(args[k])}`).join(' · ');}
  function controlDiffText(diff){if(!diff)return '';try{return JSON.stringify(diff,null,1);}catch(_){return String(diff);}}
  function controlMmss(seconds){const s=Math.max(0,Math.floor(seconds));return `${String(Math.floor(s/60)).padStart(2,'0')}:${String(s%60).padStart(2,'0')}`;}
  function renderControl(){
    return `<section class="control-view">
      <div class="control-head"><div><h1>AI 动作</h1><p class="control-sub">Ekko 在工作台里做的每一步都记在这里：先看得到，再决定要不要。破坏性操作会等你点确认才真的执行。</p></div><button class="button small" id="controlRefresh">${icon('refresh')}<span>刷新</span></button></div>
      <div class="control-block" id="controlPendingBlock"></div>
      <div class="control-block" id="controlTimelineBlock"></div>
    </section>`;
  }
  function renderControlPending(){
    const items=state.control.pending||[];
    const head=`<h2 class="control-block-title">${icon('clock')}<span>等你确认</span><span class="control-count">${items.length}</span></h2>`;
    if(!items.length)return `${head}<p class="control-empty">没有待确认的动作。AI 要删除或改动数据时，会先来这里等你点头。</p>`;
    return head+`<div class="control-stack">`+items.map(item=>`<article class="control-card">
      <div class="control-card-top"><strong>${esc(controlLabel(item.capability))}</strong><span class="control-tier ${esc(item.tier||'T2')}">${esc(item.tier||'T2')}</span><span class="control-countdown" data-control-expire="${Number(item.expires_at)||0}">${controlMmss(Number(item.expires_in)||0)}</span></div>
      <p class="control-args">${esc(item.summary||'')}${item.summary?'<br>':''}参数：${esc(controlArgsText(item.args))}</p>
      ${item.diff?`<pre class="control-diff">${esc(controlDiffText(item.diff))}</pre>`:''}
      <div class="control-actions"><button class="button primary small" data-control-confirm="${esc(item.receipt)}">确认执行</button><button class="button small" data-control-reject="${esc(item.receipt)}">丢弃</button></div>
    </article>`).join('')+`</div>`;
  }
  function renderControlTimeline(){
    const all=state.control.entries||[];
    const head=`<h2 class="control-block-title">${icon('chart')}<span>动作时间线</span></h2>`;
    if(state.control.error)return head+`<p class="control-error">${esc(state.control.error)}</p>`;
    if(!all.length)return head+`<p class="control-empty">还没有记录。让 Ekko 建一条待办试试。</p>`;
    const isRead=entry=>entry.tier==='T0'&&!entry.diff;
    const writes=all.filter(entry=>!isRead(entry));
    const reads=all.filter(isRead);
    const entries=state.control.showReads?writes.concat(reads):writes;
    const readToggle=reads.length?`<button class="control-link" data-control-reads="1">${state.control.showReads?'收起读取记录':`显示 ${reads.length} 条读取记录`}</button>`:'';
    if(!entries.length)return head+`<p class="control-empty">最近只有只读操作（读待办、读上下文），没有改动过数据。</p>`+`<div class="control-row-foot">${readToggle}</div>`;
    return head+entries.map(entry=>{
      const rejected=entry.result&&entry.result.rejected;
      let status;
      if(rejected)status=`<span class="control-chip rejected">已丢弃</span>`;
      else if(!entry.ok)status=`<span class="control-chip fail">失败</span>`;
      else if(entry.undone_at)status=`<span class="control-chip undone">已撤销</span>`;
      else if(entry.result&&Object.keys(entry.result).some(key=>key.startsWith('would_')))status=`<span class="control-chip">仅预览</span>`;
      else if(entry.tier==='T0')status=`<span class="control-chip">已读取</span>`;
      else status=`<span class="control-chip ok">已执行</span>`;
      const undone='';
      const undo=entry.undoable&&!entry.undone_at&&!rejected?`<button class="control-link" data-control-undo="${esc(entry.receipt)}">撤销</button>`:'';
      const diff=entry.diff?`<pre class="control-diff" hidden data-control-diff="${esc(entry.receipt)}">${esc(controlDiffText(entry.diff))}</pre>`:'';
      const detail=entry.diff?`<button class="control-link" data-control-detail="${esc(entry.receipt)}" title="查看这一步具体改动了哪些字段">看改动</button>`:'';
      return `<article class="control-row ${entry.ok?'':'fail'}${entry.undone_at?' undone':''}"><div class="control-row-main"><span class="control-tier ${esc(entry.tier||'')}">${esc(entry.tier||'')}</span><strong>${esc(controlLabel(entry.capability))}</strong>${status}${undone}<span class="control-actor">${esc(String(entry.actor||'').replace(/^(agent|user):/,''))}</span><time>${esc(controlClock(entry.ts))}</time></div><p class="control-args">${esc(controlArgsText(entry.args))}</p>${diff}<div class="control-row-foot">${undo}${detail}</div></article>`;
    }).join('')+(readToggle?`<div class="control-row-foot">${readToggle}</div>`:'');
  }
  function paintControl(){
    if(state.route.kind!=='control')return;
    const pending=$('#controlPendingBlock'), timeline=$('#controlTimelineBlock');
    if(!pending||!timeline)return;
    pending.innerHTML=renderControlPending();
    timeline.innerHTML=renderControlTimeline();
  }
  async function loadControl(){
    if(state.route.kind==='control'&&!state.control.entries.length){const p=$('#controlPendingBlock');if(p)p.innerHTML='<p class="control-empty">正在读取…</p>';}
    try{
      const [audit,pending]=await Promise.all([api('/api/control/audit?limit=100'),api('/api/control/pending')]);
      state.control.entries=audit.entries||[];
      state.control.pending=pending.pending||[];
      state.control.error='';
    }catch(err){state.control.error=err.message||'读取失败';}
    paintControl();
    setControlDot((state.control.pending||[]).length);
  }
  function setControlDot(count){const dot=$('#hermesNavDot');if(dot)dot.hidden=!count;const nav=$('#hermesNav');if(nav)nav.title=count?`AI 有 ${count} 个动作等你确认`:'AI';}
  function ensureHermesTabs(){
    const pane=$('#hermesPane');
    if(!pane)return;
    let tabs=pane.querySelector('.hermes-tabs');
    if(!tabs){
      tabs=document.createElement('div');tabs.className='hermes-tabs';
      tabs.innerHTML=`<button type="button" class="hermes-tab" data-hermes-tab="chat">AI 对话</button><button type="button" class="hermes-tab" data-hermes-tab="control">动作与审批</button>`;
      const view=document.createElement('div');view.className='hermes-tabview';view.id='hermesControlView';view.hidden=true;
      pane.prepend(tabs);pane.append(view);
    }
    if(!tabs.dataset.wbBound){
      tabs.dataset.wbBound='1';
      tabs.addEventListener('click',e=>{const b=e.target.closest('[data-hermes-tab]');if(b)switchHermesTab(b.dataset.hermesTab);});
    }
  }
  function switchHermesTab(tab){
    hermesTab=tab;
    const pane=$('#hermesPane');const frame=$('#hermesFrame');const status=$('#hermesFrameStatus');const view=$('#hermesControlView');
    if(!pane||!view)return;
    pane.querySelectorAll('.hermes-tab').forEach(b=>{const on=b.dataset.hermesTab===tab;b.classList.toggle('active',on);b.setAttribute('aria-selected',String(on));});
    if(tab==='control'){
      frame.hidden=true;status.hidden=true;view.hidden=false;
      view.innerHTML=renderControl();
      mountControl(view);
    }else{
      view.hidden=true;view.innerHTML='';
      if(state.control.timer){clearInterval(state.control.timer);state.control.timer=null;}
      frame.hidden=false;status.hidden=false;
    }
  }
  async function refreshControlBadge(){try{const data=await api('/api/control/pending');state.control.pending=data.pending||[];setControlDot(state.control.pending.length);}catch(_){setControlDot(0);}}
  function mountControl(root){
    if(state.control.timer)clearInterval(state.control.timer);
    state.control.timer=setInterval(()=>{
      const nodes=$$('[data-control-expire]',root);
      if(!nodes.length)return;
      const now=Date.now()/1000;
      let expired=false;
      nodes.forEach(node=>{const left=Number(node.dataset.controlExpire)-now;node.textContent=controlMmss(left);if(left<=0)expired=true;});
      if(expired&&!state.control.loading){state.control.loading=true;loadControl().finally(()=>{state.control.loading=false;});}
    },1000);
    loadControl();
  }
  function openControlConfirmModal(receipt){
    const item=(state.control.pending||[]).find(row=>row.receipt===receipt);
    if(!item)return;
    openModal(`<div class="modal-header"><div><h2>确认让 AI 执行？</h2><p>${esc(controlLabel(item.capability))} · 这一步会真的改动工作台数据</p></div><button class="modal-close" data-modal-close aria-label="${esc(t('close'))}">×</button></div><p class="control-args">参数：${esc(controlArgsText(item.args))}</p>${item.diff?`<pre class="control-diff">${esc(controlDiffText(item.diff))}</pre>`:''}<div class="modal-footer"><button class="button" data-modal-close>再想想</button><button class="button primary" id="controlConfirmGo">确认执行</button></div>`);
    $('#controlConfirmGo').addEventListener('click',async()=>{
      try{const result=await api('/api/control/confirm','POST',{receipt});closeModal();toast(`已执行：${controlLabel(result.capability)}`,'success');}
      catch(error){closeModal();toast(error.message||'执行失败','error');}
      await loadControl();
    });
  }
  async function controlReject(receipt){
    try{await api('/api/control/reject','POST',{receipt});toast('已丢弃，什么都没改');}catch(error){toast(error.message||'丢弃失败','error');}
    await loadControl();
  }
  async function controlUndo(receipt){
    try{await api('/api/control/undo','POST',{receipt});toast('已撤销','success');}catch(error){toast(error.message||'撤销失败','error');}
    await loadControl();
  }

  function renderLanguageOptions() {
    return LOCALES.map(item=>`<button class="language-option ${state.data.language===item.id?'selected':''}" data-language="${item.id}">${esc(item.label)}${state.data.language===item.id?`<span class="language-check">✓</span>`:''}</button>`).join('');
  }
  function openModal(content, wide=false) {
    const root=$('#modalRoot'); root.innerHTML=`<div class="modal-backdrop" data-modal-backdrop><section class="modal-card ${wide?'wide-modal':''}" role="dialog" aria-modal="true">${content}</section></div>`;
  }
  function closeModal(){ $('#modalRoot').innerHTML=''; }
  $('#modalRoot').addEventListener('click',e=>{
    if(e.target.closest('[data-modal-close]')||e.target.matches('[data-modal-backdrop]'))closeModal();
  });
  function confirmAction(message, confirmLabel, options={}) {
    return new Promise(resolve => {
      const danger=Boolean(options.danger);
      const layer=document.createElement('div');
      layer.className='confirm-layer';
      layer.innerHTML=`<div class="modal-backdrop" id="confirmBackdrop"><section class="modal-card confirm-card" role="alertdialog" aria-modal="true" aria-labelledby="confirmTitle"><div class="modal-header"><div><h2 id="confirmTitle">${esc(options.title||t('confirmTitle'))}</h2><p>${esc(message)}</p></div></div><div class="modal-footer"><button type="button" class="button" id="confirmCancel">${esc(t('cancel'))}</button><button type="button" class="button${danger?' danger':' primary'}" id="confirmOk">${esc(confirmLabel||t('confirm'))}</button></div></section></div>`;
      document.body.appendChild(layer);
      let settled=false;
      const done=value=>{ if(settled)return; settled=true; document.removeEventListener('keydown',onKey); layer.remove(); resolve(value); };
      const onKey=event=>{ if(event.key==='Escape')done(false); };
      document.addEventListener('keydown',onKey);
      layer.querySelector('#confirmCancel').addEventListener('click',()=>done(false));
      layer.querySelector('#confirmOk').addEventListener('click',()=>done(true));
      layer.querySelector('#confirmBackdrop').addEventListener('click',event=>{ if(event.target.id==='confirmBackdrop')done(false); });
      layer.querySelector('#confirmOk').focus();
    });
  }
  // ---- Natural-language quick add: "明天下午三点 交周报 #工作者" ----
  const CN_NUMBER = {'一':1,'二':2,'两':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8,'九':9,'十':10,'十一':11,'十二':12};
  function quickAddParse(text) {
    const original = String(text || '').trim();
    const out = {title: original, identityId: null, identityLabel: '', due: ''};
    if (!original) return out;
    let rest = original;
    const consume = match => { if (match) rest = rest.replace(match[0], ' '); };
    const pad = value => String(value).padStart(2, '0');

    const idMatch = rest.match(/#([^\s#]+)/);
    if (idMatch) {
      const wanted = idMatch[1];
      const found = state.data.identities.find(item => item.name === wanted || item.name.toLowerCase() === wanted.toLowerCase());
      if (found) { out.identityId = Number(found.id); out.identityLabel = found.name; consume(idMatch); }
    }

    const now = new Date();
    const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
    let day = null;
    let hours = null;
    let minutes = 0;
    let nightDate = null;
    const setOffset = offset => { day = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset); };

    const relative = [[/(大后天)/, 3], [/(后天)/, 2], [/(明天|明日|tomorrow)/i, 1], [/(今天|今日|today)/i, 0]];
    for (const [pattern, offset] of relative) {
      const match = rest.match(pattern);
      if (match) { setOffset(offset); consume(match); break; }
    }

    if (!day) {
      const match = rest.match(/(?:三|3)\s*天后/);
      if (match) { setOffset(3); consume(match); }
    }

    if (!day) {
      const match = rest.match(/(下+)?(?:周|星期|礼拜)([一二三四五六日天1-7])/);
      if (match) {
        const weekday = {'一':1,'二':2,'三':3,'四':4,'五':5,'六':6,'日':0,'天':0,'1':1,'2':2,'3':3,'4':4,'5':5,'6':6,'7':0}[match[2]];
        const todayWeekday = now.getDay();
        let delta = (weekday - todayWeekday + 7) % 7;
        if (match[1]) delta = (delta || 7) + 7 * (match[1].length - 1);
        setOffset(delta); consume(match);
      }
    }

    if (!day) {
      const match = rest.match(/(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]/);
      if (match) {
        const month = Number(match[1]); const date = Number(match[2]);
        let year = now.getFullYear();
        if (new Date(year, month - 1, date) < startOfToday) year += 1;
        day = new Date(year, month - 1, date); consume(match);
      }
    }

    if (!day) {
      const match = rest.match(/(?:(\d{4})-)?(\d{1,2})-(\d{1,2})/);
      if (match) {
        const year = match[1] ? Number(match[1]) : now.getFullYear();
        day = new Date(year, Number(match[2]) - 1, Number(match[3])); consume(match);
      }
    }

    const colon = rest.match(/(\d{1,2}):(\d{2})/);
    if (colon) { hours = Number(colon[1]); minutes = Number(colon[2]); consume(colon); }
    if (hours === null) {
      // 中文数字时间：一点/两点/三点半/十一点
      const match = rest.match(/(上午|早上|中午|下午|傍晚|晚上|今晚|明晚|夜里)?\s*(\d{1,2}|十一|十二|[一二两三四五六七八九十])\s*[点时](半|一刻|\d{1,2}分?)?/);
      if (match) {
        const period = match[1] || '';
        hours = CN_NUMBER[match[2]] !== undefined ? CN_NUMBER[match[2]] : Number(match[2]);
        if (/下午|傍晚|晚上|今晚|明晚|夜里/.test(period) && hours < 12) hours += 12;
        else if (/中午/.test(period) && hours < 11) hours += 12;
        minutes = match[3] === '半' ? 30 : match[3] === '一刻' ? 15 : (match[3] ? Number(match[3]) : 0);
        if (/今晚/.test(period)) nightDate = 0;
        else if (/明晚/.test(period)) nightDate = 1;
        consume(match);
      }
    }

    if (hours !== null) {
      if (nightDate !== null && !day) setOffset(nightDate);
      const base = day || new Date(now.getFullYear(), now.getMonth(), now.getDate());
      let candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate(), hours, minutes);
      // No date given and that time already passed today -> tomorrow.
      if (!day && candidate < now) candidate = new Date(base.getFullYear(), base.getMonth(), base.getDate() + 1, hours, minutes);
      day = candidate;
    }

    if (day) {
      const datePart = `${day.getFullYear()}-${pad(day.getMonth() + 1)}-${pad(day.getDate())}`;
      out.due = hours === null ? datePart : `${datePart}T${pad(hours)}:${pad(minutes)}`;
    }

    const cleaned = rest.replace(/\s+/g, ' ').trim();
    out.title = cleaned || original;
    return out;
  }

  function openQuickAdd(identityId = null) {
    const defaultIdentity = Number(identityId || (state.route.kind === 'identity' ? state.route.id : state.data.identities[0]?.id)) || null;
    openModal(`<div class="modal-header"><div><h2>${esc(t('addTask'))}</h2><p>${esc(t('quickAddHint'))}</p></div><button class="modal-close" data-modal-close aria-label="${esc(t('close'))}">×</button></div><div class="quick-add-panel"><input id="quickAddInput" class="text-input quick-add-input" maxlength="140" autocomplete="off" placeholder="${esc(t('quickAddPlaceholder'))}"><div class="quick-add-preview" id="quickAddPreview"></div><p class="form-error" id="quickAddError"></p><div class="quick-add-footer"><button type="button" class="button" id="quickAddMore">${esc(t('quickAddMore'))}</button><button type="button" class="button primary" id="quickAddSubmit">${esc(t('addTask'))}</button></div></div>`);
    const input = $('#quickAddInput');
    let lastParsed = quickAddParse('');
    const sync = () => {
      lastParsed = quickAddParse(input.value);
      const target = identity(lastParsed.identityId || defaultIdentity);
      const chips = [];
      if (target) chips.push(`<span class="quick-chip">${icon(iconName(target))}${esc(target.name)}</span>`);
      if (lastParsed.due) chips.push(`<span class="quick-chip">${icon('calendar')}${esc(dueLabel(lastParsed.due))}</span>`);
      else chips.push(`<span class="quick-chip muted">${icon('calendar')}${esc(t('quickAddNoDue'))}</span>`);
      $('#quickAddPreview').innerHTML = chips.join('');
    };
    const submit = async () => {
      const parsed = quickAddParse(input.value);
      if (!parsed.title.trim()) { $('#quickAddError').textContent = t('quickAddEmpty'); input.focus(); return; }
      const button = $('#quickAddSubmit'); button.disabled = true;
      try {
        const result = await api('/api/tasks', 'POST', {title: parsed.title, identity_id: Number(parsed.identityId || defaultIdentity), due_at: parsed.due});
        closeModal();
        await reloadData();
        const label = parsed.due ? `${parsed.title} · ${dueLabel(parsed.due)}` : parsed.title;
        toast(label, 'success', {label: t('undoAction'), onClick: async () => {
          try { await api(`/api/tasks/${result.task.id}`, 'DELETE'); await reloadData(); }
          catch (err) { toast(err.message, 'error'); }
        }});
      } catch (err) { $('#quickAddError').textContent = err.message; button.disabled = false; input.focus(); }
    };
    input.addEventListener('input', sync);
    input.addEventListener('keydown', event => {
      if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); submit(); }
    });
    $('#quickAddSubmit').addEventListener('click', submit);
    $('#quickAddMore').addEventListener('click', () => {
      const parsed = quickAddParse(input.value);
      closeModal();
      openTaskModal(null, parsed.identityId || defaultIdentity, parsed);
    });
    sync();
    input.focus();
  }

  function openTaskModal(task=null, identityId=null, draft=null) {
    const draftDue=String(draft?.due||'');
    const draftDueValue=/^\d{4}-\d{2}-\d{2}$/.test(draftDue)?`${draftDue}T09:00`:draftDue;
    const selected=identityId||task?.identity_id|| (state.route.kind==='identity'?state.route.id:state.data.identities[0]?.id);
    const selectedItem=identity(selected); const taskCopy=key=>selectedItem?identityTerm(selectedItem,key):t(key);
    const heading=task?t('edit'):taskCopy('addTask');
    openModal(`<div class="modal-header"><div><h2 id="taskModalHeading">${esc(heading)}</h2><p id="taskHintText">${esc(taskCopy('taskHint'))}</p></div><button class="modal-close" data-modal-close aria-label="${esc(t('close'))}">×</button></div><form id="taskForm"><div class="form-field"><label class="field-label" id="taskTitleLabel" for="taskTitleInput">${esc(taskCopy('taskTitle'))}</label><input id="taskTitleInput" name="title" class="text-input" maxlength="120" required placeholder="${esc(taskCopy('taskRequired'))}" value="${esc(task?.title||draft?.title||'')}"></div><div class="form-field"><label class="field-label" for="taskIdentityInput">${esc(t('identity'))}</label><select id="taskIdentityInput" name="identity_id" class="select-input">${state.data.identities.map(x=>`<option value="${x.id}" ${Number(x.id)===Number(selected)?'selected':''}>${esc(x.name)}</option>`).join('')}</select></div><div class="form-field"><label class="field-label" for="taskDueInput">${esc(t('dueAt'))}</label><input id="taskDueInput" name="due_at" type="datetime-local" class="text-input" value="${esc(task?.due_at||draftDueValue||'')}"></div><p class="form-error" id="taskFormError"></p><div class="modal-footer"><button type="button" class="button" data-modal-close>${esc(t('cancel'))}</button><button type="submit" class="button primary">${esc(t('save'))}</button></div></form>`);
    $('#taskIdentityInput').addEventListener('change',e=>{
      const current=identity(e.target.value); const copy=key=>current?identityTerm(current,key):t(key);
      $('#taskTitleLabel').textContent=copy('taskTitle'); $('#taskTitleInput').placeholder=copy('taskRequired'); $('#taskHintText').textContent=copy('taskHint');
      if(!task) $('#taskModalHeading').textContent=copy('addTask');
    });
    $('#taskTitleInput').focus();
    $('#taskForm').addEventListener('submit', async e=>{
      e.preventDefault(); const title=$('#taskTitleInput').value.trim(); const formIdentity=identity($('#taskIdentityInput').value); const copy=key=>formIdentity?identityTerm(formIdentity,key):t(key); if(!title){$('#taskFormError').textContent=copy('taskRequired');return;}
      const submit=e.submitter; submit.disabled=true; submit.textContent=t('saving');
      try{
        const payload={title,identity_id:Number($('#taskIdentityInput').value),due_at:$('#taskDueInput').value};
        if(task){await api(`/api/tasks/${task.id}`,'PUT',payload);toast(identityAction(formIdentity,'updated',t('taskUpdated')),'success');}
        else {await api('/api/tasks','POST',payload);toast(identityAction(formIdentity,'created',t('taskCreated')),'success');}
        closeModal(); await reloadData();
      }catch(err){$('#taskFormError').textContent=err.message;submit.disabled=false;submit.textContent=t('save');}
    });
  }
  async function openIdentityModal(item=null) {
    if(!state.modules.length){
      const generation=state.bootGeneration;
      try {
        const registry=await api('/api/modules');
        if(!startupStillActive(generation))return;
        state.modules=registry.modules||[];
      } catch(error) {toast(error.message,'error');return;}
    }
    const editing=Boolean(item);
    let selectedColor=identityColorValue(item);
    let selectedIcon=iconName(item);
    openModal(`<div class="modal-header"><div><h2>${esc(editing?t('editIdentity'):t('newIdentity'))}</h2><p>${esc(t('identityDetails'))}</p></div><button class="modal-close" data-modal-close aria-label="${esc(t('close'))}">×</button></div><form id="identityForm"><div class="form-field"><label class="field-label" for="identityNameInput">${esc(t('identityName'))}</label><input id="identityNameInput" name="name" class="text-input" maxlength="40" required value="${esc(item?.name||'')}" placeholder="${esc(t('identityRequired'))}"></div><div class="form-field"><label class="field-label">${esc(identityUi('color'))}</label><div class="identity-color-picker" id="identityColorPicker"><div class="identity-swatches">${IDENTITY_PRESETS.map(name=>`<button type="button" class="identity-swatch identity-swatch-${name}${selectedColor===name?' selected':''}" data-swatch="${name}" aria-label="${name}" ${selectedColor===name?'aria-pressed="true"':''}></button>`).join('')}<label class="identity-swatch identity-swatch-custom${selectedColor.startsWith('#')?' selected':''}" title="${esc(t('customColor'))}"><input type="color" id="identityColorInput" value="${selectedColor.startsWith('#')?selectedColor:'#e1b36d'}"></label></div><div class="field-hint">${esc(t('identityColorHint'))}</div></div></div><div class="form-field"><label class="field-label">${esc(identityUi('icon'))}</label><div class="identity-icon-picker" id="identityIconPicker" role="group" aria-label="${esc(identityUi('icon'))}">${IDENTITY_ICON_CHOICES.map(name=>`<button type="button" class="identity-icon-choice${selectedIcon===name?' selected':''}" data-icon="${name}" title="${esc(identityIconLabel(name))}" aria-label="${esc(identityIconLabel(name))}" aria-pressed="${selectedIcon===name?'true':'false'}">${icon(name)}</button>`).join('')}</div><div class="identity-upload-row"><label class="identity-upload-button${isUploadedIdentityIcon(selectedIcon)?' has-image':''}" aria-label="${esc(isUploadedIdentityIcon(selectedIcon)?identityUi('changeIcon'):identityUi('uploadIcon'))}"><span class="identity-upload-visual">${isUploadedIdentityIcon(selectedIcon)?`<img src="${esc(selectedIcon)}" alt="">`:icon('plus')}</span><span class="identity-upload-label">${esc(isUploadedIdentityIcon(selectedIcon)?identityUi('changeIcon'):identityUi('uploadIcon'))}</span><input type="file" id="identityIconUpload" accept="image/png,image/jpeg,image/webp,image/gif,image/avif" hidden></label><span class="identity-upload-note">${esc(identityUi('uploadHint'))}</span></div><div class="field-hint">${esc(identityUi('iconHint'))}</div></div><div class="form-field"><label class="field-label" for="identityDescInput">${esc(t('description'))}</label><textarea id="identityDescInput" name="description" class="textarea-input" maxlength="160">${esc(item?.description||'')}</textarea></div><p class="form-error" id="identityFormError"></p><div class="modal-footer split">${editing?`<button type="button" class="button danger" id="deleteIdentityBtn">${icon('trash')}${esc(t('delete'))}</button>`:''}<div class="modal-footer"><button type="button" class="button" data-modal-close>${esc(t('cancel'))}</button><button type="submit" class="button primary">${esc(t('save'))}</button></div></div></form>`,true);
    $('#identityColorPicker').addEventListener('click',e=>{
      const swatch=e.target.closest('[data-swatch]'); if(!swatch)return;
      selectedColor=swatch.dataset.swatch;
      $$('#identityColorPicker .identity-swatch').forEach(el=>{
        const on=el.dataset.swatch===selectedColor;
        el.classList.toggle('selected',on);
        if(on)el.setAttribute('aria-pressed','true'); else el.removeAttribute('aria-pressed');
      });
    });
    $('#identityColorInput').addEventListener('input',e=>{
      const value=String(e.target.value||'').toLowerCase();
      if(!/^#[0-9a-f]{6}$/.test(value))return;
      selectedColor=value;
      $$('#identityColorPicker .identity-swatch').forEach(el=>{
        const on=el.classList.contains('identity-swatch-custom');
        el.classList.toggle('selected',on);
        el.removeAttribute('aria-pressed');
      });
    });
    $('#identityIconPicker').addEventListener('click',e=>{
      const button=e.target.closest('[data-icon]'); if(!button)return;
      selectedIcon=button.dataset.icon;
      $$('#identityIconPicker .identity-icon-choice').forEach(el=>{
        const on=el.dataset.icon===selectedIcon;
        el.classList.toggle('selected',on);
        el.setAttribute('aria-pressed',on?'true':'false');
      });
      const upload=$('.identity-upload-button');
      if(upload){
        upload.classList.remove('has-image');
        upload.setAttribute('aria-label',identityUi('uploadIcon'));
        $('.identity-upload-visual',upload).innerHTML=icon('plus');
        $('.identity-upload-label',upload).textContent=identityUi('uploadIcon');
      }
    });
    $('#identityIconUpload').addEventListener('change',async event=>{
      const file=event.target.files?.[0]; if(!file)return;
      event.target.value='';
      const button=$('.identity-upload-button'); if(!button)return;
      const label=$('.identity-upload-label',button); const visual=$('.identity-upload-visual',button);
      button.classList.add('is-busy'); button.setAttribute('aria-busy','true');
      event.target.disabled=true;
      if(label)label.textContent=identityUi('uploading');
      try {
        selectedIcon=await makeIdentityIcon(file);
        $$('#identityIconPicker .identity-icon-choice').forEach(el=>{el.classList.remove('selected');el.setAttribute('aria-pressed','false');});
        button.classList.add('has-image'); button.setAttribute('aria-label',identityUi('changeIcon'));
        if(visual)visual.innerHTML=`<img src="${esc(selectedIcon)}" alt="">`;
        if(label)label.textContent=identityUi('changeIcon');
      } catch(error) {
        toast(identityUi('uploadFailed'),'error');
        if(label)label.textContent=isUploadedIdentityIcon(selectedIcon)?identityUi('changeIcon'):identityUi('uploadIcon');
      } finally {
        button.classList.remove('is-busy'); button.removeAttribute('aria-busy');
        event.target.disabled=false;
      }
    });
    $('#identityNameInput').focus();
    $('#identityForm').addEventListener('submit',async e=>{
      e.preventDefault();const name=$('#identityNameInput').value.trim();if(!name){$('#identityFormError').textContent=t('identityRequired');return;}
      const submit=e.submitter;submit.disabled=true;
      const payload={name,description:$('#identityDescInput').value.trim(),color:selectedColor,icon:selectedIcon};
      try{
        if(editing){await api(`/api/identities/${item.id}`,'PUT',payload);toast(t('identityUpdated'),'success');}
        else {const result=await api('/api/identities','POST',payload);state.route={kind:'identity',id:result.identity.id};toast(t('identityCreated'),'success');}
        closeModal();await reloadData();
      }catch(err){$('#identityFormError').textContent=err.message;submit.disabled=false;}
    });
    if(editing) $('#deleteIdentityBtn').addEventListener('click',async()=>{
      if(!await confirmAction(t('identityDeleteConfirm'),t('delete'),{danger:true}))return;
      try{await api(`/api/identities/${item.id}`,'DELETE');state.route={kind:'overview'};closeModal();await reloadData();toast(t('identityDeleted'),'success');}
      catch(e){$('#identityFormError').textContent=e.message;}
    });
  }
  function hermesContextKey(context) {
    return context?.kind==='identity'&&Number(context.identityId)>0?`identity:${Number(context.identityId)}`:'overview';
  }

  // OpenList's admin settings page hides its category sidebar below 640px,
  // which leaves the embedded pane blank on phones. Open the vendor drawer
  // once per document load so the same categories stay reachable.
  function openOpenListMobileMenu(frame){
    if(window.innerWidth>640)return;
    let tries=0;
    const tick=()=>{
      if(state.route.kind!=='openlist'||window.innerWidth>640)return;
      try{
        const doc=frame.contentDocument;
        if(!doc||doc.documentElement.dataset.wbMobileMenu)return;
        const path=frame.contentWindow.location.pathname;
        if(!path.startsWith('/openlist/')||!path.includes('/@manage'))return;
        const btn=doc.querySelector('header button[aria-label="menu"]');
        if(btn){
          doc.documentElement.dataset.wbMobileMenu='1';
          btn.click();
          return;
        }
      }catch(_){}
      if(++tries<16)setTimeout(tick,300);
    };
    setTimeout(tick,400);
  }

  function openListDocumentReady(frame) {
    try {
      const doc=frame.contentDocument;
      const current=new URL(frame.contentWindow.location.href);
      return !!doc&&doc.readyState==='complete'&&!!doc.body&&doc.contentType==='text/html'
        &&current.origin===window.location.origin
        &&(current.pathname==='/openlist'||current.pathname.startsWith('/openlist/'))
        &&!/^\/openlist\/@(?:login|init)(?:\/|$)/.test(current.pathname)
        &&!!doc.getElementById('root');
    } catch (_) { return false; }
  }
  async function launchOpenList(frame, target) {
    if(state.openlistLaunch)return state.openlistLaunch;
    const generation=state.openlistLaunchGeneration||0;
    const controller=new AbortController();
    const timer=window.setTimeout(()=>controller.abort(),2000);
    const launch=(async()=>{
      try {
        const previous=localStorage.getItem('token')||'';
        // Preserve explicitly established vendor sessions. For workbench SSO,
        // prepare the alias before the vendor snapshots its Authorization header.
        if(!previous||previous.startsWith('wb-openlist-v1.')){
          const response=await fetch('/openlist/_workbench/sso',{
            method:'POST',credentials:'same-origin',signal:controller.signal,
            headers:{'Content-Type':'application/json','Accept':'application/json'},body:'{}'
          });
          if(!response.ok)throw new Error('OpenList preparation unavailable');
          const alias=(await response.json())?.data?.token;
          if(typeof alias!=='string'||!alias.startsWith('wb-openlist-v1.'))throw new Error('Invalid OpenList alias');
          if((state.openlistLaunchGeneration||0)!==generation)return;
          if((localStorage.getItem('token')||'')===previous)localStorage.setItem('token',alias);
        }
      } catch (_) {
        // Keep the existing in-page login recovery as fallback on outages or
        // disabled storage, rather than trapping the user behind a spinner.
      } finally {window.clearTimeout(timer);}
      if((state.openlistLaunchGeneration||0)!==generation)return;
      if(frame.src===target)return;
      frame.src=target;
    })();
    state.openlistLaunch=launch;
    try {await launch;} finally {if(state.openlistLaunch===launch)state.openlistLaunch=null;}
  }
  function openOpenList() {
    if(state.user?.role!=='admin')return;
    state.route={kind:'openlist'};
    state.query='';
    $('#globalSearchInput').value='';
    $('#clearSearch').hidden=true;
    if(window.innerWidth<=640)$('#searchWrap').classList.add('search-collapsed');
    render();
    const frame=$('#openlistFrame');
    const status=$('#openlistFrameStatus');
    const target=new URL(OPENLIST_URL, window.location.origin).href;
    status.hidden=false;
    if(openListDocumentReady(frame)){
      frame.dataset.loaded='1';status.hidden=true;return;
    }
    if(frame.src===target){status.hidden=frame.dataset.loaded==='1';return;}
    void launchOpenList(frame,target);
  }
  async function openHermesContext() {
    if(state.user?.role!=='admin')return;
    if(state.route.kind!=='hermes'){
      state.hermesContext=state.route.kind==='identity'&&identity(state.route.id)
        ?{kind:'identity',identityId:Number(state.route.id)}
        :{kind:'overview',identityId:null};
      state.route={kind:'hermes'};
      state.query='';
      $('#globalSearchInput').value='';
      $('#clearSearch').hidden=true;
      if(window.innerWidth<=640)$('#searchWrap').classList.add('search-collapsed');
      render();
    }
    const context=state.hermesContext||{kind:'overview',identityId:null};
    const contextKey=hermesContextKey(context);
    const frame=$('#hermesFrame');
    const status=$('#hermesFrameStatus');
    // Ekko currently has one embedded workspace, not one document per identity.
    // Reuse a healthy live document before considering context/retry state.
    if(state.hermesFrameURL&&hermesFrameDocumentReady(frame)){
      state.hermesFrameContextKey=contextKey;
      state.hermesLoading=false;
      state.hermesErrorStage='';
      clearHermesFrameWait();
      frame.hidden=false;status.hidden=true;$('#hermesFrameRetry').hidden=true;
      return;
    }
    if(state.hermesLoading)return;
    if(state.hermesFrameContextKey!==contextKey)frame.hidden=true;
    if(state.hermesErrorStage==='iframe'&&state.hermesFrameContextKey===contextKey&&state.hermesFrameURL&&frame.src===state.hermesFrameURL){state.hermesLoading=false;retryHermesFrame();return;}
    if(state.hermesErrorStage!=='context'&&state.hermesFrameContextKey===contextKey&&state.hermesFrameURL&&frame.src===state.hermesFrameURL&&hermesFrameDocumentReady(frame)){
      frame.hidden=false;status.hidden=true;$('#hermesFrameRetry').hidden=true;state.hermesLoading=false;logHermesUi('iframe_load');return;
    }
    const requestSeq=++state.hermesRequestSeq;
    const target=new URL('/ekko/',window.location.origin).href;
    state.hermesFrameURL=target;
    state.hermesFrameContextKey=contextKey;
    state.hermesErrorStage='';
    state.hermesLoading=true;
    setHermesPaneStatus('loading');
    frame.hidden=true;
    armHermesFrameWait(requestSeq,contextKey);
    if(frame.src===target){
      try{frame.contentWindow.location.reload();}
      catch(_){frame.src=target;logHermesUi('iframe_src_assigned');}
    }else{
      frame.src=target;
      logHermesUi('iframe_src_assigned');
    }
  }
  function retryHermesOpen() {
    if(state.hermesErrorStage==='iframe'&&retryHermesFrame())return;
    logHermesUi('retry');
    state.hermesErrorStage='';
    state.hermesLoading=false;
    openHermesContext();
  }
  let settingsSection='general';
  let settingsMobileDetail=false;
  let openlistProbe='unknown';
  const SETTINGS_GROUPS=[
    {id:'general',icon:'settings'},
    {id:'account',icon:'user'},
    {id:'devices',icon:'monitor'},
    {id:'services',icon:'cloud'},
  ];
  async function probeOpenlist(){
    try{ await api('/openlist/api/me'); openlistProbe='ok'; }
    catch(err){ openlistProbe=/50[23]|unavailable|refused|Failed/i.test(String(err?.message||err))?'down':'ok'; }
  }
  function openSettings() {
    settingsSection='general';
    settingsMobileDetail=false;
    state.route={kind:'settings'};
    render();
  }
  // 'auto' follows the OS; raw stored values map to 'light'/'night' for the CSS.
  function resolveWorkbenchTheme(theme){
    if(theme==='auto')return(window.matchMedia&&window.matchMedia('(prefers-color-scheme: dark)').matches)?'night':'light';
    return theme==='night'?'night':'light';
  }
  function applyWorkbenchTheme(theme,opts){
    const raw=theme==='auto'?'auto':(theme==='night'?'night':'light');
    const value=resolveWorkbenchTheme(raw);
    document.documentElement.dataset.wbTheme=value;
    document.documentElement.dataset.wbThemePreference=raw;
    if(!(opts&&opts.fromPack)&&activeBackThemeId){
      activeBackThemeId=null;
      try{localStorage.removeItem('back-theme');}catch(_){ }
      if(backThemeModule)backThemeModule.applyTheme(null,document.documentElement);
    }
    const isAuto=raw==='auto';
    const toggle=document.querySelector('#themeToggle');
    if(toggle){const label=isAuto?'自动（跟随系统）':(value==='night'?'切换浅色模式':'切换黑夜模式');toggle.setAttribute('aria-label',label);toggle.title=label;toggle.innerHTML=icon(isAuto?'sunmoon':(value==='night'?'sun':'moon'));}
    // opts.fromSync means Ekko already wrote the value (or wants to avoid echo loops).
    if(!opts||!opts.fromSync){try{localStorage.setItem('workbench-theme',raw);}catch(_){ }}
    const meta=document.querySelector('meta[name="theme-color"]');if(meta)meta.content=value==='night'?'#1b1815':'#fff8ef';
    window.dispatchEvent(new CustomEvent('wb-theme-applied',{detail:{theme:value}}));
    if(backCore)backCore.emit('theme.changed',{theme:value,preference:raw});
  }
  function loadWorkbenchTheme(){
    let value;try{value=localStorage.getItem('workbench-theme');}catch(_){value=null;}
    if(value!=='auto'&&value!=='night'&&value!=='light')value='auto';
    applyWorkbenchTheme(value);
  }
  loadWorkbenchTheme();
  // Auto mode follows the OS colour scheme.
  if(window.matchMedia){const mediaQuery=window.matchMedia('(prefers-color-scheme: dark)');const onChange=()=>{if(document.documentElement.dataset.wbThemePreference==='auto')applyWorkbenchTheme('auto');};if(mediaQuery.addEventListener)mediaQuery.addEventListener('change',onChange);else if(mediaQuery.addListener)mediaQuery.addListener(onChange);}
  // Bidirectional theme sync with the Ekko app (hermes_brightness). The workbench
  // is a small key/value UI; Ekko persists per-account server-side, so this is a
  // local-follow only bridge, not an account-level setting.
  window.addEventListener('storage',event=>{
    if(event.key!=='hermes_brightness')return;
    const mode=event.newValue;
    if(mode==='light'||mode==='dark'||mode==='auto')applyWorkbenchTheme(mode,{fromSync:true});
  });
  window.addEventListener('studio-theme-change',()=>{
    const mode=document.documentElement.dataset.wbThemePreference;if(mode)applyWorkbenchTheme(mode,{fromSync:true});
  });
  // ── 我的电脑（Backon 设备）────────────────────────────────
  // 只读展示 + 配对码 + 解绑。设备名/在线状态来自本机 hand hub，永远不透出令牌。
  const HAND_COPY = {
    'zh-CN': {
      title:'我的电脑', sub:'已配对的电脑（Backon）。配对之后，AI 才能在这台电脑上截屏、操作界面。',
      code:'配对码', codeIdle:'当前没有有效配对码', codeHint:'在这台电脑上打开 Backon，输入下面这 6 位数字。10 分钟内有效，用过一次即失效。',
      newCode:'生成配对码', refresh:'换一个', codeMinutes:'{n} 分钟后失效',
      codeTtl:'{v} 后失效', codeExpired:'已失效',
      devices:'已配对设备', empty:'还没有配对任何电脑。先在上面生成配对码，再在电脑上的 Backon 里输入。',
      online:'在线', offline:'离线', never:'从未上线', lastSeen:'最后在线',
      rename:'改名', renamePrompt:'给这台电脑起个名字（例如 MacBook Pro）：', renameEmpty:'名字不能为空',
      forget:'解绑', forgetConfirm:'解绑后这台电脑的令牌立即作废，需要重新配对。确定解绑？',
      hubDown:'本机 hand 服务没有运行，配对与设备列表暂不可用。',
      fail:'操作失败：{msg}', updated:'已更新', caps:'能力',
      agoSec:'{n} 秒前', agoMin:'{n} 分钟前', agoHour:'{n} 小时前', agoDay:'{n} 天前'
    },
    en: {
      title:'My computers', sub:'Paired computers (Backon). Only after pairing can the AI take screenshots and drive the UI there.',
      code:'Pairing code', codeIdle:'No active pairing code', codeHint:'Open Backon on that computer and type the 6 digits below. Valid for 10 minutes, single use.',
      newCode:'Generate code', refresh:'New code', codeMinutes:'expires in {n} min',
      codeTtl:'expires in {v}', codeExpired:'expired',
      devices:'Paired devices', empty:'No computer paired yet. Generate a code above, then type it in Backon on that computer.',
      online:'online', offline:'offline', never:'never seen', lastSeen:'last seen',
      rename:'Rename', renamePrompt:'Name this computer (e.g. MacBook Pro):', renameEmpty:'Name cannot be empty',
      forget:'Unpair', forgetConfirm:'Unpairing revokes this computer\u2019s token immediately; it will need to pair again. Continue?',
      hubDown:'The local hand service is not running, so pairing and the device list are unavailable.',
      fail:'Failed: {msg}', updated:'Updated', caps:'caps',
      agoSec:'{n}s ago', agoMin:'{n}m ago', agoHour:'{n}h ago', agoDay:'{n}d ago'
    }
  };
  const hc = key => (HAND_COPY[(state.data && state.data.language) || 'zh-CN'] || HAND_COPY['zh-CN'])[key] || key;
  const hcVar = (key, name, value) => String(hc(key)).replace('{'+name+'}', value);
  function handAgo(seconds){
    const s = Math.max(0, Math.round(Number(seconds)||0));
    if (s < 60) return hcVar('agoSec','n',s);
    if (s < 3600) return hcVar('agoMin','n',Math.round(s/60));
    if (s < 86400) return hcVar('agoHour','n',Math.round(s/3600));
    return hcVar('agoDay','n',Math.round(s/86400));
  }
  function renderHandDevices(devices){
    const list = Array.isArray(devices) ? devices : [];
    if (!list.length) return `<p class="settings-card-sub">${esc(hc('empty'))}</p>`;
    return list.map(device => {
      const online = device.status === 'online';
      const seen = device.last_seen ? handAgo(device.idle_seconds) : hc('never');
      const caps = (device.caps || []).join(' · ');
      return `<div class="settings-row hand-device-row">
        <div class="settings-row-copy">
          <strong>${esc(device.name || device.device_id || '')}</strong>
          <small><span class="hand-status ${online ? 'online' : 'offline'}">${esc(online ? hc('online') : hc('offline'))}</span> · ${esc(hc('lastSeen'))} ${esc(seen)}${caps ? ` · ${esc(caps)}` : ''}</small>
        </div>
        <div class="hand-device-actions">
          <button type="button" class="button small" data-hand-rename="${esc(device.device_id || '')}">${esc(hc('rename'))}</button>
          <button type="button" class="button small danger" data-hand-forget="${esc(device.device_id || '')}">${esc(hc('forget'))}</button>
        </div>
      </div>`;
    }).join('');
  }
  function settingsCard(title, sub, body) {
    return `<section class="settings-card"><h2>${esc(title)}</h2>${sub ? `<p class="settings-card-sub">${esc(sub)}</p>` : ''}${body}</section>`;
  }
  function renderSettingsSection(id) {
    const cards=[];
    if (id === 'general') {
      cards.push(settingsCard(t('settingsLanguage'), t('settingsLanguageSub'),
        `<div class="locale-grid">${LOCALES.map(x => `<button type="button" class="locale-choice ${x.id === state.data.language ? 'selected' : ''}" data-language="${x.id}">${esc(x.label)}${x.id === state.data.language ? icon('check') : ''}</button>`).join('')}</div>`));
      cards.push(settingsCard(t('settingsTheme'), t('settingsThemeSub'),
        `<div class="back-slot-theme-packs" data-back-slot="settings.appearance" hidden></div>`));
      cards.push(settingsCard(t('setAbout'), '',
        `<dl class="settings-kv"><dt>${esc(t('setAboutBrand'))}</dt><dd>backon</dd><dt>${esc(t('setAboutVersion'))}</dt><dd>${esc(ASSET_VERSION)}</dd><dt>${esc(t('setAboutRuntime'))}</dt><dd>${esc(t('setAboutRuntimeValue'))}</dd></dl>`));
      return cards.join('');
    }
    if (id === 'account') {
      return settingsCard(t('settingsAccountSecurity'), t('settingsAccountSecuritySub'),
        `<dl class="settings-kv"><dt>${esc(t('setAccountName'))}</dt><dd>${esc(state.user?.username || '')}</dd><dt>${esc(t('setAccountRole'))}</dt><dd>${esc(state.user?.role === 'admin' ? t('setAccountAdmin') : t('setAccountMember'))}</dd><dt>${esc(t('setAccountDevice'))}</dt><dd>${esc(state.toolboxDeviceName || deviceLabel())}</dd></dl>
         <div class="settings-row"><div class="settings-row-copy"><strong>${esc(t('setAccountTrusted'))}</strong><small>${esc(t('setAccountTrustedSub'))}</small></div><button class="button small" id="openTrustedDevices" type="button">${esc(t('setAccountTrustedBtn'))}</button></div>
         <div class="settings-row danger-zone"><div class="settings-row-copy"><strong>${esc(t('logout'))}</strong><small>${esc(t('logoutConfirm'))}</small></div><button class="button small danger" id="logoutBtn">${esc(t('logout'))}</button></div>`);
    }
    if (id === 'devices') {
      cards.push(settingsCard(hc('title'), hc('sub'),
        `<div class="settings-row is-first hand-code-row" data-hand-paircode><div class="settings-row-copy"><strong>${esc(hc('code'))}</strong><small>${esc(hc('codeHint'))}</small></div></div>
         <div class="hand-devices" data-hand-devices><p class="settings-card-sub">…</p></div>`));
      const pill = state.push.active ? `<span class="settings-status-pill ok">${esc(nc('pushOn'))}</span>` : !state.push.supported ? `<span class="settings-status-pill bad">${esc(nc('pushUnsupported'))}</span>` : state.push.permission === 'denied' ? `<span class="settings-status-pill warn">${esc(nc('pushDenied'))}</span>` : `<span class="settings-status-pill">${esc(nc('pushIntro'))}</span>`;
      cards.push(settingsCard(t('setNotifications'), t('setNotificationsSub'),
        `<div class="settings-row is-first">${pill}</div>${state.push.supported ? `<div class="settings-row"><div class="settings-row-copy"><strong>${esc(nc('events'))}</strong><small>${esc(state.push.active ? nc('pushOff') : nc('pushIntro'))}</small></div><button class="button small" id="settingsPushButton" type="button">${esc(state.push.active ? nc('disablePush') : nc('enablePush'))}</button></div>` : ''}`));
      return cards.join('');
    }
    if (id === 'services') {
      if (state.user?.role === 'admin') {
        const pill = openlistProbe === 'ok' ? `<span class="settings-status-pill ok">${esc(t('setStorageReady'))}</span>` : openlistProbe === 'down' ? `<span class="settings-status-pill bad">${esc(t('setStorageDown'))}</span>` : `<span class="settings-status-pill">${esc(t('setStorageChecking'))}</span>`;
        const action = openlistProbe === 'ok' ? `<div class="settings-row"><div class="settings-row-copy"><strong>${esc(openlistCopy('title'))}</strong><small>${esc(openlistCopy('description'))}</small></div><button type="button" class="button subtle small" data-open-openlist>${esc(openlistCopy('action'))} ${icon('arrow')}</button></div>` : openlistProbe === 'down' ? `<p class="settings-card-sub">${esc(t('setStorageHint'))}</p>` : '';
        cards.push(settingsCard(t('setStorage'), '', `<div class="settings-row is-first">${pill}</div>${action}`));
      }
      cards.push(settingsCard(t('setEkko'), t('setEkkoSub'),
        `<div class="ekko-sessions" data-ekko-sessions><p class="settings-card-sub">…</p></div>`));
      return cards.join('');
    }
    return '';
  }
  function settingsGroupLabel(id) {
    return (t('settingsGroups') || {})[id] || id;
  }
  function renderSettingsPage() {
    const active = SETTINGS_GROUPS.some(group => group.id === settingsSection) ? settingsSection : 'general';
    const nav = SETTINGS_GROUPS.map(group => {
      const selected = group.id === active;
      return `<button type="button" data-settings-section="${group.id}" class="${selected ? 'active' : ''}" ${selected ? 'aria-current="page"' : ''}>${icon(group.icon)}<span>${esc(settingsGroupLabel(group.id))}</span><span class="settings-nav-chevron" aria-hidden="true">${icon('chevron')}</span></button>`;
    }).join('');
    return `<div class="settings-page${settingsMobileDetail ? ' settings-mobile-detail' : ''}" data-settings-active="${active}">
      <nav class="settings-nav" aria-label="${esc(t('settingsTitle'))}">${nav}</nav>
      <div class="settings-pane">
        <button type="button" class="settings-back" data-settings-back>${icon('chevron')}<span>${esc(t('settingsBack'))}</span></button>
        ${renderSettingsSection(active)}
        <div class="back-slot-settings" data-back-slot="settings.section" hidden></div>
      </div>
    </div>`;
  }
  function bindSettingsPage() {
    $$('[data-settings-section]').forEach(button => button.addEventListener('click', () => {
      settingsSection = button.dataset.settingsSection;
      settingsMobileDetail = true;
      render();
      window.scrollTo(0, 0);
    }));
    $('[data-settings-back]')?.addEventListener('click', () => {
      settingsMobileDetail = false;
      render();
      window.scrollTo(0, 0);
    });
    if (settingsSection === 'services' && state.user?.role === 'admin' && openlistProbe === 'unknown') {
      probeOpenlist().then(() => {
        if (state.route.kind === 'settings' && settingsSection === 'services') render();
      });
    }
    $$('.locale-choice[data-language]').forEach(button => button.addEventListener('click', async () => {
      try { await api('/api/settings', 'PUT', { language: button.dataset.language }); state.data.language = button.dataset.language; state.aiText = ''; updateStaticCopy(); render(); }
      catch (err) { toast(err.message, 'error'); }
    }));
    $('#openTrustedDevices')?.addEventListener('click', () => trustedUi?.openManager?.(state.user));
    $('#settingsPushButton')?.addEventListener('click', async () => { await togglePushSubscription(); render(); });
    // 我的电脑：配对码与已配对设备（异步加载，失败不阻塞设置页）
    const handDevicesBox=$('[data-hand-devices]');
    if(handDevicesBox){
      const codeRow=$('[data-hand-paircode]');
      let codeExpiresAt=0, codeTimer=null;
      const fmtLeft=sec=>{const m=Math.floor(sec/60),ss=String(sec%60).padStart(2,'0');return `${m}:${ss}`;};
      const paintTtl=()=>{
        const el=codeRow&&codeRow.querySelector('.hand-code-ttl');
        if(!el)return;
        const left=Math.max(0,Math.round((codeExpiresAt-Date.now())/1000));
        el.textContent=left>0?hcVar('codeTtl','v',fmtLeft(left)):hc('codeExpired');
        el.classList.toggle('is-expired',left<=0);
      };
      const paintCode=info=>{
        if(!codeRow)return;
        if(info&&info.hub_error){
          codeRow.innerHTML=`<div class="settings-row-copy"><strong>${esc(hc('code'))}</strong><small>${esc(hc('hubDown'))}</small></div>`;
          return;
        }
        const code=String((info&&info.code)||'');
        const secs=Math.max(0,Math.round(Number(info&&info.expires_in)||0));
        codeExpiresAt=code&&secs>0?Date.now()+secs*1000:0;
        const pretty=code.replace(/^(\d{3})(\d{3})$/,'$1 $2');
        codeRow.innerHTML=`<div class="settings-row-copy"><strong>${esc(hc('code'))}</strong><small>${esc(hc('codeHint'))}</small></div>`
          +(code?`<div class="hand-code">${esc(pretty)}</div><span class="hand-code-ttl">${esc(codeExpiresAt?hcVar('codeTtl','v',fmtLeft(secs)):hc('codeTtl','v','0:00'))}</span>`
                 :`<span class="hand-code-empty">${esc(hc('codeIdle'))}</span>`)
          +`<button type="button" class="button subtle small" data-hand-newcode>${esc(code?hc('refresh'):hc('newCode'))}</button>`;
        if(codeTimer){clearInterval(codeTimer);codeTimer=null;}
        if(code&&codeExpiresAt){
          paintTtl();
          codeTimer=setInterval(()=>{
            if(!document.contains(codeRow)){clearInterval(codeTimer);codeTimer=null;return;}
            paintTtl();
            if(Date.now()>=codeExpiresAt){clearInterval(codeTimer);codeTimer=null;}
          },1000);
        }
        const btn=codeRow.querySelector('[data-hand-newcode]');
        if(btn)btn.addEventListener('click',async()=>{
          btn.disabled=true;
          try{paintCode(await api('/api/hand/paircode','POST',{}));}
          catch(err){toast(hcVar('fail','msg',err.message||''),'error');btn.disabled=false;}
        });
      };
      const loadDevices=async()=>{
        try{
          const result=await api('/api/hand/devices');
          handDevicesBox.innerHTML=result.hub_error?`<p class="settings-card-sub">${esc(hc('hubDown'))}</p>`:renderHandDevices(result.devices);
          handDevicesBox.querySelectorAll('[data-hand-rename]').forEach(button=>button.addEventListener('click',async()=>{
            const deviceId=button.dataset.handRename;
            if(!deviceId)return;
            const typed=window.prompt(hc('renamePrompt'));
            if(typed===null)return;
            const name=String(typed).trim();
            if(!name){toast(hc('renameEmpty'),'error');return;}
            button.disabled=true;
            try{await api('/api/hand/devices/'+encodeURIComponent(deviceId)+'/rename','POST',{name});toast(hc('updated'),'success');await loadDevices();}
            catch(err){toast(hcVar('fail','msg',err.message||''),'error');button.disabled=false;}
          }));
          handDevicesBox.querySelectorAll('[data-hand-forget]').forEach(button=>button.addEventListener('click',async()=>{
            const deviceId=button.dataset.handForget;
            if(!deviceId)return;
            if(!await confirmAction(hc('forgetConfirm'),hc('forget'),{danger:true}))return;
            button.disabled=true;
            try{await api('/api/hand/devices/'+encodeURIComponent(deviceId),'DELETE');toast(hc('updated'),'success');await loadDevices();}
            catch(err){toast(hcVar('fail','msg',err.message||''),'error');button.disabled=false;}
          }));
        }catch(err){
          handDevicesBox.innerHTML=`<p class="settings-card-sub">${esc(hcVar('fail','msg',err.message||''))}</p>`;
        }
      };
      api('/api/hand/paircode').then(paintCode).catch(()=>paintCode({hub_error:'unreachable'}));
      loadDevices();
    }
    // Ekko 会话清单（异步加载）
    const ekkoBox=$('[data-ekko-sessions]');
    if(ekkoBox){
      (async()=>{
        try{
          const result=await api('/api/ekko/sessions');
          const sessions=result.sessions||[];
          if(!sessions.length){ekkoBox.innerHTML=`<p class="settings-card-sub">${esc(t('ekkoSessionEmpty'))}</p>`;return;}
          ekkoBox.innerHTML=sessions.map(item=>`<div class="settings-row"><div class="settings-row-copy"><strong>${esc(item.title)}</strong><small>${esc(item.key)} · ${esc(String(item.updated_at||'').slice(0,16).replace('T',' '))}</small></div><button class="button small" type="button" data-ekko-rebuild="${esc(item.key)}">${esc(t('ekkoRebuild'))}</button></div>`).join('');
          ekkoBox.querySelectorAll('[data-ekko-rebuild]').forEach(button=>button.addEventListener('click',async()=>{
            try{await api('/api/ekko/sessions/rebuild','POST',{key:button.dataset.ekkoRebuild});toast(t('ekkoRebuilt'),'success');render();}
            catch(err){toast(err.message,'error');}
          }));
        }catch(err){ekkoBox.innerHTML=`<p class="settings-card-sub">${esc(t('ekkoSessionsLoadFailed'))}</p>`;}
      })();
    }
    $('#logoutBtn')?.addEventListener('click', async () => {
      try { await api('/api/logout', 'POST', {}); resetAiChat(); if (state.toolboxHeartbeat) clearInterval(state.toolboxHeartbeat); state.toolboxHeartbeat = null; state.toolboxDeviceId = ''; state.data = null; showAuth(false); }
      catch (e) { toast(t('logoutFailed'), 'error'); }
    });
  }
  function deviceLabel() {
    const ua = navigator.userAgent || '';
    const platform = /iPhone|iPad|iPod/i.test(ua) ? 'iPhone/iPad' : /Android/i.test(ua) ? 'Android' : /Mac/i.test(navigator.platform || ua) ? 'Mac' : /Win/i.test(navigator.platform || ua) ? 'Windows' : 'Linux';
    const browser = /Edg\//.test(ua) ? 'Edge' : /Firefox\//.test(ua) ? 'Firefox' : /Chrome\//.test(ua) ? 'Chrome' : /Safari\//.test(ua) ? 'Safari' : 'Browser';
    return `${platform} · ${browser}`;
  }
  function notificationRows() {
    if(!state.notifications.length)return `<div class="empty-state">${esc(nc('noNotifications'))}</div>`;
    return state.notifications.map(item=>{
      const when=new Date(item.created_at); const date=Number.isNaN(when.getTime())?item.created_at:when.toLocaleString(locale(),{dateStyle:'medium',timeStyle:'short'});
      return `<article class="notification-row ${item.read_at?'':'unread'}" data-notification-item="${Number(item.id)}"><div class="notification-copy"><strong>${esc(item.title)}</strong>${item.body?`<p>${esc(item.body)}</p>`:''}<small>${esc(item.event_type)} · ${esc(date)}</small></div><div class="notification-row-actions">${item.target_url&&item.target_url!=='/'?`<a class="button small" href="${esc(item.target_url)}">${esc(nc('openNotice'))}</a>`:''}${item.read_at?'':`<button class="button subtle small" data-notification-read="${Number(item.id)}">${esc(nc('markRead'))}</button>`}</div></article>`;
    }).join('');
  }
  async function refreshNotifications() {
    const result=await api('/api/notifications');
    state.notifications=result.notifications||[];state.unreadNotifications=Number(result.unread_count)||0;
    if(state.data)renderIdentityNav();
    const list=$('#modalRoot [data-notification-list]');if(list)list.innerHTML=notificationRows();
    const readAll=$('#markAllNotificationsRead');if(readAll)readAll.hidden=!state.unreadNotifications;
  }
  async function currentPushSubscription() {
    state.push.supported=Boolean(window.isSecureContext&&('serviceWorker' in navigator)&&('PushManager' in window)&&('Notification' in window));
    state.push.permission=state.push.supported?Notification.permission:'unsupported';
    if(!state.push.supported){state.push.active=false;return null;}
    const registration=await navigator.serviceWorker.getRegistration('/');
    const subscription=registration?await registration.pushManager.getSubscription():null;
    state.push.active=Boolean(subscription&&Notification.permission==='granted');
    return subscription;
  }
  function updatePushControls() {
    const button=$('#notificationPushButton');if(!button)return;
    button.disabled=state.push.busy||(!state.push.supported&&!state.push.active);
    button.textContent=state.push.active?nc('disablePush'):nc('enablePush');
    const status=$('#notificationPushStatus');if(status){
      status.textContent=state.push.message||(state.push.active?nc('pushOn'):state.push.permission==='denied'?nc('pushDenied'):!state.push.supported?nc('pushUnsupported'):nc('pushIntro'));
    }
  }
  async function syncPushSubscription() {
    try{
      const subscription=await currentPushSubscription();
      if(subscription)await api('/api/push/subscribe','POST',subscription.toJSON());
    }catch(error){console.warn('Could not sync this device push subscription:',error);}
  }
  function publicKeyBytes(value) {
    const padded=value.replace(/-/g,'+').replace(/_/g,'/')+'='.repeat((4-value.length%4)%4);
    return Uint8Array.from(atob(padded),character=>character.charCodeAt(0));
  }
  async function togglePushSubscription() {
    if(state.push.busy)return;
    state.push.busy=true;state.push.message='';updatePushControls();
    try{
      const existing=await currentPushSubscription();
      if(existing){
        await api('/api/push/unsubscribe','POST',{endpoint:existing.endpoint});
        await existing.unsubscribe();state.push.active=false;state.push.message=nc('pushOff');toast(nc('pushOff'),'success');
      }else{
        if(!state.push.supported){state.push.message=nc('pushUnsupported');return;}
        const permissionRequest=Notification.permission==='default'?Notification.requestPermission():Promise.resolve(Notification.permission);
        const permission=await permissionRequest;
        if(permission!=='granted'){state.push.permission=permission;state.push.message=nc('pushDenied');return;}
        const registration=await navigator.serviceWorker.register('/service-worker.js',{scope:'/'});
        const vapid=await api('/api/push/public-key');
        let subscription=await registration.pushManager.getSubscription();
        if(!subscription)subscription=await registration.pushManager.subscribe({userVisibleOnly:true,applicationServerKey:publicKeyBytes(vapid.public_key)});
        await api('/api/push/subscribe','POST',subscription.toJSON());
        state.push.active=true;state.push.permission='granted';state.push.message=nc('pushOn');toast(nc('pushOn'),'success');
      }
    }catch(error){state.push.message=error.message||nc('pushUnsupported');toast(state.push.message,'error');}
    finally{state.push.busy=false;updatePushControls();}
  }
  function openNotifications() {
    const open=state.data.tasks.filter(x=>!x.done).sort((a,b)=>(a.due_at||'9999').localeCompare(b.due_at||'9999'));
    openModal(`<div class="modal-header"><div><h2>${esc(t('notifications'))}</h2><p>${open.length} ${esc(t('pendingTasks'))}</p></div><button class="modal-close" data-modal-close aria-label="${esc(t('close'))}">×</button></div><section class="notification-center" data-notification-center><div class="notification-section-heading"><h3>${esc(nc('events'))}</h3><button class="button small" id="markAllNotificationsRead" ${state.unreadNotifications?'':'hidden'}>${esc(nc('readAll'))}</button></div><div class="notification-list" data-notification-list aria-live="polite">${notificationRows()}</div><div class="notification-push-controls"><button class="button subtle small" id="notificationPushButton">${esc(nc('enablePush'))}</button><p class="field-hint" id="notificationPushStatus">${esc(nc('pushIntro'))}</p></div></section><section class="notification-tasks"><h3>${esc(t('pendingTasks'))}</h3><div class="task-list" data-task-notification-list>${taskRows(open,{showIdentity:true,showArrow:true,empty:t('noTasks')})}</div></section>`);
    refreshNotifications().catch(()=>{});
    currentPushSubscription().then(updatePushControls).catch(()=>{});
  }
  function openMobileIdentityPicker() {
    if(!state.data?.identities.length)return;
    const selected=state.route.kind==='identity'?Number(state.route.id):null;
    openModal(`<div class="modal-header"><div><h2>${esc(t('selectIdentity'))}</h2></div><button class="modal-close" data-modal-close aria-label="${esc(t('close'))}">×</button></div><div class="mobile-identity-list">${state.data.identities.map(item=>`<button type="button" class="mobile-identity-option ${Number(item.id)===selected?'selected':''}" data-mobile-identity="${Number(item.id)}"><span class="identity-mini-icon ${colorOf(item)}${colorClass(item)}">${identityIconMarkup(item)}</span><span class="mobile-identity-copy"><strong>${esc(item.name)}</strong><small>${esc(item.description||t('noDescription'))}</small></span>${Number(item.id)===selected?icon('check'):icon('chevron')}</button>`).join('')}</div>`);
  }
  async function reloadData() {
    state.data=await api('/api/data'); updateStaticCopy(); render();
  }
  function renderTaskViews() {
    const notificationsOpen=Boolean($('#modalRoot [data-notification-list]'));
    render();
    if(notificationsOpen)openNotifications();
  }
  // ---- Task row quick actions: postpone / move identity / undo ----------
  function localDateTimeValue(date) {
    const pad = n => String(n).padStart(2, '0');
    return `${date.getFullYear()}-${pad(date.getMonth()+1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }
  function taskDueTime(task) {
    const parsed = new Date(task?.due_at || '');
    if (!Number.isNaN(parsed.getTime())) return {hours: parsed.getHours(), minutes: parsed.getMinutes()};
    return {hours: 9, minutes: 0};
  }
  function postponeTarget(task, kind) {
    const base = new Date();
    const time = taskDueTime(task);
    if (kind === 'tomorrow') base.setDate(base.getDate() + 1);
    else if (kind === 'threeDays') base.setDate(base.getDate() + 3);
    else if (kind === 'nextWeek') base.setDate(base.getDate() + (7 - ((base.getDay() + 6) % 7)));
    base.setHours(time.hours, time.minutes, 0, 0);
    return localDateTimeValue(base);
  }
  let rowMenu = null;
  function closeRowMenu() {
    if (!rowMenu) return;
    const current = rowMenu; rowMenu = null;
    current.el.remove();
    document.removeEventListener('click', current.onDocClick, true);
    window.removeEventListener('scroll', current.onScroll, true);
    window.removeEventListener('resize', current.onResize);
  }
  function openRowMenu(anchorEl, items) {
    closeRowMenu();
    const el = document.createElement('div'); el.className = 'row-menu'; el.setAttribute('role', 'menu');
    el.innerHTML = items.map((item, index) => `<button type="button" class="row-menu-item" role="menuitem" data-row-menu-index="${index}"><span class="row-menu-icon">${icon(item.icon || 'arrow')}</span><span class="row-menu-label">${esc(item.label)}</span>${item.meta ? `<span class="row-menu-meta">${esc(item.meta)}</span>` : ''}</button>`).join('');
    document.body.appendChild(el);
    const rect = anchorEl.getBoundingClientRect();
    const width = el.offsetWidth, height = el.offsetHeight;
    let top = rect.bottom + 6;
    let left = rect.right - width;
    if (top + height > window.innerHeight - 8) top = Math.max(8, rect.top - height - 6);
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    el.style.top = `${top}px`; el.style.left = `${left}px`;
    const onDocClick = event => { if (!el.contains(event.target)) closeRowMenu(); };
    const onScroll = () => closeRowMenu();
    const onResize = () => closeRowMenu();
    el.addEventListener('click', event => {
      const button = event.target.closest('[data-row-menu-index]'); if (!button) return;
      const item = items[Number(button.dataset.rowMenuIndex)];
      event.stopPropagation(); closeRowMenu();
      if (item && item.onSelect) item.onSelect();
    });
    document.addEventListener('click', onDocClick, true);
    window.addEventListener('scroll', onScroll, true);
    window.addEventListener('resize', onResize);
    rowMenu = {el, onDocClick, onScroll, onResize};
    return el;
  }
  function openPostponeMenu(anchorEl, id) {
    const task = taskById(id); if (!task) return;
    openRowMenu(anchorEl, [
      {icon:'calendar', label:t('tomorrow'), onSelect:() => postponeTask(id, 'tomorrow')},
      {icon:'calendar', label:t('inThreeDays'), onSelect:() => postponeTask(id, 'threeDays')},
      {icon:'calendar', label:t('nextWeek'), onSelect:() => postponeTask(id, 'nextWeek')},
      ...(task.due_at ? [{icon:'close', label:t('clearDue'), onSelect:() => postponeTask(id, 'clear')}] : [])
    ]);
  }
  function openMoveMenu(anchorEl, id) {
    const task = taskById(id); if (!task) return;
    const targets = state.data.identities.filter(item => Number(item.id) !== Number(task.identity_id));
    if (!targets.length) { toast(t('moveToIdentity'), 'error'); return; }
    openRowMenu(anchorEl, targets.map(item => ({
      icon: iconName(item), label: item.name,
      onSelect: () => moveTask(id, item.id)
    })));
  }
  async function patchTask(id, changes, message, allowUndo = true) {
    const task = taskById(id); if (!task) return;
    const before = {};
    Object.keys(changes).forEach(key => { before[key] = task[key]; });
    Object.assign(task, changes);
    renderTaskViews();
    try {
      await api(`/api/tasks/${id}`, 'PUT', changes);
      // Undoing an undo is a no-op loop; the restore toast has no action.
      toast(message, 'success', allowUndo ? {label: t('undoAction'), onClick: () => patchTask(id, before, t('taskUpdated'), false)} : null);
    } catch (err) {
      Object.assign(task, before); renderTaskViews(); toast(err.message, 'error');
    }
  }
  async function postponeTask(id, kind) {
    const task = taskById(id); if (!task) return;
    const due_at = kind === 'clear' ? '' : postponeTarget(task, kind);
    const label = kind === 'clear' ? t('clearDue') : kind === 'tomorrow' ? t('tomorrow') : kind === 'threeDays' ? t('inThreeDays') : t('nextWeek');
    await patchTask(id, {due_at}, `${task.title} · ${label}`);
  }
  async function moveTask(id, identityId) {
    const task = taskById(id); if (!task) return;
    const target = identity(identityId); if (!target) return;
    await patchTask(id, {identity_id: Number(identityId)}, `${task.title} → ${target.name}`);
  }
  async function toggleTask(id) {
    const task=taskById(id);if(!task)return;
    const done=!task.done;
    await patchTask(id,{done:done?1:0},`${t(done?'doneLabel':'undo')}: ${task.title}`);
  }
  async function deleteTask(id) {
    const task=taskById(id); const item=task?identity(task.identity_id):null;
    const message=IDENTITY_DELETE_COPY[state.data?.language||'zh-CN']?.[item?.module_id]||t('taskDeleteConfirm');
    if(!await confirmAction(message,t('delete'),{danger:true}))return;
    try{await api(`/api/tasks/${id}`,'DELETE');state.data.tasks=state.data.tasks.filter(x=>Number(x.id)!==Number(id));renderTaskViews();toast(identityAction(item,'deleted',t('taskDeleted')),'success');}
    catch(err){toast(err.message,'error');}
  }
  function showSearch() {
    $('#searchWrap').classList.remove('search-collapsed'); $('#globalSearchInput').focus();
    state.route={kind:'search'};render();$('#globalSearchInput').focus();
  }
  async function askAiWithWebSearch(form) {
    if(!state.aiConfig?.configured){await openSettings();return;}
    if(state.aiChatLoading)return;
    const input=$('#aiChatInput',form), question=input.value.trim();
    if(!question){input.focus();return;}
    state.aiChatQuestion=question;state.aiChatAnswer='';state.aiChatSources=[];state.aiChatError='';state.aiChatLoading=true;
    const requestId=(state.aiChatRequestId||0)+1;state.aiChatRequestId=requestId;
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true;button.textContent=ac('asking');input.disabled=true;
    const reply=$('#aiChatReply');if(reply)reply.innerHTML=renderAiChatReply();
    try{
      const result=await api('/api/ai/chat','POST',{question});
      if(requestId!==state.aiChatRequestId)return;
      state.aiChatAnswer=String(result.answer||'');
      state.aiChatSources=Array.isArray(result.citations)?result.citations:[];
    }catch(err){if(requestId===state.aiChatRequestId)state.aiChatError=err.message;}
    finally{
      if(requestId===state.aiChatRequestId){
        state.aiChatLoading=false;
        const currentForm=$('#aiChatForm');
        if(currentForm){const currentReply=$('#aiChatReply');if(currentReply)currentReply.innerHTML=renderAiChatReply();const currentButton=currentForm.querySelector('button[type="submit"]');currentButton.disabled=false;currentButton.textContent=ac('ask');$('#aiChatInput',currentForm).disabled=false;}
      }
    }
  }

  async function askAiWithHermes(form) {
    if(!state.aiConfig?.configured){await openSettings();return;}
    if(state.aiAgentLoading)return;
    const input=$('#aiAgentInput',form), question=input.value.trim();
    if(!question){input.focus();return;}
    state.aiAgentQuestion=question;state.aiAgentAnswer='';state.aiAgentTools=[];state.aiAgentToolEvents=[];state.aiAgentError='';state.aiAgentLoading=true;
    const requestId=++state.aiAgentRequestId;
    const button=form.querySelector('button[type="submit"]');
    button.disabled=true;button.textContent=hac('asking');input.disabled=true;
    const reply=$('#aiAgentReply');if(reply)reply.innerHTML=renderAiAgentReply();
    try{
      const result=await api('/api/ai/agent','POST',{question});
      if(requestId!==state.aiAgentRequestId)return;
      state.aiAgentAnswer=String(result.answer||'').slice(0,2000);
      const allowed=new Set(['mcp__workbench__read_pilot_fixture','mcp__workbench__read_pilot_activity','mcp__workbench__propose_workbench_change']);
      state.aiAgentTools=Array.isArray(result.tool_calls)?result.tool_calls.filter(name=>typeof name==='string'&&allowed.has(name)).slice(0,10):[];
      state.aiAgentToolEvents=Array.isArray(result.tool_events)?result.tool_events:[];
    }catch(err){if(requestId===state.aiAgentRequestId){state.aiAgentError=err.message;state.aiAgentToolEvents=Array.isArray(err.toolEvents)?err.toolEvents:[];}}
    finally{
      if(requestId===state.aiAgentRequestId){
        state.aiAgentLoading=false;
        const currentForm=$('#aiAgentForm');
        if(currentForm){const currentReply=$('#aiAgentReply');if(currentReply)currentReply.innerHTML=renderAiAgentReply();const currentButton=currentForm.querySelector('button[type="submit"]');currentButton.disabled=false;currentButton.textContent=hac('ask');$('#aiAgentInput',currentForm).disabled=false;}
      }
    }
  }

  document.addEventListener('submit',async e=>{
    const agentForm=e.target.closest('#aiAgentForm');
    if(agentForm){e.preventDefault();await askAiWithHermes(agentForm);return;}
    const form=e.target.closest('#aiChatForm');
    if(!form)return;
    e.preventDefault();
    await askAiWithWebSearch(form);
  });

  $('#authForm').addEventListener('submit',async e=>{
    e.preventDefault();const setup=$('#authForm').dataset.setup==='1';const pass=$('#authPassword').value;const error=$('#authError');error.textContent='';
    if(setup&&pass.length<8){error.textContent=t('authShort');return;}
    if(setup&&pass!==$('#authConfirm').value){error.textContent=t('authMismatch');return;}
    const button=$('#authSubmit');button.disabled=true;button.textContent=setup?t('saving'):t('signIn');
    try{await api(setup?'/api/setup':'/api/login','POST',{username:$('#authUsername').value.trim(),password:pass,trust_days:Number($('#authTrustDays').value),device_label:$('#authDeviceLabel').value.trim()});await enterApp();}
    catch(err){error.textContent=err.status===429?t('authLocked',{minutes:Math.ceil((err.retryAfter||900)/60)}):err.message;button.disabled=false;button.textContent=setup?t('createWorkspace'):t('signIn');}
  });
  // 手机端 AI 入口：整屏跳转 Ekko，不再嵌 iframe。
  // iframe 方案在窄屏上要同时容纳工作台底部导航和 Ekko 自己的页头/侧栏，
  // 390×844 的屏上真正留给内容不足 600px；且 100vh 不跟随地址栏与软键盘。
  function openMobileAi(){
    if(!window.matchMedia('(max-width:768px)').matches){openHermesContext();return;}
    logHermesUi('mobile_fullscreen');
    window.location.href=new URL('/ekko/?from=workbench',window.location.origin).href;
  }
  const goHome=()=>{state.route={kind:'overview'};state.query='';$('#globalSearchInput').value='';$('#clearSearch').hidden=true;if(window.innerWidth<=640)$('#searchWrap').classList.add('search-collapsed');render();};
  $('#overviewNav').addEventListener('click',goHome);
  $('#hermesNav').addEventListener('click',openHermesContext);
  $('#mobileAiNav').addEventListener('click',openMobileAi);
  $('#hermesFrameRetry').addEventListener('click',retryHermesOpen);
  $('#hermesFrame').addEventListener('error',failHermesFrameLoad);
  $('#openlistFrame').addEventListener('load',()=>{
    const frame=$('#openlistFrame');
    if(!frame.src||frame.src==='about:blank')return;
    frame.dataset.loaded='1';
    $('#openlistFrameStatus').hidden=true;
    openOpenListMobileMenu(frame);
  });
  $('#hermesFrame').addEventListener('load',()=>{
    const frame=$('#hermesFrame');
    if(!state.hermesFrameURL)return;
    if(frame.src!==state.hermesFrameURL||state.hermesFrameContextKey!==hermesContextKey(state.hermesContext)){
      logHermesUi('iframe_mismatch');
      return;
    }
    // The load event can precede asynchronous SSO and Vue mounting. The
    // readiness poll and timeout handle that case without a false failure.
    if(!hermesFrameDocumentReady(frame))return;
    clearHermesFrameWait();
    $('#hermesFrameStatus').hidden=true;
    $('#hermesFrameRetry').hidden=true;
    frame.hidden=false;
    state.hermesLoading=false;
    state.hermesErrorStage='';
    logHermesUi('iframe_load');
  });
  $('#mobileBrand').addEventListener('click',goHome);
  $('[data-mobile-route="overview"]').addEventListener('click',goHome);
  const goToolbox=()=>{state.route={kind:'toolbox',category:''};state.query='';$('#globalSearchInput').value='';$('#clearSearch').hidden=true;render();};
  $('#toolboxNav').addEventListener('click',goToolbox); $('#topToolbox').addEventListener('click',goToolbox);
  const goControl=()=>{state.route={kind:'control'};state.query='';$('#globalSearchInput').value='';$('#clearSearch').hidden=true;render();};
  $('#addIdentityBtn').addEventListener('click',()=>openIdentityModal());
  bindIdentityDrag();
  $('#quickAddBtn').addEventListener('click',()=>openQuickAdd());
  $('#mobileToolboxNav').addEventListener('click',goToolbox);
  $('#settingsNav').addEventListener('click',openSettings); $('#topSettings').addEventListener('click',openSettings); $('#mobileSettings').addEventListener('click',openSettings); $('#themeToggle').addEventListener('click',()=>{
    // Three-state cycle over the stored preference: auto → light → night → auto.
    // While a theme pack is active, its light/dark mode is the starting point;
    // the first click switches that mode and clears the pack (as the label says).
    const pref=document.documentElement.dataset.wbThemePreference||'auto';
    const base=pref.startsWith('pack:')?(document.documentElement.dataset.wbTheme==='night'?'night':'light'):pref;
    applyWorkbenchTheme(base==='auto'?'light':base==='light'?'night':'auto');
  });
  // ---- 侧栏收展（最大化主内容） ----
  const SIDEBAR_KEY='workbench-sidebar-collapsed';
  const sidebarToggle=$('#sidebarToggle');
  const railExpand=$('#railExpand');
  let sidebarCollapsed=false;
  try{sidebarCollapsed=localStorage.getItem(SIDEBAR_KEY)==='1';}catch(err){}
  const applySidebarCollapsed=(collapsed)=>{
    $('#appShell').classList.toggle('sidebar-collapsed',collapsed);
    const label=collapsed?'展开侧栏':'收起侧栏';
    for(const btn of [sidebarToggle,railExpand]){
      if(!btn)continue;
      btn.setAttribute('aria-label',label);btn.title=label;
      btn.setAttribute('aria-pressed',collapsed?'true':'false');
    }
  };
  applySidebarCollapsed(sidebarCollapsed);
  const toggleSidebar=()=>{sidebarCollapsed=!sidebarCollapsed;try{localStorage.setItem(SIDEBAR_KEY,sidebarCollapsed?'1':'0');}catch(err){}applySidebarCollapsed(sidebarCollapsed);};
  sidebarToggle?.addEventListener('click',toggleSidebar);
  railExpand?.addEventListener('click',toggleSidebar);
  // 窄栏里文字隐藏，hover 时用原生 title 显示名称（动态身份项也能覆盖）
  $('.sidebar')?.addEventListener('pointerover',(e)=>{
    if(!sidebarCollapsed)return;
    const item=e.target.closest('.nav-item,.language-trigger');
    if(!item)return;
    const nameEl=item.querySelector('.identity-nav-name');
    const label=(nameEl?nameEl.textContent:item.textContent||'').trim().replace(/\s+/g,' ');
    if(label)item.title=label;
  });

  // ---- 桌面自定义右键菜单（移动端/可编辑/链接/图片/有选区时保留原生） ----
  let ctxMenu=null;
  const closeCtxMenu=()=>{if(ctxMenu){ctxMenu.remove();ctxMenu=null;}};
  const finePointer=()=>window.innerWidth>640;
  function openCtxMenu(x,y,target){
    closeCtxMenu();
    const q=(sel)=>document.querySelector('#mainContent '+sel);
    const canvasAdd=q('[data-mc-add]'),canvasEdit=q('[data-mc-edit]'),canvasOverlap=q('[data-mc-overlap]'),canvasReset=q('[data-mc-reset]');
    const editing=canvasEdit&&/完成/.test(canvasEdit.textContent||'');
    const tile=target?.closest?.('[data-instance-id]')||null;
    const items=[];
    if(canvasAdd)items.push({label:'添加模块',run:()=>canvasAdd.click()});
    if(canvasEdit)items.push({label:editing?'完成调整':'调整布局',run:()=>canvasEdit.click()});
    if(canvasOverlap)items.push({label:canvasOverlap.getAttribute('aria-pressed')==='true'?'关闭自由重叠':'开启自由重叠',run:()=>canvasOverlap.click()});
    if(tile&&editing){
      const up=tile.querySelector('[data-mc-layer="up"]'),down=tile.querySelector('[data-mc-layer="down"]');
      if(up)items.push({label:'上移一层',run:()=>up.click()});
      if(down)items.push({label:'下移一层',run:()=>down.click()});
    }
    if(tile){const rm=tile.querySelector('[data-mc-remove]');if(rm)items.push({label:'移除模块',danger:true,run:()=>rm.click()});}
    if(canvasReset)items.push({label:'恢复默认布局',run:()=>canvasReset.click()});
    items.push({sep:true});
    items.push({label:sidebarCollapsed?'展开侧栏':'收起侧栏',run:toggleSidebar});
    items.push({label:'命令面板',run:()=>$('#cmdkTrigger')?.click()});
    items.push({label:'切换主题',run:()=>$('#themeToggle')?.click()});
    ctxMenu=document.createElement('div');ctxMenu.className='wb-ctx-menu';ctxMenu.setAttribute('role','menu');
    for(const it of items){
      if(it.sep){const s=document.createElement('div');s.className='wb-ctx-sep';ctxMenu.appendChild(s);continue;}
      const b=document.createElement('button');b.type='button';b.className='wb-ctx-item'+(it.danger?' danger':'');b.setAttribute('role','menuitem');b.textContent=it.label;
      b.addEventListener('click',(ev)=>{ev.stopPropagation();closeCtxMenu();it.run();});
      ctxMenu.appendChild(b);
    }
    document.body.appendChild(ctxMenu);
    const w=ctxMenu.offsetWidth,h=ctxMenu.offsetHeight;
    ctxMenu.style.left=Math.max(8,Math.min(x,window.innerWidth-w-8))+'px';
    ctxMenu.style.top=Math.max(8,Math.min(y,window.innerHeight-h-8))+'px';
    ctxMenu.addEventListener('keydown',(e)=>{
      const nodes=[...ctxMenu.querySelectorAll('.wb-ctx-item')];
      const i=nodes.indexOf(document.activeElement);
      if(e.key==='ArrowDown'){e.preventDefault();nodes[(i+1)%nodes.length]?.focus();}
      if(e.key==='ArrowUp'){e.preventDefault();nodes[(i-1+nodes.length)%nodes.length]?.focus();}
    });
    ctxMenu.querySelector('.wb-ctx-item')?.focus();
  }
  document.addEventListener('contextmenu',(e)=>{
    if(!finePointer()||$('#appShell').hidden)return;
    const t=e.target;
    if(t.closest('input,textarea,select,[contenteditable="true"],a[href],img,iframe,.modal-backdrop'))return;
    if(String(window.getSelection?.()||''))return;
    e.preventDefault();
    e.stopPropagation();
    openCtxMenu(e.clientX,e.clientY,t);
  },true);
  document.addEventListener('pointerdown',(e)=>{if(ctxMenu&&!ctxMenu.contains(e.target))closeCtxMenu();},true);
  document.addEventListener('keydown',(e)=>{if(e.key==='Escape')closeCtxMenu();});
  window.addEventListener('scroll',closeCtxMenu,true);
  window.addEventListener('resize',closeCtxMenu);
  window.addEventListener('blur',closeCtxMenu);

  $('#topNotifications').addEventListener('click',openNotifications);
  $('#mobileIdentityNav').addEventListener('click',openMobileIdentityPicker);
  $('#languageTrigger').addEventListener('click',()=>{const menu=$('#languageMenu');menu.innerHTML=renderLanguageOptions();menu.hidden=!menu.hidden;menu.querySelectorAll('[data-language]').forEach(button=>button.addEventListener('click',async()=>{try{await api('/api/settings','PUT',{language:button.dataset.language});state.data.language=button.dataset.language;state.aiText='';menu.hidden=true;render();}catch(err){toast(err.message,'error');}}));});
  document.addEventListener('click',async e=>{
    const mobileIdentity=e.target.closest('[data-mobile-identity]'); if(mobileIdentity){state.route={kind:'identity',id:Number(mobileIdentity.dataset.mobileIdentity)};state.query='';$('#globalSearchInput').value='';$('#clearSearch').hidden=true;closeModal();if(window.innerWidth<=640)$('#searchWrap').classList.add('search-collapsed');render();return;}
    const identityBtn=e.target.closest('[data-identity-route]'); if(identityBtn){state.route={kind:'identity',id:Number(identityBtn.dataset.identityRoute)};state.query='';$('#globalSearchInput').value='';render();return;}
    const openIdentity=e.target.closest('[data-open-identity]');if(openIdentity&&!e.target.closest('[data-task-toggle],[data-task-delete],[data-task-postpone],[data-task-move]')){state.route={kind:'identity',id:Number(openIdentity.dataset.openIdentity)};state.query='';$('#globalSearchInput').value='';closeModal();render();return;}
    const toggle=e.target.closest('[data-task-toggle]');if(toggle){e.stopPropagation();await toggleTask(Number(toggle.dataset.taskToggle));return;}
    const postpone=e.target.closest('[data-task-postpone]');if(postpone){e.stopPropagation();openPostponeMenu(postpone, Number(postpone.dataset.taskPostpone));return;}
    const move=e.target.closest('[data-task-move]');if(move){e.stopPropagation();openMoveMenu(move, Number(move.dataset.taskMove));return;}
    const del=e.target.closest('[data-task-delete]');if(del){e.stopPropagation();await deleteTask(Number(del.dataset.taskDelete));return;}
    const controlConfirm=e.target.closest('[data-control-confirm]');if(controlConfirm){openControlConfirmModal(controlConfirm.dataset.controlConfirm);return;}
    const controlRejectBtn=e.target.closest('[data-control-reject]');if(controlRejectBtn){await controlReject(controlRejectBtn.dataset.controlReject);return;}
    const controlUndoBtn=e.target.closest('[data-control-undo]');if(controlUndoBtn){await controlUndo(controlUndoBtn.dataset.controlUndo);return;}
    if(e.target.closest('#controlRefresh')){await loadControl();return;}
    if(e.target.closest('[data-control-reads]')){state.control.showReads=!state.control.showReads;paintControl();return;}
    const controlDetail=e.target.closest('[data-control-detail]');if(controlDetail){const box=$(`[data-control-diff="${controlDetail.dataset.controlDetail}"]`);if(box){box.hidden=!box.hidden;controlDetail.textContent=box.hidden?'看改动':'收起';}return;}
    const markRead=e.target.closest('[data-notification-read]');if(markRead){try{await api(`/api/notifications/${Number(markRead.dataset.notificationRead)}`,'PUT',{read:true});await refreshNotifications();}catch(err){toast(err.message,'error');}return;}
    if(e.target.closest('#markAllNotificationsRead')){try{await api('/api/notifications/read-all','PUT',{});await refreshNotifications();}catch(err){toast(err.message,'error');}return;}
    if(e.target.closest('#notificationPushButton')){await togglePushSubscription();return;}
    const filter=e.target.closest('[data-task-filter]');if(filter){state.taskFilter=filter.dataset.taskFilter;state.showAllTasks=false;render();return;}
    const identityFilter=e.target.closest('[data-identity-filter]');if(identityFilter){state.identityFilter=identityFilter.dataset.identityFilter;render();return;}
    if(e.target.closest('#learnerExpandTasks')){state.identityShowAll=!state.identityShowAll;render();return;}
    const language=e.target.closest('#languageMenu [data-language]');if(language){return;}
    const searchResult=e.target.closest('.search-result');if(searchResult){return;}
    if(e.target.closest('[data-open-openlist]')){closeModal();openOpenList();return;}
    if(e.target.closest('#editIdentityBtn')){const item=identity(state.route.id);if(item)openIdentityModal(item);return;}
    if(e.target.closest('#identityAddTask')){openQuickAdd(state.route.id);return;}
    if(e.target.closest('#viewAllPlans')){state.route={kind:'overview'};state.taskFilter='all';render();return;}
    if(e.target.closest('#showAllTasks')){state.showAllTasks=true;render();$('#mainContent').scrollIntoView({behavior:'smooth'});return;}
  });
  $('#globalSearchInput').addEventListener('input',e=>{state.query=e.target.value;state.route=state.query?{kind:'search'}:{kind:'overview'};render();$('#clearSearch').hidden=!state.query;});
  $('#globalSearchInput').addEventListener('focus',()=>{});
  $('#globalSearchInput').addEventListener('keydown',e=>{if(e.key==='Escape'){state.query='';e.currentTarget.value='';$('#clearSearch').hidden=true;state.route={kind:'overview'};render();e.currentTarget.blur();}});
  $('#clearSearch').addEventListener('click',()=>{state.query='';$('#globalSearchInput').value='';$('#clearSearch').hidden=true;state.route={kind:'overview'};render();});
  $('#globalSearchInput').addEventListener('blur',()=>{if(window.innerWidth<=640&&!state.query)$('#searchWrap').classList.add('search-collapsed');});
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeModal();if((e.metaKey||e.ctrlKey)&&e.key.toLowerCase()==='k'){e.preventDefault();showSearch();}});
  $('#searchWrap').classList.add('search-collapsed');
  boot();
  refreshControlBadge();
  setInterval(refreshControlBadge,60000);
  // PWA：应用壳离线兜底。推送订阅复用同一份 worker，这里只负责尽早注册。
  if('serviceWorker' in navigator&&window.isSecureContext){
    window.addEventListener('load',()=>{
      navigator.serviceWorker.register('/service-worker.js',{scope:'/'}).catch(error=>console.warn('Service worker registration failed:',error));
    });
  }
})();
