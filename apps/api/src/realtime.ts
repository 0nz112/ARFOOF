import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { parse as parseCookie } from 'cookie';
import type { Server as HttpServer } from 'node:http';
import pg from 'pg';
import { Server } from 'socket.io';
import { Db } from './db';
import { COOKIE, resolveSession } from './http';

/** WebSocket للموظفين (بصلاحياتهم) ولزوار المتجر (تغير المخزون والأسعار فقط) */
@Injectable()
export class Realtime implements OnModuleDestroy {
  private log = new Logger('Realtime'); private io?: Server; private pgc?: pg.Client; private stopped = false;
  constructor(private db: Db) {}
  async attach(server: HttpServer) {
    this.io = new Server(server, { path: '/api/ws', serveClient: false, cors: undefined, allowRequest: (req, cb) => { const o = req.headers.origin; cb(null, !o || new URL(o).host === req.headers.host); } });
    this.io.use(async (s, next) => { const c = await resolveSession(this.db, parseCookie(s.handshake.headers.cookie ?? '')[COOKIE]).catch(() => null); if (!c?.orgId) return next(new Error('UNAUTHENTICATED')); s.data = c; s.join(`org:${c.orgId}`); next(); });
    this.io.of('/shop').use(async (s, next) => { const st = await this.db.client.store.findUnique({ where: { slug: String(s.handshake.auth?.slug ?? '') } }); if (!st) return next(new Error('NOT_FOUND')); s.join(`org:${st.orgId}`); next(); });
    await this.listen();
  }
  private async listen() {
    if (this.stopped) return;
    const c = new pg.Client({ connectionString: process.env.DATABASE_URL, keepAlive: true }); let dead = false;
    const again = (e?: Error) => { if (dead || this.stopped) return; dead = true; if (e) this.log.warn(`listener lost: ${e.message}`); c.end().catch(() => {}); setTimeout(() => this.listen(), 2000); };
    c.on('error', again); c.on('end', () => again());
    c.on('notification', (n) => {
      const { orgId, event, data, perms } = JSON.parse(n.payload!);
      for (const [, s] of this.io!.sockets.sockets) if (s.data?.orgId === orgId && (!perms?.length || perms.some((p: string) => s.data.perms.has(p)))) s.emit(event, data);
      if (event === 'stock' || event === 'catalog' || event === 'settings') this.io!.of('/shop').to(`org:${orgId}`).emit('catalog', {});
    });
    try { await c.connect(); await c.query('LISTEN rufuf'); this.pgc = c; } catch (e) { again(e as Error); }
  }
  async onModuleDestroy() { this.stopped = true; await this.pgc?.end().catch(() => {}); await this.io?.close(); }
}
