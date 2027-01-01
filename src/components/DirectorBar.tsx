import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDownToLine,
  ArrowUpDown,
  ArrowUpToLine,
  ChevronRight,
  FastForward,
  GitCompare,
  Grid3x3,
  Lock,
  PanelBottom,
  Redo2,
  RotateCcw,
  Scan,
  Scissors,
  Send,
  Shield,
  ShieldAlert,
  Type,
  Undo2,
  Unlock,
  Waves,
  Zap,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { hasPendingNamesChanges } from '../panels/NamesPanel';
import {
  evaluatePreTakeGuardrails,
  getNextRundownIndex,
  PreTakeWarning,
} from '../utils/broadcastHelpers';
import { SafeZoneProfile, TransitionStyle } from '../types';

const TRANSITIONS: { id: TransitionStyle; title: string; Icon: typeof Scissors }[] = [
  { id: 'cut', title: 'Cut (0f)', Icon: Scissors },
  { id: 'snappy', title: 'Quick (10f)', Icon: FastForward },
  { id: 'smooth', title: 'Smooth (18f)', Icon: Waves },
];

const SAFE_ZONES: { id: SafeZoneProfile; title: string; Icon: typeof Scan }[] = [
  { id: 'full', title: 'Full 16:9', Icon: Scan },
  { id: 'broadcast-90', title: 'Safe 90%', Icon: Shield },
  { id: 'news-ticker', title: 'Ticker 200px', Icon: PanelBottom },
];

/**
 * 3-zone Ross/TriCaster action strip between PGM and PREVIEW:
 * - Left:   Safe guides & frame zones
 * - Center: Primary switching (TAKE, Revert, Transitions)
 * - Right:  Lower-Third master T, Push/Pull PGM, Continuous Live Sync, Auto-Hero lock
 */
export function DirectorBar() {
  const {
    program,
    preview,
    isDirty,
    transitionStyle,
    setTransitionStyle,
    directMode,
    setDirectMode,
    showGuides,
    setShowGuides,
    updateGeometry,
    updateNameplate,
    directPushNamesToProgram,
    setProgramNamesLive,
    take,
    resetPreview,
    setManualOrder,
    past,
    future,
    undo,
    redo,
    autoHero,
    toggleAutoHeroLock,
    rundown,
    activeRundownIndex,
    loadNextRundownItem,
    setActiveTab,
    setSelectedSlotId,
    onAirLocked,
    toggleOnAirLocked,
    lastLockWarning,
    clearLockWarning,
  } = useStudioStore();
  const [guardrailWarnings, setGuardrailWarnings] = useState<PreTakeWarning[] | null>(null);
  const canUndo = past.length > 0;
  const canRedo = future.length > 0;

  const pgmNamesOn = program.nameplate.showAll;
  const pvwNamesOn = preview.nameplate.showAll;
  const namesPending = useMemo(
    () => hasPendingNamesChanges(preview, program),
    [preview, program],
  );
  const preTakeCheck = useMemo(() => evaluatePreTakeGuardrails(preview), [preview]);
  const nextCueIdx = useMemo(
    () => getNextRundownIndex(activeRundownIndex, rundown.length, false),
    [activeRundownIndex, rundown.length],
  );
  const nextCue = nextCueIdx !== null ? rundown[nextCueIdx] : null;
  const canAdvanceCue =
    rundown.length > 0 &&
    nextCueIdx !== null &&
    (activeRundownIndex === null || nextCueIdx > activeRundownIndex);
  const canRevert = isDirty && !directMode;

  const handleTakeClick = () => {
    if (!preTakeCheck.canTakeCleanly) {
      setGuardrailWarnings(preTakeCheck.warnings);
      return;
    }
    setGuardrailWarnings(null);
    take();
  };

  const handleForceTake = () => {
    setGuardrailWarnings(null);
    take();
  };

  const handleFixWarning = (slotId: number) => {
    setSelectedSlotId(slotId);
    setActiveTab('names');
    setGuardrailWarnings(null);
  };

  const handlePushOrPullNames = () => {
    if (namesPending) {
      directPushNamesToProgram();
    } else if (pgmNamesOn) {
      setProgramNamesLive(false);
    } else {
      setProgramNamesLive(true);
    }
  };

  const pushPullTitle = namesPending
    ? 'دفع تغييرات الأسماء من المعاينة إلى البث (PGM)'
    : pgmNamesOn
      ? 'سحب وإخفاء الأسماء من البث (PGM)'
      : 'دفع وإظهار الأسماء على البث (PGM)';

  const pushPullKeyClass = namesPending
    ? 'tc-key-orange'
    : pgmNamesOn
      ? 'tc-key-red'
      : 'tc-key-off';

  return (
    <div className="shrink-0 bg-[#0e1116]">
      <div className="py-1 px-1.5 flex items-center justify-between gap-1.5 whitespace-nowrap overflow-x-auto">
      {/* Left zone: Guides, Safe Frame Zones & Manual Order */}
      <div className="flex items-center justify-start gap-1 shrink-0">
        <button
          onClick={() => setShowGuides(!showGuides)}
          title="Safe guides (G)"
          aria-label="Safe guides"
          className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
            showGuides ? 'tc-key-blue' : 'tc-key-off'
          }`}
        >
          <Grid3x3 size={19} strokeWidth={2.2} />
        </button>

        {SAFE_ZONES.map(({ id, title, Icon }) => {
          const dynamicTitle =
            id === 'news-ticker'
              ? `Ticker Zone (${preview.geometry.tickerHeight ?? 200}px)`
              : title;
          return (
            <button
              key={id}
              onClick={() => updateGeometry({ safeZone: id })}
              title={dynamicTitle}
              aria-label={dynamicTitle}
              className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
                preview.geometry.safeZone === id ? 'tc-key-blue' : 'tc-key-off'
              }`}
            >
              <Icon size={18} strokeWidth={2.2} />
            </button>
          );
        })}

        <button
          onClick={() => setManualOrder(!preview.manualOrder)}
          title={
            preview.manualOrder
              ? 'الترتيب الحر اليدوي مفعّل: السحب والإفلات يبدّل مواضع النوافذ فعلياً'
              : 'الترتيب التلقائي حسب الدور: اضغط لتفعيل الترتيب الحر اليدوي'
          }
          aria-label="Toggle manual free slot ordering"
          aria-pressed={Boolean(preview.manualOrder)}
          className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
            preview.manualOrder ? 'tc-key-yellow' : 'tc-key-off'
          }`}
        >
          <ArrowUpDown size={18} strokeWidth={2.3} />
        </button>
      </div>

      {/* Center zone: Switching (Undo, Redo, TAKE, Revert, Transitions) */}
      <div className="flex items-center justify-center gap-1 shrink-0">
        <button
          onClick={undo}
          disabled={!canUndo}
          title="تراجع (Ctrl+Z)"
          aria-label="Undo"
          className="w-9 h-9 tc-key-off flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Undo2 size={18} strokeWidth={2.2} />
        </button>

        <button
          onClick={redo}
          disabled={!canRedo}
          title="إعادة (Ctrl+Y)"
          aria-label="Redo"
          className="w-9 h-9 tc-key-off flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed"
        >
          <Redo2 size={18} strokeWidth={2.2} />
        </button>

        <button
          onClick={handleTakeClick}
          disabled={directMode || !isDirty}
          title={
            !preTakeCheck.canTakeCleanly
              ? `يوجد ${preTakeCheck.warnings.length} تنبيه قبل البث — اضغط للمراجعة أو المتابعة`
              : isDirty
                ? 'TAKE Preview to PGM (Space)'
                : 'PVW matches PGM'
          }
          aria-label="TAKE Preview to Program"
          className={`h-9 px-3 text-[11px] font-mono font-bold tracking-widest flex items-center gap-1.5 shrink-0 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
            isDirty && !directMode
              ? preTakeCheck.canTakeCleanly
                ? 'tc-key-red'
                : 'tc-key-orange'
              : 'tc-key-off'
          }`}
        >
          {isDirty && !directMode && !preTakeCheck.canTakeCleanly ? (
            <AlertTriangle size={15} strokeWidth={2.4} />
          ) : (
            <Send size={16} strokeWidth={2.3} />
          )}
          <span>TAKE</span>
        </button>

        {rundown.length > 0 && (
          <button
            type="button"
            onClick={() => {
              setGuardrailWarnings(null);
              loadNextRundownItem();
            }}
            disabled={!canAdvanceCue}
            data-testid="director-next-cue"
            title={
              canAdvanceCue && nextCue
                ? `تجهيز الفقرة التالية في PVW: ${nextCue.title}`
                : 'لا توجد فقرة تالية في التسلسل'
            }
            aria-label="الفقرة التالية في تسلسل البرنامج"
            className={`h-9 px-2 text-[10px] font-mono font-bold flex items-center gap-0.5 shrink-0 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
              canAdvanceCue ? 'tc-key-green' : 'tc-key-off'
            }`}
          >
            <span>NEXT</span>
            <ChevronRight size={14} strokeWidth={2.4} />
          </button>
        )}

        <button
          onClick={resetPreview}
          disabled={!canRevert}
          title="Revert Preview to live PGM (R)"
          aria-label="Revert Preview to PGM"
          className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer disabled:opacity-30 disabled:cursor-not-allowed ${
            canRevert ? 'tc-key-blue' : 'tc-key-off'
          }`}
        >
          <RotateCcw size={18} strokeWidth={2.2} />
        </button>

        {TRANSITIONS.map(({ id, title, Icon }) => (
          <button
            key={id}
            onClick={() => setTransitionStyle(id)}
            title={title}
            aria-label={title}
            className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              transitionStyle === id ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <Icon size={18} strokeWidth={2.2} />
          </button>
        ))}
      </div>

      {/* Right zone: Lower-Thirds (T), Push/Pull PGM, Continuous Live Mode, Auto-Hero */}
      <div className="flex items-center justify-end gap-1 shrink-0">
        <button
          onClick={() => updateNameplate({ showAll: !pvwNamesOn })}
          title={
            pgmNamesOn && !pvwNamesOn
              ? 'الأسماء ظاهرة على PGM ومجدولة للإخفاء في PVW'
              : pvwNamesOn
                ? 'إخفاء Lower-Thirds في المعاينة (PVW)'
                : 'إظهار Lower-Thirds في المعاينة (PVW)'
          }
          aria-label="Toggle lower thirds"
          className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
            pgmNamesOn
              ? !pvwNamesOn
                ? 'tc-key-red-cut'
                : 'tc-key-red'
              : pvwNamesOn
                ? 'tc-key-green'
                : 'tc-key-off'
          }`}
        >
          <Type size={19} strokeWidth={2.6} />
        </button>

        <button
          onClick={handlePushOrPullNames}
          title={pushPullTitle}
          aria-label={pushPullTitle}
          className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${pushPullKeyClass}`}
        >
          {!namesPending && pgmNamesOn ? (
            <ArrowDownToLine size={18} strokeWidth={2.4} />
          ) : (
            <ArrowUpToLine size={18} strokeWidth={2.4} />
          )}
        </button>

        <button
          onClick={() => setDirectMode(!directMode)}
          title={
            directMode
              ? 'بث مستمر مفعّل: أي تفعيل يمر فوراً من المعاينة إلى PGM'
              : 'وضع التحضير الآمن: التفعيلات تبقى في المعاينة حتى الدفع إلى PGM'
          }
          aria-label="Toggle continuous live sync to PGM"
          aria-pressed={directMode}
          className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
            directMode ? 'tc-key-blue' : 'tc-key-off'
          }`}
        >
          {directMode ? <Zap size={18} strokeWidth={2.3} /> : <GitCompare size={18} strokeWidth={2.2} />}
        </button>

        {autoHero.enabled && (
          <button
            onClick={toggleAutoHeroLock}
            title={autoHero.locked ? 'Unlock Auto-Hero (L)' : 'Lock Auto-Hero (L)'}
            aria-label="Toggle Auto-Hero lock"
            className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
              autoHero.locked ? 'tc-key-blue' : 'tc-key-green'
            }`}
          >
            {autoHero.locked ? <Lock size={18} strokeWidth={2.2} /> : <Unlock size={18} strokeWidth={2.2} />}
          </button>
        )}

        <button
          type="button"
          data-testid="director-on-air-lock"
          onClick={toggleOnAirLocked}
          aria-pressed={onAirLocked}
          aria-label="On-Air Safe Lock"
          title={
            onAirLocked
              ? 'قفل وضع الهواء مفعّل: يحظر الحذف وتعديل القناة/المقاس ومحو القنوات'
              : 'تفعيل قفل وضع الهواء لحماية البث من التعديلات الخاطئة'
          }
          className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors cursor-pointer ${
            onAirLocked ? 'tc-key-orange' : 'tc-key-off'
          }`}
        >
          {onAirLocked ? (
            <ShieldAlert size={18} strokeWidth={2.3} />
          ) : (
            <Shield size={18} strokeWidth={2.1} />
          )}
        </button>
      </div>
      </div>

      {/* Inline On-Air Lock Blocked Action Notice */}
      {lastLockWarning && (
        <div
          dir="rtl"
          role="status"
          data-testid="on-air-lock-notice"
          className="px-2 py-1 bg-[#2b1704] border-t border-[#ea580c]/70 flex items-center justify-between gap-2 text-[11px] text-[#fed7aa]"
        >
          <div className="flex items-center gap-1.5 min-w-0">
            <ShieldAlert size={13} className="text-[#fb923c] shrink-0" />
            <span className="truncate font-medium">{lastLockWarning}</span>
          </div>
          <button
            type="button"
            onClick={clearLockWarning}
            className="h-6 px-2 bg-[#431407] hover:bg-[#7c2d12] text-[#ffedd5] text-[10px] font-bold cursor-pointer shrink-0"
          >
            إغلاق
          </button>
        </div>
      )}

      {/* Inline Non-Blocking Pre-TAKE Guardrails Strip */}
      {guardrailWarnings && guardrailWarnings.length > 0 && (
        <div
          dir="rtl"
          role="alert"
          data-testid="pre-take-guardrails"
          className="px-2 py-1.5 bg-[#2a1705] border-t border-[#f59e0b]/70 flex flex-wrap items-center justify-between gap-2"
        >
          <div className="flex flex-col gap-0.5 min-w-0 flex-1">
            {guardrailWarnings.slice(0, 3).map((w, idx) => (
              <div key={`${w.code}-${w.slotId}-${idx}`} className="flex items-center gap-1.5 text-[10px] font-bold text-[#fde68a]">
                <AlertTriangle size={12} className="text-[#fbbf24] shrink-0" />
                <span className="truncate">{w.message}</span>
                <button
                  type="button"
                  onClick={() => handleFixWarning(w.slotId)}
                  className="px-1.5 py-0.5 bg-[#451a03] hover:bg-[#78350f] text-[#fcd34d] text-[9px] font-bold cursor-pointer shrink-0"
                >
                  إصلاح
                </button>
              </div>
            ))}
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              data-testid="guardrail-force-take"
              onClick={handleForceTake}
              className="h-7 px-2.5 tc-key-red text-[10px] font-bold cursor-pointer"
            >
              متابعة TAKE
            </button>
            <button
              type="button"
              onClick={() => setGuardrailWarnings(null)}
              className="h-7 px-2 tc-key-off text-[10px] font-bold cursor-pointer"
            >
              إلغاء
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
