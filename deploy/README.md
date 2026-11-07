# deploy/ — 生产环境配置文件基线

同步/重装生产之后跑一次，避免下面这些"只存在于生产机本地、不在本仓库"的配置被回退。

| 文件 | 生产路径 | 说明 |
|---|---|---|
| `prod/start-stack.sh` | `/srv/workbench/personal-workbench/scripts/start-stack.sh` | 全栈启动脚本基线（169 行，2026-11-08 从生产取回） |
| `prod/studio-config.json` | `/srv/workbench/ekko-data/studio/config.json` | Ekko app config，只含 `gatewayAutoStart` |
| `apply-gateway-config.sh` | 在生产机执行 | 幂等修补上面两处 + `hermes-home/.env` 白名单 |

## 为什么需要

Ekko 的「频道」页只负责**保存凭据**（`hermes-home/.env` 的 `WEIXIN_*` / `TELEGRAM_*` …），
真正收消息的是 Hermes **gateway 常驻进程**。以下任一缺失，扫码显示"配置成功"，但对方发消息无反应：

1. `start-stack.sh` 里存在 `HERMES_WEB_UI_DISABLE_GATEWAY_AUTOSTART=1` → bootstrap 直接跳过 gateway；
2. `<studio>/config.json` 没有 `gatewayAutoStart.enabled = true` → 即使没被禁用也不启动任何 profile；
3. `hermes-home/.env` 没有平台白名单 → 入站消息被 `Unauthorized user` 丢弃（微信适配器默认 `dm_policy=pairing`）。

## 内存前提

gateway 常驻约 300–400MB。生产 `wb-stack` 上限为此从 `MemoryHigh=1.2G / MemoryMax=1.4G`
调到 `1.9G / 2.3G`（`/etc/systemd/system.control/wb-stack.service.d/`）。
机器总内存 3.5G，若将来再加常驻服务，先看 `systemctl show wb-stack -p MemoryCurrent`。

## 微信（iLink）已知限制

- 微信侧身份是 **iLink bot**（示例 `41cc0d31`），不是个人微信号；普通微信群拉不进去、`@` 也收不到。
- 群里收不到时是腾讯 iLink 侧不投递群事件，不是 Hermes 的问题；`WEIXIN_GROUP_POLICY` 改也没用。
- 换微信账号重新扫码后，`WEIXIN_ALLOWED_USERS` 里的旧 id 要一并更新，否则又变 Unauthorized。

## 同步时注意

如果同步流程是"全量覆盖 `personal-workbench/`"或覆盖 `scripts/`，跑完后必须：

```sh
sh /srv/workbench/personal-workbench/deploy/apply-gateway-config.sh
systemctl restart wb-stack
```

只覆盖 `dist/`、`static/` 的增量同步不需要这一步。