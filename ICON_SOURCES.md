# 图标来源台账（ICON_SOURCES）

纪律（2026-11-09 用户定）：功能图标只从 tubiao.cn 的 /icons 图标库区取（开源集、详情页标许可）；
永不取 /svg 品牌标志区与 /apps 真实应用图标区（商标素材）；一个界面只用一个风格集。
本站为聚合搜索站，许可随上游集；被 gate 时回上游开源仓库取同版文件。

## 功能图标（app.js ICONS，27 键）

来源站：https://www.tubiao.cn/icons（集页 /icons/set-lucide）
直取通路（免登录免额度，实测 200）：`https://www.tubiao.cn/icon-library-assets/lucide%3A<name>`
图标集：Lucide · 作者 Lucide Contributors · 许可 ISC（https://github.com/lucide-icons/lucide/blob/main/LICENSE）
抓取日期：2026-11-09 · stroke-width 统一 2（icon() 外壳）

| 工作台键 | Lucide 名 | 用途 |
|---|---|---|
| home | house | 侧栏总览 |
| grad | graduation-cap | 学习者身份 |
| briefcase | briefcase | 工作者身份/手机身份 |
| plus | plus | 快速添加 |
| search | search | 顶栏搜索 |
| bell | bell | 通知铃 |
| settings | settings | 设置 |
| globe | globe | 语言 |
| doc | file-text | 待办卡片 |
| chart | chart-column | 计划/统计 |
| spark | sparkles | AI（旧，2026-11-09 换下） |
| ai | bot | AI 标识（侧栏/手机导航/总览 AI 卡/生成建议按钮；2026-11-09 用户要求换更贴切，候选对比见 artifacts/plan-audit/52-ai-icon-cands.png：bot/bot-message-square/brain-circuit/wand-sparkles/brain/waypoints，选 bot=小尺寸最干净） |
| calendar | calendar | 日期 |
| chevron | chevron-right | 行箭头 |
| check | check | 选中 |
| trash | trash-2 | 删除 |
| user | user | 账号 |
| edit | pen-line | 编辑 |
| arrow | arrow-right | 跳转 |
| close | x | 关闭 |
| lock | lock | 安全 |
| clock | clock | 时间/AI 动作 |
| refresh | refresh-cw | 刷新 |
| cloud | cloud | 网盘 |
| book | toolbox | 工具箱 |
| moon | moon | 夜间 |
| sun | sun | 浅色 |
| monitor | monitor | 主题自动（修原有 fallback 到 spark 的bug） |

## 品牌资产（自产，无外部许可问题）

- logo 矢量：artifacts/backon-logo/smooth6.svg（σ6.5/err1.6 平滑，176 段）→ index.html 三处内联（favicon.svg 已于 2026-11-09 换成 app 图标，见下）
- PWA：static/icon-192.png、icon-512.png（78% 安全区）、icon-maskable-512.png（62% 安全区），背景 #FFF8EF，playwright 渲染自 smooth6

## app 图标（2026-11-09 换矢量化）

来源：用户直接发的矢量稿 `tools/icons/app-icon-source.svg`（1254×1254，圆角白底牌 + 黑色 b + 三道橙光；
文件名里的 tubiao 是导出站前缀，与 08:05 那张 `tubiao-透明背景.png` 是同一稿的位图/矢量两版）。
若该图形本身取自第三方图标集，对外发布前需再确认一次许可——当前只在自有工作台内使用。

构建：`python3 tools/icons/build_app_icon.py --check`（唯一入口，勿手改产物）

- 源稿是描摹件：121 条 path 里有 98 条是 1px 抗锯齿碎屑，脚本按 `d` 长度 ≥120 保留，只留 23 条；
  量化校验：同框 512px 渲染，删碎屑前后差异像素 0.267%（阈值 1%）
- 取景：按 alpha bbox 取正方 viewBox 905.2 单位、四周留 1.2% → `static/app-icon.svg`（透明底，登录页用）
- 标签页：不放整张牌，重画一块圆角牌（rx=22.5% 边长、#FDFCFD）+ 把字形放大到 78%（`GLYPH_RATIO=0.78`）
  → `static/favicon.svg`；源稿里字形只占牌宽 67%，16px 下会糊成一团，裁切又会切掉圆角，所以重画底板
- 位图：`favicon.png` 64（透明）；`icon-192/512.png` 96% 内容、底色 #FCF7F0（iOS 主页图标必须不透明）；
  `icon-maskable-512.png` 62% 内容（40% 半径安全区内）
- 颜色取自源稿：牌面 #FDFCFD、字形 #101011、橙光 #FD9127/#FD942B
- 版本：index.html 引用带 `?v=20261109-ui17`，SW 缓存名 `wb-shell-v5`（图片是缓存优先，必须换名才会重取）
- 改名/换稿后要同步 server.py 静态白名单（`/app-icon.svg` 已加入）