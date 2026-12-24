import type { Tx } from '@platform/database'
import type { PlatformActor, TenantActor } from './access.ts'

export interface AuditEvent { action: string; entity: string; entityId?: string | null; before?: object | null; after?: object | null; reason?: string | null }
const json = (v: object | null | undefined) => (v ? JSON.stringify(v) : null)

/** Written in the same transaction as the change: if one fails, neither is saved. Never pass passwords or tokens here. */
export async function auditTenant(tx: Tx, a: Pick<TenantActor, 'tenantId' | 'requestId' | 'ip'> & Partial<TenantActor>, e: AuditEvent): Promise<void> {
  await tx.insertInto('audit_logs').values({
    tenant_id: a.tenantId, seq: 0, hash: Buffer.alloc(0), // the database trigger sets both
    actor_type: a.userId ? 'user' : 'system', actor_id: a.userId ?? null, actor_role: a.userId ? (a.isOwner ? 'owner' : 'employee') : null, session_id: a.sessionId ?? null,
    action: e.action, entity_type: e.entity, entity_id: e.entityId ?? null, before: json(e.before), after: json(e.after), reason: e.reason ?? null, request_id: a.requestId, ip: a.ip,
  }).execute()
}
export async function auditPlatform(tx: Tx, a: Pick<PlatformActor, 'requestId' | 'ip'> & Partial<PlatformActor>, e: AuditEvent & { tenantId?: string | null }): Promise<void> {
  await tx.insertInto('platform_audit_logs').values({
    admin_id: a.adminId ?? null, tenant_id: e.tenantId ?? null, action: e.action, entity_type: e.entity, entity_id: e.entityId ?? null,
    before: json(e.before), after: json(e.after), reason: e.reason ?? null, request_id: a.requestId, ip: a.ip,
  }).execute()
}
