// Creates the first Super Admin, or resets one: pnpm admin:create you@example.com "Full Name" [--reset]
import { hashPassword, temporaryPassword } from '@platform/auth'
import { createPlatformDatabase } from '@platform/database'

try { process.loadEnvFile(`${import.meta.dirname}/../../../.env`) } catch { /* containers set the environment */ }
const [email, name] = process.argv.slice(2).filter((a) => !a.startsWith('--'))
if (!email?.includes('@') || !name) { console.error('Usage: admin:create <email> <full name> [--reset]'); process.exit(1) }
const db = createPlatformDatabase(process.env.DATABASE_PLATFORM_URL!, 1)
const password = temporaryPassword()
const values = { email: email.toLowerCase(), full_name: name, password_hash: await hashPassword(password), role: 'super_admin', status: 'active' }
await db.transaction(async (tx) => {
  const existing = await tx.selectFrom('platform_admins').select('id').where('email', '=', values.email).executeTakeFirst()
  if (existing && !process.argv.includes('--reset')) throw new Error(`${email} already exists. Add --reset to replace the password and authenticator.`)
  const { id } = existing
    ? await tx.updateTable('platform_admins').set({ ...values, mfa_secret_encrypted: null, mfa_enabled_at: null, mfa_last_step: null }).where('id', '=', existing.id).returning('id').executeTakeFirstOrThrow()
    : await tx.insertInto('platform_admins').values(values).returning('id').executeTakeFirstOrThrow()
  await tx.updateTable('platform_sessions').set({ revoked_at: new Date() }).where('admin_id', '=', id).where('revoked_at', 'is', null).execute()
  await tx.updateTable('platform_recovery_codes').set({ used_at: new Date() }).where('admin_id', '=', id).where('used_at', 'is', null).execute()
  await tx.insertInto('platform_audit_logs').values({ action: existing ? 'admin.reset' : 'admin.created', entity_type: 'platform_admin', entity_id: id, reason: 'command line' }).execute()
})
await db.close()
console.log(`Email:    ${values.email}\nPassword: ${password}\nYou will set up an authenticator app at the first sign-in.`)
