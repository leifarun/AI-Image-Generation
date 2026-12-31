import { promises as fs } from 'node:fs'
import path from 'node:path'
import pg from 'pg'

const root = process.env.IMAGE_STORAGE_DIR || '/data/images'
const pool = new pg.Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.DATABASE_SSL === 'false' ? false : { rejectUnauthorized: false },
  max: 2
})

try {
  const counts = await pool.query(`
    select 'profiles' as name, count(*)::int as count from public.profiles
    union all select 'tasks', count(*)::int from public.tasks
    union all select 'task_results', count(*)::int from public.task_results
    union all select 'sop_templates', count(*)::int from public.sop_templates
    union all select 'system_settings', count(*)::int from public.system_settings
    union all select 'task_cost_events', count(*)::int from public.task_cost_events
    union all select 'task_download_blobs', count(*)::int from public.task_download_blobs
    union all select 'auth_users', count(*)::int from neon_auth."user"
  `)
  console.log('数据库行数：')
  for (const row of counts.rows) console.log(`  ${row.name}: ${row.count}`)

  const stored = await pool.query(`
    select image_path as value from public.task_results where image_path like 'neon://%'
    union
    select thumbnail_path from public.task_results where thumbnail_path like 'neon://%'
    union
    select value
      from public.tasks t
      cross join lateral jsonb_array_elements_text(t.product_images) value
     where jsonb_typeof(t.product_images) = 'array'
       and value like 'neon://%'
    union
    select value
      from public.tasks t
      cross join lateral jsonb_each_text(t.subtemplate_reference_images) reference
     where jsonb_typeof(t.subtemplate_reference_images) = 'object'
       and value like 'neon://%'
  `)

  const missing = []
  for (const row of stored.rows) {
    const match = String(row.value).match(/^neon:\/\/(task-results|task-references)\/(.+)$/)
    if (!match) {
      missing.push(String(row.value))
      continue
    }
    const target = path.resolve(root, match[1], ...match[2].split('/'))
    const ok = await fs.access(target).then(() => true, () => false)
    if (!ok) missing.push(String(row.value))
  }

  console.log(`数据库引用的本地对象：${stored.rowCount} 个唯一路径`)
  if (missing.length) {
    console.error(`缺失对象：${missing.length}`)
    for (const item of missing.slice(0, 10)) console.error(`  ${item}`)
    process.exitCode = 1
  } else {
    console.log('所有数据库引用的图片路径都存在')
  }
} finally {
  await pool.end()
}
