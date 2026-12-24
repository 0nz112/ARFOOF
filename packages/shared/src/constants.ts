export const GOVERNORATES = ['بغداد', 'البصرة', 'نينوى', 'أربيل', 'النجف', 'كربلاء', 'كركوك', 'الأنبار', 'ديالى', 'بابل', 'ذي قار', 'السليمانية', 'دهوك', 'واسط', 'صلاح الدين', 'القادسية', 'ميسان', 'المثنى', 'حلبجة'] as const;
export const GOVERNORATES_EN: Record<string, string> = { 'بغداد': 'Baghdad', 'البصرة': 'Basra', 'نينوى': 'Nineveh', 'أربيل': 'Erbil', 'النجف': 'Najaf', 'كربلاء': 'Karbala', 'كركوك': 'Kirkuk', 'الأنبار': 'Anbar', 'ديالى': 'Diyala', 'بابل': 'Babil', 'ذي قار': 'Dhi Qar', 'السليمانية': 'Sulaymaniyah', 'دهوك': 'Duhok', 'واسط': 'Wasit', 'صلاح الدين': 'Salah al-Din', 'القادسية': 'Al-Qadisiyyah', 'ميسان': 'Maysan', 'المثنى': 'Muthanna', 'حلبجة': 'Halabja' };

export type OrderStatusKey = 'NEW' | 'PENDING_CONFIRMATION' | 'CONFIRMED' | 'PREPARING' | 'READY' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | 'CANCELLED' | 'RETURNED';
export const ORDER_STATUS: Record<OrderStatusKey, [string, string]> = {
  NEW: ['طلب جديد', 'New'], PENDING_CONFIRMATION: ['بانتظار التأكيد', 'Awaiting confirmation'], CONFIRMED: ['تم التأكيد', 'Confirmed'],
  PREPARING: ['قيد التجهيز', 'Preparing'], READY: ['جاهز للتسليم', 'Ready'], OUT_FOR_DELIVERY: ['خرج للتوصيل', 'Out for delivery'],
  DELIVERED: ['تم التسليم', 'Delivered'], CANCELLED: ['ملغي', 'Cancelled'], RETURNED: ['مرتجع', 'Returned'],
};
export const ORDER_FLOW: Record<OrderStatusKey, OrderStatusKey[]> = {
  NEW: ['PENDING_CONFIRMATION', 'CONFIRMED', 'CANCELLED'],
  PENDING_CONFIRMATION: ['CONFIRMED', 'CANCELLED'],
  CONFIRMED: ['PREPARING', 'READY', 'CANCELLED'],
  PREPARING: ['READY', 'CANCELLED'],
  READY: ['OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED'],
  OUT_FOR_DELIVERY: ['DELIVERED', 'CANCELLED'],
  DELIVERED: ['RETURNED'], CANCELLED: [], RETURNED: [],
};
export const PAYMENT_METHOD: Record<string, [string, string]> = {
  CASH: ['نقدي', 'Cash'], CARD: ['بطاقة مصرفية', 'Bank card'], ELECTRONIC: ['دفع إلكتروني', 'E-wallet'], CREDIT: ['آجل', 'On credit'],
  COD: ['الدفع عند الاستلام', 'Cash on delivery'], POINTS: ['نقاط', 'Points'],
};
export const MOVEMENT_TYPE: Record<string, [string, string]> = {
  OPENING: ['رصيد افتتاحي', 'Opening stock'], PURCHASE: ['استلام مشتريات', 'Purchase receipt'], PURCHASE_RETURN: ['مرتجع مشتريات', 'Purchase return'],
  SALE: ['بيع', 'Sale'], SALE_VOID: ['إلغاء فاتورة', 'Voided sale'], ORDER: ['طلب إلكتروني', 'Online order'], RETURN: ['مرتجع زبون', 'Customer return'],
  ADJUSTMENT: ['تسوية', 'Adjustment'], COUNT: ['جرد', 'Stock count'], DAMAGE: ['تالف', 'Damaged'], LOSS: ['مفقود', 'Lost'],
  TRANSFER_IN: ['تحويل وارد', 'Transfer in'], TRANSFER_OUT: ['تحويل صادر', 'Transfer out'],
};
export const LABEL_SIZES = [[30, 20], [40, 30], [50, 30], [60, 40]] as const;

/** 07701234567 أو 9647701234567 أو +964... → 07701234567. يعيد null إن لم يكن رقماً عراقياً صالحاً */
export function normalizeIraqiPhone(raw: string): string | null {
  let p = raw.replace(/[٠-٩]/g, (c) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(c))).replace(/[^\d]/g, '');
  p = p.replace(/^00964|^964/, '');
  if (!p.startsWith('0')) p = '0' + p;
  return /^07[3-9]\d{8}$/.test(p) ? p : null;
}
export const whatsappNumber = (p: string) => { const n = normalizeIraqiPhone(p); return n ? '964' + n.slice(1) : p.replace(/\D/g, ''); };
