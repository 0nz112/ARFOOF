import 'reflect-metadata';
import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import { hashPassword, OrgService, zNewStore } from './auth';
import { Db } from './db';
import { createApp } from './server';

/** ينشئ متجر demo للتطوير بحساب لكل دور. كلمة المرور عشوائية في كل مرة ما لم تحدد DEMO_PASSWORD */
async function main() {
  if (process.env.NODE_ENV === 'production' && process.env.ALLOW_DEMO !== 'true') throw new Error('Demo accounts are for development. Set ALLOW_DEMO=true to force.');
  const password = process.env.DEMO_PASSWORD ?? randomBytes(9).toString('base64url');
  const app = await createApp(); const db = app.get(Db);
  const orgId = await app.get(OrgService).create(zNewStore.parse({ storeName: 'رفوف التجريبي', storeNameEn: 'Rufuf Demo', slug: 'demo', phone: '07701234567', ownerName: 'مالك تجريبي', login: 'owner', password, demo: true }));
  await db.tenant(orgId, async (tx) => {
    const branch = await tx.branch.findFirstOrThrow(), passwordHash = await hashPassword(password);
    for (const r of await tx.role.findMany({ where: { key: { not: 'owner' } } })) await tx.user.create({ data: { name: r.nameAr + ' تجريبي', login: r.key, passwordHash, roleId: r.id, branchId: branch.id } });
    await tx.storeSettings.updateMany({ data: { tagline: 'كل ما يحتاجه بيتك على رف واحد', address: 'بغداد، الكرادة، شارع 62' } });
  });
  console.log(`Demo store ready: /s/demo\nLogins: owner, manager, cashier, inventory, accountant, orders, delivery\nPassword for all: ${password}`);
  await app.close(); process.exit(0);
}
main().catch((e) => { console.error(e.message ?? e); process.exit(1); });
