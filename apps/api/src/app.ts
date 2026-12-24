import 'reflect-metadata'
import { randomUUID } from 'node:crypto'
import cookie from '@fastify/cookie'
import multipart from '@fastify/multipart'
import helmet from '@fastify/helmet'
import { Inject, Module, type DynamicModule, type OnApplicationShutdown } from '@nestjs/common'
import { APP_FILTER, APP_GUARD, NestFactory } from '@nestjs/core'
import { FastifyAdapter, type NestFastifyApplication } from '@nestjs/platform-fastify'
import { DocumentBuilder, SwaggerModule, type OpenAPIObject } from '@nestjs/swagger'
import { assertUnprivileged, createPlatformDatabase, createTenantDatabase, type Database, type PlatformDatabase } from '@platform/database'
import { Redis } from 'ioredis'
import { AccessGuard, CONFIG, PLATFORM_DB, SessionCookies, TENANT_DB } from './common/access.ts'
import { ErrorFilter } from './common/errors.ts'
import { RateLimiter, REDIS } from './common/rate-limit.ts'
import type { Config } from './config.ts'
import { HealthController } from './health.controller.ts'
import { PlatformAuthController } from './platform/auth.controller.ts'
import { TenantsController } from './platform/tenants.controller.ts'
import { TenantAuthController } from './tenant/auth.controller.ts'
import { BusinessController } from './tenant/business.controller.ts'
import { TeamController } from './tenant/team.controller.ts'
import { StoreController } from './store/store.controller.ts'
import { CatalogController } from './trade/catalog.controller.ts'
import { DiningController } from './trade/dining.controller.ts'
import { ManageController } from './trade/manage.controller.ts'
import { PosController } from './trade/pos.controller.ts'
import { StockController } from './trade/stock.controller.ts'
import { createStorage, STORAGE } from './trade/storage.ts'

@Module({})
export class AppModule implements OnApplicationShutdown {
  constructor(@Inject(TENANT_DB) private readonly db: Database, @Inject(PLATFORM_DB) private readonly platform: PlatformDatabase, @Inject(REDIS) private readonly redis: Redis) {}
  static with(config: Config): DynamicModule {
    return {
      module: AppModule,
      controllers: [HealthController, PlatformAuthController, TenantsController, TenantAuthController, TeamController, BusinessController, CatalogController, StockController, PosController, DiningController, ManageController, StoreController],
      providers: [
        { provide: CONFIG, useValue: config },
        { provide: TENANT_DB, useFactory: async () => { const db = createTenantDatabase(config.DATABASE_URL); await assertUnprivileged(db.preAuth, 'app_tenant'); return db } },
        { provide: PLATFORM_DB, useFactory: async () => { const db = createPlatformDatabase(config.DATABASE_PLATFORM_URL); await assertUnprivileged(db.query, 'app_platform'); return db } },
        { provide: REDIS, useFactory: () => new Redis(config.REDIS_URL, { maxRetriesPerRequest: 1, commandTimeout: 2_000 }).on('error', (e) => console.error(JSON.stringify({ level: 'error', msg: 'redis', error: e.message }))) },
        { provide: STORAGE, useValue: createStorage(config) },
        SessionCookies, RateLimiter, { provide: APP_GUARD, useClass: AccessGuard }, { provide: APP_FILTER, useClass: ErrorFilter },
      ],
    }
  }
  async onApplicationShutdown() { await Promise.allSettled([this.db.close(), this.platform.close(), this.redis.quit()]) }
}

export async function createApp(config: Config, log = true): Promise<NestFastifyApplication> {
  const adapter = new FastifyAdapter({
    // Believe only the nearest N proxies; anything further left in X-Forwarded-For was typed by the client.
    trustProxy: (_address, hop) => hop < config.TRUST_PROXY_HOPS, bodyLimit: 1024 * 1024,
    // Ids are made here, never taken from the client, so log lines cannot be forged.
    genReqId: () => randomUUID(),
    logger: log && { level: 'info', redact: ['req.headers.cookie', 'req.headers.authorization', 'req.headers["x-csrf-token"]'] },
  })
  const app = await NestFactory.create<NestFastifyApplication>(AppModule.with(config), adapter, { logger: log ? ['error', 'warn'] : false })
  await app.register(cookie)
  await app.register(multipart, { limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 0 } })
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } })
  const fastify = adapter.getInstance()
  fastify.addHook('onSend', async (request, reply) => { void reply.header('x-request-id', request.id); if (!reply.hasHeader('cache-control')) void reply.header('cache-control', 'no-store') })
  app.enableShutdownHooks()
  return app
}
export const openApi = (app: NestFastifyApplication): OpenAPIObject =>
  SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Business platform API').setVersion('0.1.0').setDescription('Requests that change data need the session cookie, an allowed Origin, and the x-csrf-token value returned by /me.').build())
