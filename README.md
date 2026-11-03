# backpeng-workbench

个人工作台 + Ekko Studio 的完整源码仓库。

工作台是一个自托管个人空间：登录、画布式模块布局、身份/学习者/工具等模块，
并内嵌 Ekko Studio（AI 助手）与 OpenList（网盘）两个子服务，统一走工作台登录态做免登。

## 目录结构

```
工作台项目/                                    ← 仓库根
├── codex-source-with-ui-assets/source/
│   ├── personal-workbench/                    ← 工作台本体（Python 后端 + 原生前端）
│   │   ├── server.py                          ← HTTP 服务入口
│   │   ├── static/                            ← 前端（原生 JS/CSS，无框架、无构建）
│   │   ├── modules/{identity,learner,worker}/ ← 业务模块渲染工厂
│   │   ├── widgets/                           ← 可拖入的独立小组件
│   │   ├── tests/                             ← 57 个测试（单元 + 无头浏览器）
│   │   ├── ekko_proxy.py / ekko_sso.py         ← Ekko 反向代理与免登桥
│   │   ├── openlist_gateway.py / *_sessions.py ← OpenList 网关与会话同步
│   │   ├── hermes_*.py                        ← Ekko 旧内核（hermes）桥接与诊断
│   │   ├── trusted_auth.py                    ← 可信设备登录
│   │   ├── ai_agent_pilot.py / web_research.py / toolbox_server.py
│   │   └── scripts/                           ← 启动与配置脚本
│   └── ekko-studio/                           ← Ekko Studio 全量源码（含本机两处修复）
├── ekko-patches/                              ← 生产补丁存档（可直接比对）
├── verify_ekko_patches.sh                     ← 补丁校验脚本
└── MODULAR_WORKBENCH_DESIGN.md                ← 模块化工作台设计文档
```

## 子服务一览

| 子服务 | 入口 | 说明 |
|---|---|---|
| 工作台本体 | `personal-workbench/server.py` | 主站，登录、画布、模块、通知 |
| Ekko Studio | `ekko-studio/packages/server` | AI 助手，经 `ekko_proxy.py` 反代到 `/ekko/` |
| OpenList | 外部二进制 | 网盘，经 `openlist_gateway.py` 反代到 `/openlist/` |
| 工具箱 | `toolbox_server.py` | 文件箱等工具能力 |
| AI Pilot | `ai_agent_pilot.py` | 对话/检索代理，接模型中转站 |

## 本地运行

```sh
cd codex-source-with-ui-assets/source/personal-workbench
pip install -r requirements.txt
python server.py            # 默认 8081
```

Ekko 需要单独构建与启动，见 `ekko-studio/DEVELOPMENT.md`。

## ⚠️ Ekko 的两处本机修复

生产环境对 `ekko-studio` 做过两处产物级热补丁，源码已同步修改，台账见
[`EKKO_PATCHES.md`](EKKO_PATCHES.md)：

1. `packages/ekko-agent/src/memory/tools.ts` — 4 处 `valueJson: {}` 空 JSON Schema
   被严格网关拒绝，改为带 `type` 的 schema。
2. `packages/server/src/modules/studio/middleware/security.ts` — `X-Frame-Options`
   由 `DENY` 改 `SAMEORIGIN`，`frame-ancestors` 由 `'none'` 改 `'self'`，允许被工作台 iframe 内嵌。

同步生产前跑一遍 `./verify_ekko_patches.sh`，全绿再动。

## 许可证

`ekko-studio/` 来自 EKKOLearnAI，采用 **Business Source License 1.1**，不是开源许可。
本仓库必须保持 **private**；对外发布前需先确认该许可的 Additional Use Grant。
其余代码为自有代码。