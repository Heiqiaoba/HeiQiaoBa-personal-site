#!/bin/bash
# 生产图片备份：从 Cloudflare R2 桶逐对象下载到时间戳目录，并可选打包。
#
# 用法（wrangler 方式，需先 npx wrangler login 或设置 CLOUDFLARE_API_TOKEN）：
#   R2_BUCKET=heiqiaoba-images ./scripts/backup-r2.sh [输出目录]
#
# 也可改用 rclone（设置好 [r2] remote 后）：
#   R2_BACKEND=rclone RCLONE_REMOTE=r2:heiqiaoba-images ./scripts/backup-r2.sh [输出目录]
#
# 环境变量：
#   R2_BUCKET          桶名（默认 heiqiaoba-images）
#   R2_BACKEND         wrangler（默认）或 rclone
#   CLOUDFLARE_ACCOUNT_ID  wrangler 方式下可选，用于多账号切换
#   RCLONE_REMOTE      rclone 方式下的 remote:path
#   BACKUP_RETENTION_DAYS  可选，>0 时清理该天数前的 r2-backup-* 目录
#
# 恢复：把备份目录里的对象重新上传到 R2 桶即可：
#   wrangler: for f in <dir>/**; do npx wrangler r2 object put "$R2_BUCKET/<key>" --file="$f"; done
#   rclone:   rclone copy <dir> r2:heiqiaoba-images
#
# 安全：脚本不含任何硬编码密钥；凭据来自 wrangler / rclone 自身的登录态或环境变量。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${1:-$ROOT/backups}"
BUCKET="${R2_BUCKET:-heiqiaoba-images}"
BACKEND="${R2_BACKEND:-wrangler}"
STAMP="$(date +%Y%m%d-%H%M%S)"
DEST="$OUT_DIR/r2-backup-$STAMP"

mkdir -p "$DEST"

if [ "$BACKEND" = "rclone" ]; then
  REMOTE="${RCLONE_REMOTE:-r2:$BUCKET}"
  echo "==> 使用 rclone 从 $REMOTE 下载..."
  if ! command -v rclone >/dev/null 2>&1; then
    echo "错误：未找到 rclone。请先安装并配置 [r2] remote。" >&2
    exit 1
  fi
  rclone copy "$REMOTE" "$DEST" --transfers=4
else
  echo "==> 使用 wrangler 从 R2 桶 $BUCKET 下载..."
  if ! command -v npx >/dev/null 2>&1; then
    echo "错误：未找到 npx（需要 Node.js）。" >&2
    exit 1
  fi
  # 列出桶内所有对象 key
  keys=$(npx wrangler r2 object list "$BUCKET" --json 2>/dev/null \
    | grep -o '"key"[[:space:]]*:[[:space:]]*"[^"]*"' \
    | sed -E 's/.*"key"[[:space:]]*:[[:space:]]*"([^"]*)"/\1/')
  if [ -z "$keys" ]; then
    echo "桶内无对象（或读取失败），未下载任何文件。"
  else
    while IFS= read -r key; do
      [ -z "$key" ] && continue
      rel="${key#/}"
      mkdir -p "$DEST/$(dirname "$rel")"
      npx wrangler r2 object get "$BUCKET/$key" --file="$DEST/$rel" --silent
    done <<< "$keys"
    echo "下载对象数: $(printf '%s\n' "$keys" | grep -c .)"
  fi
fi

echo "✅ 备份完成: $DEST"

# 可选打包
if [ "${R2_ARCHIVE:-true}" = "true" ]; then
  tar czf "$DEST.tar.gz" -C "$OUT_DIR" "$(basename "$DEST")"
  echo "打包完成: $DEST.tar.gz"
fi

if [ "${BACKUP_RETENTION_DAYS:-0}" -gt 0 ] 2>/dev/null; then
  find "$OUT_DIR" -maxdepth 1 -name 'r2-backup-*' -mtime "+${BACKUP_RETENTION_DAYS}" -exec rm -rf {} +
  echo "已清理 ${BACKUP_RETENTION_DAYS} 天前的旧备份"
fi
