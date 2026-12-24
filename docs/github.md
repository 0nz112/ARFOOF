# رفع المشروع إلى GitHub

## الطريقة السهلة: GitHub Desktop

1. أنشئ حساباً على github.com إن لم يكن لديك.
2. ثبّت [GitHub Desktop](https://desktop.github.com) وسجّل الدخول.
3. فك ضغط ملف المشروع في مجلد على حاسوبك.
4. من القائمة File ثم Add local repository، واختر مجلد المشروع. إن ظهرت رسالة أنه ليس مستودعاً، اضغط create a repository ثم Create repository.
5. اضغط Publish repository. **أبقِ خيار Keep this code private مفعلاً.**

لا ترفع الملفات بالسحب من صفحة الموقع، فقد تسقط ملفات مخفية يحتاجها النشر مثل `.dockerignore` و`.github`.

## بسطر الأوامر

```bash
cd rufuf
git init -b main && git add . && git commit -m "Initial version"
git remote add origin https://github.com/USERNAME/rufuf.git
git push -u origin main
```

ملف `.env` مستثنى من الرفع. لا تضع كلمات مرور داخل أي ملف في المشروع.

بعد الرفع تعمل الاختبارات تلقائياً في تبويب Actions مع كل تعديل.
