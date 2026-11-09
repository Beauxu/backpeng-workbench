# 身份模块化改造方案（去底板）

> 决策来源：Backpeng 2026-11-09
> 1. 周目标/进度移入模块；2. 待办是模块（新身份默认带一个，可移除）；3. 同一模块可多实例；
> 4. 习惯等模块内部的显示块也可移动调整；5. 保留自由画布，旧学习者/工作者并入；6. 不保留预设模板。

## 1. 目标与边界

身份（identity）退化成纯容器：名称、图标、颜色、描述。除此之外不再有固定底板、
固定统计头、固定角色页面。用户进入身份后看到的是自由画布；画布上每一个卡片都是一个
**可移除、可重复添加、可独立配置**的模块实例。

不在本期做：多用户协作、模块市场/第三方安装、完整离线编辑、Ekko 聊天重写。

## 2. 数据模型

### 2.1 identities

保留：`id / name / description / icon / color / created_at`。
`weekly_goal`、`module_id` 停止参与渲染与新建；保留列用于旧数据兼容，迁移完成后可再议删除。

新建身份不再选择模块，创建成功后在画布上自动创建一个 `tasks` 实例。

### 2.2 模块实例的真相源

沿用 v3 画布：`app_settings.canvas:identity:<id>` 中的 `layout.instances` 就是实例清单。

```json
{
  "version": 3,
  "canvas": {"id": "identity:12", "allow_overlap": false},
  "instances": [
    {
      "instance_id": "w_9f3c...",
      "type_id": "identity.habits",
      "config": {
        "label": "晨间阅读",
        "variant": "soft",
        "accent": "#e1b36d",
        "settings": {
          "habitName": "晨间阅读",
          "schedule": {"kind": "daily", "days": [1,2,3,4,5,6,7]},
          "views": ["checkin", "streak", "heatmap"],
          "blockOrder": ["checkin", "streak", "heatmap"]
        }
      },
      "desktop": {"x": 1, "y": 1, "w": 6, "h": 12, "z": 0},
      "mobile":  {"x": 1, "y": 1, "w": 12, "h": 12, "z": 0}
    }
  ]
}
```

选择画布作为实例真相源的原因：位置、尺寸、显隐、外观、业务配置已经在这里，新增一张
`identity_modules` 表会与画布产生双写和漂移。模块业务数据用 `(identity_id, instance_id)`
关联即可。删除实例时其业务数据保留（孤儿数据），后续可做清理任务，避免误删。

### 2.3 习惯日志

```sql
CREATE TABLE IF NOT EXISTS habit_logs (
  identity_id INTEGER NOT NULL REFERENCES identities(id) ON DELETE CASCADE,
  instance_id TEXT NOT NULL,
  log_date TEXT NOT NULL,              -- YYYY-MM-DD
  value INTEGER NOT NULL DEFAULT 1,    -- 0=未完成 1=完成；为将来的计数习惯留余地
  note TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  PRIMARY KEY (identity_id, instance_id, log_date)
);
CREATE INDEX IF NOT EXISTS idx_habit_logs_instance
  ON habit_logs(identity_id, instance_id, log_date);
```

一个 `habits` 实例 = 一个习惯（名称、频率、显示块都在 config.settings）。要多个习惯就
添加多个实例。这样实例之间完全独立，也符合“同一模块可多次添加”。

## 3. 模块 manifest v2

在现有字段上增量扩展，旧模块不填也能跑：

```json
{
  "id": "habits",
  "name": "习惯",
  "version": "1.0.0",
  "description": "打卡、连续天数、热力图",
  "entry": "module.js",
  "style": "module.css",
  "api_version": 2,
  "surface": ["identity"],
  "multiple": true,
  "default_size": {"w": 6, "h": 12},
  "settings": [
    {"key": "habitName", "type": "text", "label": "习惯名称", "max": 40, "default": "新习惯"},
    {"key": "schedule", "type": "schedule", "label": "重复", "default": {"kind": "daily", "days": [1,2,3,4,5,6,7]}},
    {"key": "views", "type": "multiselect", "label": "显示块",
     "options": ["checkin", "streak", "heatmap"], "default": ["checkin", "streak", "heatmap"]},
    {"key": "blockOrder", "type": "order", "label": "显示块顺序",
     "options": ["checkin", "streak", "heatmap"], "default": ["checkin", "streak", "heatmap"]}
  ],
  "views": [
    {"key": "checkin", "name": "今日打卡"},
    {"key": "streak", "name": "连续天数"},
    {"key": "heatmap", "name": "热力图"}
  ]
}
```

### 3.1 设置字段类型

`text / textarea / number / range / select / multiselect / checkbox / color / time / date /
schedule / order / list`。后端按 manifest 做白名单与类型校验；前端据此自动生成设置抽屉。
模块可以额外提供 `settings.js` 自定义面板，但首期不开放。

### 3.2 模块契约（api_version 2）

```js
export default {
  id: 'habits',
  apiVersion: 2,
  render(ctx) -> Element,        // 首次渲染；ctx = {instance, config, settings, locale, escape, api}
  update(ctx) -> void,           // 可选：配置变化后就地更新
  destroy() -> void,             // 可选：清理定时器/监听
  mount(root, ctx) -> cleanup    // 可选：渲染后绑定交互
}
```

宿主负责卡片外壳、拖动、缩放、设置抽屉、移除。模块只负责卡片内容。

## 4. 身份页结构

```
[身份头] 图标  名称  描述                    编辑
[画布工具栏] 电脑/手机布局 · 调整布局 · 添加模块 · 撤销/重做 · 恢复默认
[自由画布]
  ┌ tasks 卡片 ───────────┐  ┌ habits 卡片 ──────────┐
  │ 待办列表 + 周进度块    │  │ 今日打卡 / 连续 / 热力 │
  └───────────────────────┘  └───────────────────────┘
```

- 非编辑态：卡片直接展示，画布按保存的位置排布；不显示拖拽手柄。
- 编辑态：显示手柄、设置、移除、缩放手柄；支持拖动、键盘方向键、手机上下拖动排序。
- “添加模块”打开模块库：显示名称、描述、缩略图；`multiple=false` 且已存在时置灰。
- 空画布：居中引导“添加第一个模块”，新身份默认已有一个待办实例。
- 身份头只保留名称/描述/编辑；周目标、完成率、剩余数不再固定在头上。

## 5. 设置抽屉

每个实例的设置分三栏（小屏为纵向）：

1. **内容**：由 manifest.settings 自动生成。习惯模块包含名称、重复规则、显示块多选、显示块顺序。
2. **显示块**：可勾选显示块，并可拖动排序；保存到 `config.settings.views / blockOrder`。
3. **外观**：现有 `variant / accent / background / backgroundNight / radius / opacity`。
4. **行为**：锁定位置、锁定尺寸、桌面/手机隐藏。

“内容”改动保存后调用模块 `update()`；外观改动实时预览；取消恢复原值。

### 5.1 习惯模块内部显示块

打卡、连续天数、热力图是三个独立块，按 `blockOrder` 纵向排列。编辑态下每块有拖拽手柄，
可上下移动；顺序保存到 `config.settings.blockOrder`。勾选/取消只影响显示，不删日志。
热力图按周一开始，最近 12 周；连续天数按 schedule 计算。

## 6. 迁移

### 6.1 通用身份（module_id = identity）

旧画布键 → 新实例：

| 旧 | 新 | 说明 |
|---|---|---|
| summary | progress | 周进度卡片，config.weeklyGoal = 旧 weekly_goal |
| tasks | tasks | 任务列表 |
| plan | progress | 第二张进度卡片，可移除 |

旧布局没有画布时：创建一个 `tasks` 实例（新身份默认行为）。

### 6.2 工作者（module_id = worker）

内容与通用身份相同，按 6.1 迁移，然后 `module_id` 置为 `identity`。

### 6.3 学习者（module_id = learner）— 第二阶段

旧页面四块：进度、安排/待办、快捷访问、课程资料/考试里程碑。目标拆成：

- `progress`：周进度
- `tasks`：安排与待办
- `shortcuts`：快捷访问
- `materials`：课程资料
- `exams`：考试计划与里程碑

第一阶段先保留 learner 旧页面不切，避免一次性搬 800 行；第二阶段按上述拆分，迁完后
`module_id` 置为 `identity`。学习相关接口的 `i.module_id='learner'` 守卫改为
“该身份存在 learning 相关实例”。

## 7. 分期与验收

### Phase 1（本次）

- 方案文档
- 后端：manifest v2、画布多实例、习惯日志表与 API、通用/worker 身份默认布局
- 前端：identity 页动态画布、模块库、设置抽屉、实例加载/卸载
- 模块：tasks、progress、habits
- 迁移：generic + worker
- 验收：新建身份自动有待办；添加两个习惯实例互不影响；习惯可打卡/连续/热力图；
  设置里能改名称/重复/显示块/顺序；画布拖动缩放保存；手机布局正常；旧 learner 页面不受影响

### Phase 2

- learner 页面拆分迁移
- goals / focus / notes 模块
- 旧 `module_id` 彻底停用

### Phase 3

- 模块级数据导出/清理
- 身份复制/模板（用户明确不要预设，仅作为复制当前身份的可选能力，默认不出现）

## 8. 风险与约束

- 画布 `config.settings` 容量上限从 8KB 提高到 16KB，仍做严格白名单。
- 重复实例的 `instance_id` 必须由服务端/浏览器生成且全局唯一；布局校验按实例而非类型。
- 删除实例不删业务数据，避免误删；后续提供显式清理。
- 模块 JS 只能从 `/modules/<id>/` 加载，设置 schema 不接受任意 HTML。
- 手机端：设置抽屉全屏、输入控件 ≥16px、触控热区 ≥44px。