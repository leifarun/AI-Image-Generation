#!/usr/bin/env bash
set -euo pipefail

cd /opt/ai-image

if [ -z "${NEON_DATABASE_URL:-}" ]; then
  echo "请先设置 NEON_DATABASE_URL" >&2
  exit 1
fi

cleanup() {
  docker compose exec -T postgres psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}" \
    -c "RESET session_replication_role; DROP SCHEMA IF EXISTS _neon_sync CASCADE; DROP SERVER IF EXISTS neon_sync_src CASCADE;" \
    </dev/null >/dev/null 2>&1 || true
  docker compose exec -T postgres psql "$NEON_DATABASE_URL" \
    -c "DROP SCHEMA IF EXISTS _migration_sync_tmp CASCADE;" </dev/null >/dev/null 2>&1 || true
  rm -f /tmp/neon-sync-cutoff.txt
}
trap cleanup EXIT

cutoff="$(
  docker compose exec -T postgres psql -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}" -Atc \
    "select to_char(coalesce(max(created_at), now()) - interval '5 minutes', 'YYYY-MM-DD\"T\"HH24:MI:SSOF') from public.task_download_blobs;" \
    </dev/null
)"
if ! printf '%s' "$cutoff" | grep -Eq '^[0-9T:+-]+$'; then
  echo "无法计算同步时间点：$cutoff" >&2
  exit 1
fi

echo "同步增量：task_download_blobs >= ${cutoff}，其余小表全量合并"

docker compose exec -T postgres psql "$NEON_DATABASE_URL" -v ON_ERROR_STOP=1 -c "
  CREATE SCHEMA IF NOT EXISTS _migration_sync_tmp;
  CREATE OR REPLACE VIEW _migration_sync_tmp.task_download_blobs AS
    SELECT * FROM public.task_download_blobs WHERE created_at >= '${cutoff}'::timestamptz;
" </dev/null >/dev/null

delete_missing="${SYNC_DELETE_MISSING:-1}"

python3 - "$NEON_DATABASE_URL" "$delete_missing" <<'PY' | docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "${POSTGRES_USER:-postgres}" -d "${POSTGRES_DB:-ai_image}"
import sys
from urllib.parse import unquote, urlparse

url = urlparse(sys.argv[1])
delete_missing = sys.argv[2] == "1"
def lit(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"

host = url.hostname or ""
port = url.port or 5432
dbname = url.path.lstrip("/") or "neondb"
user = unquote(url.username or "")
password = unquote(url.password or "")

print("RESET session_replication_role;")
print("DROP SCHEMA IF EXISTS _neon_sync CASCADE;")
print("DROP SERVER IF EXISTS neon_sync_src CASCADE;")
print("CREATE EXTENSION IF NOT EXISTS postgres_fdw;")
print(
    "CREATE SERVER neon_sync_src FOREIGN DATA WRAPPER postgres_fdw OPTIONS ("
    f"host {lit(host)}, port {lit(str(port))}, dbname {lit(dbname)}, sslmode 'require');"
)
print(
    "CREATE USER MAPPING FOR CURRENT_USER SERVER neon_sync_src OPTIONS ("
    f"user {lit(user)}, password {lit(password)});"
)
print("CREATE SCHEMA _neon_sync;")
print(
    "IMPORT FOREIGN SCHEMA public LIMIT TO ("
    "profiles, quota_packs, quota_requests, schema_migrations, sop_templates, "
    "storage_access_tickets, system_settings, tasks, task_results, task_cost_events"
    ") FROM SERVER neon_sync_src INTO _neon_sync;"
)
print(
    "IMPORT FOREIGN SCHEMA _migration_sync_tmp LIMIT TO (task_download_blobs) "
    "FROM SERVER neon_sync_src INTO _neon_sync;"
)

print(
    """
SET session_replication_role = replica;
"""
)
if delete_missing:
    print(
        """
DO $$
DECLARE
  tables text[] := ARRAY[
    'task_cost_events','task_results','tasks','sop_templates',
    'storage_access_tickets','system_settings','schema_migrations',
    'quota_requests','quota_packs','profiles'
  ];
  tbl text;
  pk_col text;
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    SELECT a.attname
      INTO pk_col
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
     WHERE n.nspname = 'public' AND c.relname = tbl AND i.indisprimary
     LIMIT 1;
    EXECUTE format(
      'DELETE FROM public.%I t WHERE NOT EXISTS (SELECT 1 FROM _neon_sync.%I f WHERE f.%I = t.%I)',
      tbl, tbl, pk_col, pk_col
    );
    RAISE NOTICE 'pruned %', tbl;
  END LOOP;
END
$$;
"""
    )
print(
    """
DO $$
DECLARE
  tables text[] := ARRAY[
    'profiles','quota_packs','quota_requests','schema_migrations',
    'sop_templates','storage_access_tickets','system_settings',
    'tasks','task_results','task_cost_events','task_download_blobs'
  ];
  tbl text;
  cols text;
  update_cols text;
  pk_col text;
BEGIN
  FOREACH tbl IN ARRAY tables LOOP
    SELECT string_agg(quote_ident(column_name), ',' ORDER BY ordinal_position)
      INTO cols
      FROM information_schema.columns
     WHERE table_schema = 'public' AND table_name = tbl AND is_generated = 'NEVER';

    SELECT a.attname
      INTO pk_col
      FROM pg_index i
      JOIN pg_class c ON c.oid = i.indrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attnum = i.indkey[0]
     WHERE n.nspname = 'public' AND c.relname = tbl AND i.indisprimary
     LIMIT 1;

    SELECT string_agg(
             quote_ident(column_name) || ' = EXCLUDED.' || quote_ident(column_name),
             ', ' ORDER BY ordinal_position
           )
      INTO update_cols
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = tbl
       AND is_generated = 'NEVER'
       AND column_name <> pk_col;

    EXECUTE format(
      'INSERT INTO public.%I (%s) SELECT %s FROM _neon_sync.%I ON CONFLICT (%I) DO UPDATE SET %s',
      tbl, cols, cols, tbl, pk_col, update_cols
    );
    RAISE NOTICE 'merged %', tbl;
  END LOOP;
END
$$;
SET session_replication_role = origin;
ANALYZE;
NOTIFY pgrst, 'reload schema';
DROP SCHEMA _neon_sync CASCADE;
DROP SERVER neon_sync_src CASCADE;
"""
)
PY

docker compose exec -T postgres psql "$NEON_DATABASE_URL" \
  -c "DROP SCHEMA IF EXISTS _migration_sync_tmp CASCADE;" </dev/null >/dev/null
echo "增量同步完成"
