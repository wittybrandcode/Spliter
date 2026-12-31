# دليل إصدار وتحديث نسخة ويندوز (`.exe`) عبر GitHub + Tauri v2

يعتمد **SPLITER (سبليتر)** نفس منهجية الإصدار والتحديثات الذاتية الموجودة في **MAHARIF**:

## 1. مصدر إصدار واحد (Single Source of Truth)
لتحديث رقم الإصدار في كامل المشروع دفعة واحدة (`package.json` + `src-tauri/tauri.conf.json` + `src-tauri/Cargo.toml`):

```bash
npm run version:sync -- 1.1.0
npm run ci:check
```

يتحقق الاختبار الآلي `src/domain/appVersion.test.ts` من تطابق الأرقام في كل الملفات ويُفشل البناء فوراً عند أي اختلاف.

## 2. خطوات نشر إصدار جديد
1. أضف ملاحظات الإصدار الجديدة داخل `APP_RELEASE_NOTES` في `src/services/desktopUpdateNotes.ts` (وبإيجاز داخل `releaseBody` في `.github/workflows/release-windows.yml`).
2. نفّذ:
   ```bash
   npm run version:sync -- 1.1.0
   npm run ci:check
   ```
3. ارفع التغييرات إلى فرع `main` على GitHub.
   - يتحقق الـ Workflow (`check-release`) مما إذا كان الوسم `v1.1.0` موجوداً مسبقاً.
   - إن كان جديداً، يشغّل `quality-gate` ثم `build-windows` على خادم `windows-latest`.
   - يبني جسر **CasparCG / Multi-Port NDI** (`dist-server/bridge.cjs` + `bridge/casparcg.multi-ndi.xml`).
   - يشغّل اختبارات Rust الأمنية (`cargo test --manifest-path src-tauri/Cargo.toml`).
   - يُنتج ملف التثبيت `SPLITER_1.1.0_x64-setup.exe` بوضع **`currentUser` (بدون صلاحيات مسؤول / UAC)** وينشره تلقائياً في **GitHub Releases**.

## 3. نظام التحديث الذاتي داخل التطبيق
- عند تشغيل نسخة ويندوز المثبتة، يفحص التطبيق **GitHub Releases** بصمت بعد `3` ثوانٍ.
- يعرض نافذة التحديث بنص نظيف خالٍ من تعليمات التثبيت التقنية، مع شريط تقدّم حي بالميجابايت والنسبة المئوية وزر إلغاء التحميل أو تخطي الإصدار.
- يتحقق محرك Rust قبل التثبيت من:
  - نطاق HTTPS موثوق فقط + سياسة إعادة توجيه مقيدة.
  - حجم الملف + مطابقة `Content-Length`.
  - صحة ترويسة ملف ويندوز (`MZ` + `PE\0\0`).
  - بصمة `SHA-256` عند توفرها.
- يحفظ حالة الجلسة الحالية، ينفّذ الترقية الصامتة `/S`، ويعيد تشغيل الاستوديو تلقائياً.

## 4. ملاحظة حول رابط المستودع
القيمة الافتراضية الحالية للمستودع هي `wittybrandcode/SPLITER`. إذا كان اسم مستودعك مختلفاً على GitHub، عدّل القيمة في موضعين فقط:
- `src/domain/appVersion.ts` (`APP_GITHUB_OWNER` / `APP_GITHUB_REPO`)
- `src-tauri/src/lib.rs` (`GITHUB_OWNER` / `GITHUB_REPO`)
