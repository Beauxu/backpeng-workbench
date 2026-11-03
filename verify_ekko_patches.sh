#!/bin/sh
# Ekko 补丁校验：同步生产前 / 重新构建后跑一遍
# 用法：
#   ./verify_ekko_patches.sh                       # 只校验源码
#   ./verify_ekko_patches.sh path/to/server/index.js   # 源码 + 产物
set -u
ROOT="工作台项目/codex-source-with-ui-assets/source/ekko-studio"
TOOLS="$ROOT/packages/ekko-agent/src/memory/tools.ts"
SEC="$ROOT/packages/server/src/modules/studio/middleware/security.ts"
FAIL=0

chk_eq() { # 描述 期望 实际
  if [ "$2" = "$3" ]; then echo "  ok   $1 ($3)"; else echo "  FAIL $1 期望 $2 实际 $3"; FAIL=1; fi
}
chk_ge() { # 描述 最小 实际
  if [ "$3" -ge "$2" ]; then echo "  ok   $1 ($3)"; else echo "  FAIL $1 期望 >=$2 实际 $3"; FAIL=1; fi
}

echo "== 源码"
[ -f "$TOOLS" ] || { echo "  FAIL 找不到 $TOOLS"; exit 1; }
[ -f "$SEC" ]   || { echo "  FAIL 找不到 $SEC"; exit 1; }
chk_eq "P1 tools.ts 空 schema 残留" 0 "$(grep -c 'valueJson: {}' "$TOOLS")"
chk_ge "P1 tools.ts 带 type 的 valueJson" 4 "$(grep -c "type: \['string', 'number', 'boolean', 'object', 'array'\]" "$TOOLS")"
chk_eq "P2 security.ts SAMEORIGIN" 1 "$(grep -c "X-Frame-Options', 'SAMEORIGIN'" "$SEC")"
chk_eq "P2 security.ts frame-ancestors self" 1 "$(grep -c "frame-ancestors 'self'" "$SEC")"

if [ $# -ge 1 ]; then
  ART="$1"
  echo "== 产物 $ART"
  [ -f "$ART" ] || { echo "  FAIL 找不到产物"; exit 1; }
  chk_eq "P1 产物 空 schema 残留" 0 "$(grep -c 'valueJson:{}' "$ART" || true)"
  N_SAME=$(grep -F -o 'X-Frame-Options","SAMEORIGIN"' "$ART" | wc -l | tr -d ' ')
  N_SELF=$(grep -F -o "frame-ancestors 'self'" "$ART" | wc -l | tr -d ' ')
  N_DENY=$(grep -F -o 'X-Frame-Options","DENY"' "$ART" | wc -l | tr -d ' ')
  chk_ge "P2 产物 SAMEORIGIN" 1 "$N_SAME"
  chk_ge "P2 产物 frame-ancestors self" 1 "$N_SELF"
  chk_eq "产物中不应再有 DENY 安全头" 0 "$N_DENY"
fi

if [ "$FAIL" -eq 0 ]; then echo "== ALL OK"; else echo "== 有失败项，不要同步生产"; fi
exit "$FAIL"