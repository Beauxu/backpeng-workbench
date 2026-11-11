#!/usr/bin/env bash
# 新模块脚手架生成器
#
# 用法：
#   scripts/new-module.sh <module-id> [中文名]
#   例： scripts/new-module.sh notes 便签
#
# 做的事：
#   1. 校验 id（小写字母/数字/短横线，且未被占用）
#   2. 把 module-template/ 复制为 modules/<id>/
#   3. 改写 manifest.json 里的 id / name / description
# 之后重启预览即可在「添加模块」里看到它（预览开了 dev-reload，通常保存即生效）。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
TEMPLATE="$ROOT/module-template"
TARGET_PARENT="$ROOT/modules"

if [ $# -lt 1 ]; then
  echo "用法: $0 <module-id> [中文名]" >&2
  echo "  id 规则: 小写字母开头，只含小写字母、数字、短横线（与目录名一致）" >&2
  exit 1
fi

MODULE_ID="$1"
MODULE_NAME="${2:-$MODULE_ID}"

# id 必须满足 server.py discover_modules() 的校验：replace('-','').isalnum()
if ! printf '%s' "$MODULE_ID" | grep -qE '^[a-z][a-z0-9-]*$'; then
  echo "错误: id '$MODULE_ID' 不合法（小写字母开头，只含小写字母、数字、短横线）" >&2
  exit 1
fi

TARGET="$TARGET_PARENT/$MODULE_ID"
if [ -e "$TARGET" ]; then
  echo "错误: modules/$MODULE_ID 已存在" >&2
  exit 1
fi

cp -r "$TEMPLATE" "$TARGET"

# 用 python 改 JSON，避免 sed 处理中文/转义的坑
python3 - "$TARGET/manifest.json" "$MODULE_ID" "$MODULE_NAME" <<'PY'
import json, sys
path, module_id, module_name = sys.argv[1], sys.argv[2], sys.argv[3]
manifest = json.load(open(path, encoding='utf-8'))
manifest['id'] = module_id
manifest['name'] = module_name
manifest['description'] = f"{module_name} 模块（由 new-module.sh 生成，记得改这段描述）"
json.dump(manifest, open(path, 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
PY

# module.js 里的 id 也要跟着改
python3 - "$TARGET/module.js" "$MODULE_ID" <<'PY'
import sys, re
path, module_id = sys.argv[1], sys.argv[2]
src = open(path, encoding='utf-8').read()
src = src.replace("id: 'scratchpad'", f"id: '{module_id}'", 1)
open(path, 'w', encoding='utf-8').write(src)
PY

cat <<EOF
完成：modules/$MODULE_ID/ 已生成。
下一步：
  1. 预览环境刷新身份页 → 「添加模块」里应该能看到「$MODULE_NAME」
  2. 开始改：modules/$MODULE_ID/module.js（逻辑）/ module.css（样式）/ manifest.json（设置项）
  3. 文档：MODULE_DEVELOPMENT.md
EOF
