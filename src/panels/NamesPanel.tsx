import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUpToLine,
  BookmarkPlus,
  Captions,
  Clock,
  Eye,
  EyeOff,
  Layers,
  MapPin,
  Mic,
  Newspaper,
  Palette,
  Play,
  Radio,
  RotateCcw,
  Rows2,
  Columns2,
  Trash2,
  Unlink,
  User,
} from 'lucide-react';
import { getActiveHostIds, useStudioStore } from '../store/useStudioStore';
import { DISCOVERED_NDI_MOCK } from '../data/defaultStudio';
import {
  ClockFormat,
  NameplateAnchor,
  NameplateAnimation,
  NameplateDisplayMode,
  NameplateInfoLayout,
  NameplateSettings,
  NameplateTheme,
  PipCorner,
  TickerSpeed,
} from '../types';
import { nameplatesEqual } from '../utils/equality';
import {
  DEFAULT_LT_COLORS,
  getUniformDisplayMode,
  resolveEffectiveDisplayMode,
} from '../utils/nameplateRenderer';
import {
  resolveAudioMeterLevel,
  resolveSlotAutoOutSeconds,
} from '../utils/broadcastHelpers';
import { resolveSlotTag } from '../utils/sourceTags';
import { NameplateGraphic } from '../components/NameplateGraphic';
import { SmartNumberInput } from '../components/SmartNumberInput';

type LtTab = 'live' | 'style' | 'bugs';

const SUB_TABS: { id: LtTab; label: string; Icon: typeof Radio }[] = [
  { id: 'live', label: 'المصادر والنصوص', Icon: Radio },
  { id: 'style', label: 'الشكل والألوان', Icon: Palette },
  { id: 'bugs', label: 'الشريط والشعارات', Icon: Newspaper },
];

const DISPLAY_MODES: {
  id: NameplateDisplayMode;
  label: string;
  shortLabel: string;
  code: string;
  title: string;
  Icon: typeof Layers;
}[] = [
  {
    id: 'both',
    label: 'الكل معاً',
    shortLabel: 'الكل',
    code: '01 + 02',
    title: 'عرض مباشر + المكان + الاسم + السطر الوصفي في آنٍ واحد',
    Icon: Layers,
  },
  {
    id: 'badge-only',
    label: 'مباشر + مكان',
    shortLabel: 'مباشر',
    code: '01 ONLY',
    title: 'عرض عبارة مباشر + المكان فقط بدون الاسم والوصف',
    Icon: Radio,
  },
  {
    id: 'identity-only',
    label: 'اسم + وصف',
    shortLabel: 'اسم',
    code: '02 ONLY',
    title: 'عرض اسم المصدر + السطر الوصفي فقط بدون مباشر والمكان',
    Icon: User,
  },
  {
    id: 'voice-statement',
    label: 'تصريح صوتي',
    shortLabel: 'صوت',
    code: 'VOICE',
    title: 'اسم + وصف مع أيقونة وخطوط صوتية (ربط مصدر صوت فقط فوق فيديو)',
    Icon: Mic,
  },
];

const THEMES: {
  id: NameplateTheme;
  name: string;
  desc: string;
  apply: Partial<NameplateSettings>;
}[] = [
  {
    id: 'news',
    name: 'إخباري قياسي',
    desc: 'أحمر/أبيض + أبيض/أسود/أبيض',
    apply: {
      theme: 'news',
      cornerRadius: 0,
      ...DEFAULT_LT_COLORS,
    },
  },
  {
    id: 'dark',
    name: 'تحليل داكن',
    desc: 'حاويات داكنة + خط مميز',
    apply: {
      theme: 'dark',
      cornerRadius: 0,
      liveBgColor: '#dc2626',
      liveTextColor: '#ffffff',
      locationBgColor: '#f8fafc',
      locationTextColor: '#0f172a',
      nameBgColor: '#0f172a',
      nameTextColor: '#f8fafc',
      infoBgColor: '#2563eb',
      infoTextColor: '#ffffff',
    },
  },
  {
    id: 'glass',
    name: 'زجاجي حديث',
    desc: 'شفافية ضبابية + حواف ناعمة',
    apply: {
      theme: 'glass',
      cornerRadius: 8,
      liveBgColor: '#dc2626',
      liveTextColor: '#ffffff',
      locationBgColor: '#f1f5f9',
      locationTextColor: '#0f172a',
      nameBgColor: '#0f172a',
      nameTextColor: '#ffffff',
      infoBgColor: '#0284c7',
      infoTextColor: '#ffffff',
    },
  },
  {
    id: 'ribbon',
    name: 'شريط عريض',
    desc: 'يمتد بعرض النافذة على سطر واحد',
    apply: {
      theme: 'ribbon',
      infoLayout: 'inline',
      cornerRadius: 0,
    },
  },
  {
    id: 'minimal',
    name: 'نص نظيف',
    desc: 'شفاف بدون خلفية مع خط جانبي',
    apply: {
      theme: 'minimal',
      cornerRadius: 0,
      nameTextColor: '#ffffff',
      infoTextColor: '#e2e8f0',
    },
  },
];

const ANCHORS: { id: NameplateAnchor; label: string }[] = [
  { id: 'top-left', label: 'أعلى يسار' },
  { id: 'top-right', label: 'أعلى يمين' },
  { id: 'bottom-left', label: 'أسفل يسار' },
  { id: 'bottom-center', label: 'أسفل وسط' },
  { id: 'bottom-right', label: 'أسفل يمين' },
];

const ANIMATIONS: { id: NameplateAnimation; name: string }[] = [
  { id: 'slide', name: 'انزلاق' },
  { id: 'rise', name: 'صعود' },
  { id: 'wipe', name: 'كشف' },
  { id: 'fade', name: 'تلاشي' },
];

const BUG_CORNERS: { id: PipCorner; cx: number; cy: number; title: string }[] = [
  { id: 'top-left', cx: 5, cy: 5, title: 'أعلى اليسار' },
  { id: 'top-right', cx: 23, cy: 5, title: 'أعلى اليمين' },
  { id: 'bottom-left', cx: 5, cy: 13, title: 'أسفل اليسار' },
  { id: 'bottom-right', cx: 23, cy: 13, title: 'أسفل اليمين' },
];

const RADIUS_PRESETS = [
  { value: 0, label: 'حاد' },
  { value: 6, label: 'ناعم' },
  { value: 12, label: 'مستدير' },
];

const AUTO_OUT_PRESETS = [0, 5, 8, 12];

export function hasPendingNamesChanges(
  preview: {
    nameplate: NameplateSettings;
    slots: {
      id: number;
      name: string;
      role: string;
      displayMode?: NameplateDisplayMode;
      showLowerThird: boolean;
      showLive?: boolean;
      liveText?: string;
      showLocation?: boolean;
      locationText?: string;
      audioOnlySource?: string;
      autoOutSeconds?: number;
    }[];
  },
  program: {
    nameplate: NameplateSettings;
    slots: {
      id: number;
      name: string;
      role: string;
      displayMode?: NameplateDisplayMode;
      showLowerThird: boolean;
      showLive?: boolean;
      liveText?: string;
      showLocation?: boolean;
      locationText?: string;
      audioOnlySource?: string;
      autoOutSeconds?: number;
    }[];
  },
): boolean {
  if (!nameplatesEqual(preview.nameplate, program.nameplate)) return true;
  const pgmById = new Map(program.slots.map((s) => [s.id, s]));
  return preview.slots.some((sl) => {
    const p = pgmById.get(sl.id);
    if (!p) return false;
    const pMode = p.displayMode ?? program.nameplate.displayMode ?? 'both';
    const slMode = sl.displayMode ?? preview.nameplate.displayMode ?? 'both';
    return (
      p.name !== sl.name ||
      p.role !== sl.role ||
      p.displayMode !== sl.displayMode ||
      pMode !== slMode ||
      p.showLowerThird !== sl.showLowerThird ||
      (p.showLive ?? true) !== (sl.showLive ?? true) ||
      (p.liveText ?? 'مباشر') !== (sl.liveText ?? 'مباشر') ||
      Boolean(p.showLocation) !== Boolean(sl.showLocation) ||
      (p.locationText ?? '') !== (sl.locationText ?? '') ||
      (p.audioOnlySource ?? '') !== (sl.audioOnlySource ?? '') ||
      p.autoOutSeconds !== sl.autoOutSeconds
    );
  });
}

function CornerPicker({
  value,
  onChange,
}: {
  value: PipCorner;
  onChange: (c: PipCorner) => void;
}) {
  return (
    <div dir="ltr" className="grid grid-cols-2 gap-0.5 shrink-0">
      {BUG_CORNERS.map((c) => {
        const active = value === c.id;
        return (
          <button
            key={c.id}
            type="button"
            onClick={() => onChange(c.id)}
            title={c.title}
            className={`w-7 h-6 flex items-center justify-center cursor-pointer ${
              active ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <svg viewBox="0 0 36 22" className="w-4 h-3">
              <rect x="1" y="1" width="34" height="20" fill="none" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
              <rect x={c.cx} y={c.cy} width="8" height="4.5" fill="currentColor" />
            </svg>
          </button>
        );
      })}
    </div>
  );
}

function BoxColorRow({
  label,
  sample,
  bg,
  text,
  onChangeBg,
  onChangeText,
}: {
  label: string;
  sample: string;
  bg: string;
  text: string;
  onChangeBg: (hex: string) => void;
  onChangeText: (hex: string) => void;
}) {
  return (
    <div className="p-1.5 bg-[#0c111a] flex items-center justify-between gap-2">
      <div className="flex items-center gap-2 min-w-0">
        <span
          style={{ backgroundColor: bg, color: text }}
          className="px-2 py-0.5 text-[10px] font-bold shrink-0 leading-tight"
        >
          {sample}
        </span>
        <span className="text-[10px] text-[#94a3b8] truncate">{label}</span>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <label className="flex items-center gap-1 text-[9px] text-[#64748b] cursor-pointer">
          <span>حاوية</span>
          <input
            type="color"
            aria-label={`لون حاوية ${label}`}
            value={bg}
            onChange={(e) => onChangeBg(e.target.value)}
            className="w-6 h-5 bg-transparent cursor-pointer border-0 p-0"
          />
        </label>
        <label className="flex items-center gap-1 text-[9px] text-[#64748b] cursor-pointer">
          <span>نص</span>
          <input
            type="color"
            aria-label={`لون نص ${label}`}
            value={text}
            onChange={(e) => onChangeText(e.target.value)}
            className="w-6 h-5 bg-transparent cursor-pointer border-0 p-0"
          />
        </label>
      </div>
    </div>
  );
}

function MiniAudioBars({ level }: { level: number }) {
  const norm = Math.max(0, Math.min(1, level / 90));
  const weights = [0.55, 1, 0.78, 0.92];
  return (
    <span aria-hidden="true" dir="ltr" className="inline-flex items-end gap-[1.5px] h-3 shrink-0">
      {weights.map((w, i) => {
        const h = level > 3 ? Math.max(20, Math.round(norm * w * 100)) : 16;
        return (
          <span
            key={i}
            style={{ height: `${h}%` }}
            className={`w-[2px] transition-all duration-100 ${
              level > 75
                ? 'bg-[#f87171]'
                : level > 4
                  ? 'bg-[#38bdf8]'
                  : 'bg-[#334155]'
            }`}
          />
        );
      })}
    </span>
  );
}

export function NamesPanel({ embeddedInModal = false }: { embeddedInModal?: boolean } = {}) {
  const {
    program,
    preview,
    nameplatePresets,
    voicePresets,
    namesTriggerId,
    updateNameplate,
    applyDisplayModeToAll,
    saveNameplatePreset,
    applyNameplatePreset,
    deleteNameplatePreset,
    saveVoicePreset,
    deleteVoicePreset,
    applyVoicePresetToSlot,
    updateSlot,
    toggleSlotLowerThird,
    directPushNamesToProgram,
    discoveredSources,
    audioLevels,
    audioSourceLevels,
    setAudioSourceTestLevel,
  } = useStudioStore();

  const [tab, setTab] = useState<LtTab>('live');
  const [previewKey, setPreviewKey] = useState(1);
  const [presetNameDraft, setPresetNameDraft] = useState('');
  const [editingSlotId, setEditingSlotId] = useState<number | null>(1);
  const [focusAudioSlotId, setFocusAudioSlotId] = useState<number | null>(null);
  const [pgmRemainingBySlot, setPgmRemainingBySlot] = useState<Record<number, number>>({});
  const audioSectionRefs = useRef<Record<number, HTMLDivElement | null>>({});
  const audioInputRefs = useRef<Record<number, HTMLSelectElement | null>>({});

  useEffect(() => {
    if (focusAudioSlotId == null || editingSlotId !== focusAudioSlotId) return;
    const raf = requestAnimationFrame(() => {
      const section = audioSectionRefs.current[focusAudioSlotId];
      section?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
      audioInputRefs.current[focusAudioSlotId]?.focus({ preventScroll: true });
      setFocusAudioSlotId(null);
    });
    return () => cancelAnimationFrame(raf);
  }, [focusAudioSlotId, editingSlotId]);

  // Lightweight live countdown mirror for slots running Auto-Out on PGM
  const pgmAutoOutSig = useMemo(
    () =>
      program.slots
        .map((sl) => `${sl.id}:${resolveSlotAutoOutSeconds(sl, program.nameplate)}:${sl.enabled ? 1 : 0}`)
        .join('|'),
    [program.slots, program.nameplate],
  );
  useEffect(() => {
    if (!program.nameplate.showAll) {
      setPgmRemainingBySlot({});
      return;
    }
    const deadlines: Record<number, number> = {};
    const now = Date.now();
    program.slots.forEach((sl) => {
      if (!sl.enabled) return;
      const secs = resolveSlotAutoOutSeconds(sl, program.nameplate);
      if (secs > 0) deadlines[sl.id] = now + secs * 1000;
    });
    if (Object.keys(deadlines).length === 0) {
      setPgmRemainingBySlot({});
      return;
    }
    const tick = () => {
      const cur = Date.now();
      const next: Record<number, number> = {};
      let anyLeft = false;
      Object.entries(deadlines).forEach(([idStr, endAt]) => {
        const rem = Math.max(0, Math.ceil((endAt - cur) / 1000));
        if (rem > 0) {
          next[Number(idStr)] = rem;
          anyLeft = true;
        }
      });
      setPgmRemainingBySlot(next);
      return anyLeft;
    };
    tick();
    const interval = window.setInterval(() => {
      if (!tick()) window.clearInterval(interval);
    }, 500);
    return () => window.clearInterval(interval);
  }, [namesTriggerId, program.nameplate.showAll, pgmAutoOutSig]);

  const availableAudioSources = useMemo(
    () => Array.from(new Set([...discoveredSources, ...DISCOVERED_NDI_MOCK])),
    [discoveredSources],
  );

  const { nameplate } = preview;
  const activeHostIds = useMemo(() => getActiveHostIds(preview), [preview]);
  const pgmNamesOn = program.nameplate.showAll;
  const namesPending = useMemo(
    () => hasPendingNamesChanges(preview, program),
    [preview, program],
  );
  const uniformMode = useMemo(
    () => getUniformDisplayMode(preview.slots, nameplate),
    [preview.slots, nameplate],
  );

  const sampleSlot =
    preview.slots.find((s) => s.id === editingSlotId) ??
    preview.slots.find((s) => s.enabled && s.showLowerThird && s.name.trim()) ??
    preview.slots.find((s) => s.name.trim()) ??
    preview.slots[0];
  const sampleEffectiveMode = sampleSlot
    ? resolveEffectiveDisplayMode(sampleSlot, nameplate)
    : (nameplate.displayMode ?? 'both');
  const sampleModeBadge =
    sampleEffectiveMode === 'voice-statement'
      ? 'VOICE'
      : sampleEffectiveMode === 'badge-only'
        ? 'BADGE'
        : sampleEffectiveMode === 'identity-only'
          ? 'ID'
          : nameplate.infoLayout === 'inline'
            ? 'INLINE'
            : 'STACKED';

  const handleSavePreset = () => {
    const clean = presetNameDraft.trim();
    if (!clean) return;
    saveNameplatePreset(clean);
    setPresetNameDraft('');
  };

  const handleResetColors = () => {
    updateNameplate({
      ...DEFAULT_LT_COLORS,
      accentColor: '#dc2626',
    });
    setPreviewKey((k) => k + 1);
  };

  const previewAlignCls =
    nameplate.theme === 'ribbon'
      ? 'justify-stretch'
      : nameplate.anchor === 'bottom-center'
        ? 'justify-center'
        : nameplate.anchor.endsWith('left')
          ? 'justify-start'
          : 'justify-end';

  return (
    <div dir="rtl" className="space-y-3">
      {!embeddedInModal && (
        <>
          {/* Master On-Air Control Header */}
          <section className="flex items-center justify-between gap-1.5 flex-wrap">
            <div className="flex items-center gap-1">
              <button
                onClick={() => updateNameplate({ showAll: !nameplate.showAll })}
                title="تشغيل/إيقاف البطاقات في المعاينة (PVW)"
                className={`h-9 px-2.5 text-[11px] font-mono font-bold flex items-center gap-1.5 cursor-pointer ${
                  nameplate.showAll ? 'tc-key-green' : 'tc-key-off'
                }`}
              >
                <Captions size={16} strokeWidth={2.2} />
                <span>{nameplate.showAll ? 'ON' : 'OFF'}</span>
              </button>

              <button
                onClick={directPushNamesToProgram}
                disabled={!namesPending}
                title={
                  namesPending
                    ? 'دفع التصميم والنصوص (مباشر/المكان/الاسم) إلى الهواء (PGM)'
                    : 'البطاقات مطابقة للهواء'
                }
                aria-label="Push PVW lower-third state to PGM"
                className={`h-9 px-2.5 text-[11px] font-mono font-bold flex items-center gap-1 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer ${
                  namesPending ? 'tc-key-orange' : 'tc-key-off'
                }`}
              >
                <ArrowUpToLine size={15} strokeWidth={2.3} />
                <span>TAKE</span>
              </button>

              <span
                title={pgmNamesOn ? 'البطاقات ظاهرة الآن على الهواء (PGM)' : 'البطاقات مخفية على الهواء (PGM)'}
                className={`h-9 px-2 text-[10px] font-mono font-bold flex items-center ${
                  pgmNamesOn ? 'bg-[#dc2626] text-white' : 'bg-[#090b0f] text-[#5e6879]'
                }`}
              >
                PGM
              </span>
            </div>

            <button
              onClick={() => setPreviewKey((k) => k + 1)}
              title="تجربة حركة الدخول داخل المعاينة فقط (لا يؤثر على الهواء)"
              className="h-9 px-2.5 tc-key-off flex items-center gap-1 text-[11px] font-bold cursor-pointer"
            >
              <Play size={13} />
              <span>تجربة</span>
            </button>
          </section>

          {/* True WYSIWYG Mini Preview */}
          <div
            onClick={() => setPreviewKey((k) => k + 1)}
            title="انقر لإعادة تشغيل حركة الدخول داخل المعاينة"
            className="relative w-full h-[108px] bg-[#070b12] overflow-hidden cursor-pointer px-3 py-2 flex flex-col justify-end"
            style={{
              backgroundImage:
                'linear-gradient(to right, rgba(148,163,184,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.06) 1px, transparent 1px)',
              backgroundSize: '18px 18px',
              boxShadow: 'inset 0 0 0 1px #1e2636',
            }}
          >
            <div dir="ltr" className={`w-full flex items-end ${previewAlignCls}`}>
              {sampleSlot && (
                <NameplateGraphic
                  name={sampleSlot.name}
                  role={sampleSlot.role}
                  displayMode={sampleSlot.displayMode}
                  showLowerThird={sampleSlot.showLowerThird}
                  showLive={sampleSlot.showLive}
                  liveText={sampleSlot.liveText}
                  showLocation={sampleSlot.showLocation}
                  locationText={sampleSlot.locationText}
                  audioOnlySource={sampleSlot.audioOnlySource}
                  audioLevel={resolveAudioMeterLevel(sampleSlot, audioLevels, audioSourceLevels)}
                  slotTag={resolveSlotTag(sampleSlot, activeHostIds)}
                  nameplate={nameplate}
                  scaleFactor={0.56}
                  animKey={previewKey}
                />
              )}
            </div>
            <span
              dir="ltr"
              className="absolute top-1 left-1.5 px-1 py-0.5 bg-[#070a10]/85 text-[8px] font-mono font-bold text-[#64748b] pointer-events-none"
            >
              PVW · {sampleModeBadge} · #{sampleSlot?.id ?? 1}
            </span>
          </div>
        </>
      )}

      {/* Apply Display Mode to All Bar (shows unified mode or 'مخصص (متنوع)' when sources differ) */}
      <section className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[10px] font-bold text-[#94a3b8]">
            تطبيق النوع على الكل
          </h3>
          {uniformMode === 'mixed' ? (
            <span
              data-testid="uniform-mode-status"
              className="text-[9px] font-bold text-[#fbbf24] shrink-0"
            >
              مخصص (متنوع)
            </span>
          ) : (
            <span
              dir="ltr"
              data-testid="uniform-mode-status"
              className="text-[9px] font-mono font-bold text-[#64748b] uppercase shrink-0"
            >
              {DISPLAY_MODES.find((m) => m.id === uniformMode)?.code ?? '01 + 02'}
            </span>
          )}
        </div>
        <div
          role="group"
          aria-label="تطبيق أسلوب العرض على جميع المصادر"
          className="grid grid-cols-2 gap-0.5 bg-[#070a0f] p-0.5"
        >
          {DISPLAY_MODES.map(({ id, label, title, Icon }) => {
            const active = uniformMode === id;
            return (
              <button
                key={id}
                type="button"
                aria-pressed={active}
                data-testid={`apply-all-mode-${id}`}
                title={`تطبيق "${label}" على جميع المصادر — ${title}`}
                onClick={() => {
                  applyDisplayModeToAll(id);
                  setPreviewKey((k) => k + 1);
                }}
                className={`h-8 px-1.5 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  active
                    ? id === 'badge-only' || id === 'voice-statement'
                      ? 'tc-key-red'
                      : 'tc-key-blue'
                    : 'text-[#8b95a7] hover:bg-[#141a24] hover:text-[#e2e8f0]'
                }`}
              >
                <Icon size={11} strokeWidth={2.3} className="shrink-0" />
                <span className="truncate">{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Clean 3-Tab Studio Navigation */}
      <div className="grid grid-cols-3 gap-0.5 bg-[#070a0f] p-0.5">
        {SUB_TABS.map(({ id, label, Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              onClick={() => setTab(id)}
              className={`h-11 flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                active ? 'tc-key-blue' : 'text-[#8b95a7] hover:bg-[#141a24] hover:text-[#e2e8f0]'
              }`}
            >
              <Icon size={14} strokeWidth={2.2} />
              <span className="text-[10px] font-bold leading-none">{label}</span>
            </button>
          );
        })}
      </div>

      {/* TAB 1: PER-WINDOW SOURCES (OPTION 01 & OPTION 02 TEXT + INDIVIDUAL TOGGLES) */}
      {tab === 'live' && (
        <div className="space-y-3">
          <section className="space-y-1.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                التحكم الفردي لكل نافذة
              </h3>
              <span className="text-[9px] text-[#64748b]">اضغط المصدر لتعديل النصوص</span>
            </div>

            <div className="space-y-1.5 max-h-[420px] overflow-y-auto custom-scroll pl-0.5">
              {preview.slots.map((sl) => {
                const isEditing = editingSlotId === sl.id;
                const slotTag = resolveSlotTag(sl, activeHostIds);
                const effectiveMode = resolveEffectiveDisplayMode(sl, nameplate);
                const allowBadge = effectiveMode === 'both' || effectiveMode === 'badge-only';
                const allowIdentity = effectiveMode !== 'badge-only';
                const isVoiceMode = effectiveMode === 'voice-statement';
                const liveOn = sl.showLive ?? true;
                const locOn = Boolean(sl.showLocation);
                const audioOnlySrc = (sl.audioOnlySource ?? '').trim();
                const voiceMissingAudio = isVoiceMode && !audioOnlySrc;
                const pgmSlot = program.slots.find((p) => p.id === sl.id);
                const pgmMode = pgmSlot
                  ? (pgmSlot.displayMode ?? program.nameplate.displayMode ?? 'both')
                  : effectiveMode;
                const slotMeterLevel = resolveAudioMeterLevel(sl, audioLevels, audioSourceLevels);
                const slotAutoOutEff = resolveSlotAutoOutSeconds(sl, nameplate);
                const pgmRemSecs = pgmRemainingBySlot[sl.id];
                const isSlotDirty =
                  pgmSlot &&
                  (pgmSlot.name !== sl.name ||
                    pgmSlot.role !== sl.role ||
                    pgmSlot.displayMode !== sl.displayMode ||
                    pgmMode !== effectiveMode ||
                    pgmSlot.showLowerThird !== sl.showLowerThird ||
                    (pgmSlot.showLive ?? true) !== liveOn ||
                    (pgmSlot.liveText ?? 'مباشر') !== (sl.liveText ?? 'مباشر') ||
                    Boolean(pgmSlot.showLocation) !== locOn ||
                    (pgmSlot.locationText ?? '') !== (sl.locationText ?? '') ||
                    (pgmSlot.audioOnlySource ?? '') !== audioOnlySrc ||
                    pgmSlot.autoOutSeconds !== sl.autoOutSeconds);

                return (
                  <div
                    key={sl.id}
                    data-testid={`slot-lt-row-${sl.id}`}
                    className={`p-1.5 space-y-1.5 ${
                      sl.enabled ? 'bg-[#121926]' : 'bg-[#0b0f17] opacity-75'
                    }`}
                  >
                    {/* Line 1: Contextual toggles + slot identity */}
                    <div className="flex items-center gap-1">
                      {/* Identity toggle (both, identity-only, voice-statement) */}
                      {allowIdentity && (
                        <button
                          type="button"
                          onClick={() => toggleSlotLowerThird(sl.id)}
                          title={sl.showLowerThird ? 'إخفاء الاسم والمعلومة' : 'إظهار الاسم والمعلومة'}
                          aria-label={`إظهار أو إخفاء الاسم للمصدر ${sl.id}`}
                          className={`w-7 h-7 flex items-center justify-center shrink-0 cursor-pointer ${
                            sl.showLowerThird ? 'tc-key-blue' : 'tc-key-off'
                          }`}
                        >
                          {sl.showLowerThird ? <Eye size={12} /> : <EyeOff size={12} />}
                        </button>
                      )}

                      {/* Live & Location toggles (both, badge-only) */}
                      {allowBadge && (
                        <>
                          <button
                            type="button"
                            onClick={() => updateSlot(sl.id, { showLive: !liveOn })}
                            title={liveOn ? 'إخفاء عبارة مباشر لهذه النافذة' : 'إظهار عبارة مباشر لهذه النافذة'}
                            aria-label={`تبديل مباشر للمصدر ${sl.id}`}
                            className={`h-7 px-1.5 text-[9px] font-bold shrink-0 cursor-pointer ${
                              liveOn ? 'tc-key-red' : 'tc-key-off'
                            }`}
                          >
                            مباشر
                          </button>
                          <button
                            type="button"
                            onClick={() => updateSlot(sl.id, { showLocation: !locOn })}
                            title={locOn ? 'إخفاء المكان لهذه النافذة' : 'إظهار المكان لهذه النافذة'}
                            aria-label={`تبديل المكان للمصدر ${sl.id}`}
                            className={`w-7 h-7 flex items-center justify-center shrink-0 cursor-pointer ${
                              locOn ? 'bg-[#f8fafc] text-[#090d14]' : 'tc-key-off'
                            }`}
                          >
                            <MapPin size={12} />
                          </button>
                        </>
                      )}

                      {/* Audio Link Indicator (voice-statement only) */}
                      {isVoiceMode && (
                        <button
                          type="button"
                          onClick={() => {
                            setEditingSlotId(sl.id);
                            setFocusAudioSlotId(sl.id);
                          }}
                          title={
                            audioOnlySrc
                              ? `مصدر الصوت المرتبط: ${audioOnlySrc} (اضغط للتعديل)`
                              : 'لم يتم ربط مصدر صوت فقط — اضغط لفتح حقل الربط'
                          }
                          aria-label={`حالة ربط الصوت للمصدر ${sl.id}`}
                          className={`h-7 px-1.5 text-[9px] font-bold flex items-center gap-0.5 shrink-0 cursor-pointer ${
                            audioOnlySrc
                              ? 'bg-[#0c4a6e] text-[#7dd3fc] hover:bg-[#075985]'
                              : 'bg-[#451a03] text-[#fbbf24] hover:bg-[#78350f]'
                          }`}
                        >
                          {audioOnlySrc ? (
                            <>
                              <Mic size={10} />
                              <span className="font-mono">AUD</span>
                              <MiniAudioBars level={slotMeterLevel} />
                            </>
                          ) : (
                            <>
                              <AlertTriangle size={10} />
                              <span>بلا صوت</span>
                            </>
                          )}
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setEditingSlotId(isEditing ? null : sl.id)}
                        className="flex-1 min-w-0 text-right cursor-pointer pr-1"
                      >
                        <div className="flex items-center gap-1">
                          <span
                            dir="ltr"
                            className={`text-[9px] font-mono font-bold px-1 shrink-0 ${
                              slotTag === 'host'
                                ? 'bg-[#eab308] text-[#07090d]'
                                : 'bg-[#1f293b] text-[#cbd5e1]'
                            }`}
                          >
                            #{sl.id}
                          </span>
                          <span className="text-[11px] font-bold text-[#e2e8f0] truncate">
                            {sl.name || 'بدون اسم'}
                          </span>
                          {!isVoiceMode && audioOnlySrc && (
                            <span
                              title={`صوت مرتبط فوق الفيديو: ${audioOnlySrc}`}
                              className="px-1 bg-[#0c4a6e] text-[#7dd3fc] text-[8px] font-mono font-bold flex items-center gap-0.5 shrink-0"
                            >
                              <Mic size={8} />
                              <span>AUD</span>
                            </span>
                          )}
                          {pgmRemSecs != null && pgmRemSecs > 0 ? (
                            <span
                              dir="ltr"
                              data-testid={`slot-${sl.id}-countdown`}
                              title="الوقت المتبقي قبل الإخفاء التلقائي على PGM"
                              className="px-1 bg-[#1e3a5f] text-[#93c5fd] text-[8px] font-mono font-bold tabular-nums shrink-0"
                            >
                              {pgmRemSecs}s
                            </span>
                          ) : (
                            slotAutoOutEff > 0 && (
                              <span
                                dir="ltr"
                                title="مدة الإخفاء التلقائي لهذه البطاقة"
                                className="text-[8px] font-mono text-[#64748b] tabular-nums shrink-0"
                              >
                                {slotAutoOutEff}s
                              </span>
                            )
                          )}
                          {isSlotDirty && (
                            <span
                              title="معدّل بانتظار TAKE"
                              className="w-1.5 h-1.5 bg-[#f59e0b] shrink-0"
                            />
                          )}
                        </div>
                        <div className="text-[9px] text-[#94a3b8] truncate">
                          {isVoiceMode && audioOnlySrc
                            ? `صوت: ${audioOnlySrc} · ${sl.role || '—'}`
                            : allowBadge && locOn && sl.locationText?.trim()
                              ? `${sl.locationText} · ${sl.role || '—'}`
                              : sl.role || 'انقر لتعديل البيانات'}
                        </div>
                      </button>
                    </div>

                    {/* Line 2: Compact 4-icon quick Lower-Third mode selector for this source */}
                    <div
                      role="group"
                      aria-label={`نوع البطاقة للمصدر ${sl.id}`}
                      className="grid grid-cols-4 gap-0.5 bg-[#070a0f] p-0.5"
                    >
                      {DISPLAY_MODES.map(({ id, label, shortLabel, title, Icon }) => {
                        const active = effectiveMode === id;
                        return (
                          <button
                            key={id}
                            type="button"
                            aria-pressed={active}
                            aria-label={`${label} للمصدر ${sl.id}`}
                            data-testid={`slot-${sl.id}-mode-${id}`}
                            title={`${label} — ${title}`}
                            onClick={() => {
                              updateSlot(sl.id, { displayMode: id });
                              setEditingSlotId(sl.id);
                              setPreviewKey((k) => k + 1);
                              if (id === 'voice-statement' && !audioOnlySrc) {
                                setFocusAudioSlotId(sl.id);
                              }
                            }}
                            className={`h-6 px-1 text-[9px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                              active
                                ? id === 'badge-only' || id === 'voice-statement'
                                  ? 'tc-key-red'
                                  : 'tc-key-blue'
                                : 'text-[#8b95a7] hover:bg-[#141a24] hover:text-[#e2e8f0]'
                            }`}
                          >
                            <Icon size={10} strokeWidth={2.3} className="shrink-0" />
                            <span className="truncate">{shortLabel}</span>
                          </button>
                        );
                      })}
                    </div>

                    {isEditing && (
                      <div className="space-y-2 pt-1.5 border-t border-[#1e2838]">
                        {/* Option 01 Editor */}
                        <div className={`space-y-1 ${allowBadge ? '' : 'opacity-50'}`}>
                          <div className="flex items-center justify-between">
                            <span className="text-[9px] font-mono font-bold text-[#f87171]">
                              01 · مباشر + المكان (نفس السطر ملتصق)
                            </span>
                            {!allowBadge && (
                              <span className="text-[8px] text-[#64748b]">غير ظاهر بهذا النمط</span>
                            )}
                          </div>
                          <div className="grid grid-cols-2 gap-1">
                            <input
                              type="text"
                              dir="auto"
                              value={sl.liveText ?? 'مباشر'}
                              onChange={(e) => updateSlot(sl.id, { liveText: e.target.value })}
                              placeholder="عبارة مباشر"
                              aria-label={`عبارة مباشر للمصدر ${sl.id}`}
                              className={`w-full h-8 px-2 bg-[#070a0f] text-[11px] font-bold focus:outline-none focus:bg-[#101827] ${
                                liveOn ? 'text-[#fca5a5]' : 'text-[#64748b]'
                              }`}
                            />
                            <input
                              type="text"
                              dir="auto"
                              value={sl.locationText ?? ''}
                              onChange={(e) =>
                                updateSlot(sl.id, {
                                  locationText: e.target.value,
                                  ...(e.target.value.trim() && !locOn ? { showLocation: true } : {}),
                                })
                              }
                              placeholder="المكان (مثال: الرياض)"
                              aria-label={`المكان للمصدر ${sl.id}`}
                              className={`w-full h-8 px-2 bg-[#070a0f] text-[11px] font-bold focus:outline-none focus:bg-[#101827] ${
                                locOn ? 'text-white' : 'text-[#64748b]'
                              }`}
                            />
                          </div>
                        </div>

                        {/* Option 02 Editor */}
                        <div className={`space-y-1 ${allowIdentity ? '' : 'opacity-50'}`}>
                          <div className="flex items-center justify-between">
                            <span className="text-[9px] font-mono font-bold text-[#93c5fd]">
                              02 · اسم المصدر + معلومة ثانوية
                            </span>
                            {!allowIdentity && (
                              <span className="text-[8px] text-[#64748b]">غير ظاهر بهذا النمط</span>
                            )}
                          </div>
                          <input
                            type="text"
                            dir="auto"
                            value={sl.name}
                            onChange={(e) => updateSlot(sl.id, { name: e.target.value })}
                            placeholder="اسم المصدر"
                            aria-label={`اسم المصدر ${sl.id}`}
                            className="w-full h-8 px-2 bg-[#070a0f] text-[12px] font-bold text-white focus:outline-none focus:bg-[#101827]"
                          />
                          <input
                            type="text"
                            dir="auto"
                            value={sl.role}
                            onChange={(e) => updateSlot(sl.id, { role: e.target.value })}
                            placeholder="معلومة عن المصدر (الصفة / التخصص)"
                            aria-label={`معلومة عن المصدر ${sl.id}`}
                            className="w-full h-8 px-2 bg-[#070a0f] text-[11px] text-[#cbd5e1] focus:outline-none focus:bg-[#101827]"
                          />
                        </div>

                        {/* Option 03: Linked Audio-Only Source for Voice Statement over Video */}
                        <div
                          ref={(el) => {
                            audioSectionRefs.current[sl.id] = el;
                          }}
                          className={`space-y-1.5 pt-1.5 border-t scroll-mt-2 ${
                            voiceMissingAudio
                              ? 'border-[#f59e0b]/70 bg-[#1c150a] p-1.5'
                              : isVoiceMode
                                ? 'border-[#38bdf8]/40'
                                : 'border-[#1e2838]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9px] font-mono font-bold text-[#38bdf8] flex items-center gap-1">
                              <Mic size={10} />
                              <span>03 · ربط مصدر صوت فقط فوق الفيديو</span>
                            </span>
                            {audioOnlySrc && (
                              <button
                                type="button"
                                onClick={() => updateSlot(sl.id, { audioOnlySource: '' })}
                                title="فصل مصدر الصوت المرتبط"
                                aria-label={`فصل مصدر الصوت المرتبط للمصدر ${sl.id}`}
                                className="h-5 px-1.5 bg-[#2a151b] hover:bg-[#3f1d24] text-[#fca5a5] text-[9px] font-bold flex items-center gap-0.5 cursor-pointer"
                              >
                                <Unlink size={9} />
                                <span>فصل</span>
                              </button>
                            )}
                          </div>
                          {voiceMissingAudio && (
                            <div
                              data-testid={`slot-${sl.id}-voice-warning`}
                              className="flex items-center gap-1.5 px-2 py-1 bg-[#451a03]/80 text-[#fde68a] text-[9px] font-bold leading-snug"
                            >
                              <AlertTriangle size={11} className="text-[#fbbf24] shrink-0" />
                              <span>لم يتم ربط مصدر صوت فقط بعد — اختر مصدراً أو اكتب اسمه</span>
                            </div>
                          )}
                          <select
                            ref={(el) => {
                              audioInputRefs.current[sl.id] = el;
                            }}
                            dir="ltr"
                            aria-label={`اختيار مصدر صوت مرتبط للمصدر ${sl.id}`}
                            value={
                              !audioOnlySrc
                                ? ''
                                : availableAudioSources.includes(audioOnlySrc)
                                  ? audioOnlySrc
                                  : '__custom__'
                            }
                            onChange={(e) => {
                              const val = e.target.value;
                              if (val === '__custom__') return;
                              updateSlot(sl.id, { audioOnlySource: val });
                            }}
                            className="w-full h-8 px-2 text-[10px] font-mono text-[#e2e8f0]"
                          >
                            <option value="">-- Video embedded audio (none) --</option>
                            {availableAudioSources.map((src) => (
                              <option key={src} value={src}>
                                AUD: {src}
                              </option>
                            ))}
                            {audioOnlySrc && !availableAudioSources.includes(audioOnlySrc) && (
                              <option value="__custom__">CUSTOM: {audioOnlySrc}</option>
                            )}
                          </select>
                          <input
                            type="text"
                            dir="ltr"
                            value={sl.audioOnlySource ?? ''}
                            onChange={(e) => updateSlot(sl.id, { audioOnlySource: e.target.value })}
                            placeholder="PHONE-IN-01"
                            aria-label={`اسم مصدر الصوت فقط للمصدر ${sl.id}`}
                            className="w-full h-7 px-2 bg-[#070a0f] text-[10px] font-mono text-[#7dd3fc] focus:outline-none focus:bg-[#101827]"
                          />
                          {audioOnlySrc && (
                            <div className="flex items-center gap-2 pt-0.5">
                              <span className="text-[9px] text-[#94a3b8] shrink-0">اختبار مستوى الصوت</span>
                              <input
                                type="range"
                                min={0}
                                max={100}
                                value={Math.round(audioSourceLevels[audioOnlySrc.toUpperCase()] ?? 0)}
                                onChange={(e) =>
                                  setAudioSourceTestLevel(audioOnlySrc, Number(e.target.value))
                                }
                                aria-label={`اختبار مستوى الصوت المرتبط للمصدر ${sl.id}`}
                                className="flex-1 h-1.5 accent-[#38bdf8] cursor-pointer"
                              />
                              <span
                                dir="ltr"
                                className="w-7 text-left text-[9px] font-mono text-[#7dd3fc] tabular-nums"
                              >
                                {Math.round(audioSourceLevels[audioOnlySrc.toUpperCase()] ?? 0)}%
                              </span>
                            </div>
                          )}
                        </div>

                        {/* Option 04: Per-Slot Auto-Out Timer */}
                        <div className="space-y-1 pt-1.5 border-t border-[#1e2838]">
                          <div className="flex items-center justify-between gap-1">
                            <span className="text-[9px] font-bold text-[#cbd5e1] flex items-center gap-1">
                              <Clock size={10} />
                              <span>04 · الإخفاء التلقائي لهذه البطاقة</span>
                            </span>
                            <span dir="ltr" className="text-[9px] font-mono text-[#64748b] tabular-nums">
                              {sl.autoOutSeconds === undefined
                                ? `AUTO (${nameplate.autoOutSeconds ?? 0}s)`
                                : sl.autoOutSeconds === 0
                                  ? 'HOLD'
                                  : `${sl.autoOutSeconds}s`}
                            </span>
                          </div>
                          <div className="grid grid-cols-5 gap-0.5 bg-[#070a0f] p-0.5">
                            {[
                              { val: undefined, label: 'عام' },
                              { val: 0, label: 'ثابت' },
                              { val: 5, label: '5s' },
                              { val: 8, label: '8s' },
                              { val: 12, label: '12s' },
                            ].map((opt) => {
                              const active = sl.autoOutSeconds === opt.val;
                              return (
                                <button
                                  key={opt.label}
                                  type="button"
                                  data-testid={`slot-${sl.id}-autoout-${opt.val === undefined ? 'inherit' : opt.val}`}
                                  onClick={() => updateSlot(sl.id, { autoOutSeconds: opt.val })}
                                  className={`h-6 text-[9px] font-bold cursor-pointer ${
                                    active ? 'tc-key-blue' : 'text-[#8b95a7] hover:bg-[#141a24] hover:text-white'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>

          {/* Voice-Statement Quick Presets */}
          <section className="space-y-1.5 pt-2 border-t border-[#1c222e]" data-testid="voice-presets-section">
            <div className="flex items-center justify-between gap-1">
              <h3 className="text-[10px] font-bold text-[#38bdf8] flex items-center gap-1">
                <Mic size={11} />
                <span>قوالب التصريح الصوتي السريعة</span>
              </h3>
              {sampleSlot && (
                <button
                  type="button"
                  data-testid="save-voice-preset-btn"
                  onClick={() => {
                    saveVoicePreset({
                      name: sampleSlot.name || `تصريح #${sampleSlot.id}`,
                      role: sampleSlot.role || 'تصريح صوتي',
                      audioOnlySource: (sampleSlot.audioOnlySource ?? '').trim() || 'PHONE-IN-01',
                      displayMode: 'voice-statement',
                      autoOutSeconds: sampleSlot.autoOutSeconds ?? 0,
                    });
                  }}
                  title={`حفظ المصدر #${sampleSlot.id} كقالب تصريح صوتي سريع`}
                  className="h-6 px-2 tc-key-green text-[9px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <BookmarkPlus size={11} />
                  <span>حفظ #{sampleSlot.id}</span>
                </button>
              )}
            </div>
            <div className="space-y-1">
              {voicePresets.map((vp) => (
                <div key={vp.id} className="flex items-center gap-1 bg-[#121824]">
                  <button
                    type="button"
                    data-testid={`apply-voice-preset-${vp.id}`}
                    onClick={() => {
                      const targetId = editingSlotId ?? preview.slots[0]?.id;
                      if (!targetId) return;
                      applyVoicePresetToSlot(vp.id, targetId);
                      setEditingSlotId(targetId);
                      setPreviewKey((k) => k + 1);
                    }}
                    title={`تطبيق على المصدر #${editingSlotId ?? 1} (${vp.audioOnlySource})`}
                    className="flex-1 min-w-0 h-8 px-2 text-right flex items-center justify-between gap-1.5 hover:bg-[#192336] cursor-pointer"
                  >
                    <div className="min-w-0">
                      <div className="text-[10px] font-bold text-[#e2e8f0] truncate">{vp.name}</div>
                      <div className="text-[8px] font-mono text-[#7dd3fc] truncate" dir="ltr">
                        {vp.audioOnlySource}
                      </div>
                    </div>
                    <span className="text-[8px] font-mono text-[#64748b] shrink-0">
                      #{editingSlotId ?? 1}
                    </span>
                  </button>
                  {!vp.builtIn && (
                    <button
                      type="button"
                      onClick={() => deleteVoicePreset(vp.id)}
                      title="حذف القالب"
                      aria-label={`حذف قالب ${vp.name}`}
                      className="w-7 h-8 flex items-center justify-center text-[#fca5a5] hover:bg-[#3f1d24] cursor-pointer shrink-0"
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              ))}
            </div>
          </section>

          {/* Style-Only Presets */}
          <section className="space-y-1.5 pt-2 border-t border-[#1c222e]">
            <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
              أنماط محفوظة (تُطبَّق على جميع النوافذ)
            </h3>
            <div className="grid grid-cols-2 gap-1">
              {nameplatePresets.map((p) => (
                <div
                  key={p.id}
                  className="flex items-center bg-[#121824] hover:bg-[#192336] transition-colors"
                >
                  <button
                    onClick={() => {
                      applyNameplatePreset(p.id);
                      setPreviewKey((k) => k + 1);
                    }}
                    className="flex-1 min-w-0 h-8 px-2 text-right text-[10px] font-bold text-[#e2e8f0] flex items-center gap-1.5 cursor-pointer"
                  >
                    <span
                      className="w-2.5 h-4 shrink-0"
                      style={{ backgroundColor: p.settings.liveBgColor ?? p.settings.accentColor ?? '#dc2626' }}
                    />
                    <span className="truncate">{p.name}</span>
                  </button>
                  {!p.builtIn && (
                    <button
                      onClick={() => deleteNameplatePreset(p.id)}
                      title="حذف النمط"
                      className="w-7 h-8 flex items-center justify-center text-[#fca5a5] hover:bg-[#3f1d24] cursor-pointer shrink-0"
                    >
                      <Trash2 size={11} />
                    </button>
                  )}
                </div>
              ))}
            </div>
            <div className="flex gap-1 pt-0.5">
              <input
                type="text"
                dir="auto"
                value={presetNameDraft}
                onChange={(e) => setPresetNameDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') handleSavePreset();
                }}
                placeholder="احفظ الألوان والشكل الحالي باسم..."
                className="flex-1 min-w-0 h-8 px-2 bg-[#090c12] text-[11px] text-white focus:outline-none focus:bg-[#101827]"
              />
              <button
                onClick={handleSavePreset}
                disabled={!presetNameDraft.trim()}
                className="h-8 px-2.5 tc-key-green disabled:opacity-35 text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
              >
                <BookmarkPlus size={13} />
                <span>حفظ</span>
              </button>
            </div>
          </section>
        </div>
      )}

      {/* TAB 2: UNIFIED GLOBAL COLORS, LAYOUT, SHAPE & MOTION (CHANGES ALL WINDOWS AT ONCE) */}
      {tab === 'style' && (
        <div className="space-y-3">
          {/* Option 01 Unified Colors */}
          <section className="space-y-1.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[10px] font-mono font-bold text-[#f87171]">
                01 · ألوان مباشر / مؤشر الصوت + المكان
              </h3>
              <button
                type="button"
                onClick={() => updateNameplate({ livePulse: !(nameplate.livePulse ?? true) })}
                className={`h-6 px-2 text-[9px] font-bold cursor-pointer ${
                  nameplate.livePulse ?? true ? 'tc-key-red' : 'tc-key-off'
                }`}
              >
                نبض {nameplate.livePulse ?? true ? 'ON' : 'OFF'}
              </button>
            </div>
            <div className="space-y-1">
              <BoxColorRow
                label="عبارة مباشر / الصوت"
                sample="مباشر"
                bg={nameplate.liveBgColor ?? DEFAULT_LT_COLORS.liveBgColor}
                text={nameplate.liveTextColor ?? DEFAULT_LT_COLORS.liveTextColor}
                onChangeBg={(hex) => updateNameplate({ liveBgColor: hex, accentColor: hex })}
                onChangeText={(hex) => updateNameplate({ liveTextColor: hex })}
              />
              <BoxColorRow
                label="المكان (ملتصق)"
                sample="الرياض"
                bg={nameplate.locationBgColor ?? DEFAULT_LT_COLORS.locationBgColor}
                text={nameplate.locationTextColor ?? DEFAULT_LT_COLORS.locationTextColor}
                onChangeBg={(hex) => updateNameplate({ locationBgColor: hex })}
                onChangeText={(hex) => updateNameplate({ locationTextColor: hex })}
              />
            </div>
          </section>

          {/* Option 02 Unified Colors & Position (Inline vs Stacked) */}
          <section className="space-y-1.5 pt-2 border-t border-[#1c222e]">
            <div className="flex items-center justify-between">
              <h3 className="text-[10px] font-mono font-bold text-[#93c5fd]">
                02 · ألوان الاسم + المعلومة (لكل النوافذ)
              </h3>
              <button
                type="button"
                onClick={handleResetColors}
                title="استعادة الألوان الافتراضية القياسية"
                className="h-6 px-2 tc-key-off text-[9px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <RotateCcw size={10} />
                <span>افتراضي</span>
              </button>
            </div>

            {/* Secondary Info Position Toggle */}
            <div className="grid grid-cols-2 gap-1">
              {(
                [
                  { id: 'stacked', label: 'السطر التالي (ملتصق)', Icon: Rows2 },
                  { id: 'inline', label: 'نفس السطر (ملتصق)', Icon: Columns2 },
                ] as { id: NameplateInfoLayout; label: string; Icon: typeof Rows2 }[]
              ).map(({ id, label, Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => {
                    updateNameplate({ infoLayout: id });
                    setPreviewKey((k) => k + 1);
                  }}
                  className={`h-8 text-[10px] font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                    nameplate.infoLayout === id ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  <Icon size={13} />
                  <span>{label}</span>
                </button>
              ))}
            </div>

            <div className="space-y-1">
              <BoxColorRow
                label="اسم المصدر"
                sample="الاسم"
                bg={nameplate.nameBgColor ?? DEFAULT_LT_COLORS.nameBgColor}
                text={nameplate.nameTextColor ?? DEFAULT_LT_COLORS.nameTextColor}
                onChangeBg={(hex) => updateNameplate({ nameBgColor: hex })}
                onChangeText={(hex) => updateNameplate({ nameTextColor: hex })}
              />
              <BoxColorRow
                label="معلومة ثانوية"
                sample="الصفة"
                bg={nameplate.infoBgColor ?? DEFAULT_LT_COLORS.infoBgColor}
                text={nameplate.infoTextColor ?? DEFAULT_LT_COLORS.infoTextColor}
                onChangeBg={(hex) => updateNameplate({ infoBgColor: hex })}
                onChangeText={(hex) => updateNameplate({ infoTextColor: hex })}
              />
            </div>
          </section>

          {/* Shape / Corner Radius */}
          <section className="space-y-1.5 pt-2 border-t border-[#1c222e]">
            <div className="flex items-center justify-between text-[11px]">
              <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                الشكل وتدوير الحواف
              </h3>
              <SmartNumberInput
                value={nameplate.cornerRadius ?? 0}
                onChange={(v) => updateNameplate({ cornerRadius: v })}
                min={0}
                max={16}
                step={2}
                unit="px"
              />
            </div>
            <div className="grid grid-cols-3 gap-1">
              {RADIUS_PRESETS.map((r) => (
                <button
                  key={r.value}
                  type="button"
                  onClick={() => updateNameplate({ cornerRadius: r.value })}
                  className={`h-7 text-[10px] font-bold cursor-pointer ${
                    (nameplate.cornerRadius ?? 0) === r.value ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  {r.label} ({r.value}px)
                </button>
              ))}
            </div>
          </section>

          {/* 5 Real Themes using actual NameplateGraphic */}
          <section className="space-y-1.5 pt-2 border-t border-[#1c222e]">
            <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
              الطابع البصري السريع (معاينة حية)
            </h3>
            <div className="space-y-1">
              {THEMES.map((t) => {
                const active = nameplate.theme === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      updateNameplate(t.apply);
                      setPreviewKey((k) => k + 1);
                    }}
                    className={`w-full p-2 flex items-center justify-between gap-2 cursor-pointer transition-colors ${
                      active ? 'bg-[#1a2b4c] text-[#ffffff]' : 'bg-[#111722] hover:bg-[#182132] text-[#cbd5e1]'
                    }`}
                  >
                    <div className="text-right min-w-0 shrink-0">
                      <div className="text-[11px] font-bold leading-tight">{t.name}</div>
                      <div className="text-[9px] text-[#94a3b8] leading-tight mt-0.5">{t.desc}</div>
                    </div>
                    <div
                      dir="ltr"
                      className="w-[144px] h-12 bg-[#070a0f] px-1.5 py-1 flex items-center justify-end overflow-hidden shrink-0 pointer-events-none"
                    >
                      <NameplateGraphic
                        name="طارق المنصور"
                        role="مقدم البرنامج"
                        showLive
                        liveText="مباشر"
                        showLocation
                        locationText="الاستوديو"
                        nameplate={{ ...nameplate, ...t.apply, scalePct: 100 }}
                        scaleFactor={0.28}
                        disableAnimation
                      />
                    </div>
                  </button>
                );
              })}
            </div>
          </section>

          {/* Direction, Visible Elements & Size */}
          <section className="space-y-2 pt-2 border-t border-[#1c222e]">
            <div className="grid grid-cols-2 gap-1">
              <button
                onClick={() => updateNameplate({ rtl: true })}
                className={`h-8 text-[11px] font-mono font-bold cursor-pointer ${
                  nameplate.rtl ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                RTL · عربي
              </button>
              <button
                onClick={() => updateNameplate({ rtl: false })}
                className={`h-8 text-[11px] font-mono font-bold cursor-pointer ${
                  !nameplate.rtl ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                LTR · EN
              </button>
            </div>

            <div className="grid grid-cols-3 gap-1">
              <button
                onClick={() => updateNameplate({ showName: !nameplate.showName })}
                className={`h-7 text-[10px] font-bold cursor-pointer ${
                  nameplate.showName ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                الاسم
              </button>
              <button
                onClick={() => updateNameplate({ showRole: !nameplate.showRole })}
                className={`h-7 text-[10px] font-bold cursor-pointer ${
                  nameplate.showRole ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                المعلومة
              </button>
              <button
                onClick={() => updateNameplate({ showRoleTagBadge: !nameplate.showRoleTagBadge })}
                className={`h-7 text-[10px] font-bold cursor-pointer ${
                  nameplate.showRoleTagBadge ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                شارة النوع
              </button>
            </div>

            <div className="flex justify-between items-center text-[11px]">
              <span className="text-[#94a3b8]">الحجم</span>
              <SmartNumberInput
                value={nameplate.scalePct}
                onChange={(v) => updateNameplate({ scalePct: v })}
                min={75}
                max={135}
                step={5}
                unit="%"
              />
            </div>
            <div className="flex justify-between items-center text-[11px]">
              <span className="text-[#94a3b8]">الهامش من الحافة</span>
              <SmartNumberInput
                value={nameplate.margin}
                onChange={(v) => updateNameplate({ margin: v })}
                min={0}
                max={64}
                step={2}
                unit="px"
              />
            </div>
            <button
              onClick={() => updateNameplate({ autoScale: !nameplate.autoScale })}
              className={`w-full h-7 px-2.5 text-[10px] font-bold flex items-center justify-between cursor-pointer ${
                nameplate.autoScale ? 'tc-key-blue' : 'tc-key-off'
              }`}
            >
              <span>تحجيم تلقائي حسب عرض النافذة</span>
              <span className="font-mono">{nameplate.autoScale ? 'ON' : 'OFF'}</span>
            </button>
          </section>

          {/* Broadcast Safe Anchors */}
          <section className="space-y-1.5 pt-2 border-t border-[#1c222e]">
            <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
              الموضع داخل كل نافذة
            </h3>
            {nameplate.theme === 'ribbon' ? (
              <div className="p-2 bg-[#0d1420] text-[10px] text-[#94a3b8]">
                القالب العريض يمتد تلقائياً بعرض الحافة السفلية لكل نافذة فوق الشريط الإخباري.
              </div>
            ) : (
              <div className="space-y-1">
                <div dir="ltr" className="grid grid-cols-2 gap-1">
                  {ANCHORS.filter((a) => a.id.startsWith('top')).map((a) => (
                    <button
                      key={a.id}
                      onClick={() => updateNameplate({ anchor: a.id })}
                      className={`h-8 text-[10px] font-bold cursor-pointer ${
                        nameplate.anchor === a.id ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
                <div dir="ltr" className="grid grid-cols-3 gap-1">
                  {ANCHORS.filter((a) => a.id.startsWith('bottom')).map((a) => (
                    <button
                      key={a.id}
                      onClick={() => updateNameplate({ anchor: a.id })}
                      className={`h-8 text-[10px] font-bold cursor-pointer ${
                        nameplate.anchor === a.id ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      {a.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          {/* Motion & Auto-Out */}
          <section className="space-y-2 pt-2 border-t border-[#1c222e]">
            <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
              الحركة والإخفاء التلقائي
            </h3>
            <div className="grid grid-cols-4 gap-1">
              {ANIMATIONS.map((a) => (
                <button
                  key={a.id}
                  onClick={() => {
                    updateNameplate({ animation: a.id });
                    setPreviewKey((k) => k + 1);
                  }}
                  className={`h-8 text-[10px] font-bold cursor-pointer ${
                    nameplate.animation === a.id ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  {a.name}
                </button>
              ))}
            </div>
            <div className="flex justify-between items-center text-[11px]">
              <span className="text-[#94a3b8]">السرعة</span>
              <SmartNumberInput
                value={nameplate.animDurationMs}
                onChange={(v) => updateNameplate({ animDurationMs: v })}
                min={200}
                max={900}
                step={20}
                unit="ms"
                valueWidthClass="w-14"
              />
            </div>
            <div className="flex justify-between items-center gap-2 text-[11px]">
              <span className="text-[#94a3b8] shrink-0">إخفاء تلقائي (PGM)</span>
              <div dir="ltr" className="grid grid-cols-4 gap-1 flex-1">
                {AUTO_OUT_PRESETS.map((sec) => (
                  <button
                    key={sec}
                    onClick={() => updateNameplate({ autoOutSeconds: sec })}
                    className={`h-7 text-[10px] font-mono font-bold cursor-pointer ${
                      nameplate.autoOutSeconds === sec ? 'tc-key-blue' : 'tc-key-off'
                    }`}
                  >
                    {sec === 0 ? '∞' : `${sec}s`}
                  </button>
                ))}
              </div>
            </div>
          </section>
        </div>
      )}

      {/* TAB 3: COLLISION-FREE BUGS, TITLE, CLOCK & NEWS TICKER (NO GLOBAL LIVE BUG) */}
      {tab === 'bugs' && (
        <div className="space-y-3">
          <section className="space-y-2">
            <div className="flex justify-between items-center text-[11px]">
              <span className="text-[#94a3b8]">شفافية الشعارات والساعة</span>
              <SmartNumberInput
                value={nameplate.bugOpacity}
                onChange={(v) => updateNameplate({ bugOpacity: v })}
                min={40}
                max={100}
                step={5}
                unit="%"
              />
            </div>

            {/* Program Title */}
            <div className="p-2 bg-[#111722] space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={() => updateNameplate({ showTitle: !nameplate.showTitle })}
                  className={`h-7 px-3 text-[10px] font-bold cursor-pointer ${
                    nameplate.showTitle ? 'tc-key-green' : 'tc-key-off'
                  }`}
                >
                  عنوان البرنامج {nameplate.showTitle ? 'ON' : 'OFF'}
                </button>
                <CornerPicker
                  value={nameplate.titleCorner}
                  onChange={(c) => updateNameplate({ titleCorner: c })}
                />
              </div>
              {nameplate.showTitle && (
                <input
                  type="text"
                  dir="auto"
                  value={nameplate.programTitle}
                  onChange={(e) => updateNameplate({ programTitle: e.target.value })}
                  placeholder="عنوان البرنامج..."
                  className="w-full h-8 px-2.5 bg-[#090c12] text-[12px] text-white focus:outline-none"
                />
              )}
            </div>

            {/* Channel Bug (global LIVE removed) */}
            <div className="p-2 bg-[#111722] space-y-2">
              <div className="flex items-center justify-between">
                <span className="text-[10px] font-bold text-[#94a3b8]">شعار القناة (BUG)</span>
                <CornerPicker
                  value={nameplate.bugCorner}
                  onChange={(c) => updateNameplate({ bugCorner: c })}
                />
              </div>

              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => updateNameplate({ showChannelBug: !nameplate.showChannelBug })}
                  className={`w-14 h-8 text-[10px] font-mono font-bold shrink-0 cursor-pointer ${
                    nameplate.showChannelBug ? 'tc-key-green' : 'tc-key-off'
                  }`}
                >
                  BUG
                </button>
                <input
                  type="text"
                  dir="ltr"
                  value={nameplate.channelBugText}
                  onChange={(e) => updateNameplate({ channelBugText: e.target.value })}
                  placeholder="NDI BOX"
                  className="flex-1 min-w-0 h-8 px-2 bg-[#090c12] text-[12px] font-mono text-white focus:outline-none"
                />
              </div>
            </div>

            {/* Live Clock */}
            <div className="p-2 bg-[#111722] space-y-2">
              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={() => updateNameplate({ showClock: !nameplate.showClock })}
                  className={`h-7 px-3 text-[10px] font-bold flex items-center gap-1.5 cursor-pointer ${
                    nameplate.showClock ? 'tc-key-green' : 'tc-key-off'
                  }`}
                >
                  <Clock size={12} />
                  <span>الساعة {nameplate.showClock ? 'ON' : 'OFF'}</span>
                </button>
                <CornerPicker
                  value={nameplate.clockCorner}
                  onChange={(c) => updateNameplate({ clockCorner: c })}
                />
              </div>
              {nameplate.showClock && (
                <div className="grid grid-cols-2 gap-1">
                  {(['24h', '12h'] as ClockFormat[]).map((fmt) => (
                    <button
                      key={fmt}
                      onClick={() => updateNameplate({ clockFormat: fmt })}
                      className={`h-7 text-[10px] font-mono font-bold cursor-pointer ${
                        nameplate.clockFormat === fmt ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>
              )}
            </div>
          </section>

          {/* Breaking News Ticker */}
          <section className="p-2 bg-[#111722] space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-bold text-[#e2e8f0] flex items-center gap-1.5">
                <Newspaper size={13} />
                <span>الشريط الإخباري السفلي</span>
              </h3>
              <button
                onClick={() => updateNameplate({ showTicker: !nameplate.showTicker })}
                className={`h-7 px-3 text-[10px] font-mono font-bold cursor-pointer ${
                  nameplate.showTicker ? 'tc-key-red' : 'tc-key-off'
                }`}
              >
                {nameplate.showTicker ? 'ON' : 'OFF'}
              </button>
            </div>

            {nameplate.showTicker && (
              <div className="space-y-2">
                <input
                  type="text"
                  dir="auto"
                  value={nameplate.tickerLabel}
                  onChange={(e) => updateNameplate({ tickerLabel: e.target.value })}
                  placeholder="الشارة (مثل: عاجل)"
                  className="w-full h-8 px-2.5 bg-[#090c12] text-[12px] font-bold text-white focus:outline-none"
                />
                <textarea
                  dir="auto"
                  rows={2}
                  value={nameplate.tickerText}
                  onChange={(e) => updateNameplate({ tickerText: e.target.value })}
                  placeholder="نص الشريط الإخباري..."
                  className="w-full p-2 bg-[#090c12] text-[11px] text-white focus:outline-none resize-none"
                />
                <div className="grid grid-cols-3 gap-1">
                  {([
                    { id: 'slow' as TickerSpeed, label: 'بطيء' },
                    { id: 'normal' as TickerSpeed, label: 'متوسط' },
                    { id: 'fast' as TickerSpeed, label: 'سريع' },
                  ]).map((sp) => (
                    <button
                      key={sp.id}
                      onClick={() => updateNameplate({ tickerSpeed: sp.id })}
                      className={`h-7 text-[10px] font-bold cursor-pointer ${
                        nameplate.tickerSpeed === sp.id ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      {sp.label}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </section>

          <p className="text-[10px] text-[#64748b] leading-relaxed">
            تم إلغاء عبارة مباشر العامة من الزاوية والاكتفاء بالتحكم الفردي لكل نافذة من تبويب «المصادر والنصوص».
          </p>
        </div>
      )}
    </div>
  );
}
