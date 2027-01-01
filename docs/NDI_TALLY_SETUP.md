# دليل ربط NDI Tally العكسي وإشارات libNDI مع SPLITER

يوفّر جسر **SPLITER** طبقة REST/WebSocket جاهزة للتكامل مع أي عامل خارجي مبني على **NDI SDK (`libNDI`)** لإرسال إشارات **Tally** الفعلية إلى الكاميرات والضيوف، واستقبال حالة الإشارة الحية (`online` / `reconnecting` / `offline`).

## 1. قراءة حالة Tally من الجسر
```http
GET http://127.0.0.1:8080/api/v1/tally
Authorization: Bearer <BRIDGE_API_TOKEN>
```
مثال الاستجابة:
```json
{
  "ok": true,
  "channel": 1,
  "updatedAt": "2027-01-01T12:00:00.000Z",
  "slots": [
    {
      "id": 1,
      "name": "المذيع",
      "ndiSource": "CAM-1",
      "tally": "pgm",
      "programState": "live",
      "signalStatus": "online"
    }
  ]
}
```
- عند `tally === "pgm"` → أرسل `NDIlib_recv_set_tally(recv, { on_program: true, on_preview: false })`.
- عند `tally === "pvw"` → أرسل `{ on_program: false, on_preview: true }`.
- عند `tally === "off"` → أرسل `{ on_program: false, on_preview: false }`.

## 2. الإبلاغ عن انقطاع أو عودة إشارة مصدر
عندما يرصد عامل `libNDI` انقطاعاً أو عودة لكاميرا، يرسل فوراً:
```http
POST http://127.0.0.1:8080/api/v1/tally/signal/1
Authorization: Bearer <BRIDGE_API_TOKEN>
Content-Type: application/json

{ "status": "offline" }
```
القيم المقبولة لـ `status`: `online` | `reconnecting` | `offline`.

## 3. رفع إطارات معاينة Proxy منخفضة التأخير
يمكن لعامل `libNDI` رفع لقطات JPEG/PNG/WebP مضغوطة (بحد أقصى `120KB` لكل إطار):
```http
POST http://127.0.0.1:8080/api/v1/proxy/1
Authorization: Bearer <BRIDGE_API_TOKEN>
Content-Type: image/jpeg
```
يتم بث الإطار فوراً إلى شاشات `PVW/PGM` بشكل معزول تماماً عن مسار أوامر `TAKE`.

## 4. تشغيل مستقبل OSC من CasparCG
في ملف `casparcg.config` أضف وجهة OSC موجهة للجسر:
```xml
<osc>
  <default-port>6250</default-port>
  <predefined-clients>
    <client>
      <address>127.0.0.1</address>
      <port>6250</port>
    </client>
  </predefined-clients>
</osc>
```
يستقبل الجسر تلقائياً مستويات الصوت من `udp://127.0.0.1:6250` ويمرّرها إلى مؤشرات `PVW/PGM` وميزة `Auto-Hero`.
