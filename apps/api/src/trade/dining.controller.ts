import { randomUUID } from 'node:crypto'
import { Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post } from '@nestjs/common'
import { kitchenChanges, type AddonGroup, type KitchenLine } from '@platform/commerce'
import { sql, type Database } from '@platform/database'
import { id, kitchenStep, moveBill, saveAddonGroup, saveBill, saveTable, type KitchenTicket, type Table, type z } from '@platform/validation'
import { Accepts, Actor, Tenant, TENANT_DB, valid, type TenantActor } from '../common/access.ts'
import { auditTenant } from '../common/audit.ts'
import { AppError } from '../common/errors.ts'
import { fullTitle, listGroups } from './choices.ts'
import { goodsFor, priceLine } from './goods.ts'
import { kitchenLine, readTables, readTickets, shopTools, tellKitchen } from './kitchen.ts'

/** Tables, open bills, the kitchen and add-ons: what restaurants and cafes need on top of an ordinary till. */
@Controller('v1')
export class DiningController {
  constructor(@Inject(TENANT_DB) private readonly db: Database) {}

  @Get('tables') @Tenant('signed_in', 'Every table, including the ones out of use')
  all(@Actor() actor: TenantActor): Promise<Table[]> { return this.db.withTenant(actor.tenantId, (tx) => readTables(tx, true)) }
  @Post('tables') @Tenant('settings.manage', 'Add a table') @Accepts(saveTable)
  add(@Body(valid(saveTable)) b: z.infer<typeof saveTable>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const { id: branch_id } = await tx.selectFrom('branches').select('id').where('is_default', '=', true).executeTakeFirstOrThrow()
      const t = await tx.insertInto('restaurant_tables').values({ tenant_id: actor.tenantId, branch_id, name: b.name, seats: b.seats, is_active: b.isActive }).returning('id').executeTakeFirstOrThrow()
      await auditTenant(tx, actor, { action: 'table.saved', entity: 'table', entityId: t.id, after: b }); return t
    })
  }
  @Patch('tables/:id') @HttpCode(204) @Tenant('settings.manage', 'Rename a table or take it out of use') @Accepts(saveTable)
  edit(@Param('id', valid(id)) tableId: string, @Body(valid(saveTable)) b: z.infer<typeof saveTable>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!b.isActive && await tx.selectFrom('suspended_sales').select('id').where('table_id', '=', tableId).where('resumed_at', 'is', null).where('cancelled_at', 'is', null).executeTakeFirst()) throw new AppError('TOOL_IN_USE')
      if (!(await tx.updateTable('restaurant_tables').set({ name: b.name, seats: b.seats, is_active: b.isActive }).where('id', '=', tableId).returning('id').executeTakeFirst())) throw new AppError('NOT_FOUND')
      await auditTenant(tx, actor, { action: 'table.saved', entity: 'table', entityId: tableId, after: b })
    })
  }

  @Get('pos/tables') @Tenant('sales.create', 'Tables and their open bills')
  tables(@Actor() actor: TenantActor): Promise<Table[]> { return this.db.withTenant(actor.tenantId, (tx) => readTables(tx)) }
  @Post('pos/bills') @HttpCode(200) @Tenant('sales.create', 'Save what a table ordered and, if asked, tell the kitchen what changed') @Accepts(saveBill)
  bill(@Body(valid(saveBill)) b: z.infer<typeof saveBill>, @Actor() actor: TenantActor): Promise<{ id: string | null; version: number; ticket: KitchenTicket | null }> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      const tenant_id = actor.tenantId, table = await tx.selectFrom('restaurant_tables').select(['id', 'branch_id']).where('id', '=', b.tableId).where('is_active', '=', true).executeTakeFirst(); if (!table) throw new AppError('NOT_FOUND')
      const open = await tx.selectFrom('suspended_sales').select(['id', 'version', 'sent']).where('table_id', '=', b.tableId).where('resumed_at', 'is', null).where('cancelled_at', 'is', null).forUpdate().executeTakeFirst()
      // Another till changed this table since the screen was loaded.
      if ((open?.version ?? null) !== b.version) throw new AppError('STALE')
      const goods = await goodsFor(tx, b.cart.lines.map((l) => l.variantId)), now = b.cart.lines.map((l) => { const p = priceLine(goods, l); return kitchenLine(l, fullTitle([p.good.name, p.good.title].filter(Boolean).join('، '), null), p.addons.map((a) => a.nameAr)) })
      const sent = (open?.sent ?? []) as KitchenLine[], empty = now.length === 0, tell = (b.send || empty) && (await shopTools(tx)).includes('kitchen')
      if (empty && !open) return { id: null, version: 0, ticket: null }
      const billId = open?.id ?? randomUUID(), version = (open?.version ?? 0) + 1, change = tell ? kitchenChanges(sent, now) : { added: [], cancelled: [] }
      const values = { cart: JSON.stringify(b.cart), version, sent: JSON.stringify(tell ? now : sent), ...(empty && { cancelled_at: new Date() }) }
      if (open) await tx.updateTable('suspended_sales').set(values).where('id', '=', billId).execute()
      else await tx.insertInto('suspended_sales').values({ id: billId, tenant_id, register_id: b.registerId, user_id: actor.userId, table_id: b.tableId, ...values }).execute()
      const ticket = await tellKitchen(tx, { tenantId: tenant_id, userId: actor.userId, branchId: table.branch_id, service: 'dine_in', tableId: table.id, billId }, change.added, change.cancelled)
      if (change.cancelled.length) await auditTenant(tx, actor, { action: 'kitchen.stopped', entity: 'table', entityId: table.id, after: { items: change.cancelled.map((l) => `${l.quantity} × ${l.name}`) } })
      return { id: empty ? null : billId, version: empty ? 0 : version, ticket }
    })
  }
  @Post('pos/bills/:id/move') @HttpCode(204) @Tenant('sales.create', 'Move an open bill to a free table') @Accepts(moveBill)
  move(@Param('id', valid(id)) billId: string, @Body(valid(moveBill)) b: z.infer<typeof moveBill>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => {
      if (!(await tx.updateTable('suspended_sales').set({ table_id: b.tableId, version: sql`version + 1` }).where('id', '=', billId).where('table_id', 'is not', null).where('resumed_at', 'is', null).where('cancelled_at', 'is', null).returning('id').executeTakeFirst())) throw new AppError('NOT_FOUND')
      await tx.updateTable('kitchen_orders').set({ table_id: b.tableId }).where('bill_id', '=', billId).where('status', 'in', ['queued', 'preparing', 'ready']).execute()
      await auditTenant(tx, actor, { action: 'table.moved', entity: 'table', entityId: b.tableId })
    })
  }

  @Get('pos/kitchen') @Tenant('kitchen.manage', 'Tickets the kitchen is working on')
  kitchen(@Actor() actor: TenantActor): Promise<KitchenTicket[]> { return this.db.withTenant(actor.tenantId, (tx) => readTickets(tx)) }
  @Post('pos/kitchen/:id') @HttpCode(204) @Tenant('kitchen.manage', 'Move a ticket along: preparing, ready, served') @Accepts(kitchenStep)
  async step(@Param('id', valid(id)) ticketId: string, @Body(valid(kitchenStep)) b: z.infer<typeof kitchenStep>, @Actor() actor: TenantActor): Promise<void> {
    const row = await this.db.withTenant(actor.tenantId, (tx) => tx.updateTable('kitchen_orders').set({ status: b.status, ...(b.status === 'ready' && { ready_at: new Date() }) }).where('id', '=', ticketId).where('status', '<>', 'cancelled').returning('id').executeTakeFirst())
    if (!row) throw new AppError('NOT_FOUND')
  }

  @Get('addons') @Tenant('products.view', 'Add-on groups and their prices')
  groups(@Actor() actor: TenantActor): Promise<AddonGroup[]> { return this.db.withTenant(actor.tenantId, (tx) => listGroups(tx)) }
  private values(b: z.infer<typeof saveAddonGroup>) { return { name_ar: b.nameAr, name_en: b.nameEn, min_choices: b.min, max_choices: b.max, choices: JSON.stringify(b.choices.map((c) => ({ ...c, id: c.id ?? randomUUID() }))) } }
  @Post('addons') @Tenant('products.edit_price', 'Add a group of add-ons') @Accepts(saveAddonGroup)
  addGroup(@Body(valid(saveAddonGroup)) b: z.infer<typeof saveAddonGroup>, @Actor() actor: TenantActor): Promise<{ id: string }> {
    return this.db.withTenant(actor.tenantId, async (tx) => { const g = await tx.insertInto('addon_groups').values({ tenant_id: actor.tenantId, ...this.values(b) }).returning('id').executeTakeFirstOrThrow(); await auditTenant(tx, actor, { action: 'addons.saved', entity: 'addons', entityId: g.id, after: b }); return g })
  }
  @Patch('addons/:id') @HttpCode(204) @Tenant('products.edit_price', 'Change a group of add-ons or its prices') @Accepts(saveAddonGroup)
  editGroup(@Param('id', valid(id)) groupId: string, @Body(valid(saveAddonGroup)) b: z.infer<typeof saveAddonGroup>, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => { if (!(await tx.updateTable('addon_groups').set(this.values(b)).where('id', '=', groupId).where('deleted_at', 'is', null).returning('id').executeTakeFirst())) throw new AppError('NOT_FOUND'); await auditTenant(tx, actor, { action: 'addons.saved', entity: 'addons', entityId: groupId, after: b }) })
  }
  @Delete('addons/:id') @HttpCode(204) @Tenant('products.edit_price', 'Remove a group from every product')
  removeGroup(@Param('id', valid(id)) groupId: string, @Actor() actor: TenantActor): Promise<void> {
    return this.db.withTenant(actor.tenantId, async (tx) => { await tx.deleteFrom('product_addon_groups').where('group_id', '=', groupId).execute(); await tx.updateTable('addon_groups').set({ deleted_at: new Date() }).where('id', '=', groupId).execute(); await auditTenant(tx, actor, { action: 'addons.deleted', entity: 'addons', entityId: groupId }) })
  }
}
