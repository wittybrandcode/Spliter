import {
  CircleSlash,
  ClipboardCheck,
  Clock,
  Crop,
  Download,
  EyeOff,
  FastForward,
  FolderOpen,
  GitCompare,
  Grid3x3,
  Maximize2,
  PanelBottom,
  PauseCircle,
  RefreshCw,
  RotateCcw,
  Save,
  Scan,
  Scissors,
  Shield,
  ShieldAlert,
  Sparkles,
  Square,
  UserCheck,
  Waves,
  Zap,
} from 'lucide-react';
import { getActiveHostIds, getMaxHosts, useStudioStore } from '../store/useStudioStore';
import { DEFAULT_GEOMETRY } from '../data/defaultStudio';
import { getSafeAreaRect, getStageDimensions } from '../utils/layoutEngine';
import { OfflineBehavior, SafeZoneProfile, TransitionStyle } from '../types';
import { SmartNumberInput } from '../components/SmartNumberInput';
import { useUiStore } from '../store/useUiStore';
import { APP_RELEASE_INFO } from '../domain/appVersion';
import type { BridgeRuntimeStatus } from '../services/platformBridge';

const STAGE_PRESETS = [
  { label: '1080p', w: 1920, h: 1080 },
  { label: '21:9', w: 2560, h: 1080 },
  { label: 'LED 2:1', w: 3840, h: 1080 },
  { label: '4K', w: 3840, h: 2160 },
  { label: '9:16', w: 1080, h: 1920 },
];

const SAFE_PROFILES: { id: SafeZoneProfile; label: string; Icon: typeof Scan }[] = [
  { id: 'full', label: 'Full', Icon: Scan },
  { id: 'broadcast-90', label: 'Safe 90%', Icon: Shield },
  { id: 'news-ticker', label: 'Ticker', Icon: PanelBottom },
];

const TICKER_PRESETS = [120, 160, 200, 240];

const TRANSITIONS: { id: TransitionStyle; label: string; Icon: typeof Scissors }[] = [
  { id: 'cut', label: 'Cut', Icon: Scissors },
  { id: 'snappy', label: 'Quick', Icon: FastForward },
  { id: 'smooth', label: 'Smooth', Icon: Waves },
];

const OFFLINE_OPTIONS: { id: OfflineBehavior; label: string; Icon: typeof PauseCircle }[] = [
  { id: 'hold', label: 'Hold', Icon: PauseCircle },
  { id: 'hide', label: 'Hide', Icon: EyeOff },
  { id: 'expand', label: 'Reflow', Icon: Maximize2 },
];

/**
 * Professional Pre-Show / Initial Setup Settings tab.
 * Centralizes parameters configured once before broadcast (Protected Ticker Zone, Safe Area margins,
 * Presenters quota, switching defaults, signal-loss policy, and CasparCG format specs).
 */
interface SettingsPanelProps {
  onOpenUpdates?: () => void;
  onOpenWelcome?: () => void;
  onSaveProject?: () => void;
  onOpenProject?: () => void;
  onExportDiagnostics?: () => void;
  onOpenPreShowCheck?: () => void;
  onOpenFirstRunSetup?: () => void;
  showStudioClock?: boolean;
  onToggleStudioClock?: () => void;
  projectActionNotice?: string | null;
  managedBridgeStatus?: BridgeRuntimeStatus | null;
  onRestartManagedBridge?: () => void;
}

export function SettingsPanel({
  onOpenUpdates,
  onOpenWelcome,
  onSaveProject,
  onOpenProject,
  onExportDiagnostics,
  onOpenPreShowCheck,
  onOpenFirstRunSetup,
  showStudioClock,
  onToggleStudioClock,
  projectActionNotice,
  managedBridgeStatus,
  onRestartManagedBridge,
}: SettingsPanelProps = {}) {
  const {
    preview,
    output,
    showGuides,
    setShowGuides,
    transitionStyle,
    setTransitionStyle,
    directMode,
    setDirectMode,
    setOfflineBehavior,
    setManualOrder,
    setMaxHosts,
    updateGeometry,
    updateOutput,
    projectName,
    setProjectName,
    onAirLocked,
    toggleOnAirLocked,
  } = useStudioStore();
  const showOptionalExtras = useUiStore((s) => s.showOptionalExtras);
  const setShowOptionalExtras = useUiStore((s) => s.setShowOptionalExtras);

  const { geometry } = preview;
  const { width: stageW, height: stageH } = getStageDimensions(geometry);
  const safeMarginX = geometry.safeMarginX ?? 96;
  const safeMarginY = geometry.safeMarginY ?? 54;
  const tickerHeight = geometry.tickerHeight ?? 200;
  const tickerBottomOffset = geometry.tickerBottomOffset ?? 54;
  const safeRect = getSafeAreaRect(geometry.safeZone, geometry);
  const activeHosts = getActiveHostIds(preview);
  const maxHosts = getMaxHosts(preview);

  const handleResetZoneDefaults = () => {
    updateGeometry({
      safeMarginX: DEFAULT_GEOMETRY.safeMarginX,
      safeMarginY: DEFAULT_GEOMETRY.safeMarginY,
      tickerHeight: DEFAULT_GEOMETRY.tickerHeight,
      tickerBottomOffset: DEFAULT_GEOMETRY.tickerBottomOffset,
      outerMargin: DEFAULT_GEOMETRY.outerMargin,
      windowGap: DEFAULT_GEOMETRY.windowGap,
    });
  };

  return (
    <div className="space-y-4">
      {/* 1. Protected Ticker Zone & Safe Area */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
            Safe &amp; Ticker Zone
          </h2>
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-mono font-semibold tabular-nums text-[#7c8799]">
              {safeRect.width}×{safeRect.height}
            </span>
            <button
              onClick={() => setShowGuides(!showGuides)}
              title="Toggle guides overlay on Preview"
              aria-pressed={showGuides}
              className={`w-8 h-8 flex items-center justify-center cursor-pointer transition-colors ${
                showGuides ? 'tc-key-blue' : 'tc-key-off'
              }`}
            >
              <Grid3x3 size={16} strokeWidth={2.2} />
            </button>
          </div>
        </div>

        {/* Live Scaled Stage Map */}
        <svg viewBox={`0 0 ${stageW / 10} ${stageH / 10}`} className="w-full max-h-[120px] block bg-[#07090d]">
          <rect x="0" y="0" width={stageW / 10} height={stageH / 10} fill="#07090d" />
          <rect
            x={safeRect.x / 10}
            y={safeRect.y / 10}
            width={safeRect.width / 10}
            height={safeRect.height / 10}
            fill="rgba(34,197,94,0.16)"
            stroke="#22c55e"
            strokeWidth="1.2"
          />
          {geometry.safeZone === 'news-ticker' && (() => {
            const lineY = (safeRect.y + safeRect.height) / 10;
            const boxY = lineY + 0.8;
            const boxH = Math.max(2, stageH / 10 - boxY - tickerBottomOffset / 10);
            return (
              <rect
                x={safeRect.x / 10}
                y={boxY}
                width={safeRect.width / 10}
                height={boxH}
                fill="rgba(245,158,11,0.28)"
                stroke="#f59e0b"
                strokeWidth="1.2"
                strokeDasharray="3 2"
              />
            );
          })()}
          <text
            x={stageW / 20}
            y="10"
            textAnchor="middle"
            fill="#6b7485"
            fontSize={Math.max(6, Math.round(stageW / 320))}
            fontFamily="IBM Plex Mono, monospace"
          >
            {stageW}×{stageH}
          </text>
        </svg>

        {/* Active Zone Profile */}
        <div className="grid grid-cols-3 gap-1.5">
          {SAFE_PROFILES.map(({ id, label, Icon }) => {
            const active = geometry.safeZone === id;
            return (
              <button
                key={id}
                onClick={() => {
                  updateGeometry({ safeZone: id });
                  if (!showGuides) setShowGuides(true);
                }}
                className={`h-11 flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                  active ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                <Icon size={16} strokeWidth={2.2} />
                <span className="text-[11px] font-mono font-bold leading-none">{label}</span>
              </button>
            );
          })}
        </div>

        {/* Protected Ticker Zone Height & Bottom Offset */}
        <div className="space-y-2.5 p-2.5 bg-[#0a0d12]">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[12px] font-mono">
              <span className="text-[#f59e0b] font-semibold">Ticker Height</span>
              <SmartNumberInput
                value={tickerHeight}
                onChange={(next) => {
                  updateGeometry({
                    safeZone: 'news-ticker',
                    tickerHeight: next,
                  });
                  if (!showGuides) setShowGuides(true);
                }}
                min={40}
                max={420}
                step={2}
                unit="px"
                size="sm"
                accent="amber"
                valueWidthClass="w-14"
                ariaLabel="Ticker Height (px)"
              />
            </div>
            <input
              type="range"
              min={40}
              max={420}
              step={1}
              value={tickerHeight}
              onChange={(e) => {
                updateGeometry({
                  safeZone: 'news-ticker',
                  tickerHeight: Number(e.target.value),
                });
                if (!showGuides) setShowGuides(true);
              }}
              className="console-slider"
            />
            <div className="grid grid-cols-4 gap-1">
              {TICKER_PRESETS.map((val) => (
                <button
                  key={val}
                  onClick={() => {
                    updateGeometry({ safeZone: 'news-ticker', tickerHeight: val });
                    if (!showGuides) setShowGuides(true);
                  }}
                  className={`h-7 text-[11px] font-mono font-bold tabular-nums cursor-pointer transition-colors ${
                    tickerHeight === val ? 'bg-[#d97706] text-white' : 'tc-key-off'
                  }`}
                >
                  {val}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[12px] font-mono">
              <span className="text-[#9aa3b4]">Ticker Bottom Offset</span>
              <SmartNumberInput
                value={tickerBottomOffset}
                onChange={(next) => {
                  updateGeometry({
                    safeZone: 'news-ticker',
                    tickerBottomOffset: next,
                  });
                  if (!showGuides) setShowGuides(true);
                }}
                min={0}
                max={180}
                step={2}
                unit="px"
                size="sm"
                accent="amber"
                valueWidthClass="w-14"
                ariaLabel="Ticker Bottom Offset (px)"
              />
            </div>
            <input
              type="range"
              min={0}
              max={180}
              step={1}
              value={tickerBottomOffset}
              onChange={(e) => {
                updateGeometry({
                  safeZone: 'news-ticker',
                  tickerBottomOffset: Number(e.target.value),
                });
                if (!showGuides) setShowGuides(true);
              }}
              className="console-slider"
            />
          </div>
        </div>

        {/* Safe Area Margins */}
        <div className="grid grid-cols-1 gap-2.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[12px] font-mono">
              <span className="text-[#9aa3b4]">Safe X</span>
              <SmartNumberInput
                value={safeMarginX}
                onChange={(next) => updateGeometry({ safeMarginX: next })}
                min={0}
                max={260}
                step={2}
                unit="px"
                size="sm"
                valueWidthClass="w-14"
                ariaLabel="Safe X margin (px)"
              />
            </div>
            <input
              type="range"
              min={0}
              max={260}
              step={1}
              value={safeMarginX}
              onChange={(e) => updateGeometry({ safeMarginX: Number(e.target.value) })}
              className="console-slider"
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2 text-[12px] font-mono">
              <span className="text-[#9aa3b4]">Safe Y</span>
              <SmartNumberInput
                value={safeMarginY}
                onChange={(next) => updateGeometry({ safeMarginY: next })}
                min={0}
                max={200}
                step={2}
                unit="px"
                size="sm"
                valueWidthClass="w-14"
                ariaLabel="Safe Y margin (px)"
              />
            </div>
            <input
              type="range"
              min={0}
              max={200}
              step={1}
              value={safeMarginY}
              onChange={(e) => updateGeometry({ safeMarginY: Number(e.target.value) })}
              className="console-slider"
            />
          </div>
        </div>

        <button
          onClick={handleResetZoneDefaults}
          className="w-full h-8 tc-key-off text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <RotateCcw size={13} strokeWidth={2.2} />
          <span>RESET SAFE &amp; TICKER DEFAULTS</span>
        </button>
      </section>

      <div className="h-px bg-[#202633]" />

      {/* 2. Presenters / Hosts Quota */}
      <section className="space-y-2">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4] flex items-center gap-1.5">
            <UserCheck size={14} className="text-[#38bdf8]" />
            <span>Program Hosts</span>
          </h2>
          <span className="text-[11px] font-mono font-bold tabular-nums text-[#7c8799]">
            {activeHosts.length}/{maxHosts}
          </span>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {[1, 2, 3, 4].map((count) => {
            const active = maxHosts === count;
            return (
              <button
                key={count}
                onClick={() => setMaxHosts(count)}
                title={`Allow up to ${count} designated Hosts`}
                className={`h-9 text-[13px] font-mono font-bold tabular-nums cursor-pointer transition-colors ${
                  active ? 'bg-[#0284c7] text-white' : 'tc-key-off'
                }`}
              >
                {count}
              </button>
            );
          })}
        </div>
      </section>

      <div className="h-px bg-[#202633]" />

      {/* 3. Switching & Signal Defaults */}
      <section className="space-y-2.5">
        <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
          Switching Defaults
        </h2>

        <div className="grid grid-cols-3 gap-1.5">
          {TRANSITIONS.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => setTransitionStyle(id)}
              className={`h-11 flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                transitionStyle === id ? 'tc-key-blue' : 'tc-key-off'
              }`}
            >
              <Icon size={16} strokeWidth={2.2} />
              <span className="text-[11px] font-mono font-bold leading-none">{label}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={() => setDirectMode(false)}
            className={`h-9 px-3 text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              !directMode ? 'tc-key-green' : 'tc-key-off'
            }`}
          >
            <GitCompare size={15} />
            <span>SAFE PVW</span>
          </button>
          <button
            onClick={() => setDirectMode(true)}
            className={`h-9 px-3 text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
              directMode ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <Zap size={15} />
            <span>DIRECT SYNC</span>
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {OFFLINE_OPTIONS.map(({ id, label, Icon }) => (
            <button
              key={id}
              onClick={() => setOfflineBehavior(id)}
              className={`h-11 flex flex-col items-center justify-center gap-1 cursor-pointer transition-colors ${
                preview.offlineBehavior === id ? 'tc-key-blue' : 'tc-key-off'
              }`}
            >
              <Icon size={16} strokeWidth={2.2} />
              <span className="text-[11px] font-mono font-bold leading-none">{label}</span>
            </button>
          ))}
        </div>
      </section>

      <div className="h-px bg-[#202633]" />

      {/* 4. Custom Canvas / LED Wall & Order Mode */}
      <section className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
            Stage &amp; LED Wall
          </h2>
          <span className="text-[11px] font-mono font-bold tabular-nums text-[#60a5fa]">
            {stageW}×{stageH}
          </span>
        </div>

        <div className="grid grid-cols-5 gap-1">
          {STAGE_PRESETS.map((p) => {
            const active = stageW === p.w && stageH === p.h;
            return (
              <button
                key={p.label}
                onClick={() => updateGeometry({ stageWidth: p.w, stageHeight: p.h })}
                title={`${p.w}×${p.h}`}
                className={`h-8 text-[10px] font-mono font-bold cursor-pointer transition-colors ${
                  active ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa3b4] block font-mono">Width (px)</span>
            <SmartNumberInput
              value={stageW}
              onChange={(next) => updateGeometry({ stageWidth: next })}
              min={640}
              max={7680}
              step={16}
              size="md"
              fullWidth
              ariaLabel="Stage Width px"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa3b4] block font-mono">Height (px)</span>
            <SmartNumberInput
              value={stageH}
              onChange={(next) => updateGeometry({ stageHeight: next })}
              min={360}
              max={4320}
              step={16}
              size="md"
              fullWidth
              ariaLabel="Stage Height px"
            />
          </div>
        </div>

        {/* Manual Free Order vs Role-Locked Order */}
        <button
          dir="rtl"
          onClick={() => setManualOrder(!preview.manualOrder)}
          aria-pressed={Boolean(preview.manualOrder)}
          className={`w-full h-9 px-3 text-[11px] font-bold flex items-center justify-between cursor-pointer transition-colors ${
            preview.manualOrder ? 'tc-key-yellow' : 'tc-key-off'
          }`}
        >
          <span>ترتيب المصادر داخل الشاشة</span>
          <span>{preview.manualOrder ? 'حر يدوي (سحب وإفلات)' : 'تلقائي حسب الدور'}</span>
        </button>

        <div className="grid grid-cols-3 gap-1.5">
          <button
            onClick={() => updateGeometry({ fitMode: 'cover' })}
            className={`h-9 text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
              geometry.fitMode === 'cover' ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <Crop size={14} />
            <span>FILL</span>
          </button>
          <button
            onClick={() => updateGeometry({ fitMode: 'contain' })}
            className={`h-9 text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
              geometry.fitMode === 'contain' ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <Square size={13} />
            <span>FIT</span>
          </button>
          <button
            onClick={() => updateGeometry({ transparentBg: !geometry.transparentBg })}
            className={`h-9 text-[11px] font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
              geometry.transparentBg ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <CircleSlash size={14} />
            <span>ALPHA</span>
          </button>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa3b4] block font-mono">FPS</span>
            <select
              value={output.fps}
              onChange={(e) => updateOutput({ fps: Number(e.target.value) as 25 | 30 | 50 | 60 })}
              className="w-full h-9 px-2.5 bg-[#090b0f] text-[13px] font-mono font-bold tabular-nums text-white"
            >
              <option value={25}>25 fps</option>
              <option value={30}>30 fps</option>
              <option value={50}>50 fps</option>
              <option value={60}>60 fps</option>
            </select>
          </div>
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa3b4] block font-mono">Channel</span>
            <SmartNumberInput
              value={output.casparChannel}
              onChange={(next) => updateOutput({ casparChannel: next })}
              min={1}
              max={16}
              size="md"
              fullWidth
              ariaLabel="CasparCG Channel"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa3b4] block font-mono">Base Layer</span>
            <SmartNumberInput
              value={output.baseLayer}
              onChange={(next) => updateOutput({ baseLayer: next })}
              min={1}
              max={90}
              size="md"
              fullWidth
              ariaLabel="Base Layer"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa3b4] block font-mono">Overlay Layer</span>
            <SmartNumberInput
              value={output.overlayLayer}
              onChange={(next) => updateOutput({ overlayLayer: next })}
              min={1}
              max={99}
              size="md"
              fullWidth
              ariaLabel="Overlay Layer"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa3b4] block font-mono">Video Frames</span>
            <SmartNumberInput
              value={output.transitionFrames}
              onChange={(next) => updateOutput({ transitionFrames: next })}
              min={0}
              max={120}
              size="md"
              fullWidth
              ariaLabel="Video Transition Frames"
            />
          </div>
          <div className="space-y-1">
            <span className="text-[11px] text-[#9aa3b4] block font-mono">AFV Frames</span>
            <SmartNumberInput
              value={output.audioFadeFrames}
              onChange={(next) => updateOutput({ audioFadeFrames: next })}
              min={0}
              max={30}
              size="md"
              fullWidth
              ariaLabel="Audio Fade Frames"
            />
          </div>
        </div>
      </section>

      <section dir="rtl" className="pt-3 border-t border-[#1c212c] space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[12px] font-bold text-[#e2e8f0]">إضافات البث الاختيارية</h3>
            <p className="text-[11px] text-[#7c8799] leading-snug">
              قائمة الفحص والطبقات العامة غير المطلوبة لمخرج <span dir="ltr" className="inline-block">NDI</span> النظيف.
            </p>
          </div>
          <button
            onClick={() => setShowOptionalExtras(!showOptionalExtras)}
            className={`h-8 px-3 text-[11px] font-mono font-bold shrink-0 cursor-pointer ${
              showOptionalExtras ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            {showOptionalExtras ? 'مفعّل' : 'مخفي'}
          </button>
        </div>
      </section>

      {/* Project Files (.spliter), On-Air Safe Lock & Diagnostics */}
      <section
        dir="rtl"
        data-testid="settings-project-section"
        className="pt-3 border-t border-[#1c212c] space-y-2.5"
      >
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[12px] font-bold text-[#e2e8f0]">المشروع والتشغيل الآمن</h3>
          <span className="text-[10px] font-mono text-[#7c8799]" dir="ltr">
            .spliter
          </span>
        </div>

        <div className="space-y-1">
          <label
            htmlFor="spliter-project-name"
            className="text-[11px] text-[#9aa3b4] block"
          >
            اسم المشروع الحالي
          </label>
          <input
            id="spliter-project-name"
            data-testid="settings-project-name"
            type="text"
            dir="auto"
            value={projectName}
            onChange={(e) => setProjectName(e.target.value)}
            maxLength={80}
            className="w-full h-9 px-2.5 bg-[#090b0f] text-[12px] text-white outline-none focus:bg-[#0d1118]"
          />
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            data-testid="settings-save-project"
            onClick={onSaveProject}
            className="h-9 tc-key-blue text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Save size={14} strokeWidth={2.2} />
            <span>حفظ المشروع</span>
          </button>
          <button
            type="button"
            data-testid="settings-open-project"
            onClick={onOpenProject}
            className="h-9 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <FolderOpen size={14} strokeWidth={2.2} />
            <span>فتح مشروع</span>
          </button>
        </div>

        <button
          type="button"
          data-testid="settings-on-air-lock"
          aria-pressed={onAirLocked}
          onClick={toggleOnAirLocked}
          className={`w-full h-9 px-3 text-[11px] font-bold flex items-center justify-between cursor-pointer transition-colors ${
            onAirLocked ? 'tc-key-orange' : 'tc-key-off'
          }`}
        >
          <span className="flex items-center gap-1.5">
            {onAirLocked ? <ShieldAlert size={14} strokeWidth={2.3} /> : <Shield size={14} strokeWidth={2.1} />}
            <span>
              قفل وضع الهواء <span dir="ltr" className="inline-block font-mono text-[10px]">(On-Air Lock)</span>
            </span>
          </span>
          <span>{onAirLocked ? 'مفعّل' : 'مفتوح'}</span>
        </button>

        <button
          type="button"
          data-testid="settings-export-diagnostics"
          onClick={onExportDiagnostics}
          className="w-full h-9 px-3 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <Download size={14} strokeWidth={2.2} />
          <span>
            تصدير حزمة التشخيص <span dir="ltr" className="inline-block font-mono text-[10px]">(Air-Log)</span>
          </span>
        </button>

        {onOpenPreShowCheck && (
          <button
            type="button"
            data-testid="settings-preshow-check"
            onClick={onOpenPreShowCheck}
            className="w-full h-9 px-3 tc-key-green text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <ClipboardCheck size={14} strokeWidth={2.2} />
            <span>فحص جاهزية ما قبل البث</span>
          </button>
        )}

        {onOpenFirstRunSetup && (
          <button
            type="button"
            data-testid="settings-first-run-setup"
            onClick={onOpenFirstRunSetup}
            className="w-full h-9 px-3 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Sparkles size={14} strokeWidth={2.2} className="text-[#38bdf8]" />
            <span>معالج إعداد CasparCG وNDI</span>
          </button>
        )}

        {onToggleStudioClock && (
          <button
            type="button"
            data-testid="settings-studio-clock-toggle"
            aria-pressed={Boolean(showStudioClock)}
            onClick={onToggleStudioClock}
            className={`w-full h-9 px-3 text-[11px] font-bold flex items-center justify-between cursor-pointer ${
              showStudioClock ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Clock size={14} strokeWidth={2.2} />
              <span>ساعة الاستوديو المرجعية</span>
            </span>
            <span>{showStudioClock ? 'ظاهرة' : 'مخفية'}</span>
          </button>
        )}

        {managedBridgeStatus && (
          <div className="p-2.5 bg-[#0a0d12] space-y-2">
            <div className="flex items-center justify-between gap-2 text-[11px]">
              <span className="text-[#9aa3b4] font-semibold">الجسر المدمج (Desktop)</span>
              <span
                className={`font-mono font-bold ${
                  managedBridgeStatus.running ? 'text-[#22c55e]' : 'text-[#f59e0b]'
                }`}
              >
                {managedBridgeStatus.running ? 'RUNNING' : 'STOPPED'}
              </span>
            </div>
            <div className="text-[10px] font-mono text-[#7c8799] flex items-center justify-between gap-2" dir="ltr">
              <span className="truncate">{managedBridgeStatus.bridgeUrl}</span>
              <span>
                CH {managedBridgeStatus.casparChannel}
                {managedBridgeStatus.nodeRuntime ? ` · ${managedBridgeStatus.nodeRuntime.toUpperCase()}` : ''}
              </span>
            </div>
            {managedBridgeStatus.lastError && (
              <div className="text-[10px] text-[#fca5a5] leading-snug" dir="ltr">
                {managedBridgeStatus.lastError}
              </div>
            )}
            {onRestartManagedBridge && (
              <button
                type="button"
                data-testid="settings-restart-bridge"
                onClick={onRestartManagedBridge}
                className="w-full h-8 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <RefreshCw size={13} strokeWidth={2.2} />
                <span>إعادة تشغيل الجسر</span>
              </button>
            )}
          </div>
        )}

        {projectActionNotice && (
          <div
            role="status"
            data-testid="settings-project-notice"
            className="px-2.5 py-1.5 bg-[#0a1628] text-[11px] text-[#bfdbfe] leading-snug"
          >
            {projectActionNotice}
          </div>
        )}
      </section>

      <section dir="rtl" className="pt-3 border-t border-[#1c212c] space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-[12px] font-bold text-[#e2e8f0]">
              {APP_RELEASE_INFO.brandAr} · الإصدار والتحديثات
            </h3>
            <p className="text-[11px] font-mono text-[#7c8799] tabular-nums" dir="ltr">
              {APP_RELEASE_INFO.brandEn} {APP_RELEASE_INFO.releaseTag}
            </p>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          {onOpenUpdates && (
            <button
              type="button"
              onClick={onOpenUpdates}
              className="h-9 tc-key-blue text-[11px] font-bold cursor-pointer"
            >
              فحص التحديثات
            </button>
          )}
          {onOpenWelcome && (
            <button
              type="button"
              onClick={onOpenWelcome}
              className="h-9 tc-key-off text-[11px] font-bold cursor-pointer"
            >
              الواجهة الترحيبية
            </button>
          )}
        </div>
      </section>
    </div>
  );
}
