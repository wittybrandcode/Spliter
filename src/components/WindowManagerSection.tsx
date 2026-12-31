import { useState } from 'react';
import {
  Check,
  ChevronDown,
  Copy,
  ExternalLink,
  Monitor,
  RefreshCw,
  Save,
  Trash2,
} from 'lucide-react';
import { forceLeaderResyncAll } from '../store/useStudioStore';
import {
  buildOutputUrl,
  launchOutputWindow,
  OUTPUT_WINDOW_PRESETS,
  OutputWindowPreset,
  useWindowManagerStore,
} from '../sync/windowManager';

export function WindowManagerSection() {
  const {
    windows,
    detectedScreens,
    screenApiStatus,
    displayProfiles,
    activeProfileId,
    draftAssignments,
    wsRelayStatus,
    setDraftAssignment,
    detectScreens,
    saveDisplayProfile,
    applyDisplayProfile,
    deleteDisplayProfile,
  } = useWindowManagerStore();

  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [blockedPreset, setBlockedPreset] = useState<OutputWindowPreset | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [profileName, setProfileName] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);

  const flashNotice = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2600);
  };

  const handleLaunch = (preset: OutputWindowPreset) => {
    const assignedScreenId = draftAssignments[preset.id];
    const screen = detectedScreens.find((s) => s.id === assignedScreenId) ?? null;
    const result = launchOutputWindow(preset, {
      transportMode: 'auto',
      screen,
    });
    if (result === 'blocked') {
      setBlockedPreset(preset);
      flashNotice('تم حجب النافذة المنبثقة — اضغط رابط التبويب الجديد بالأسفل أو انسخ الرابط');
    } else {
      setBlockedPreset(null);
      flashNotice(`تم فتح ${preset.shortLabel}`);
    }
  };

  const handleCopy = async (preset: OutputWindowPreset) => {
    const url = buildOutputUrl(preset, { transportMode: 'auto' });
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(preset.id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      setBlockedPreset(preset);
      flashNotice('تعذّر النسخ التلقائي — افتح الرابط مباشرة');
    }
  };

  const handleSaveProfile = () => {
    const saved = saveDisplayProfile(profileName);
    if (!saved) {
      flashNotice('اكتب اسماً واضحاً لملف توزيع الشاشات');
      return;
    }
    setProfileName('');
    flashNotice(`تم حفظ التوزيع: ${saved.name}`);
  };

  const countOnlineFor = (preset: OutputWindowPreset) =>
    windows.filter(
      (w) => w.target === preset.target && w.mode === preset.mode && w.status === 'online',
    ).length;

  const totalLive = windows.filter((w) => w.status === 'online').length;

  const syncTone =
    wsRelayStatus === 'connected'
      ? 'text-[#4ade80]'
      : wsRelayStatus === 'connecting'
        ? 'text-[#fbbf24]'
        : 'text-[#94a3b8]';

  const syncLabel =
    wsRelayStatus === 'connected'
      ? 'متصل (فوري + شبكة)'
      : wsRelayStatus === 'connecting'
        ? 'جارٍ الاتصال...'
        : 'محلي (نافذة / تبويب)';

  return (
    <div dir="rtl" className="space-y-3">
      {/* Clean Status Header */}
      <section className="p-2.5 bg-[#0a0d12] border-r-[3px] border-[#2563eb] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <Monitor size={15} className="text-[#60a5fa]" />
            <h2 className="text-[12px] font-bold text-[#f1f5f9]">النوافذ المستقلة</h2>
          </div>
          <span
            dir="ltr"
            className={`text-[11px] font-mono font-bold tabular-nums ${
              totalLive > 0 ? 'text-[#4ade80]' : 'text-[#94a3b8]'
            }`}
          >
            {totalLive} LIVE
          </span>
        </div>

        <div className="flex items-center justify-between text-[10px]">
          <span className="text-[#94a3b8]">قناة التزامن المدمجة</span>
          <span className={`font-bold ${syncTone}`}>{syncLabel}</span>
        </div>

        <button
          type="button"
          onClick={() => {
            forceLeaderResyncAll();
            flashNotice('تم تحديث جميع النوافذ المفتوحة');
          }}
          className="w-full h-8 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <RefreshCw size={13} />
          <span>تحديث جميع النوافذ</span>
        </button>

        {notice && (
          <p className="text-[11px] text-[#93c5fd] bg-[#1e3a8a]/25 px-2 py-1 leading-snug">
            {notice}
          </p>
        )}

        {blockedPreset && (
          <a
            href={buildOutputUrl(blockedPreset, { transportMode: 'auto' })}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setBlockedPreset(null)}
            className="w-full h-8 tc-key-blue text-[11px] font-bold flex items-center justify-center gap-1.5"
          >
            <ExternalLink size={13} />
            <span>افتح {blockedPreset.shortLabel} في تبويب جديد</span>
          </a>
        )}
      </section>

      {/* 4 Clean Output Cards */}
      <section className="space-y-2">
        {OUTPUT_WINDOW_PRESETS.map((preset) => {
          const onlineCount = countOnlineFor(preset);
          const isPgm = preset.target === 'pgm';
          return (
            <div
              key={preset.id}
              className={`p-2 bg-[#0a0d12] border-r-[3px] space-y-2 ${
                isPgm ? 'border-[#dc2626]' : 'border-[#16a34a]'
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-[12px] font-bold text-[#f1f5f9] leading-tight">
                    {preset.titleAr}
                  </div>
                  <div className="text-[10px] text-[#94a3b8] leading-snug mt-0.5">
                    {preset.descriptionAr}
                  </div>
                </div>
                <span
                  dir="ltr"
                  className={`shrink-0 px-1.5 py-0.5 text-[10px] font-mono font-bold ${
                    onlineCount > 0
                      ? 'bg-[#14532d]/70 text-[#4ade80]'
                      : 'bg-[#1e293b] text-[#94a3b8]'
                  }`}
                >
                  {onlineCount > 0 ? `${onlineCount} ON` : 'OFF'}
                </span>
              </div>

              {detectedScreens.length > 0 && (
                <select
                  aria-label={`تخصيص شاشة لـ ${preset.titleAr}`}
                  value={draftAssignments[preset.id] ?? ''}
                  onChange={(e) => setDraftAssignment(preset.id, e.target.value)}
                  className="w-full h-7 px-2 bg-[#07090d] border border-[#2a3140] text-[11px] text-[#e2e8f0] focus:outline-none focus:border-[#2563eb]"
                >
                  <option value="">شاشة افتراضية</option>
                  {detectedScreens.map((sc) => (
                    <option key={sc.id} value={sc.id}>
                      {sc.label} ({sc.width}×{sc.height})
                    </option>
                  ))}
                </select>
              )}

              <div className="grid grid-cols-2 gap-1.5">
                <button
                  type="button"
                  onClick={() => handleLaunch(preset)}
                  className="h-8 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  <ExternalLink size={12} />
                  <span>فتح نافذة</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleCopy(preset)}
                  className="h-8 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                >
                  {copiedId === preset.id ? (
                    <Check size={12} className="text-[#4ade80]" />
                  ) : (
                    <Copy size={12} />
                  )}
                  <span>{copiedId === preset.id ? 'تم النسخ' : 'نسخ الرابط'}</span>
                </button>
              </div>
            </div>
          );
        })}
      </section>

      {/* Collapsible Multi-Screen & Display Profiles */}
      <section className="bg-[#0a0d12]">
        <button
          type="button"
          onClick={() => setAdvancedOpen((v) => !v)}
          aria-expanded={advancedOpen}
          className="w-full h-9 px-2.5 flex items-center justify-between text-[11px] font-bold text-[#94a3b8] hover:text-white cursor-pointer"
        >
          <span>الشاشات المتعددة وملفات التوزيع</span>
          <ChevronDown
            size={14}
            className={`transition-transform ${advancedOpen ? 'rotate-180' : ''}`}
          />
        </button>

        {advancedOpen && (
          <div className="px-2.5 pb-2.5 space-y-2 border-t border-[#1e2533] pt-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-[#94a3b8]">توزيع النوافذ على شاشات الجهاز</span>
              <button
                type="button"
                onClick={() => detectScreens()}
                className="h-7 px-2 tc-key-off text-[10px] font-bold cursor-pointer"
              >
                كشف الشاشات
              </button>
            </div>

            {screenApiStatus === 'unsupported' && (
              <p className="text-[10px] text-[#94a3b8]">
                المتصفح لا يدعم كشف تعدد الشاشات — اسحب النافذة إلى شاشتك الثانية.
              </p>
            )}
            {screenApiStatus === 'denied' && (
              <p className="text-[10px] text-[#fbbf24]">
                تم رفض صلاحية كشف الشاشات من المتصفح.
              </p>
            )}
            {detectedScreens.length > 0 && (
              <div className="space-y-1">
                {detectedScreens.map((sc) => (
                  <div
                    key={sc.id}
                    className="flex items-center justify-between text-[10px] font-mono text-[#cbd5e1] bg-[#111827] px-2 py-1"
                  >
                    <span className="truncate">{sc.label}</span>
                    <span>
                      {sc.width}×{sc.height}
                    </span>
                  </div>
                ))}
              </div>
            )}

            <div className="flex gap-1.5">
              <input
                type="text"
                value={profileName}
                onChange={(e) => setProfileName(e.target.value)}
                placeholder="اسم ملف التوزيع (مثلاً: استوديو A)"
                className="flex-1 min-w-0 h-8 px-2 bg-[#07090d] border border-[#2a3140] text-[11px] text-[#eef1f5] focus:outline-none focus:border-[#2563eb]"
              />
              <button
                type="button"
                onClick={handleSaveProfile}
                aria-label="حفظ ملف التوزيع"
                className="w-8 h-8 tc-key-blue flex items-center justify-center shrink-0 cursor-pointer"
              >
                <Save size={14} />
              </button>
            </div>

            {displayProfiles.length > 0 && (
              <div className="space-y-1">
                {displayProfiles.map((p) => (
                  <div
                    key={p.id}
                    className={`flex items-center gap-1.5 px-2 py-1 text-[11px] ${
                      activeProfileId === p.id
                        ? 'bg-[#1d4ed8]/30 border border-[#3b82f6]/50 text-white'
                        : 'bg-[#111827] text-[#cbd5e1]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => applyDisplayProfile(p.id)}
                      className="flex-1 text-right truncate font-bold cursor-pointer"
                    >
                      {p.name}
                    </button>
                    <button
                      type="button"
                      onClick={() => deleteDisplayProfile(p.id)}
                      aria-label={`حذف ${p.name}`}
                      className="p-0.5 text-[#94a3b8] hover:text-[#f87171] cursor-pointer"
                    >
                      <Trash2 size={12} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </section>
    </div>
  );
}
