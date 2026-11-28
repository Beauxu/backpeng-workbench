#!/bin/sh
# 预览环境一键拉起（幂等）：Ekko 18782 + 工作台 8090 + cloudflare 隧道。
# 所有数据都落在 <项目>/.preview/ 下（NAS 持久化），不再用 /tmp：
# 宿主/沙箱重启后账号、设备信任、Ekko 会话都还在，不用重新创建账号。
set -u

ROOT=$(cd "$(dirname "$0")" && pwd)
PREVIEW="$ROOT/.preview"
EKKO_SRC="$ROOT/codex-source-with-ui-assets/source/ekko-studio"
WB_SRC="$ROOT/codex-source-with-ui-assets/source/personal-workbench"
VENV="$PREVIEW/venv"
CF="$PREVIEW/bin/cloudflared"

# Ekko 的 app home 必须是 <PREVIEW>/studio：工作台里的 ekko_sso._app_home() = $WORKBENCH_EKKO_DATA_DIR/studio，
# 两边不是同一个目录就拿不到同一个 .token，SSO 换票会 400 "Invalid request"。
EKKO_HOME="$PREVIEW/studio"
mkdir -p "$PREVIEW/logs" "$PREVIEW/wb-data" "$EKKO_HOME" "$PREVIEW/bin" "$EKKO_HOME/hermes-home"

# Hermes 频道网关：Ekko 只有在 app config 里显式开启 gatewayAutoStart 时才会拉起
# Hermes gateway（频道收消息进程）。扫码配置的微信/Telegram 等频道没有它就不会收到消息。
/usr/bin/python3 - "$EKKO_HOME/config.json" <<'PY'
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
    with open(p, 'w', encoding='utf-8') as fh:
        json.dump(d, fh, ensure_ascii=False, indent=1)
        fh.write('\n')
    print('[preview] 已开启 Hermes gateway 自动启动')
PY

# 共享签名密钥：Ekko 与工作台都读这个文件，缺失时工作台直接 400。
if [ ! -s "$EKKO_HOME/.token" ]; then
  /usr/bin/python3 - "$EKKO_HOME/.token" <<'PY'
import os, secrets, sys
p = sys.argv[1]
with open(p, 'w', encoding='utf-8') as fh:
    fh.write(secrets.token_hex(32))
os.chmod(p, 0o600)
PY
fi

port_up() {
  curl -s -o /dev/null --max-time 2 "http://127.0.0.1:$1/" && return 0
  return 1
}

# 1) Ekko（预览实例，数据目录 = .preview/ekko-home）
if ! port_up 18782; then
  echo "[preview] 启动 Ekko :18782"
  # 能力中枢 MCP：Ekko 以 stdio 子进程方式跑工作台的 control.mcp_server
  ( cd "$EKKO_SRC" && setsid env PORT=18782 HERMES_WEB_UI_HOME="$EKKO_HOME" \
      HERMES_HOME="$EKKO_HOME/hermes-home" \
      PYTHONPATH= \
      PYTHONHOME= \
      WORKBENCH_CONTROL_SRC="$WB_SRC" \
      WORKBENCH_CONTROL_URL="http://127.0.0.1:8090" \
      WORKBENCH_CONTROL_TOKEN_FILE="$PREVIEW/wb-data/control.token" \
      WORKBENCH_CONTROL_PYTHON="/usr/bin/python3" \
      node dist/server/index.js >> "$PREVIEW/logs/ekko-18782.log" 2>&1 & )
fi

# 2) 工作台（数据目录 = .preview/wb-data）
if [ ! -x "$VENV/bin/python" ]; then
  echo "[preview] 创建 venv 并安装依赖"
  /usr/bin/python3 -m venv "$VENV" || exit 1
  "$VENV/bin/pip" install -q --disable-pip-version-check -r "$WB_SRC/requirements.txt" || exit 1
fi
if ! port_up 8090; then
  echo "[preview] 启动工作台 :8090"
  ( cd "$WB_SRC" && setsid env PORT=8090 WORKBENCH_DEV_RELOAD=1 \
      WORKBENCH_DATA_DIR="$PREVIEW/wb-data" \
      WORKBENCH_TRUSTED_PROXIES=127.0.0.1 \
      WORKBENCH_EKKO_DATA_DIR="$PREVIEW" \
      WORKBENCH_EKKO_DIR="$EKKO_SRC" \
      "$VENV/bin/python" server.py >> "$PREVIEW/logs/wb-8090.log" 2>&1 & )
fi

# 3) EkkoHand hub + 本机设备 agent（容器虚拟桌面）
# hub 只提供 /health，没有 /，所以不能用 port_up 判断。
hub_up() {
  curl -s -o /dev/null --max-time 2 "http://127.0.0.1:8770/health" && return 0
  return 1
}

if ! hub_up; then
  echo "[preview] 启动 EkkoHand hub :8770"
  ( cd "$ROOT" && setsid python3 hand/hub.py >> "$PREVIEW/logs/hand-hub.log" 2>&1 & )
  sleep 2
fi
# 设备 agent：凭据在 /root/.ekkohand/device.json（容器重建会丢，丢了就跳过并提示重新配对）
if [ -f /root/.ekkohand/device.json ] && ! pgrep -f "[h]and/agent.py --state /root/.ekkohand" >/dev/null 2>&1; then
  echo "[preview] 启动 EkkoHand 设备 agent"
  ( cd "$ROOT" && setsid python3 hand/agent.py --state /root/.ekkohand/device.json \
      --hub http://127.0.0.1:8770 >> "$PREVIEW/logs/hand-agent.log" 2>&1 & )
  sleep 2
elif [ ! -f /root/.ekkohand/device.json ]; then
  echo "[preview] 提示：/root/.ekkohand/device.json 不存在，hand 设备需重新配对"
fi

# 3.5) OKX 因子影子扫描（2026-11-20 从生产 47.88.53.79 迁出）
# 只读观测任务，三个间隔（5m/15m/24h）由 runner.py 并行调度；数据与全量历史都在本地，
# 生产通过 https://preview.backpeng.cv/api/shadow/* 只读，不落盘。
SHADOW_DIR="$ROOT/trading-shadow"
if [ -f "$SHADOW_DIR/runner.py" ] && ! pgrep -f "[t]rading-shadow/runner.py" >/dev/null 2>&1; then
  echo "[preview] 启动因子扫描 runner"
  ( cd "$SHADOW_DIR" && setsid python3 "$SHADOW_DIR/runner.py" >> runner.out 2>&1 & )
  sleep 2
fi

# 4) cloudflared 隧道（指向工作台；/ekko/ 由工作台反代到 18782）
# 首选固定域名的 named tunnel：地址恒为 https://preview.backpeng.cv/，
# tunnel id 8e3a912b-b19b-444e-86e6-b4c3fbffb4cd，配置在 /root/.cloudflared/config.yml。
# 凭据不存在时回退到 quick tunnel（地址随机，仅作兜底）。
NAMED_TUNNEL="workbench-preview"
NAMED_CONF="$PREVIEW/cloudflared/config.yml"
PUBLIC_URL=""
if [ -s "$NAMED_CONF" ]; then
  if ! ps -eo args 2>/dev/null | grep -q "[c]loudflared tunnel .*run $NAMED_TUNNEL"; then
    echo "[preview] 启动 named tunnel（preview.backpeng.cv）"
    setsid "$CF" tunnel --config "$NAMED_CONF" run "$NAMED_TUNNEL" >> "$PREVIEW/logs/tunnel-named.log" 2>&1 &
    sleep 8
  fi
  PUBLIC_URL="https://preview.backpeng.cv"
else
  if ! ps -eo args 2>/dev/null | grep -q "[c]loudflared tunnel --url http://127.0.0.1:8090"; then
    echo "[preview] 启动 cloudflared 快速隧道（兜底）"
    setsid "$CF" tunnel --url http://127.0.0.1:8090 --no-autoupdate \
      >> "$PREVIEW/logs/tunnel.log" 2>&1 &
    sleep 10
  fi
  PUBLIC_URL=$(grep -o "https://[a-z0-9-]*\.trycloudflare\.com" "$PREVIEW/logs/tunnel.log" 2>/dev/null | tail -1)
fi

sleep 2
echo "Ekko      : http://127.0.0.1:18782 ($(port_up 18782 && echo up || echo DOWN))"
echo "工作台    : http://127.0.0.1:8090 ($(port_up 8090 && echo up || echo DOWN))"
echo "公网入口  : ${PUBLIC_URL:-隧道未就绪，看 $PREVIEW/logs/tunnel.log}"
echo "EkkoHand  : http://127.0.0.1:8770 ($(hub_up && echo up || echo DOWN))"