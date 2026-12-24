import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common'
import { hashPassword, temporaryPassword } from '@platform/auth'
import { sql, type Database, type Tx } from '@platform/database'
import type { Permission } from '@platform/permissions'
import { createEmployee, id, saveRole, updateEmployee, type Employee, type NewCredentials, type Role, type z } from '@platform/validation'
import { Accepts, Actor, Tenant, TENANT_DB, valid, type TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'

export async function limits(tx: Tx) {
  return tx.selectFrom('subscriptions as s').innerJoin('subscription_plans as p', 'p.id', 's.plan_id').where('s.is_current', '=', true)
    .select([sql<number | null>`coalesce(s.max_employees, p.max_employees)`.as('employees'), sql<number | null>`coalesce(s.max_products, p.max_products)`.as('products'), sql<number | null>`coalesce(s.max_branches, p.max_branches)`.as('branches')]).executeTakeFirst()
}

@Controller('v1')
export class TeamController {
  constructor(@Inject(TENANT_DB) private readonly db: Database) {}

  /** Nobody can hand out, or take over, more than they hold themselves. */
  private assertHolds(actor: TenantActor, permissions: Iterable<string>) {
    if (actor.isOwner) return
    for (const p of permissions) if (!actor.permissions.has(p as Permission)) throw new AppError('FORBIDDEN')
  }
  private async permissionsOfRoles(tx: Tx, roleIds: string[]): Promise<string[]> {
    const found = await tx.selectFrom('roles').select('id').where('id', 'in', roleIds).execute()
    if (found.length !== new Set(roleIds).size) throw new AppError('INVALID_INPUT', { roleIds: 'invalid' })
    return (await tx.selectFrom('role_permissions').select('permission_key').where('role_id', 'in', roleIds).execute()).map((r) => r.permission_key)
  }
  private async lockEmployee(tx: Tx, actor: TenantActor, userId: string) {
    const user = await tx.selectFrom('users').select(['id', 'username', 'full_name', 'phone', 'status', 'is_owner']).where('id', '=', userId).forUpdate().executeTakeFirst()
    if (!user) throw new AppError('NOT_FOUND')
    if (user.is_owner || user.id === actor.userId) throw new AppError('FORBIDDEN') // owners and your own access are changed elsewhere
    const roleIds = (await tx.selectFrom('user_roles').select('role_id').where('user_id', '=', userId).execute()).map((r) => r.role_id)
    if (roleIds.length) this.assertHolds(actor, await this.permissionsOfRoles(tx, roleIds))
    return { ...user, roleIds }
  }
  private async assertRoom(tx: Tx, tenantId: string) {
    await sql`select pg_advisory_xact_lock(hashtextextended(${`employees:${tenantId}`}, 0))`.execute(tx)
    const max = (await limits(tx))?.employees
    if (max === null || max === undefined) return
    const { n } = await tx.selectFrom('users').select((e) => e.fn.countAll<number>().as('n')).where('status', '=', 'active').where('is_owner', '=', false).executeTakeFirstOrThrow()
    if (n >= max) throw new AppError('EMPLOYEE_LIMIT')
  }

  @Get('employees') @Tenant('employees.view', 'Everyone with an account in this business')
  list(@Actor() actor: TenantActor): Promise<Employee[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const users = await tx.selectFrom('users as u').select(['id', 'full_name', 'username', 'phone', 'is_owner', 'status', 'last_activity_at',
        sql<number>`(select count(*) from sessions s where s.user_id = u.id and s.revoked_at is null and s.expires_at > now())`.as('sessions')]).orderBy('is_owner', 'desc').orderBy('status').orderBy('full_name').execute()
      const roles = await tx.selectFrom('user_roles as ur').innerJoin('roles as r', 'r.id', 'ur.role_id').select(['ur.user_id', 'r.id', 'r.name_ar', 'r.name_en']).execute()
      return users.map((u) => ({ id: u.id, fullName: u.full_name, username: u.username, phone: u.phone, isOwner: u.is_owner, status: u.status as Employee['status'], lastActivityAt: u.last_activity_at?.toISOString() ?? null, activeSessions: u.sessions,
        roles: roles.filter((r) => r.user_id === u.id).map((r) => ({ id: r.id, nameAr: r.name_ar, nameEn: r.name_en })) }))
    })
  }

  @Post('employees') @Tenant('employees.manage', 'Add an employee. The temporary password is shown once.') @Accepts(createEmployee)
  async create(@Body(valid(createEmployee)) body: z.infer<typeof createEmployee>, @Actor() actor: TenantActor): Promise<NewCredentials> {
    const password = temporaryPassword(), password_hash = await hashPassword(password)
    return this.db.withTenant(actor.tenantId, async (tx) => {
      this.assertHolds(actor, await this.permissionsOfRoles(tx, body.roleIds))
      await this.assertRoom(tx, actor.tenantId)
      const user = await tx.insertInto('users').values({ tenant_id: actor.tenantId, username: body.username, full_name: body.fullName, phone: body.phone, password_hash }).returning('id').executeTakeFirstOrThrow()
      await tx.insertInto('user_roles').values([...new Set(body.roleIds)].map((role_id) => ({ tenant_id: actor.tenantId, user_id: user.id, role_id }))).execute()
      await auditTenant(tx, actor, { action: 'employee.created', entity: 'user', entityId: user.id, after: { fullName: body.fullName, username: body.username, roleIds: body.roleIds } })
      const { slug } = await tx.selectFrom('tenants').select('slug').executeTakeFirstOrThrow()
      return { business: slug, username: body.username, temporaryPassword: password }
    })
  }

  @Patch('employees/:id') @HttpCode(204) @Tenant('employees.manage', 'Change name, phone, roles or status. Disabling signs the person out at once.') @Accepts(updateEmployee)
  update(@Param('id', valid(id)) userId: string, @Body(valid(updateEmployee)) body: z.infer<typeof updateEmployee>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const before = await this.lockEmployee(tx, actor, userId)
      this.assertHolds(actor, await this.permissionsOfRoles(tx, body.roleIds))
      if (before.status === 'disabled' && body.status === 'active') await this.assertRoom(tx, actor.tenantId)
      await tx.updateTable('users').set({ full_name: body.fullName, phone: body.phone, status: body.status }).where('id', '=', userId).execute()
      await tx.deleteFrom('user_roles').where('user_id', '=', userId).execute()
      await tx.insertInto('user_roles').values([...new Set(body.roleIds)].map((role_id) => ({ tenant_id: actor.tenantId, user_id: userId, role_id }))).execute()
      if (body.status === 'disabled') await this.revoke(tx, userId)
      await auditTenant(tx, actor, { action: body.status === 'disabled' && before.status === 'active' ? 'employee.disabled' : 'employee.updated', entity: 'user', entityId: userId, before: { fullName: before.full_name, phone: before.phone, status: before.status, roleIds: before.roleIds }, after: body })
    })
  }

  @Post('employees/:id/reset-password') @HttpCode(200) @Tenant('employees.manage', 'Give a new temporary password and sign the person out')
  async reset(@Param('id', valid(id)) userId: string, @Actor() actor: TenantActor): Promise<NewCredentials> {
    const password = temporaryPassword(), password_hash = await hashPassword(password)
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const user = await this.lockEmployee(tx, actor, userId)
      await tx.updateTable('users').set({ password_hash, must_change_password: true }).where('id', '=', userId).execute()
      await this.revoke(tx, userId)
      await auditTenant(tx, actor, { action: 'employee.password_reset', entity: 'user', entityId: userId })
      const { slug } = await tx.selectFrom('tenants').select('slug').executeTakeFirstOrThrow()
      return { business: slug, username: user.username, temporaryPassword: password }
    })
  }

  @Post('employees/:id/sign-out') @HttpCode(204) @Tenant('employees.manage', 'End all of a person\'s sessions')
  signOut(@Param('id', valid(id)) userId: string, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      await this.lockEmployee(tx, actor, userId)
      await this.revoke(tx, userId)
      await auditTenant(tx, actor, { action: 'employee.signed_out', entity: 'user', entityId: userId })
    })
  }
  private revoke(tx: Tx, userId: string) { return tx.updateTable('sessions').set({ revoked_at: new Date() }).where('user_id', '=', userId).where('revoked_at', 'is', null).execute() }

  @Get('roles') @Tenant('employees.view', 'Roles and what each one allows')
  roles(@Actor() actor: TenantActor): Promise<Role[]> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const roles = await tx.selectFrom('roles as r').select(['id', 'name_ar', 'name_en', 'system_key', sql<string[]>`array(select permission_key from role_permissions p where p.role_id = r.id order by 1)`.as('permissions'), sql<number>`(select count(distinct user_id) from user_roles ur where ur.role_id = r.id)`.as('members')]).orderBy('created_at').orderBy('name_en').execute()
      return roles.map((r) => ({ id: r.id, nameAr: r.name_ar, nameEn: r.name_en, isDefault: r.system_key !== null, permissions: r.permissions as Permission[], members: r.members }))
    })
  }
  @Post('roles') @Tenant('employees.manage', 'Create a role') @Accepts(saveRole)
  createRole(@Body(valid(saveRole)) body: z.infer<typeof saveRole>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      this.assertHolds(actor, body.permissions)
      const role = await tx.insertInto('roles').values({ tenant_id: actor.tenantId, name_ar: body.nameAr, name_en: body.nameEn }).returning('id').executeTakeFirstOrThrow()
      await this.setPermissions(tx, actor.tenantId, role.id, body.permissions)
      await auditTenant(tx, actor, { action: 'role.created', entity: 'role', entityId: role.id, after: body })
      return role
    })
  }
  @Patch('roles/:id') @HttpCode(204) @Tenant('employees.manage', 'Change a role. It takes effect on the next request of everyone who has it.') @Accepts(saveRole)
  updateRole(@Param('id', valid(id)) roleId: string, @Body(valid(saveRole)) body: z.infer<typeof saveRole>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const before = await this.lockRole(tx, actor, roleId)
      this.assertHolds(actor, body.permissions)
      await tx.updateTable('roles').set({ name_ar: body.nameAr, name_en: body.nameEn }).where('id', '=', roleId).execute()
      await tx.deleteFrom('role_permissions').where('role_id', '=', roleId).execute()
      await this.setPermissions(tx, actor.tenantId, roleId, body.permissions)
      await auditTenant(tx, actor, { action: 'role.updated', entity: 'role', entityId: roleId, before, after: body })
    })
  }
  @Delete('roles/:id') @HttpCode(204) @Tenant('employees.manage', 'Delete a role nobody has')
  deleteRole(@Param('id', valid(id)) roleId: string, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const before = await this.lockRole(tx, actor, roleId)
      if (await tx.selectFrom('user_roles').select('id').where('role_id', '=', roleId).executeTakeFirst()) throw new AppError('ROLE_IN_USE')
      await tx.deleteFrom('roles').where('id', '=', roleId).execute()
      await auditTenant(tx, actor, { action: 'role.deleted', entity: 'role', entityId: roleId, before })
    })
  }
  private async lockRole(tx: Tx, actor: TenantActor, roleId: string) {
    const role = await tx.selectFrom('roles').select(['name_ar', 'name_en']).where('id', '=', roleId).forUpdate().executeTakeFirst()
    if (!role) throw new AppError('NOT_FOUND')
    const permissions = await this.permissionsOfRoles(tx, [roleId])
    this.assertHolds(actor, permissions)
    // Editing a role you have yourself would change your own access.
    if (!actor.isOwner && await tx.selectFrom('user_roles').select('id').where('role_id', '=', roleId).where('user_id', '=', actor.userId).executeTakeFirst()) throw new AppError('FORBIDDEN')
    return { nameAr: role.name_ar, nameEn: role.name_en, permissions }
  }
  private async setPermissions(tx: Tx, tenant_id: string, role_id: string, permissions: string[]) {
    if (permissions.length) await tx.insertInto('role_permissions').values([...new Set(permissions)].map((permission_key) => ({ tenant_id, role_id, permission_key }))).execute()
  }
}
