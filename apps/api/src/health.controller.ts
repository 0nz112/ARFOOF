import { Controller, Get, Inject, Query } from '@nestjs/common'
import { sql, type Database } from '@platform/database'
import type { Redis } from 'ioredis'
import { CONFIG, Public, TENANT_DB } from './common/access.ts'
import { AppError } from './common/errors.ts'
import { REDIS } from './common/rate-limit.ts'
import type { Config } from './config.ts'

@Controller('health')
export class HealthController {
  constructor(@Inject(TENANT_DB) private readonly db: Database, @Inject(REDIS) private readonly redis: Redis, @Inject(CONFIG) private readonly config: Config) {}
  @Get('live') @Public('The process is running') live() { return { status: 'ok' } }
  @Get('ready') @Public('The process can serve requests: database and Redis both answer')
  async ready() {
    const results = await Promise.allSettled([sql`select 1`.execute(this.db.preAuth), this.redis.ping()])
    if (results.some((r) => r.status === 'rejected')) throw new AppError('UNAVAILABLE')
    return { status: 'ok' }
  }
  /** The web server asks this before requesting a certificate, so strangers cannot make it request thousands. */
  @Get('tls') @Public('Whether a web address belongs to this platform')
  async tls(@Query('domain') domain = '') {
    const host = domain.toLowerCase(), own = [...this.config.ADMIN_ORIGINS, ...this.config.DASHBOARD_ORIGINS].some((o) => new URL(o).hostname === host)
    if (!own && !(await sql`select 1 from resolve_domain(${host})`.execute(this.db.preAuth)).rows.length) throw new AppError('NOT_FOUND')
    return { status: 'ok' }
  }
}
