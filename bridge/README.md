# دليل تشغيل جسر CasparCG المحلي (Phase 2)

هذا الجسر يربط واجهة **ScenaFlow** مباشرةً مع **CasparCG Server** لإدخال منافذ **NDI (صوت وصورة)** وتحريكها وإخراجها في **سينيال NDI واحد**.

## 1. المتطلبات
- **Node.js 20+**
- **CasparCG Server 2.4+** (مع دعم NDI Producer وNDI Consumer على Windows أو Linux)
- شبكة محلية سريعة (`1GbE` لـ `NDI|HX`، أو `2.5GbE / 10GbE` لـ `8–10` منافذ `Full NDI 1080p`)

## 2. إعداد CasparCG
1. انسخ إعدادات الملف `bridge/casparcg.config.sample.xml` إلى ملف `casparcg.config` داخل مجلد CasparCG.
2. شغّل `casparcg.exe` وتأكد أنه فتح منفذ **AMCP 5250** وأطلق مخرج **`SCENAFLOW-PGM`** على الشبكة.
3. يمكنك التأكد من ظهور `SCENAFLOW-PGM` في `NDI Studio Monitor` أو `OBS` أو `vMix`.

## 3. تشغيل جسر ScenaFlow المحلي
من مجلد المشروع نفّذ:

```bash
npm run bridge
```

لتحديد عنوان أو منافذ مخصصة أو قائمة منافذ NDI جاهزة:

```bash
CASPAR_HOST=127.0.0.1 CASPAR_PORT=5250 BRIDGE_PORT=8080 \
NDI_SOURCES="STUDIO-HOST.LOCAL (CAM-1),VMIX-CALLER-01.LOCAL (NDI-A)" \
npm run bridge
```

## 4. الربط من داخل واجهة ScenaFlow
1. افتح تبويب **`Output`** في الشريط العلوي.
2. تأكد أن رابط الجسر هو `ws://localhost:8080` ثم اضغط **`Connect`**.
3. فعّل خيار **`Auto-send on TAKE`** واضغط **`+ PLAY`** إذا أردت تحميل منافذ NDI تلقائياً عند الإطلاق.
4. عدّل النوافذ والـ `Hero` والصوت في `Preview`، ثم اضغط **`TAKE`** (`Space`) — ستشاهد أوامر `AMCP` وردود CasparCG (`200 / 201 / 202 OK`) مباشرةً في سجل الاتصال.

## ملاحظات مهمة للأمان والاستقرار
- الجسر يعمل افتراضياً على `127.0.0.1` فقط لمنع أي وصول خارجي غير مصرح به.
- عند إتاحة الجسر على شبكة الاستوديو لـ **Bitfocus Companion / Stream Deck**، اضبط متغير البيئة **`BRIDGE_API_TOKEN`** لفرض مصادقة `Authorization: Bearer <TOKEN>` على كل مسارات `/api/v1/*`.
- عند تشغيل **طبقة الجرافيكس والأسماء (HTML5 Overlay)** حمّل رابط `?output=pgm&layer=overlay` في الطبقة `30` داخل `CasparCG HTML Producer` مع خلفية شفافة (`Transparent Alpha Background`).

## 5. تكامل Bitfocus Companion / Elgato Stream Deck
يوفّر الجسر نقاط نهاية جاهزة (يمكن نسخها أو تصديرها كملف `JSON` من تبويب `Output`):
- `POST /api/v1/take` — تنفيذ الانتقال `PVW → PGM`
- `POST /api/v1/preset/1?take=1` — استدعاء المشهد رقم `1` وتفعيله مباشرةً
- `POST /api/v1/hero/1` — تبديل وضع المتحدث الرئيسي (`Hero`) للنافذة `1`
- `POST /api/v1/slot/1/toggle` — إظهار/إخفاء النافذة `1`
- `POST /api/v1/slot/1/audio?mode=mute` — تغيير وضع الصوت (`afv` / `on` / `mute`)
- `POST /api/v1/names/trigger` — إعادة إظهار شرائط الأسماء على `PGM`
- `POST /api/v1/auto-hero/lock` — قفل/فتح التبديل التلقائي `Auto-Hero` (`?locked=1|0` اختياري)
- `POST /api/v1/auto-hero/levels` — إرسال مستويات صوت المتحدثين (`{ "levels": { "1": 72 } }`) من مازج الصوت أو `OSC`
- `POST /api/v1/clear?channel=1` — مسح قناة CasparCG
- `GET /api/v1/state` — قراءة الحالة الحية والمشاهد
- `GET /api/v1/tally` — قراءة حالة Tally العكسية (`pgm` / `pvw` / `off`) لربط أضواء الكاميرات أو `libNDI`
- `POST /api/v1/tally/signal/1?status=reconnecting` — إرسال حالة سقوط/عودة الإشارة الفعلية لتفعيل `Hold Slate` و`AFV` تلقائياً
- `POST /api/v1/proxy/1` (و`GET` / `DELETE`) — رفع صورة مصغّرة `320×180` (`JPEG/PNG/WebP` بحد `120KB`) لمعاينة مصدر `NDI` حي داخل الواجهة

## 6. تشغيل معاينة Proxy الخفيفة عبر ffmpeg
```bash
chmod +x bridge/proxy-sender.sh
./bridge/proxy-sender.sh "CAM-1" 1 "http://127.0.0.1:8080"
```
(أضف `BRIDGE_API_TOKEN="..."` قبل الأمر إذا كان رمز الحماية مفعّلاً على الجسر.)


