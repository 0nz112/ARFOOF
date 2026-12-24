import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { bootstrap, generateErd, generateTypes, migrate } from './admin.ts'

try { process.loadEnvFile(join(import.meta.dirname, '../../../.env')) } catch { /* the environment is already set in containers */ }
const need = (name: string): string => {
  const value = process.env[name]
  if (!value) throw new Error(`${name} is not set`)
  return value
}
const command = process.argv[2]
const admin = need('DATABASE_ADMIN_URL')
if (command === 'bootstrap') {
  await bootstrap(admin, need('DATABASE_URL'), need('DATABASE_PLATFORM_URL'))
  console.log('Database roles are ready.')
} else if (command === 'migrate') {
  const applied = await migrate(admin, undefined, process.env.ALLOW_DESTRUCTIVE_MIGRATIONS === 'yes')
  console.log(applied.length ? `Applied: ${applied.join(', ')}` : 'Nothing to apply.')
} else if (command === 'types') {
  await writeFile(join(import.meta.dirname, 'types.gen.ts'), await generateTypes(admin))
} else if (command === 'erd') {
  await writeFile(join(import.meta.dirname, '../../../docs/erd.md'), await generateErd(admin))
} else throw new Error('use one of: bootstrap, migrate, types, erd')
