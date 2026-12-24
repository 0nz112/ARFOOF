const P = <T extends Record<string, [string, string, string]>>(x: T) => x;
export const PERMISSIONS = P({
  'pos.use': ['pos', 'استخدام الكاشير', 'Use the register'],
  'pos.discount': ['pos', 'تقديم الخصومات', 'Give discounts'],
  'pos.discount_unlimited': ['pos', 'تجاوز حد الخصم', 'Exceed discount limit'],
  'pos.price_override': ['pos', 'تغيير السعر أثناء البيع', 'Override price at sale'],
  'pos.credit': ['pos', 'البيع بالآجل', 'Sell on credit'],
  'sales.view': ['sales', 'عرض كل الفواتير', 'View all invoices'],
  'sales.void': ['sales', 'إلغاء الفواتير', 'Void invoices'],
  'sales.return': ['sales', 'تسجيل المرتجعات', 'Process returns'],
  'products.view': ['products', 'عرض المنتجات', 'View products'],
  'products.create': ['products', 'إضافة المنتجات', 'Add products'],
  'products.edit': ['products', 'تعديل المنتجات', 'Edit products'],
  'products.price': ['products', 'تعديل الأسعار', 'Edit prices'],
  'products.cost': ['products', 'الاطلاع على سعر الشراء', 'See cost prices'],
  'products.delete': ['products', 'حذف وأرشفة المنتجات', 'Delete and archive products'],
  'inventory.view': ['inventory', 'عرض المخزون', 'View inventory'],
  'inventory.manage': ['inventory', 'إدارة المخزون', 'Manage inventory'],
  'purchases.manage': ['purchases', 'المشتريات والموردون', 'Purchases and suppliers'],
  'orders.view': ['orders', 'عرض الطلبات', 'View orders'],
  'orders.manage': ['orders', 'إدارة الطلبات', 'Manage orders'],
  'orders.deliver': ['orders', 'توصيل الطلبات المسندة', 'Deliver assigned orders'],
  'customers.manage': ['customers', 'إدارة الزبائن', 'Manage customers'],
  'coupons.manage': ['customers', 'الكوبونات والعروض', 'Coupons and offers'],
  'expenses.manage': ['finance', 'المصروفات', 'Expenses'],
  'reports.view': ['finance', 'عرض التقارير', 'View reports'],
  'reports.profit': ['finance', 'الاطلاع على الأرباح', 'See profits'],
  'reports.export': ['finance', 'طباعة وتصدير التقارير', 'Print and export reports'],
  'users.manage': ['admin', 'إدارة المستخدمين والصلاحيات', 'Manage users and permissions'],
  'settings.manage': ['admin', 'إعدادات المتجر والفروع', 'Store and branch settings'],
  'audit.view': ['admin', 'سجل العمليات الحساسة', 'Audit log'],
});
export type PermissionKey = keyof typeof PERMISSIONS;
export const ALL_PERMISSIONS = Object.keys(PERMISSIONS) as PermissionKey[];

export const ROLES: { key: string; nameAr: string; nameEn: string; permissions: PermissionKey[] }[] = [
  { key: 'owner', nameAr: 'مالك المتجر', nameEn: 'Store Owner', permissions: ALL_PERMISSIONS },
  { key: 'manager', nameAr: 'مدير المتجر', nameEn: 'Store Manager', permissions: ALL_PERMISSIONS.filter((p) => p !== 'users.manage') },
  { key: 'cashier', nameAr: 'كاشير', nameEn: 'Cashier', permissions: ['pos.use', 'pos.discount', 'sales.return', 'products.view', 'orders.view', 'orders.manage', 'customers.manage'] },
  { key: 'inventory', nameAr: 'أمين المخزن', nameEn: 'Inventory Manager', permissions: ['products.view', 'products.create', 'products.edit', 'products.cost', 'inventory.view', 'inventory.manage', 'purchases.manage'] },
  { key: 'accountant', nameAr: 'محاسب', nameEn: 'Accountant', permissions: ['sales.view', 'products.view', 'products.cost', 'inventory.view', 'purchases.manage', 'customers.manage', 'expenses.manage', 'reports.view', 'reports.profit', 'reports.export', 'orders.view'] },
  { key: 'orders', nameAr: 'مدير الطلبات الإلكترونية', nameEn: 'Online Orders Manager', permissions: ['products.view', 'inventory.view', 'orders.view', 'orders.manage', 'customers.manage', 'coupons.manage'] },
  { key: 'delivery', nameAr: 'موظف توصيل', nameEn: 'Delivery Employee', permissions: ['orders.deliver'] },
];
