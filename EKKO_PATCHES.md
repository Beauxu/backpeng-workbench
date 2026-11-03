# Ekko Studio 补丁台账

> 背景：`ekko-studio` 目录**没有独立的 git 仓库**，外层仓库又把整个目录忽略（`dist` 本身就在 `.gitignore` 里）。
> 也就是说：对 Ekko 的任何改动，源码不会产生任何版本记录。
> 因此所有改动必须登记在这张表里，否则**没有任何地方能证明它存在过**。

最后更新：2026-11-03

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

## 长期建议

给 `ekko-studio` 建一个独立 git 仓库（或至少把 `packages/` 纳入版本控制、把 `dist` 排除）。
现在这种「改完只能靠记忆和台账」的状态，下一次换人接手就会踩坑。