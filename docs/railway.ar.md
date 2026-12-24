# تشغيل سند عبر GitHub و Railway

**الفكرة:** GitHub يحفظ الكود، وRailway يشغّله. الملف `.railway/railway.ts` يصف كل ما يحتاجه Railway، فلا تدخل الإعدادات يدوياً.

لم تُجرَّب هذه الخطوات على حساب Railway حقيقي بعد. إن ظهر خطأ فراجع آخر هذا الدليل.

## 1. ارفع الكود إلى GitHub

1. فك ضغط `sanad-platform.zip` في مكان قصير المسار، مثل `C:\sanad`.
2. ثبّت [GitHub Desktop](https://desktop.github.com) وسجّل الدخول بحسابك.
3. من **File** اختر **Add local repository**، وحدد المجلد `sanad-platform`.
4. ستظهر رسالة أن المجلد ليس مستودعاً. اضغط **create a repository**، واكتب الاسم `sanad`، واترك بقية الخيارات، ثم **Create repository**.
5. اضغط **Publish repository**. **أبقِ خيار Keep this code private مفعّلاً.**

لا ترفع أي ملف اسمه `.env`. المشروع يمنع ذلك تلقائياً.

إن كان اسم حسابك أو المستودع مختلفاً، فافتح `.railway/railway.ts` ببرنامج المفكرة، وعدّل السطر `REPOSITORY`، ثم احفظ وارفع التعديل (**Commit** ثم **Push**).

## 2. جهّز Railway

1. افتح [railway.com](https://railway.com) وسجّل الدخول بحساب **GitHub**.
2. اشترك في خطة مدفوعة. الخطة المجانية لا تكفي لهذا العدد من الخدمات.
3. اضغط **New Project** ثم **GitHub Repo** ثم **Configure GitHub App**، واسمح لـ Railway بالمستودع `sanad`. لا تختر المستودع للنشر الآن، وأغلق النافذة.

## 3. أنشئ الخدمات

1. ثبّت [Node.js](https://nodejs.org) نسخة LTS.
2. افتح **موجه الأوامر** (اكتب `cmd` في قائمة ابدأ)، وانتقل إلى المجلد:

```
cd C:\sanad\sanad-platform
```

3. نفّذ الأوامر واحداً بعد الآخر:

```
npm install -g @railway/cli
npm install --prefix .railway
railway login
railway init --name sanad
railway config plan
```

الأمر الأخير يعرض ما سيُنشأ دون تنفيذه: تسع خدمات (`postgres` و`redis` و`migrate` و`api` و`admin` و`dashboard` و`pos` و`storefront` و`backup`) ومساحتا تخزين. إن كان ذلك ما تراه، فنفّذ:

```
railway config apply
```

## 4. أنشئ العناوين

```
railway domain --service admin --port 3000
railway domain --service dashboard --port 3000
railway domain --service pos --port 3000
railway domain --service storefront --port 3000
```

كل أمر يطبع عنواناً ينتهي بـ `up.railway.app`. احفظ العناوين الأربعة. **لا تنشئ عنواناً لـ `api` ولا لقاعدة البيانات.**

انتظر حتى ينتهي بناء الخدمات، ثم أعد تشغيل `api` ليتعرف على العناوين:

```
railway redeploy --service api
```

النتيجة الصحيحة: `migrate` مكتملة ومتوقفة (هذا طبيعي)، والبقية تعمل باللون الأخضر.

## 5. أنشئ حساب المدير

في Railway افتح خدمة **api** ثم تبويب **Console**، واكتب بريدك واسمك:

```
node dist/create-admin.js you@example.com "Your Name"
```

تظهر كلمة المرور **مرة واحدة**. افتح عنوان `admin`، وسجّل الدخول، واربط تطبيق المصادقة، ثم أضف باقة وأنشئ أول متجر.

## 6. احفظ المفاتيح والنسخ الاحتياطية

انسخ هذه القيم من تبويب **Variables** إلى مدير كلمات مرور، ولا ترسلها لأحد:

| الخدمة | القيمة | لماذا |
| --- | --- | --- |
| `backup` | `BACKUP_PASSPHRASE` | بدونها لا تُفتح النسخ الاحتياطية |
| `api` | `MFA_ENCRYPTION_KEY` | بدونها يتوقف تطبيق المصادقة |
| `api` | `APP_SECRET` | للحفاظ على إعداداتك عند النقل |

خدمة `backup` تنسخ قاعدة البيانات كل ليلة، **ولا تنسخ صور المنتجات**، والنسخ تبقى داخل Railway. فعّل أيضاً **Backups** اليومية لخدمتي `postgres` و`api` (تحتاج خطة Pro)، وانسخ نسخة إلى خارج Railway بانتظام.

## استخدام دومينك

1. اكتب الدومين في السطر `DOMAIN` داخل `.railway/railway.ts`، وارفع التعديل إلى GitHub.
2. نفّذ `railway config apply`، ثم `railway redeploy --service api`.
3. في كل من الخدمات الأربع، افتح **Settings** ثم **Networking**، وأضف السجلين **CNAME** و**TXT** الظاهرين عند مزود الدومين.

| الصفحة | العنوان |
| --- | --- |
| إدارة المنصة | `admin.دومينك` |
| لوحة أصحاب المتاجر | `app.دومينك` |
| الكاشير | `pos.دومينك` |
| متجر كل تاجر | `shop.دومينك/s/رمز-المتجر` |

عنوان مستقل لكل متجر مثل `noor.sanad.iq` متاح في [خادم خاص](launch.ar.md)، وليس في هذا الإعداد.

## التحديث لاحقاً

استبدل الملفات في المجلد، ثم في GitHub Desktop: **Commit** ثم **Push**. يعيد Railway البناء وحده. تتوقف `api` لحظات أثناء التبديل، فحدّث خارج وقت الذروة، وخذ نسخة احتياطية أولاً.

## إن ظهر خطأ

| ما تراه | الحل |
| --- | --- |
| `is not a web address` في سجل `api` | لم تُنشأ العناوين. أكمل الخطوة 4 |
| `waiting for the migrate step` في سجل `api` | انتظر. إن طال الأمر فافتح سجل `migrate` |
| فشل `migrate` | أعد تشغيلها من **Redeploy**، فهي آمنة عند التكرار |
| Railway لا يجد المستودع | راجع الخطوة 2، البند 3، والسطر `REPOSITORY` |
| `running scripts is disabled` | استخدم `cmd` بدل PowerShell |

عند طلب المساعدة انسخ آخر أسطر السجل، **ولا ترسل صفحة Variables أبداً**.
