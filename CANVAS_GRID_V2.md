# 画布网格 v2（2026-11-18）

## 网格定义

| 代 | 列数 | 行高 | 间距 | 一步移动 |
|---|---|---|---|---|
| 1（旧） | 12 | 34px | 12px | ~46px |
| 2（现） | 24 | 17px | 6px | ~23px |

移动端媒体查询（≤760px）：`module-canvas.css` 15px/5px，`canvas.css` 16px/4px，同样是旧值的精确一半。
两套渲染器（`module-canvas.js` 的 `.module-canvas-grid` 与 `canvas.js` 的 `.canvas-grid`）共用同一份 `canvas:<id>` 数据，参数必须保持一致。

## 迁移规则

- 存档带 `grid: 2` 标记；缺失即视为第 1 代。
- 升级（`canvas_store._upgrade_grid`）：`x'=2x-1`、`y'=2y-1`、`w'=2w`、`h'=2h`，保证起点/终点格子对齐，模块像素尺寸基本不变（宽 +3px、高 +6px）。
- `load()` 迁移后写回 `app_settings`，幂等；`save()` 对无标记的请求做推断（坐标超 12 列即已细化，否则按旧数据升级一次）。
- 边界：`w<=24`、`6<=h<=80`、`y+h<=361`。
- 模块默认尺寸：`modules/*/manifest.json` 的 `default_size` 已 ×2；`canvas_store.DEFINITIONS` 内置旧组件同步 ×2。

## 交互

- 拖动：`transform: translate3d` 连续跟手，松手用 `nearest()` 落格；冲突时 `.is-blocked` 半透明。
- 编辑态点阵：`syncGridPattern()` 按实际列宽写 `--mc-dot-x/--mc-dot-y`，点落在每格起点。

## 生产同步记录（2026-11-18T12:11Z）

- 备份：`/srv/workbench/backups/canvas-grid-v2-20261118T121114Z/`（18 个原文件 + `db/workbench.db` 快照）
- 部署方式：tar → `/tmp/wb-stage` → `md5sum -c` 全 OK → `py_compile` → 逐文件 `.tmp` 后 `mv` → 目标端 md5 复核
- 迁移落库：overview / tool-device / identity:1 / identity:2 均为 `grid=2`，坐标 ×2（toolbox 无存档，走默认布局）
- 重启 `wb-stack` 后：41389 本机 200、公网 home 200（18 处新版本引用）、`module-canvas.css` 含 `repeat(24)`、`module-canvas.js` 含 `GRID_COLUMNS = 24`、SW `wb-shell-v20`、日志无 traceback
- 顺带同步：`static/app.js` 里此前攒下的 Backon 改名与配对码倒计时（前端文案/交互，后端接口未改）
