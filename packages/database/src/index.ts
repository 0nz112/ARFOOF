import { Kysely, PostgresDialect, sql, type Transaction } from 'kysely'
import pg from 'pg'
import type { DB } from './types.gen.ts'

export type { DB } from './types.gen.ts'
export { sql } from 'kysely'
export type Tx = Transaction<DB>

// Whole minor units fit a JS number up to 9 quadrillion. Refuse to round anything larger.
const parseInteger = (value: string): number => {
  const n = Number(value)
  if (!Number.isSafeInteger(n)) throw new RangeError(`integer out of safe range: ${value}`)
  return n
}
const INT8 = 20 // PostgreSQL's type id for bigint
const types = {
  getTypeParser: ((oid: number, format?: 'text' | 'binary'): unknown => (oid === INT8 ? parseInteger : pg.types.getTypeParser(oid, format))) as pg.CustomTypesConfig['getTypeParser'],
}

export interface Database {
  /** Runs work for one merchant. Row level security limits every query in it to that merchant. */
  withTenant<T>(tenantId: string, work: (tx: Tx) => Promise<T>): Promise<T>
  /** Lookups made before the merchant is known. Only the narrow auth functions are useful here. */
  preAuth: Kysely<DB>
  close(): Promise<void>
}
export interface PlatformDatabase {
  transaction<T>(work: (tx: Tx) => Promise<T>): Promise<T>
  query: Kysely<DB>
  close(): Promise<void>
}

const connect = (connectionString: string, max: number) => {
  const pool = new pg.Pool({ connectionString, max, types, connectionTimeoutMillis: 5_000, idleTimeoutMillis: 30_000 })
  pool.on('error', (error) => console.error(JSON.stringify({ level: 'error', msg: 'idle database connection failed', error: error.message })))
  return new Kysely<DB>({ dialect: new PostgresDialect({ pool }) })
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Refuses to start if the login could step around tenant isolation. */
export async function assertUnprivileged(db: Kysely<DB>, expected: string): Promise<void> {
  const { rows } = await sql<{ name: string; privileged: boolean }>`
    select r.rolname as name, (r.rolsuper or r.rolbypassrls or pg_has_role(r.oid, 'app_owner', 'member')) as privileged
    from pg_roles r where r.rolname = session_user`.execute(db)
  const role = rows[0]
  if (!role || role.privileged || role.name !== expected) throw new Error(`database login must be the unprivileged role ${expected}`)
}

/** The newest file in migrations/. A test keeps it in step. */
export const LATEST_MIGRATION = '0008_trades.sql'
/** Throws, saying why, until the database has every table this version was written for. */
export async function assertMigrated(url: string): Promise<void> {
  const client = new pg.Client({ connectionString: url, connectionTimeoutMillis: 5_000 })
  client.on('error', () => undefined)
  try {
    await client.connect()
    if (!(await client.query('select 1 from schema_migrations where name = $1', [LATEST_MIGRATION])).rowCount) throw new Error(`${LATEST_MIGRATION} has not been applied`)
  } finally { await client.end().catch(() => undefined) }
}

export function createTenantDatabase(url: string, max = 10): Database {
  const db = connect(url, max)
  return {
    preAuth: db,
    withTenant: (tenantId, work) => {
      if (!UUID.test(tenantId)) throw new Error('invalid tenant id')
      return db.transaction().execute(async (tx) => {
        // true = local to this transaction, so a pooled connection never carries a merchant over to the next request
        await sql`select set_config('app.tenant_id', ${tenantId}, true)`.execute(tx)
        return work(tx)
      })
    },
    close: () => db.destroy(),
  }
}
export function createPlatformDatabase(url: string, max = 5): PlatformDatabase {
  const db = connect(url, max)
  return { query: db, transaction: (work) => db.transaction().execute(work), close: () => db.destroy() }
}
