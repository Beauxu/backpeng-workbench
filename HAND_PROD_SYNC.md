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

## 2026-11-16 10:46 — P2：审批联动 + 终端隔离 + 能力扩到 15

| 文件 | 生产 md5 |
|---|---|
| `/srv/workbench/personal-workbench/control/manifest.py` | `f42c0815b6c9e7387897ada42ebd504d` |
| `/srv/workbench/personal-workbench/control/handlers.py` | `72431abe3baa1a57f5b98e2081c74bab` |
| `/srv/workbench/personal-workbench/control/mcp_server.py` | `b3fd65c3d58780fbee2e97f2d55dc880` |
| `/srv/workbench/ekko-studio/dist/server/index.js` | `0b59361a36cfc4e96ebef6fc0e9adef6` |

- 备份：`/srv/workbench/backups/p2-20261116T104614Z/`
- 回滚：把备份 4 个文件 cp 回原位 → `systemctl restart wb-stack.service`
- 方式：本地 scp 到 `/tmp/p2-stage` → md5 校验 → `py_compile` → 覆盖 → 重启
  `wb-stack`（连带 Ekko，中断约 50s）
- 验证：
  - `wb=200`、`/ekko/`=401（未登录，属正常）、`hub/health`=200
  - 工作台 manifest `hand.*` = 15 条
  - 生产机跑 MCP stdio：`scope=off` → 24 工具 / hand 0；`scope=on` → 39 / hand 15
- 未验证：真机端到端（需用户装 v1.1.8 后在会话里实测）


## 2026-11-16 12:45 — P2 收尾：hub caps 心跳 + 选择器前端

| 文件 | 生产 md5 / 说明 |
|---|---|
| `/srv/workbench/hand/hub.py` | `cc93bc26a76ba271528a4befbf26407c` |
| `/srv/workbench/ekko-studio/dist/client/` | 58M，`index.html` 引用 `assets/js/index-CgVdRr7b.js` |

- 备份：`/srv/workbench/backups/p2b-20261116T124500Z/`（`hub.py` + `ekko-client.tar.gz` 27M）
- 旧前端目录保留在 `dist/client.old-20261116T1240`（确认没问题后可删，另有 tar 备份）
- 方式：本地 `tar czf` → `scp /tmp` → 生产解压到 `/tmp/client-new` → `mv client client.old-<ts>` → `mv /tmp/client-new/client client`
  （容器内没装 rsync，改用 tar 整目录替换；`hub.py` 走 `scp` + md5 + `py_compile`）
- 重启：只重启 `ekko-hand-hub`（`wb-stack` 未动，Ekko 静态直读盘，实测新 index 立即生效）
- 验证：`/ekko/`=200 且引用新 index、`index-CgVdRr7b.js`=200、工作台 41389=200、hub `/health`=200、
  `/caps` 路由=400（未知设备，说明路由存在）、设备 `f8b21897ca1d` 重启后自动恢复 online
- 未做：生产 Mac 设备 caps 仍是 8 项（老 `.app` 心跳不带 caps，等下次发版自愈；
  手动改成 15 项会「显示支持但调用 unknown method」，故不改）
- 回滚：`mv dist/client.old-20261116T1240 dist/client` + `cp backups/p2b-<ts>/hub.py /srv/workbench/hand/hub.py`
  → `systemctl restart ekko-hand-hub`

## 2026-11-17 控件级定位（UIA）同步

- 改动文件（纯增量，只动版本号行）：
  `control/manifest.py` 1.3.0→1.4.0（+4 个 capability），
  `control/handlers.py`（+4 个 handler，`hand.ui_invoke` 带 diff/dry_run），
  `hand/mcp_server.py` 0.2.0→0.3.0（+4 条 TOOL_NAMES）。
- 备份：`/srv/workbench/backups/hand-ui-20261117T045041Z`（三文件原样）。
- 流程：scp 到 `*.py.new` → md5 三处对齐（274d3e44…/8568874a…/7faf3ba7…）→
  `py_compile` 通过 → mv 替换 → `systemctl restart wb-stack`（12:51:20 CST）。
- 验证：`wb-stack` active；41389 → 200；manifest `version 1.4.0 / 40 项`，
  含 `hand.window_list|ui_tree|ui_find|ui_invoke`；hand MCP server `tools/list` 21 个，
  含 `list_windows|ui_tree|find_element|ui_action`；Ekko 18782 → 200；OpenList 5244 在；
  hub `{"ok": true, "devices": 1, "online": 1}`。
- 回滚：从备份目录覆盖回三文件，再 `systemctl restart wb-stack`。
- 注意：`ui.*` 只在 Windows 客户端生效（agent ≥1.1.9）；当前唯一在线设备是
  容器虚拟桌面（Linux），调用会返回「设备不支持的方法」。
