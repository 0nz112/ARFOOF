import { applyDecorators, ArgumentsHost, CanActivate, Catch, createParamDecorator, ExceptionFilter, ExecutionContext, HttpException, Injectable, Logger, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { ApiBody, ApiOperation } from '@nestjs/swagger';
import type { PermissionKey } from '@rufuf/shared';
import type { Request, Response } from 'express';
import { createHash } from 'node:crypto';
import { parse as parseCookie } from 'cookie';
import { z, ZodError, ZodType } from 'zod';
import { Db, Tx } from './db';

export class AppError extends HttpException {
  constructor(public code: string, status: number, public ar: string, public en: string, public details?: unknown) { super(code, status); }
}
export const notFound = (ar = 'العنصر غير موجود', en = 'Item not found') => new AppError('NOT_FOUND', 404, ar, en);
export const forbidden = (ar = 'ليست لديك صلاحية لهذه العملية', en = 'You do not have permission for this action') => new AppError('FORBIDDEN', 403, ar, en);
export const bad = (code: string, ar: string, en: string, details?: unknown) => new AppError(code, 422, ar, en, details);

export interface Ctx {
  orgId: string; userId: string; userName: string; roleKey: string; branchId: string | null; ip: string;
  isSuper: boolean; perms: Set<string>; sessionId: string;
}
export const can = (c: Ctx, p: PermissionKey) => c.perms.has(p);
export const need = (c: Ctx, p: PermissionKey) => { if (!can(c, p)) throw forbidden(); };

type Access = 'public' | 'auth' | 'super' | PermissionKey | PermissionKey[];
const ACCESS = 'access', BODY = 'zbody';
/** يحدد من يصل إلى المسار ومخطط البيانات المقبولة. مسار بلا Api() مرفوض افتراضياً */
export function Api(access: Access, summary: string, body?: ZodType) {
  const d = [SetMetadata(ACCESS, access), ApiOperation({ summary, description: `Access: ${Array.isArray(access) ? access.join(' | ') : access}` })];
  if (body) { d.push(SetMetadata(BODY, body)); d.push(ApiBody({ schema: z.toJSONSchema(body, { unrepresentable: 'any', io: 'input', target: 'openapi-3.0' }) as any })); }
  return applyDecorators(...d);
}
export const C = createParamDecorator((_: unknown, x: ExecutionContext) => x.switchToHttp().getRequest().ctx as Ctx);

export const COOKIE = 'rf_sid';
export const hashToken = (t: string) => createHash('sha256').update(t).digest('hex');
export const clientIp = (req: Request) => req.ip ?? '';

export async function resolveSession(db: Db, token: string | undefined, ip = ''): Promise<Ctx | null> {
  if (!token) return null;
  const id = hashToken(token);
  const s = await db.client.session.findUnique({
    where: { id },
    include: { user: { include: { org: true, role: { include: { permissions: true } }, overrides: true } } },
  });
  if (!s || s.expiresAt < new Date() || !s.user.isActive) return null;
  const u = s.user;
  if (u.org && u.org.status !== 'ACTIVE') return null;
  const perms = new Set(u.role.permissions.map((p) => p.permissionKey));
  for (const o of u.overrides) o.allow ? perms.add(o.permissionKey) : perms.delete(o.permissionKey);
  return { orgId: u.orgId ?? '', userId: u.id, userName: u.name, roleKey: u.role.key, branchId: u.branchId, ip, isSuper: u.orgId === null, perms, sessionId: id };
}

@Injectable()
export class AccessGuard implements CanActivate {
  constructor(private reflector: Reflector, private db: Db) {}
  async canActivate(x: ExecutionContext) {
    const access = this.reflector.get<Access>(ACCESS, x.getHandler());
    const schema = this.reflector.get<ZodType>(BODY, x.getHandler());
    const req = x.switchToHttp().getRequest<Request & { ctx?: Ctx }>();
    if (!access) throw forbidden();
    if (!['GET', 'HEAD'].includes(req.method)) {
      // حماية CSRF: ترويسة مخصصة لا يستطيع موقع آخر إرسالها + مطابقة المصدر، فوق كوكي SameSite=Lax
      const origin = req.headers.origin;
      if (req.headers['x-rufuf'] !== '1' || (origin && new URL(origin).host !== req.headers.host)) throw new AppError('CSRF', 403, 'طلب مرفوض', 'Request rejected');
    }
    if (access !== 'public') {
      const ctx = await resolveSession(this.db, parseCookie(req.headers.cookie ?? '')[COOKIE], clientIp(req));
      if (!ctx) throw new AppError('UNAUTHENTICATED', 401, 'انتهت الجلسة، سجل الدخول من جديد', 'Your session ended. Sign in again');
      if (access === 'super' ? !ctx.isSuper : ctx.isSuper && access !== 'auth') throw forbidden();
      if (access !== 'auth' && access !== 'super') {
        const list = Array.isArray(access) ? access : [access];
        if (!list.some((p) => ctx.perms.has(p))) throw forbidden();
      }
      req.ctx = ctx;
    }
    if (schema && !(req.headers['content-type'] ?? '').startsWith('multipart/')) req.body = schema.parse(req.body ?? {});
    return true;
  }
}

@Catch()
export class ErrorFilter implements ExceptionFilter {
  private log = new Logger('Error');
  catch(e: any, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>(); const req = host.switchToHttp().getRequest<Request>();
    if (res.headersSent) return;
    const send = (status: number, code: string, ar: string, en: string, details?: unknown) => res.status(status).json({ code, message: { ar, en }, details });
    if (e instanceof AppError) return send(e.getStatus(), e.code, e.ar, e.en, e.details);
    if (e instanceof ZodError) return send(422, 'VALIDATION', 'تحقق من الحقول المدخلة', 'Check the fields you entered', e.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    const msg = String(e?.message ?? '') + String(e?.meta?.message ?? '') + String(e?.meta?.driverAdapterError?.cause?.originalMessage ?? '');
    const stock = msg.match(/INSUFFICIENT_STOCK:([\w-]+)/);
    if (stock) return send(409, 'INSUFFICIENT_STOCK', 'الكمية المتاحة لا تكفي', 'Not enough stock available', { variantId: stock[1] });
    if (e?.code === 'P2002') return send(409, 'DUPLICATE', 'هذه القيمة مستخدمة مسبقاً', 'This value is already in use', { target: e.meta?.target ?? e.meta?.driverAdapterError?.cause?.constraint });
    if (e?.code === 'P2025') return send(404, 'NOT_FOUND', 'العنصر غير موجود', 'Item not found');
    if (e?.code === 'P2003') return send(409, 'IN_USE', 'العنصر مرتبط ببيانات أخرى', 'Item is linked to other data');
    if (e instanceof HttpException) {
      const s = e.getStatus();
      return s === 429 ? send(429, 'RATE_LIMIT', 'محاولات كثيرة، انتظر قليلاً ثم أعد المحاولة', 'Too many attempts. Wait a moment and try again') : send(s, 'HTTP_' + s, 'تعذر تنفيذ الطلب', e.message);
    }
    if (e?.type === 'entity.too.large' || e?.code === 'LIMIT_FILE_SIZE') return send(413, 'TOO_LARGE', 'الملف أكبر من الحد المسموح', 'File is too large');
    this.log.error(`${req.method} ${req.path}: ${e?.stack ?? e}`);
    return send(500, 'INTERNAL', 'حدث خطأ في الخادم، أعد المحاولة', 'Server error. Try again');
  }
}

export const audit = (tx: Tx, c: Ctx, action: string, entity: string, entityId: string, details: object = {}) =>
  tx.auditLog.create({ data: { action, entity, entityId, details: JSON.parse(JSON.stringify(details)), userId: c.userId, userName: c.userName, ip: c.ip } });

// أنواع Zod مشتركة
export const zMoney = z.coerce.number().min(0).max(1e13);
export const zQty = z.coerce.number().positive().max(1e9).multipleOf(0.001);
export const zText = (max = 300) => z.string().trim().max(max).default('');
export const zName = z.string().trim().min(1).max(200);
export const zId = z.string().min(1).max(64);
export const zDiscount = z.object({ type: z.enum(['FIXED', 'PERCENT']), value: zMoney }).refine((d) => d.type === 'FIXED' || d.value <= 100).nullish();
export const page = (q: any) => { const size = Math.min(200, Math.max(1, Number(q.size) || 30)); const p = Math.max(1, Number(q.page) || 1); return { take: size, skip: (p - 1) * size }; };
