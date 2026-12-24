import { createHash } from 'node:crypto'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import pg from 'pg'
import { PERMISSIONS } from '@platform/permissions'
import { ALL_THEMES } from '@platform/themes'

const quote = (client: pg.Client, format: string, ...args: string[]) =>
  client.query<{ sql: string }>(`select format($1, ${args.map((_, i) => `$${i + 2}::text`).join(', ')}) as sql`, [format, ...args]).then((r) => r.rows[0]!.sql)

const connect = async (url: string) => {
  const client = new pg.Client({ connectionString: url })
  await client.connect()
  return client
}

/** Creates the three database roles. Safe to run again; also how passwords are rotated. */
export async function bootstrap(adminUrl: string, tenantUrl: string, platformUrl: string): Promise<void> {
  const client = await connect(adminUrl)
  try {
    await client.query(`select pg_advisory_lock(727001)`)
    await client.query(`do $$ begin
      if not exists (select 1 from pg_roles where rolname = 'app_owner') then create role app_owner nologin; end if;
      if not exists (select 1 from pg_roles where rolname = 'app_tenant') then create role app_tenant login; end if;
      if not exists (select 1 from pg_roles where rolname = 'app_platform') then create role app_platform login; end if;
    end $$`)
    for (const [role, url] of [['app_tenant', tenantUrl], ['app_platform', platformUrl]] as const) {
      const parsed = new URL(url)
      if (decodeURIComponent(parsed.username) !== role) throw new Error(`the connection string for ${role} must use the login ${role}`)
      if (!parsed.password) throw new Error(`the connection string for ${role} has no password`)
      await client.query(await quote(client, 'alter role %I password %L', role, decodeURIComponent(parsed.password)))
      await client.query(`alter role ${role} set statement_timeout = '15s'; alter role ${role} set lock_timeout = '5s';
        alter role ${role} set idle_in_transaction_session_timeout = '20s'`)
    }
    const { rows } = await client.query<{ me: string; db: string }>('select current_user as me, current_database() as db')
    const { me, db } = rows[0]!
    await client.query(await quote(client, 'grant app_owner to %I', me))
    await client.query(await quote(client, 'revoke all on database %I from public', db))
    await client.query(await quote(client, 'grant connect on database %I to app_tenant, app_platform', db))
    await client.query('create extension if not exists pg_trgm')
    await client.query('revoke create on schema public from public; grant usage, create on schema public to app_owner; grant usage on schema public to app_tenant, app_platform')
  } finally { await client.end() }
}

const DESTRUCTIVE = /\b(drop\s+(table|column|schema|database)|truncate\s+table|delete\s+from)\b/i

export async function migrate(adminUrl: string, dir = join(import.meta.dirname, '../migrations'), allowDestructive = false): Promise<string[]> {
  const client = await connect(adminUrl)
  const applied: string[] = []
  try {
    await client.query('select pg_advisory_lock(727002)')
    await client.query('set role app_owner')
    await client.query('create table if not exists schema_migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())')
    // Lets the API see whether the tables it was written for exist yet. Names only, no merchant data.
    if ((await client.query(`select 1 from pg_roles where rolname = 'app_tenant'`)).rowCount) await client.query('grant select on schema_migrations to app_tenant')
    const done = new Map((await client.query<{ name: string; checksum: string }>('select name, checksum from schema_migrations')).rows.map((r) => [r.name, r.checksum]))
    for (const name of (await readdir(dir)).filter((f) => /^\d{4}_.+\.sql$/.test(f)).sort()) {
      const text = await readFile(join(dir, name), 'utf8')
      const checksum = createHash('sha256').update(text).digest('hex')
      if (done.has(name)) {
        if (done.get(name) !== checksum) throw new Error(`${name} was edited after it ran; add a new migration instead`)
        continue
      }
      if (DESTRUCTIVE.test(text.replace(/--.*$/gm, '')) && !allowDestructive) throw new Error(`${name} removes data; review it, then run with ALLOW_DESTRUCTIVE_MIGRATIONS=yes`)
      try {
        await client.query('begin')
        await client.query(text)
        await client.query('insert into schema_migrations (name, checksum) values ($1, $2)', [name, checksum])
        await client.query('commit')
      } catch (error) {
        await client.query('rollback')
        throw new Error(`${name}: ${(error as Error).message}`, { cause: error })
      }
      applied.push(name)
    }
    for (const [key, sensitive] of Object.entries(PERMISSIONS)) {
      await client.query('insert into permissions (key, is_sensitive) values ($1, $2) on conflict (key) do update set is_sensitive = excluded.is_sensitive', [key, sensitive])
    }
    for (const t of ALL_THEMES) {
      await client.query(`insert into themes (key, category, name_ar, name_en, description_ar, description_en, is_available) values ($1,$2,$3,$4,$5,$6,true)
        on conflict (key) do update set category = excluded.category, name_ar = excluded.name_ar, name_en = excluded.name_en, description_ar = excluded.description_ar, description_en = excluded.description_en, is_available = true`, [t.key, t.category, t.nameAr, t.nameEn, t.aboutAr, t.aboutEn])
    }
    return applied
  } finally { await client.end() }
}

interface Column { table: string; column: string; type: string; nullable: boolean; generated: boolean }
const TS: Record<string, string> = {
  uuid: 'string', text: 'string', inet: 'string', numeric: 'string', xid8: 'string', date: 'Date', bool: 'boolean', int2: 'number', int4: 'number', int8: 'number',
  timestamptz: 'Date', jsonb: 'unknown', bytea: 'Buffer',
}
async function columns(client: pg.Client): Promise<Column[]> {
  return (await client.query<Column>(`
    select c.relname as "table", a.attname as "column", coalesce(b.typname, t.typname) as type, not a.attnotnull as nullable,
           (a.atthasdef or a.attidentity <> '') as generated
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_type t on t.oid = a.atttypid left join pg_type b on b.oid = t.typbasetype
    where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped and c.relname <> 'schema_migrations'
    order by c.relname, a.attnum`)).rows
}

/** Writes TypeScript types from the live schema, so a query on a missing column fails to compile. */
export async function generateTypes(adminUrl: string): Promise<string> {
  const client = await connect(adminUrl)
  try {
    const tables = Map.groupBy(await columns(client), (c) => c.table)
    let out = "// Generated by `pnpm db:types`. Do not edit.\nimport type { Generated } from 'kysely'\n\n"
    for (const [name, cols] of tables) {
      out += `export interface ${pascal(name)}Table {\n`
      for (const c of cols) {
        const base = TS[c.type]
        if (!base) throw new Error(`no TypeScript type for ${c.type} (${c.table}.${c.column})`)
        const type = c.nullable && base !== 'unknown' ? `${base} | null` : base
        out += `  ${c.column}: ${c.generated ? `Generated<${type}>` : type}\n`
      }
      out += '}\n'
    }
    return `${out}\nexport interface DB {\n${[...tables.keys()].map((t) => `  ${t}: ${pascal(t)}Table`).join('\n')}\n}\n`
  } finally { await client.end() }
}
const pascal = (s: string) => s.replace(/(^|_)(\w)/g, (_, __, c: string) => c.toUpperCase())

const AREAS: Record<string, string[]> = {
  'Platform and identity': ['tenants', 'tenant_settings', 'subscription_plans', 'subscriptions', 'subscription_payments', 'feature_flags', 'tenant_features', 'domains', 'users', 'roles', 'permissions', 'role_permissions', 'user_roles', 'sessions', 'devices', 'branches', 'audit_logs', 'approval_requests', 'platform_admins', 'platform_sessions', 'platform_recovery_codes'],
  'Catalog and inventory': ['categories', 'brands', 'suppliers', 'products', 'product_variants', 'product_images', 'product_barcodes', 'warehouses', 'inventory', 'inventory_movements', 'stock_reservations', 'stock_transfers', 'stock_transfer_items', 'stock_counts', 'stock_count_items', 'purchases', 'purchase_items', 'product_batches', 'serial_numbers'],
  'Online store and orders': ['stores', 'themes', 'theme_settings', 'customers', 'customer_addresses', 'carts', 'cart_items', 'cart_recovery_events', 'orders', 'order_items', 'order_status_history', 'order_payments', 'delivery_zones', 'delivery_fee_rules', 'stock_reservations', 'product_variants'],
  'POS and cash': ['cash_registers', 'shifts', 'cash_movements', 'sales', 'sale_items', 'suspended_sales', 'returns', 'return_items', 'receipt_print_events'],
  Accounting: ['accounts', 'accounting_periods', 'journal_entries', 'journal_entry_lines', 'expenses', 'expense_categories'],
  Restaurant: ['restaurant_tables', 'kitchen_orders', 'kitchen_order_items', 'recipes', 'recipe_ingredients', 'product_variants', 'addon_groups', 'product_addon_groups', 'products', 'suspended_sales'],
}
export async function generateErd(adminUrl: string): Promise<string> {
  const client = await connect(adminUrl)
  try {
    const keys = (await client.query<{ child: string; parent: string; cols: string[]; optional: boolean }>(`
      select k.conrelid::regclass::text as child, k.confrelid::regclass::text as parent,
             array_agg(a.attname::text order by a.attnum) filter (where a.attname <> 'tenant_id' or k.confrelid = 'tenants'::regclass) as cols, bool_or(not a.attnotnull) as optional
      from pg_constraint k join pg_attribute a on a.attrelid = k.conrelid and a.attnum = any (k.conkey) where k.contype = 'f' group by k.oid order by 1, 2`)).rows
    const all = new Set((await columns(client)).map((c) => c.table))
    let out = '# Database diagram\n\nGenerated from the live schema by `pnpm db:erd`. Every table with a `tenant_id` also links to `tenants`; those lines are left out so the diagrams stay readable. '
    out += `${all.size} tables in total.\n`
    for (const [area, tables] of Object.entries(AREAS)) {
      out += `\n## ${area}\n\n\`\`\`mermaid\nerDiagram\n`
      const linked = new Set<string>()
      for (const k of keys) {
        if (!tables.includes(k.child) || !tables.includes(k.parent) || (k.parent === 'tenants' && k.child !== 'subscriptions' && k.child !== 'users' && k.child !== 'domains')) continue
        out += `  ${k.parent} ${k.optional ? '|o' : '||'}--o{ ${k.child} : "${k.cols.join(', ')}"\n`
        linked.add(k.child).add(k.parent)
      }
      for (const t of tables) if (!linked.has(t)) out += `  ${t}\n`
      out += '```\n'
    }
    const shown = new Set(Object.values(AREAS).flat())
    out += `\n## Tables not drawn above\n\n${[...all].filter((t) => !shown.has(t)).map((t) => `\`${t}\``).join(', ')}\n`
    return out
  } finally { await client.end() }
}
