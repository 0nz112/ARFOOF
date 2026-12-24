import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { loadConfig } from '../../src/config.ts'

const key = 'A'.repeat(43)
const env = { DATABASE_URL: 'x', DATABASE_PLATFORM_URL: 'x', REDIS_URL: 'x', APP_SECRET: key, MFA_ENCRYPTION_KEY: key, ADMIN_ORIGINS: 'https://a.example', DASHBOARD_ORIGINS: 'https://b.example, https://c.example/', PLATFORM_BASE_DOMAIN: 'example.com' }
test('43 letters and digits are accepted as a 32-byte secret, as Railway makes them', () => {
  expect(loadConfig(env).DASHBOARD_ORIGINS).toEqual(['https://b.example', 'https://c.example'])
  expect(() => loadConfig({ ...env, APP_SECRET: 'A'.repeat(42) })).toThrow('32 random bytes')
})
test('a service without a domain yet is explained instead of crashing with a parser error', () => {
  expect(() => loadConfig({ ...env, ADMIN_ORIGINS: 'https://' })).toThrow(/ADMIN_ORIGINS: .*generate the domain/)
})
test('the Railway file sets every variable the API needs, and never gives it the owner connection', () => {
  const file = readFileSync(join(import.meta.dirname, '../../../../.railway/railway.ts'), 'utf8'), api = file.slice(file.indexOf("service('api'"), file.indexOf('const web'))
  for (const name of Object.keys(env)) expect(api).toContain(`${name}:`)
  expect(api).not.toContain('DATABASE_ADMIN_URL')
})
