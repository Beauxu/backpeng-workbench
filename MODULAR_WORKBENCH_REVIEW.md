# 模块化改造验收重点（只读审计结果）

1. layout.js缓存/保存队列原先只以moduleId为键；必须加账号/会话代际，退出使排队保存失效，不能A退出后用B cookie提交A布局。
2. showAuth/退出统一清理 activeModule、overview、toolbox，递增generation防止晚到import挂载。
3. learner重要节点原来在.module-content外，必须单独成为模块；所有await后的UI写入检查disposed；早退必须清理milestoneCleanup。
4. toolbox 45秒refresh全量innerHTML会清空文字/文件选择/焦点并破坏画布；周期刷新改为局部，保留输入节点。
5. 所有canvas查询用db_connect账号上下文，不能全局DB_PATH。普通账号catalog过滤，PUT再校验服务模块权限。
6. 验收包含v2迁移、空画布持久化、模板跟随和独立身份、跨账号切换、手机宽度位置重叠、保存失败、同类型重复实例策略、模块删除不删除业务数据。
