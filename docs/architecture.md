# البنية وقاعدة البيانات

## مسار البيع

```mermaid
sequenceDiagram
  participant P as الكاشير
  participant A as الخادم
  participant D as PostgreSQL
  participant S as المتجر والأجهزة الأخرى
  P->>A: POST /api/sales + idempotencyKey
  A->>D: BEGIN، دور retail_app، app.org_id
  A->>D: فاتورة + أسطر + دفعات
  A->>D: حركة مخزنية (المشغل يخصم الرصيد أو يرفض)
  A->>D: pg_notify
  A->>D: COMMIT
  D-->>S: يصل الإشعار بعد نجاح المعاملة فقط
```

## قرارات أساسية

- **الحجز والبيع:** الطلب الإلكتروني يزيد `reserved` فقط. عند التسليم يُغلق الحجز ويُسجل الخصم والإيراد مرة واحدة. الطلب غير المؤكد يُلغى بعد انتهاء مدة الحجز (24 ساعة افتراضياً).
- **آخر قطعة:** التحديث مشروط في SQL على صف المخزون، فلا ينجح طلبان معاً.
- **الكلفة:** المتوسط المرجح، يُحدَّث عند استلام المشتريات. خصم المورد ومصاريف النقل توزع على كلفة الأصناف. كل سطر فاتورة يحفظ كلفته وقت البيع.
- **الأرباح:** تالف ومفقود وفروقات الجرد تُحسب خسارة. الإدخال والإخراج اليدوي لا يؤثر في الربح.
- **الصلاحية:** الدفعة الأقرب انتهاءً تُصرف أولاً FEFO.
- **المال:** `numeric` في القاعدة وdecimal.js في الحساب، لا Floating Point.
- **الزمن الحقيقي:** Socket.IO فوق PostgreSQL LISTEN/NOTIFY، فيعمل مع أكثر من نسخة خادم دون Redis.
- **بوابات الدفع:** أضفها في `GATEWAYS` داخل `apps/api/src/storefront.ts`.
- **الاشتراكات:** `Organization` فيه `plan` و`planExpiresAt` و`limits` جاهزة للربط، ولا يوجد تحصيل اشتراكات حالياً.

## ERD

كل جدول يخص متجراً فيه `orgId` وسياسة عزل. المخطط الكامل بالحقول والفهارس في `apps/api/prisma/schema.prisma`، والقيود والمشغلات في الترحيل `20261224000002_integrity`.

```mermaid
erDiagram
  Organization ||--o{ Store : has
  Organization ||--o{ User : employs
  Store ||--|| StoreSettings : configures
  Role ||--o{ User : assigned
  Role ||--o{ RolePermission : grants
  Permission ||--o{ RolePermission : in
  User ||--o{ UserPermission : overrides
  User ||--o{ Session : opens
  Branch ||--o{ Warehouse : contains
  Category ||--o{ Category : parent
  Category ||--o{ Product : groups
  Brand ||--o{ Product : brands
  Supplier ||--o{ Product : supplies
  Product ||--o{ ProductVariant : variants
  Product ||--o{ ProductImage : images
  ProductVariant ||--o{ Barcode : codes
  ProductVariant ||--o{ Inventory : stocked
  Warehouse ||--o{ Inventory : holds
  ProductVariant ||--o{ StockMovement : ledger
  ProductVariant ||--o{ StockBatch : expiry
  Customer ||--o{ Sale : buys
  CashierSession ||--o{ Sale : during
  Sale ||--|{ SaleItem : lines
  Sale ||--o{ Payment : paid
  Sale ||--o{ Return : returned
  Return ||--|{ ReturnItem : lines
  Customer ||--o{ Order : places
  Order ||--|{ OrderItem : lines
  Order ||--o{ OrderStatusHistory : history
  Order ||--o{ StockReservation : reserves
  Order ||--o| Sale : becomes
  Supplier ||--o{ Purchase : receives
  Purchase ||--|{ PurchaseItem : lines
  Purchase ||--o{ PurchaseReturn : returned
  Customer ||--o{ LoyaltyTransaction : points
  Customer ||--o{ Coupon : personal
  StockCount ||--o{ StockCountItem : counted
  StockTransfer ||--|{ StockTransferItem : moves
```

جداول أخرى: `Expense` `HeldCart` `DeliveryZone` `Notification` `AuditLog` `ContactMessage` `FileAsset` `Counter`.
