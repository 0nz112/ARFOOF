import { networkInterfaces } from 'node:os'
import { setTimeout as wait } from 'node:timers/promises'
import { assertMigrated } from '@platform/database'
import { createApp } from './app.ts'
import { loadConfig } from './config.ts'

const config = loadConfig(), giveUp = Date.now() + 15 * 60_000
// Some hosts start every service at once. Wait for the migrate step instead of running against missing or older tables.
for (let last = ''; ;) {
  try { await assertMigrated(config.DATABASE_URL); break } catch (error) {
    const { message } = error as Error
    if (Date.now() > giveUp) throw new Error(`The database is still not ready: ${message}`, { cause: error })
    if (message !== last) console.log(JSON.stringify({ level: 'info', msg: 'waiting for the migrate step', reason: last = message }))
    await wait(3_000)
  }
}
const app = await createApp(config)
// "::" answers on IPv4 and IPv6; private networks such as Railway's may use either.
const hasIpv6 = Object.values(networkInterfaces()).some((list) => list?.some((i) => i.family === 'IPv6'))
await app.listen(config.API_PORT, hasIpv6 ? '::' : '0.0.0.0')
