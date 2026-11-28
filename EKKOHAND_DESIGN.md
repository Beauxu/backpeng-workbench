# EKKOHAND — 本机执行端（手）开发方案 v1.1

> 定位：Ekko 是脑子，`EkkoHand` 是手。手没有 AI，只有原子动作；所有判断留在服务器。
> 目标：让 Ekko 能真实操作你 M2 Mac 上的桌面软件、浏览器、文件，同时把"跑错终端"和"危险动作"两件事管住。
>
> **v1.1 变更**：取消目录白名单（全开）；服务器终端权限放开（允许改自身配置）；安全控制改为**与 Ekko 会话审批开关联动**；云电脑 box 以 MCP 客户端方式并入统一终端层。

---

## 一、最终形态（你实际会看到什么）

### 1. 第一次安装
双击 `EkkoHand.app` → 拖进「应用程序」→ 打开 → 菜单栏出现一个小图标。
点图标 → 配对卡片：6 位配对码 + 「在工作台输入以完成配对」。
工作台「设备」页粘贴 → 显示「Macbook Pro (M2) 已连接」。
app 加入登录项，开机即活。首次弹两次系统授权：**辅助功能**、**屏幕录制**。

### 2. 日常界面（工作台 AI 页 / `/ekko/` 都有）
输入框正下方固定一行：

```
⏻ 当前位置：Macbook Pro (M2) ▾      ● 在线 · 刚刚活跃
```

点开分组列表：

```
服务器（常驻）
  ● 阿里云 work        在线 · 运行工作台自身
我的设备
  ● Macbook Pro (M2)   在线 · 刚刚活跃
  ○ 公司笔记本          离线 · 3 小时前
云电脑
  ● Box-1             在线（MCP）
```

- 绿点在线 / 灰点离线 + `@` 标记 + 整行置灰不可选 + 悬停说明
- 每行显示上次活跃时间
- 全部可改名，禁止重名，名字后固定带设备指纹后缀（`Macbook-Pro-M2`）
- **服务器终端可选**，供 Ekko 自我管理与修复

### 3. 执行过程
你说「把上周报销表整理成 xlsx 放桌面」：

1. 你的话
2. `@Macbook Pro` 工具卡：`run_script`（可展开看脚本与输出）
3. `@Macbook Pro` 工具卡：`write_file` → `~/Desktop/报销表-1114.xlsx`
4. 回复：「好了，桌面上」

当**会话审批开启**时，每个动作先插确认卡：
> `@Macbook Pro` 将要读取 `~/Documents/客户名单.xlsx`　[批准] [本次会话都允许] [拒绝]

**会话审批关闭**时，不弹卡，直接执行。

---

## 二、架构总览（统一终端层）

```
┌──────────────────────────────────────────────────────┐
│ 脑子：Ekko（服务器）                                    │
│  ├─ MCP 客户端 → hand_mcp  （统一语义工具集）            │
│  ├─ 审批：EkkoToolApprovalService（会话级开关，现成）    │
│  └─ 会话桥：ekko_chat（现成）                           │
└───────────────────────┬──────────────────────────────┘
                        │ 内网 127.0.0.1
┌───────────────────────▼──────────────────────────────┐
│ hand_mcp   ：统一工具（screenshot/click/run_script/…） │
│  参数必带 device_id → 交给 hub 路由                    │
└───────────────────────┬──────────────────────────────┘
┌───────────────────────▼──────────────────────────────┐
│ hand_hub   ：终端注册表 / 路由 / 审计 / 配对 / 状态      │
│    ├─ kind=local     → WSS 出站设备（Mac / Win）        │
│    ├─ kind=cloud_mcp → MCP 客户端连 Box（现成 MCP）     │
│    └─ kind=server    → 本机 shell（服务器自身）          │
└───────────────────────┬──────────────────────────────┘
                        │ 出站 WSS（公网，经 Cloudflare）
              ┌─────────┴─────────┐
              ▼                   ▼
     Macbook Pro (M2)         Box 云电脑
     EkkoHand.app             已有 MCP endpoint
```

**为什么 box 走 MCP 客户端而不是让 Ekko 直接挂它**：这样 Ekko 只看到一个工具集（`hand_mcp`），终端切换对模型透明，换个终端不用换工具名，选择器一改就生效。

> ⚠️ **2026-11-15 现实修正**：box 其实**已经**被 Ekko 直接挂上了（`studio/.ekko/config/config.json` 里 `box` = stdio → `EKKO自维/bin/box_mcp_bridge.py` → OAuth 转发 `mcp.box.simular.ai`，37 个工具全可用）。所以「自写 `hand_adapters/mcp_client.py`」这一步取消，bridge 的范式直接复用。同时 box 的工具名（`shell / read_file / write_file / screenshot / computer_act / browser_*`）就是现成的**跨终端公共语义**，hand 端应当镜像这套命名，而不是另起 `hand.*` 前缀。真正的缺口从「接不上」变成「按会话收窄工具集」——见第十二节。

---

## 三、终端模型

| 字段 | 说明 |
|---|---|
| `id` | UUID |
| `name` | 用户自定义名（唯一） |
| `fingerprint` | `hostname + 芯片`，改名不变 |
| `kind` | `local` / `cloud_mcp` / `server` |
| `endpoint` | `cloud_mcp` 的 MCP 地址（stdio/https）；`local` 为空；`server` 为 `local-shell` |
| `token_hash` | 配对令牌哈希（`local` 用） |
| `last_seen` | 最近心跳 |
| `status` | `online` / `offline` / `busy` |
| `caps` | `screen, input, files, shell, browser, gui_app` |

**绑定规则**
- 会话级绑定 `session.device_id`，一个会话固定一个终端
- 默认设备 = 你的 Mac（云电脑不可作默认）
- 中途切换 → 插一条系统提示「执行位置已切换到 X」+ 写审计
- **目标离线直接失败，绝不自动改派**；UI 给显式「改派到…」按钮

---

## 四、通信协议

**配对（仅 `local` 设备）**
1. 设备首次启动生成 32 字节 token → macOS 钥匙串
2. 屏幕显示 6 位配对码（5 分钟、一次性）
3. 工作台 `POST /api/hand/pair {code, name}` → 存 `token_hash`
4. 连接：`WSS /hand/ws` 首帧 `auth{device_id, token, ts, sig}`，校验哈希 + ±60s 时间窗

**信封（JSON-RPC 2.0 语义）**
```json
{"jsonrpc":"2.0","id":"c-123","method":"input.click","params":{"x":820,"y":415}}
{"jsonrpc":"2.0","id":"c-123","result":{"ok":true,"elapsed_ms":42}}
{"jsonrpc":"2.0","id":"c-123","error":{"code":-32010,"message":"screen_locked"}}
```
设备端纯 Python 实现，不引入 MCP 库。

**心跳**：设备 30s `ping`；服务端 90s 判离线；重连退避 5→10→30→60s。
**执行中掉线**：返回 `device_lost`，不重试、不改派。

---

## 五、能力清单

### v1
| 方法 | 说明 |
|---|---|
| `screen.capture` | 全屏 / 指定窗口，PNG，按需降分辨率+裁剪 |
| `input.click` / `input.type` / `input.key` / `input.hotkey` / `input.drag` / `input.scroll` | macOS CGEvent 注入 |
| `app.launch` / `app.list` / `app.focus` | `open -a` + AX 窗口枚举 |
| `script.run` | 受控 Python（cwd 不限，超时 300s，输出回传） |
| `fs.read` / `fs.write` / `fs.list` / `fs.delete` / `fs.move` | **不限目录**（靠审批把关） |
| `browser.task` | Playwright 连系统 Chrome，不打包 Chromium |
| `shell.exec` | `kind=server` 用；也可给 Mac 开（默认关，可配置开） |
| 审计 | 每次调用落 `hand_audit` |

### v1.5
- `wait_for` 变化检测（替代死等，省 token 提速）
- 定时任务（复用 cron，指定 device_id）
- 审批永久允许清单的 UI 管理

### v2
- 微信流程（先评估 iLink gateway）、`invoke_menu`、AX 树增强
- Windows 适配层（SendInput / UIA）
- 安卓 ADB 适配层

---

## 六、审批联动（核心机制）

### 结论：不另造审批，直接复用 Ekko 现成的会话开关

`packages/ekko-agent/src/tools/approval.ts:145` 的 `EkkoToolApprovalService` 已经是：
- 每次工具调用都过 `authorize`
- `setSessionEnabled(sessionId, enabled)`（`:168`）→ **true=敏感调用要问，false=该会话自动批准**
- 全局 `enabled` 作 fallback
- `permanentAllow` 支持"本次会话都允许 / 永久允许"

所以你的要求"关掉会话审批就直接执行"**天然成立**，不需要新写逻辑。

### 唯一缺口：MCP 代理工具目前不触发审批

`toolApprovalRequirement`（`:282`）只认 `computer_use` / `code_exec` / `terminal_exec` / `ekko_repair_database`。MCP 代理工具返回 `undefined` → 默认放行。

**改动（两处，进 EKKO_PATCHES 台账）**
1. `packages/ekko-agent/src/tools/mcp.ts`（`proxyToolName` 附近）：给 `ekko_hand` 服务器的代理工具打标记 `approvalKey = hand:<method>`、`requiresApproval = true`
2. `packages/ekko-agent/src/tools/approval.ts`（`toolApprovalRequirement`）：识别该标记并返回 requirement，`command` 预览里带 `@终端名 + 目标路径/命令`

这样 hand 的每个动作都进 Ekko 原有审批流，会话开关一关就全自动，一开就全要问。

### 审批粒度
- 默认：**所有 hand 方法都要审批**（含读文件、截图——它们能泄露隐私）
- 会话内「都允许」→ 该会话不再问这一类
- 会话开关关闭 → 全放行，直接执行
- 服务器终端不再单独分级：L1/L2/L3 全部统一走审批，**允许改自身配置**

### 保留的唯一硬护栏（不进审批，直接拒绝）
- 通过 hand 通道 **kill Ekko / hand_hub 自身进程**（防止你失去修复能力）
- 其余一切（含 `rm -rf`、改 DB、改 DNS）都由审批把关——这是你明确要求的取舍，我不再加限制

### 风险提示（只提一次）
会话审批关闭时，如果模型被网页/文件里的恶意指令诱导（提示注入），它可以读 `~/.ssh`、钥匙串导出请求、浏览器 Cookie 并外发。这是"全开放 + 关审批"的固有代价。建议：跑来源不明的内容时把会话审批打开。

---

## 七、技术选型

| 决策 | 选择 | 理由 / 否决项 |
|---|---|---|
| 本地端语言 | **Python 3.11 + PyInstaller → .app** | Windows 可复用同套代码；否决 Swift（不能复用）、Electron（胖 200MB） |
| 打包架构 | **arm64**（你的 M2），留 universal2 开关 | 体积小一半 |
| 浏览器 | **Playwright 驱动系统 Chrome** | 不打包 Chromium，省 150MB，复用登录态 |
| 输入注入 | **Quartz CGEventPost**（pyobjc） | 系统级真实事件 |
| 控件定位 | **AXUIElement** | 按名字点按钮，不靠猜坐标 |
| 本地↔服务器 | **出站 WSS + JSON-RPC 2.0** | 穿透 NAT 零配置；否决 Tailscale（多装一套） |
| 服务器↔Ekko | **MCP stdio 薄封装（hand_mcp）** | 复用工具发现/审批/日志 |
| box 接入 | **hand_hub 作为 MCP 客户端** | Ekko 侧只看到一个工具集，切终端不改工具名 |
| 签名 | **ad-hoc codesign + 固定 bundle id** | 无开发者账号，TCC 授权也不失效 |

体积预计 90–130MB。

---

## 八、代码落点

```
工作台项目/
├── hand-agent/                      # 新增：本地端（跨平台）
│   ├── main.py  actions.py  platform_mac.py  platform_win.py
│   ├── browser_task.py  menus.py  build_mac.sh  requirements.txt
├── codex-source-with-ui-assets/source/personal-workbench/
│   ├── services/hand_hub.py         # 终端注册/路由/审计/配对/WS
│   ├── services/hand_mcp.py         # 统一工具集（Ekko 挂载）
│   ├── services/hand_adapters/
│   │   ├── local_ws.py              # WSS 设备
│   │   ├── mcp_client.py            # Box 云电脑（MCP 客户端）
│   │   └── server_shell.py          # 服务器自身
│   ├── static/hand-selector.js/.css
│   └── server.py                    # 路由 + 静态白名单
├── codex-source-with-ui-assets/source/ekko-studio/packages/ekko-agent/src/tools/
│   ├── mcp.ts                       # 打 approval 标记
│   └── approval.ts                  # 识别 hand 标记
└── EKKOHAND_DESIGN.md
```

数据表：
```sql
hand_devices(id, name, fingerprint, kind, endpoint, token_hash, caps, last_seen, created_at)
hand_sessions(session_key, device_id, default_flag)
hand_audit(id, device_id, method, params_digest, ok, elapsed_ms, created_at)
```

---

## 九、分阶段与验收

### P1 通道打通 ✅（2026-11-16 收口）
- [x] `hand_hub` + 配对/列表 API（`hand/hub.py`，另含 `/terminals`、改名、删除设备）
- [x] `hand_mcp` 挂进 Ekko，工具可见（走能力中枢 `workbench-control` 代理，生产 26 工具）
- [x] 本地端认证、心跳、`screen.capture`（`hand/agent.py` + `hand/mac/backon_app.py`，
      实际交付形态是 `Backon.app`，不是 `main.py`）
- **验收**：装 app → 配对 → 说「截个屏」→ 会话里出现当前屏幕 —— **✅ 通过**
  （真机 `f8b21897ca1d` / v1.1.7 生产会话实测出图；audit 两条 `ok:true`，
  shots 落 2880×1800 PNG，caps 8 项齐）
- 注：系统终端选择器 UI 按设计属于 P2；P1 的「出现 Mac」由设备列表页
  （设置 → 我的电脑）承担，工具收窄靠 instructions 引导。

### P2 任务型能力 + 审批联动
- [ ] 输入类、`script.run`、`fs.*`、`browser.task`
- [ ] 两处 ekko-agent 改动 + 重新构建
- [ ] 选择器完整交互（分组、状态、离线禁选、改名、活跃时间、改派）
- **验收**：①「抓网页表格→生成 xlsx→存桌面」跑通 ②关掉会话审批后同类任务不弹卡 ③打开审批后每个动作都弹卡并能拒绝

### P3 统一终端（含 Box + 服务器）
- [ ] `mcp_client.py` 接入 Box，出现在选择器「云电脑」组
- [ ] `server_shell.py` 接入服务器，可行 L1/L2/L3 全部动作（含改配置）
- **验收**：①同一句「看下 wb-stack 状态」切到服务器终端执行成功 ②「重启工作台」执行成功并在 40s 内恢复 ③切到 Box 执行截屏成功

### P4 扩展
- [ ] Windows 适配层 + `.exe`
- [ ] 安卓 ADB 适配层
- [ ] 微信（先评估 iLink gateway 覆盖度）

---

## 十、风险与开放问题

| 风险 | 应对 |
|---|---|
| TCC 授权因重构建失效 | 固定 bundle id + ad-hoc 签名 |
| PyInstaller 打包 Playwright 缺文件 | `--collect-all playwright` + 打包后冒烟测试 |
| Chrome 被关/更新路径变 | 探测 Chrome / Edge / Chromium 回退 |
| 每步截图 token 贵 | v1.5 `wait_for` 变化检测 + 降分辨率裁剪 |
| 提示注入（审批关闭时） | 已在上文提示，建议敏感任务开审批 |
| 服务器终端全权 | 靠审批 + systemd 自动拉起兜底 |

**开放问题**
1. ~~Box 的 MCP 名字/地址？~~ **已解决（2026-11-15）**：不在 `hermes-home/config.yaml`，在 `studio/.ekko/config/config.json` 的 `mcpServers.box`，stdio 指向 `EKKO自维/bin/box_mcp_bridge.py`（OAuth 转发 `https://mcp.box.simular.ai/mcp`，token 在 `hermes-home/mcp-tokens/box.json` 自动续期），37 个工具。
2. 服务器终端要不要也开 `shell.exec` 到 Mac？（默认关）

---

## 十一、明确不做

- 不做浏览器插件（沙箱碰不到微信与文件系统）
- 不做 iPhone 操控
- 不把 AI 放进 `.app`
- 不做无人值守的批量群发
- 不让云电脑成为默认执行位置
- 不在生产服务器上跑前端构建
---

## 十二、按会话择终端 —— 技术落点（2026-11-15 源码验证）

**结论：不需要在前端注入，也不需要反向代理；后端改一处三元表达式即可。但前端必须加选择器 UI，因为 Ekko 前端从不传工具集。**

### 验证链（源码实证）

| # | 事实 | 位置 |
|---|---|---|
| 1 | run 请求走 **socket.io**，不是 HTTP POST | `packages/server/src/modules/studio/sockets/chat-run.ts:2043` |
| 2 | socket 层算好工具集后以 `resolved_mcp_servers` 传给 runner，该字段**优先级最高**，且 `{}` 也是有效值（`??` 只挡 null/undefined） | `handle-ekko-agent-run.ts:535` |
| 3 | 已有同型样板：person 会话被强制 `resolved_mcp_servers = {}`（等于清空全部工具） | `sockets/chat-run.ts:1877` `isPersonSession(...) ? {} : ...` |
| 4 | `resolveEkkoMcpServers(profile, provided)` = **configured ∪ provided**，只能加/覆盖、**不能删** → 靠请求体做减法不可行 | `packages/server/src/modules/ekko/services/mcp.ts:284` |
| 5 | `leaseEkkoMcpServers` 只对 `ekko-studio-(api\|browser\|devices\|use)` 四个 managed 名签发 run token，自定义 server（box / hand）不受影响 | `chat-run/ekko-mcp-lease.ts` |
| 6 | 前端 `ChatInput.vue` / `ChatPanel.vue` **从不传** `mcpServers` | `packages/client/src/components/hermes/chat/` |
| 7 | `TerminalPanel.vue` 是 xterm 连服务器本机，单目标、无「在哪执行」概念，不能当选择器复用 | 同上 |

### 落地改动（全在 Ekko 源码，需记 `EKKO_PATCHES.md`）

**后端（2 处）**
1. `sockets/chat-run.ts:1877` 的三元表达式加终端分支，照 `isPersonSession` 样板：读 `session → terminal` 绑定，绑定为 `mac` 时把 `box` 从 map 里剔除、绑定为 `box` 时剔除 `hand`、绑定为 `server` 时两者都剔除。**在这里做减法，而不是改 merge 语义。**
2. 新增绑定读写 + 终端列表接口（含 online/offline），终端状态来自 `hand_hub`。

**前端（2 处）**
3. `ChatInput.vue` 输入框下方加「当前位置」选择器（服务器 / 我的设备 / 云电脑 分组，彩色状态点，离线置灰）。
4. `ChatPanel.vue` 发 run 前落绑定（PATCH），切终端时插一条系统提示。

**配置（1 处）**
5. `studio/.ekko/config/config.json` 的 `mcpServers` 加 `hand`，与 `box` 平级，同为自定义 stdio。

### 过渡路径（P1 先行，不改代码也能验）

先在 config.json 加 `hand` server（与 box 并存），靠 instructions 引导模型「用户说我的电脑就用 hand，说云电脑就用 box」。能立刻跑通「说截个屏 → 会话里出现屏幕」。选择器与工具收窄放到 P2，等 hand 端能力真跑起来再补——否则会为一个还没验证的身体先做 UI。

### 仍未变的判断

- box 是 Simular 云主机，`shell` 跑在人家云上；EkkoHand 要接的是**你的 M2**，两者互补不替代。
- 换终端 = 换 backend，不换工具名（镜像 box 命名）。

---

## 十三、P1 实现状态（2026-11-15）

**已跑通**：说「用 hand 截一张我这台电脑的屏幕」→ 模型调 `list_devices` + `screenshot` → 真实画面进上下文（模型准确描述出 Trash/File System/Home 与右上角时钟）。

代码在 `工作台项目/hand/`，三文件零第三方依赖：

| 文件 | 行数级 | 要点 |
|---|---|---|
| `hub.py` | ~330 | 配对码 / 令牌只存 sha256 / 长轮询 / 结果回收 / 审计 jsonl / 指纹复用 / 离线不改派 / 取走未送达则回队 |
| `mcp_server.py` | ~200 | 手写 stdio JSON-RPC，工具 `list_devices` + `screenshot`，返回 MCP image content |
| `agent.py` | ~250 | 配对、长轮询、截图（mac `screencapture`+`sips`；Linux Pillow）、缩放、退避重连、`--selftest` |

实测数据：`/rpc screenshot` 0.32s 返回 512×320 / 72KB；Ekko「Settings → MCP」显示
`hand / stdio / Custom / Connected / 2/2 tools`；config 改动**无需重启**（每次 run 现读）。

### 与设计稿的偏差（有意为之）

- **传输用长轮询，不是 WSS**。理由：设备端要开箱即跑，Mac 上不装任何包；代价是
  交接延迟 0–25s，对截屏无所谓。切换成 WSS 只影响 `agent.py` 的传输层。
- **工具名镜像 box**（`screenshot` 而非 `hand.screen.capture`），换终端只换 backend。

### P1 暴露的新问题（按优先级）

1. **图片不给用户看**：截图进了模型上下文，聊天界面只有工具卡片，没有缩略图。
   要让 `ToolRunCard.vue` 渲染 MCP `image` content。这是「会话里出现屏幕」的
   最后一段路，必须补。
2. **公网入口缺失**：设备现在只能连 `127.0.0.1`。真机要连服务器，需要一个
   `https/wss` 入口（生产 nginx 加 location，或独立端口 + 安全组）。这动的是生产
   面，单独决定。
3. hub 未纳入守护（手工 setsid），容器重启即失联。
4. `hub.py` 的「回队修复」未生效——重启被系统护栏拦（`kill` 判 HIGH），旧进程仍在 8770。

---

## 十四、截图如何真正显示到会话里（P1 补丁的实测结论）

### 根因链（三层，缺一层都白改）

1. **存库就丢了**：`repositories/message-content.ts` 的
   `normalizeMessageContentForStorage` 把所有 `data:image/...;base64` 改写成
   `[screenshot]`（防 base64 撑爆库）。所以 MCP 返回的 image content **进不了库**，
   前端拿到的 tool 消息只有 `容器虚拟桌面 的屏幕 1280×800 [Image: image/png]`。
   → 改前端渲染是白费，必须让图片以「文件 + 路径」形式存在。
2. **前端只认 `/` 开头的路径**：`MarkdownRenderer.vue:156` 的 `isLocalFilePath`
   = `path.startsWith('/') && !path.startsWith('//')` 或 Windows 盘符。
   相对路径 `shots/x.png` 不改写，会被浏览器当成 `/ekko/shots/x.png` → 404。
3. **服务端只认绝对路径**：`controllers/download.ts:86`，以 `/` 开头的会走
   `resolveProfileFilePath()`，该函数对 `normalized.startsWith('/')` 直接抛
   `invalid_path`（`file-provider.ts:110`）；而绝对路径走 `validatePath()`，
   只查 `..`，**不限制根目录**。

### 结论：给绝对路径

`mcp_server.py` 截图存 `HAND_SHOTS_DIR`，返回的 markdown 写**绝对路径**：

```
![容器虚拟桌面 的屏幕 1024×640](/abs/path/hand/shots/<32位hex>.png)
```

前端把它改写成
`/ekko/api/studio/files/download?path=<URL编码的绝对路径>&profile=default&token=…`
→ `validatePath` 通过 → 直接读盘返回 PNG。实测 200×125 缩略图正常出图。

### 附带事实

- `isInUploadDir(path)` 走本地 provider，其余走 profile 的 file provider；
  预览环境两者都是本机，无差别。
- 下载 URL 的 token 是 `iat+600s`，由前端渲染时现签，页面停留不影响加载。
- 工作台侧的 `/shots/<32hex>.png` 路由（`server.py:80`）作为**兜底**保留：
  需要登录态、正则限死文件名防穿越；Ekko 原生路径不通时可切回。
- 清理：`HAND_SHOTS_KEEP`（默认 200 张），每次成功落盘后按 mtime 剪枝。

### 未验证项（诚实记录）

模型侧（`deepseek-v4.1-flash-1017` 走平台）当时连续两次请求 4–8 分钟无返回，
所以**「模型自动调用 hand → 回复里贴出图片」这一环没能实测**。
已验证到的是：工具输出正确、绝对路径可在会话中渲染出图（手工投递同一段 markdown）。
剩下的不确定性只在「模型是否照做贴那行 markdown」，属提示词引导，不是代码路径。

---

## v1.2 接入方式修正（2026-11-15）

### 关键发现：Ekko 的 MCP server 列表是硬编码的

`ekko-studio/dist/server/index.js` 里写死：

```js
nO = [{name:"ekko-studio-api",toolset:"api"},
      {name:"ekko-studio-browser",toolset:"browser"},
      {name:"ekko-studio-use",toolset:"use"},
      {name:"ekko-studio-interaction",toolset:"plan"}]
// + workbench-control，仅当 env WORKBENCH_CONTROL_SRC 存在
```

- `HERMES_WEB_UI_MCP_TOOLSETS` 只做 **filter**（`t.filter(...)`），不能新增 server
- 往 `.ekko/config/config.json` 加 hand、或手工写进 `hermes-home/config.yaml`，
  Ekko 启动时只会保留「白名单内 or 带 `HERMES_WEB_UI_MANAGED_MCP` 标记」的块，
  **不会新增**白名单外的 server —— 实测两次都被丢弃
- 结论：**不要在 Ekko 侧注册自定义 MCP server**，会白折腾

### 采用方案：挂进工作台能力中枢，零 Ekko 改动

`workbench-control` MCP 实际是能力代理（`control/mcp_server.py`）：
每次 `tools/list` 都读 `GET /api/control/manifest`，把每个 capability
按 `name.replace(".", "__")` 映射成工具，调用走 `POST /api/control/invoke`。

| 文件 | 改动 |
|---|---|
| `personal-workbench/control/manifest.py` | CAPABILITIES 加 `hand.list_devices`、`hand.screenshot`（T0 / workbench:read） |
| `personal-workbench/control/handlers.py` | 加 `hand_list_devices`、`hand_screenshot` + HANDLERS 注册 |

模型侧看到的工具名：
`mcp__workbench_control__hand__list_devices` / `mcp__workbench_control__hand__screenshot`

注意：MCP 子进程在**启动时**拉一次 tools/list，改完 manifest 必须重启 Ekko 才可见。

### 截图落盘与保留策略

- 目录：`工作台项目/hand/shots`
  （handlers.py 在 `.../source/personal-workbench/control/`，需**四级 `..`**）
- 保留：**超过 72 小时删除** + 兜底**最近 200 张**
  - handlers.py 内联实现（`time.time() - 72 * 3600`）
  - `hand/mcp_server.py` 同名逻辑用 `SHOTS_TTL_HOURS`（env `HAND_SHOTS_TTL_HOURS`）
- 实测：80h 旧图全删、40h 保留；213 张压到 200 张

### hub / agent 守护

`preview-start.sh` 新增第 3 块：

- hub 存活用 `/health` 判断（hub 没有 `/` 路由，用 `port_up` 会误判 → 重复启动 → `Address already in use`）
- agent 用 `pgrep -f "[h]and/agent.py --state /root/.ekkohand"` 判断
- 设备凭据 `/root/.ekkohand/device.json` 容器重建会丢，脚本只提示、不自动配对
