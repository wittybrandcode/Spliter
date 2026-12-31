# خارطة طريق معمارية: نظام فتح المعاينة (PVW) والبث (PGM) في نوافذ مستقلة

> **الحالة:** خطة تنفيذ معتمدة (جاهزة للتطبيق المرحلي)  
> **النطاق:** تحويل نوافذ الإخراج المستقلة (`?output=pvw` / `?output=pgm` / `?layer=overlay`) من مجرد عرض جزئي إلى نظام بث متزامن بالكامل وفق منهجية هندسية احترافية (`Leader / Follower`).  
> **قاعدة التنفيذ:** تُنفَّذ كل مرحلة بشكل مستقل مع تحقق برمجي (اختبارات + بناء + فحص متصفح) قبل الانتقال للمرحلة التالية.

---

## 1. تشخيص الوضع الحالي في المشروع

يمتلك المشروع حالياً أساساً أولياً قابلاً للبناء عليه:
- **`CleanOutputScreen`** في `src/App.tsx` يدعم بالفعل معاملات الرابط `?output=pgm` و `?output=pvw` و `?layer=overlay`، ويحتوي على خطافات **CasparCG HTML Producer** (`window.update`, `window.play`, `window.stop`, `window.next`).
- قناة **`OUTPUT_BROADCAST_CHANNEL`** (`'ndibox-output-v1'`) في `src/utils/appBrand.ts`.
- دالة **`broadcastProgram()`** في `src/store/useStudioStore.ts`.
- مكوّن العرض **`StageMonitor`** في `src/components/StageMonitor.tsx`.

### الفجوات الجوهرية التي يجب إغلاقها

| # | الفجوة | الموقع الفعلي في الكود | الأثر |
|---|--------|------------------------|-------|
| 1 | **غياب بث المعاينة (`PVW`)** | `broadcastProgram()` ترسل `PROGRAM_UPDATE` فقط | نافذة `?output=pvw` لا تتحدث عند أي تعديل في المعاينة |
| 2 | **غياب المصافحة الابتدائية (`Handshake`)** | `CleanOutputScreen` تنتظر الحدث التالي فقط | النافذة الجديدة قد تعرض لقطة قديمة من `localStorage` حتى يحدث `TAKE` |
| 3 | **غياب ترقيم الرسائل والنبض (`seq` / `heartbeat`)** | بنية الرسالة الحالية غير مغلفة | لا يوجد حماية من الرسائل المتأخرة أو كشف انقطاع الاتصال |
| 4 | **عدم فصل القائد عن التابع (`Leader / Follower`)** | `CleanOutputScreen` و `SlotMedia` يقرآن من نفس `useStudioStore` القابل للكتابة | خطر تعارض الكتابة في `localStorage` وتشغيل منطق تحرير داخل نافذة عرض |
| 5 | **ارتباط `StageMonitor` بالمتجر العام** | `SlotMedia` داخل `StageMonitor.tsx` يقرأ `useProxyFeeds` و `proxyFrames` و `getActiveHostIds` مباشرة | النوافذ المستقلة لا ترى إطارات البروكسي أو حالة الإشارة الحية المتزامنة |
| 6 | **محدودية النقل على `BroadcastChannel`** | لا يوجد تكامل مع `bridge/server.ts` لبث المشاهد | المزامنة محصورة داخل نفس المتصفح ونفس الجهاز فقط (لا تخدم OBS/أجهزة أخرى) |

---

## 2. الهيكل المعماري المستهدف (5 طبقات)

```text
┌────────────────────────────────────────────────────────────────┐
│                 Control Leader (النافذة الرئيسية)             │
│   useStudioStore  ──►  SyncPublisher  ──►  OutputTransport     │
└──────────────────────────────────────────────┬─────────────────┘
                                               │
                    ┌──────────────────────────┴──────────────────────────┐
                    ▼                                                     ▼
     [BroadcastChannel — 1–2ms]                             [WebSocket — bridge/server.ts]
     نفس الجهاز / نفس المتصفح                                شبكي / OBS / CasparCG / أجهزة متعددة
                    │                                                     │
                    └──────────────────────────┬──────────────────────────┘
                                               ▼
┌────────────────────────────────────────────────────────────────┐
│                Display Follower (نافذة عرض مستقلة)              │
│   OutputFollowerStore (Read-Only)  ──►  StageMonitor (Pure)    │
│   ?output=pvw&mode=monitor|clean                               │
│   ?output=pgm&mode=clean|overlay                               │
└────────────────────────────────────────────────────────────────┘
```

### الطبقة 1: فصل المسؤوليات (`Control Leader` مقابل `Display Follower`)
- **النافذة الرئيسية (Leader):** المصدر الوحيد للحقيقة (`Single Source of Truth`)، والمسؤولة حصراً عن تعديل الحالة، حفظ `localStorage`، وإصدار أوامر التزامن.
- **نوافذ العرض (Follower):** عملاء قراءة فقط (`Read-Only`) لا يكتبون أبداً في `localStorage`، ولا ينفّذون منطق التحرير إلا عبر أوامر عكسية مُرسَلة للـ Leader (في المرحلة الاختيارية).

### الطبقة 2: بروتوكول المزامنة الموحّد (`Sync Envelope`)
جميع الرسائل بين القائد والتابع تلتزم بغلاف قياسي واحد:

```ts
export type OutputChannelKind = 'pgm' | 'pvw' | 'runtime' | 'control';

export type SyncEnvelope<T = unknown> = {
  protocolVersion: 1;
  sessionId: string;       // معرّف جلسة التحكم الحالية
  sourceId: string;        // معرّف فريد للنافذة المرسِلة لمنع صدى الرسائل
  channel: OutputChannelKind;
  seq: number;             // رقم تسلسلي متزايد (Monotonic) لكل قناة
  ts: number;              // الطابع الزمني (Date.now)
  type:
    | 'SYNC_REQUEST'       // من النافذة المستقلة عند الإقلاع أو بعد انقطاع
    | 'SYNC_SNAPSHOT'      // لقطة كاملة للحالة الحالية (PVW + PGM + Runtime)
    | 'PVW_UPDATE'         // تحديث لحظي لمشهد المعاينة
    | 'PGM_TRANSITION'     // انتقال للبث مع توقيت ومدة الانتقال
    | 'RUNTIME_UPDATE'     // حالة الإشارة والصوت وأدلة الأمان وإعدادات العرض
    | 'HEARTBEAT'          // نبض دوري كل 1500ms لمراقبة الاتصال
    | 'WINDOW_HELLO'       // تسجيل النافذة المفتوحة لدى المدير
    | 'WINDOW_BYE'         // إعلان إغلاق النافذة
    | 'CONTROL_COMMAND';   // (اختياري) أوامر عكسية من PVW المستقلة إلى Leader
  payload: T;
};
```

### الطبقة 3: محوّل النقل المزدوج (`Dual Transport Adapter`)
واجهة تجريد واحدة (`OutputTransport`) تفصل منطق المزامنة عن وسيلة النقل:
1. **`BroadcastChannelTransport`**: للمسار المحلي السريع (1–2ms) داخل نفس الجهاز والمتصفح.
2. **`WebSocketTransport`** (عبر `bridge/server.ts`): للمسار الشبكي، الشاشات البعيدة، `OBS Browser Source`، و`CasparCG HTML Producer`.
3. **إعادة التزامن التلقائية**: عند فقدان `HEARTBEAT` لثلاث دورات متتالية، تُدخل النافذة نفسها وضع `STANDBY` مع الاحتفاظ بآخر إطار سليم (`Last Known Good Frame`)، وتُرسل `SYNC_REQUEST` تلقائياً فور عودة النبض.

### الطبقة 4: فصل القنوات عالية التردد وحماية الأداء
- **قناة المشهد (`pvw` / `pgm`)**: التخطيط، المصادر، النصوص، الألوان، `displayMode`، وحالات الانتقال — تُبث فوراً مع تجميع خفيف (`rAF` batching) عند السحب المستمر.
- **قناة الحالة الحية (`runtime`)**: مستويات الصوت، مؤشرات الإشارة، `showGuides`، `selectedSlotId` — تُبث بمعدل منضبط (`15–30Hz` عبر throttle) لتجنب اختناق المعالج.
- **قاعدة إطارات البروكسي (`proxyFrames`)**: يُمنع حشر صور Base64 ضخمة داخل كل رسالة تحديث نصي؛ تُنقل فقط عند تغيّرها أو عبر مسار مستقل/روابط `Blob` أو `MJPEG/WebRTC` في بيئة الجسر.

### الطبقة 5: مدير النوافذ وتعدد الشاشات (`Window Manager`)
أوضاع الفتح القياسية عبر الرابط:
- `?output=pgm&mode=clean` — بث نظيف `16:9` بدون أي حدود أو أزرار.
- `?output=pgm&mode=overlay` — طبقة `Lower-Third` فقط بخلفية شفافة لـ `Key/Fill`.
- `?output=pvw&mode=monitor` — معاينة كاملة مطابقة لما في الشاشة الرئيسية (أدلة الأمان، أرقام النوافذ، الإطار المحدد).
- `?output=pvw&mode=clean` — معاينة نظيفة بدون إضافات.

---

## 3. خارطة التنفيذ المرحلية

### المرحلة 1 — الأساس المضمون والبروتوكول الموحّد
**الهدف:** جعل نافذتي `PVW` و`PGM` المستقلتين تعملان بتزامن لحظي وموثوق 100% على نفس الجهاز دون تعارض مع `localStorage`.

**الملفات المستهدفة:**
- **جديد:** `src/sync/protocol.ts` — أنواع `SyncEnvelope`، رسائل المزامنة، والتحقق من صلاحية الرسائل وإصدار البروتوكول والترتيب (`isNewerSeq`).
- **جديد:** `src/sync/transport.ts` — واجهة `OutputTransport` + تطبيق `BroadcastChannelTransport`.
- **جديد:** `src/sync/followerStore.ts` — متجر عرض مستقل للقراءة فقط (`useOutputFollowerStore`) يخزّن آخر لقطة `preview` و`program` و`runtime` وحالة الاتصال (`connecting` | `synced` | `stale` | `standby`).
- **تعديل:** `src/store/useStudioStore.ts` — ربط `SyncPublisher` لبث:
  - `PVW_UPDATE` عند أي تعديل في المعاينة (مجمَّع بـ `requestAnimationFrame`).
  - `PGM_TRANSITION` (بدلاً من `PROGRAM_UPDATE` غير المرقّمة) مع `transitionStartedAt` و`transitionDurationMs` و`namesTriggerId`.
  - الرد على `SYNC_REQUEST` بإرسال `SYNC_SNAPSHOT` كامل فوراً.
  - إطلاق `HEARTBEAT` كل `1500ms`.
- **تعديل:** `src/App.tsx` — إعادة هيكلة `CleanOutputScreen` ليعتمد على `useOutputFollowerStore` ويُرسل `SYNC_REQUEST` عند الفتح ويحتفظ بآخر إطار سليم عند الانقطاع.
- **تعديل:** `src/components/StageMonitor.tsx` — تمرير بيانات التشغيل الاختيارية (`proxyFrames`, `useProxyFeeds`, `audioLevels`, `activeHostIds`) عبر `props` أو `Context` بدلاً من القراءة الإجبارية من `useStudioStore`.
- **جديد (اختبارات):** `tests/syncProtocol.test.ts` — اختبار تجاهل الرسائل القديمة (`seq`), سلامة `SYNC_REQUEST/SYNC_SNAPSHOT`, والبقاء على آخر إطار سليم.

**معايير القبول (Exit Criteria):**
- [x] فتح `?output=pvw` يعرض الحالة الحالية فوراً دون انتظار أي تعديل جديد.
- [x] أي تغيير في المعاينة (نقل مصدر، تعديل نص/لون، تغيير `displayMode` لـ Lower-Third) يظهر فوراً في `?output=pvw` دون لمس `?output=pgm`.
- [x] الضغط على `TAKE` ينقل التغيير مع نفس الانتقال الزمني في كل من النافذة الرئيسية و`?output=pgm`.
- [x] إعادة تحميل `?output=pgm` أثناء البث تعيد بناء المشهد فوراً بدون إعادة تشغيل حركة الانتقال (`skipTransition`).
- [x] نافذة العرض المستقلة لا تُجري أي كتابة في `localStorage`.
- [x] نجاح جميع اختبارات الوحدة + `compile_applet` + `lint_applet`.

---

### المرحلة 2 — المطابقة البصرية الكاملة (`Full Parity`)
**الهدف:** جعل نافذة `PVW` و`PGM` المستقلتين تطابقان كل تفاصيل النوافذ الداخلية، بما فيها أوضاع العرض المتعددة وحالات الإشارة.

**الملفات المستهدفة:**
- **تعديل:** `src/sync/protocol.ts` — إضافة حقول `RUNTIME_UPDATE` (`showGuides`, `safeZone`, `selectedSlotId`, `audioLevels`, `useProxyFeeds`, `frozenSlots`, `staleSlots`, `proxyFrameVersions`).
- **تعديل:** `src/App.tsx` — قراءة معامل `&mode=clean|monitor|overlay` مع الحفاظ على التوافق الكامل مع `?layer=overlay` القديم.
- **تعديل:** `src/components/StageMonitor.tsx` — ضمان دعم عرض `monitor` الكامل (أدلة الأمان، حدود المعاينة، شارات الأرقام، `HERO` badge، وحالة فقدان الإشارة) وعرض `clean` و`overlay` النظيفين من نفس المكوّن.
- **تعديل:** `src/sync/transport.ts` — فصل قناة `proxyFrames` بحيث لا تُرسَل إلا عند تغيّر إطار معيّن وبمعدل مضبوط.
- **اختياري في هذه المرحلة:** شاشة حالة مصغّرة داخلية غير مرئية في `mode=clean` تظهر فقط عند انقطاع الاتصال لفترة تتجاوز `4.5s` في وضع `monitor`.

**معايير القبول (Exit Criteria):**
- [x] `?output=pvw&mode=monitor` يطابق نافذة المعاينة الداخلية 100% (بما فيها أدلة الأمان وشارة `HERO` وتنبيهات فقدان الإشارة).
- [x] `?output=pvw&mode=clean` و`?output=pgm&mode=clean` نظيفان تماماً بدون أي أدوات أو هوامش.
- [x] `?output=pgm&mode=overlay` يعرض طبقة `Lower-Third` فقط بخلفية شفافة وجاهزة للـ `Key/Fill`.
- [x] تعديل `displayMode` (`الكل معاً` / `مباشر + مكان` / `اسم + وصف`) وتبديل `stacked / inline` يتزامنان لحظياً مع عدم وجود وميض أو قفزات.
- [x] عدم وجود تراجع في سلاسة الواجهة الرئيسية عند تفعيل عدادات الصوت الحية.

---

### المرحلة 3 — النقل الشبكي ودعم الأجهزة الخارجية (`Multi-Machine / OBS / CasparCG`)
**الهدف:** تحرير النوافذ المستقلة من قيد المتصفح الواحد لتمكين فتحها على أجهزة أخرى أو داخل برامج الإخراج (`OBS` / `CasparCG`).

**الملفات المستهدفة:**
- **تعديل:** `bridge/server.ts` — إضافة قناة `WebSocket` مخصصة للبث (`ws://host:port/sync`) تستقبل `SyncEnvelope` من الـ `Leader` وتوزعه على كل عملاء `Follower` المتصلين، مع تخزين آخر `SYNC_SNAPSHOT` في الذاكرة لتسليمه فوراً لأي عميل جديد يتصل، وحماية اختيارية بـ `BRIDGE_API_TOKEN` وفلترة أصل الطلب (`Origin`).
- **تعديل:** `src/sync/transport.ts` — إضافة `WebSocketTransport` و`CompositeTransport` (يستخدم `BroadcastChannel` محلياً و`WebSocket` شبكياً في نفس الوقت مع منع الازدواج عبر `sourceId` و`seq`).
- **تعديل:** `src/App.tsx` — دعم معامل `&transport=auto|bc|ws&bridge=ws://...` وتثبيت توافق خطافات `window.update` / `window.play` / `window.stop` / `window.next` لـ CasparCG مع المتجر الجديد دون تعارض.

**معايير القبول (Exit Criteria):**
- [x] فتح رابط `PVW` أو `PGM` في متصفح آخر أو جهاز مختلف على الشبكة المحلية يعرض نفس المشهد متزامناً.
- [x] إعادة تشغيل `bridge/server.ts` أو انقطاع الشبكة المؤقت ثم عودتها يُعيد المزامنة تلقائياً خلال ثوانٍ.
- [x] استمرار عمل روابط CasparCG (`CG ADD / UPDATE / PLAY / STOP`) بشكل طبيعي مع نظام `Lower-Third` الجديد.

---

### المرحلة 4 — مدير النوافذ وتعدد الشاشات (`Window Manager & Multi-Display`)
**الهدف:** تقديم تجربة تحكم احترافية للمخرج لفتح النوافذ وترتيبها على شاشات متعددة بضغطة واحدة.

**الملفات المستهدفة:**
- **جديد:** `src/sync/windowManager.ts` — سجل حي للنوافذ المفتوحة يعتمد على `WINDOW_HELLO` / `WINDOW_BYE` / `HEARTBEAT`، مع دوال:
  - `copyOutputUrl(target, mode)` — خيار مضمون يعمل حتى داخل بيئات `iFrame`.
  - `launchOutputWindow(target, mode, screenId?)` — يستخدم **Window Management API** (`getScreenDetails`) في المتصفحات المدعومة لوضع النافذة مباشرة على الشاشة المطلوبة بملء الشاشة (`Fullscreen`).
  - `forceResyncAll()` — إجبار جميع النوافذ على تحديث اللقطة الكاملة.
- **جديد / تحديث:** قسم مدير النوافذ داخل `src/panels/OutputPanel.tsx` يعرض:
  - بطاقة لكل مخرج (`PGM Clean`, `PGM Overlay`, `PVW Monitor`, `PVW Clean`).
  - حالة الاتصال الحية (متصل / متوقف / عدد الإطارات المتأخرة)، أزرار الفتح والنسخ وإعادة المزامنة.
  - حفظ ملفات توزيع الشاشات (`Display Profiles`).
- **(توسعة مستقبلية اختيارية):** غلاف **Electron / Tauri** لدعم `Frameless Fullscreen` و`Always on Top` وإدارة الشاشات على مستوى نظام التشغيل، وإضافة قناة `CONTROL_COMMAND` للسحب والتبديل داخل نافذة `PVW` المستقلة.

**معايير القبول (Exit Criteria):**
- [x] يمكن للمخرج نسخ رابط أي مخرج مباشرة أو فتحه في نافذة مستقلة مع معرفة حالته الحية فوراً.
- [x] عند تعدد الشاشات في المتصفح المدعوم، تُفتح النافذة على الشاشة المحددة بملء الشاشة.
- [x] عند إغلاق إحدى النوافذ تُحدَّث حالتها فوراً في لوحة المدير دون أخطاء في وحدة التحكم.

---

## 4. معالجة حالات الفشل والحواف (`Edge Cases`)

| الحالة | السلوك التصميمي المطلوب |
|--------|--------------------------|
| **إغلاق نافذة التحكم الرئيسية فجأة** | تحتفظ نافذة `PGM` بآخر إطار بث سليم (`Last Known Good Frame`) وتدخل `STANDBY` دون شاشة سوداء |
| **إعادة تحميل نافذة العرض أثناء الهواء** | تُرسل `SYNC_REQUEST` وترسم آخر مشهد فوراً مع `skipTransition = true` |
| **وصول رسالة قديمة بعد أحدث** | تُرفض تلقائياً عبر مقارنة `envelope.seq <= lastSeq[channel]` |
| **فتح أكثر من تبويب تحكم بالخطأ** | يُميَّز كل `Leader` بـ `sessionId` مع تنبيه واضح للمستخدم لمنع تضارب البث |
| **بيئة `iFrame` تمنع `window.open`** | إبراز زر نسخ الرابط المباشر (`Copy URL`) كمسار أساسي موثوق للفتح في تبويب مستقل أو OBS |
| **حماية البيانات الواردة** | تمر جميع نصوص `CG` والرسائل الشبكية عبر فحص صارم للنوع والطول وإزالة محارف التحكم قبل العرض |

---

## 5. خريطة الملفات المختصرة

| الملف | الحالة | المرحلة |
|-------|--------|---------|
| `src/sync/protocol.ts` | جديد | المرحلة 1 (يُوسّع في 2 و3) |
| `src/sync/transport.ts` | جديد | المرحلة 1 (يُوسّع في 2 و3) |
| `src/sync/followerStore.ts` | جديد | المرحلة 1 |
| `src/sync/windowManager.ts` | جديد | المرحلة 4 |
| `src/store/useStudioStore.ts` | تعديل | المرحلة 1 و2 |
| `src/components/StageMonitor.tsx` | تعديل | المرحلة 1 و2 |
| `src/App.tsx` | تعديل | المرحلة 1 و2 و3 |
| `bridge/server.ts` | تعديل | المرحلة 3 |
| `src/panels/OutputPanel.tsx` | تعديل | المرحلة 4 |
| `tests/syncProtocol.test.ts` | جديد | المرحلة 1 |

---

## 6. سجل التقدّم

- [x] **المرحلة 1:** الأساس المضمون والبروتوكول الموحّد (`PVW` + `PGM` + `Handshake` + `Leader/Follower`)
- [x] **المرحلة 2:** المطابقة البصرية الكاملة (`mode=monitor|clean|overlay` + `RUNTIME_UPDATE`)
- [x] **المرحلة 3:** النقل الشبكي (`WebSocket` عبر `bridge/server.ts` + OBS/CasparCG)
- [x] **المرحلة 4:** مدير النوافذ وتعدد الشاشات (`Window Manager` + `Display Profiles`)
