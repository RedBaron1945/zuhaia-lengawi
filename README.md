# منصة حلقات زهية لنجاوي

منظومة متكاملة لمتابعة وتحفيز طلاب حلقات القرآن الكريم بجامع ومسجد زهية لنجاوي، بنظام النقاط والمكافآت والتحضير السريع من الهاتف (تطبيق ويب PWA).

**التقنيات:** React 19 · Vite 8 · TypeScript · Tailwind CSS 4 · Firebase (Auth / Firestore / Storage) · Cloudflare

## التشغيل محليًا

المتطلبات: Node.js 20.19 أو أحدث.

```bash
npm install
cp .env.example .env   # ثم املأ قيم Firebase
npm run dev            # http://localhost:3000
```

| الأمر | الوظيفة |
| --- | --- |
| `npm run dev` | خادم التطوير |
| `npm run build` | بناء نسخة الإنتاج في `dist/` |
| `npm run preview` | معاينة نسخة الإنتاج |
| `npm run lint` | فحص الأنواع (TypeScript) |
| `npm run deploy` | البناء والنشر على Cloudflare عبر Wrangler |
| `npm run generate:icons` | توليد أيقونات PWA وصور المشاركة من الشعار |

## متغيرات البيئة

تُقرأ إعدادات Firebase من متغيرات `VITE_FIREBASE_*` (انظر `.env.example`).
القيم موجودة في: Firebase Console ← Project settings ← Your apps ← Web app.

## النشر على Cloudflare

### الطريقة 1: ربط مستودع GitHub (موصى بها)

1. في لوحة Cloudflare: **Workers & Pages ← Create ← Import a repository** واختر المستودع.
2. إعدادات البناء:
   - Build command: `npm run build`
   - Deploy command (Workers): `npx wrangler deploy` — أو Output directory (Pages): `dist`
3. أضف متغيرات `VITE_FIREBASE_*` في **Settings ← Variables and Secrets** (كمتغيرات بناء Build variables).
4. أضف نطاق Cloudflare (مثل `xxx.workers.dev` أو `xxx.pages.dev` أو نطاقك الخاص) إلى
   **Firebase Console ← Authentication ← Settings ← Authorized domains** حتى يعمل تسجيل الدخول.

### الطريقة 2: من جهازك

```bash
npx wrangler login
npm run deploy
```

ملفات الإعداد:
- `wrangler.jsonc`: نشر الملفات الثابتة مع توجيه كل المسارات إلى `index.html` (تطبيق صفحة واحدة).
- `public/_headers`: سياسات التخزين المؤقت (ملفات `assets/` دائمة، و`sw.js` و`index.html` بدون تخزين).

## قواعد Firestore

قواعد الأمان في `firestore.rules`، وتُنشر من Firebase CLI:

```bash
npx firebase-tools deploy --only firestore:rules --project zuhaia-lengawi
```

## بنية المشروع

```
src/
  components/   واجهات الأدوار (admin, supervisor, teacher, student) والمكوّنات المشتركة
  context/      سياق المصادقة والتنبيهات
  data/         البيانات الأولية (الحلقات، المعلمون، الطلاب)
  hooks/        خطافات PWA وحالة المزامنة
  lib/          تهيئة Firebase
  services/     طبقة التخزين والمزامنة مع Firestore
  utils/        أدوات التاريخ والنقاط والحضور والتقارير
branding/       الشعار المصدر لتوليد الأيقونات
scripts/        سكربتات توليد الأيقونات
```
