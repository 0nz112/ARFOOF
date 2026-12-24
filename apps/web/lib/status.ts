import type { Tone } from '@/components/ui';
export const PURCHASE_STATUS: Record<string, [string, string, Tone]> = {
  DRAFT: ['مسودة', 'Draft', 'neutral'], ORDERED: ['بانتظار الاستلام', 'Awaiting goods', 'warn'], PARTIAL: ['استُلم جزء', 'Partly received', 'brand'],
  RECEIVED: ['مستلم', 'Received', 'ok'], CANCELLED: ['ملغي', 'Cancelled', 'neutral'],
};
