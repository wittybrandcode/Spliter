# دليل إنتاج نسخة Windows EXE النهائية وتشغيل CasparCG + Multi-NDI عبر GitHub

يحتوي هذا المستودع على منظومة بناء كاملة لإنتاج تطبيق سطح مكتب **Windows (`.exe`)** يعمل مباشرةً مع **CasparCG Server 2.4+** ومنافذ **NDI المتعددة** بدون الحاجة لتشغيل أوامر `npm` عند المستخدم النهائي.

## 1. ما الذي تتضمنه النسخة النهائية؟
عند تشغيل ملف `.exe` (المثبّت أو النسخة المحمولة):
- يفتح التطبيق واجهة **Spliter Broadcast Studio** كاملة على سطح المكتب مع دعم شاشات متعددة لنوافذ `PGM` و`PVW` وطبقة `Overlay` الشفافة.
- يشغّل داخلياً تلقائياً:
  - **خادم المزامنة المحلي** (`/sync`) لربط النوافذ المستقلة.
  - **جسر CasparCG AMCP المحلي** على المنفذ `8080` للتحكم بمنافذ NDI المتعددة والصوت والألوان والقص والانعكاس وبطاقات الأسماء.
- إذا وضعت مجلد `casparcg/` وبداخله `casparcg.exe` و`casparcg.config` بجانب التطبيق (أو ضبطت متغير البيئة `CASPAR_EXE_PATH`)، فسيتم تشغيل CasparCG تلقائياً عند فتح البرنامج وإغلاقه تلقائياً عند الخروج.

## 2. إنتاج ملف `.exe` تلقائياً من GitHub
1. اربط المشروع بمستودعك على GitHub باستخدام زر **GitHub** في الشات.
2. ادخل إلى المستودع على GitHub → تبويب **Actions**.
3. اختر سير العمل **`Build Windows EXE (CasparCG + Multi-NDI)`** (يعمل تلقائياً عند الدفع إلى `main` أو عند إنشاء Tag مثل `v1.0.0`، أو يدوياً بزر **`Run workflow`**).
4. بعد اكتمال البناء، ستجد داخل **Artifacts** الملف `Spliter-Windows-EXE` ويحتوي على:
   - `Spliter Broadcast Studio-1.0.0-nsis-x64.exe` (مثبّت Windows الرسمي)
   - `Spliter-Portable-1.0.0-x64.exe` (نسخة محمولة تعمل فوراً بدون تثبيت)
   - `casparcg.multi-ndi.xml` (إعدادات CasparCG لمخارج NDI متعددة: `SPLITER-PGM` و`SPLITER-OVERLAY` و`SPLITER-PVW`)
   - `casparcg.config.sample.xml` (إعدادات مخرج NDI واحد)

> ملاحظة: عند إنشاء Tag يبدأ بـ `v` (مثل `v1.0.0`) يتم إنشاء صفحة **GitHub Release** تلقائياً وتحميل ملفات `.exe` فيها.

## 3. متطلبات التشغيل على جهاز البث (Windows)
- **Windows 10 / 11 (64-bit)**
- **NDI 5 أو NDI 6 Runtime** (من موقع ndi.video)
- **CasparCG Server 2.4+** (نسخة Windows 64-bit الرسمية الداعمة لـ NDI Producer/Consumer)
- شبكة LAN سريعة:
  - `1GbE` مناسبة لمنافذ `NDI|HX`
  - `2.5GbE` أو `10GbE` موصى بها عند تشغيل `6–10` منافذ `Full NDI 1080p50/60`

## 4. تشغيل CasparCG مع منافذ NDI متعددة
1. انسخ ملف `casparcg.multi-ndi.xml` إلى مجلد `CasparCG Server` وأعد تسميته إلى `casparcg.config`.
2. تأكد من معدل الإطارات (`1080p5000` أو `1080p6000`).
3. شغّل `casparcg.exe` — سيفتح المنافذ التالية:
   - **AMCP:** `127.0.0.1:5250`
   - **مخرج البرنامج الرئيسي:** `SPLITER-PGM` (صوت وصورة `48kHz Stereo`)
   - **مخرج الأسماء والشارات الشفافة:** `SPLITER-OVERLAY` (قناة `Straight Alpha`)
   - **مخرج المعاينة المعزول:** `SPLITER-PVW`
4. افتح تطبيق **Spliter `.exe`** ثم من تبويب **مخرج NDI والجسر** اضغط **Connect** وفعّل **AUTO ON** و**PLAY ON**، ثم اضغط **Scan** لاكتشاف منافذ NDI.

## 5. نقاط التكامل الجاهزة للجسر المحلي
- `POST /api/v1/take` — تنفيذ انتقال `PVW → PGM`
- `POST /api/v1/audio-source-levels` — إرسال مستويات الصوت لمصادر التصريح الصوتي فقط (`{ "levels": { "PHONE-IN-01": 78 } }`)
- `POST /api/v1/caspar/overlay/load` — تحميل طبقة HTML5 الشفافة مباشرةً على قناة وطبقة CasparCG
- `POST /api/v1/auto-hero/levels` — إرسال مستويات صوت الكاميرات لـ `Auto-Hero`
- `GET /api/v1/tally` و`POST /api/v1/tally/signal/:slotId` — مزامنة Tally وسقوط الإشارة
