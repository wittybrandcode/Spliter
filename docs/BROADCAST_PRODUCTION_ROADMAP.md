# خارطة طريق تحويل SPLITER إلى نظام برودكاست إنتاجي متكامل (Production Roadmap)

> **الإصدار الحالي:** `v1.2.0`  
> **المستودع:** `wittybrandcode/Spliter`  
> **آخر تحديث:** `2027-01-02`  
> **الهدف:** نقل **سبليتر (SPLITER)** من نواة تحكم متقدمة ومُجربة برمجياً إلى **نظام إخراج بث حي موثوق 24/7** داخل غرف الأخبار والاستوديوهات التلفزيونية (CasparCG + Multi-Port NDI + Audio/OSC + Companion + Failover).

---

## 1. التقييم الهندسي للوضع الحالي

| المكوّن | الحالة الفعلية اليوم | الملفات المرجعية | الفجوة المتبقية للإنتاج الفعلي |
| :--- | :--- | :--- | :--- |
| واجهة المخرج (`PVW/PGM`, `Sources`, `Lower-Thirds`, `Rundown`) | جاهزة ومُختبرة | `src/App.tsx`, `src/store/useStudioStore.ts`, `src/components/DirectorBar.tsx` | تحتاج **قفل الهواء (On-Air Lock)** وتبسيط إضافي لأوضاع الطوارئ |
| مخطط أوامر CasparCG AMCP النقي | جاهز ومغطى باختبارات الوحدة | `src/utils/casparAmcpPlanner.ts` | يحتاج **State Reconciliation** عند إعادة تشغيل CasparCG وسط البث |
| جسر التحكم (`HTTP + WS + /sync + AMCP TCP`) | جاهز ويعمل كخدمة Node مستقلة | `bridge/server.ts`, `scripts/build-desktop-server.mjs` | **لا يُشغَّل تلقائياً** داخل تطبيق ويندوز (`Tauri v2`) بعد |
| تطبيق ويندوز (`.exe`) والتحديث الذاتي | جاهز عبر `Tauri v2` وGitHub Actions | `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `.github/workflows/release-windows.yml` | يضم `dist-server/bridge.cjs` كمورد فقط دون إدارة دورة حياته؛ يحتاج **توقيع رقمي (Code Signing)** |
| تخزين المشاريع والإعدادات | يعتمد على `localStorage` | `src/utils/appBrand.ts`, `src/store/useStudioStore.ts` | غير كافٍ للإنتاج؛ يحتاج **ملفات مشاريع `.spliter`** على القرص مع نسخ احتياطي تلقائي |
| قياس الصوت وتوجيه `audioOnlySource` | منطق الربط والواجهات جاهزان | `src/utils/casparAmcpPlanner.ts`, `bridge/server.ts` (`/api/v1/audio-source-levels`) | يحتاج استقبال **OSC حقيقي** من CasparCG وتوجيه قنوات الصوت الاحترافي |
| معاينات الفيديو داخل `PVW/PGM` | صور / Proxy ثابتة | `src/components/StageMonitor.tsx`, `bridge/proxy-sender.sh` | يحتاج بث فيديو حي منخفض التأخير (WebRTC / MJPEG / local NDI proxy) |
| التكامل مع أجهزة غرفة الإخراج | مسارات REST/Tally أولية جاهزة | `bridge/server.ts` (`/api/v1/tally`, `/api/v1/take`, `/api/v1/clear`, ...) | يحتاج حزمة **Bitfocus Companion** وربط **Tally/GPI** و**NRCS/MOS** |
| الاعتمادية والتعافي من الأعطال | خادم CasparCG واحد فقط | `bridge/server.ts` (`AmcpClient`) | يحتاج **Main/Backup Failover** وسجل أحداث دائم على القرص (`Air-Log`) |

---

## 2. المعمارية المستهدفة لخط الإنتاج

```text
┌────────────────────────────────────────────────────────────────────────┐
│              SPLITER Desktop Shell (Tauri v2 · Windows)                │
│  ┌──────────────────────┐  ┌──────────────────┐  ┌──────────────────┐  │
│  │  Control UI (React)  │  │  Project Store   │  │   Air-Log &      │  │
│  │  PVW / PGM / LT      │◄─┤  (.spliter JSON  │  │   Diagnostics    │  │
│  │  On-Air Lock         │  │   + AutoBackup)  │  │   (Disk JSONL)   │  │
│  └──────────┬───────────┘  └──────────────────┘  └──────────────────┘  │
│             │ WS (LAN/Loopback + Token Auth)                           │
│  ┌──────────▼───────────────────────────────────────────────────────┐  │
│  │     Managed Bridge Sidecar (Watchdog + Auto-Restart + Health)    │  │
│  │  • AMCP Planner & State Reconciler   • OSC Audio Meter Listener  │  │
│  │  • Companion/REST API (/api/v1/*)    • Tally Broadcaster         │  │
│  │  • NRCS/MOS Rundown Adapter          • Main/Backup Failover      │  │
│  └───────┬──────────────────────────┬───────────────────────┬───────┘  │
└──────────┼──────────────────────────┼───────────────────────┼──────────┘
           │ AMCP TCP 5250            │ AMCP TCP 5250         │ UDP/HTTP
           ▼                          ▼                       ▼
  ┌─────────────────┐        ┌─────────────────┐     ┌────────────────────┐
  │ CasparCG MAIN   │        │ CasparCG BACKUP │     │ Broadcast Periph.  │
  │ Multi-Port NDI  │        │ Multi-Port NDI  │     │ • Stream Deck      │
  │ + OSC Telemetry │        │ (Hot Standby)   │     │ • NDI Tally / GPI  │
  └─────────────────┘        └─────────────────┘     │ • NRCS / NTP Clock │
                                                     └────────────────────┘
```

---

## 3. معايير الجاهزية للبث الحي (Definition of Broadcast-Ready)

لا يُعتمد النظام للإنتاج الرسمي قبل تحقيق المعايير التالية مجتمعةً:

1. **صفر خطوات يدوية عند التشغيل:** فتح ملف `SPLITER.exe` يشغّل الواجهة والجسر والمراقبة تلقائياً.
2. **لا فقدان للبيانات:** إغلاق مفاجئ أو انقطاع كهرباء لا يُضيع آخر مشروع محفوظ أو قائمة الفقرات.
3. **زمن استجابة ثابت:** تنفيذ أمر `TAKE` إلى CasparCG خلال **< 50ms** داخل شبكة LAN.
4. **مرونة ضد الأعطال:** انقطاع كاميرا أو إعادة تشغيل CasparCG لا يتسبب بشاشة سوداء دائمة ولا يجمّد الواجهة.
5. **اختبار استقرار حقيقي:** تشغيل مستمر لمدة **72 ساعة** دون تسرب ذاكرة أو توقف مفاجئ.

---

## 4. خطة التنفيذ المرحلية

---

### المرحلة 1 — التأسيس التشغيلي في الاستوديو (MVP الإنتاجي)

> **الهدف:** جعل نسخة ويندوز المثبتة (`.exe`) تعمل كنظام استوديو مستقل وآمن دون أي تدخل يدوي في سطر الأوامر.

#### المهام التنفيذية

- [x] **1.1 تشغيل الجسر تلقائياً ومراقبته داخل Tauri v2**
  - **الملفات:** `src-tauri/src/lib.rs`, `src-tauri/tauri.conf.json`, `src/services/platformBridge.ts`, `bridge/server.ts`
  - **المطلوب:**
    - تشغيل جسر `dist-server/bridge.cjs` تلقائياً عند فتح التطبيق (عبر عملية Node مدارة داخل Rust).
    - إنشاء أوامر Tauri: `get_bridge_status`, `restart_bridge`, `get_bridge_config`, `save_bridge_config`.
    - إغلاق نظيف لعملية الجسر عند خروج التطبيق (`close_main_window` / `RunEvent::Exit`).
    - حقن عنوان الجسر والـ Token تلقائياً في الواجهة دون كتابة يدوية.
    - *تم أيضاً:* إضافة `Watchdog` تلقائي داخل `src-tauri/src/lib.rs` مع Backoff متدرج (`1s..15s`)، وتضمين **`node.exe` مستقل** داخل مثبّت ويندوز عبر `src-tauri/tauri.windows.conf.json` (صفر متطلبات مسبقة!)، ومعالج إعداد **CasparCG** لأول تشغيل (`FirstRunSetupModal.tsx`).
    - *متبقٍ للتحقق الميداني:* تشغيل المثبّت `SPLITER_1.2.0_x64-setup.exe` من GitHub Releases على جهاز Windows فعلي والتحقق من عمله مع CasparCG.

- [x] **1.2 نظام حفظ المشاريع بملفات حقيقية (`.spliter`)**
  - **الملفات:** `src/domain/projectFile.ts`, `src/domain/projectFile.test.ts`, `src/services/platformBridge.ts`, `src-tauri/src/lib.rs`, `src/components/WelcomeScreen.tsx`
  - **المطلوب:**
    - تعريف تنسيق JSON موحد بإصدار `schemaVersion: 1` يحتوي على: `program/preview`, `presets`, `customLayouts`, `nameplatePresets`, `voicePresets`, `rundown`, `output`.
    - أوامر Native File Dialog للحفظ/الفتح (`Ctrl+S`, `Ctrl+O`) مع fallback للمتصفح.
    - كتابة ذرّية (Atomic Write: كتابة لملف `.tmp` ثم استبدال) لمنع تلف الملف عند انقطاع الكهرباء.
    - حفظ احتياطي تلقائي في مجلد بيانات المستخدم مع إبقاء آخر 10 نسخ.
    - عرض قائمة «المشاريع الأخيرة» وزر فتح مشروع داخل الواجهة الترحيبية `WelcomeScreen`.

- [x] **1.3 قفل وضع الهواء (On-Air Safe Lock)**
  - **الملفات:** `src/domain/onAirLock.ts`, `src/domain/onAirLock.test.ts`, `src/store/useStudioStore.ts`, `src/components/DirectorBar.tsx`, `src/panels/SettingsPanel.tsx`
  - **المطلوب:**
    - زر قفل صريح في شريط المخرج والإعدادات يمنع أثناء تفعيله: حذف المصادر، تغيير المقاس/القناة/الـ FPS، ومسح القوالب أو القنوات.
    - الإبقاء على أزرار التشغيل الحي فقط (`TAKE`, `Lower-Third`, `Next Cue`, `Audio Mute/AFV`, `Auto-Hero Lock`).
    - تنبيه فوري داخل شريط المخرج عند منع أي إجراء تدميري.

- [x] **1.4 سجل التشغيل والأعطال على القرص (Air-Log & Diagnostics)**
  - **الملفات:** `bridge/airLog.ts`, `bridge/server.ts`, `src-tauri/src/lib.rs`, `src/panels/SettingsPanel.tsx`
  - **المطلوب:**
    - كتابة سجل JSONL يومي على القرص مع تدوير تلقائي (الاحتفاظ بآخر 14 يوماً أو 50MB).
    - توثيق: وقت الإقلاع والإغلاق، كل أمر `TAKE` وتفاصيل الطبقات، أخطاء AMCP، ومحاولات `RAW_AMCP` المحظورة.
    - زر «تصدير حزمة التشخيص (Air-Log)» من الإعدادات مع إخفاء الـ `Token` السري من الحزمة المصدّرة.

- [x] **1.5 تشديد أمان الشبكة المحلية افتراضياً**
  - **الملفات:** `bridge/securityPolicy.ts`, `bridge/securityPolicy.test.ts`, `bridge/server.ts`, `src-tauri/src/lib.rs`
  - **المطلوب:**
    - توليد `BRIDGE_API_TOKEN` عشوائي (CSPRNG) تلقائياً عند أول تشغيل أو عند ربط الجسر بشبكة LAN.
    - تفعيل التقييد الافتراضي على `127.0.0.1`.
    - تعطيل أمر `RAW_AMCP` افتراضياً ما لم يُفعّل صراحةً عبر `BRIDGE_MAINTENANCE_MODE=1`.

#### اختبارات ومعايير قبول المرحلة 1
- [x] اختبارات وحدة لملفات `.spliter` (`src/domain/projectFile.test.ts`).
- [x] اختبارات وحدة لمنطق قفل الهواء (`src/domain/onAirLock.test.ts`) وسياسة الأمان (`bridge/securityPolicy.test.ts`).
- [ ] اختبار فعلي على Windows `.exe` (تشغيل `cargo test` وبناء المثبت في GitHub Actions `windows-latest` والتحقق من عدم بقاء أي عملية عالقة في Task Manager).

---

### المرحلة 2 — الصوت والفيديو الحقيقي (Media & Audio Plane)

> **الهدف:** استبدال المحاكاة البصرية ببيانات صوت وفيديو حية حقيقية من CasparCG ومصادر NDI مع قدرة تعافٍ ذاتي كاملة.

#### المهام التنفيذية

- [x] **2.1 مستقبل OSC حقيقي من CasparCG لقياس الصوت**
  - **الملفات:** `bridge/oscListener.ts`, `bridge/server.ts`, `src/store/useStudioStore.ts`, `src/sync/followerStore.ts`
  - **المطلوب:**
    - فتح منفذ UDP (افتراضياً `6250`) لاستقبال رسائل CasparCG OSC (`/channel/*/stage/layer/*/file/time` و`/mixer/audio/volume` و`nb_channels` و`pFS`).
    - تحويل القيم الحقيقية إلى مستويات dBFS طبيعية (`0..100`) وتمريرها مباشرةً إلى `audioLevels` و`audioSourceLevels` (لتشغيل `Auto-Hero` ومؤشرات الصوت في `voice-statement` ونوافذ `PVW/PGM`).
    - Fallback هادئ عند انقطاع OSC مع تسجيل الخطأ في Air-Log دون إيقاف البث.

- [x] **2.2 تحسين توجيه الصوت الاحترافي (`audioOnlySource`)**
  - **الملفات:** `src/utils/casparAmcpPlanner.ts`, `src/types.ts`, `src/panels/StudioPanel.tsx`, `src/panels/OutputPanel.tsx`
  - **المطلوب:**
    - دعم تحديد خريطة القنوات (`Stereo`, `Left Only / Mono`, `Right Only`) لكل مصدر.
    - إضافة **Audio Ducking** اختياري (تخفيض صوت الفيديو الخلفي تلقائياً عند تفعيل تصريح صوتي `voice-statement`).
    - ضبط حد أقصى للصوت (`Safety Ceiling`) والتحكم في مدة التلاشي (`audioFadeFrames`).

- [x] **2.3 بث فيديو Proxy حي منخفض التأخير داخل `PVW/PGM`**
  - **الملفات:** `bridge/proxyServer.ts`, `bridge/proxyServer.test.ts`, `bridge/proxy-sender.sh`, `bridge/server.ts`, `src/components/StageMonitor.tsx`
  - **المطلوب:**
    - استقبال تدفق معاينة معزول (`640×360 @ 15fps`) عبر HTTP POST (`GET /api/v1/proxy/:slotId/stream` MJPEG) وقناة `/proxy` WebSocket معزولة كلياً عن مسار التحكم `control`.
    - اكتشاف تجمّد الإطار (`staleAfterMs: 3500ms`) وإسقاط الإطارات عند بطء المستهلك (Backpressure) بدلاً من مراكمة الذاكرة.

- [x] **2.4 استعادة الحالة التلقائية (`State Reconciliation`)**
  - **الملفات:** `bridge/stateReconciler.ts`, `bridge/stateReconciler.test.ts`, `bridge/server.ts`, `src/utils/casparAmcpPlanner.ts`
  - **المطلوب:**
    - عند عودة اتصال TCP بـ CasparCG، تنفيذ `INFO <channel>` لقراءة الطبقات النشطة فعلياً ومقارنتها بجدول `activeLayerSources`.
    - إعادة بناء المشهد النشط (`PGM` + طبقات الصوت + قالب `CG` لبطاقات الأسماء) دون إطفاء الطبقات السليمة أو تكرار تحميلها بلا داعٍ.

- [x] **2.5 توثيق وربط Tally العكسي مع شبكة NDI / GPI**
  - **الملفات:** `bridge/ndiTallyWorker.ts`, `bridge/ndiTallyWorker.test.ts`, `bridge/server.ts`, `docs/NDI_TALLY_SETUP.md`
  - **المطلوب:**
    - عامل مرافق مستقل (`ndiTallyWorker.ts`) يستطلع `GET /api/v1/tally` ويحسب الفروقات (`computeTallyDiff`) ويبث JSONL لأنابيب `libNDI` أو حزم UDP لأضواء Tally الفيزيائية (`TALLY_UDP_TARGET`).
    - استقبال حالة انقطاع/عودة إشارة المصدر عبر `POST /api/v1/tally/signal/:slotId` وعكسها فورياً في واجهة المخرج.

#### اختبارات ومعايير قبول المرحلة 2
- [x] اختبارات وحدة لمحلل حزم OSC (`bridge/oscListener.test.ts`) وحسابات dBFS وتخفيف الخلفية (Ducking) و`stateReconciler.test.ts` و`proxyServer.test.ts` و`ndiTallyWorker.test.ts`.
- [x] اختبار محاكاة انقطاع وعودة CasparCG آلياً (`npm run bench:bridge`): استعادة الطبقات عبر `INFO` خلال **`1003ms`** (< 2 ثانية).
- [x] اختبار حمل معاينة Proxy متزامنة مع 50 أمر `SCENE_TAKE` (`npm run bench:bridge`): **`p50=1.58ms`, `p95=9.48ms`, `p99=25.19ms`** (< 50ms).

---

### المرحلة 3 — تكامل غرفة الإخراج والأجهزة (Control Room Integration)

> **الهدف:** ربط SPLITER بسير العمل اليومي الكامل لغرفة الإخراج الإخبارية والأجهزة الخارجية.

#### المهام التنفيذية

- [x] **3.1 حزمة Bitfocus Companion / Stream Deck جاهزة**
  - **الملفات:** `integrations/companion/spliter-companion-profile.json`, `docs/COMPANION_STREAMDECK_GUIDE.md`
  - **المطلوب:**
    - توفير ملف أزرار جاهز (Presets) يغطي: `TAKE`, `CLEAR`, تفعيل/إخفاء `Lower-Third`، قوالب `Presets 1–7`، تبديل `Hero 1–4`، كتم/فتح صوت الضيوف `Mute 1–4`، وتحويل `Main/Backup`، مع إضاءة Tally ديناميكية للأزرار.
    - دعم **API Token** داخل إعدادات الاتصال بـ Companion.

- [x] **3.2 استيراد فقرات الأخبار والأسماء (`CSV/JSON`) ومحوّل `MOS TCP`**
  - **الملفات:** `src/domain/rundownImport.ts`, `src/domain/rundownImport.test.ts`, `bridge/mosAdapter.ts`, `bridge/mosAdapter.test.ts`, `src/components/RundownDeck.tsx`, `src/store/useStudioStore.ts`
  - **المطلوب:**
    - استيراد وتصدير قوائم الفقرات وأسماء الضيوف والعناوين (`name`, `role`, `location`, `displayMode`, `presetId`, `autoOutSeconds`) من ملفات **CSV / JSON** مع حماية ضد حقن الصيغ (`CSV formula injection`).
    - محوّل **MOS 2.8.x TCP** آمن ضد XXE (`MOS_ENABLED=1`) يدعم `<roCreate>/<roReplace>/<roStorySend>/<roDelete>/<heartbeat>` مع مراجعة بشرية (اعتماد/تجاهل) داخل `RundownDeck`.

- [x] **3.3 ساعة الاستوديو المرجعية ومؤقت `Auto-Out` من طرف الجسر**
  - **الملفات:** `src/utils/studioClock.ts`, `src/utils/studioClock.test.ts`, `src/App.tsx`, `src/panels/SettingsPanel.tsx`, `bridge/server.ts`
  - **المطلوب:**
    - عرض ساعة مرجعية اختيارية هادئة مع مساعدات قياس انحراف الوقت (`Clock Drift`).
    - تنفيذ مؤقتات `Auto-Out` لبطاقات الأسماء داخل الجسر (Server-Authoritative) لضمان إخفاء البطاقة في موعدها حتى لو تجمّدت واجهة المتصفح.

- [x] **3.4 أداة فحص ما قبل البث (Pre-Show System Check)**
  - **الملفات:** `src/domain/preShowCheck.ts`, `src/domain/preShowCheck.test.ts`, `src/components/PreShowCheckModal.tsx`, `src/panels/SettingsPanel.tsx`, `bridge/server.ts`
  - **المطلوب:**
    - فحص سريع بضغطة واحدة قبل بدء النشرة يتحقق من: المشروع، سلامة المصادر، بطاقات الأسماء، اتصال CasparCG TCP، استجابة منفذ OSC، حالة `API Token` و`RAW_AMCP`، سجل `Air-Log`، حالة `Failover`، وقفل الهواء.

#### اختبارات ومعايير قبول المرحلة 3
- [x] اختبارات وحدة لـ `rundownImport.test.ts` و`studioClock.test.ts` و`preShowCheck.test.ts`.
- [ ] اختبار فعلي مع جهاز Stream Deck / Bitfocus Companion.
- [ ] التحقق الميداني من عمل `Auto-Out` من طرف الجسر مع CasparCG حقيقي.

---

### المرحلة 4 — الاعتمادية القصوى 24/7 (Tier-1 Broadcast Hardening)

> **الهدف:** تجهيز النظام للقنوات الإخبارية الكبرى التي تعمل دون توقف وتتطلب استمرارية كاملة وتوثيقاً أمنياً.

#### المهام التنفيذية

- [x] **4.1 خادم احتياطي مزدوج (`Main / Backup CasparCG Failover`)**
  - **الملفات:** `bridge/server.ts`, `bridge/failoverController.ts`, `bridge/failoverController.test.ts`, `src/panels/OutputPanel.tsx`
  - **المطلوب:**
    - دعم إعداد خادمي CasparCG (`CASPAR_HOST:5250` و`CASPAR_BACKUP_HOST:5250`).
    - إرسال أوامر `SCENE_TAKE` و`CLEAR` لكلا الخادمين بالتوازي مع مقارنة نجاح كل أمر وكشف `Split-Brain`.
    - مسار `POST /api/v1/failover/target` للتحويل اليدوي الفوري وتضمين الحالة في `/api/v1/diagnostics`.

- [x] **4.2 توقيع رقمي لنسخة ويندوز (`Code Signing`)** — **مُلغى بطلب المالك (نسخة شخصية `.exe` بدون شهادة)**
  - **الملفات:** `.github/workflows/release-windows.yml`
  - **التحديث:** تمت إزالة خطوة Authenticode ومتغيرات الشهادة من خط بناء GitHub Actions لإنتاج نسخة `SPLITER v1.1.0 .exe` مباشرةً دون الحاجة لأي شهادة مدفوعة.

- [x] **4.3 مراقبة استقرار الذاكرة والأداء وحماية الطابور (`Backpressure`)**
  - **الملفات:** `bridge/server.ts`
  - **المطلوب:**
    - تسجيل لقطات `RSS` و`heapUsed` و`queueDepth` وعدد الاتصالات في `Air-Log` كل 5 دقائق (دون تلويث واجهة المخرج).
    - وضع حد صارم لطابور أوامر AMCP (`MAX_AMCP_QUEUE_DEPTH=256`).

- [x] **4.4 حزمة اختبار الحمل والاستعادة الحية (`scripts/soak-bench.mjs`) وقالب الـ 72 ساعة**
  - **الملفات:** `scripts/soak-bench.mjs`, `docs/SOAK_TEST_REPORT_TEMPLATE.md`
  - **النتائج المُقاسة آلياً (`npm run bench:bridge`):** `50 SCENE_TAKE` متزامن مع `20` رفعة Proxy: **`p50=1.58ms / p95=9.48ms / p99=25.19ms`**, `OSC=1`, `MOS ACK=true`, `Auto-Out بدون واجهة=true`, `reconcileMs=1003ms`, `rssDelta=+8.59MB`.

#### اختبارات ومعايير قبول المرحلة 4
- [x] نجاح جميع اختبارات `failoverController.test.ts` مع محاكاة انقطاع `Main` واكتشاف `Split-Brain`.
- [x] إصدار نسخة شخصية غير موقّعة عبر `.github/workflows/release-windows.yml` (`v1.1.0` جاهز للرفع إلى `main`).
- [ ] التحقق الفعلي من تشغيل متواصل لمدة 72 ساعة على عتاد الاستوديو.

---

## 5. مصفوفة المخاطر التشغيلية

| الخطر | الأثر | الاحتمال | إجراء التخفيف المخطط |
| :--- | :---: | :---: | :--- |
| توقف الجسر أو عدم تشغيله داخل `.exe` | حرج | مرتفع حالياً | المرحلة `1.1`: Sidecar + Watchdog تلقائي داخل Tauri |
| فقدان المشروع بسبب مسح `localStorage` | حرج | متوسط | المرحلة `1.2`: ملفات `.spliter` ذرّية + نسخ احتياطي تلقائي |
| خطأ بشري أثناء البث الحي (حذف مصدر/تغيير مقاس) | حرج | متوسط | المرحلة `1.3`: قفل وضع الهواء (`On-Air Lock`) وتأكيد مضاعف |
| توقف CasparCG وسط النشرة | حرج | منخفض–متوسط | المرحلة `2.4` (Reconciliation) + المرحلة `4.1` (Main/Backup Failover) |
| عدم تطابق الصوت البصري مع الصوت الفعلي | عالٍ | مرتفع حالياً | المرحلة `2.1`: استقبال OSC حقيقي من CasparCG |
| وصول غير مصرح به لجسر الشبكة المحلية | عالٍ | متوسط | المرحلة `1.5`: توليد `API Token` إلزامي وتقييد `RAW_AMCP` |
| حظر التحديث/التثبيت من Windows SmartScreen | متوسط | مرتفع حالياً | المرحلة `4.2`: توقيع رقمي لملف `.exe` داخل GitHub Actions |

---

## 6. متابعة التقدم (Execution Tracker)

| المرحلة | الحالة | نسبة الإنجاز | تاريخ البدء | تاريخ الاعتماد |
| :--- | :---: | :---: | :---: | :---: |
| الأساس الحالي (`v1.0.0` + واجهة MAHARIF + Tauri CI) | مكتمل | 100% | 2026-12-31 | 2026-12-31 |
| **المرحلة 1** — التأسيس التشغيلي (`Sidecar + Watchdog + .spliter + Lock + Air-Log`) | مُنفّذ برمجياً (بانتظار اختبار Windows `.exe`) | 95% | 2027-01-01 | — |
| **المرحلة 2** — الصوت والفيديو الحقيقي (`OSC + Ducking + MJPEG Proxy + Reconcile + Tally Worker`) | مُنفّذ ومُختبر آلياً (`p99=25ms`, `reconcile=1s`) | 100% (برمجياً) | 2027-01-01 | 2027-01-01 |
| **المرحلة 3** — تكامل غرفة الإخراج (`Companion + CSV/JSON + MOS TCP + Clock + Pre-Show`) | مُنفّذ ومُختبر آلياً (بانتظار Stream Deck فعلي) | 95% | 2027-01-01 | — |
| **المرحلة 4** — الاعتمادية القصوى (`Failover + Backpressure + Soak Bench` — بدون شهادة توقيع) | مُنفّذ برمجياً (الشهادة مُلغاة بطلب المالك) | 95% | 2027-01-01 | — |

---

## 7. بروتوكول العمل عند تنفيذ كل مرحلة

1. **تنفيذ مهمة واحدة أو حزمة مترابطة** دون خلط تغييرات المراحل غير المرتبطة.
2. **كتابة اختبارات وحدة آلية** لكل منطق نقي جديد (`*.test.ts` أو Rust `#[cfg(test)]`).
3. **تشغيل بوابة الجودة الموحدة:**
   ```bash
   npm run ci:check
   npm run build:desktop-server
   ```
4. **مزامنة الإصدار عند نهاية كل مرحلة:**
   ```bash
   npm run version:sync -- 1.X.0
   ```
   ثم تحديث `APP_RELEASE_NOTES` في `src/services/desktopUpdateNotes.ts`، ورفع التغييرات إلى فرع `main` ليُنتج GitHub Actions نسخة `.exe` قابلة للتجربة الميدانية.
5. **تحديث علامات `[x]` وجدول التقدم** في هذا الملف بعد اجتياز الاختبار الفعلي.
