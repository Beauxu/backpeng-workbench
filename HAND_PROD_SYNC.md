# hand 能力同步到生产（2026-11-15）

## 背景
预览端已把 hand 接入能力中枢（`control.manifest` + `control.handlers`），
生产一直缺这套，且生产截图保存路径本身有 bug。

## 生产改动（全部增量、先备份）
| 文件 | 改动 |
|---|---|
| `personal-workbench/server.py` | 新增 `HAND_SHOTS_DIR`/`HAND_SHOT_NAME_RE` 常量、`/shots/` 路由分发、`serve_hand_shot()`（鉴权 + 32 位 hex 白名单，防路径穿越）、dev-reload 语法校验 |
| `personal-workbench/control/manifest.py` | 新增 `hand.list_devices`、`hand.screenshot`（T0 只读） |
| `personal-workbench/control/handlers.py` | 新增两个 handler；截图落盘改读 `HAND_SHOTS_DIR`；markdown 改 `/shots/<hex>.png` |
| `hand/mcp_server.py` | 截图清理：72 小时过期 + 保留最近 200 张 |
| `workbench.env` | 新增 `HAND_SHOTS_DIR=/srv/workbench/hand/shots` |

备份目录：
- `/srv/workbench/backups/hand-cap-20261115T132322Z`（manifest/handlers/mcp_server 原始版）
- `/srv/workbench/backups/hand-shots-20261115T132725Z`（server.py/handlers.py 改动前版）

## 踩到的坑
1. **生产工作台端口是 41389，不是 8090**（8090 是预览）。`deploy.sh` 的健康检查写死 8090，会误报 `HTTP 000`。
2. **截图目录定位在生产算错**：原逻辑 `handlers.py ../../../../hand/shots`，
   预览层级深刚好指到项目内 `hand/shots`，生产却是 `/srv/workbench/personal-workbench/control`
   上跳四层到 `/`，于是写进 `/hand/shots`。`server.py` 的同口径回退（`ROOT.parents[2]`）
   在生产也会指到 `/srv/hand/shots`。两边不一致 → 图片必然 404。
   修法：统一读 `HAND_SHOTS_DIR` 环境变量，生产显式指定。
3. **`wb-stack.service` 托管 Workbench + Ekko + OpenList**，重启即整套中断，
   冷启动约 70 秒才恢复监听（前 20 秒 000 属正常，别急着判故障）。

## 验证结果（生产实测）
- 工作台 `41389` → 200；Ekko `18782` → 200；hub `/health` → `{"ok": true, "devices": 1, "online": 1}`
- MCP `tools/list` → 26 个工具，含 `hand__list_devices`、`hand__screenshot`
- `hand.screenshot` 实调 → 落盘 `/srv/workbench/hand/shots/<32hex>.png`，
  markdown 返回 `![我的屏幕](/shots/<32hex>.png)`
- `/shots/<hex>.png` 匿名 → 401（路由存在且鉴权生效）
- Ekko 重启后已重新同步 bundled MCP（`[mcp-autoinject] synced bundled MCP server`）

## 遗留
- **未做**：带登录 cookie 的 `/shots/` 200 实测（需生产登录态，留给用户点一次截图确认）。
- 生产 `config.yaml` 的 `mcp_servers` 里还有 `rea`、`x64dbg`、`blitzstrike`
  三个 11-05 装的逆向/安全审计工具链（`blitzstrike` 是 GitHub `shinthink/blitzstrike`，
  MIT，渗透测试用）。它们会各拉一个 node 进程，占内存。**需用户确认是否保留**。
- `deploy.sh` 的健康检查端口仍是 8090，下次复用前要改。