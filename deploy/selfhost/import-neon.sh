#!/usr/bin/env bash
set -euo pipefail

cd /opt/ai-image

if [ -z "${NEON_DATABASE_URL:-}" ]; then
  echo "请先设置 NEON_DATABASE_URL（Neon PostgreSQL 连接串）" >&2
  exit 1
fi

if ! docker compose ps --status running --services | grep -qx postgres; then
  echo "PostgreSQL 容器未运行，请先执行 docker compose up -d postgres" >&2
  exit 1
fi

existing_tables="$(
  docker compose exec -T postgres psql -At -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}" \
    -c "select count(*) from pg_tables where schemaname = 'public'"
)"
if [ "${existing_tables:-0}" -gt 0 ] && [ "${FORCE:-0}" != "1" ]; then
  echo "目标库 public 已有 ${existing_tables} 张表；如确认覆盖，请设置 FORCE=1 后重试。" >&2
  exit 1
fi

backup="/opt/ai-image/backups/neon-before-cutover-$(date +%Y%m%d-%H%M%S).dump"
mkdir -p /opt/ai-image/backups

echo "[1/5] 从 Neon 导出完整数据库..."
docker compose exec -T -e NEON_DATABASE_URL="${NEON_DATABASE_URL}" postgres \
  pg_dump "${NEON_DATABASE_URL}" \
  --schema=public --schema=neon_auth \
  --format=custom --no-owner --no-privileges --file=/tmp/neon-import.dump
docker compose cp postgres:/tmp/neon-import.dump "${backup}"

echo "[2/5] 导入本机 PostgreSQL..."
docker compose exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}" \
  -c 'create extension if not exists pgcrypto; create extension if not exists "uuid-ossp";' >/dev/null
docker compose exec -T postgres \
  pg_restore --no-owner --no-privileges --clean --if-exists --exit-on-error \
  -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}" \
  < "${backup}"

echo "[3/5] 补齐 auth.uid() 与 Data API 角色权限..."
docker compose exec -T postgres \
  psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}" \
  < /opt/ai-image/backend/deploy/selfhost/post-restore.sql

echo "[4/5] 补齐 Better Auth 表结构..."
docker compose run --rm --no-deps backend npm run server:migrate

echo "[5/5] 行数核对..."
docker compose exec -T postgres psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}" -c "
  select 'profiles' as table_name, count(*) from public.profiles
  union all select 'tasks', count(*) from public.tasks
  union all select 'task_results', count(*) from public.task_results
  union all select 'sop_templates', count(*) from public.sop_templates
  union all select 'system_settings', count(*) from public.system_settings
  union all select 'task_cost_events', count(*) from public.task_cost_events;
"

docker compose exec -T postgres psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}" \
  -c "notify pgrst, 'reload schema';" >/dev/null

echo "数据库导入完成，备份文件：${backup}"
