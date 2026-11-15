# hand 能力接入 · 生产部署包

生成时间：2026-11-15 13:08 UTC+8
来源：预览环境已实测通过（截图端到端 + 72h 过期 + 200 张兜底）

## 改了什么

| 文件 | 改动 |
|---|---|
| `control/manifest.py` | CAPABILITIES 新增 `hand.list_devices`、`hand.screenshot`（T0、`workbench:read`） |
| `control/handlers.py` | 新增 `hand_list_devices`、`hand_screenshot` 两个 handler + HANDLERS 注册；截图落盘后按「72 小时过期 + 保留最近 200 张」清理 |
| `hand/mcp_server.py` | `prune_shots()` 同一口径；新增 `SHOTS_TTL_HOURS`（env `HAND_SHOTS_TTL_HOURS`，默认 72） |

**没有改 Ekko 的任何文件。** 原因见下。

## 为什么这么接（重要背景）

Ekko 的 MCP server 列表是**硬编码**在 `dist/server/index.js` 里的（`nO` 数组：api / browser / use / interaction，外加条件性的 workbench-control）。`HERMES_WEB_UI_MCP_TOOLSETS` 只做过滤、不能新增；往 `config.json` 或 `hermes-home/config.yaml` 里加自定义 server，Ekko 启动重写配置时会被丢弃（预览实测两次）。

所以 hand 走的是「工作台能力中枢」通道：`workbench-control` 这个 MCP 本质是能力代理，每次 `tools/list` 读 `/api/control/manifest`，把每个 capability 映射成工具。加能力 = 自动多出工具，模型侧名字为：

```
mcp__workbench_control__hand__list_devices
mcp__workbench_control__hand__screenshot
```

## 部署

```sh
# 1) 上传（假设已传到 /root/hand-cap-20261115T130851）
cd /root/hand-cap-20261115T130851
sha256sum -c SHA256SUMS.txt     # 先校验包完整

# 2) 只更新代码 + 重启工作台（不碰 Ekko）
sh deploy.sh

# 3) 确认无误后，重启 Ekko 让模型看见工具
sh deploy.sh --restart-ekko
```

**注意**：第 2 步脚本会算完才算完，但**模型在第 3 步之前看不到 hand 工具** —— MCP 子进程只在启动时拉一次 `tools/list`。

## 回滚

脚本会把原文件备份到 `/srv/workbench/backups/hand-cap-<UTC时间戳>/`：

```sh
cp -a /srv/workbench/backups/hand-cap-<ts>/control/manifest.py <工作台根>/control/
cp -a /srv/workbench/backups/hand-cap-<ts>/control/handlers.py <工作台根>/control/
cp -a /srv/workbench/backups/hand-cap-<ts>/mcp_server.py <hand 目录>/hand/
# 然后重启工作台 + Ekko
```

完全没有数据库变更，纯代码，回滚干净。

## 风险

- 第 3 步重启 Ekko 会中断线上 AI 对话约 10~30 秒，建议挑空闲时段
- 第 2 步重启工作台约 8~30 秒
- 若生产 `hand/` 目录结构与预期不同，脚本会跳过 `mcp_server.py` 并告警（不影响能力中枢接入）

## 校验点（部署后）

1. `curl -H "Authorization: Bearer $(cat /srv/workbench/wb-data/control.token)" http://127.0.0.1:8090/api/control/manifest | grep hand` → 应出现两条
2. 在 Ekko 里问「你有哪些 hand 工具」→ 应列出上述两个 `mcp__workbench_control__hand__*`
3. 让它截一张 → 回复里应出现图片并成功渲染

> ⚠️ 本包为 2026-11-15 13:08 版，**已被 13:27 的修复取代**：包内 `control/handlers.py`
> 用相对路径上跳四层算截图目录，在生产会写到 `/hand/shots`。生产已换成读
> `HAND_SHOTS_DIR` 的版本。**不要再用本包覆盖生产**，仅作历史记录保留。
