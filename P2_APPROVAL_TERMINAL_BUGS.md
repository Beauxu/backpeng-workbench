# P2 缺陷：审批开关无效 + 切换终端不生效

> 来源：Backpeng 2026-11-16 生产站实测反馈。本轮只做定位与方案，不改代码。

## 一、现象

1. 「需要审批」开关打开或关闭，**都照样弹窗**，用户判断不出开关有没有起作用。
2. 新会话先把执行目标选成 Mac，操作后改成服务器，**后续对话仍按 Mac 走**；
   改造前就存在的旧会话，完全不知道「执行终端」这回事，行为照旧。

## 二、问题 1：审批开关与执行侧从未对接（已确认，代码级）

调用链对不上：

| 环节 | 位置 | 读/写 |
|---|---|---|
| 前端开关 | `packages/client/src/components/hermes/settings/SessionSettings.vue:41` | `saveSection('approvals', { mode: 'manual' \| 'off' })` |
| 服务端落盘 | `packages/server/src/modules/hermes/controllers/config.ts:12` | `approvals` 属于 `PLATFORM_SECTIONS` → 写 config.yaml **顶层** `approvals.mode` |
| Agent 实际判定 | `packages/ekko-agent/src/tools/approval.ts:194` | `isSessionEnabled(sessionId, this.enabled)`，`this.enabled` 来自 `config.tools.approvals.enabled`（`setup.ts:538` `createToolApprovals`） |

- `config.tools.approvals.enabled` 默认 **true**（`config.ts:273`），且没有任何代码写它。
- `EkkoToolApprovalService.sessionMode` 这张表 `setSessionEnabled()` **全仓无调用方**，永远空 ⇒ 一律回落到 `enabled`。
- 结论：开关写的是 `approvals.mode`，执行侧读的是 `tools.approvals.enabled`，**两个字段八竿子打不着**，所以开也弹、关也弹。属 Ekko 自带缺陷，不是本次改动引入。

### 修复方案（推荐 A）

- **A（服务端映射，改动最小）**：`controllers/config.ts` 处理 `section === 'approvals'` 时，除写顶层 `approvals.mode` 外，**同步** `tools.approvals.enabled = (mode === 'manual')`；GET 时以 `tools.approvals.enabled` 为准并回填 `mode`，兼容旧配置。
- **B（前端直写）**：`toggleRequireAuth` 改成 `saveSection('tools', { approvals: { enabled: v } })`，开关初值读 `tools.approvals.enabled`。缺点：要重构前端并重新构建 bundle。
- 需要一并确认：`setup.ts:199/206` 的 config 变更重建是否会被这次写入触发（watch 的是同一个 config.yaml 才热生效），否则要显式重建 `EkkoToolApprovalService`，或退化为「重启 Ekko 生效」并在 UI 上说明。

### 验收标准

- 关审批 → 新会话让模型执行 `hand.screenshot`，**不弹卡**直接跑。
- 开审批 → 同一动作弹卡，拒绝后工具返回 denial。
- 切换过程中不重启 Ekko（或明确提示需重启）。

## 三、问题 2：切换终端不生效

### 机制现状（看着是对的）

- 前端每次 run 都带 `terminal`：`chat.ts:4221-4224` 取 `pinnedTerminal ?? pendingTerminal`，`4292` 塞进 payload；绑定存 `sessionTerminals`（`ekko.session.terminal.v1`）。
- 服务端 `chat-run.ts:1955` 起：`scopeMcpServersByTerminal`（剔 box/hand 整套 server）+ `scopeWorkbenchHandTools`（给 workbench_control 注入 `WORKBENCH_HAND_SCOPE=off`）。
- 能力中枢侧 `control/mcp_server.py:182` 读该变量决定是否暴露 hand.*。
- MCP provider 用 `fingerprint = JSON.stringify(server)`（含 env）判断是否重建子进程（`tools/mcp.ts:349-355`），env 变了会 dispose 重建。

### 候选根因（按概率排序，需实测排除）

1. **旧会话没有绑定值** ⇒ 请求里根本不带 `terminal` ⇒ 不剔工具、不注入指令，模型全量工具在手，照旧用 Mac。这完全解释「旧会话根本不知道这回事」。
2. **提示词只在会话历史里生效一次**：`terminalRunInstruction` 是每 run 追加（`chat-run.ts:2001`），但模型上下文里已有「我刚才在你 Mac 上截图」的旧轨迹，切换后仍延续旧叙事——需要实测是「工具还在」还是「工具没了但模型嘴上还这么说」。
3. **生产 bundle 版本**：确认生产 `/ekko/` 的构建产物含上述前端逻辑（app.js/bundle 时间戳与本地源码一致）。
4. **选择器写入路径**：确认切换动作确实调了 `setSessionTerminal`（而不是只改了 UI 局部状态或 pending 值），刷新后仍在。
5. **`/ekko/` 里 workbench_control 的 env 注入是否真到了子进程**（生产可查 hub 侧工具清单）。

### 修复方案

- **旧会话迁移**：`pinnedTerminal` 为空时不再"什么都不做"，而是显式注入一句「本会话未设置执行目标，默认按服务器处理；需要操作你本机请先在输入框选择 EkkoHand」——避免模型自由发挥。
- **每次 run 强注入**：绑定为空按 `server` 处理并明说；切换后追加「执行目标已改变，忽略上一轮设备相关的历史动作，重新按当前目标选工具」。
- **UI 可见性**：会话头部常显当前终端徽标（现在只有输入框里的选择器），旧会话显示「未设置」。
- **验收脚本**：预览起一个新会话，A: 选 hand 发「截个屏」→ 出图；B: 改 server 再发「截个屏」→ hand 工具应不可用/报错，且模型明确说当前是服务器；C: 刷新页面重发，绑定保持。

## 四、优先级

1. 问题 1（改动小、收益直接，先做）
2. 问题 2 的根因 1/4 实测确认（决定是"绑定没写进去"还是"写了但没生效"）
3. 旧会话迁移与 UI 徽标

## 五、本轮已核实/已排除的点（2026-11-16）

- ✅ `terminalRunInstruction` 是**每轮临时拼**的 system 消息（`handle-ekko-agent-run.ts:540,1520`，`...instructionMessages, ...history`），**不写进会话历史** ⇒ 不会出现"新旧指令堆积互相打架"。
- ✅ scope 结果真的传下去了：`chat-run.ts:2148` `resolved_mcp_servers: ekkoMcpServers`，不是只算不用。
- ✅ 前端选择器写入路径正常：`ChatInput.vue:255-262`，草稿走 `setPendingTerminal`，已存在会话走 `setSessionTerminal(activeSessionId, …)`；发送时 `chat.ts:4221-4224` 优先 `pinnedTerminal`。
- ⬜ 待确认：生产 Ekko 配置里 workbench 能力中枢的 server 名是否匹配 `^workbench[-_]control$`（不匹配则 `WORKBENCH_HAND_SCOPE=off` 不会注入，hand 工具在"服务器"目标下依旧可见——这会是"切了还按 Mac"的最硬解释）。
- ⬜ 待确认：生产 `/ekko/` bundle 是否含上述前端/后端逻辑（对比 bundle 内是否出现 `ekko.session.terminal.v1`、`WORKBENCH_HAND_SCOPE`）。
- ⬜ 待确认：切换后模型是"还调到了 hand 工具"还是"工具没了但嘴上说 Mac"——前者是 scope 问题，后者是提示词问题，修法完全不同。

## 六、修复与部署（2026-11-16 11:50 CST）

### 根因补正

之前把「审批开关无效」归到 `approvals.mode` vs `tools.approvals.enabled` 不搭，这只对
**Ekko Agent 会话**成立。真正让用户看到「开也弹、关也弹」的是会话类型：
生产最活跃的实测会话 `mwj1vp9p` 是 **source=cli / agent=hermes**，P2 的审批与终端
两条链路**只接在 ekko-agent 路径上**，Hermes 会话一个都不生效。

### 已落地改动

| 层 | 文件 | 改动 |
|---|---|---|
| 能力中枢 | `control/gateway.py` | 新增 `GET/POST /api/control/hand-scope`，带 TTL（默认 600s，钳 30–3600），`workbench:read` 读、`workbench:write` 写 |
| 能力中枢 | `control/mcp_server.py` | `hand_scope_enabled()` 三档：env → 网关（2s 缓存）→ 默认 on；查询失败按 on |
| Ekko server | `handle-bridge-run.ts` | 新增 `syncWorkbenchHandScope(terminal)`，在 agent 拉起前 await 调用 |
| Ekko client | `chat.ts` | 新增 `sessionYolo` / `isSessionYolo` / `toggleSessionYolo`，只认 `session.command` 回传的 enabled |
| Ekko client | `ChatInput.vue` | 审批按钮按会话类型分流：Ekko Agent 走 approval_mode，Hermes 走 `/yolo` |

### 为什么 Hermes 会话要绕这一圈

Hermes 的 `workbench-control` MCP 是 gateway 里的**常驻共享进程**，注不进 per-run env，
也没有 per-session MCP 覆盖（`mcp_servers` 只从 config.yaml 读）。所以退一步用网关瞬时
开关：Ekko run 前写、mcp_server `tools/list` 时读、带 TTL 兜底。

### 已验证

- 本地预览 + 生产双端：`scope=off` → hand 工具 **0 个**；`scope=on` → **15 个**。
- 生产部署：4 项文件 md5 双端一致，`wb-stack` 重启后 41389 / 18782 均 200，
  hub `{"ok":true,"devices":1,"online":1}`，`hand-scope` 端点返回 on。
- 备份：`/srv/workbench/backups/p2-20261116T114726Z`（248M，含 control 两文件、
  server/index.js、完整 client）。

### 仍未验证 / 遗留

1. **UI 端到端**：预览 Ekko 走 8090 代理登录返回 401、直连 18782 前端资源加载不出，
   浏览器没能进到会话界面，所以「点审批按钮不再弹卡」「切服务器后 hand 真消失」
   这两条**只验证到后端，没验证到界面**。需在浏览器里点一次确认。
2. **hub caps 不刷新**：`hand/hub.py:120` 只在 `pair()` 时更新 caps，心跳不更新，
   所以装了 v1.1.8 的设备仍显示 8 项能力。不影响调用（manifest 静态列 15 个、不过滤），
   只影响设备页显示。
3. 全局「设置 → 需要审批」开关写的是 `approvals.mode`，**Hermes 读它、Ekko Agent 不读**
   （Agent 用会话级 `approval_mode`）。两套语义并存，UI 上没区分，容易让人以为开关坏了。
