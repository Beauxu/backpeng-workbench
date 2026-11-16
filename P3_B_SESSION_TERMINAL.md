# P3-B 会话终端记忆（服务端"上次用哪台"）

日期：2026-11-16
状态：代码完成、单元测试通过、生产已同步并健康检查通过

---

## 1. 问题

前端把「执行终端」（server / hand / box）存在浏览器 localStorage，每轮 run 才通过
`data.terminal` 带给服务端。一旦某次 run 没带：

- 后台继续（background continuation）、旧页面（缓存的前端）、另一个客户端、别的浏览器；
- `scopeMcpServersByTerminal(servers, undefined)` 直接 `return servers`；

模型就会同时看到三套执行工具（服务器终端 / 本机 hand / 云电脑 box），于是出现
「用户选了云电脑，结果截的是 Mac 屏」这类打错目标的问题。

## 2. 方案（B：服务端记"最近一次"）

规则只有三条：

| 本轮 run | 服务端行为 |
|---|---|
| 带了 `terminal` | 立刻用它，并**覆盖**该会话的记录（切换即时生效，绝不粘旧值） |
| 没带，但有记录 | 用上次记录（含 hand 的 device_id） |
| 没带，也从没选过 | 保守取 `server`：宁可少给工具，也不全放 |

另外，前端**切换终端那一刻**就 `POST /api/studio/sessions/:id/terminal` 落库，
所以「及时覆盖」不依赖下一轮 run 是否带参数。

记忆只对工作台自己的直聊会话生效；`person` 会话、`workflow`、`group_chat` 保持
原行为（传了值照旧生效，没传就不收窄、不注入指令）。

## 3. 改动文件

服务端（源码 `packages/server/src/modules/studio/`）：

- 新增 `repositories/session-terminal-store.ts`
  - 表 `session_terminal_bindings(session_id PK, profile, terminal, device_id, updated_at)`
  - `resolveSessionTerminal()`：上面三条规则
  - 写入即 upsert；非 hand 清空 device_id；每 200 次写按最近使用裁剪到 5000 行
- `sockets/chat-run.ts`：工具收窄、`WORKBENCH_HAND_SCOPE` 注入、终端系统指令三处
  统一改用「生效终端」；顺手把提示词里过时的 `hand.*` / `workbench_control_*`
  改成实际的 `hand__*` / `server__*`
- `controllers/sessions.ts`：新增 `setTerminal`；删除/批量删除会话时清记录
- `routes/sessions.ts`：`POST /api/studio/sessions/:id/terminal`
  （body `{ terminal, deviceId? }`，非法值 400）

前端（`packages/client/src/`）：

- `api/studio/sessions.ts`：`setSessionTerminalBinding()`
- `stores/hermes/chat.ts`：`setSessionTerminal()` 内 fire-and-forget 上报服务端，
  失败不影响本地切换

测试：

- `tests/server/session-terminal-store.test.ts`（6 例全过）

## 4. 验证

预览（18782，同一会话、三次 run 全部不带 terminal）：

| 记录 | 模型可见 |
|---|---|
| `box` | 无 `server__*` |
| `server` | `server__info`、`server__exec` |
| 无记录（模拟从未选过） | `server__info`、`server__exec` |

生产（41389）：

- `dist/server/index.js` md5 `113eaa02af5508d2067e7353dd96c7fa`（13,484,937 B）
- `dist/client` 604 文件 58M，与本地构建清单 md5 逐条一致（diff 0 行）
- `POST /ekko/api/studio/sessions/x/terminal` → 401（路由存在、鉴权拒绝，不是 404）
- 工作台 41389 = 200，`/ekko/` = 401（需登录），公网 https://work.backpeng.com = 200
- `wb-stack` active，`NRestarts=0`

## 5. 备份与回滚

备份目录：`/srv/workbench/backups/ekko-client-20261116T2226Z/`（604 文件 58M）
单文件：`/srv/workbench/backups/ekko-server-index-20261116T2226Z.js`

回滚：

```sh
cp -a /srv/workbench/backups/ekko-client-20261116T2226Z/. /srv/workbench/ekko-studio/dist/client/
cp -f /srv/workbench/backups/ekko-server-index-20261116T2226Z.js /srv/workbench/ekko-studio/dist/server/index.js
systemctl restart wb-stack
```

## 6. 已知缺口

- 预览 `config.json` 没有独立的 `hand` MCP server（能力中枢已永久过滤 `hand.*`），
  所以预览里选「我的电脑」时 hand 工具为空；生产有 `hand` server，不受影响。
- 生产 `config.yaml` 里 11-05 装的 `rea` / `x64dbg` / `blitzstrike` 仍未处理。
