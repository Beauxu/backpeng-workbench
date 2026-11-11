# Ekko 会话桥接方案（工作台 ⇄ Ekko 专用会话）

> 目标：工作台可以为任何用途创建/复用**专用 Ekko 会话**——全局琐事、单个身份、某个模块——
> 发消息、拿回复、能跳回 Ekko 里继续聊。本文档是设计，先评审再动手。

## 0. 关键代码证据（已核实）

| 发现 | 位置 |
|---|---|
| Ekko 服务端有**同步问答端点** `POST /api/studio/chat-run/runs`：收 `{input, session_id?, source, timeout_ms}`，返回 `{ok, output, session_id, run_id}`；不带 session_id 会自动建新会话并返回 id —— **「建会话」不需要单独 API** | `ekko-studio/packages/server/src/modules/studio/controllers/chat-run.ts:206` |
| 工作台侧已有 `issue_workbench_token()`，可签发 10 分钟 Studio JWT，服务端调 Ekko API 无新鉴权成本（AI 面板每天就在走这条路） | `personal-workbench/ekko_sso.py:238` |
| Ekko 后端端口 18782，工作台本机直连即可（不经 nginx） | `ekko_proxy.py:20` |
| 工作台已有「能力中枢」MCP 出口，Ekko agent 可调用工作台工具（读上下文/待办/发通知等）——专用会话可以直接用 | `control/mcp_server.py`、`ekko/services/mcp.ts` |
| Ekko 会话不挂 URL（`#/hermes/chat` 无会话参数），深链需客户端小改（二期） | `ekko-studio/packages/client/src/router/index.ts:38` |

## 1. 总体结构

```
工作台模块/页面 ──► POST /api/ekko/chat ──► services/ekko_chat.py（桥）
                                                │  查注册表 → 有 session_id 复用 / 没有先建
                                                ▼
                                   Ekko 127.0.0.1:18782 /api/studio/chat-run/runs
                                                ▼
                                        Hermes agent（可用工作台 MCP 工具）
```

**一个用途 = 一个固定会话**，永远复用，对话有记忆。

## 2. 会话注册表（workbench.db 新表）

```sql
CREATE TABLE IF NOT EXISTS ekko_session_links (
    key TEXT PRIMARY KEY,          -- 'general' / 'identity:3' / 'module:notes'
    session_id TEXT NOT NULL,      -- Ekko 会话 id
    title TEXT NOT NULL,           -- 「工作台琐事」「学习者」「便签整理」
    identity_id INTEGER,           -- 关联身份（可空）
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
```

- 建会话时机：第一次用到时才建（惰性），不预建。
- 删除身份时连带清理（ON DELETE 手动清）。

## 3. 服务端桥：`services/ekko_chat.py`（新文件）

```python
def chat(key: str, text: str, *, identity_id: int | None = None,
         context: str = "", timeout_ms: int = 45000) -> dict:
    """返回 {reply, session_id, title}；异常抛 EkkoChatError。"""
```

流程：
1. 查注册表拿到 `session_id`（没有 → 首次调用自动建）；
2. **首次**调用时在 input 前拼接上下文块（身份名/描述/本周待办摘要 + 「这个会话专门处理…」的角色声明）；之后只发正文，会话自己有历史；
3. 调 chat-run（`source: 'api_server'`），把 `output` 返回；
4. 超时/失败返回结构化错误，绝不把内部细节外泄。

配套 HTTP 端点（workbench 已登录即可用）：

```
POST /api/ekko/chat
  body: {"key": "identity:3", "text": "…", "with_context": true}
  resp: {"ok": true, "reply": "…", "session_id": "…", "title": "学习者"}
```

## 4. 三种会话的使用姿势

| 会话 | key | 典型场景 |
|---|---|---|
| 工作台琐事 | `general` | 便签一键整理、随手问答 |
| 身份专属 | `identity:<id>` | 「和 Ekko 聊聊这个身份」、按身份拆解任务 |
| 模块专属 | `module:<id>` | 便签整理、未来的周回顾生成 |

便签的「一键整理」改走这里：key=`module:notes`，首次调用注入「你是工作台的整理助手」角色声明。这样整理这件事在 Ekko 里也有完整对话记录，能继续追问。

## 5. UI 入口

- **便签模块**：✦ 按钮 → `/api/ekko/chat`（替换掉昨天基于旧 AI 的 `/api/ai/organize`，那个端点下线）；
- **身份页**：标题栏加「问 Ekko」→ 打开 AI 页。Ekko 里会话列表能看到「学习者」这个会话，点开继续聊（一期先这样，深链到具体会话要改 Ekko 客户端，二期做）；
- **设置页**：会话清单（哪些 key 建过、标题、创建时间、重建按钮）。

## 6. 分期

- **一期**（本次评审后可做）：注册表 + 桥 + `/api/ekko/chat` + 便签整理迁移过去 + 设置页会话清单。
- **二期**：身份页「问 Ekko」入口 + 上下文注入增强（身份完整摘要）+ MCP 工具在专用会话里的默认启用。
- **三期**：主动任务（Ekko 定时给某身份生成周报、提醒）、Ekko 客户端会话深链。

## 7. 边界与风险

- chat-run 是同步等待的，agent 慢时前端要给加载态（默认 45s 超时，可调）；
- 上下文注入只在建会话第一条做，避免每轮重复烧 token；
- 会话内容属于隐私数据，只在服务端流转，不进日志；
- 旧 `/api/ai/organize`（基于已取消的工作台 AI 配置）在一期上线时移除。
