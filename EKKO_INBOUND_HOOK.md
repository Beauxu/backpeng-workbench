# Ekko 入口（Inbound Hook）设计

状态：预览已实现并端到端验证（2026-11-16）；**生产未同步**。
位置：设置 → Webhooks 页，出口（推送）配置表下方新增「入口 · 外部事件 → 会话」区块。

## 定位

出口把会话里发生的事推出去；入口把外部系统发生的事灌进指定会话，跑一轮后再按正常流程产出。
两者共用同一页面，是同一组配置的两半。

## 接口契约

公开端点（不需要登录，令牌即凭据）：

```
POST /hooks/:token
Content-Type: application/json
{ "kind": "email.received", "source": "mailbox-a", "event_id": "唯一ID", "text": "事件正文" }
```

- `kind` 缺省用入口配置的 default_kind；只接受 `[a-z0-9][a-z0-9._-]{0,63}`
- `source`、`event_id` 可选，长度上限 120 / 200
- `text` 必填（也接受 `message` / `content`），上限 8000 字符；纯文本 body 也支持
- 成功：`202 {"ok":true,"accepted":true,"event_id":"<审计ID>"}`
- 幂等：同 `event_id` 重复投递 → `200 {"ok":true,"duplicate":true}`
- 限流：超过 `rate_limit_per_min` → `429`
- 令牌错/停用 → `401` / `403`

管理接口（super_admin）：`GET/POST/PATCH/DELETE /api/studio/hooks/endpoints`、
`POST /api/studio/hooks/endpoints/:id/rotate`、`GET /api/studio/hooks/events`。

## 行为

1. 入口绑定一个已存在的会话（创建时校验）。
2. prompt 模板占位符：`{{kind}} {{source}} {{event_id}} {{text}} {{hook}}`；
   留空用默认 `[外部事件] kind=… source=… event_id=…` + 正文。
3. 同一 `session_id` 的投递**串行**排队（`sessionRunQueues`）。并发 run 会被 Ekko 排队，
   排队 run 的完成事件不回原 socket，状态会永远停在 accepted —— 串行是必需的。
4. 后台用 `findFirstUser()` + `issueUserJwt()` 签 30 天用户票，经本地 chat-run socket
   起 run（`services/chat-run/socket-run.ts`），不经过 HTTP 上下文。
5. 审计表 `chat_hook_events`：accepted → completed / failed / requires_action（审批或追问），
   带 run_id 与错误原因。
6. 轮换令牌立即让旧令牌失效；删除入口连带删除其投递记录。

## 安全

- 令牌 `hook_<48 hex>`，库里只存 sha256，明文仅在创建/轮换时返回一次。
- 公开路由：Ekko 侧 `/hooks/:token`；经工作台反代时 `ekko_proxy.py` 的
  `_is_public_hook_path()` 放行 `POST /ekko/hooks/<token>`，跳过工作台 SSO 与 Origin 校验，
  仍保留 IP 黑名单。其余 /ekko 路径照旧要登录。
- 不做裸 API 透传：外部只能投「一段文本」，不能指定工具、模型或参数。

## 文件

新增：
- `packages/server/src/modules/studio/repositories/chat-hook-store.ts`
- `packages/server/src/modules/studio/public/chat-hooks.ts`
- `packages/server/src/modules/studio/services/chat-run/socket-run.ts`
- `packages/server/src/modules/studio/controllers/chat-hooks.ts`
- `packages/server/src/modules/studio/routes/chat-hooks.ts`
- `packages/client/src/api/studio/chat-hooks.ts`
- `packages/client/src/components/hermes/settings/ChatHookSettings.vue`

修改：
- `infrastructure/database/schemas.ts`（chat_hook_endpoints / chat_hook_events）
- `bootstrap/routes.ts`（挂载公开 + 受保护路由）
- `components/hermes/settings/WebhookSettings.vue`（引入入站组件）
- `sockets/chat-run.ts`（顺带修 `scopeWorkbenchHandTools` 的 TS 类型）
- `personal-workbench/ekko_proxy.py`（公共 hook 路径放行）

## 已验证（预览 18782 + 工作台 8090）

- 建入口返回 token / url / curl 示例；列表只回前缀
- 投递 202、同 event_id 重投 duplicate、无 event_id 可重复投、错令牌 401
- 同一会话并发两条 → 串行执行，两条都 completed 且带回 run_id（会话里可见问答）
- 经工作台反代匿名 `POST http://127.0.0.1:8090/ekko/hooks/<token>` → 202（未登录）
- 前端 bundle 含「入口 · 外部事件 → 会话」区块；`tsc --noEmit` 无新增错误

## 生产同步清单（需用户授权）

1. 备份：`dist/client`、`dist/server`、`personal-workbench/ekko_proxy.py`
2. 增量替换：Ekko `dist/client`（整目录）、`dist/server/index.js`、
   `personal-workbench/ekko_proxy.py`
3. 环境变量 `HOOK_PUBLIC_BASE_URL=https://work.backpeng.com/ekko`（否则创建入口返回内网地址）
4. 重启 Ekko 与 wb-stack；确认 `chat_hook_endpoints` / `chat_hook_events` 自动建表
5. 健康检查：工作台 200、Ekko 200、`GET /api/studio/hooks/endpoints` 需登录
6. 回滚：恢复上述备份目录/文件并重启

注意：生产 nginx 若对 `/ekko/hooks/*` 有额外规则需一并确认；工作台反代已能处理。
