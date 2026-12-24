import pg from 'pg'
import type { TestProject } from 'vitest/node'
import { bootstrap, migrate } from '@platform/database/admin'

declare module 'vitest' { export interface ProvidedContext { admin: string; tenant: string; platform: string; redis: string } }

/** Every run gets its own empty database, migrated from zero, and drops it afterwards. */
export default async function setup(project: TestProject) {
  try { process.loadEnvFile('.env') } catch { /* CI sets the environment itself */ }
  const base = process.env.DATABASE_ADMIN_URL
  if (!base) throw new Error('DATABASE_ADMIN_URL is needed for integration tests')
  const name = `platform_test_${process.pid}`
  const at = (url: string) => { const u = new URL(url); u.pathname = `/${name}`; return u.href }
  const [admin, tenant, platform] = [at(base), at(process.env.DATABASE_URL!), at(process.env.DATABASE_PLATFORM_URL!)]
  const server = new pg.Client({ connectionString: base })
  await server.connect()
  await server.query(`create database ${name}`)
  await bootstrap(admin, tenant, platform)
  await migrate(admin)
  project.provide('admin', admin); project.provide('tenant', tenant); project.provide('platform', platform)
  project.provide('redis', process.env.REDIS_URL!)
  return async () => { await server.query(`drop database ${name} with (force)`); await server.end() }
}
