# دليل ربط Bitfocus Companion و Stream Deck مع SPLITER

يتيح جسر **SPLITER** المحلي التحكم الفوري من أجهزة **Elgato Stream Deck** أو **Bitfocus Companion** عبر مسارات HTTP محمية برمز `BRIDGE_API_TOKEN`.

## 1. المتطلبات
- تشغيل **SPLITER Desktop** أو جسر `bridge/server.ts` على المنفذ الافتراضي `8080`.
- الحصول على رمز الجسر (`BRIDGE_API_TOKEN`) من إعدادات التطبيق داخل قسم **الجسر المدمج (Desktop)** أو متغير البيئة.

## 2. إعداد الاتصال في Companion
1. افتح Bitfocus Companion وأضف وحدة **Generic HTTP Requests**.
2. عيّن **Base URL** إلى:
   ```text
   http://<BRIDGE_IP>:8080
   ```
3. أضف الترويسة الافتراضية لكل طلب:
   ```text
   Authorization: Bearer <BRIDGE_API_TOKEN>
   ```
4. استعن بملف التعريف الجاهز: `integrations/companion/spliter-companion-profile.json`.

## 3. أهم الأزرار الجاهزة
| الزر | الطريقة | المسار | الوظيفة |
| :--- | :---: | :--- | :--- |
| `TAKE` | `POST` | `/api/v1/take` | نقل المعاينة إلى الهواء |
| `LOWER-THIRD` | `POST` | `/api/v1/names/trigger` | إظهار/إخفاء بطاقات الأسماء |
| `CLEAR CH1` | `POST` | `/api/v1/clear?channel=1` | تفريغ طوارئ للقناة 1 |
| `PRESET 1..7` | `POST` | `/api/v1/preset/{n}?take=0` | استدعاء القالب إلى المعاينة |
| `HERO 1..4` | `POST` | `/api/v1/hero/{slotId}` | تثبيت النافذة الرئيسية |
| `MUTE 1..4` | `POST` | `/api/v1/slot/{slotId}/audio?mode=mute` | كتم صوت المصدر |
| `HERO LOCK` | `POST` | `/api/v1/auto-hero/lock` | قفل/فتح التبديل الصوتي التلقائي |
| `MAIN / BACKUP` | `POST` | `/api/v1/failover/target` | تحويل يدوي للخادم الرئيسي أو الاحتياطي |

## 4. قراءة حالة Tally للأزرار
استعلم دورياً (`500ms`) عن:
```http
GET /api/v1/tally
Authorization: Bearer <BRIDGE_API_TOKEN>
```
يعود الجسر بقائمة `slots` تحتوي على `tally: "pgm" | "pvw" | "off"` لتلوين أزرار Stream Deck (أحمر للهواء / أخضر للمعاينة / رمادي للخامل).

## 5. أمان غرفة الإخراج
- لا تُفعّل `BRIDGE_MAINTENANCE_MODE=1` أثناء البث الحي.
- أبقِ `BRIDGE_HOST=127.0.0.1` إذا كان Companion يعمل على نفس الجهاز، واستخدم شبكة VLAN معزولة مع `API Token` عند العمل عبر LAN.
