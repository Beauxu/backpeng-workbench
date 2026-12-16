# BACK 协议（back/3）

工作台（BACK）的插件协议。目标：**一切皆插件**——外壳、模块、设置面板、主题包都由同一套声明与上下文组合而成；同时保持现有 22 个 `api_version: 2` 模块零改动运行。

协议名：**BACK Protocol**，标识 `back/3`。插件称 **BACK 插件**，内核称 **BACK Core**，上下文对象叫 `ctx`（新字段以 `back` 命名空间分组）。

---

## 1. 插件目录结构

```
modules/<id>/
├── manifest.json     # 必填。协议声明（protocol: "back/3"）
├── module.js         # 兼容：api_version 2 的旧入口（由 v2 适配器加载）
├── client.js         # v3 前端入口：export default defineBackPlugin({...})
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

**UI 插槽（首批）**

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

**安装位置（阶段2 实现）**：主题包放在仓库根目录 `themes/<id>/theme.json`（目录名必须等于 `id`），由服务端 `discover_themes()` 读取、`GET /api/themes`（需登录）返回；前端 `static/back-theme.js` 提供主题运行时，把 `tokens` 写入 `--back-*` 并同步桥接 `--wb-*` 旧变量，通过 `settings.appearance` 槽位渲染设置页「外观」主题包列表。内置 `auto / light / night` 仍是基础外观模式；选中主题包时以主题包 `mode` 生效，再点内置模式或「默认外观」会清除主题包并恢复已保存的基础模式。

**当前 token 状态**：`static/back-tokens.css` 已建立 `--back-*` 语义层；第一批已迁移 base.css / modules.css / mobile.css / notifications.css / trusted-login.css / module-shell.css，第二批已迁移 app.css / components.css / module-canvas.css / canvas.css / control.css / toolbox.css（非夜间规则裸色为 0，夜间专用规则保留 dark 覆盖）。`scripts/back_token_audit.py` 最新结果：hex 1493 / rgb 198 / 半径 459 / 阴影 55 / 字号 1106 / 字体 8 / 动效 73，剩余几乎全部集中在 `modules/*/module.css` 与 `module.js` 内联样式，属下一批。

## 6. 版本与兼容

- 协议版本写在 manifest `protocol`，破坏性变更才升 `back/4`；
- v2 模块通过适配器继续运行，`MODULE_DEVELOPMENT.md` 保留为旧文档，新插件开发以本文件为准；
- 迁移顺序：协议与盘点（阶段 0）→ 前端内核 + v2 适配器（阶段 1）→ token 化 + 主题包（阶段 2）→ 后端插件宿主（阶段 3）→ 插件管理界面与模块升级（阶段 4）。
