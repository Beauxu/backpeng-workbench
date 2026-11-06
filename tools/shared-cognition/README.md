# shared-cognition — Ekko / Hermes 认知互通同步器

两个 agent 是"双胞胎"：**人格独立**（各有 SOUL.md、语气、运行时、工具偏好），**认知共享**（记忆、事实、偏好摆在一张桌子上）。
这个脚本就是那张桌子 —— 一个 canonical 库加两条镜像通道。

```
Ekko memory_nodes ──┐                    ┌──> Hermes MEMORY.md（托管区块）
Hermes 消息/记忆文件 ─┼─> canonical 库 ───┤
工作台 get_body     ─┘  shared-cognition.db └──> Ekko memory_nodes（镜像行）
```

## 为什么它不是"两库合并"

- 不硬并 `state.db` 与 `ekko.db`：两边 schema、生命周期、读写者都不同，硬并会互相踩。
- canonical 是唯一真实来源（`cognition_nodes`），两侧库只作**只读源**与**镜像目标**。
- 镜像行带 `origin_json` 标记（`host: "shared-cognition"`），入境时一律跳过，否则会来回反弹成回环。

## 文件位置

| 东西 | 路径 |
|---|---|
| 本仓库源码（**唯一真源**） | `tools/shared-cognition/sync.js` |
| 生产运行位置 | `/srv/workbench/ekko-data/studio/.ekko/shared-cognition/sync.js` |
| canonical 库 | `/srv/workbench/ekko-data/studio/.ekko/shared-cognition.db` |
| 历史遗留副本 | 工作区 `.qwenpaw/shared-cognition/sync.js`（2026-11-06 前的版本，已弃用） |

> 2026-11-06 之前这个文件只存在于工作区的临时目录里，没有任何版本控制。
> 现在以本仓库为准：**改代码改这里，生产拿发布物**（生产不构建）。

## 运行

```sh
# 单次同步（生产由 systemd timer 每 2 小时拉起一次）
node --experimental-sqlite sync.js --once

# 常驻循环（本地调试用，默认 30 秒一轮）
node --experimental-sqlite sync.js

# 只预览将要写进 Hermes MEMORY.md 的结果，不落盘
node --experimental-sqlite sync.js --print-hermes-md

# 检索 canonical（中文走 trigram FTS，3 字以下靠 LIKE 兜底）
node --experimental-sqlite sync.js --search=偏好

# 维护
node --experimental-sqlite sync.js --repair           # 清掉历史回环行
node --experimental-sqlite sync.js --purge-sensitive  # 清掉含凭证的行
node --experimental-sqlite sync.js --purge-legacy     # 清掉早期按自增 id 入库的行
```

`--prune-ekko` 与 `--once` 一起用时会顺带删掉"曾镜像进 Ekko、但源已不存在"的行（只删带标记的镜像行）。

### 环境变量

| 变量 | 默认 | 说明 |
|---|---|---|
| `COGNITION_EKKO_DB` | `/srv/workbench/ekko-data/studio/.ekko/ekko.db` | Ekko 记忆库（只读） |
| `COGNITION_HERMES_STATE_DB` | `/srv/workbench/ekko-data/hermes-home/state.db` | Hermes 对话库（只读） |
| `COGNITION_HERMES_MEM_DIR` | `/srv/workbench/ekko-data/hermes-home/memories` | Hermes 记忆文件目录（写 MEMORY.md） |
| `COGNITION_DB` | `/srv/workbench/ekko-data/studio/.ekko/shared-cognition.db` | canonical 库 |
| `COGNITION_PROFILE` | `default` | 写回 Ekko 时用的 profile |
| `COGNITION_INTERVAL_SEC` | `30` | 常驻模式轮询间隔 |
| `COGNITION_WORKBENCH_URL` | `http://127.0.0.1:8090` | 工作台 HTTP 入口（只读，拉身体画像） |
| `COGNITION_WORKBENCH_TOKEN_FILE` | `/srv/workbench/data/control.token` | 工作台 control token 文件（0600） |
| `COGNITION_WORKBENCH_TOKEN` | 空 | 直接给 token（优先于文件），适合临时调试 |
| `COGNITION_WORKBENCH_TIMEOUT_MS` | `5000` | 拉身体画像的超时 |

`node --experimental-sqlite` 是必须的：脚本直接用 `node:sqlite`，不装任何第三方依赖。
本地在 Node 22 上可跑，生产用 Node 26（该版本已不需要 flag 也不会告警）。

## 三条数据流的关键规则

**Ekko → canonical**
- 同一 `(profile, key)` 的多条历史 revision 只留最新一条，避免每轮互相覆盖。
- `origin_json` 含 `shared-cognition` 的行是镜像，跳过。
- 命中敏感规则的标题/正文直接跳过（见下）。

**canonical → Hermes `MEMORY.md`**
- Hermes 只读 `memories/MEMORY.md` 与 `USER.md`，所以侧车文件 `ekko-*.md` 是无效的；
  旧方案留下的这类文件会被**挪到 `.sc-legacy-backup/`**，不直接删。
- 只重写 `<!-- shared-cognition:begin -->` 到 `:end -->` 之间的托管区块，块外用户内容永不裁剪。
- 预算：整文件不超过 `memory_char_limit`（默认 2200）的 90%，共享块最多占一半；
  超出按 **约束 > 偏好 > 事实** 截断，写"另有 N 条未展开"；预算不足 120 字符则整块撤掉。
- `MEMORY.md.lock` 若是 30 秒内更新的，说明 Hermes 正在写记忆，本轮跳过，不抢写。
- 内容与上次一致就不落盘（避免每 2 小时重写一遍文件）。

**工作台 → canonical（身体）**
- 调 `workbench.get_body`（T0 只读），把模块 / 身份 / 规模 / 作息 / 禁忌渲染成一条事实，
  `source_agent = 'workbench'`、`source_ref = 'body'`，固定一行。
- 幂等靠 `digest`：内容里的 digest 没变就整条跳过（`unchanged: true`），变了就地更新，不新增行。
- 工作台没起、没 token、返回含凭证的画像 → 只记一条 `skipped`，**绝不**影响其他三条通路。
- token 只从文件或环境读，不进日志、不进 canonical。

**Hermes → canonical**
- 只读 `role = 'user'` 的消息；`content` 可能是纯文本，也可能是 `[{type:'text',text:…}]` 的 JSON，会先归一化。
- 按正文 sha1 前 16 位去重：同一句话出现在多个 session 只算一条。
- 带明确记忆信号（记住/以后/默认/偏好/不要/必须/禁止/上限…）的标 `fact`，其余标 `chat`；
  `chat` 留在 canonical，但**不镜像进 Ekko 记忆**、也不写进 MEMORY.md。
- 读记忆文件前先剥掉托管区块，否则会把刚写进去的镜像吃回来。

## 敏感内容过滤

以下内容永不进入共享记忆（入境跳过，`--purge-sensitive` 可清历史行）：

- `socks5://` / `http://user:pass@…` 形式带凭据的 URL
- `sk-…` 形式的密钥、`AKIA…` 形式的云访问键
- `password|token|secret|api_key|client_secret` 后跟值的赋值形式
- PEM 私钥块

## 部署（生产）

```sh
# 生产不构建、不装依赖，直接放脚本
scp tools/shared-cognition/sync.js root@<prod>:/srv/workbench/ekko-data/studio/.ekko/shared-cognition/
```

定时拉起用 systemd timer（oneshot + `Persistent=true`，2 小时一次）；
当下要立即生效：`systemctl start <unit>`。

> 生产上 timer 的具体 unit 名与 `OnCalendar` 表达式以机器现网配置为准，本文件不复制一份可能过期的副本。

## 测试

```sh
node --experimental-sqlite --test tools/shared-cognition/test/sync.test.js
```

17 个用例，全部在临时目录里自建最小 schema 的假库（Ekko `memory_nodes`、Hermes `messages`、
`memories/` + `config.yaml`），再加上一个只在本机回环监听的假工作台 HTTP 服务，
不碰任何真库、不碰真工作台。覆盖：建表与 FTS、单向入库去重、镜像跳过与回环清理、
MEMORY.md 托管区块与预算截断、锁文件礼让、消息去重与 chat 分类、敏感过滤、中文检索兜底、
旧文件备份，以及身体画像的入库 / digest 幂等 / 缺 token 静默 / 不可达降级 / 凭证拒收。

> 入库时为可测性补全了 `module.exports`（原来只导出十几个函数），**运行时行为没有改动**，
> 只是把内部函数暴露给测试。

## 已知限制

- 身体只存**当前快照**（一行，digest 变了才覆盖），不留历史轨迹；想看"身体怎么长出来的"要读工作台的事件流。

- 同步是**轮询**（默认 30 秒 / 生产 2 小时），不是事件驱动；两侧写入后最长要等一个周期才对得上。
- `MEMORY.md` 预算按字符数算，中文按 1 字符计 —— 与 Hermes 自己的 `memory_char_limit` 口径一致，但两者单位若将来改动需同步调整。
- `chat` 类消息只留在 canonical 不镜像，属有意取舍；这会漏掉"当时没说要记住、但后来反复提到"的偏好。
- `node:sqlite` 在 Node 22 上仍是 experimental，升级 Node 时留意 API 变动。