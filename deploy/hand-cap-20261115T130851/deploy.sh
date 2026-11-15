#!/bin/sh
# 生产端执行：为 hand 增加能力中枢接入（manifest + handlers + 截图 TTL）
# 用法：在服务器上 sh deploy.sh [--restart-ekko]
# 规矩：先备份、增量替换、内容校验、py_compile、重启工作台、健康检查
set -eu

PKG=$(cd "$(dirname "$0")" && pwd)
RESTART_EKKO=0
[ "${1:-}" = "--restart-ekko" ] && RESTART_EKKO=1

log() { echo "[deploy] $*"; }
die() { echo "[deploy][ERROR] $*" >&2; exit 1; }

# ---------- 1. 定位目标 ----------
MANIFEST=$(find /srv /opt /root /home -maxdepth 5 -path '*personal-workbench/control/manifest.py' 2>/dev/null | head -1)
[ -n "$MANIFEST" ] || die "找不到 personal-workbench/control/manifest.py，请手动指定路径"
CONTROL_DIR=$(dirname "$MANIFEST")
WB_ROOT=$(dirname "$CONTROL_DIR")
log "工作台根目录: $WB_ROOT"

HAND_MCP=$(find /srv /opt /root /home -maxdepth 5 -path '*hand/mcp_server.py' 2>/dev/null | grep -v personal-workbench | head -1)
[ -n "$HAND_MCP" ] || log "警告：未找到 hand/mcp_server.py，将跳过该项（不影响能力中枢接入）"

# ---------- 2. 备份 ----------
TS=$(date -u +%Y%m%dT%H%M%SZ)
BK="/srv/workbench/backups/hand-cap-$TS"
mkdir -p "$BK/control"
cp -a "$CONTROL_DIR/manifest.py" "$BK/control/manifest.py"
cp -a "$CONTROL_DIR/handlers.py" "$BK/control/handlers.py"
[ -n "$HAND_MCP" ] && cp -a "$HAND_MCP" "$BK/mcp_server.py"
log "已备份到 $BK"

# ---------- 3. 落地（先编译到临时文件，通过再替换） ----------
for f in manifest.py handlers.py; do
  cp "$PKG/control/$f" "$CONTROL_DIR/.$f.new"
done
command -v python3 >/dev/null || die "缺 python3"
python3 -m py_compile "$CONTROL_DIR/.manifest.py.new" "$CONTROL_DIR/.handlers.py.new" \
  || die "py_compile 失败，已中止（生产文件未改动）"
mv "$CONTROL_DIR/.manifest.py.new" "$CONTROL_DIR/manifest.py"
mv "$CONTROL_DIR/.handlers.py.new" "$CONTROL_DIR/handlers.py"
log "manifest.py / handlers.py 已更新"

if [ -n "$HAND_MCP" ]; then
  cp "$PKG/mcp_server.py" "$HAND_MCP.new"
  python3 -m py_compile "$HAND_MCP.new" || die "mcp_server.py py_compile 失败（前两项已落地）"
  mv "$HAND_MCP.new" "$HAND_MCP"
  log "hand/mcp_server.py 已更新"
fi

# ---------- 4. 内容校验 ----------
log "落地后 sha256："
sha256sum "$CONTROL_DIR/manifest.py" "$CONTROL_DIR/handlers.py" $( [ -n "$HAND_MCP" ] && echo "$HAND_MCP" )

# ---------- 5. 重启工作台 ----------
SVC=$(systemctl list-units --type=service --all --no-legend 2>/dev/null | awk '{print $1}' | grep -Ei 'workbench|wb-stack' | head -1)
if [ -n "$SVC" ]; then
  log "重启服务: $SVC"
  systemctl restart "$SVC"
  sleep 8
  systemctl is-active "$SVC" || die "服务未起来，回滚: cp -a $BK/control/. $CONTROL_DIR/"
else
  log "未找到 systemd 服务，请手动重启工作台后继续"
fi

# ---------- 6. 健康检查 ----------
CODE=$(curl -s -o /dev/null -w '%{http_code}' --max-time 8 http://127.0.0.1:${WB_PORT:-41389}/ || true)
log "工作台 / -> HTTP $CODE"
T="/srv/workbench/wb-data/control.token"
if [ -f "$T" ]; then
  N=$(curl -s --max-time 8 -H "Authorization: Bearer $(cat "$T")" http://127.0.0.1:${WB_PORT:-41389}/api/control/manifest \
      | grep -o 'hand\.screenshot' | head -1)
  [ -n "$N" ] && log "能力清单已包含 hand.screenshot ✓" || log "警告：能力清单未出现 hand.screenshot，请检查"
fi

# ---------- 7. Ekko 重启（MCP 工具列表有缓存，必须重启才可见） ----------
if [ "$RESTART_EKKO" = "1" ]; then
  ESVC=$(systemctl list-units --type=service --all --no-legend 2>/dev/null | awk '{print $1}' | grep -Ei 'ekko' | head -1)
  if [ -n "$ESVC" ]; then
    log "重启 Ekko: $ESVC"
    systemctl restart "$ESVC"
    sleep 10
    systemctl is-active "$ESVC" || log "警告：Ekko 服务异常"
  else
    log "未找到 Ekko 服务，请按现有方式重启 Ekko 进程"
  fi
else
  log "提示：未重启 Ekko。MCP 子进程启动时才拉取工具清单，模型要看到 hand 工具必须重启 Ekko（加 --restart-ekko）"
fi

log "完成。回滚：rm -rf 落地文件后用 $BK 恢复"