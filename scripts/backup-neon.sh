#!/bin/bash
# 生产数据库备份：从 Neon（或任意 PostgreSQL）用 pg_dump 导出逻辑备份。
#
# 用法：
#   DATABASE_URL='postgresql://user:pass@ep-xxx.neon.tech/neondb?sslmode=require' \
#     ./scripts/backup-neon.sh [输出目录]
# 也可把 DATABASE_URL 写入本地（gitignore 的）环境变量文件后由本脚本读取：
#   - 优先读取当前 shell 的 DATABASE_URL；
#   - 否则依次读取 $ROOT/.env.production、$ROOT/backend/.env（存在时）。
#
# 输出：$OUT_DIR/neon-backup-<时间戳>.dump（PostgreSQL custom format，可用 pg_restore 恢复）。
# 恢复：
#   pg_restore --clean --if-exists -d '<目标 DATABASE_URL>' neon-backup-<时间戳>.dump
# 或转 SQL 再执行：
#   pg_restore -f restore.sql neon-backup-<时间戳>.dump
#   psql '<目标 DATABASE_URL>' -f restore.sql
#
# 安全：脚本不含任何硬编码密钥；连接串只来自环境变量/本地 env 文件，切勿提交。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
OUT_DIR="${1:-$ROOT/backups}"

# 从本地 env 文件载入 DATABASE_URL（仅当 shell 未显式提供时）
if [ -z "${DATABASE_URL:-}" ]; then
  for f in "$ROOT/.env.production" "$ROOT/backend/.env"; do
    if [ -f "$f" ]; then
      # shellcheck disable=SC1090
      set -a; source "$f"; set +a
      if [ -n "${DATABASE_URL:-}" ]; then break; fi
    fi
  done
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "错误：未设置 DATABASE_URL。请通过环境变量或本地 env 文件提供 Neon 连接串。" >&2
  exit 1
fi

if ! command -v pg_dump >/dev/null 2>&1; then
  echo "错误：未找到 pg_dump。请先安装 PostgreSQL 客户端（macOS: brew install libpq）。" >&2
  exit 1
fi

STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$OUT_DIR"
OUT="$OUT_DIR/neon-backup-$STAMP.dump"

echo "==> 正在从 Neon 导出数据库（custom format）..."
pg_dump --dbname="$DATABASE_URL" --format=custom --no-owner --no-privileges --file="$OUT"
echo "✅ 备份完成: $OUT ($(wc -c < "$OUT") bytes)"

# 可选保留策略：删除 30 天前的 neon-backup-*.dump
if [ "${BACKUP_RETENTION_DAYS:-0}" -gt 0 ] 2>/dev/null; then
  find "$OUT_DIR" -name 'neon-backup-*.dump' -type f -mtime "+${BACKUP_RETENTION_DAYS}" -delete
  echo "已清理 ${BACKUP_RETENTION_DAYS} 天前的旧备份"
fi
