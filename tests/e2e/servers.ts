import { spawn, type ChildProcess } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { hashPassword } from '@platform/auth'
import { createPlatformDatabase } from '@platform/database'
import { Redis } from 'ioredis'
import { inject } from 'vitest'

const root = join(import.meta.dirname, '../..')
export const URLS = { api: 'http://localhost:4400', admin: 'http://localhost:4401', dashboard: 'http://localhost:4402', pos: 'http://localhost:4403', store: 'http://localhost:4404' }
export const STAFF = { email: 'owner@platform.test', password: 'tigris and euphrates' }
export const CHROME = process.env.CHROME_PATH ?? ['/usr/bin/google-chrome', '/usr/bin/chromium', '/usr/bin/google-chrome-stable'].find(existsSync)

export async function startServers(email = STAFF.email): Promise<() => void> {
  const redis = new Redis(inject('redis')); await redis.flushdb(); await redis.quit()
  const db = createPlatformDatabase(inject('platform'), 1)
  await db.query.insertInto('platform_admins').values({ email, full_name: 'سارة الكاظمي', role: 'super_admin', password_hash: await hashPassword(STAFF.password) }).execute(); await db.close()
  const key = () => randomBytes(32).toString('base64')
  const env = { ...process.env, DATABASE_URL: inject('tenant'), DATABASE_PLATFORM_URL: inject('platform'), REDIS_URL: inject('redis'), APP_SECRET: key(), MFA_ENCRYPTION_KEY: key(), API_PORT: '4400', ADMIN_ORIGINS: URLS.admin, DASHBOARD_ORIGINS: `${URLS.dashboard},${URLS.pos}`, STOREFRONT_URL: URLS.store, POS_URL: URLS.pos, STORAGE_DIR: '/tmp/sanad-e2e-storage', PLATFORM_BASE_DOMAIN: 'platform.test', API_INTERNAL_URL: URLS.api }
  const children: ChildProcess[] = [
    spawn('node', ['dist/main.js'], { cwd: join(root, 'apps/api'), env: { ...env, NODE_ENV: 'test' }, stdio: ['ignore', 'ignore', 'inherit'] }),
    ...([['admin', '4401'], ['dashboard', '4402'], ['pos', '4403'], ['storefront', '4404']] as const).map(([app, port]) => spawn('node', [join(root, `apps/${app}/.next/standalone/apps/${app}/server.js`)], { env: { ...env, NODE_ENV: 'production', PORT: port, HOSTNAME: '0.0.0.0' }, stdio: ['ignore', 'ignore', 'inherit'] })),
  ]
  const stop = () => children.forEach((c) => c.kill())
  for (const url of [`${URLS.api}/health/ready`, `${URLS.admin}/login`, `${URLS.dashboard}/login`, `${URLS.pos}/login`, `${URLS.store}/preview/simple-shop`]) {
    const deadline = Date.now() + 40_000
    while (!(await fetch(url).then((r) => r.ok, () => false))) { if (Date.now() > deadline) { stop(); throw new Error(`${url} did not start; run pnpm build first`) } await new Promise((r) => setTimeout(r, 200)) }
  }
  return stop
}
