import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import compression from 'compression';
import type { NextFunction, Request, Response } from 'express';
import helmet from 'helmet';
import { AppModule } from './app.module';
import { ensureSuperAdmin, syncPermissions } from './auth';
import { Db } from './db';
import { OrdersService } from './orders';
import { Realtime } from './realtime';

type Handler = (req: Request, res: Response) => Promise<unknown>;

export function openApi(app: NestExpressApplication) {
  return SwaggerModule.createDocument(app, new DocumentBuilder().setTitle('Rufuf API').setVersion('1.0').setDescription('Cookie session (rf_sid). Every write needs the header `x-rufuf: 1`. Money values are JSON numbers; they are stored and computed as decimals.').addCookieAuth('rf_sid').build());
}
export async function createApp(web?: Handler) {
  if (!process.env.DATABASE_URL) throw new Error('DATABASE_URL is not set');
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: process.env.NODE_ENV === 'test' ? ['error'] : ['log', 'warn', 'error'], bodyParser: false });
  app.enableShutdownHooks();
  const dev = process.env.NODE_ENV !== 'production';
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (!dev && process.env.FORCE_HTTPS !== 'false' && !req.secure && req.headers['x-forwarded-proto'] === 'http') return res.redirect(308, `https://${req.headers.host}${req.originalUrl}`);
    next();
  });
  app.use(helmet({
    contentSecurityPolicy: { useDefaults: false, directives: { defaultSrc: ["'self'"], scriptSrc: ["'self'", "'unsafe-inline'", ...(dev ? ["'unsafe-eval'"] : [])], styleSrc: ["'self'", "'unsafe-inline'"], imgSrc: ["'self'", 'data:', 'blob:'], fontSrc: ["'self'", 'data:'], connectSrc: ["'self'", 'ws:', 'wss:'], mediaSrc: ["'self'", 'blob:'], workerSrc: ["'self'", 'blob:'], frameSrc: ["'self'", 'blob:'], objectSrc: ["'none'"], baseUri: ["'self'"], formAction: ["'self'"], frameAncestors: ["'self'"] } },
    crossOriginEmbedderPolicy: false, hsts: dev ? false : { maxAge: 31536000, includeSubDomains: false },
  }));
  app.use((_: Request, res: Response, next: NextFunction) => { res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()'); next(); });
  app.use(compression());
  app.useBodyParser('json', { limit: '2mb' });
  app.setGlobalPrefix('api');
  const db = app.get(Db);
  await syncPermissions(db); await ensureSuperAdmin(db);
  if (process.env.API_DOCS !== 'false') SwaggerModule.setup('api/docs', app, () => openApi(app));

  if (web) {
    // النطاق الخاص بمتجر يفتح واجهته مباشرة دون /s/slug
    const cache = new Map<string, { slug: string | null; at: number }>();
    app.use(async (req: Request, res: Response, next: NextFunction) => {
      if (req.path.startsWith('/api/') || req.path === '/api') return next();
      try {
        const host = (req.headers.host ?? '').split(':')[0].toLowerCase();
        let hit = cache.get(host);
        if (!hit || Date.now() - hit.at > 60_000) { hit = { slug: (await db.client.store.findUnique({ where: { customDomain: host || '-' } }))?.slug ?? null, at: Date.now() }; cache.set(host, hit); if (cache.size > 1000) cache.clear(); }
        delete req.headers['x-store-base'];
        if (hit.slug && !/^\/(_next|admin|pos|login|setup|verify|platform|s\/|sw\.js|manifest|icons|offline)/.test(req.path)) { req.headers['x-store-base'] = 'root'; req.url = `/s/${hit.slug}${req.url === '/' ? '' : req.url}`; }
        await web(req, res);
      } catch (e) { next(e); }
    });
  }
  return app;
}
export async function startBackground(app: NestExpressApplication) {
  await app.get(Realtime).attach(app.getHttpServer());
  const orders = app.get(OrdersService), db = app.get(Db);
  const tick = async () => { try { await orders.expire(); await db.client.session.deleteMany({ where: { expiresAt: { lt: new Date() } } }); } catch (e) { console.error('job failed', e); } };
  const t = setInterval(tick, 60_000); t.unref(); void tick();
}
