// يطبق ملفات prisma/migrations بالترتيب، كل ملف في معاملة واحدة، ويسجلها في جدول _prisma_migrations المتوافق مع Prisma.
import 'dotenv/config';
import { createHash, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pg from 'pg';

const dir = join(dirname(fileURLToPath(import.meta.url)), '../prisma/migrations');
if (!process.env.DATABASE_URL) { console.error('DATABASE_URL is not set'); process.exit(1); }
const db = new pg.Client({ connectionString: process.env.DATABASE_URL });
await db.connect();
try {
  await db.query('SELECT pg_advisory_lock(727401)');
  await db.query(`CREATE TABLE IF NOT EXISTS "_prisma_migrations" (id VARCHAR(36) PRIMARY KEY, checksum VARCHAR(64) NOT NULL, finished_at TIMESTAMPTZ, migration_name VARCHAR(255) NOT NULL, logs TEXT, rolled_back_at TIMESTAMPTZ, started_at TIMESTAMPTZ NOT NULL DEFAULT now(), applied_steps_count INTEGER NOT NULL DEFAULT 0)`);
  const done = new Map((await db.query('SELECT migration_name, checksum FROM "_prisma_migrations" WHERE finished_at IS NOT NULL')).rows.map((r) => [r.migration_name, r.checksum]));
  let n = 0;
  for (const name of readdirSync(dir).filter((f) => /^\d{14}_/.test(f)).sort()) {
    const sql = readFileSync(join(dir, name, 'migration.sql'), 'utf8');
    const sum = createHash('sha256').update(sql).digest('hex');
    if (done.has(name)) { if (done.get(name) !== sum) console.warn(`! ${name} was modified after it was applied`); continue; }
    await db.query('BEGIN');
    try {
      await db.query(sql);
      await db.query('INSERT INTO "_prisma_migrations"(id, checksum, finished_at, migration_name, applied_steps_count) VALUES ($1,$2,now(),$3,1)', [randomUUID(), sum, name]);
      await db.query('COMMIT'); n++; console.log(`applied ${name}`);
    } catch (e) { await db.query('ROLLBACK'); throw new Error(`${name}: ${e.message}`); }
  }
  console.log(n ? `${n} migration(s) applied` : 'database is up to date');
} finally { await db.end(); }
