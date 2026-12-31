import { ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { ArrowLeftRight, Minus, Move, Plus, Radio, RotateCcw, Snowflake, WifiOff } from 'lucide-react';
import { SceneSnapshot, SlotConfig, SourceTag, TransitionStyle } from '../types';
import { computeStageLayout, getStageDimensions } from '../utils/layoutEngine';
import { resolveSlotTag } from '../utils/sourceTags';
import {
  evaluateSourceSwap,
  getActiveDraggedSlotId,
  setActiveDraggedSlotId,
  SLOT_DRAG_MIME,
  SwapEvaluation,
} from '../utils/swapRules';
import { getActiveHostIds, useStudioStore } from '../store/useStudioStore';
import { NameplateGraphic } from './NameplateGraphic';
import {
  getAnchorPositionStyle,
  resolveSlotLowerThirdState,
  TICKER_HEIGHT_PX,
} from '../utils/nameplateRenderer';
import { PipCorner } from '../types';

import {
  resolveAudioMeterLevel,
  resolveSlotAutoOutSeconds,
} from '../utils/broadcastHelpers';

export interface MonitorRuntimeState {
  useProxyFeeds: boolean;
  proxyFrames: Record<number, string>;
  frozenSlots: Record<number, boolean>;
  staleSlots: Record<number, boolean>;
  audioLevels?: Record<number, number>;
  audioSourceLevels?: Record<string, number>;
}

const EMPTY_BOOL_RECORD: Record<number, boolean> = {};
const EMPTY_STRING_RECORD: Record<number, string> = {};
const EMPTY_NUM_RECORD: Record<number, number> = {};
const EMPTY_SRC_NUM_RECORD: Record<string, number> = {};

interface StageMonitorProps {
  snapshot: SceneSnapshot;
  transitionStyle: TransitionStyle;
  showGuides?: boolean;
  cleanOutput?: boolean;
  overlayOnly?: boolean;
  monitorMode?: boolean;
  skipTransition?: boolean;
  runtimeState?: MonitorRuntimeState;
  namesTriggerId?: number;
  disableAutoOut?: boolean;
  tallyType?: 'pvw' | 'pgm';
  interactive?: boolean;
  selectedSlotId?: number | null;
  onSelectSlot?: (slotId: number) => void;
  onDoubleClickSlot?: (slotId: number) => void;
}

function getTransitionSpec(style: TransitionStyle) {
  if (style === 'cut') {
    return { ms: 0, easing: 'linear' };
  }
  if (style === 'snappy') {
    return { ms: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
  }
  return { ms: 560, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
}

function SlotMedia({
  slot,
  slotTag,
  zoneFitMode,
  globalFit,
  useProxyFeeds,
  proxyUrl,
}: {
  slot: SlotConfig;
  slotTag: SourceTag;
  zoneFitMode?: 'cover' | 'contain';
  globalFit: 'cover' | 'contain';
  useProxyFeeds: boolean;
  proxyUrl?: string;
}) {
  const [imgError, setImgError] = useState(false);

  const effectiveSrc = useProxyFeeds && proxyUrl ? proxyUrl : slot.imageUrl;

  useEffect(() => {
    setImgError(false);
  }, [effectiveSrc]);

  const effectiveFit = slot.fitMode ?? zoneFitMode ?? (slotTag === 'graphics' ? 'contain' : globalFit);
  const fitClass = effectiveFit === 'contain' ? 'object-contain bg-black' : 'object-cover';
  const panX = Math.max(0, Math.min(100, slot.panX ?? 50));
  const panY = Math.max(0, Math.min(100, slot.panY ?? 50));
  const zoom = Math.max(1, Math.min(2.5, slot.zoom ?? 1));
  const cropT = Math.max(0, Math.min(40, slot.cropTop ?? 0));
  const cropR = Math.max(0, Math.min(40, slot.cropRight ?? 0));
  const cropB = Math.max(0, Math.min(40, slot.cropBottom ?? 0));
  const cropL = Math.max(0, Math.min(40, slot.cropLeft ?? 0));
  const hasCrop = cropT > 0 || cropR > 0 || cropB > 0 || cropL > 0;
  const flipH = Boolean(slot.flipH);
  const bri = Math.max(50, Math.min(150, slot.brightness ?? 100));
  const con = Math.max(50, Math.min(150, slot.contrast ?? 100));
  const sat = Math.max(0, Math.min(200, slot.saturation ?? 100));
  const warmth = Math.max(-50, Math.min(50, slot.warmth ?? 0));
  const filters: string[] = [];
  if (bri !== 100) filters.push(`brightness(${bri}%)`);
  if (con !== 100) filters.push(`contrast(${con}%)`);
  if (sat !== 100) filters.push(`saturate(${sat}%)`);
  if (warmth > 0) filters.push(`sepia(${Math.round(warmth * 0.7)}%)`);
  else if (warmth < 0) filters.push(`hue-rotate(${Math.round(warmth * 0.45)}deg)`);

  const transforms: string[] = [];
  if (zoom > 1) transforms.push(`scale(${zoom})`);
  if (flipH) transforms.push('scaleX(-1)');

  if (effectiveSrc && !imgError) {
    return (
      <img
        src={effectiveSrc}
        alt={slot.name || slot.ndiSource}
        referrerPolicy="no-referrer"
        onError={() => setImgError(true)}
        style={{
          objectPosition: `${panX}% ${panY}%`,
          transformOrigin: `${panX}% ${panY}%`,
          transform: transforms.length > 0 ? transforms.join(' ') : undefined,
          clipPath: hasCrop ? `inset(${cropT}% ${cropR}% ${cropB}% ${cropL}%)` : undefined,
          filter: filters.length > 0 ? filters.join(' ') : undefined,
        }}
        className={`w-full h-full ${fitClass} select-none pointer-events-none`}
        draggable={false}
      />
    );
  }

  return (
    <div className="w-full h-full bg-[#131720] flex flex-col items-center justify-center gap-3 text-slate-400">
      <Radio className="w-16 h-16 opacity-30" strokeWidth={1.2} />
      <div className="text-2xl font-semibold text-slate-200">{slot.name || `Slot ${slot.id}`}</div>
      <div className="text-base font-mono text-slate-500">{slot.ndiSource || 'NO NDI SOURCE'}</div>
    </div>
  );
}

export function StageMonitor({
  snapshot,
  transitionStyle,
  showGuides = false,
  cleanOutput = false,
  overlayOnly = false,
  monitorMode = false,
  skipTransition = false,
  runtimeState,
  namesTriggerId = 0,
  disableAutoOut = false,
  tallyType,
  interactive = false,
  selectedSlotId = null,
  onSelectSlot,
  onDoubleClickSlot,
}: StageMonitorProps) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const updateSlot = useStudioStore((s) => s.updateSlot);
  const swapSlots = useStudioStore((s) => s.swapSlots);
  const storeFrozenSlots = useStudioStore((s) =>
    runtimeState ? EMPTY_BOOL_RECORD : s.frozenSlots,
  );
  const storeStaleSlots = useStudioStore((s) =>
    runtimeState ? EMPTY_BOOL_RECORD : s.staleSlots,
  );
  const storeUseProxyFeeds = useStudioStore((s) =>
    runtimeState ? false : s.useProxyFeeds,
  );
  const storeProxyFrames = useStudioStore((s) =>
    runtimeState ? EMPTY_STRING_RECORD : s.proxyFrames,
  );
  const storeAudioLevels = useStudioStore((s) =>
    runtimeState ? EMPTY_NUM_RECORD : s.audioLevels,
  );
  const storeAudioSourceLevels = useStudioStore((s) =>
    runtimeState ? EMPTY_SRC_NUM_RECORD : s.audioSourceLevels,
  );
  const frozenSlots = runtimeState ? runtimeState.frozenSlots : storeFrozenSlots;
  const staleSlots = runtimeState ? runtimeState.staleSlots : storeStaleSlots;
  const useProxyFeeds = runtimeState ? runtimeState.useProxyFeeds : storeUseProxyFeeds;
  const proxyFrames = runtimeState ? runtimeState.proxyFrames : storeProxyFrames;
  const audioLevels = runtimeState?.audioLevels ?? storeAudioLevels;
  const audioSourceLevels = runtimeState?.audioSourceLevels ?? storeAudioSourceLevels;
  const [scale, setScale] = useState(0.5);
  const [autoOutHiddenBySlot, setAutoOutHiddenBySlot] = useState<Record<number, boolean>>({});
  const [clockText, setClockText] = useState('');
  const [frameGuideMode, setFrameGuideMode] = useState(false);
  const [framePanMode, setFramePanMode] = useState(false);
  const [draggingSlotId, setDraggingSlotId] = useState<number | null>(null);
  const [swapDragId, setSwapDragId] = useState<number | null>(null);
  const [swapDrop, setSwapDrop] = useState<{ targetId: number; eval: SwapEvaluation } | null>(null);
  const [swapToast, setSwapToast] = useState<{ text: string; ok: boolean } | null>(null);
  const swapToastTimerRef = useRef<number | null>(null);
  const justDraggedRef = useRef(false);

  // Reset pan mode to safe Swap mode whenever selected slot changes
  useEffect(() => {
    setFramePanMode(false);
    setFrameGuideMode(false);
  }, [selectedSlotId]);

  const showSwapToast = (text: string, ok: boolean) => {
    setSwapToast({ text, ok });
    if (swapToastTimerRef.current !== null) window.clearTimeout(swapToastTimerRef.current);
    swapToastTimerRef.current = window.setTimeout(() => {
      setSwapToast(null);
      swapToastTimerRef.current = null;
    }, 2800);
  };

  useEffect(() => {
    return () => {
      if (swapToastTimerRef.current !== null) window.clearTimeout(swapToastTimerRef.current);
    };
  }, []);
  const dragRef = useRef<{
    slotId: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
    widthPx: number;
    heightPx: number;
    zoom: number;
    scale: number;
    moved: boolean;
  } | null>(null);

  useEffect(() => {
    if (!interactive) return;
    const onPointerMove = (e: PointerEvent) => {
      const d = dragRef.current;
      if (!d) return;
      const dxScreen = e.clientX - d.startX;
      const dyScreen = e.clientY - d.startY;
      if (!d.moved && Math.hypot(dxScreen, dyScreen) < 3) return;
      if (!d.moved) {
        d.moved = true;
        setDraggingSlotId(d.slotId);
      }
      const dx = dxScreen / Math.max(0.05, d.scale);
      const dy = dyScreen / Math.max(0.05, d.scale);
      const sensX = 100 / Math.max(120, d.widthPx * (0.65 + (d.zoom - 1) * 0.9));
      const sensY = 100 / Math.max(120, d.heightPx * (0.65 + (d.zoom - 1) * 0.9));
      const nextPanX = Math.max(0, Math.min(100, Number((d.startPanX - dx * sensX).toFixed(1))));
      const nextPanY = Math.max(0, Math.min(100, Number((d.startPanY - dy * sensY).toFixed(1))));
      updateSlot(d.slotId, { panX: nextPanX, panY: nextPanY });
    };
    const onPointerUp = () => {
      const d = dragRef.current;
      if (!d) return;
      if (d.moved) {
        justDraggedRef.current = true;
        window.setTimeout(() => {
          justDraggedRef.current = false;
        }, 80);
      }
      dragRef.current = null;
      setDraggingSlotId(null);
    };
    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [interactive, updateSlot]);

  const layout = useMemo(() => computeStageLayout(snapshot), [snapshot]);
  const stageDims = useMemo(() => getStageDimensions(snapshot.geometry), [snapshot.geometry]);
  const stageW = stageDims.width;
  const stageH = stageDims.height;
  const activeHostIds = useMemo(() => getActiveHostIds(snapshot), [snapshot]);
  const rawSpec = getTransitionSpec(transitionStyle);
  const ms = skipTransition ? 0 : rawSpec.ms;
  const easing = skipTransition ? 'linear' : rawSpec.easing;
  const { geometry, nameplate } = snapshot;

  // Per-slot Lower-third Auto-Out timers (active on Program / Clean Output only, never hides in Preview or Studio Designer)
  const autoOutSignature = useMemo(
    () =>
      snapshot.slots
        .map((sl) => `${sl.id}:${resolveSlotAutoOutSeconds(sl, nameplate)}:${sl.enabled ? 1 : 0}:${sl.showLowerThird ? 1 : 0}`)
        .join('|'),
    [snapshot.slots, nameplate],
  );
  useEffect(() => {
    setAutoOutHiddenBySlot({});
    if (interactive || disableAutoOut || !nameplate.showAll) return;

    const timers: number[] = [];
    snapshot.slots.forEach((slot) => {
      if (!slot.enabled) return;
      const secs = resolveSlotAutoOutSeconds(slot, nameplate);
      if (secs <= 0) return;
      const t = window.setTimeout(() => {
        setAutoOutHiddenBySlot((prev) =>
          prev[slot.id] ? prev : { ...prev, [slot.id]: true },
        );
      }, secs * 1000);
      timers.push(t);
    });

    return () => {
      timers.forEach((t) => window.clearTimeout(t));
    };
  }, [interactive, disableAutoOut, nameplate.showAll, namesTriggerId, autoOutSignature]);

  useEffect(() => {
    const updateScale = () => {
      if (!wrapperRef.current) return;
      const rect = wrapperRef.current.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const next = Math.min(rect.width / stageW, rect.height / stageH);
      setScale(next);
    };

    updateScale();
    const ro = new ResizeObserver(updateScale);
    if (wrapperRef.current) ro.observe(wrapperRef.current);
    window.addEventListener('resize', updateScale);
    return () => {
      ro.disconnect();
      window.removeEventListener('resize', updateScale);
    };
  }, [stageW, stageH]);

  // Live broadcast clock updater (only ticks when clock overlay is enabled)
  useEffect(() => {
    if (!nameplate.showClock) return;
    const formatNow = () => {
      const d = new Date();
      if (nameplate.clockFormat === '12h') {
        setClockText(
          d.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: true }),
        );
      } else {
        setClockText(
          d.toLocaleTimeString('en-GB', { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }),
        );
      }
    };
    formatNow();
    const id = window.setInterval(formatNow, 1000);
    return () => window.clearInterval(id);
  }, [nameplate.showClock, nameplate.clockFormat]);

  const outerFrameBorder =
    cleanOutput
      ? 'border-transparent'
      : tallyType === 'pgm'
        ? 'border-[#dc2626]'
        : tallyType === 'pvw'
          ? 'border-[#16a34a]'
          : 'border-[#232833]';

  const canvasBackground = overlayOnly
    ? cleanOutput
      ? 'transparent'
      : 'repeating-conic-gradient(#1a1e26 0% 25%, #12151b 0% 50%) 50% / 36px 36px'
    : geometry.transparentBg
      ? cleanOutput
        ? 'transparent'
        : 'repeating-conic-gradient(#1a1e26 0% 25%, #12151b 0% 50%) 50% / 36px 36px'
      : geometry.backgroundColor;

  const hasTopLeftOverlay = Boolean(
    (nameplate.showTitle && nameplate.programTitle.trim() && (nameplate.titleCorner ?? 'top-right') === 'top-left') ||
    (nameplate.showChannelBug && nameplate.channelBugText.trim() && nameplate.bugCorner === 'top-left') ||
    (nameplate.showClock && clockText && (nameplate.clockCorner ?? 'top-right') === 'top-left'),
  );

  return (
    <div className="flex flex-col w-full h-full min-h-0">
      {/* Aspect-fitted viewport */}
      <div
        ref={wrapperRef}
        className={`relative flex-1 min-h-0 w-full flex items-center justify-center overflow-hidden ${
          cleanOutput ? '' : `border-[4px] ${outerFrameBorder} bg-[#07080a]`
        }`}
      >
        <div
          style={{
            width: stageW * scale,
            height: stageH * scale,
          }}
          className="relative shrink-0"
        >
          {/* Exact logical canvas (supports custom LED wall dimensions) */}
          <div
            className="absolute top-0 left-0 origin-top-left overflow-hidden"
            style={{
              width: stageW,
              height: stageH,
              transform: `scale(${scale})`,
              background: canvasBackground,
            }}
          >
            {/* Dynamic NDI Video Windows */}
            {snapshot.slots.map((slot) => {
              const c = layout.slots[slot.id];
              if (!c) return null;

              const slotTag = resolveSlotTag(slot, activeHostIds);
              const isVisible = c.visible;
              const isSelected = interactive && selectedSlotId === slot.id;
              const widthPx = Math.max(1, c.px.width);
              const scaleFactor = nameplate.autoScale
                ? Math.max(0.46, Math.min(1.08, widthPx / 920))
                : 1;

              const effectiveMargin = Math.round(nameplate.margin * Math.max(0.55, scaleFactor));
              const slotLt = resolveSlotLowerThirdState(slot, nameplate);

              const shouldShowNameplate =
                isVisible &&
                c.state === 'live' &&
                nameplate.showAll &&
                !autoOutHiddenBySlot[slot.id] &&
                slotLt.hasAny;

              const tickerActive = Boolean(nameplate.showTicker && nameplate.tickerText?.trim());
              const slotBottomEdge = c.px.y + c.px.height;
              const tickerOverlapInSlot = tickerActive
                ? Math.max(0, slotBottomEdge - (stageH - TICKER_HEIGHT_PX))
                : 0;
              const isSwapSource = swapDragId === slot.id;
              const isSwapTarget = interactive && !cleanOutput && swapDrop?.targetId === slot.id;
              const borderColor = isSwapTarget
                ? swapDrop.eval.allowed
                  ? '#3b82f6'
                  : '#ef4444'
                : isSelected
                  ? '#3b82f6'
                  : geometry.borderColor;

              const curPanX = Math.max(0, Math.min(100, slot.panX ?? 50));
              const curPanY = Math.max(0, Math.min(100, slot.panY ?? 50));
              const curZoom = Math.max(1, Math.min(2.5, slot.zoom ?? 1));
              const isFramed = curPanX !== 50 || curPanY !== 50 || curZoom !== 1;
              const isDraggingThis = draggingSlotId === slot.id;
              const showFramingBar = interactive && !cleanOutput && isVisible && isSelected;
              const canPanBody = isSelected && framePanMode;
              const canDragSwapBody = interactive && !cleanOutput && isVisible && !canPanBody;
              const showCrosshair =
                showFramingBar && (isDraggingThis || frameGuideMode || framePanMode);
              const touchesTopLeftBug =
                hasTopLeftOverlay &&
                Math.abs(c.px.x - layout.safeArea.x) < 120 &&
                Math.abs(c.px.y - layout.safeArea.y) < 80;
              const targetBarScale = Math.min(1.6, Math.max(1.05, 0.72 / Math.max(0.18, scale)));
              const maxBarScaleForSlot = Math.max(0.6, (widthPx - 20) / 404);
              const barScale = Math.min(targetBarScale, maxBarScaleForSlot);

              return (
                <div
                  key={slot.id}
                  draggable={canDragSwapBody}
                  onDragStart={
                    canDragSwapBody
                      ? (e) => {
                          if (e.altKey) {
                            e.preventDefault();
                            return;
                          }
                          setSwapDragId(slot.id);
                          setActiveDraggedSlotId(slot.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData(SLOT_DRAG_MIME, String(slot.id));
                        }
                      : undefined
                  }
                  onDragEnd={
                    canDragSwapBody
                      ? () => {
                          setSwapDragId(null);
                          setSwapDrop(null);
                          setActiveDraggedSlotId(null);
                        }
                      : undefined
                  }
                  onPointerDown={
                    interactive && isVisible && isSelected
                      ? (e) => {
                          if (e.button !== 0) return;
                          // Pan only when Frame/Pan mode is explicitly active OR Alt key is held
                          if (!framePanMode && !e.altKey) return;
                          dragRef.current = {
                            slotId: slot.id,
                            startX: e.clientX,
                            startY: e.clientY,
                            startPanX: curPanX,
                            startPanY: curPanY,
                            widthPx: Math.max(1, c.px.width),
                            heightPx: Math.max(1, c.px.height),
                            zoom: curZoom,
                            scale,
                            moved: false,
                          };
                        }
                      : undefined
                  }
                  onWheel={
                    interactive && isVisible && isSelected
                      ? (e) => {
                          e.preventDefault();
                          const delta = e.deltaY < 0 ? 0.1 : -0.1;
                          const nextZoom = Math.max(
                            1,
                            Math.min(2.5, Number((curZoom + delta).toFixed(2))),
                          );
                          updateSlot(slot.id, { zoom: nextZoom });
                          if (nextZoom > 1 && !framePanMode) {
                            setFramePanMode(true);
                          }
                        }
                      : undefined
                  }
                  onClick={
                    interactive && onSelectSlot
                      ? () => {
                          if (justDraggedRef.current) return;
                          onSelectSlot(slot.id);
                        }
                      : undefined
                  }
                  onDoubleClick={
                    interactive && onDoubleClickSlot
                      ? () => {
                          if (justDraggedRef.current) return;
                          onDoubleClickSlot(slot.id);
                        }
                      : undefined
                  }
                  onDragOver={
                    interactive && !cleanOutput && isVisible
                      ? (e) => {
                          const sourceId = swapDragId ?? getActiveDraggedSlotId();
                          if (sourceId === null || sourceId === slot.id) return;
                          e.preventDefault();
                          const evaluation = evaluateSourceSwap(snapshot, sourceId, slot.id);
                          e.dataTransfer.dropEffect = evaluation.allowed ? 'move' : 'none';
                          setSwapDrop((prev) =>
                            prev &&
                            prev.targetId === slot.id &&
                            prev.eval.allowed === evaluation.allowed &&
                            prev.eval.reason === evaluation.reason &&
                            prev.eval.label === evaluation.label
                              ? prev
                              : { targetId: slot.id, eval: evaluation },
                          );
                        }
                      : undefined
                  }
                  onDragLeave={
                    interactive && !cleanOutput && isVisible
                      ? (e) => {
                          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
                          setSwapDrop((prev) => (prev?.targetId === slot.id ? null : prev));
                        }
                      : undefined
                  }
                  onDrop={
                    interactive && !cleanOutput && isVisible
                      ? (e) => {
                          e.preventDefault();
                          const raw = e.dataTransfer.getData(SLOT_DRAG_MIME);
                          const parsed = raw ? Number(raw) : NaN;
                          const sourceId = Number.isFinite(parsed)
                            ? parsed
                            : (swapDragId ?? getActiveDraggedSlotId());
                          setSwapDragId(null);
                          setSwapDrop(null);
                          setActiveDraggedSlotId(null);
                          if (sourceId === null || sourceId === slot.id) return;
                          const result = swapSlots(sourceId, slot.id);
                          if (result.allowed) {
                            const extra = result.label === 'تبديل + الرئيسي' ? ' (مع الرئيسي)' : '';
                            showSwapToast(`تم تبديل #${sourceId} ↔ #${slot.id}${extra}`, true);
                          } else {
                            showSwapToast(result.reason ?? 'لا يمكن تبديل هذين المصدرين وفق قوانين البث', false);
                          }
                        }
                      : undefined
                  }
                  style={{
                    position: 'absolute',
                    left: 0,
                    top: 0,
                    width: Math.max(0, c.px.width),
                    height: Math.max(0, c.px.height),
                    transform: `translate3d(${c.px.x}px, ${c.px.y}px, 0) scale(${isVisible ? 1 : 0.88})`,
                    opacity: isVisible ? (isSwapSource ? 0.55 : 1) : 0,
                    zIndex: c.zIndex,
                    borderRadius: geometry.borderRadius,
                    borderWidth: overlayOnly
                      ? 0
                      : isSwapTarget
                        ? Math.max(5, geometry.borderWidth)
                        : isSelected
                          ? Math.max(3, geometry.borderWidth)
                          : c.zoneBorderless
                            ? 0
                            : geometry.borderWidth,
                    borderStyle: 'solid',
                    borderColor,
                    pointerEvents: interactive && isVisible ? 'auto' : 'none',
                    cursor:
                      interactive && isVisible
                        ? isDraggingThis
                          ? 'grabbing'
                          : canPanBody
                            ? 'move'
                            : 'grab'
                        : 'default',
                    transition: `transform ${ms}ms ${easing}, width ${ms}ms ${easing}, height ${ms}ms ${easing}, opacity ${ms}ms ${easing}, border-radius 220ms ease, border-color 180ms ease`,
                    willChange: 'transform, width, height, opacity',
                  }}
                  className={`group overflow-hidden ${overlayOnly ? 'bg-transparent' : 'bg-[#101319]'}`}
                >
                  {/* Video Feed or Hold Reconnecting Slate (skip video in overlayOnly mode for native CasparCG layers underneath) */}
                  {c.state === 'hold' ? (
                    <div className="w-full h-full bg-[#11141b]/95 flex flex-col items-center justify-center gap-4">
                      <WifiOff className="text-[#d97706]" style={{ width: Math.max(32, 68 * scaleFactor), height: Math.max(32, 68 * scaleFactor) }} strokeWidth={1.5} />
                      <div
                        className="font-semibold text-slate-200"
                        style={{ fontSize: Math.max(18, 30 * scaleFactor) }}
                      >
                        {slot.name || `Slot ${slot.id}`}
                      </div>
                      <div
                        className="font-mono text-[#d97706] tracking-wider"
                        style={{ fontSize: Math.max(13, 20 * scaleFactor) }}
                      >
                        RECONNECTING NDI
                      </div>
                    </div>
                  ) : overlayOnly ? null : (
                    <SlotMedia
                      slot={slot}
                      slotTag={slotTag}
                      zoneFitMode={c.zoneFitMode}
                      globalFit={geometry.fitMode}
                      useProxyFeeds={useProxyFeeds}
                      proxyUrl={proxyFrames[slot.id]}
                    />
                  )}

                  {/* Subtle center crosshair guide while panning or when framing guide is toggled */}
                  {showCrosshair && (
                    <div className="absolute inset-0 pointer-events-none z-20">
                      <div className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[2px] border-l-2 border-dashed border-[#38bdf8]/75" />
                      <div className="absolute inset-x-0 top-1/2 -translate-y-1/2 h-[2px] border-t-2 border-dashed border-[#38bdf8]/75" />
                      <div className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 px-2 py-0.5 bg-[#07090d]/85 text-[#38bdf8] font-mono text-[16px] font-bold leading-none">
                        {Math.round(curPanX)}% · {Math.round(curPanY)}%
                      </div>
                    </div>
                  )}

                  {/* Lower contrast scrim when minimal nameplate is active */}
                  {shouldShowNameplate && nameplate.theme === 'minimal' && (
                    <div className="absolute inset-x-0 bottom-0 h-[42%] bg-gradient-to-t from-black/80 via-black/35 to-transparent pointer-events-none" />
                  )}

                  {/* Minimal slot tag visible in interactive Preview and pop-out monitor mode (auto-shifts away from top-left overlays) */}
                  {(interactive || monitorMode) && !cleanOutput && isVisible && (
                    <div
                      dir="ltr"
                      className={`absolute top-3 ${
                        touchesTopLeftBug ? 'right-3' : 'left-3'
                      } px-2 py-0.5 rounded-[2px] bg-black/75 border border-white/10 text-white/90 font-mono text-[18px] leading-none flex items-center gap-2 pointer-events-none z-20`}
                    >
                      <span>{slot.id}</span>
                      {slotTag === 'graphics' && <span className="text-[#facc15]">GFX</span>}
                      {c.isHero && <span className="text-[#60a5fa]">HERO</span>}
                      {slot.audioOnlySource?.trim() && (
                        <span className="text-[#38bdf8]" title={`Audio-only: ${slot.audioOnlySource}`}>
                          AUD
                        </span>
                      )}
                      {c.audioVolume === 0 && <span className="text-[#ef4444]">MUTE</span>}
                      {(frozenSlots[slot.id] || staleSlots[slot.id] || slot.frozenTest) && (
                        <span
                          className={`flex items-center gap-1 ${
                            staleSlots[slot.id] ? 'text-[#f87171]' : 'text-[#fbbf24]'
                          }`}
                        >
                          <Snowflake size={15} strokeWidth={2.5} />
                          <span>{staleSlots[slot.id] ? 'STALE' : 'FROZEN'}</span>
                        </span>
                      )}
                    </div>
                  )}

                  {/* Subtle hover-only swap affordance on unselected clean windows (zero clutter when idle) */}
                  {interactive && !cleanOutput && isVisible && !isSelected && !isSwapTarget && (
                    <div
                      className={`pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity absolute top-3 ${
                        touchesTopLeftBug ? 'left-3' : 'right-3'
                      } z-20 px-2 py-1 bg-black/78 text-[14px] font-bold flex items-center gap-1.5 shadow-lg ${
                        slot.sourceLocked ? 'text-[#eab308]' : 'text-white/95'
                      }`}
                    >
                      <ArrowLeftRight size={16} strokeWidth={2.4} />
                      <span>{slot.sourceLocked ? 'مقفل' : 'اسحب للتبديل'}</span>
                    </div>
                  )}

                  {/* Live drag-over swap validation overlay */}
                  {isSwapTarget && (
                    <div
                      dir="rtl"
                      className={`absolute inset-0 z-30 pointer-events-none flex items-center justify-center p-4 ${
                        swapDrop.eval.allowed ? 'bg-[#1d4ed8]/30' : 'bg-[#b91c1c]/38'
                      }`}
                    >
                      <div
                        className={`px-5 py-3 shadow-2xl flex flex-col items-center gap-1 text-center max-w-[88%] ${
                          swapDrop.eval.allowed
                            ? 'bg-[#1d4ed8]/95 text-white'
                            : 'bg-[#b91c1c]/95 text-white'
                        }`}
                      >
                        <div className="flex items-center gap-2 text-[26px] font-bold leading-none">
                          <ArrowLeftRight size={26} strokeWidth={2.5} />
                          <span>{swapDrop.eval.allowed ? (swapDrop.eval.label ?? 'تبديل') : 'ممنوع'}</span>
                        </div>
                        {!swapDrop.eval.allowed && swapDrop.eval.reason && (
                          <div className="text-[18px] font-medium leading-snug text-white/95">
                            {swapDrop.eval.reason}
                          </div>
                        )}
                      </div>
                    </div>
                  )}

                  {/* Dual-Mode In-Preview Toolbar (Swap vs Frame/Pan + Zoom + Reset — zero lost features!) */}
                  {showFramingBar && (
                    <div
                      dir="ltr"
                      onPointerDown={(e) => e.stopPropagation()}
                      onClick={(e) => e.stopPropagation()}
                      onDoubleClick={(e) => e.stopPropagation()}
                      style={{
                        transform: `translateX(-50%) scale(${barScale})`,
                        transformOrigin: 'bottom center',
                      }}
                      className="absolute bottom-4 left-1/2 z-30 flex items-center gap-1.5 p-1.5 bg-[#07090d]/92 shadow-2xl"
                    >
                      <button
                        type="button"
                        draggable
                        onClick={() => setFramePanMode(false)}
                        onDragStart={(e) => {
                          e.stopPropagation();
                          setSwapDragId(slot.id);
                          setActiveDraggedSlotId(slot.id);
                          e.dataTransfer.effectAllowed = 'move';
                          e.dataTransfer.setData(SLOT_DRAG_MIME, String(slot.id));
                        }}
                        onDragEnd={() => {
                          setSwapDragId(null);
                          setSwapDrop(null);
                          setActiveDraggedSlotId(null);
                        }}
                        title="وضع التبديل (اسحب النافذة أو هذا الزر للتبديل مع مصدر آخر)"
                        aria-label="Swap drag mode"
                        aria-pressed={!framePanMode}
                        className={`w-12 h-12 flex items-center justify-center cursor-grab active:cursor-grabbing transition-colors ${
                          !framePanMode ? 'tc-key-blue' : 'tc-key-off'
                        }`}
                      >
                        <ArrowLeftRight size={22} strokeWidth={2.4} />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          const next = !framePanMode;
                          setFramePanMode(next);
                          setFrameGuideMode(next);
                        }}
                        title="وضع ضبط الكادر (اسحب داخل النافذة لتحريك الصورة)"
                        aria-label="Toggle pan and framing mode"
                        aria-pressed={framePanMode}
                        className={`w-12 h-12 flex items-center justify-center cursor-pointer transition-colors ${
                          framePanMode ? 'tc-key-blue' : 'tc-key-off'
                        }`}
                      >
                        <Move size={24} strokeWidth={2.3} />
                      </button>

                      <button
                        type="button"
                        onClick={() =>
                          updateSlot(slot.id, {
                            zoom: Math.max(1, Number((curZoom - 0.1).toFixed(2))),
                          })
                        }
                        disabled={curZoom <= 1}
                        title="Zoom out (-)"
                        aria-label="Zoom out"
                        className="w-12 h-12 tc-key-off flex items-center justify-center cursor-pointer disabled:opacity-35"
                      >
                        <Minus size={24} strokeWidth={2.6} />
                      </button>

                      <span className="w-16 h-12 flex items-center justify-center bg-[#0f141d] text-[20px] font-mono font-bold tabular-nums text-[#e6eaf2] select-none">
                        {curZoom.toFixed(1)}×
                      </span>

                      <button
                        type="button"
                        onClick={() => {
                          const nextZoom = Math.min(2.5, Number((curZoom + 0.1).toFixed(2)));
                          updateSlot(slot.id, { zoom: nextZoom });
                          if (nextZoom > 1 && !framePanMode) {
                            setFramePanMode(true);
                          }
                        }}
                        disabled={curZoom >= 2.5}
                        title="Zoom in (+)"
                        aria-label="Zoom in"
                        className="w-12 h-12 tc-key-off flex items-center justify-center cursor-pointer disabled:opacity-35"
                      >
                        <Plus size={24} strokeWidth={2.6} />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          updateSlot(slot.id, { panX: 50, panY: 50, zoom: 1 });
                          setFramePanMode(false);
                          setFrameGuideMode(false);
                        }}
                        disabled={!isFramed}
                        title="Reset framing to center"
                        aria-label="Reset framing"
                        className={`w-12 h-12 flex items-center justify-center cursor-pointer disabled:opacity-30 ${
                          isFramed ? 'tc-key-yellow' : 'tc-key-off'
                        }`}
                      >
                        <RotateCcw size={22} strokeWidth={2.4} />
                      </button>
                    </div>
                  )}

                  {/* Lower Third Nameplate (anchored cleanly to safe window edges, auto-lifts above ticker) */}
                  {shouldShowNameplate && (
                    <div
                      className="absolute inset-0 pointer-events-none overflow-hidden"
                      dir={nameplate.rtl ? 'rtl' : 'ltr'}
                    >
                      <div
                        className="absolute flex flex-col"
                        style={getAnchorPositionStyle(
                          nameplate.anchor,
                          nameplate.theme,
                          effectiveMargin,
                          tickerOverlapInSlot,
                        )}
                      >
                        <NameplateGraphic
                          name={slot.name}
                          role={slot.role}
                          showLowerThird={slot.showLowerThird}
                          displayMode={slot.displayMode}
                          showLive={slot.showLive}
                          liveText={slot.liveText}
                          showLocation={slot.showLocation}
                          locationText={slot.locationText}
                          audioOnlySource={slot.audioOnlySource}
                          audioLevel={resolveAudioMeterLevel(slot, audioLevels, audioSourceLevels)}
                          slotTag={slotTag}
                          nameplate={nameplate}
                          scaleFactor={scaleFactor}
                          animKey={`${slot.id}-${namesTriggerId}-${nameplate.theme}-${slotLt.displayMode}-${nameplate.infoLayout}-${nameplate.animation}`}
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {/* Per-slot lower-thirds only (global bar mode removed per director spec) */}

            {/* Collision-Free 4-Corner Channel Overlays (Title, Channel Bug, Clock — global LIVE bug removed) */}
            {(() => {
              const tickerActive = Boolean(nameplate.showTicker && nameplate.tickerText?.trim());
              const safeBottomInset = stageH - (layout.safeArea.y + layout.safeArea.height);
              const extraBottom = tickerActive ? Math.max(0, TICKER_HEIGHT_PX - safeBottomInset + 12) : 0;
              const opacity = (nameplate.bugOpacity ?? 92) / 100;
              const corners: PipCorner[] = ['top-left', 'top-right', 'bottom-left', 'bottom-right'];

              return corners.map((corner) => {
                const items: ReactNode[] = [];

                if (nameplate.showTitle && nameplate.programTitle.trim() && (nameplate.titleCorner ?? 'top-right') === corner) {
                  items.push(
                    <div key="title" className="px-5 py-2 bg-[#0b0d10]/92 text-white shadow-xl flex items-center gap-3">
                      <span className="w-2.5 h-5 shrink-0" style={{ backgroundColor: nameplate.accentColor }} />
                      <span className="text-[22px] font-bold tracking-tight leading-none whitespace-nowrap">
                        {nameplate.programTitle}
                      </span>
                    </div>,
                  );
                }

                if (nameplate.showChannelBug && nameplate.channelBugText.trim() && nameplate.bugCorner === corner) {
                  items.push(
                    <div key="bug" className="px-4 py-2 bg-[#0b0d10]/88 text-white/95 shadow-lg">
                      <span className="text-[20px] font-mono font-bold tracking-widest leading-none whitespace-nowrap">
                        {nameplate.channelBugText}
                      </span>
                    </div>,
                  );
                }

                if (nameplate.showClock && clockText && (nameplate.clockCorner ?? 'top-right') === corner) {
                  items.push(
                    <div
                      key="clock"
                      dir="ltr"
                      className="px-4 py-2 bg-[#0b0d10]/88 text-white font-mono text-[22px] font-bold tabular-nums shadow-lg leading-none whitespace-nowrap"
                    >
                      {clockText}
                    </div>,
                  );
                }

                if (items.length === 0) return null;

                return (
                  <div
                    key={corner}
                    dir={nameplate.rtl ? 'rtl' : 'ltr'}
                    className="absolute pointer-events-none z-40 flex items-center gap-2.5"
                    style={{
                      opacity,
                      top: corner.startsWith('top') ? layout.safeArea.y + 18 : undefined,
                      bottom: corner.startsWith('bottom')
                        ? safeBottomInset + 18 + extraBottom
                        : undefined,
                      left: corner.endsWith('left') ? layout.safeArea.x + 20 : undefined,
                      right: corner.endsWith('right')
                        ? stageW - (layout.safeArea.x + layout.safeArea.width) + 20
                        : undefined,
                    }}
                  >
                    {items}
                  </div>
                );
              });
            })()}

            {/* Seamless Broadcast Breaking News Ticker Strip */}
            {nameplate.showTicker && nameplate.tickerText?.trim() && (() => {
              const dur =
                nameplate.tickerSpeed === 'slow' ? '36s' : nameplate.tickerSpeed === 'fast' ? '14s' : '24s';
              const cleanText = nameplate.tickerText.trim();
              const repeatPhrase = `${cleanText}   •   ${cleanText}   •   `;
              return (
                <div
                  dir={nameplate.rtl ? 'rtl' : 'ltr'}
                  className="absolute inset-x-0 bottom-0 z-40 flex items-stretch pointer-events-none overflow-hidden shadow-[0_-8px_24px_rgba(0,0,0,0.48)]"
                  style={{
                    height: TICKER_HEIGHT_PX,
                    backgroundColor: nameplate.tickerBgColor ?? '#0b0f18',
                    borderTop: `2px solid ${nameplate.accentColor}`,
                  }}
                >
                  {nameplate.tickerLabel?.trim() && (
                    <div
                      className="px-6 flex items-center justify-center text-white text-[22px] font-extrabold shrink-0 z-[2]"
                      style={{ backgroundColor: nameplate.accentColor }}
                    >
                      {nameplate.tickerLabel}
                    </div>
                  )}
                  <div className="flex-1 min-w-0 overflow-hidden flex items-center relative">
                    <div
                      style={{ animationDuration: dur }}
                      className={`flex items-center whitespace-nowrap text-[23px] font-semibold text-white/95 w-max ${
                        nameplate.rtl ? 'lt-ticker-track-rtl' : 'lt-ticker-track-ltr'
                      }`}
                    >
                      <span className="px-6 shrink-0">{repeatPhrase}</span>
                      <span className="px-6 shrink-0" aria-hidden="true">{repeatPhrase}</span>
                    </div>
                  </div>
                </div>
              );
            })()}

            {/* Safe Area & Dimension Guides (only when toggled & never in Clean Output) */}
            {showGuides && !cleanOutput && (
              <svg
                className="absolute inset-0 pointer-events-none z-50"
                viewBox={`0 0 ${stageW} ${stageH}`}
                xmlns="http://www.w3.org/2000/svg"
              >
                {/* Safe Zone Outer Frame */}
                {geometry.safeZone !== 'full' && (
                  <>
                    <rect
                      x={layout.safeArea.x}
                      y={layout.safeArea.y}
                      width={layout.safeArea.width}
                      height={layout.safeArea.height}
                      fill="none"
                      stroke="rgba(34, 197, 94, 0.55)"
                      strokeWidth="2"
                    />
                    <text
                      x={layout.safeArea.x + 12}
                      y={layout.safeArea.y - 14}
                      fill="rgba(34, 197, 94, 0.85)"
                      fontSize="18"
                      fontFamily="IBM Plex Mono, monospace"
                    >
                      SAFE {layout.safeArea.width}×{layout.safeArea.height}
                    </text>
                  </>
                )}

                {/* Active Work Area (Safe Zone inset by Outer Margin) */}
                {geometry.outerMargin > 0 && (
                  <rect
                    x={layout.workArea.x}
                    y={layout.workArea.y}
                    width={layout.workArea.width}
                    height={layout.workArea.height}
                    fill="none"
                    stroke="rgba(59, 130, 246, 0.5)"
                    strokeWidth="1.5"
                    strokeDasharray="8 6"
                  />
                )}

                {/* Dynamic Protected News Ticker Zone when enabled */}
                {geometry.safeZone === 'news-ticker' && (() => {
                  const tickerH = Math.max(40, Math.min(420, geometry.tickerHeight ?? 200));
                  const tickerBottom = Math.max(0, Math.min(180, geometry.tickerBottomOffset ?? 54));
                  const tickerLineY = layout.safeArea.y + layout.safeArea.height;
                  const boxY = tickerLineY + 8;
                  const boxH = Math.max(24, stageH - boxY - tickerBottom);
                  return (
                    <>
                      <line
                        x1="0"
                        y1={tickerLineY}
                        x2={stageW}
                        y2={tickerLineY}
                        stroke="rgba(245, 158, 11, 0.72)"
                        strokeWidth="2"
                        strokeDasharray="10 6"
                      />
                      <rect
                        x={layout.safeArea.x}
                        y={boxY}
                        width={layout.safeArea.width}
                        height={boxH}
                        fill="rgba(245, 158, 11, 0.09)"
                        stroke="rgba(245, 158, 11, 0.4)"
                        strokeWidth="1.5"
                        strokeDasharray="6 6"
                      />
                      <text
                        x={stageW / 2}
                        y={boxY + boxH / 2 + 8}
                        textAnchor="middle"
                        fill="rgba(245, 158, 11, 0.9)"
                        fontSize="24"
                        fontFamily="IBM Plex Mono, monospace"
                      >
                        PROTECTED TICKER ZONE ({tickerH}px)
                      </text>
                    </>
                  );
                })()}
              </svg>
            )}
          </div>
        </div>

        {/* Floating swap / rule feedback toast inside interactive Preview */}
        {interactive && !cleanOutput && swapToast && (
          <div
            dir="rtl"
            role="status"
            className={`pointer-events-none absolute top-3 left-1/2 -translate-x-1/2 z-50 px-3 py-1.5 text-[12px] font-semibold shadow-2xl border-r-[3px] whitespace-nowrap max-w-[92%] truncate ${
              swapToast.ok
                ? 'bg-[#0f1f38] text-[#dbeafe] border-[#3b82f6]'
                : 'bg-[#2a1116] text-[#fee2e2] border-[#ef4444]'
            }`}
          >
            {swapToast.text}
          </div>
        )}
      </div>
    </div>
  );
}
