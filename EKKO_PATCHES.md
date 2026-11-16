# Ekko Studio 补丁台账

> 背景：`ekko-studio` 曾长期没有独立 git 仓库，外层仓库又把整个目录忽略（`dist` 本身就在 `.gitignore` 里）。
> 2026-11-03 起整个项目已纳入 `github.com/Beauxu/backpeng-workbench`（private），
> 但**本表仍是补丁的权威索引**——出问题时先看这里，而不是靠翻 git log。

最后更新：2026-11-16

---

## 补丁清单

### P1 — memory 工具 schema 缺 type（导致 agent 任务 400）

| 项 | 内容 |
|---|---|
| 现象 | 生产 Ekko 里任何带工具的 agent 任务报 `400 invalid JSON Schema ... tools.14.function.parameters/properties/valueJson` |
| 根因 | 工具参数里存在空 schema `valueJson: {}`，严格校验的网关直接拒绝整条请求 |
| 源码 | `packages/ekko-agent/src/memory/tools.ts`（4 处：memory_get / memory_write / memory_search / memory_forget） |
| 改法 | `valueJson: {}` → `{ type: ['string','number','boolean','object','array'], description: '...' }` |
| 产物 | `dist/server/index.js` 对应 4 处同名替换 |
| 生产备份 | `/srv/workbench/backups/ekko-server-index-20261103T024121Z.js` |
| 验证 | 请求里不再出现空 schema；发送 `type` 数组的 schema 到中转站返回 200 |

### P2 — 安全头禁止 iframe 内嵌（工作台里打不开 Ekko）

| 项 | 内容 |
|---|---|
| 现象 | 工作台内嵌的 Ekko 白屏/加载失败，新标签页直开正常 |
| 根因 | `X-Frame-Options: DENY` + `frame-ancestors 'none'`，任何 frame 都被浏览器拒绝渲染 |
| 源码 | `packages/server/src/modules/studio/middleware/security.ts:153,163` |
| 改法 | `DENY` → `SAMEORIGIN`；`frame-ancestors 'none'` → `frame-ancestors 'self'` |
| 产物 | `dist/server/index.js` 同名两处替换 |
| 生产备份 | `/srv/workbench/backups/ekko-server-index-frame-20261103T032016Z.js` |
| 验证 | `curl -sI http://127.0.0.1:18782/` 出现 `X-Frame-Options: SAMEORIGIN` 和 `frame-ancestors 'self'` |

### P3 — 代理 fail-closed 拒绝 P2 之后的 CSP（导致 /ekko 全部 502）

| 项 | 内容 |
|---|---|
| 现象 | `/ekko/` 任何 HTML 请求返回 `502 {"error":"Unsafe frame policy"}`，换浏览器/清缓存/换设备都无效 |
| 根因 | 工作台代理 `_rewrite_csp()` 只接受上游 `frame-ancestors 'none'`，并把 `'none'` 放宽成 `'self'`；P2 之后 Ekko 直接发 `'self'`，代理认不出 → 按安全策略 fail-closed 拒绝整个页面 |
| 源码 | `codex-source-with-ui-assets/source/personal-workbench/ekko_proxy.py`（`_rewrite_csp`） |
| 改法 | 同时接受 `'none'` 与 `'self'`（`'none'` 仍放宽为 `'self'`）；其余取值、缺失、重复 CSP 头继续拒绝；`_send_response` 拒绝分支改走 `_reject_frame_policy()`，把实际 CSP 打到 stderr |
| 验证 | `python3 -m unittest tests.test_ekko_proxy` 17 项全过（新增 `test_already_self_frame_ancestor_is_accepted`） |
| 生产备份 | `/srv/workbench/backups/ekko-proxy-20261103T044849Z.py`（sha256 `50aa61fa…`，部署前原件） |
| 生产状态 | 2026-11-03 12:48:59 部署完成，sha256 `0619f13b…`，`wb-stack` 重启后 active，41389/18782/5244 全在听，`/` 200、`/ekko/` 401（未登录属正常） |
| 生产验证 | 用线上真实 CSP 调用 `_rewrite_csp` → 接受并输出 `frame-ancestors 'self'`；非 `'none'/'self'` 取值与缺 CSP 仍被拒 |

### P4 — MCP 代理工具一律免审批（hand 的动作不看会话开关）

| 项 | 内容 |
|---|---|
| 现象 | Ekko 会话审批开着，模型调 `hand__input_click` / `hand__script_run` 也不弹卡，直接在你电脑上点鼠标、跑命令 |
| 根因 | `toolApprovalRequirement()` 只认 `computer_use` / `code_exec` / `terminal_exec` / `ekko_repair_database`，MCP 代理工具返回 `undefined` → 默认放行 |
| 源码 | `packages/ekko-agent/src/tools/approval.ts`（新增 `HAND_AUTO_APPROVED_METHODS` / `handCommandPreview` / `handApprovalRequirement`，并在 `toolApprovalRequirement` 里按 `hand__` 前缀分派） |
| 分级 | 读类（`screenshot` / `list_devices` / `fs_list` / `fs_read`）免问；写与执行类（`fs_write` / `script_run` / `input_click` / `input_type` / `input_key`）必问 |
| key | `hand:<method>`，会话内「都允许」只放行同一类动作 |
| 校验 | esbuild 打包 approval.ts 后直调：6 个用例结果符合预期（读类 undefined，写/执行返回 requirement，`mcp__workbench_control__hand__*` 形式也识别） |
| 产物 | `dist/server/index.js` 重建（13,480,038B，2026-11-16 09:31） |

### P5 — hand 工具不受终端隔离（切到服务器/云电脑仍可见）

| 项 | 内容 |
|---|---|
| 现象 | 会话钉在「服务器」或「云电脑」时，模型眼前仍有 9 个 `hand__*` 工具，可能把本机任务丢到云电脑、或反过来 |
| 根因 | `scopeMcpServersByTerminal()` 按 **server 名** 剔 `box` / `hand`，但 hand 后来挂进工作台能力中枢（`workbench-control`），不是独立 server，剔不到 |
| 源码 | `packages/server/src/modules/studio/sockets/chat-run.ts`（新增 `scopeWorkbenchHandTools`，在 `ekkoMcpServers` 计算处包一层，注入 `env.WORKBENCH_HAND_SCOPE=off`）；`control/mcp_server.py`（新增 `hand_scope_enabled()`，`_list_tools` 过滤 `hand.*`，`_call_capability` 兜底拒绝） |
| 透传确认 | `tools/mcp.ts:197` `new StdioClientTransport({ env: this.server.env })`，`normalizeProcessEnv` 保留自定义 key → 注入生效 |
| 校验 | 真跑 `python3 -m control.mcp_server` stdio：`off` → 24 工具 / hand 0 条；`on` → 33 工具 / hand 9 条；`off` 下直调 `hand__screenshot` 被拒 |


**教训**：P2 改了上游的安全头却没同步检查代理的白名单，两个补丁在代理层互相拆台。
以后动 `frame-ancestors` / `X-Frame-Options`，必须同时跑 `tests/test_ekko_proxy.py`。

### P4 — 执行终端选择器：写死三类 → 实时设备列表（2026-11-15）

| 项 | 内容 |
|---|---|
| 现象 | 输入框的「执行终端」只有 服务器/我的电脑/云电脑 三个写死选项，用户看不到自己那台 Mac；新会话首屏（draft）更是连按钮都不渲染，等于**永远选不到机器** |
| 根因 | ①`terminalOptions` 是常量数组 ②`ChatInput` 的 `NDropdown` 带 `v-if="!props.draft"`，而 New Chat 首屏就是 draft ③`terminal` 只到「类型」粒度，没有设备维度，多机账号无法指定打哪台 |
| 源码 | `packages/client/src/components/hermes/chat/ChatInput.vue`、`packages/client/src/stores/hermes/chat.ts`、`packages/client/src/api/studio/chat.ts`、`packages/server/src/modules/studio/sockets/chat-run.ts` |
| 改法 | ①选择器改成 fetch `/api/hand/terminals`（30s 轮询），分组 + 彩色状态点 + 离线置灰 + 真实设备名 ②去掉 draft 限制，draft 选择存 `pendingTerminal`，`runPayload` 里兜底落到新会话 ③store 加 `sessionTerminalDevices`/`pinnedTerminalDevice`/`pendingTerminal` ④`StartRunRequest` 加 `terminal_device` ⑤server 在 `terminal === 'hand'` 且带 device 时把 device_id 写进 instructions，要求 `hand.*` 显式传 device_id、离线即停不许换机器 |
| 工作台侧 | `personal-workbench/server.py` 新增 `GET /api/hand/terminals`（登录态，只透出 name/status/last_seen/idle，不含 token 与 fingerprint） |
| 验证 | `vue-tsc --noEmit` EXIT=0 零输出；`tsc --noEmit -p packages/server` 仅剩 2 条既有基线错误（`services/devices`、`services/pets` 目录本就不存在）；临时探针实测 `[terminal-device] hand e78836c0613e true`；新会话选设备后模型调 `hand__screenshot` 并回报「容器虚拟桌面（e78836c0613e）」、图片渲染成功 |
| 生产状态 | **未同步**（仅预览 8090 生效） |

**注意**：`vue-tsc -b` 会因 project references 卡死 15 分钟以上，日常类型检查用 `./node_modules/.bin/vue-tsc --noEmit`，60 秒内出结果。
下拉菜单 teleport 到 body，scoped CSS 管不到——菜单里的样式必须写成内联。

---

## 同步规则（重要）

1. **源码是唯一真相。** 上面两个补丁在源码里都改过了，所以：
   - 从**这份源码**重新构建 → 产物自动包含修复，不会丢；
   - 从**原始发布包**重新解压覆盖 → 修复全部丢失。**这是唯一危险场景。**
2. **同步生产前先跑** `./verify_ekko_patches.sh <产物路径>`，缺标记就中止。
3. **不要用别人的 dist 覆盖生产**，除非跑过上面的校验。
4. 新增补丁必须：改源码 → 记进本表 → 在 `ekko-patches/` 留一份改后文件副本。

## 存档

`ekko-patches/` 目录保存了改后的文件副本（与生产一致），用于生产目录被替换后快速恢复：

- `memory_tools.ts.patched`
- `studio_security.ts.patched`
- `index.js.patched`（13,492,987 B，sha256 前缀 `2fc4717d`）

## 2026-11-07 打开慢修复（三处）

起因：经工作台 iframe 打开 AI 页实测 3.7MB 首屏、`hermes.png` 991KB 且 `Cache-Control: max-age=0`（每次重下）。

| 文件 | 改动 |
| --- | --- |
| `packages/client/public/coding-agents/hermes.png` | 1254² 968KB → 256² 25.8KB（显示 42px，原图备份在 `artifacts/ekko-image-originals/`） |
| `packages/client/public/logo.png`、`coding-agents/ekko-agent.png` | 129KB → 63.6KB（同尺寸量化优化） |
| `packages/server/src/modules/studio/middleware/static-cache.ts` | 新增媒体类静态资源 `Cache-Control: public, max-age=86400`（原先落到 koa-send 默认 max-age=0） |
| `packages/server/src/modules/studio/services/notifications/announcements.ts` | 上游公告接口加 5 分钟 per-locale 内存缓存 |
| `packages/client/public/person/**/*.gif` | 66 个 person 动图 360/240 → 96px、128 色、保留全帧；55.5MB → 9.2MB，首屏 `person/idle.gif` 483KB → 141KB（显示最大 48px，96px 是 2x；原图备份 `artifacts/ekko-image-originals/person/`） |

验证（清浏览器缓存后进入 AI 页）：首屏 3764KB → 2177KB；暖缓存 177KB；`hermes.png` 26KB、`person/idle.gif` 141KB，均单次下载后按缓存头复用。
生产同步前同样跑 `./verify_ekko_patches.sh <产物路径>`。

## 2026-11-07 删除公告机制（用户要求"公告栏全删"）

前端：`App.vue` 移除 `StudioAnnouncementPrompt` 的异步组件与模板挂载；删除 `components/layout/StudioAnnouncementPrompt.vue`、`api/studio/announcements.ts`。
服务端：删除 `modules/studio/routes/announcements.ts`、`controllers/announcements.ts`、`services/notifications/announcements.ts`，并从 `bootstrap/routes.ts` 摘掉注册。
测试：删除 `tests/client/studio-announcements.test.ts`、`tests/server/studio-announcements.test.ts`、`tests/e2e/studio-announcements.spec.ts`，并从 `tests/e2e/fixtures.ts` 移除路由拦截。
i18n 的 `announcements` 文案键保留（组件已不存在，无渲染入口）。

验证：进入 AI 页 12s 观察 —— 无 `studio-announcement` 元素、无 `/api/studio/announcements` 请求、无失败请求。

### ⚠️ 前端构建必须带 base

`vite.config.lowmem.ts` 的 `base` 取 `process.env.STUDIO_BASE_PATH || '/'`。工作台把 Ekko 挂在 `/ekko/`，因此构建命令必须是：

```
STUDIO_BASE_PATH=/ekko/ npx vite build --config vite.config.lowmem.ts
```

漏掉变量会产出 `/assets/js/...` 的绝对路径，iframe 里全部 404、页面停在"正在打开 AI 会话…"（2026-11-07 踩过一次）。

## 2026-11-07 生产同步记录（打开慢修复 + 公告删除）

备份 `/srv/workbench/backups/sync-20261107T162754Z`：只备 6 个将被覆盖的文件（`index.html`、`logo.png`、`coding-agents/{hermes,ekko-agent}.png`、`dist/server/index.js`、`personal-workbench/ekko_proxy.py`），共 15MB。person 的 66 个 gif 未备份——回滚不需要它们（新旧只是尺寸差异，语义等价）。

传输：`tar czf -` 流式覆盖 `dist/client`（8 秒），`cat >` 写 `index.js` 与 `ekko_proxy.py`，md5 双端对比一致。`systemctl restart wb-stack`，24 秒内 200。

生产实测：清缓存首屏 **2277KB**（同步前 3764KB）、`hermes.png` 26K、`person/idle.gif` 141K、无公告弹窗与公告请求、无失败请求。

## 长期建议

~~给 `ekko-studio` 建一个独立 git 仓库~~ → 2026-11-03 已完成：整个项目纳入
`Beauxu/backpeng-workbench`（private），`dist` 与 `node_modules` 排除在外。
剩下的缺口是 **产物没有版本记录**：建议把生产 `dist` 打包成 GitHub Release 附件存档。

## 2026-11-16 终端选择器：标出当前选中的终端

需求：下拉里看不出当前选的是哪台机器（用户原话"选中的不是很明显，不知道当前选中的是哪一个，可以给选中的标黑"）。

文件：`packages/client/src/components/hermes/chat/ChatInput.vue`

最终实现（两层，缺一不可）：
- `terminalOptions` 显式标注 `(DropdownOption | DropdownGroupOption)[]`（加字段后 TS 无法从前反推 children 的 union 分支）。
- `activeHandDeviceId` / `isCurrentTerminalKey(key)`：`hand:` 项的选中判定与 `terminalLabel` 同口径（显式 device 优先，否则第一台在线设备）。
- `renderTerminalLabel`：选中项渲染 `✓ + 文本`，`font-weight:700`、颜色 `var(--accent-primary)`，并给 span 挂 `terminal-option-label--active`。
- `:global(.n-dropdown-option:has(.terminal-option-label--active))`：底色 `rgba(var(--accent-primary-rgb,.09)` + `inset 2px 0 0` 左侧竖条。

**踩坑（下次不要再走一遍）**：
1. `option.props` 在 NDropdown 里**根本不落地**——写成对象 `{ class }` 或函数 `() => ({ class })` 都不会出现在任何 DOM 节点上（实测 `locator('.terminal-option--active').count() === 0`，视觉上"像是生效了"其实是 naive-ui 自带的键盘高亮态，鼠标一动就跑掉）。改样式请走 `render-label` 出来的标记类 + `:has()`。
2. 把 `props` 写成函数还会报一个误导性的 `TS2769 ... children 缺 type`，别被骗去查 children。
3. 下拉 teleport 到 iframe 的 body，scoped 样式管不到 → 必须 `:global(...)`（与 ChatPanel 的 `:global(#active-session-actions-menu ...)` 同法）。
4. `:has()` 在 Chrome/Electron 内核都支持，是当前唯一可靠的"给整项上底色"路径。

验证：
- `STUDIO_BASE_PATH=/ekko/ npx vite build`（标准 minify）成功；产物 `MessageList-*.js` 含标记类，`MessageList-*.css` 含 `:has()` 规则。
- `npx vue-tsc -p tsconfig.app.json --noEmit` → 仅剩 3 条既有基线错误（ProviderFormModal / PageSidebarNav / WorkflowView）。注意 `-p tsconfig.json` 是空 references，会秒过且什么都不查，别拿它当验证。
- 8090 预览实测：`locator('.terminal-option-label--active').count() === 1`，`:has()` 命中 1 项；截图见 `artifacts/ekko-terminal-active-20261116.png` 与后续版本。

## 生产同步（2026-11-16 12:18 CST）

- 首次尝试（`ekko-client-20261116T035728Z`）用的是 `option.props` 方案：勾/加粗生效，但底色是假的，已作废。
- 正式发布（`ekko-client-20261116T041823Z`）：增量 196 文件（`index.html` + 195 个新 chunk），压缩包 2.97MB，生产 `md5sum -c` 196/196 全对。
- 只增不删：旧 chunk 保留（可随时回滚），生产 `dist/client` 现 2278 文件 / 约 214M+，后续可清。
- 静态文件每请求读盘，**无需重启服务**（`systemctl is-active wb-stack` 全程 active，零中断）。
- 生产实测：41389→200、18782→200、`/ekko/` 引用 `index-NKmmcH4e.js`、index 内全部引用资源 200（REF_FAIL=0）、公网 200、磁盘 7.6G 余。
- 回滚：`cp /srv/workbench/backups/ekko-client-<ts>/index.html /srv/workbench/ekko-studio/dist/client/index.html` 即回到上一版（旧 chunk 都在）。


## 2026-11-16 · P3 服务器终端

| 文件 | 位置 | 内容 |
|---|---|---|
| `packages/server/src/modules/studio/sockets/chat-run.ts` | `scopeMcpServersByTerminal()` 内的 `kindOf()` | 增加 `server` 分类（`server` / `server-*` / `server_*`），让服务器 shell 在切到别的终端时被剔除 |
| `packages/ekko-agent/src/tools/approval.ts` | `toolApprovalRequirement()` 前 | 新增 `serverApprovalRequirement()`：`server__info` 免审批，`server__exec` 必弹卡（key=`server:exec`） |

对应服务端产物：`dist/server/index.js` 由 `node scripts/build-server.mjs` 重新打包（4s）。
`npm run build` 里的 `vue-tsc` 仍卡在 3 个预存在类型错误，出包请用 `npx vite build` + `build-server.mjs`。
