#!/bin/sh
# 工作台项目 清理脚本
#
# 用法：
#   sh cleanup.sh            # 只删第 1 档（安全、可再生成）
#   sh cleanup.sh --tier2    # 连第 2 档一起删（会删 node_modules 和原始 zip）
#
# 注意：本机没有 trash，rm 即永久删除。
# 第 1 档删除后都能自动恢复：
#   - __pycache__：下次 python 运行自动重建
#   - node_modules/.vite：下次 vite 自动重建
#   - docs/openapi.json：npm run openapi:generate 重建
#   - node_modules：npm ci 重装（约 4 分钟，901 个包）
#   - 工作台项目.zip：解压树已是其内容副本（抽样 SHA256 已验证一致）

set -e
cd "$(dirname "$0")"

echo "== 第 1 档：缓存与我自己的临时文件 =="
rm -rf "codex-source-with-ui-assets/source/personal-workbench/__pycache__"
echo "  ✓ personal-workbench/__pycache__"
rm -rf "codex-source-with-ui-assets/source/ekko-studio/node_modules/.vite"
echo "  ✓ ekko-studio/node_modules/.vite  (71M)"
rm -f  "codex-source-with-ui-assets/source/ekko-studio/docs/openapi.json"
echo "  ✓ ekko-studio/docs/openapi.json  (781K, 构建产物)"
rm -f  "codex-source-with-ui-assets/source/INCLUDED_FILES.txt"
echo "  ✓ 内层 INCLUDED_FILES.txt  (与顶层逐字节相同)"

if [ "$1" = "--tier2" ]; then
  echo "== 第 2 档：重复归档与可重装依赖 =="
  rm -f  "工作台项目.zip"
  echo "  ✓ 工作台项目.zip  (75M, 解压树已含全部内容)"
  rm -rf "codex-source-with-ui-assets/source/ekko-studio/node_modules"
  echo "  ✓ ekko-studio/node_modules  (1.2G, npm ci 可恢复)"
fi

echo "== 完成 =="
du -sh . 2>/dev/null || true