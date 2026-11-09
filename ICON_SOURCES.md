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

- logo 矢量：artifacts/backon-logo/smooth6.svg（σ6.5/err1.6 平滑，176 段）→ index.html 三处内联 + static/favicon.svg
- PWA：static/icon-192.png、icon-512.png（78% 安全区）、icon-maskable-512.png（62% 安全区），背景 #FFF8EF，playwright 渲染自 smooth6