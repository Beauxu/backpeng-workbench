# 模块开发指南

工作台的身份页是一个自由画布，画布上每个卡片都是一个「模块实例」。本文档教你怎么写一个新模块。

**30 秒上手：**

```bash
scripts/new-module.sh notes 便签     # 生成 modules/notes/（从 module-template/ 复制）
# 刷新预览 → 身份页 → 添加模块 → 就能看到「便签」，能直接用（内容自动保存）
```

`module-template/` 是一个**能跑的完整示例**（随手记），每个文件都有逐段注释。最快的学法：把它复制出来，照着改。

---

## 1. 模块的组成

```
modules/<id>/
├── manifest.json   # 声明：名字、图标、设置项、入口文件
├── module.js       # 逻辑（ES Module，默认导出一个对象）
└── module.css      # 样式（可选，manifest.style 指向它）
```

规则（服务端 `discover_modules()` 强制）：

- 目录名 == manifest 的 `id`，且只能含小写字母、数字、短横线；
- `entry`/`style` 必须是该目录下的单文件名（不允许子目录、不允许 `..`）；
- 模块只通过 `/modules/<id>/module.js?v=<version>` 加载，改完记得 bump `version`（缓存按 version 失效）。

## 2. module.js 契约

```js
export default {
  id: 'notes',            // 必须 == 目录名 == manifest.id
  apiVersion: 2,

  render(ctx) {           // 可选。返回一个 DOM 元素。同步、纯结构、不发请求
    const el = document.createElement('article');
    el.className = 'module-card';
    return el;
  },

  mount(element, ctx) {   // 可选。挂数据、绑事件
    // ...
    return () => {        // 返回清理函数：定时器/监听/连接都在这里释放
      clearInterval(timer);
    };
  },

  update(element, instance) {  // 可选。用户改设置后热更新；instance.config.settings 是新值
  },

  destroy() {},           // 可选。插件级清理（长连接/全局监听用）
};
```

运行时行为：模块被移除、切换身份、画布重绘时，会调 mount 的清理函数和/或 `destroy()`。**任何 setInterval/事件监听/AbortController 不释放 = 内存泄漏。**

## 3. ctx 全字段

| 字段 | 说明 |
|---|---|
| `ctx.api(url, method?, body?)` | 已鉴权的 fetch 封装；非 2xx 会 throw `{status, message}` |
| `ctx.identity` | 当前身份对象，`.id` 是数字 |
| `ctx.instance` | 当前实例记录，`.instance_id` 是全局唯一字符串（做数据 key 用它） |
| `ctx.settings` | 本实例的设置值（manifest 默认值 + 用户修改） |
| `ctx.escape(str)` | HTML 转义。**塞进 innerHTML 的数据必须过它** |
| `ctx.toast(msg, 'error'?)` | 右上角通知 |
| `ctx.locale` | 界面语言，如 `zh-CN` |
| `ctx.updateSettings(patch)` | 编程方式合并修改本实例设置 |

## 4. manifest.json 字段

| 字段 | 必填 | 说明 |
|---|---|---|
| `id` | ✅ | 模块 id（= 目录名） |
| `name` | ✅ | 显示名 |
| `version` | ✅ | 改了代码就 bump，前端缓存按它失效 |
| `description` | ✅ | 添加模块弹窗里的简介 |
| `kind` | ✅ | 目前用 `"card"` |
| `api_version` | ✅ | 写 `2` |
| `surface` | ✅ | `["identity"]`（技术上的可渲染范围，旧布局兼容用） |
| `placement` | ✅ | 严格归属：新模块只能从这些页面添加。除便签外只写一个；必须是 `surface` 的子集。 |
| `data_scope` | ✅ | 删除模块时数据怎么办：`instance`（本实例 KV/自定义数据，可保留副本）、`identity`（使用身份共享数据，移除模块不删数据）、`none`（只读视图）。 |
| `multiple` | ✅ | 同一身份能否加多个实例 |
| `default_size` | ✅ | `{"w":6,"h":8}`，网格单位 |
| `entry` | ✅ | `"module.js"` |
| `style` | | `"module.css"` |
| `settings` | | 设置项数组，见下节 |
| `icon` | | 图标名，见第 7 节 |

`surface` 与 `placement` 分开：`surface` 决定旧存档还能不能渲染，`placement` 决定“添加模块”里出不出现。新模块两者保持一致；只有历史兼容模块才让 `surface` 多留一个页面、`placement` 只留真正的归属。

## 5. 设置项类型（settings）

设置面板由运行时按 schema 自动生成，可选 `type`：

`text`、`textarea`、`number`、`range`（min/max/step）、`checkbox`、`select`（options）、`color`、`multiselect`（options 数组）、`order`（排序）、`schedule`（每周哪几天）、`time`、`date`

每个设置项：`{"key":"title","type":"text","label":"标题","default":"…"}`。
**红线：设置值不接受任意 HTML；渲染时必须当纯文本处理。**

## 6. 数据存储：三选一

### a) 通用实例 KV（推荐，零后端代码）

每个实例一个 JSON 文档（≤64KB），整体读、整体写：

```js
const ep = `/api/identities/${Number(ctx.identity.id)}/module-data/${encodeURIComponent(ctx.instance.instance_id)}`;
const res  = await ctx.api(ep);                          // GET → {data: <你存的>, updated_at}
await ctx.api(ep, 'PUT', { data: { text: '…' } });       // PUT 整体覆盖
```

适合：便签、计数器、小清单、配置类状态。不适合：大文档、需要部分更新/并发合并的场景。

如果模块用 b/c 但数据仍属于**单个实例**（例如习惯打卡），在 `module.js` 里实现
`exportData(ctx)` / `importData(ctx, data)` / `clearData(ctx)`，工作台删除模块时会
调用它们生成/恢复副本，而不是只读通用 KV。`data_scope` 必须写 `instance`；共享身份
数据写 `identity`，只读模块写 `none`。

### b) 复用现有领域 API

如果数据本质是任务/习惯这类已有领域，直接用 `/api/tasks`、`/api/identities/<id>/habits/...` 等现成接口（参考 `modules/tasks/module.js`）。好处：数据在「待办」等其他视图里也活着。

### c) 自定义后端端点

KV 不够用（要范围查询、聚合、定时任务）才走这条。参考 habits 的写法（`server.py` 里搜 `'/habits/'`）：

1. 在 `do_GET/do_PUT/...` 的 `/api/` 链里加路由（认证已统一处理，不用再调 require_auth）；
2. 权限校验照抄：`identity 存在 + canvas_store.find_instance(conn, identity_id, instance_id)`；
3. 表在 `initialize_db()` 里 `CREATE TABLE IF NOT EXISTS`；
4. 所有用户输入参数化查询，别拼 SQL。

## 7. 样式与图标

- 卡片骨架用 `.module-card` / `.module-card-head` / `.module-card-title`（圆角、边框、夜间模式都自带）；
- 私有 class 加模块前缀（如 `notes-`）；
- 颜色只用设计变量（`var(--text)`、`var(--surface)`、`var(--border)`、`var(--accent)` 等），**不写死色值**，否则夜间模式崩；
- 手机端：正文 ≥14px，输入控件 ≥16px（防 iOS 聚焦缩放），触控热区 ≥44px；
- 图标：`icon` 字段只能选 `static/module-canvas.js` 里 `MC_ICONS` 已有的（plus/settings/close/grip/layout/reset/tasks/progress/habits/materials/shortcuts/identity）。要新增图标：往 `MC_ICONS` 加一段 24×24 的 SVG path（只填 innerHTML，viewBox 由运行时统一）。

## 8. 安全红线（评审会卡这些）

1. 任何进入 `innerHTML` 的动态数据必须过 `ctx.escape()`；能写 `textContent` 就别写 `innerHTML`；
2. 模块 JS 只会从 `/modules/<id>/` 加载，不要试图从外部 URL import；
3. 后端端点必须校验实例归属（`_module_data_instance` 的模式），禁止越权读写他人身份；
4. 凭据/token 永远不进前端代码，一律放服务端数据目录（600 权限）。

## 9. 调试

- 预览环境开了 dev-reload：改 `server.py` 会自动重启（页面刷新即可）；改模块 JS/CSS 记得 bump manifest `version` 再强刷；
- 浏览器控制台搜「模块加载失败」能看到具体异常；
- 通用 KV 排错：直接 `curl -b cookiejar https://<host>/api/identities/<id>/module-data/<instance>`。

## 10. 提交前 checklist

- [ ] `id` == 目录名 == manifest.id == module.js 里的 id
- [ ] manifest `version` 已 bump
- [ ] 浅色 + 夜间两种模式都看过（颜色全走变量就不会崩）
- [ ] 手机宽度（≤768px）下字号/热区达标
- [ ] mount 里注册的每个监听器/定时器，清理函数里都释放了
- [ ] 所有动态数据过了 escape / textContent
- [ ] 数据读写用的是第 6 节三条路之一，没有私自发明存储
