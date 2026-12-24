import { Catch, HttpException, type ArgumentsHost, type ExceptionFilter } from '@nestjs/common'
import type { ErrorCode } from '@platform/validation'
import type { FastifyReply, FastifyRequest } from 'fastify'

const STATUS: Record<ErrorCode, number> = {
  INVALID_INPUT: 400, SIGN_IN_REQUIRED: 401, WRONG_CREDENTIALS: 401, WRONG_CODE: 401, MFA_REQUIRED: 403, BAD_ORIGIN: 403, BAD_CSRF: 403,
  PASSWORD_CHANGE_REQUIRED: 403, FORBIDDEN: 403, ACCOUNT_SUSPENDED: 403, ACCOUNT_DISABLED: 403, READ_ONLY: 403, NOT_FOUND: 404,
  SLUG_TAKEN: 409, USERNAME_TAKEN: 409, CODE_TAKEN: 409, NAME_TAKEN: 409, CONFLICT: 409, STALE: 409, EMPLOYEE_LIMIT: 409, ROLE_IN_USE: 409,
  INSUFFICIENT_STOCK: 409, PRICE_CHANGED: 409, APPROVAL_NEEDED: 403, APPROVAL_WRONG: 403, SHIFT_CLOSED: 409, SHIFT_OPEN: 409, BARCODE_TAKEN: 409, PRODUCT_LIMIT: 409, NO_DELIVERY: 409, BELOW_MINIMUM: 409, STORE_CLOSED: 409, WRONG_STEP: 409, NOT_ENOUGH_CASH: 409, SERIAL_UNAVAILABLE: 409, SERIALS_NEEDED: 409, EXPIRED_STOCK: 409, TOOL_IN_USE: 409,
  TOO_MANY_ATTEMPTS: 429, UNAVAILABLE: 503, INTERNAL: 500,
}
export class AppError extends Error {
  constructor(readonly code: ErrorCode, readonly fields?: Record<string, string>, readonly retryAfter?: number) { super(code) }
}
const UNIQUE: Record<string, ErrorCode> = {
  tenants_slug_key: 'SLUG_TAKEN', domains_hostname_key: 'SLUG_TAKEN', users_tenant_id_username_key: 'USERNAME_TAKEN',
  subscription_plans_code_key: 'CODE_TAKEN', product_barcodes_pkey: 'BARCODE_TAKEN', one_open_shift_per_register: 'SHIFT_OPEN', roles_tenant_id_name_ar_key: 'NAME_TAKEN', restaurant_tables_tenant_id_branch_id_name_key: 'NAME_TAKEN', one_open_bill_per_table: 'STALE',
}
interface PgError { code?: string; constraint?: string; message?: string }
/** Rules the database enforces itself; it names them at the start of the message. */
const RAISED: Partial<Record<string, ErrorCode>> = { INSUFFICIENT_STOCK: 'INSUFFICIENT_STOCK', SHIFT_CLOSED: 'SHIFT_CLOSED', PERIOD_CLOSED: 'CONFLICT', IMMUTABLE_RECORD: 'CONFLICT' }

@Catch()
export class ErrorFilter implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost) {
    const http = host.switchToHttp()
    const request = http.getRequest<FastifyRequest>()
    const reply = http.getResponse<FastifyReply>()
    const known = this.translate(error)
    if (STATUS[known.code] >= 500) {
      const e = error as Error
      request.log.error({ requestId: request.id, err: { name: e.name, message: e.message, stack: e.stack } }, 'request failed')
    }
    if (known.retryAfter) void reply.header('retry-after', known.retryAfter)
    void reply.status(STATUS[known.code]).send({ error: { code: known.code, fields: known.fields, requestId: request.id } })
  }
  private translate(error: unknown): AppError {
    if (error instanceof AppError) return error
    const pg = error as PgError
    if (pg.code === '23505') return new AppError(UNIQUE[pg.constraint ?? ''] ?? 'CONFLICT')
    const raised = pg.code === 'P0001' && RAISED[pg.message?.split(':')[0] ?? '']
    if (raised) return new AppError(raised)
    if (pg.code === '23503' || pg.code === '23514') return new AppError('INVALID_INPUT')
    if (pg.code === '22P02') return new AppError('NOT_FOUND')
    const status = error instanceof HttpException ? error.getStatus() : (error as { statusCode?: number }).statusCode
    if (status === 404) return new AppError('NOT_FOUND')
    if (status && status >= 400 && status < 500) return new AppError('INVALID_INPUT')
    return new AppError('INTERNAL')
  }
}
