# 给本地 Codex 的源码交接说明（含界面资源）

## 交付物与界面资源

本版在独立新目录生成，没有覆盖此前的交接文件。源码树包含已筛选的 Workbench 与 Ekko Studio 源码、测试、依赖清单和开发文档，并补入 **107 个被代码引用或构建实际需要的静态资源**。新增资源约 **73.4 MiB（未压缩）**，主要是 Ekko 角色状态头像动图、Coding Agent 标志、界面字体、图标与产品标识；Workbench 的 favicon 也在包内。`REFERENCED_UI_ASSETS.txt` 列出了每个资源的来源路径和纳入理由。

角色动画由 `PERSON_BOTS` 状态映射动态加载，属于实际界面资源；其余纳入项来自生产代码中的公开资源 URL、字体/CSS 引用、客户端图片导入，或 Ekko 桌面图标生成脚本的源图。文档截图、未引用的重复 logo/font/icon、视频/示例媒体、运行数据和用户文件均未加入。`INCLUDED_FILES.txt` 是源码副本的完整文件清单。

- 源码增强版归档：`codex-source-with-ui-assets.zip`
- 解压后的源码目录：`source/`
- 资源白名单：`REFERENCED_UI_ASSETS.txt`

## 在 Mac 上本地预览

需要分别预览两个服务时，可单独启动它们。Workbench 使用 Python 3.10 或更新版本：

```bash
cd source/personal-workbench
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
export WORKBENCH_HOST=127.0.0.1
export PORT=8080
export WORKBENCH_DATA_DIR="$(mktemp -d "${TMPDIR:-/tmp}/workbench-codex.XXXXXX")"
.venv/bin/python server.py
```

Workbench 本机地址是 `http://127.0.0.1:8080`。临时数据目录会避免复用其他环境的工作台数据库或密钥。

Ekko Studio 需要 Node.js 23 或更新版本。开发模式会启动 Vite 前端和本机后端：

```bash
cd source/ekko-studio
npm ci
npm run dev
```

浏览器打开 `http://127.0.0.1:8649`（开发前端；后端端口为 8647）。这是 Ekko 的独立开发预览，不经过 Workbench 的 `/ekko/` 代理。模型/Provider 运行数据没有打包；查看界面不需要先发送模型请求，真实聊天需另行配置本机 Provider。

### 需要预览 Workbench 内嵌的 `/ekko/` 时

Workbench 的代理目标固定为本机 `127.0.0.1:18782`。所以单独运行 Vite 开发模式（8649/8647）不会自动接入 Workbench iframe；需要先构建 Ekko，并在本机 18782 启动生产服务，所有运行状态写入临时目录。

终端 A：

```bash
cd source/ekko-studio
npm ci
npm run build
export EKKO_TMP="$(mktemp -d "${TMPDIR:-/tmp}/ekko-codex.XXXXXX")"
echo "在终端 B 中设置 EKKO_TMP 为此路径：$EKKO_TMP"
mkdir -p "$EKKO_TMP/home" "$EKKO_TMP/studio" "$EKKO_TMP/hermes-home" "$EKKO_TMP/workspace" "$EKKO_TMP/studio/upload"
env HOME="$EKKO_TMP/home" NODE_ENV=production BIND_HOST=127.0.0.1 PORT=18782 \
  HERMES_WEB_UI_HOME="$EKKO_TMP/studio" HERMES_HOME="$EKKO_TMP/hermes-home" \
  WORKSPACE_BASE="$EKKO_TMP/workspace" UPLOAD_DIR="$EKKO_TMP/studio/upload" \
  HERMES_WEB_UI_DISABLE_GATEWAY_AUTOSTART=1 HERMES_WEB_UI_DISABLE_MCP_AUTOINJECT=1 \
  HERMES_WEB_UI_ALLOW_TRANSIENT_MCP_AUTOINJECT=0 HERMES_LAN_DISCOVERY_ENABLED=0 \
  node dist/server/index.js
```

终端 B：

在下面的命令中，把 `EKKO_TMP` 的值替换为终端 A 打印出的完整临时目录路径。

```bash
cd source/personal-workbench
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
export WB_TMP="$(mktemp -d "${TMPDIR:-/tmp}/workbench-codex.XXXXXX")"
export EKKO_TMP="/粘贴终端 A 打印的完整路径"
export WORKBENCH_HOST=127.0.0.1 PORT=8080 WORKBENCH_DATA_DIR="$WB_TMP"
export WORKBENCH_EKKO_DATA_DIR="$EKKO_TMP"
export WORKBENCH_EKKO_DIR="$(cd ../ekko-studio && pwd)"
.venv/bin/python server.py
```

然后打开 `http://127.0.0.1:8080`，从 Workbench 的 AI 入口预览内嵌 Ekko。两个服务的数据库、上传目录、Home 和 Provider/Profile 状态都应留在这些临时目录中；不要把运行数据复制回源码包。

## 云端 Sandbox 预览不会随本地改动自动更新

当前在线地址为：

`https://8080-ih8yoswudyoo30zuvamxp-9f30b7f3.us2.manus.computer`

这是 Sandbox 将 8080 端口映射成 HTTPS 的环境入口，不是仓库中的文件或由本地 Codex 控制的设置。Codex 在 Mac 上编辑的只是本地副本，不会自动同步到 Sandbox，也不会自动更新这个在线预览。要在线查看改动，需另行将审阅过的代码同步到 Sandbox，并按部署方式重建/重启相应服务；本次没有改动或部署在线预览。通常不要把映射地址写死进应用源码。

## 安全与验证

新归档只包含源码树内经白名单筛选的代码、测试、依赖文件、开发文档，以及上述实际引用的公开静态资源。排除了运行数据、`.env`、凭据/密钥文件、数据库、日志、Cookie/Token、`node_modules`、构建缓存、Git 元数据、用户数据、文档截图和视频/示例媒体。特别指定的 `/workspace/personal-workbench/encrypted.data` 没有被读取、复制、归档或修改。

打包后 ZIP 完整性校验通过；归档路径检查未发现禁入路径或敏感文件名，也未发现高置信度凭据格式。Ekko 此前验证为 271 个测试文件、2,216 项测试通过，代理/SSO 聚焦测试 20 项通过。Workbench 既有完整测试仍有 4 个错误（缺可选 PydanticAI）、3 个旧 Hermes 日志断言失败和 1 项跳过；这些均未在此次处理。
