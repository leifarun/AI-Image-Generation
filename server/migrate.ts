import { getMigrations } from 'better-auth/db/migration'
import { auth, authPool, authSchemaName } from './auth'

async function main(): Promise<void> {
  await authPool.query(`create schema if not exists "${authSchemaName}"`)
  const migrations = await getMigrations(auth.options)
  if (migrations.toBeCreated.length || migrations.toBeAdded.length || migrations.toBeAddedIndexes.length) {
    console.log('[auth-migrate] 待创建表:', migrations.toBeCreated.map((item) => item.table).join(', ') || '-')
    console.log('[auth-migrate] 待补字段:', migrations.toBeAdded.length)
    console.log('[auth-migrate] 待补索引:', migrations.toBeAddedIndexes.length)
  }
  if (migrations.unsafeChanges.length) {
    throw new Error(`Better Auth 迁移存在不安全变更：${migrations.unsafeChanges.join('; ')}`)
  }
  await migrations.runMigrations()
  console.log('[auth-migrate] Better Auth 数据库结构已就绪')
}

main()
  .catch((error) => {
    console.error('[auth-migrate] 失败:', error)
    process.exitCode = 1
  })
  .finally(async () => {
    await authPool.end()
  })
