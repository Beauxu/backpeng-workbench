# P3 统一终端：三后端拆分开（2026-11-16）

## 为什么要拆

`hand`（我的电脑）原来是挂在能力中枢 `workbench-control` 里的 15 个 `hand.*` 能力。
Ekko 的终端隔离是按 **MCP server 名** 整组剔除，`workbench-control` 属于基础设施必须保留，
于是 hand 只能在能力中枢内部靠一个**全局开关**（`/api/control/hand-scope`，单值 + 900s TTL）兜底。

故障路径（2026-11-16 用户实测）：
1. 会话选「云电脑」→ 独立的 `hand` server 被正确剔除；
2. 但 `workbench-control` 里那份 `hand__screenshot` 还在；
3. 模型照用 → 截了用户 Mac 的屏。

任何一次不带 `terminal` 的 run（后台继续、别的页签、旧缓存）都会把全局开关写回 `on`，
所以这个兜底天然有竞态窗口。

## 改法

把 hand 拆成**独立 MCP server**，工具名镜像云电脑：

| 能力中枢 | 独立 server 工具名 |
|---|---|
| hand.screenshot | screenshot |
| hand.fs_read | read_file |
| hand.fs_write | write_file |
| hand.script_run | shell |
| hand.fs_list | list_dir |
| hand.input_click | click |
| hand.input_type | type_text |
| hand.input_key | press_key |
| hand.input_drag | drag |
| hand.input_scroll | scroll |
| hand.fs_delete | delete_file |
| hand.fs_move | move_file |
| hand.app_list | list_apps |
| hand.app_launch | open_app |
| hand.list_devices | list_devices |

`hand/mcp_server.py` 不再手写工具：`tools/list` 从 `/api/control/manifest` 动态取 `hand.*`，
`tools/call` 转发到 `/api/control/invoke`（T2 先 dry_run 拿 receipt）。
另外自带 `apply_receipt` / `undo`。

`control/mcp_server.py` 永久过滤 `hand.*`，并在调用层直接拒绝 `hand__*`。

## 生产同步（2026-11-16 13:39 UTC 完成）

备份：`/srv/workbench/backups/hand-split-20261116T132234Z`、`/srv/workbench/backups/p3-server-20261116T133949Z`

| 文件 | 结果 |
|---|---|
| `/srv/workbench/hand/mcp_server.py` | 新版，md5 `8039c082811a3f8a5de7161210aa13dc` |
| `/srv/workbench/personal-workbench/control/mcp_server.py` | 永久过滤，md5 `6c3feb54744e356cdde0b55f640e039f` |
| `/srv/workbench/personal-workbench/control/server_shell.py` | 新增（P3-A 服务器终端），md5 `f07cfc8a2630e323a7151c24ed6f6e4b` |
| `ekko-data/studio/.ekko/config/config.json` | hand 补 `WORKBENCH_CONTROL_URL`/TOKEN_FILE；新增 `server` 条目 |
| hermes `cache/mcp_schema_cache.json` | 移出（备份目录内） |

验证：
- 工作台 41389 = 200，公网 work.backpeng.com = 200，Ekko 进程 active
- 能力中枢 `tools/list` = 24 项，`hand__*` 0 项
- hand server `tools/list` = 17 项；实调 `list_devices` 返回用户 Mac（f8b21897ca1d，online）
- server server `tools/list` = `server__info` / `server__exec`

## Ekko bundle 同步（2026-11-16 13:46 UTC 补完）

之前判断「bundle 未重建」是错的：`node scripts/build-server.mjs` 在 run_code 沙箱里撞 256 MiB 限制，
换成 `execute_shell_command` 跑 6 秒就成功，产物 md5 `70ff0247b475685271c64e825d02ec0f`（13,482,325 B），
已含 `server__` / `hand__` / `box__` 三套审批分级与 `scopeMcpServersByTerminal` 的 server 分支。

注意：构建脚本第一行会 `rm -rf dist/server`，失败时会把产物删空；生产同步前务必确认新产物存在。

生产同步：备份 `/srv/workbench/backups/ekko-server-20261116T134658Z`，md5 双端一致后替换并重启 wb-stack。
验证：41389 = 200、Ekko 进程 active（PID 1123917）、bundle 里 `server__`/`hand__`/`box__`/`runs server.` 各 1 处、
能力中枢 24 工具无 hand、hand server 17 工具。

## 遗留（历史记录，已由上面这次同步解决）

1. **Ekko server bundle 未重建**。本机构建 `node scripts/build-server.mjs` 撞到 256 MiB 进程内存上限，
   而源码里 `chat-run.ts` 的 `scopeMcpServersByTerminal` 已支持 `server` 这一类、`approval.ts` 也有
   hand/server/box 分级审批，但**都还没进 dist**。
   影响：生产 bundle 的终端隔离只认 `box` / `hand`，`server` 被当作 other 永远保留 →
   在 hand / box 会话里 `server__exec` 仍然可见（多给，不是漏给；服务器是工作台自身）。
2. **审批兜底靠 hermes** `approvals.mode: manual`，即每次工具调用都弹卡。
   Ekko 侧「只弹写类、截图免问」的精细分级要等 bundle 重建后才生效。
3. 要让三个终端彻底互斥 + 审批精细化，需要在有内存的机器（用户 Mac 或加内存的容器）跑：
   `npm --prefix packages/ekko-agent run build && node scripts/build-server.mjs`，
   然后把 `dist/server/index.js`（必要时 `dist/client`）同步到生产。
