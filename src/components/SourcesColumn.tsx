import { useEffect, useRef, useState } from 'react';
import { slotsEqual } from '../utils/equality';
import {
  ArrowUpToLine,
  Columns3,
  Crown,
  GripVertical,
  Keyboard,
  Lock,
  Maximize2,
  Mic,
  MicOff,
  Monitor,
  Plus,
  Rows2,
  Snowflake,
  Tv,
  Type,
  Video,
  VideoOff,
  WifiOff,
} from 'lucide-react';
import { getActiveHostIds, useStudioStore } from '../store/useStudioStore';
import { layoutSupportsHero } from '../utils/layoutEngine';
import { resolveSlotTag, SOURCE_TAG_META } from '../utils/sourceTags';
import {
  evaluateSourceSwap,
  getActiveDraggedSlotId,
  setActiveDraggedSlotId,
  SLOT_DRAG_MIME,
  SwapEvaluation,
} from '../utils/swapRules';
import { ViewMode } from '../types';

interface SourcesColumnProps {
  width: number;
  isHalfQuarterLocked: boolean;
  onToggleHalfQuarterLock: () => void;
}

const VIEW_MODES: { id: ViewMode; title: string; Icon: typeof Rows2 }[] = [
  { id: 'dual', title: 'Dual PGM / PVW', Icon: Rows2 },
  { id: 'preview', title: 'Preview Only', Icon: Monitor },
  { id: 'program', title: 'Program Only', Icon: Tv },
];

const SHORTCUTS = [
  { key: 'Space', label: 'TAKE' },
  { key: '1–9', label: 'Hero' },
  { key: 'G', label: 'Guides' },
  { key: 'R', label: 'Revert PVW' },
  { key: 'L', label: 'Auto-Hero' },
  { key: 'Esc', label: 'Exit OUT' },
];

/**
 * Middle column ("sources"):
 *   - Top row: Large Ross/TriCaster utility icons (Dual/PVW/PGM views, Shortcuts, Fullscreen OUT)
 *   - Header row: SOURCES count + Add button
 *   - Vertical cards with fixed 36x36 hardware squares aligned toward the monitors
 */
export function SourcesColumn({
  width,
  isHalfQuarterLocked,
  onToggleHalfQuarterLock,
}: SourcesColumnProps) {
  const {
    preview,
    program,
    viewMode,
    setViewMode,
    setCleanOutputModal,
    selectedSlotId,
    setSelectedSlotId,
    toggleSlotEnabled,
    setHeroSlot,
    toggleSlotMicLive,
    toggleSlotLowerThird,
    setAllSlotsLowerThird,
    directTakeSlot,
    addSlot,
    swapSlots,
    frozenSlots,
    staleSlots,
  } = useStudioStore();

  const [showKeys, setShowKeys] = useState(false);
  const [popPos, setPopPos] = useState<{ top: number; left: number } | null>(null);
  const [dragSlotId, setDragSlotId] = useState<number | null>(null);
  const [dropState, setDropState] = useState<{ targetId: number; eval: SwapEvaluation } | null>(null);
  const [swapToast, setSwapToast] = useState<{ text: string; ok: boolean } | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const keyBtnRef = useRef<HTMLButtonElement>(null);

  const showToast = (text: string, ok: boolean) => {
    setSwapToast({ text, ok });
    if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setSwapToast(null);
      toastTimerRef.current = null;
    }, 2800);
  };

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) window.clearTimeout(toastTimerRef.current);
    };
  }, []);

  useEffect(() => {
    if (!showKeys) return;
    const onOutside = (e: MouseEvent) => {
      if (popRef.current && !popRef.current.contains(e.target as Node)) {
        setShowKeys(false);
      }
    };
    const onResize = () => setShowKeys(false);
    window.addEventListener('mousedown', onOutside);
    window.addEventListener('resize', onResize);
    return () => {
      window.removeEventListener('mousedown', onOutside);
      window.removeEventListener('resize', onResize);
    };
  }, [showKeys]);

  const toggleKeysPopover = () => {
    if (!showKeys && keyBtnRef.current) {
      const rect = keyBtnRef.current.getBoundingClientRect();
      const popW = 192;
      const clampedLeft = Math.max(6, Math.min(rect.left, window.innerWidth - popW - 6));
      setPopPos({ top: rect.bottom + 6, left: clampedLeft });
    }
    setShowKeys((v) => !v);
  };

  const canUseHero = layoutSupportsHero(preview.layout);
  const liveCount = program.slots.filter((s) => s.enabled).length;
  const activeHostIds = getActiveHostIds(preview);
  const pvwLtCount = preview.slots.filter((s) => s.showLowerThird).length;
  const allLtEnabled =
    preview.slots.length > 0 && pvwLtCount === preview.slots.length;

  return (
    <section
      style={{ width }}
      className="relative shrink-0 bg-[#0c0f14] flex flex-col min-h-0 min-w-0 overflow-hidden"
    >
      {/* Broadcast Utility Bar — fixed 40×40 squares pinned to the RIGHT edge (unmoved when resizing Monitors | Sources) */}
      <div className="p-1.5 border-b border-[#1c212c] flex items-center justify-end gap-1.5 shrink-0">
        {VIEW_MODES.map(({ id, title, Icon }) => {
          const active = viewMode === id;
          return (
            <button
              key={id}
              onClick={() => setViewMode(id)}
              title={title}
              aria-label={title}
              className={`w-10 h-10 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
                active ? 'tc-key-blue' : 'tc-key-off'
              }`}
            >
              <Icon size={20} strokeWidth={2.2} />
            </button>
          );
        })}

        <button
          onClick={() => setCleanOutputModal(true)}
          title="Fullscreen Clean Output"
          aria-label="Fullscreen Output"
          className="w-10 h-10 shrink-0 tc-key-off flex items-center justify-center transition-colors cursor-pointer"
        >
          <Maximize2 size={19} strokeWidth={2.2} />
        </button>

        <div className="w-px h-6 bg-[#242b38] shrink-0" />

        <button
          onClick={onToggleHalfQuarterLock}
          title={
            isHalfQuarterLocked
              ? '1/2 · 1/4 · 1/4 Locked — click to unlock free splitter resizing'
              : 'Free resize unlocked — click to lock 1/2 · 1/4 · 1/4 proportions'
          }
          aria-label={
            isHalfQuarterLocked
              ? 'Unlock free splitter resizing'
              : 'Lock workspace to 1/2 · 1/4 · 1/4'
          }
          aria-pressed={isHalfQuarterLocked}
          className={`w-10 h-10 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
            isHalfQuarterLocked ? 'tc-key-blue' : 'tc-key-off'
          }`}
        >
          <Columns3 size={20} strokeWidth={2.2} />
        </button>

        <div className="shrink-0" ref={popRef}>
          <button
            ref={keyBtnRef}
            onClick={toggleKeysPopover}
            title="Keyboard shortcuts"
            aria-label="Keyboard shortcuts"
            className={`w-10 h-10 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${
              showKeys ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <Keyboard size={20} strokeWidth={2.2} />
          </button>

          {showKeys && popPos && (
            <div
              style={{ top: popPos.top, left: popPos.left }}
              className="fixed w-48 p-2.5 bg-[#0e1116] border border-[#2a3140] shadow-2xl space-y-1.5 z-50"
            >
              {SHORTCUTS.map((sc) => (
                <div key={sc.key} className="flex items-center justify-between text-[12px]">
                  <span className="text-[#9aa3b4] font-mono">{sc.label}</span>
                  <kbd className="px-1.5 py-0.5 bg-[#1a202c] font-mono text-[11px] font-bold text-[#f1f5f9]">
                    {sc.key}
                  </kbd>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Sources Header */}
      <div className="h-9 px-2.5 border-b border-[#191e28] flex items-center justify-between shrink-0">
        <div className="flex items-center gap-2">
          <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
            Sources
          </h2>
          <span className="text-[11px] font-mono font-semibold tabular-nums text-[#6d7789]">
            {liveCount}/{preview.slots.length}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setAllSlotsLowerThird(!allLtEnabled)}
            title={
              allLtEnabled
                ? 'تعطيل Lower-Third لجميع الأشخاص'
                : 'تفعيل Lower-Third لجميع الأشخاص'
            }
            aria-label={allLtEnabled ? 'Disable all lower thirds' : 'Enable all lower thirds'}
            aria-pressed={allLtEnabled}
            className={`h-7 px-2 flex items-center gap-1 text-[10px] font-mono font-bold cursor-pointer transition-colors ${
              allLtEnabled
                ? 'tc-key-blue'
                : pvwLtCount > 0 && preview.nameplate.showAll
                  ? 'tc-key-blue-standby'
                  : 'tc-key-off'
            }`}
          >
            <Type size={13} strokeWidth={2.6} />
            <span>{allLtEnabled ? 'OFF' : 'ALL'}</span>
          </button>

          <button
            onClick={addSlot}
            title="Add NDI source"
            aria-label="Add NDI source"
            className="w-7 h-7 tc-key-off flex items-center justify-center cursor-pointer"
          >
            <Plus size={16} strokeWidth={2.4} />
          </button>
        </div>
      </div>

      {/* Scrollable Vertical Card Stack (compact single-row strips) */}
      <div className="flex-1 overflow-y-auto p-1.5 space-y-1 custom-scroll">
        {preview.slots.map((slot) => {
          const pgmSlot = program.slots.find((p) => p.id === slot.id);
          const isLiveOnPgm = Boolean(pgmSlot && pgmSlot.enabled);
          const isHeroInPvw = preview.heroSlotId === slot.id && canUseHero;
          const isHeroDiff =
            (preview.heroSlotId === slot.id) !== (program.heroSlotId === slot.id);

          const isSelected = selectedSlotId === slot.id;
          const isLost = slot.signalStatus !== 'online';
          const isPending = !pgmSlot || !slotsEqual(slot, pgmSlot) || isHeroDiff;

          // Zero-stroke cool blue-slate surface fills for selected, live, armed, hover & active states
          const cardFillClass = isSelected
            ? 'bg-[#1f375b] hover:bg-[#26426d] active:bg-[#2d4e80]'
            : isLiveOnPgm
              ? 'bg-[#162033] hover:bg-[#1c2940] active:bg-[#22324d]'
              : slot.enabled
                ? 'bg-[#122630] hover:bg-[#17313d] active:bg-[#1c3c4a]'
                : 'bg-[#11151d] hover:bg-[#181e2b] active:bg-[#202838]';

          // 1. Camera: Green when enabled, Red when disabled
          const videoKeyClass = slot.enabled ? 'tc-key-green' : 'tc-key-red';
          const videoTitle = slot.enabled
            ? isLiveOnPgm
              ? 'Camera ON (live on PGM — click to disable in PVW)'
              : 'Camera ON in PVW (click to disable)'
            : isLiveOnPgm
              ? 'Camera OFF in PVW (still live on PGM — press TAKE to apply)'
              : 'Camera OFF (click to enable in PVW)';

          // 2. Hero Crown: Yellow when active, Dim matte when inactive
          const heroKeyClass = !canUseHero
            ? 'tc-key-off opacity-35 cursor-not-allowed'
            : isHeroInPvw
              ? 'tc-key-yellow'
              : 'tc-key-off';

          // 3. Mic (direct live to PGM): White when active, Dim when muted
          const liveMicMode = isLiveOnPgm && pgmSlot ? pgmSlot.audioMode : slot.audioMode;
          const isMicActive = liveMicMode !== 'mute';
          const micKeyClass = isMicActive ? 'tc-key-white' : 'tc-key-off';
          const micTitle = isMicActive
            ? isLiveOnPgm
              ? `MIC ON (${liveMicMode.toUpperCase()}) on PGM — click to mute live`
              : `MIC ON (${liveMicMode.toUpperCase()}) — click to mute`
            : isLiveOnPgm
              ? 'MIC MUTED on PGM — click to unmute live'
              : 'MIC MUTED — click to unmute';

          // 4. Lower-Third (T): Blue when ON, Striped Red when queued OFF while live on PGM
          const isLtLiveOnPgm = Boolean(pgmSlot?.showLowerThird && program.nameplate.showAll);
          const isLtOnPvw = slot.showLowerThird && preview.nameplate.showAll;
          const ltKeyClass = isLtLiveOnPgm && !slot.showLowerThird
            ? 'tc-key-red-cut'
            : isLtOnPvw
              ? 'tc-key-blue'
              : slot.showLowerThird
                ? 'tc-key-blue-standby'
                : 'tc-key-off';
          const ltTitle = isLtLiveOnPgm && !slot.showLowerThird
            ? 'الاسم ظاهر على PGM ومجدول للإخفاء — اضغط لإعادة تفعيله'
            : isLtOnPvw
              ? 'Lower-Third مفعّل في المعاينة (اضغط لتعطيله)'
              : slot.showLowerThird
                ? 'الاسم مجهّز — البوابة الرئيسية T مغلقة (فعّل زر T بين الشاشتين لإظهاره)'
                : 'Lower-Third معطّل (اضغط لتفعيله)';

          // 5. Direct Push to PGM: Orange when actionable, Dim when live & synced
          const takeEnabled = isPending || !isLiveOnPgm;
          const takeKeyClass = takeEnabled ? 'tc-key-orange' : 'tc-key-off opacity-45';
          const takeTitle = isPending
            ? 'Push pending change directly to PGM'
            : !isLiveOnPgm
              ? 'Push source directly ON AIR to PGM'
              : 'Synced & live on PGM';

          const isDraggingThis = dragSlotId === slot.id;
          const isDropTarget = dropState?.targetId === slot.id;
          const dropClass = isDropTarget
            ? dropState.eval.allowed
              ? 'ring-2 ring-inset ring-[#3b82f6] bg-[#172c4d]'
              : 'ring-2 ring-inset ring-[#ef4444] bg-[#36161b]'
            : cardFillClass;

          return (
            <div
              key={slot.id}
              draggable
              onDragStart={(e) => {
                setDragSlotId(slot.id);
                setActiveDraggedSlotId(slot.id);
                e.dataTransfer.effectAllowed = 'move';
                e.dataTransfer.setData(SLOT_DRAG_MIME, String(slot.id));
              }}
              onDragOver={(e) => {
                const sourceId = dragSlotId ?? getActiveDraggedSlotId();
                if (sourceId === null || sourceId === slot.id) return;
                e.preventDefault();
                const evaluation = evaluateSourceSwap(preview, sourceId, slot.id);
                e.dataTransfer.dropEffect = evaluation.allowed ? 'move' : 'none';
                setDropState((prev) =>
                  prev &&
                  prev.targetId === slot.id &&
                  prev.eval.allowed === evaluation.allowed &&
                  prev.eval.reason === evaluation.reason &&
                  prev.eval.label === evaluation.label
                    ? prev
                    : { targetId: slot.id, eval: evaluation },
                );
              }}
              onDragLeave={(e) => {
                if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                setDropState((prev) => (prev?.targetId === slot.id ? null : prev));
              }}
              onDrop={(e) => {
                e.preventDefault();
                const raw = e.dataTransfer.getData(SLOT_DRAG_MIME);
                const parsed = raw ? Number(raw) : NaN;
                const sourceId = Number.isFinite(parsed) ? parsed : (dragSlotId ?? getActiveDraggedSlotId());
                setDragSlotId(null);
                setDropState(null);
                setActiveDraggedSlotId(null);
                if (sourceId === null || sourceId === slot.id) return;
                const result = swapSlots(sourceId, slot.id);
                if (result.allowed) {
                  const extra = result.label === 'تبديل + الرئيسي' ? ' (مع الرئيسي)' : '';
                  showToast(`تم تبديل #${sourceId} ↔ #${slot.id}${extra}`, true);
                } else {
                  showToast(result.reason ?? 'لا يمكن تبديل هذين المصدرين وفق قوانين البث', false);
                }
              }}
              onDragEnd={() => {
                setDragSlotId(null);
                setDropState(null);
                setActiveDraggedSlotId(null);
              }}
              onClick={() => setSelectedSlotId(slot.id)}
              title="اسحب وأفلت لتبديل الموقع مع مصدر آخر"
              className={`relative transition-colors duration-150 cursor-grab active:cursor-grabbing ${dropClass} ${
                isDraggingThis ? 'opacity-45' : ''
              }`}
            >
              {isDropTarget && (
                <div
                  dir="rtl"
                  className={`pointer-events-none absolute top-0 left-1/2 -translate-x-1/2 z-20 px-1.5 py-0.5 text-[10px] font-bold leading-none whitespace-nowrap shadow-lg ${
                    dropState.eval.allowed
                      ? 'bg-[#2563eb] text-white'
                      : 'bg-[#dc2626] text-white'
                  }`}
                >
                  {dropState.eval.allowed ? (dropState.eval.label ?? 'تبديل') : 'ممنوع'}
                </div>
              )}
              {/* Single Compact Row (LTR): Left = 5 Hardware Buttons | Right (RTL) = # · Tag · Name */}
              <div
                dir="ltr"
                className="px-1.5 py-1.5 flex items-center justify-between gap-2 min-w-0"
              >
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSlotEnabled(slot.id);
                    }}
                    title={videoTitle}
                    aria-label={`Camera ${slot.name}`}
                    className={`w-7 h-7 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${videoKeyClass}`}
                  >
                    {slot.enabled ? (
                      <Video size={15} strokeWidth={2.3} />
                    ) : (
                      <VideoOff size={15} strokeWidth={2.3} />
                    )}
                  </button>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!canUseHero) return;
                      setHeroSlot(slot.id);
                    }}
                    disabled={!canUseHero}
                    title={
                      !canUseHero
                        ? `Hero not used in "${preview.layout}" layout`
                        : isHeroInPvw
                          ? 'Hero ON (click to deactivate)'
                          : 'Hero OFF (click to activate)'
                    }
                    aria-label={`Hero ${slot.name}`}
                    className={`w-7 h-7 shrink-0 flex items-center justify-center transition-colors ${
                      canUseHero ? 'cursor-pointer' : ''
                    } ${heroKeyClass}`}
                  >
                    <Crown
                      size={15}
                      strokeWidth={2.3}
                      fill={isHeroInPvw ? 'currentColor' : 'none'}
                    />
                  </button>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSlotMicLive(slot.id);
                    }}
                    title={micTitle}
                    aria-label={`Mic ${isMicActive ? 'on' : 'muted'} ${slot.name}`}
                    className={`w-7 h-7 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${micKeyClass}`}
                  >
                    {isMicActive ? (
                      <Mic size={15} strokeWidth={2.3} />
                    ) : (
                      <MicOff size={15} strokeWidth={2.2} />
                    )}
                  </button>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSlotLowerThird(slot.id);
                    }}
                    title={ltTitle}
                    aria-label={`Lower-Third ${slot.showLowerThird ? 'on' : 'off'} ${slot.name}`}
                    aria-pressed={slot.showLowerThird}
                    className={`w-7 h-7 shrink-0 flex items-center justify-center transition-colors cursor-pointer ${ltKeyClass}`}
                  >
                    <Type size={15} strokeWidth={2.7} />
                  </button>

                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!takeEnabled) return;
                      directTakeSlot(slot.id);
                    }}
                    disabled={!takeEnabled}
                    title={takeTitle}
                    aria-label={`Direct TAKE ${slot.name}`}
                    className={`w-7 h-7 shrink-0 flex items-center justify-center transition-colors disabled:cursor-not-allowed ${
                      takeEnabled ? 'cursor-pointer' : ''
                    } ${takeKeyClass}`}
                  >
                    <ArrowUpToLine size={15} strokeWidth={2.4} />
                  </button>
                </div>

                {/* Source Identity (RTL): from right [Grip] -> [#] -> [Tag Icon] -> [Source Name] */}
                <div dir="rtl" className="flex items-center gap-1.5 min-w-0 flex-1">
                  <GripVertical
                    size={12}
                    strokeWidth={2.2}
                    className="text-[#4b5563] shrink-0"
                    aria-hidden="true"
                  />
                  <span className="w-[22px] h-[22px] bg-white text-[#07090d] text-[12px] font-mono font-black tabular-nums leading-none flex items-center justify-center shrink-0">
                    {slot.id}
                  </span>

                  {(() => {
                    const tag = resolveSlotTag(slot, activeHostIds);
                    const meta = SOURCE_TAG_META[tag];
                    const TagIcon = meta.Icon;
                    return (
                      <span
                        title={meta.title}
                        aria-label={meta.title}
                        className={`w-[22px] h-[22px] flex items-center justify-center shrink-0 ${meta.badgeClass}`}
                      >
                        <TagIcon size={tag === 'host' ? 13 : 15} strokeWidth={2.4} />
                      </span>
                    );
                  })()}

                  <span
                    className="text-[13px] font-semibold text-[#f1f5f9] truncate flex-1 min-w-0 leading-none text-right"
                    dir="auto"
                    title={slot.name || `IN ${slot.id}`}
                  >
                    {slot.name || `IN ${slot.id}`}
                  </span>
                  {(frozenSlots[slot.id] || staleSlots[slot.id] || slot.frozenTest) && (
                    <span
                      title={
                        staleSlots[slot.id]
                          ? 'انقطع وصول الإطارات (Stale Feed)'
                          : 'إشارة متجمدة (Frozen Frame)'
                      }
                      className="shrink-0"
                    >
                      <Snowflake
                        size={12}
                        strokeWidth={2.5}
                        className={staleSlots[slot.id] ? 'text-[#f87171]' : 'text-[#fbbf24]'}
                      />
                    </span>
                  )}
                  {slot.sourceLocked && (
                    <Lock size={12} strokeWidth={2.4} className="text-[#eab308] shrink-0" />
                  )}
                  {isLost && <WifiOff size={13} className="text-[#ef4444] shrink-0" />}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* Inline swap / rule feedback toast */}
      {swapToast && (
        <div
          dir="rtl"
          role="status"
          className={`pointer-events-none absolute bottom-2 inset-x-2 z-40 px-2.5 py-2 text-[11px] font-semibold leading-snug shadow-2xl border-r-[3px] ${
            swapToast.ok
              ? 'bg-[#0f1f38] text-[#dbeafe] border-[#3b82f6]'
              : 'bg-[#2a1116] text-[#fee2e2] border-[#ef4444]'
          }`}
        >
          {swapToast.text}
        </div>
      )}
    </section>
  );
}
