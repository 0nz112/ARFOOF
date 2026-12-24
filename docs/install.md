# التثبيت المحلي

## باستخدام Docker

```bash
export POSTGRES_PASSWORD=اختر-كلمة-مرور
docker compose up --build
```
ثم افتح http://localhost:3000

## دون Docker

المتطلبات: Node.js 24 وPostgreSQL 14 أو أحدث.

```bash
cp .env.example .env      # عدّل DATABASE_URL
npm ci
npm run build
npm run migrate
npm start
```

للتطوير مع تحديث الواجهة تلقائياً: `npm run dev`.

مستخدم قاعدة البيانات يحتاج إلى صلاحية إنشاء دور (`CREATEROLE`) لأن الترحيل ينشئ الدور المقيد `retail_app`.

## متجر تجريبي بحساب لكل دور

```bash
npm run seed
```
يطبع كلمة مرور عشوائية للحسابات: `owner` `manager` `cashier` `inventory` `accountant` `orders` `delivery`. هذا للتطوير فقط، ويرفض العمل في وضع الإنتاج.

## الاختبارات

```bash
npm run test:unit
TEST_DATABASE_URL=postgresql://... npm run test:int   # قاعدة مخصصة، تُمسح كلها
E2E_DATABASE_URL=postgresql://... npm run test:e2e    # قاعدة مخصصة، تُمسح كلها
```

## تعديل مخطط قاعدة البيانات

عدّل `apps/api/prisma/schema.prisma` ثم أنشئ ملف ترحيل جديداً في `prisma/migrations` (يمكن توليده بـ `npx prisma migrate diff`). أي جدول جديد فيه `orgId` يحتاج إلى سياسة RLS مثل الموجودة في الترحيل الثاني، واختبار العزل يفشل إن نسيتها.
