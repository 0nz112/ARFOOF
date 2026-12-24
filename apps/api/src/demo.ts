import { Injectable } from '@nestjs/common';
import { ALL_PERMISSIONS } from '@rufuf/shared';
import sharp from 'sharp';
import { catSlug, CatalogService, zProduct } from './catalog';
import { Db } from './db';
import { Ctx } from './http';
import { Storage } from './storage';

const sh = '<ellipse cx="200" cy="378" rx="112" ry="9" fill="#10282B" opacity=".16"/>';
/** رسوم أصلية بسيطة لمنتجات عامة، بخلفية شفافة */
const ART: Record<string, (a: string, b: string, c: string) => string> = {
  bag: (a, b, c) => `<path d="M118 96h164l14 282H104z" fill="${a}"/><path d="M118 96h164l-6 34H124z" fill="${b}"/><path d="M118 96l10-28h144l10 28z" fill="${c}"/><rect x="140" y="186" width="120" height="118" rx="6" fill="#fff"/><path d="M200 208c26 0 36 20 36 36s-14 38-36 38-36-20-36-38 12-36 36-36z" fill="${b}"/><path d="M200 210c-14 18 14 34 0 70" stroke="#fff" stroke-width="6" fill="none"/>`,
  tin: (a, b, c) => `<rect x="96" y="150" width="208" height="228" rx="14" fill="${a}"/><rect x="88" y="126" width="224" height="38" rx="10" fill="${b}"/><rect x="96" y="214" width="208" height="96" fill="${c}"/><ellipse cx="160" cy="262" rx="17" ry="28" fill="${a}" transform="rotate(24 160 262)"/><ellipse cx="204" cy="258" rx="17" ry="28" fill="${b}" transform="rotate(-12 204 258)"/><ellipse cx="246" cy="264" rx="17" ry="28" fill="${a}" transform="rotate(18 246 264)"/>`,
  jar: (a, b, c) => `<path d="M122 150h156c18 14 26 34 26 60v134c0 22-12 34-34 34H130c-22 0-34-12-34-34V210c0-26 8-46 26-60z" fill="${a}"/><rect x="114" y="104" width="172" height="46" rx="8" fill="${b}"/><path d="M96 236h208v84H96z" fill="${c}"/><path d="M200 250l22 13v26l-22 13-22-13v-26z" fill="${a}"/>`,
  mug: (a, b, c) => `<path d="M290 206h22c34 0 46 24 46 52s-16 58-52 58h-18" fill="none" stroke="${b}" stroke-width="22"/><path d="M84 170h210v150c0 38-20 58-58 58h-94c-38 0-58-20-58-58z" fill="${a}"/><ellipse cx="189" cy="170" rx="105" ry="17" fill="${b}"/><ellipse cx="189" cy="172" rx="90" ry="11" fill="${c}"/><path d="M84 262h210v26H84z" fill="${c}" opacity=".55"/>`,
  bottle: (a, b, c) => `<rect x="172" y="30" width="56" height="52" rx="8" fill="${b}"/><path d="M168 82h64v22c34 16 44 34 44 70v176c0 18-10 28-28 28h-96c-18 0-28-10-28-28V174c0-36 10-54 44-70z" fill="${a}"/><rect x="124" y="204" width="152" height="92" fill="${c}"/><rect x="146" y="226" width="108" height="10" rx="5" fill="${b}"/><rect x="146" y="250" width="72" height="10" rx="5" fill="${b}" opacity=".6"/>`,
  shirt: (a, b, c) => `<path d="M144 70l-86 44 26 76 40-16v204h152V174l40 16 26-76-86-44c-8 26-28 38-56 38s-48-12-56-38z" fill="${a}"/><path d="M144 70c8 26 28 38 56 38s48-12 56-38l-14-6c-6 18-20 26-42 26s-36-8-42-26z" fill="${b}"/><path d="M124 332h152v18H124z" fill="${c}" opacity=".5"/>`,
  phones: (a, b, c) => `<path d="M92 262v-46c0-68 44-116 108-116s108 48 108 116v46" fill="none" stroke="${a}" stroke-width="24"/><rect x="66" y="238" width="68" height="126" rx="30" fill="${b}"/><rect x="266" y="238" width="68" height="126" rx="30" fill="${b}"/><rect x="118" y="246" width="26" height="110" rx="12" fill="${c}"/><rect x="256" y="246" width="26" height="110" rx="12" fill="${c}"/>`,
  watch: (a, b, c) => `<path d="M150 40h100l12 100H138zM138 260h124l-12 118H150z" fill="${b}"/><rect x="112" y="118" width="176" height="164" rx="42" fill="${a}"/><rect x="128" y="134" width="144" height="132" rx="30" fill="#10282B"/><circle cx="200" cy="200" r="44" fill="none" stroke="${c}" stroke-width="9" stroke-dasharray="196 90" stroke-linecap="round"/><path d="M200 176v26l18 12" stroke="#fff" stroke-width="7" fill="none" stroke-linecap="round"/>`,
  pack: (a, b, c) => `<path d="M156 92c0-52 88-52 88 0" fill="none" stroke="${b}" stroke-width="14"/><path d="M104 170c0-60 36-88 96-88s96 28 96 88v176c0 22-10 32-32 32H136c-22 0-32-10-32-32z" fill="${a}"/><rect x="128" y="248" width="144" height="104" rx="16" fill="${b}"/><path d="M128 280h144" stroke="${c}" stroke-width="7"/><path d="M140 158h120" stroke="${c}" stroke-width="8" stroke-linecap="round"/>`,
  lamp: (a, b, c) => `<path d="M136 68h128l48 128H88z" fill="${a}"/><ellipse cx="200" cy="196" rx="112" ry="14" fill="${c}"/><rect x="191" y="204" width="18" height="150" fill="${b}"/><path d="M130 378c0-20 26-32 70-32s70 12 70 32z" fill="${b}"/>`,
  pot: (a, b, c) => `<circle cx="200" cy="110" r="15" fill="${b}"/><path d="M82 176c0-32 52-50 118-50s118 18 118 50z" fill="${c}"/><rect x="38" y="206" width="54" height="20" rx="10" fill="${b}"/><rect x="308" y="206" width="54" height="20" rx="10" fill="${b}"/><path d="M76 180h248v142c0 38-20 56-56 56H132c-36 0-56-18-56-56z" fill="${a}"/><rect x="68" y="170" width="264" height="18" rx="9" fill="${b}"/>`,
  soap: (a, b, c) => `<rect x="86" y="250" width="228" height="128" rx="18" fill="${a}"/><rect x="140" y="250" width="120" height="128" fill="${c}"/><rect x="108" y="150" width="184" height="100" rx="18" fill="${b}"/><path d="M200 278c24 12 24 52 0 72-24-20-24-60 0-72z" fill="${a}"/>`,
  book: (a, b, c) => `<rect x="104" y="70" width="196" height="308" rx="12" fill="${b}"/><rect x="116" y="78" width="184" height="292" rx="6" fill="#fff"/><rect x="96" y="66" width="190" height="312" rx="12" fill="${a}"/><rect x="96" y="66" width="30" height="312" rx="10" fill="${b}"/><rect x="154" y="126" width="104" height="52" rx="6" fill="${c}"/><rect x="252" y="66" width="12" height="312" fill="${c}"/>`,
  plug: (a, b, c) => `<rect x="168" y="46" width="14" height="60" rx="4" fill="${c}"/><rect x="218" y="46" width="14" height="60" rx="4" fill="${c}"/><rect x="116" y="98" width="168" height="196" rx="34" fill="${a}"/><rect x="164" y="222" width="72" height="26" rx="13" fill="${b}"/><path d="M210 128l-34 48h24l-10 34 36-48h-24z" fill="${c}"/><path d="M200 294v36c0 30-70 12-70 48" fill="none" stroke="${b}" stroke-width="13"/>`,
};
type V = { color?: string; hex?: string; size?: string; qty: number; price?: number };
interface Item { ar: string; en: string; cat: string; brand: string; art: [string, string, string, string]; cost: number; price: number; sale?: number; whole?: number; min?: number; unit?: string; d: string; code?: string; vs?: V[]; qty?: number; feat?: boolean; exp?: boolean }
const CATS: [string, string][] = [['قهوة وضيافة', 'Coffee & hospitality'], ['المطبخ', 'Kitchen'], ['إلكترونيات', 'Electronics'], ['ملابس', 'Clothing'], ['العناية', 'Care'], ['قرطاسية وحقائب', 'Stationery & bags']];
const ITEMS: Item[] = [
  { ar: 'قهوة عربية بالهيل 250غم', en: 'Arabic coffee with cardamom 250g', cat: 'قهوة وضيافة', brand: 'محمصة تجريبية', art: ['bag', '#7A3E22', '#3E1F12', '#C98A4B'], cost: 5500, price: 8500, whole: 7500, qty: 60, min: 12, unit: 'كيس', d: 'تحميص متوسط، مطحونة مع هيل حب.', code: '6260000000013', feat: true, exp: true },
  { ar: 'تمر خستاوي فاخر 800غم', en: 'Khistawi dates 800g', cat: 'قهوة وضيافة', brand: 'بستان تجريبي', art: ['tin', '#8C2F39', '#D9A441', '#F6E7C8'], cost: 7000, price: 11000, sale: 9500, qty: 34, min: 8, unit: 'علبة', d: 'تمر طري من موسم هذه السنة في علبة محكمة.', feat: true, exp: true },
  { ar: 'عسل سدر 500غم', en: 'Sidr honey 500g', cat: 'قهوة وضيافة', brand: 'بستان تجريبي', art: ['jar', '#D98A1F', '#3B2A1A', '#FFF3D6'], cost: 18000, price: 27000, qty: 15, min: 5, unit: 'علبة', d: 'عسل سدر صاف بعبوة زجاجية.' },
  { ar: 'كوب سيراميك مزجج', en: 'Glazed ceramic mug', cat: 'المطبخ', brand: 'خزف تجريبي', art: ['mug', '#1F7A8C', '#0F4C5C', '#4A2C1A'], cost: 2500, price: 5000, qty: 0, min: 10, d: 'سعة 350 مل، آمن في غسالة الصحون.', vs: [{ color: 'فيروزي', hex: '#1F7A8C', qty: 24 }, { color: 'رماني', hex: '#A4243B', qty: 18 }, { color: 'رملي', hex: '#D8B98A', qty: 6 }] },
  { ar: 'قدر غرانيت 24سم', en: 'Granite pot 24cm', cat: 'المطبخ', brand: 'خزف تجريبي', art: ['pot', '#3D4F58', '#1D2B31', '#7C9299'], cost: 21000, price: 32000, sale: 28000, qty: 9, min: 4, d: 'طلاء غير لاصق مع غطاء.', feat: true },
  { ar: 'قنينة ماء حافظة 750مل', en: 'Insulated bottle 750ml', cat: 'المطبخ', brand: 'خزف تجريبي', art: ['bottle', '#2A9D8F', '#17433F', '#E9F5F2'], cost: 8000, price: 14000, qty: 27, min: 6, d: 'تحفظ البرودة 24 ساعة والحرارة 12 ساعة.', code: '6260000000051' },
  { ar: 'سماعة رأس لاسلكية', en: 'Wireless headphones', cat: 'إلكترونيات', brand: 'صدى تجريبي', art: ['phones', '#243B53', '#334E68', '#9FB3C8'], cost: 32000, price: 49000, sale: 42000, qty: 12, min: 4, d: 'بطارية حتى 30 ساعة ومايكروفون مدمج.', code: '6260000000068', feat: true },
  { ar: 'ساعة ذكية رياضية', en: 'Sport smartwatch', cat: 'إلكترونيات', brand: 'صدى تجريبي', art: ['watch', '#4A5568', '#E07A5F', '#81E6D9'], cost: 38000, price: 59000, qty: 7, min: 3, d: 'قياس النبض والنوم ومقاومة للماء.' },
  { ar: 'شاحن سريع 33 واط مع سلك', en: '33W fast charger with cable', cat: 'إلكترونيات', brand: 'صدى تجريبي', art: ['plug', '#F1F5F9', '#64748B', '#F59E0B'], cost: 7500, price: 13000, qty: 40, min: 10, d: 'منفذ Type-C مع سلك متر واحد.', code: '6260000000082' },
  { ar: 'مصباح مكتب', en: 'Desk lamp', cat: 'إلكترونيات', brand: 'صدى تجريبي', art: ['lamp', '#E9C46A', '#5B4636', '#FFF6DA'], cost: 13000, price: 21000, qty: 11, min: 3, d: 'إضاءة دافئة بثلاث درجات.' },
  { ar: 'تيشيرت قطن', en: 'Cotton T-shirt', cat: 'ملابس', brand: 'نول تجريبي', art: ['shirt', '#0B5C63', '#083F44', '#FFCF33'], cost: 6000, price: 12000, whole: 9500, qty: 0, min: 8, d: 'قطن 100% بقصة مريحة.', feat: true, vs: [{ color: 'أخضر نفطي', hex: '#0B5C63', size: 'M', qty: 10 }, { color: 'أخضر نفطي', hex: '#0B5C63', size: 'L', qty: 8 }, { color: 'أخضر نفطي', hex: '#0B5C63', size: 'XL', qty: 1 }, { color: 'أبيض', hex: '#F8FAFC', size: 'M', qty: 6 }, { color: 'أبيض', hex: '#F8FAFC', size: 'L', qty: 0 }] },
  { ar: 'صابون غار طبيعي', en: 'Natural laurel soap', cat: 'العناية', brand: 'غار تجريبي', art: ['soap', '#6B8F3C', '#A3B96A', '#F4F1DE'], cost: 1200, price: 2500, qty: 90, min: 20, d: 'زيت زيتون وزيت غار دون عطور صناعية.' },
  { ar: 'شامبو بزيت الأركان 400مل', en: 'Argan oil shampoo 400ml', cat: 'العناية', brand: 'غار تجريبي', art: ['bottle', '#C46A3D', '#4A2618', '#FBE9DC'], cost: 5000, price: 8500, sale: 7000, qty: 22, min: 6, d: 'للشعر الجاف والمتضرر.', exp: true },
  { ar: 'حقيبة ظهر للحاسوب', en: 'Laptop backpack', cat: 'قرطاسية وحقائب', brand: 'نول تجريبي', art: ['pack', '#37474F', '#263238', '#FFB300'], cost: 19000, price: 31000, qty: 14, min: 4, d: 'تتسع لحاسوب 15.6 إنش مع جيب مقاوم للماء.' },
  { ar: 'دفتر ملاحظات مسطر A5', en: 'Ruled notebook A5', cat: 'قرطاسية وحقائب', brand: 'نول تجريبي', art: ['book', '#A4243B', '#6E1423', '#FFD9A0'], cost: 1500, price: 3500, qty: 3, min: 15, d: '160 صفحة بورق 80غم.' },
];
const shade = (hex: string) => '#' + [1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.72).toString(16).padStart(2, '0')).join('');

@Injectable()
export class DemoSeeder {
  constructor(private db: Db, private catalog: CatalogService, private storage: Storage) {}
  async run(orgId: string) {
    const owner = await this.db.client.user.findFirstOrThrow({ where: { orgId } });
    const c: Ctx = { orgId, userId: owner.id, userName: owner.name, roleKey: 'owner', branchId: owner.branchId, ip: '', isSuper: false, perms: new Set(ALL_PERMISSIONS), sessionId: '' };
    const png = (art: string, a: string, b: string, k: string) => sharp(Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400" width="800" height="800">${sh}${ART[art](a, b, k)}</svg>`)).png().toBuffer();
    await this.db.tenant(orgId, async (tx) => {
      const cats = new Map<string, string>();
      for (const [i, [nameAr, nameEn]] of CATS.entries()) cats.set(nameAr, (await tx.category.create({ data: { nameAr, nameEn, sort: i, slug: await catSlug(tx, nameEn) } })).id);
      const sup = await tx.supplier.create({ data: { name: 'مورد تجريبي', phone: '07700000000' } });
      for (const x of [...ITEMS].reverse()) {
        const [k, a, b, e] = x.art, images = [await this.storage.saveImage(tx, orgId, await png(k, a, b, e))];
        for (const h of new Set((x.vs ?? []).map((v) => v.hex!).filter((h) => h !== a))) images.push(await this.storage.saveImage(tx, orgId, await png(k, h, shade(h), e)));
        const base = { costPrice: x.cost, price: x.price, salePrice: x.sale ?? null, wholesalePrice: x.whole ?? null };
        await this.catalog.save(tx, c, zProduct.parse({
          nameAr: x.ar, nameEn: x.en, shortDesc: x.d, description: x.d, categoryId: cats.get(x.cat), brandName: x.brand, supplierId: sup.id, isOnline: true, isFeatured: !!x.feat, unit: x.unit ?? 'قطعة', minStock: x.min ?? 0,
          trackExpiry: !!x.exp, openingExpiry: x.exp ? new Date(Date.now() + (x.sale ? 30 : 240) * 864e5) : null, images,
          variants: x.vs ? x.vs.map((v) => ({ ...base, color: v.color, colorHex: v.hex ?? '', size: v.size, openingQty: v.qty, generateBarcode: true })) : [{ ...base, barcodes: x.code ? [x.code] : [], generateBarcode: !x.code, openingQty: x.qty }],
        }), undefined, true);
      }
    });
  }
}
