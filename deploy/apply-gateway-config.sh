#!/bin/sh
# 生产机执行（幂等）：保证 Hermes 频道网关（微信/Telegram 等）可用。
#
# 背景：Ekko 的频道配置只负责把凭据写进 hermes-home/.env，
# 真正收消息要靠 Hermes gateway 常驻进程。以下三处任一缺失，扫码"配置成功"
# 之后微信/Telegram 发消息都不会有任何反应：
#   1. start-stack.sh 里不能有 HERMES_WEB_UI_DISABLE_GATEWAY_AUTOSTART
#   2. <studio>/config.json 必须 gatewayAutoStart.enabled = true
#   3. hermes-home/.env 必须有平台白名单（否则入站被 Unauthorized 拒绝）
#
# 用法（生产机）：sh /srv/workbench/personal-workbench/deploy/apply-gateway-config.sh
set -eu

WB="${WB:-/srv/workbench/personal-workbench}"
STUDIO="${STUDIO:-/srv/workbench/ekko-data/studio}"
HERMES_HOME="${HERMES_HOME:-/srv/workbench/ekko-data/hermes-home}"
CHANGED=0

# 1) start-stack.sh 不得禁用 gateway 自动启动
STACK="$WB/scripts/start-stack.sh"
if [ -f "$STACK" ] && grep -q "HERMES_WEB_UI_DISABLE_GATEWAY_AUTOSTART" "$STACK"; then
  echo "[fix] 移除 $STACK 中的 HERMES_WEB_UI_DISABLE_GATEWAY_AUTOSTART"
  python3 - "$STACK" <<'PY'
import sys
p = sys.argv[1]
with open(p, encoding='utf-8') as fh:
    lines = fh.readlines()
kept = [l for l in lines if 'HERMES_WEB_UI_DISABLE_GATEWAY_AUTOSTART' not in l]
with open(p, 'w', encoding='utf-8') as fh:
    fh.writelines(kept)
print(f'  删除 {len(lines) - len(kept)} 行')
PY
  CHANGED=1
fi

# 2) app config 开启 gatewayAutoStart
python3 - "$STUDIO/config.json" <<'PY'
import json, os, sys
p = sys.argv[1]
d = {}
if os.path.exists(p) and os.path.getsize(p):
    try:
        with open(p, encoding='utf-8') as fh:
            d = json.load(fh) or {}
    except Exception:
        d = {}
g = d.get('gatewayAutoStart')
if not isinstance(g, dict) or g.get('enabled') is not True:
    d['gatewayAutoStart'] = {'enabled': True}
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, 'w', encoding='utf-8') as fh:
        json.dump(d, fh, ensure_ascii=False, indent=1)
        fh.write('\n')
    print('[fix] 已开启 gatewayAutoStart')
else:
    print('[ok] gatewayAutoStart 已开启')
PY

# 3) 微信 DM 白名单：只允许 bot 主人本人，别的不放行
ENV_FILE="$HERMES_HOME/.env"
if [ -f "$ENV_FILE" ] && grep -q "^WEIXIN_TOKEN=" "$ENV_FILE"; then
  if ! grep -q "^WEIXIN_DM_POLICY=" "$ENV_FILE"; then
    printf 'WEIXIN_DM_POLICY=allowlist\n' >> "$ENV_FILE"
    echo "[fix] 写入 WEIXIN_DM_POLICY=allowlist"
    CHANGED=1
  fi
  if ! grep -q "^WEIXIN_ALLOWED_USERS=" "$ENV_FILE"; then
    echo "[warn] 缺少 WEIXIN_ALLOWED_USERS。请用 bot 主人自己的微信 user id 追加一行：" >&2
    echo "       WEIXIN_ALLOWED_USERS=<你的微信 user id>@im.wechat" >&2
    CHANGED=1
  fi
  chmod 600 "$ENV_FILE"
fi

if [ "$CHANGED" = "1" ]; then
  echo "[next] 需要重启生效：systemctl restart wb-stack（~24s 中断）"
else
  echo "[done] 配置已就绪，无需重启"
fi