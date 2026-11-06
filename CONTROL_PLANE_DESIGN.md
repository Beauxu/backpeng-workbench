# Ekko ↔ 工作台：能力中枢（Control Plane）设计

> 目标：Ekko 不再是"嵌在工作台里的网页"，而是工作台的**执行器官**——它看得见身体状态、能动手做事、做完能记账和回滚。
> 状态：设计稿（未实施）。作者：Kite，2026-11-06。

---

## 0. 先把"灵魂接触"拆成可施工的三件事

"身体 + 脑子"这个比喻如果只停在形态上，最后做出来就是一个更大的 iframe。真正要打通的是三条通路：

| 通路 | 身体类比 | 缺了会怎样 | 本设计对应 |
|---|---|---|---|
| **感知**（body → brain） | 本体感觉：我现在什么姿势、看到什么 | AI 只能猜用户在干嘛，答非所问 | 上下文注入 + 事件流 |
| **执行**（brain → body） | 运动神经：抬手、走路 | 只能"告诉用户怎么做"，不能"替用户做" | 能力网关（Capability Gateway） |
| **记忆**（body ↔ brain 长期） | 小脑记忆：学会的动作不再想 | 每次都要重新认识这个工作台 | 身体模型写入共享认知 |

三条都通，才叫"灵魂接触"。只做第二条，是"给 AI 一套管理员 API"；只做第一条，是"AI 能看见你在干什么"；三条一起，才是器官级的融合。

---

## 1. 现状盘点（事实，非推测）

### 工作台侧（body）
- `personal-workbench/server.py`：2895 行 Python HTTP 单体，自建路由（`do_GET`/`do_POST` + `path ==`/`startswith`），静态前端在 `static/`。
- 数据：SQLite，16 张业务表——`users / tasks / notifications / push_subscriptions / toolbox_items / toolbox_devices / toolbox_recipients / identities / learner_* / ai_config / app_settings / hermes_contexts`。
- 认证：`wb_session` cookie + Origin 校验 + `trusted_auth.py`（设备配对）+ 管理员角色门（部分接口 `role != admin` 直接 403）。
- 对外已有：OpenList 网关、`/ekko/` 反向代理（`ekko_proxy.py`）、SSO 令牌签发（`ekko_sso.py`，600s JWT，workbench → Ekko 方向）。

### Ekko 侧（brain）
- `studio-autoinject.ts`：把 4 个托管 MCP server 注入 Hermes 配置，按 toolset 白名单选择——`api / browser / use / plan`。**这是现成的插槽，加一个 toolset 几乎零成本。**
- 会话级审批开关（`EkkoToolApprovalService`，本次已发布到生产）：敏感工具调用可自动批准或弹窗。
- `chat_webhook_endpoints` 表：已支持 inbound webhook 触发会话（事件驱动的大脑入口）。
- `hermes_mcp_server.py`（workbench 内，pilot）：已有的 MCP 脚手架，**只吐合成 fixture、不碰真实库**——说明"用 MCP 挂工作台能力"这条路已经被人趟过一遍，只是故意没接真数据。

### 结论
地基够用：**执行通道走 MCP 插槽，感知通道走 HTTP 回调，记忆通道走已有共享认知**。不需要新框架、不需要新常驻大服务。

---

## 2. 为什么"把工作台 API 全量开放给 AI"是错的

直觉方案是：给 Ekko 一个管理员 token + 一张 API 文档，让它随便调。我明确反对，理由四条：

1. **能力爆炸**：60+ 端点直接进模型上下文，选择成本高、误选概率大，而且每次改 API 都要重训提示词。
2. **不可逆**：`DELETE /api/tasks/{id}` 一次调用就没了。模型幻觉一次，用户丢数据。
3. **无账可查**：出问题没法回答"这条任务是谁删的、哪个会话、参数是什么"。
4. **凭据进上下文**：token 一旦被塞进 prompt，它就会出现在日志、聊天记录、甚至被诱导转述。

正确的形状是**意图级能力**：不是 `POST /api/tasks`，而是 `create_task(title, due, tags)`；每个能力有界、有 schema、有分级、有回执。

---

## 3. 推荐架构：能力中枢（三层 + 一条反向通道）

```
Ekko Agent (Hermes runtime)
   │  MCP stdio (tools: workbench_*)
   ▼
workbench-control MCP server  ←── 只读 token 文件，模型永远看不到凭据
   │  loopback HTTP
   ▼
┌─────────────── 工作台：control 模块 ───────────────┐
│  Manifest（能力清单，唯一真相）                      │
│  Policy（T0-T3 分级 + 作用域 + 限流）                │
│  Handlers（意图级实现，落到 16 张表 + 文件系统）      │
│  Audit（回执 + diff + undo token）                  │
└───────────────┬──────────────────────────────────┘
                │ 事件（SSE / webhook）
                ▼
        Ekko chat_webhook / 会话唤醒（感知通道）
```

### 3.1 Manifest：能力清单是唯一真相
一份 `control/capabilities.yaml`（或 py dict），声明：`name / tier / params schema / returns / undoable / requires_scopes`。
由它**生成**：MCP tool 定义、参数校验、前端"AI 动作"文案、审计字段、文档。改能力只改这一处，避免三处漂移。

### 3.2 Policy：四级分档
| 级别 | 含义 | 批准方式 |
|---|---|---|
| **T0 读** | 读状态、读文件、搜索 | 免批准 |
| **T1 可逆写** | 建任务、改布局、切主题、发通知、移动文件 | 会话自动批准可放行，但必须带 undo |
| **T2 破坏性** | 删任务/文件、覆盖内容、对外发送（邮件/webhook）、调用付费模型 | **两段式**：先 `dry_run` 拿 diff 回执，再 `commit` 带 receipt；会话"自动批准"对 T2 **无效** |
| **T3 禁区** | 凭据、备份目录、生产机、shell、删除审计 | 不给工具，模型无从调用 |

这条很重要：我们刚上线的"按会话自动批准"是能力放大器，必须显式把它挡在 T2 之外，否则一次授权 = 长期免确认删除权。

### 3.3 执行：双出口，一份实现
- **MCP 出口**：`workbench-control`（Python stdio，仿 `hermes_mcp_server.py` 的 `_tracked` 记账模式）。
- **HTTP 出口**：`POST /api/control/invoke`，给前端、cron、其他 bot、将来的移动端用。

两个出口都只是传参 → 同一个 handler，不写第二份逻辑。

### 3.4 感知：反向通道才是"灵魂"
- **前端上报 presence**：当前视图、选中对象、打开的文件、最近动作（节流 2s 一次，只进内存 + 最近 50 条）。
- **`get_user_context()` 能力**：Agent 每轮开局可拿一段 ≤500 token 的"用户此刻在干嘛"。
- **事件流**：`task.created`、`file.saved`、`notification.opened`、`user.idle_10m` → 走 Ekko 已有 webhook 入口唤醒会话（"你昨天说等他上传完就整理，现在文件到了"）。
- 感知要**可关**：用户一个开关断掉，AI 立刻失明，这是隐私底线。

### 3.5 记忆：身体模型
把工作台的稳定事实写进共享认知：模块清单、常用目录、用户习惯（几点用、爱用什么视图）、禁忌（别动 X 目录）。写入托管区块，不覆盖用户记忆。

### 3.6 身份与凭据
- 两个 actor：`user`（人）与 `agent:<ekko_session_id>`（AI 代理）。审计必须能区分。
- Token：由 **Ekko 服务端**签发（agent 拿不到密钥），绑定 `user_id + ekko_session_id + scopes + 10min TTL`；MCP server 进程持文件、模型只见能力名。
- 撤销：撤销一个会话 = 该会话的 token 全失效，审计保留。

---

## 4. 能力清单（首版 22 个，够用且可控）

| 域 | 能力 | 级别 |
|---|---|---|
| 感知 | `get_user_context` `list_modules` `get_settings` `list_layouts` `get_layout` | T0 |
| 任务 | `list_tasks` `get_task` `create_task` `update_task` `complete_task` `delete_task` | T0/T1/T1/T1/T1/**T2** |
| 文件 | `list_files` `read_file` `search_files` `write_file` `move_file` `delete_file` | T0/T0/T0/**T2**/T1/**T2** |
| 界面 | `set_theme` `apply_layout` `open_view` `notify_user` | T1 |
| 存储 | `openlist_list` `openlist_upload` `openlist_share` | T0/T1/T1 |
| 记忆 | `remember_fact` `append_note` | T1 |

刻意**不做**：`execute_shell`、`read_credentials`、`deploy_production`、`delete_backup`。

---

## 5. 路线（每阶段都有可验收产出，不是"再研究研究"）

| 阶段 | 内容 | 产出 | 估时 |
|---|---|---|---|
| **P0** | 能力清单定稿（manifest）+ 分级表评审 | `control/capabilities.yaml`，你签字 | 0.5 天 |
| **P1** | workbench 内 `control` 模块：manifest→schema 校验、T0/T1 handler、审计表、回执、undo | `/api/control/manifest`、`/api/control/invoke`、`control_audit` 表 | 2–3 天 |
| **P2** | MCP server `workbench-control` + Ekko 侧注册 `toolset: workbench` | 预览环境里对 AI 说"帮我把今天的三条任务建好"能真建成 | 1–2 天 |
| **P3** | T2 两段式（dry_run/commit）+ 快照回滚 + 前端"AI 动作时间线" | 删除类操作先出 diff 再落库，可一键撤销 | 2 天 |
| **P4** | 感知通道：presence + 事件 → webhook 唤醒 | AI 能在用户不该被打扰时沉默、在该出现时出现 | 2 天 |
| **P5** | 身体模型入共享认知 + 限流/熔断 | 跨会话"记得这个身体" | 1 天 |

总计约 **9–11 个工作日**，P1+P2 做完就是可用形态（约 4 天）。

---

## 6. 备选方案对比（为什么不是它们）

| 方案 | 优点 | 致命短板 | 结论 |
|---|---|---|---|
| 裸 API 透传（一次给全） | 一天能通 | 不可逆、无审计、上下文爆炸、凭据进 prompt | ✗ |
| 纯 MCP（不做能力层） | 最省事 | 工具就是 HTTP 镜像，等于把坑换个包装；无 policy/undo | 半对，本设计里 MCP 只是出口 |
| 全部做成 Ekko 原生插件（TS 进程内） | 延迟低、UI 一体化强 | 工作台是 Python + SQLite，跨进程仍要 HTTP；耦合 API 版本 | 只在需要"富交互卡片"的少数能力上用 |
| **能力网关 + MCP 出口（本设计）** | 有界、可审计、可回滚、可分级、模型只见意图 | 要先写一层 schema/policy（约 1 天） | ✓ |

---

## 7. 风险与对策

| 风险 | 对策 |
|---|---|
| 模型误调 T2 删数据 | 两段式回执 + 会话自动批准对 T2 无效 + 软删除 7 天 |
| 能力膨胀导致上下文变胖 | manifest 分组，首轮只暴露 ≤12 个高频工具，其余按需 `load_toolset` |
| 工作台 HTTP 单体被 AI 高频调用拖慢 | 限流（每会话 60 次/分）+ 只读缓存 |
| 审计表无限增长 | 90 天滚动 + 按月归档 |
| 感知被当成监控 | 默认只保留最近 50 条、纯内存、用户开关可关、不上传 |

---

## 8. 演进：工作台是半成品，能力必须跟着长

默认状态下这套东西**会漂移**——工作台先有功能、AI 永远落后半拍，三个月后能力清单和真实接口对不上。防漂移不靠自觉，靠三个装置。

### 8.1 装置一：能力即路由注解（降低"顺手同步"的成本）
```python
@capability(tier="T1", scopes=["tasks:write"], undoable=True,
            summary="建任务", when="用户要求新增待办时", when_not="只是询问任务列表")
def create_task(user, title, due=None, tags=None): ...
```
新增功能时，写 handler 的人顺手加一行装饰器就注册进 manifest。装饰器内部完成：schema 生成、审计字段、MCP 工具描述、前端文案数据。**不写装饰器 = 不暴露**，默认安全。

### 8.2 装置二：覆盖率契约（这是真正的防腐层）
CI 里加一个测试：扫描 `server.py` + `modules/**` 的所有**变更型**路由（POST/PUT/DELETE），每个路径必须满足其一：
- 已映射到某个 capability，或
- 出现在 `control/internal_endpoints.yaml` 白名单（写明理由）。

否则测试失败。这样"新加了一个接口但 AI 不知道"从**可能发生**变成**提交不了**。这是回答"能不能及时跟上"的唯一可靠答案——机制本身不会自动跟上，是这条测试强制它跟上。

### 8.3 装置三：运行时发现，而不是把工具全塞进 prompt
- manifest 带 `version` + `manifest_hash`；bridge 每次 `tools/list` 时现读，不做静态快照。
- 首轮只暴露 ≤12 个高频工具 + 一个 `search_capabilities(query)` + `describe_capability(name)`。能力长到 60 个也不炸上下文。
- `manifest_hash` 变化时，Ekko 在会话开头用一行提示"工作台新增 3 个动作：…"（≤80 token），并把摘要写进共享认知。**这解决的是"掌握"，不只是"能调"**。
- 每个能力的 `summary/when/when_not` 是写给模型的文档，不是给人看的 README；同时由它生成人读版 `docs/capabilities.md` 给工作台开发者看，两边同一源。

### 8.4 生效时延（实测口径）
| 变更类型 | 需要重启什么 | Ekko 何时看到 |
|---|---|---|
| 新增/修改一个 capability | 工作台（`wb-stack` ~15s） | 下一次 agent 运行（MCP `tools/list` 重新拉取） |
| 新增一个 MCP server | 工作台 + Ekko（`injectBundledMcpServer()` 只在 bootstrap 执行一次，写 config.yaml） | Ekko 重启后 |
| 修改能力描述文案 | 工作台 | 下一次运行 |
| 删除/废弃能力 | 工作台 | 保留 2 个版本的别名，避免旧会话报错 |

### 8.5 版本与废弃
- capability 有 `since` / `deprecated_since`；废弃期保留同名别名转发，审计里标注。
- 审计记录 `manifest_version`，回放问题时能对上当时的工具集。
- presence/事件 schema 也带版本，前端与 Agent 各自声明兼容范围。

### 8.6 真正的风险：两套实现（不是"跟不上"）
半成品项目最容易出的不是"AI 不知道新功能"，而是**同一个功能有两份逻辑**——UI 走的路径和 AI 走的路径各写一遍，行为分叉、bug 双倍。

纪律一条：**capability 必须调用与 UI 相同的领域函数**。所以 P1 之前要先做一次小重构：把 `server.py` 里内联的业务逻辑抽到 `services/tasks.py`、`services/files.py`、`services/layouts.py`，路由与 capability 都只是薄壳。抽 5 个域大约 1 天，是这套方案能不能活过半年的分水岭。

### 8.7 分圈挂载（半成品的正确姿势）
| 圈层 | 内容 | 挂不挂 |
|---|---|---|
| **稳定内核** | tasks / files / layouts / notifications / settings / modules | 全挂，T0–T2 |
| **成长中** | learner（里程碑、计划、材料）、toolbox（跨设备）、openlist | 只挂只读 + 少量 T1，UI 定型再放开写 |
| **实验区** | 还没想清楚数据模型的模块 | 不挂，白名单里写明"UI 未定型，禁止暴露" |

半成品不等于什么都藏起来，也不等于什么都给——**给稳定的那部分，藏没定型的那部分**，并用 8.2 的测试守住这条线。

### 8.8 增量成本（决定它会不会被维护下去）
- 简单能力（一个表的一次读写 + 一个测试）：**约 30 分钟**。
- 复杂能力（跨表事务、文件系统、需要 undo 快照）：**2–4 小时**。
- 新增一个域：半天（manifest 分组 + 4–6 个能力 + 契约测试）。

成本低于此，才会被持续维护；高于此，三个月后一定荒废。

## 9. 与既有系统的一致性

- 复用 `trusted_auth.py` 的 HMAC 体系与 `ekko_sso.py` 的短 TTL 令牌思路，不引入新密码学。
- 复用 `studio-autoinject.ts` 的 `MANAGED_SERVERS` 插槽，新增 `{ name: 'workbench-control', toolset: 'workbench' }`。
- 复用 `chat_webhook_endpoints` 做事件唤醒，不新建消息总线。
- 复用本次上线的会话审批开关作为 T1 的默认策略，T2 例外。
- 生产 2 核机：control 模块是**同一进程内的路由**，MCP server 只是 stdio 短生命周期进程，不新增常驻内存大户。