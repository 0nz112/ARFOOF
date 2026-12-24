import { Body, Controller, Get, HttpCode, Inject, Patch, Query } from '@nestjs/common'
import { sql, type Database, type Tx } from '@platform/database'
import { cursorPage, saveSettings, type AuditEntry, type AuditPage, type Settings, type TenantOverview, type z } from '@platform/validation'
import { posUrl, storeUrl, type Config } from '../config.ts'
import { Accepts, Actor, CONFIG, Tenant, TENANT_DB, valid, type TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { limits } from './team.controller.ts'

@Controller('v1')
export class BusinessController {
  constructor(@Inject(TENANT_DB) private readonly db: Database, @Inject(CONFIG) private readonly config: Config) {}

  private async entries(tx: Tx, limit: number, before?: number): Promise<AuditEntry[]> {
    let q = tx.selectFrom('audit_logs as l').leftJoin('users as u', 'u.id', 'l.actor_id').select(['l.seq', 'l.occurred_at', 'l.actor_type', 'l.action', 'l.entity_type', 'l.entity_id', 'l.before', 'l.after', 'l.reason', 'u.full_name']).orderBy('l.seq', 'desc').limit(limit)
    if (before) q = q.where('l.seq', '<', before)
    return (await q.execute()).map((r) => ({ seq: r.seq, at: r.occurred_at.toISOString(), actorName: r.full_name, actorType: r.actor_type as AuditEntry['actorType'], action: r.action, entity: r.entity_type, entityId: r.entity_id, before: r.before, after: r.after, reason: r.reason }))
  }

  @Get('overview') @Tenant('signed_in', 'Counts for the home page, taken from this business only')
  overview(@Actor() actor: TenantActor): Promise<TenantOverview> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const n = (await sql<{ e: number; p: number; b: number }>`select (select count(*) from users where status = 'active' and not is_owner) as e, (select count(*) from products where deleted_at is null) as p, (select count(*) from branches where is_active) as b`.execute(tx)).rows[0]!
      const max = await limits(tx)
      const domains = await tx.selectFrom('domains').select(['hostname', 'surface']).where('is_primary', '=', true).execute()
      const { slug } = await tx.selectFrom('tenants').select('slug').executeTakeFirstOrThrow(), host = (s: string) => domains.find((d) => d.surface === s)?.hostname
      return { employees: n.e, employeeLimit: max?.employees ?? null, products: n.p, productLimit: max?.products ?? null, branches: n.b, branchLimit: max?.branches ?? null, storeUrl: storeUrl(this.config, slug, host('storefront')), posUrl: posUrl(this.config, slug, host('pos')),
        recent: actor.permissions.has('audit.view') ? await this.entries(tx, 6) : [] }
    })
  }

  @Get('settings') @Tenant('signed_in', 'Business information')
  settings(@Actor() actor: TenantActor): Promise<Settings> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const s = await tx.selectFrom('tenant_settings').selectAll().executeTakeFirstOrThrow()
      return { nameAr: s.name_ar, nameEn: s.name_en, description: s.description, phone: s.phone, whatsapp: s.whatsapp, governorate: s.governorate, address: s.address, currency: s.currency, timezone: s.timezone, version: s.version }
    })
  }
  @Patch('settings') @HttpCode(204) @Tenant('settings.manage', 'Save business information. Refused if someone else saved first.') @Accepts(saveSettings)
  save(@Body(valid(saveSettings)) body: z.infer<typeof saveSettings>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const before = await tx.selectFrom('tenant_settings').selectAll().forUpdate().executeTakeFirstOrThrow()
      if (before.version !== body.version) throw new AppError('STALE')
      const { version, ...after } = body
      await tx.updateTable('tenant_settings').set({ name_ar: body.nameAr, name_en: body.nameEn, description: body.description, phone: body.phone, whatsapp: body.whatsapp, governorate: body.governorate, address: body.address, version: version + 1 }).where('tenant_id', '=', actor.tenantId).execute()
      await auditTenant(tx, actor, { action: 'settings.updated', entity: 'settings', before: { nameAr: before.name_ar, nameEn: before.name_en, description: before.description, phone: before.phone, whatsapp: before.whatsapp, governorate: before.governorate, address: before.address }, after })
    })
  }

  @Get('audit') @Tenant('audit.view', 'Activity log, newest first, with a tamper check')
  audit(@Query(valid(cursorPage)) q: z.infer<typeof cursorPage>, @Actor() actor: TenantActor): Promise<AuditPage> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const items = await this.entries(tx, q.limit + 1, q.before)
      const more = items.length > q.limit
      if (more) items.pop()
      const brokenAt = q.before ? null : (await sql<{ s: number | null }>`select first_broken_audit_seq() as s`.execute(tx)).rows[0]!.s
      return { items, nextBefore: more ? items.at(-1)!.seq : null, brokenAt }
    })
  }
}
