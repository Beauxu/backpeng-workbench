# BACK 协议（back/3）

工作台（BACK）的插件协议。目标：**一切皆插件**——外壳、模块、设置面板、主题包都由同一套声明与上下文组合而成；现有 22 个模块已全部升级为 `back/3` 入口，原 `module.js` 实现保持不变，v2 适配器继续兼容旧清单/第三方模块。

协议名：**BACK Protocol**，标识 `back/3`。插件称 **BACK 插件**，内核称 **BACK Core**，上下文对象叫 `ctx`（新字段以 `back` 命名空间分组）。

---

## 1. 插件目录结构

```
modules/<id>/
├── manifest.json     # 必填。协议声明（protocol: "back/3"）
├── module.js         # 模块实现（兼容保留：可由 v2 适配器直接加载）
├── client.js         # v3 前端入口：export default { protocol: 'back/3', apply(ctx) {...} }
├── server.py         # 可选：后端入口，导出 register(ctx) / migrate(ctx, db)
├── theme.json         # 可选：主题包声明
└── module.css        # 可选：样式（只允许使用 --back-* token）
```

规则沿用 `discover_modules()`：目录名 == `id`（小写字母/数字/短横线），入口与样式必须是本目录下的单文件。

## 2. manifest.json（v3）

| 字段 | 必填 | 说明 |
|---|---|---|
| `protocol` | ✅ | 固定 `"back/3"`（v2 模块没有此字段，走适配器） |
| `id` / `name` / `version` / `description` / `icon` | ✅ | 同 v2 |
| `api_version` | ✅ | 新插件写 `3` |
| `kind` / `placement` / `surface` / `multiple` / `default_size` / `min_size` / `views` / `launcher` / `data_scope` | | 沿用 v2 语义 |
| `inject` | | 依赖声明，见 §2.1 |
| `contributes` | | 贡献声明，见 §2.2 |
| `config` | | 配置 schema，见 §2.3 |
| `lifecycle` | | 生命周期钩子声明，见 §2.4 |
| `events` | | `{ "emits": [...], "listens": [...] }` 声明的命名空间事件 |
| `settings` | | v2 的实例设置 schema，继续支持 |

### 2.1 inject（依赖注入）

```json
"inject": {
  "services": ["db", "auth", "events"],
  "optional": ["ai", "storage"],
  "plugins": ["identity@>=1.0"]
}
```

- `services` 缺一不可：内核按拓扑顺序加载，缺依赖则插件不激活并记录原因；
- `optional` 服务缺失时 `ctx.back.get(name)` 返回 `null`，插件自行降级；
- 每个插件拿到的是**隔离作用域**的 `ctx`，只能看到自己 inject 的服务。

### 2.2 contributes（贡献点）

```json
"contributes": {
  "slots": [
    { "slot": "identity.page", "id": "finance" },
    { "slot": "shell.sidebar.footer", "id": "clock", "order": 20 }
  ],
  "routes": [
    { "method": "GET", "path": "/summary", "auth": "session" }
  ],
  "commands": ["open-finance"],
  "search": ["finance-assets"],
  "theme": false
}
```

**UI 插槽**

| slot | 语义 | 宿主 |
|---|---|---|
| `shell.sidebar.nav` | 侧栏导航项 | 外壳 |
| `shell.topbar.actions` | 顶栏右侧动作 | 外壳 |
| `shell.sidebar.footer` | 侧栏底部 | 外壳 |
| `canvas.tile` | 画布卡片（模块实例） | 身份页/总览 |
| `identity.page` | 身份页主区面板 | 身份页 |
| `settings.section` | 设置页分区 | 设置页 |
| `search.provider` | 全局搜索来源 | 搜索 |
| `command` | 命令面板命令 | 命令面板 |
| `theme` | 主题包（见 §5） | 外观设置 |

**路由**：v3 插件路由默认挂在 `/api/plugins/<id>/...`；旧的 `/api/...` 裸路径只用于 v2 兼容模块。

### 2.3 config（配置 schema）

与 `settings` 同源的类型集合（`text/textarea/number/range/checkbox/select/color/multiselect/order/schedule/time/date`），新增 `scope`：`instance`（按实例存，同 v2）｜`plugin`（插件级，服务端持久化）｜`user`（账号级）。设置界面由运行时根据 schema 自动生成。

### 2.4 lifecycle

```json
"lifecycle": {
  "install": true,
  "upgrade": true,
  "enable": true,
  "disable": true,
  "uninstall": true
}
```

- 后端 `server.py` 可导出 `install(ctx)` / `upgrade(ctx, from_version)` / `migrate(ctx, db)` / `dispose(ctx)`；
- 前端 `client.js` 的 `apply(ctx)` 返回（或 `ctx.onCleanup` 注册）清理函数，卸载/禁用/切换身份时自动调用；
- 迁移记录在 `plugin_migrations(plugin_id, version, applied_at)`；
- 卸载时的数据处理遵循 `data_scope`：`instance`（可导出副本/清空）、`identity`（共享数据保留）、`none`。
- 阶段 4 起，插件停用会持久化到 `plugin_state`，释放 `ctx` 的路由/服务/事件；重新启用时沿用已安装版本，不重复执行 `install`。

### 2.5 后端入口 `server.py`（阶段 3 实现约定）

宿主（`back_host.py`）扫描 `protocol: "back/3"` 的 manifest，按 `inject.plugins` 拓扑排序加载；缺少必需服务/插件时标记 `inactive` 并在诊断接口给出原因。`optional` 服务缺失时 `ctx.back.get(name)` 返回 `null`，且隔离上下文只能看到自己 inject 的服务。

后端 `ctx` 在生命周期导出 `register(ctx)` / `migrate(ctx, db)` / `install(ctx)` / `upgrade(ctx, from_version)` / `dispose(ctx)` 之外提供：

| 成员 | 说明 |
|---|---|
| `ctx.back.get(name)` | 获取自己 inject 的服务：`db`、`auth`、`events`、`storage`，或其它插件 `ctx.provide` 的服务 |
| `ctx.provide(name, api)` / `ctx.inject(name)` | 注册/获取服务（核心服务名不可覆盖） |
| `ctx.route(method, path, handler)` | 注册 `contributes.routes` 声明的路由，最终挂载到 `/api/plugins/<id>/...` |
| `ctx.on(event, handler)` / `ctx.emit(event, payload)` | 订阅/发送事件；自定义事件必须带 `<plugin-id>.` 命名空间并已声明 |
| `ctx.config.get/set/delete/all` | 读写 `plugin` / `user` / `instance` 作用域配置，持久化到 `plugin_config` |
| `ctx.onCleanup(fn)` | 注册释放函数，插件停用/卸载/宿主退出时逆序执行 |

路由处理器签名为 `handler(request)` 或 `handler(request, ctx)`，返回 dict/list（JSON 200）、字符串（文本 200）、`PluginHttpResponse`、`(status, payload[, headers])` 或 `None`（204）。路由鉴权按 manifest 的 `auth`（`session` 默认 / `admin` / `public`）检查。

宿主表（存在于每个工作区数据库）：`plugin_state`（启用状态/已安装版本/错误）、`plugin_migrations`（`plugin_id, version, applied_at`）、`plugin_config`。诊断接口 `GET /api/plugins` 返回协议版本、全部插件状态、`has_server`、路由及依赖信息与 `can_manage`。

**插件管理接口（阶段 4，仅管理员）**

| 方法与路径 | 说明 |
|---|---|
| `GET /api/plugins` | 列出全部 v3 插件；已登录用户可读，`can_manage` 标明管理员 |
| `PATCH /api/plugins/<id>` | 请求体 `{"enabled": true/false}`；停用会释放路由并持久化，被其它活动插件依赖时返回 `409` |
| `POST /api/plugins/<id>/_reload` | 释放当前实例后重新执行 `register`/`migrate`，不重置启用状态与安装版本 |

设置页不再展示「插件内核」诊断卡和「插件管理」列表（两者重复且对日常使用无益，已从设置页移除）；插件启停/重载能力保留在 `/api/plugins` 管理接口与 `window.Back.diagnostics()` 调试入口。停用某个 v3 模块后，前端再次加载 `/api/modules` 时会结合 `/api/plugins` 的启用状态隐藏该模块，刷新页面后生效。

## 3. 前端上下文 `ctx`

v3 插件导出：

```js
export default defineBackPlugin({
  id: 'notes',
  apply(ctx, config) {
    ctx.slot('identity.page', { render(root) { /* ... */ } });
    const off = ctx.on('task.created', (t) => { /* ... */ });
    ctx.onCleanup(off);
  }
});
```

`ctx` 在 v2（`api/identity/instance/settings/escape/toast/locale/updateSettings`）基础上新增：

| 成员 | 说明 |
|---|---|
| `ctx.back` | 内核只读句柄：`version`、`slot/listeners` 诊断 |
| `ctx.slot(name, def)` | 注册 UI 贡献，返回 disposer |
| `ctx.command(def)` | 注册命令面板命令 |
| `ctx.on(event, handler)` | 订阅事件（自动托管释放） |
| `ctx.emit(event, payload)` | 发事件（仅允许声明过的事件名） |
| `ctx.provide(name, api)` / `ctx.inject(name)` | 注册/获取服务（作用域隔离） |
| `ctx.icon(name)` | 统一图标库（禁止模块内联 emoji 充当 UI 图标） |
| `ctx.t(key, vars)` | 多语言文案（禁止硬编码界面文字） |
| `ctx.onCleanup(fn)` | 注册释放函数，卸载/重挂时统一执行 |

**兼容**：`api_version: 2` 的 `module.js` 由 v2 适配器包装成 `ctx`，`render/mount/update/destroy` 语义不变；删除模块仍调用 `exportData/importData/clearData`。

**v3 画布卡片写法（阶段 4 约定）**：卡片模块的 `client.js` 在 `apply(ctx)` 里把旧卡片实现挂到 `canvas.tile` 插槽的 `card` 字段：

```js
import impl from './module.js?v=1.2.0';
export default {
  id: 'progress',
  protocol: 'back/3',
  apiVersion: 3,
  apply(ctx) {
    ctx.slot('canvas.tile', { id: 'progress', card: impl });
  },
};
```

宿主通过 `backCore.resolveCard()` 解析该插槽并继续交给 `mountCard` 管理生命周期，因此 `module.js` 里的 `render/mount/update/destroy/exportData/importData/clearData` 与 v2 完全一致，迁移不改变模块行为。阶段 4 收尾已完成全部 22 个模块迁移（包括 `identity` / `learner` / `worker` 启动模块与 `remittance` 工具模块）；原 `module.js` 保留为共享实现并被 `client.js` 包装，v2 适配器保留用于第三方/旧清单兼容。

## 4. 事件与能力缝隙

命名：`<领域>.<动作>`，插件自定义事件必须带命名空间（`<plugin-id>.<event>`）。

核心事件（只读稳定）：

- `app.ready` / `theme.changed`
- `identity.opened` / `identity.updated`
- `module.added` / `module.removed` / `module.settings-changed`
- `task.created` / `task.updated` / `task.completed`
- `search.query`

## 5. 主题包（BACK Theme）

主题包就是一个插件，提交 `theme.json`：

```json
{
  "protocol": "back/3",
  "id": "paper-warm",
  "name": "暖纸",
  "mode": "light",
  "tokens": {
    "color.bg.canvas": "#faf9f7",
    "color.accent.primary": "#d6a152",
    "radius.lg": "18px",
    "shadow.md": "0 10px 32px rgba(83,64,35,.055)",
    "typography.font.sans": "Inter, \"PingFang SC\", sans-serif",
    "density.control": "40px",
    "motion.duration.base": "180ms"
  }
}
```

**Token 三层**

1. **原始色板** `--back-palette-*`：只出现在主题文件。
2. **语义 token** `--back-color-*` / `--back-radius-*` / `--back-shadow-*` / `--back-font-*` / `--back-space-*` / `--back-motion-*` / `--back-density-*` / `--back-layout-*`。
3. **组件 token** `--back-<component>-...`：只引用语义 token，不写裸值。

**红线**：外壳与模块 CSS 只允许 `var(--back-*)`，禁止裸 hex/rgb 与字面量圆角/阴影/字体；由 `scripts/back_token_audit.py` 检查。主题切换写入 `html[data-back-theme="<id>"]`，支持 `auto`（跟随系统）；设置页「外观」列出所有已安装主题包。

**安装位置（阶段2 实现）**：主题包放在仓库根目录 `themes/<id>/theme.json`（目录名必须等于 `id`），由服务端 `discover_themes()` 读取、`GET /api/themes`（需登录）返回；前端 `static/back-theme.js` 提供主题运行时，把 `tokens` 写入 `--back-*` 并同步桥接 `--wb-*` 旧变量，通过 `settings.appearance` 槽位渲染设置页「主题」列表。内置 `auto / light / night` 仍是基础外观模式；选中主题包时以主题包 `mode` 生效，再点内置模式或「默认」会清除主题包并恢复已保存的基础模式。

**主题包的界面皮肤（可选 `theme.css`）**：只靠 token 只能换配色和圆角，无法改变布局与组件形态；主题包目录下可放 `theme.css`，服务端 `GET /api/themes/<id>/theme.css`（需登录、`text/css`）提供，`discover_themes()` 在 `/api/themes` 的 `css` 字段返回其同源 URL。前端通过 `<link rel="stylesheet" id="back-theme-style">` 加载（遵守 CSP `style-src 'self'`，不能内联 `<style>`），切换或清除主题包时同步移除。皮肤规则必须用 `html[data-back-theme="<id>"]` 作用域，避免影响其他主题。参考 `themes/youtube/theme.css`：它覆盖顶栏/侧栏/搜索框/按钮/卡片/设置页/移动端布局，把工作台变成 YouTube 式壳层，而不只是红白配色。

**当前 token 状态**：`static/back-tokens.css` 已建立 `--back-*` 语义层；外壳基础样式、主样式和 22 个模块样式均已完成 token 化（非夜间规则裸色为 0，夜间专用规则保留 dark 覆盖；模块 JS 中仅保留少量数据色板/画布绘制常量）。圆角、字号、字体族、阴影、动效字面量已全部迁移到 `--back-radius-*` / `--back-font-size-*` / `--back-typography-font-*` / `--back-shadow-*` / `--back-motion-duration-*`。`scripts/back_token_audit.py` 的 literal token gate 通过：半径 0 / 阴影 0 / 字号 0 / 字体 0 / 动效 0；颜色审计剩余 hex 32 / rgb 3 均为夜间覆盖或 JS 常量。

## 6. 版本与兼容

- 协议版本写在 manifest `protocol`，破坏性变更才升 `back/4`；
- v2 模块通过适配器继续运行，`MODULE_DEVELOPMENT.md` 保留为旧文档，新插件开发以本文件为准；
- 迁移顺序：协议与盘点（阶段 0）→ 前端内核 + v2 适配器（阶段 1）→ token 化 + 主题包（阶段 2）→ 后端插件宿主（阶段 3）→ 插件管理界面与模块升级（阶段 4）。
- 阶段 4 已完成：后端启用/停用/重载接口与持久化、`resolveCard` v3 卡片桥接，以及全部 22 个模块的 `back/3` 入口升级；设置页的插件诊断/管理界面因重复且无用户价值已撤下。
