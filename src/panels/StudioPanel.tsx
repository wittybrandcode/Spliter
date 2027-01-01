import { useEffect, useState } from 'react';
import { slotsEqual } from '../utils/equality';
import {
  ArrowDown,
  ArrowLeftRight,
  ArrowUp,
  ArrowUpToLine,
  Crop,
  FlipHorizontal2,
  Lock,
  Mic,
  MicOff,
  Palette,
  RefreshCw,
  RotateCcw,
  SlidersHorizontal,
  Snowflake,
  Square,
  Trash2,
  Type,
  Unlock,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {
  getActiveHostIds,
  getMaxHosts,
  normalizeNdiSource,
  useStudioStore,
} from '../store/useStudioStore';
import { DISCOVERED_NDI_MOCK, FEED_LIBRARY } from '../data/defaultStudio';
import { AudioMode } from '../types';
import { computeStageLayout } from '../utils/layoutEngine';
import { resolveSlotTag, SOURCE_TAG_META, SOURCE_TAG_ORDER } from '../utils/sourceTags';
import { PresetsDeck } from '../components/PresetsDeck';
import { SmartNumberInput } from '../components/SmartNumberInput';

type InspectorTab = 'basic' | 'crop' | 'color' | 'audio';

export function StudioPanel() {
  const {
    program,
    preview,
    selectedSlotId,
    removeSlot,
    moveSlot,
    updateSlot,
    toggleSlotLowerThird,
    toggleSlotSignal,
    toggleSlotFrozenTest,
    toggleSlotSourceLock,
    hotSwapNdiSource,
    setSlotAudioModeLive,
    directTakeSlot,
    setSlotTag,
    discoveredSources,
    bridgeStatus,
    scanBridgeSources,
    frozenSlots,
    staleSlots,
  } = useStudioStore();

  const [inspectorTab, setInspectorTab] = useState<InspectorTab>('basic');
  const [hotSwapDraft, setHotSwapDraft] = useState('');
  const [hotSwapMsg, setHotSwapMsg] = useState<string | null>(null);

  const availableNdiSources = Array.from(
    new Set([...discoveredSources, ...DISCOVERED_NDI_MOCK]),
  );

  const layout = computeStageLayout(preview);

  const activeSlotIndex = preview.slots.findIndex((s) => s.id === selectedSlotId);
  const slot = activeSlotIndex >= 0 ? preview.slots[activeSlotIndex] : preview.slots[0] ?? null;
  const slotIndex = slot ? preview.slots.findIndex((s) => s.id === slot.id) : -1;

  const pgmSlot = slot ? program.slots.find((p) => p.id === slot.id) : undefined;
  const isLiveOnPgm = Boolean(pgmSlot && pgmSlot.enabled);
  const isHeroDiff = slot
    ? (preview.heroSlotId === slot.id) !== (program.heroSlotId === slot.id)
    : false;
  const isPending = slot ? !pgmSlot || !slotsEqual(slot, pgmSlot) || isHeroDiff : false;
  const isLost = slot ? slot.signalStatus !== 'online' : false;
  const liveMicMode = slot
    ? isLiveOnPgm && pgmSlot
      ? pgmSlot.audioMode
      : slot.audioMode
    : 'afv';
  const computed = slot ? layout.slots[slot.id] : undefined;
  const effectiveVol = computed ? computed.audioVolume : 0;

  const currentNorm = slot ? normalizeNdiSource(slot.ndiSource) : '';
  const isSourceLocked = Boolean(slot?.sourceLocked);
  const conflictSlot = slot && currentNorm
    ? preview.slots.find(
        (other) => other.id !== slot.id && normalizeNdiSource(other.ndiSource) === currentNorm,
      ) ?? null
    : null;
  const canLockSource = Boolean(slot && currentNorm && !conflictSlot);
  const isFrozen = Boolean(slot && (frozenSlots[slot.id] || staleSlots[slot.id] || slot.frozenTest));
  const hasCrop = Boolean(
    slot &&
      ((slot.cropTop ?? 0) > 0 ||
        (slot.cropRight ?? 0) > 0 ||
        (slot.cropBottom ?? 0) > 0 ||
        (slot.cropLeft ?? 0) > 0 ||
        slot.flipH),
  );
  const hasColor = Boolean(
    slot &&
      ((slot.brightness ?? 100) !== 100 ||
        (slot.contrast ?? 100) !== 100 ||
        (slot.saturation ?? 100) !== 100 ||
        (slot.warmth ?? 0) !== 0),
  );

  useEffect(() => {
    setHotSwapDraft(slot?.ndiSource ?? '');
    setHotSwapMsg(null);
  }, [slot?.id, slot?.ndiSource]);

  const applyHotSwap = (targetFeed: string, pushLive = false) => {
    if (!slot) return;
    const ok = hotSwapNdiSource(slot.id, targetFeed, pushLive);
    if (ok) {
      setHotSwapMsg(pushLive ? 'تم الربط ودفع البث' : 'تم ربط NDI مع حفظ الإعدادات');
      window.setTimeout(() => setHotSwapMsg(null), 2200);
    } else {
      setHotSwapMsg('مقفل أو مستخدم في مصدر محمي');
      window.setTimeout(() => setHotSwapMsg(null), 2200);
    }
  };

  return (
    <div className="space-y-4">
      {/* Scenes / Presets Broadcast Deck */}
      <PresetsDeck />

      {/* Selected Source Inspector */}
      {slot && (
        <section className="space-y-2.5 pt-3 border-t border-[#1c222e]">
          <div className="flex items-center justify-between gap-2">
            <div dir="ltr" className="flex items-center gap-2 min-w-0">
              <span
                className={`w-2.5 h-2.5 shrink-0 ${
                  isLiveOnPgm ? 'bg-[#dc2626]' : slot.enabled ? 'bg-[#16a34a]' : 'bg-[#374151]'
                }`}
              />
              <span className="w-6 h-6 bg-white text-[#07090d] text-[13px] font-mono font-black tabular-nums leading-none flex items-center justify-center shrink-0">
                {slot.id}
              </span>
              <h2 className="text-[15px] font-bold text-[#f1f5f9] truncate" dir="auto">
                {slot.name || `IN ${slot.id}`}
              </h2>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isSourceLocked && (
                <span
                  title="Source exclusively locked to this output"
                  className="h-7 px-2 bg-[#eab308] text-[#111827] text-[10px] font-mono font-bold flex items-center gap-1 shrink-0"
                >
                  <Lock size={12} strokeWidth={2.5} />
                  <span>LOCK</span>
                </span>
              )}
              {isPending && (
                <button
                  onClick={() => directTakeSlot(slot.id)}
                  title="Commit this source's edits straight to PGM"
                  className="h-8 px-2.5 tc-key-orange text-[11px] font-mono font-bold flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <ArrowUpToLine size={15} strokeWidth={2.3} />
                  <span>TAKE</span>
                </button>
              )}
            </div>
          </div>

          {/* Source Classification Tag Selector (Host / Guest / Graphics / Video) with strict Host quota lock */}
          {(() => {
            const activeHosts = getActiveHostIds(preview);
            const maxHosts = getMaxHosts(preview);
            const currentTag = resolveSlotTag(slot, activeHosts);
            const isThisHost = activeHosts.includes(slot.id);
            const visibleTags = SOURCE_TAG_ORDER.filter(
              (tag) => tag !== 'host' || isThisHost || activeHosts.length < maxHosts,
            );
            return (
              <div
                className={`grid gap-1.5 ${
                  visibleTags.length === 4 ? 'grid-cols-4' : 'grid-cols-3'
                }`}
              >
                {visibleTags.map((tagId) => {
                  const meta = SOURCE_TAG_META[tagId];
                  const TagIcon = meta.Icon;
                  const active = currentTag === tagId;
                  return (
                    <button
                      key={tagId}
                      onClick={() =>
                        setSlotTag(slot.id, tagId === 'host' && isThisHost ? 'guest' : tagId)
                      }
                      title={
                        tagId === 'host' && isThisHost
                          ? 'المقدم الحالي — اضغط لإلغاء الوسم وفتح اختيار مقدم آخر'
                          : meta.title
                      }
                      aria-pressed={active}
                      className={`h-8 px-1.5 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                        active ? meta.activeKeyClass : 'tc-key-off'
                      }`}
                    >
                      <TagIcon size={14} strokeWidth={2.3} />
                      <span className="truncate">{meta.label}</span>
                    </button>
                  );
                })}
              </div>
            );
          })()}

          {/* Inspector Sub-Tabs: Basic / Crop & Flip / Color / Audio & Freeze */}
          <div dir="rtl" className="grid grid-cols-4 gap-1">
            {[
              { id: 'basic' as const, label: 'الأساسي', Icon: SlidersHorizontal, dot: false },
              { id: 'crop' as const, label: 'قص/قلب', Icon: Crop, dot: hasCrop },
              { id: 'color' as const, label: 'الألوان', Icon: Palette, dot: hasColor },
              { id: 'audio' as const, label: 'الصوت', Icon: Mic, dot: isFrozen || (slot.audioDelayMs ?? 0) > 0 },
            ].map(({ id, label, Icon, dot }) => (
              <button
                key={id}
                onClick={() => setInspectorTab(id)}
                className={`relative h-8 px-1 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                  inspectorTab === id ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                <Icon size={13} strokeWidth={2.2} />
                <span className="truncate">{label}</span>
                {dot && (
                  <span
                    className={`absolute top-1 left-1 w-1.5 h-1.5 ${
                      id === 'audio' && isFrozen ? 'bg-[#fbbf24]' : 'bg-[#60a5fa]'
                    }`}
                  />
                )}
              </button>
            ))}
          </div>

          {inspectorTab === 'basic' && (
            <div className="space-y-2.5">
              {/* NDI Hot Swap Address + Exclusive Lock Button */}
              <div className="flex gap-1.5">
                <select
                  value={availableNdiSources.includes(slot.ndiSource) ? slot.ndiSource : '__custom__'}
                  disabled={isSourceLocked}
                  onChange={(e) => {
                    if (e.target.value !== '__custom__') {
                      applyHotSwap(e.target.value, false);
                    }
                  }}
                  className="flex-1 min-w-0 h-9 px-2.5 bg-[#090b0f] border border-[#2a3140] text-[12px] font-mono text-[#eef1f5] focus:outline-none focus:border-[#2563eb] disabled:opacity-55 disabled:cursor-not-allowed"
                >
                  {availableNdiSources.map((src) => {
                    const owner = preview.slots.find(
                      (other) =>
                        other.id !== slot.id &&
                        normalizeNdiSource(other.ndiSource) === normalizeNdiSource(src),
                    );
                    const label = owner
                      ? `${src} — ${owner.sourceLocked ? `LOCK #${owner.id}` : `IN #${owner.id}`}`
                      : src;
                    return (
                      <option key={src} value={src} disabled={Boolean(owner)}>
                        {label}
                      </option>
                    );
                  })}
                  {!availableNdiSources.includes(slot.ndiSource) && (
                    <option value="__custom__">{slot.ndiSource || 'Custom...'}</option>
                  )}
                </select>

                <button
                  onClick={() => toggleSlotSourceLock(slot.id)}
                  disabled={!isSourceLocked && !canLockSource}
                  title={
                    isSourceLocked
                      ? 'Unlock NDI source so it can be edited or reassigned'
                      : conflictSlot
                        ? `Cannot lock — already used in #${conflictSlot.id}`
                        : 'Lock this NDI source exclusively to this slot'
                  }
                  aria-label={isSourceLocked ? 'Unlock source' : 'Lock source exclusively'}
                  className={`w-9 h-9 flex items-center justify-center shrink-0 transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer ${
                    isSourceLocked ? 'tc-key-yellow' : 'tc-key-off'
                  }`}
                >
                  {isSourceLocked ? (
                    <Lock size={18} strokeWidth={2.4} />
                  ) : (
                    <Unlock size={18} strokeWidth={2.2} />
                  )}
                </button>

                {bridgeStatus === 'connected' && (
                  <button
                    onClick={() => scanBridgeSources()}
                    title="Scan bridge sources"
                    className="w-9 h-9 tc-key-off flex items-center justify-center shrink-0 cursor-pointer"
                  >
                    <RefreshCw size={16} strokeWidth={2.2} />
                  </button>
                )}
              </div>

              <div className="flex gap-1.5">
                <input
                  type="text"
                  value={hotSwapDraft}
                  disabled={isSourceLocked}
                  onChange={(e) => setHotSwapDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && hotSwapDraft.trim()) {
                      applyHotSwap(hotSwapDraft, false);
                    }
                  }}
                  placeholder="HOST.LOCAL (CH)"
                  className="flex-1 min-w-0 h-9 px-2.5 bg-[#090b0f] border border-[#1f2532] text-[12px] font-mono text-[#d8dde6] focus:outline-none focus:border-[#2563eb] disabled:opacity-55 disabled:cursor-not-allowed"
                />
                <button
                  onClick={() => applyHotSwap(hotSwapDraft, isLiveOnPgm)}
                  disabled={isSourceLocked || !hotSwapDraft.trim() || hotSwapDraft.trim() === slot.ndiSource}
                  title="إعادة ربط مصدر NDI مع الحفاظ الكامل على الاسم والكادر والقص والألوان والموقع"
                  className="h-9 px-2.5 tc-key-blue text-[11px] font-bold flex items-center gap-1 shrink-0 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
                >
                  <ArrowLeftRight size={14} strokeWidth={2.3} />
                  <span>ربط</span>
                </button>
              </div>

              {hotSwapMsg && (
                <div dir="rtl" className="px-2 py-1 bg-[#10243f] text-[#93c5fd] text-[11px] font-semibold">
                  {hotSwapMsg}
                </div>
              )}

              {conflictSlot && (
                <div className="px-2.5 py-1.5 bg-[#2a1417] text-[#fca5a5] text-[12px] font-mono flex items-center gap-2">
                  <Lock size={14} className="shrink-0" />
                  <span className="truncate">
                    {conflictSlot.sourceLocked
                      ? `Locked to #${conflictSlot.id} ${conflictSlot.name}`
                      : `Already assigned to #${conflictSlot.id} ${conflictSlot.name}`}
                  </span>
                </div>
              )}

          {/* Stand-in Media Thumbnails */}
          <div className="grid grid-cols-5 gap-1">
            {FEED_LIBRARY.map((item) => {
              const active = slot.imageUrl === item.url;
              return (
                <button
                  key={item.label}
                  disabled={isSourceLocked}
                  onClick={() => updateSlot(slot.id, { imageUrl: item.url, sourceType: item.type })}
                  className={`aspect-video overflow-hidden transition-opacity disabled:cursor-not-allowed ${
                    active
                      ? 'opacity-100 ring-2 ring-[#2563eb]'
                      : isSourceLocked
                        ? 'opacity-25'
                        : 'opacity-45 hover:opacity-90 cursor-pointer'
                  }`}
                  title={isSourceLocked ? 'Unlock source to change preview feed' : item.label}
                >
                  <img
                    src={item.url}
                    alt={item.label}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-cover"
                  />
                </button>
              );
            })}
          </div>

          {/* Name & Role */}
          <div className="grid grid-cols-2 gap-1.5">
            <input
              type="text"
              dir="auto"
              value={slot.name}
              onChange={(e) => updateSlot(slot.id, { name: e.target.value })}
              placeholder="Name"
              className="w-full h-9 px-2.5 bg-[#090b0f] border border-[#2a3140] text-[13px] text-white focus:outline-none focus:border-[#2563eb]"
            />
            <input
              type="text"
              dir="auto"
              value={slot.role}
              onChange={(e) => updateSlot(slot.id, { role: e.target.value })}
              placeholder="Role"
              className="w-full h-9 px-2.5 bg-[#090b0f] border border-[#2a3140] text-[13px] text-white focus:outline-none focus:border-[#2563eb]"
            />
          </div>

          {/* Live Audio Mode + Gain */}
          <div className="space-y-2 pt-2 border-t border-[#1c222e]">
            <div className="grid grid-cols-3 gap-1.5">
              {(['afv', 'on', 'mute'] as AudioMode[]).map((mode) => {
                const active = liveMicMode === mode;
                const litClass =
                  mode === 'mute' ? 'bg-[#2a3242] text-[#e2e8f0]' : 'tc-key-white';
                return (
                  <button
                    key={mode}
                    onClick={() => setSlotAudioModeLive(slot.id, mode)}
                    className={`h-9 text-[12px] font-mono font-bold uppercase flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                      active ? litClass : 'tc-key-off'
                    }`}
                  >
                    {mode === 'mute' ? (
                      <MicOff size={16} strokeWidth={2.2} />
                    ) : (
                      <Mic size={16} strokeWidth={2.2} />
                    )}
                    <span>{mode}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex items-center gap-2">
              {effectiveVol === 0 ? (
                <MicOff size={16} className="text-[#6b7485] shrink-0" />
              ) : (
                <Mic size={16} className="text-[#4ade80] shrink-0" />
              )}
              <input
                type="range"
                min={0}
                max={150}
                value={slot.gain}
                onChange={(e) => updateSlot(slot.id, { gain: Number(e.target.value) })}
                className="console-slider flex-1"
              />
              <span className="w-10 text-right text-[12px] font-mono font-semibold tabular-nums text-[#d8dde6]">
                {effectiveVol === 0 ? '0%' : `${slot.gain}%`}
              </span>
            </div>
          </div>

          {/* Utility Row */}
          <div className="flex items-center justify-between pt-2 border-t border-[#1c222e]">
            <div className="flex items-center gap-1.5">
              <button
                onClick={() => toggleSlotLowerThird(slot.id)}
                title="Lower-Third (T)"
                className={`w-9 h-9 flex items-center justify-center cursor-pointer ${
                  slot.showLowerThird ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                <Type size={19} strokeWidth={2.6} />
              </button>
              <button
                onClick={() => toggleSlotSignal(slot.id)}
                title={isLost ? 'Restore signal' : 'Simulate signal loss'}
                className={`w-9 h-9 flex items-center justify-center cursor-pointer ${
                  isLost ? 'tc-key-red' : 'tc-key-off'
                }`}
              >
                {isLost ? <WifiOff size={18} strokeWidth={2.2} /> : <Wifi size={18} strokeWidth={2.2} />}
              </button>
              <button
                onClick={() => {
                  const next =
                    slot.fitMode === 'contain'
                      ? 'cover'
                      : slot.fitMode === 'cover'
                        ? undefined
                        : 'contain';
                  updateSlot(slot.id, { fitMode: next });
                }}
                title={
                  slot.fitMode === 'contain'
                    ? 'Fit mode: Contain (no crop) — click to switch to Fill'
                    : slot.fitMode === 'cover'
                      ? 'Fit mode: Cover (fill frame) — click to use tag default'
                      : 'Fit mode: Auto by source tag — click to override to Contain'
                }
                aria-label="Toggle source fit mode"
                className={`h-9 px-2 text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer ${
                  slot.fitMode === 'contain'
                    ? 'bg-[#eab308] text-[#07090d]'
                    : slot.fitMode === 'cover'
                      ? 'tc-key-blue'
                      : 'tc-key-off'
                }`}
              >
                {slot.fitMode === 'contain' ? <Square size={12} strokeWidth={2.4} /> : <Crop size={13} strokeWidth={2.2} />}
                <span>
                  {slot.fitMode === 'contain' ? 'FIT' : slot.fitMode === 'cover' ? 'FILL' : 'AUTO'}
                </span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => moveSlot(slot.id, 'up')}
                disabled={slotIndex <= 0}
                title="Move up"
                className="w-9 h-9 tc-key-off flex items-center justify-center disabled:opacity-25 cursor-pointer"
              >
                <ArrowUp size={18} strokeWidth={2.2} />
              </button>
              <button
                onClick={() => moveSlot(slot.id, 'down')}
                disabled={slotIndex === preview.slots.length - 1}
                title="Move down"
                className="w-9 h-9 tc-key-off flex items-center justify-center disabled:opacity-25 cursor-pointer"
              >
                <ArrowDown size={18} strokeWidth={2.2} />
              </button>
              <button
                onClick={() => removeSlot(slot.id)}
                disabled={preview.slots.length <= 1}
                title="Delete slot"
                className="w-9 h-9 tc-key-off hover:text-[#f87171] flex items-center justify-center disabled:opacity-25 cursor-pointer"
              >
                <Trash2 size={18} strokeWidth={2.2} />
              </button>
            </div>
          </div>
            </div>
          )}

          {/* Tab 2: Crop & Horizontal Flip */}
          {inspectorTab === 'crop' && (
            <div dir="rtl" className="space-y-3 p-2.5 bg-[#0a0d12]">
              <div className="flex items-center justify-between gap-2">
                <button
                  onClick={() => updateSlot(slot.id, { flipH: !slot.flipH })}
                  aria-pressed={Boolean(slot.flipH)}
                  className={`h-9 px-3 text-[11px] font-bold flex items-center gap-1.5 cursor-pointer ${
                    slot.flipH ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  <FlipHorizontal2 size={15} strokeWidth={2.2} />
                  <span>قلب أفقي</span>
                </button>
                <button
                  onClick={() =>
                    updateSlot(slot.id, {
                      cropTop: 0,
                      cropRight: 0,
                      cropBottom: 0,
                      cropLeft: 0,
                      flipH: false,
                    })
                  }
                  disabled={!hasCrop}
                  className="h-9 px-2.5 tc-key-off text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-30"
                >
                  <RotateCcw size={13} />
                  <span>إعادة</span>
                </button>
              </div>

              {(
                [
                  { key: 'cropTop' as const, label: 'قص علوي' },
                  { key: 'cropBottom' as const, label: 'قص سفلي' },
                  { key: 'cropRight' as const, label: 'قص يمين' },
                  { key: 'cropLeft' as const, label: 'قص يسار' },
                ]
              ).map(({ key, label }) => {
                const val = slot[key] ?? 0;
                return (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#cbd5e1] font-semibold">{label}</span>
                      <SmartNumberInput
                        value={val}
                        onChange={(next) => updateSlot(slot.id, { [key]: next })}
                        min={0}
                        max={40}
                        step={1}
                        unit="%"
                        size="sm"
                        valueWidthClass="w-12"
                        ariaLabel={label}
                      />
                    </div>
                    <input
                      type="range"
                      min={0}
                      max={40}
                      value={val}
                      onChange={(e) => updateSlot(slot.id, { [key]: Number(e.target.value) })}
                      className="console-slider w-full"
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Tab 3: Quick Color Match */}
          {inspectorTab === 'color' && (
            <div dir="rtl" className="space-y-3 p-2.5 bg-[#0a0d12]">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold text-[#9aa3b4]">توازن ألوان الضيف</span>
                <button
                  onClick={() =>
                    updateSlot(slot.id, {
                      brightness: 100,
                      contrast: 100,
                      saturation: 100,
                      warmth: 0,
                    })
                  }
                  disabled={!hasColor}
                  className="h-8 px-2.5 tc-key-off text-[11px] font-bold flex items-center gap-1 cursor-pointer disabled:opacity-30"
                >
                  <RotateCcw size={13} />
                  <span>إعادة</span>
                </button>
              </div>

              {(
                [
                  { key: 'brightness' as const, label: 'السطوع', min: 50, max: 150, def: 100, unit: '%' },
                  { key: 'contrast' as const, label: 'التباين', min: 50, max: 150, def: 100, unit: '%' },
                  { key: 'saturation' as const, label: 'التشبع', min: 0, max: 200, def: 100, unit: '%' },
                  { key: 'warmth' as const, label: 'حرارة اللون', min: -50, max: 50, def: 0, unit: '' },
                ]
              ).map(({ key, label, min, max, def, unit }) => {
                const val = slot[key] ?? def;
                return (
                  <div key={key} className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-[#cbd5e1] font-semibold">{label}</span>
                      <span className="font-mono font-bold tabular-nums text-[#e2e8f0]">
                        {val > 0 && key === 'warmth' ? `+${val}` : val}{unit}
                      </span>
                    </div>
                    <input
                      type="range"
                      min={min}
                      max={max}
                      value={val}
                      onChange={(e) => updateSlot(slot.id, { [key]: Number(e.target.value) })}
                      className="console-slider w-full"
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Tab 4: Audio Delay & Freeze Frame Detection */}
          {inspectorTab === 'audio' && (
            <div dir="rtl" className="space-y-3 p-2.5 bg-[#0a0d12]">
              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#cbd5e1] font-semibold">تأخير الصوت (تزامن الشفاه)</span>
                  <SmartNumberInput
                    value={slot.audioDelayMs ?? 0}
                    onChange={(next) => updateSlot(slot.id, { audioDelayMs: next })}
                    min={0}
                    max={500}
                    step={5}
                    unit="ms"
                    size="sm"
                    valueWidthClass="w-14"
                    ariaLabel="Audio Delay ms"
                  />
                </div>
                <input
                  type="range"
                  min={0}
                  max={500}
                  step={5}
                  value={slot.audioDelayMs ?? 0}
                  onChange={(e) => updateSlot(slot.id, { audioDelayMs: Number(e.target.value) })}
                  className="console-slider w-full"
                />
              </div>

              <div className="h-px bg-[#1f2532]" />

              <div className="space-y-2">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#9aa3b4] font-semibold">توجيه القناة الصوتية (Routing)</span>
                  <span dir="ltr" className="text-[10px] font-mono text-[#7c8799]">
                    {(slot.audioRouting ?? 'stereo').toUpperCase()}
                  </span>
                </div>
                <div className="grid grid-cols-3 gap-1" data-testid="audio-routing-group">
                  {(
                    [
                      { id: 'stereo', label: 'Stereo' },
                      { id: 'mono-left', label: 'Left' },
                      { id: 'mono-right', label: 'Right' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      data-testid={`audio-routing-${opt.id}`}
                      aria-pressed={(slot.audioRouting ?? 'stereo') === opt.id}
                      onClick={() => updateSlot(slot.id, { audioRouting: opt.id })}
                      className={`h-7 text-[10px] font-mono font-bold cursor-pointer ${
                        (slot.audioRouting ?? 'stereo') === opt.id ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <div className="space-y-1">
                  <div className="flex items-center justify-between text-[11px]">
                    <span className="text-[#9aa3b4] font-semibold">الحد الأقصى للصوت (Safety Ceiling)</span>
                    <span dir="ltr" className="font-mono font-bold text-[#e2e8f0] tabular-nums">
                      {Math.round((slot.audioSafetyCeiling ?? 1) * 100)}%
                    </span>
                  </div>
                  <input
                    type="range"
                    min={0.5}
                    max={1}
                    step={0.05}
                    data-testid="audio-safety-ceiling-slider"
                    aria-label="Audio Safety Ceiling"
                    value={slot.audioSafetyCeiling ?? 1}
                    onChange={(e) =>
                      updateSlot(slot.id, { audioSafetyCeiling: Number(e.target.value) })
                    }
                    className="console-slider w-full"
                  />
                </div>
              </div>

              <div className="h-px bg-[#1f2532]" />

              <div className="space-y-1.5">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-[#38bdf8] font-semibold">مصدر صوت فقط مرتبط (تصريح صوتي)</span>
                  {(slot.audioOnlySource ?? '').trim() && (
                    <button
                      type="button"
                      onClick={() => updateSlot(slot.id, { audioOnlySource: '' })}
                      className="h-6 px-2 bg-[#2a151b] hover:bg-[#3f1d24] text-[#fca5a5] text-[10px] font-bold cursor-pointer"
                    >
                      فصل
                    </button>
                  )}
                </div>
                <select
                  dir="ltr"
                  aria-label="Linked audio-only source"
                  value={
                    !(slot.audioOnlySource ?? '').trim()
                      ? ''
                      : availableNdiSources.includes(slot.audioOnlySource ?? '')
                        ? slot.audioOnlySource ?? ''
                        : '__custom__'
                  }
                  onChange={(e) => {
                    const val = e.target.value;
                    if (val === '__custom__') return;
                    updateSlot(slot.id, { audioOnlySource: val });
                  }}
                  className="w-full h-8 px-2 text-[11px] font-mono text-[#e2e8f0]"
                >
                  <option value="">بدون ربط (صوت الفيديو الأصلي)</option>
                  {availableNdiSources.map((src) => (
                    <option key={src} value={src}>
                      AUD: {src}
                    </option>
                  ))}
                  {(slot.audioOnlySource ?? '').trim() &&
                    !availableNdiSources.includes(slot.audioOnlySource ?? '') && (
                      <option value="__custom__">Custom: {slot.audioOnlySource}</option>
                    )}
                </select>
              </div>

              <div className="h-px bg-[#1f2532]" />

              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <Snowflake
                    size={16}
                    strokeWidth={2.4}
                    className={isFrozen ? 'text-[#fbbf24] shrink-0' : 'text-[#4ade80] shrink-0'}
                  />
                  <div className="min-w-0">
                    <div className="text-[11px] font-bold text-[#f1f5f9]">
                      {isFrozen ? 'تم رصد تجمّد الصورة!' : 'الإشارة متحركة وسليمة'}
                    </div>
                    <div className="text-[10px] text-[#9aa3b4]">
                      كشف تلقائي بعد 3 ثوانٍ من ثبات الإطار
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => toggleSlotFrozenTest(slot.id)}
                  className={`h-8 px-2.5 text-[10px] font-bold shrink-0 cursor-pointer ${
                    slot.frozenTest ? 'bg-[#d97706] text-white' : 'tc-key-off'
                  }`}
                >
                  {slot.frozenTest ? 'إيقاف الاختبار' : 'اختبار'}
                </button>
              </div>
            </div>
          )}
        </section>
      )}
    </div>
  );
}
