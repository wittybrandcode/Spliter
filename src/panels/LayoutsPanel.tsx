import { useState } from 'react';
import {
  AlignLeft,
  AlignRight,
  CircleSlash,
  Crop,
  EyeOff,
  FlipHorizontal2,
  Maximize2,
  PauseCircle,
  Pencil,
  Plus,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import { getActiveHostIds, useStudioStore } from '../store/useStudioStore';
import {
  CompositionRule,
  CustomLayoutTemplate,
  LayoutMode,
  OfflineBehavior,
  PipCorner,
  SourceTag,
} from '../types';
import { computeStageLayout } from '../utils/layoutEngine';
import { canZoneHostPip, flattenZoneTree } from '../utils/customLayoutEngine';
import { resolveSlotTag, SOURCE_TAG_META, SOURCE_TAG_ORDER } from '../utils/sourceTags';
import { AutoHeroSection } from '../components/AutoHeroSection';
import { LayoutBuilderModal } from '../components/LayoutBuilderModal';
import { SmartNumberInput } from '../components/SmartNumberInput';

const LAYOUT_OPTIONS: { id: LayoutMode; name: string; title: string }[] = [
  { id: 'auto-grid', name: 'Grid', title: 'Auto Grid — balanced zero-overlap grid' },
  { id: 'hero-side', name: 'Hero', title: 'Hero Side — Graphics/Host leads main frame' },
  { id: 'hero-bottom', name: 'Strip', title: 'Hero Strip — Main frame above guest row' },
  { id: 'single-row', name: 'Row', title: 'Single Row — equal horizontal lineup' },
  { id: 'two-tier', name: 'Tier', title: 'Two Tier — balanced dual rows' },
  { id: 'pip-corner', name: 'PiP', title: 'PiP Overlay — allowed on Host/Video only, never on Graphics or Guest-on-Guest' },
];

const OFFLINE_OPTIONS: { id: OfflineBehavior; label: string; Icon: typeof PauseCircle; title: string }[] = [
  { id: 'hold', label: 'Hold', Icon: PauseCircle, title: 'Hold slate & mute audio' },
  { id: 'hide', label: 'Hide', Icon: EyeOff, title: 'Fade out without reflow' },
  { id: 'expand', label: 'Reflow', Icon: Maximize2, title: 'Expand remaining windows' },
];

const PIP_CORNERS: { id: PipCorner; cx: number; cy: number; title: string }[] = [
  { id: 'top-left', cx: 5, cy: 5, title: 'Top Left' },
  { id: 'top-right', cx: 23, cy: 5, title: 'Top Right' },
  { id: 'bottom-left', cx: 5, cy: 13, title: 'Bottom Left' },
  { id: 'bottom-right', cx: 23, cy: 13, title: 'Bottom Right' },
];

const RULE_META: Record<
  CompositionRule,
  { label: string; badgeClass: string; title: string }
> = {
  standard: {
    label: 'NO OVERLAP',
    badgeClass: 'bg-[#1a2232] text-[#9aa5b8]',
    title: 'All active sources arranged cleanly without overlap',
  },
  'graphics-protected': {
    label: 'GFX SAFE',
    badgeClass: 'bg-[#eab308] text-[#07090d]',
    title: 'Graphics protected — zero boxes allowed over graphics sources',
  },
  'host-overlay': {
    label: 'HOST BG',
    badgeClass: 'bg-[#1d3557] text-[#93c5fd]',
    title: 'Overlay permitted on Host main frame (PiPs never overlap each other)',
  },
  'video-overlay': {
    label: 'VIDEO BG',
    badgeClass: 'bg-[#1d3557] text-[#93c5fd]',
    title: 'Overlay permitted on Video main frame (PiPs never overlap each other)',
  },
  'guest-split': {
    label: 'GUEST SPLIT',
    badgeClass: 'bg-[#263244] text-[#e2e8f0]',
    title: 'Guest-on-Guest overlap blocked — automatically converted to clean split',
  },
};

function LayoutDiagram({
  mode,
  active,
  live,
}: {
  mode: LayoutMode;
  active: boolean;
  live: boolean;
}) {
  const fill = active
    ? 'rgba(96,165,250,0.42)'
    : live
      ? 'rgba(59,130,246,0.28)'
      : 'rgba(148,163,184,0.14)';
  const stroke = active ? '#60a5fa' : live ? '#3b82f6' : '#4b5568';
  const mainFill = active ? 'rgba(234,179,8,0.4)' : live ? 'rgba(234,179,8,0.25)' : fill;
  const mainStroke = active ? '#facc15' : stroke;

  return (
    <svg viewBox="0 0 64 36" className="w-full h-full shrink-0">
      <rect x="0.5" y="0.5" width="63" height="35" fill="#090c12" />
      {mode === 'auto-grid' && (
        <>
          <rect x="4" y="4" width="26.5" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="33.5" y="4" width="26.5" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="4" y="19.5" width="26.5" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="33.5" y="19.5" width="26.5" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
        </>
      )}
      {mode === 'hero-side' && (
        <>
          <rect x="4" y="4" width="18" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="4" y="19.5" width="18" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="25" y="4" width="35" height="28" fill={mainFill} stroke={mainStroke} strokeWidth="1.2" />
        </>
      )}
      {mode === 'hero-bottom' && (
        <>
          <rect x="4" y="4" width="56" height="16.5" fill={mainFill} stroke={mainStroke} strokeWidth="1.2" />
          <rect x="4" y="23" width="17" height="9" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="23.5" y="23" width="17" height="9" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="43" y="23" width="17" height="9" fill={fill} stroke={stroke} strokeWidth="1" />
        </>
      )}
      {mode === 'single-row' && (
        <>
          <rect x="4" y="8" width="12" height="20" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="18.5" y="8" width="12" height="20" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="33" y="8" width="12" height="20" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="47.5" y="8" width="12.5" height="20" fill={fill} stroke={stroke} strokeWidth="1" />
        </>
      )}
      {mode === 'two-tier' && (
        <>
          <rect x="4" y="4" width="12" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="18.5" y="4" width="12" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="33" y="4" width="12" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="47.5" y="4" width="12.5" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="11" y="19.5" width="12.5" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="26" y="19.5" width="12.5" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
          <rect x="41" y="19.5" width="12.5" height="12.5" fill={fill} stroke={stroke} strokeWidth="1" />
        </>
      )}
      {mode === 'pip-corner' && (
        <>
          <rect x="4" y="4" width="56" height="28" fill={mainFill} stroke={mainStroke} strokeWidth="1" />
          <rect x="7.5" y="18.5" width="19" height="10.5" fill="#090c12" stroke={stroke} strokeWidth="1.2" />
        </>
      )}
    </svg>
  );
}

function CustomLayoutDiagram({
  template,
  active,
  live,
}: {
  template: CustomLayoutTemplate;
  active: boolean;
  live: boolean;
}) {
  const zones = flattenZoneTree(template.tree, { x: 3, y: 3, width: 58, height: 30 }, 1.8);
  return (
    <svg viewBox="0 0 64 36" className="w-full h-full shrink-0">
      <rect x="0.5" y="0.5" width="63" height="35" fill="#090c12" />
      {zones.map((z) => {
        const isGfx = z.role === 'graphics';
        const isHost = z.role === 'host';
        const isVid = z.role === 'video';
        const fill = isGfx
          ? active
            ? 'rgba(234,179,8,0.42)'
            : 'rgba(234,179,8,0.2)'
          : isHost
            ? active
              ? 'rgba(96,165,250,0.45)'
              : 'rgba(59,130,246,0.26)'
            : isVid
              ? active
                ? 'rgba(45,212,191,0.34)'
                : 'rgba(45,212,191,0.16)'
              : active
                ? 'rgba(96,165,250,0.34)'
                : live
                  ? 'rgba(59,130,246,0.24)'
                  : 'rgba(148,163,184,0.14)';
        const stroke = isGfx
          ? '#eab308'
          : isHost
            ? active
              ? '#93c5fd'
              : '#3b82f6'
            : isVid
              ? '#2dd4bf'
              : active
                ? '#60a5fa'
                : '#4b5568';

        const showPip = Boolean(z.pip?.enabled && canZoneHostPip(z.role));
        const pipScale = z.pip?.scale ?? 0.28;
        const pw = Math.max(6, Math.min(z.rect.width - 3, z.rect.width * pipScale));
        const ph = Math.max(4, Math.min(z.rect.height - 3, (pw * 9) / 16));
        const isRight = z.pip?.corner === 'top-right' || z.pip?.corner === 'bottom-right';
        const isBottom = z.pip?.corner === 'bottom-left' || z.pip?.corner === 'bottom-right';
        const px = isRight ? z.rect.x + z.rect.width - pw - 1.5 : z.rect.x + 1.5;
        const py = isBottom ? z.rect.y + z.rect.height - ph - 1.5 : z.rect.y + 1.5;

        return (
          <g key={z.id}>
            <rect
              x={z.rect.x}
              y={z.rect.y}
              width={Math.max(1, z.rect.width)}
              height={Math.max(1, z.rect.height)}
              fill={fill}
              stroke={stroke}
              strokeWidth={isGfx || isHost ? '1.1' : '0.9'}
            />
            {showPip && (
              <rect
                x={px}
                y={py}
                width={pw}
                height={ph}
                fill="#090c12"
                stroke="#eab308"
                strokeWidth="0.9"
              />
            )}
          </g>
        );
      })}
    </svg>
  );
}

export function LayoutsPanel() {
  const {
    program,
    preview,
    customLayouts,
    setLayout,
    directSetLayout,
    applyCustomLayout,
    mirrorCustomLayout,
    deleteCustomLayout,
    setOfflineBehavior,
    updateGeometry,
    setVoiceOver,
  } = useStudioStore();
  const [builderOpen, setBuilderOpen] = useState(false);
  const [editingTemplate, setEditingTemplate] = useState<CustomLayoutTemplate | null>(null);
  const { geometry } = preview;

  const computed = computeStageLayout(preview);
  const activeRule = computed.compositionRule ?? 'standard';
  const ruleMeta = RULE_META[activeRule];
  const activeHostIds = getActiveHostIds(preview);

  // Live count of enabled sources grouped by broadcast classification
  const tagCounts: Record<SourceTag, number> = { host: 0, guest: 0, graphics: 0, video: 0 };
  preview.slots.forEach((sl) => {
    if (!sl.enabled) return;
    tagCounts[resolveSlotTag(sl, activeHostIds)] += 1;
  });

  const ratioPct = Math.round(geometry.heroRatio * 100);
  const pipPct = Math.round(geometry.pipScale * 100);

  return (
    <div className="space-y-3">
      {/* Compact 3×2 Click-to-Activate Wireframe Matrix (name revealed on hover) */}
      <section className="space-y-1.5">
        <div className="grid grid-cols-3 gap-1.5">
          {LAYOUT_OPTIONS.map((opt) => {
            const isStaged = preview.layout === opt.id;
            const isLive = program.layout === opt.id;
            return (
              <button
                key={opt.id}
                onClick={() => {
                  setLayout(opt.id);
                  directSetLayout(opt.id);
                }}
                title={opt.title}
                aria-label={opt.title}
                aria-pressed={isLive}
                className={`group relative w-full aspect-[16/9] p-1 flex items-center justify-center overflow-hidden transition-colors duration-150 cursor-pointer ${
                  isLive
                    ? 'bg-[#1f375b] hover:bg-[#26426d] active:bg-[#2d4e80]'
                    : isStaged
                      ? 'bg-[#172840] hover:bg-[#1e3352] active:bg-[#243d61]'
                      : 'bg-[#11161f] hover:bg-[#1a2232] active:bg-[#222c40]'
                }`}
              >
                <LayoutDiagram mode={opt.id} active={isLive} live={isStaged && !isLive} />
                <span className="pointer-events-none absolute inset-x-0 bottom-0 py-0.5 bg-[#07090d]/85 text-[9px] font-mono font-bold uppercase tracking-wider text-[#f1f5f9] text-center opacity-0 group-hover:opacity-100 transition-opacity duration-150 leading-tight">
                  {opt.name}
                </span>
              </button>
            );
          })}
        </div>

        {/* Compact Live Composition Priority & Protection Telemetry */}
        <div
          className="px-2 py-1.5 bg-[#0e131b] flex items-center justify-between gap-2 min-w-0"
          title={ruleMeta.title}
        >
          <div className="flex items-center gap-1 min-w-0">
            <span
              className={`px-1.5 h-5 text-[9px] font-mono font-bold flex items-center gap-1 shrink-0 ${ruleMeta.badgeClass}`}
            >
              <ShieldCheck size={11} strokeWidth={2.4} />
              <span>{ruleMeta.label}</span>
            </span>

            {computed.overflowSlotIds && computed.overflowSlotIds.length > 0 && (
              <span
                title={`مصادر خارج الإطار: ${computed.overflowSlotIds
                  .map((id) => {
                    const sl = preview.slots.find((s) => s.id === id);
                    return sl ? `#${sl.id} ${sl.name}` : `#${id}`;
                  })
                  .join('، ')}`}
                className="px-1.5 h-5 bg-[#451a03] text-[#fde047] text-[9px] font-mono font-bold flex items-center shrink-0 tabular-nums"
              >
                +{computed.overflowSlotIds.length} OUT
              </span>
            )}

            {computed.collapsedZoneCount && computed.collapsedZoneCount > 0 ? (
              <span
                title={`تم طيّ ${computed.collapsedZoneCount} منطقة فارغة وتمديد الجيران تلقائياً`}
                className="px-1 h-5 bg-[#172554] text-[#93c5fd] text-[8px] font-mono font-bold flex items-center shrink-0 tabular-nums"
              >
                AUTO×{computed.collapsedZoneCount}
              </span>
            ) : null}
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {SOURCE_TAG_ORDER.filter((t) => tagCounts[t] > 0).map((tagId) => {
              const meta = SOURCE_TAG_META[tagId];
              const TagIcon = meta.Icon;
              return (
                <span
                  key={tagId}
                  title={`${meta.title}: ${tagCounts[tagId]}`}
                  className="flex items-center gap-1 text-[10px] font-mono font-bold tabular-nums text-[#cbd5e1]"
                >
                  <span
                    className={`w-4 h-4 flex items-center justify-center ${
                      tagId === 'host' ? 'bg-[#eab308] text-[#07090d]' : 'text-[#9aa5b8]'
                    }`}
                  >
                    <TagIcon size={tagId === 'host' ? 10 : 12} strokeWidth={2.4} />
                  </span>
                  <span>{tagCounts[tagId]}</span>
                </span>
              );
            })}
          </div>
        </div>
      </section>

      {/* Custom Zone-Based Layouts Library */}
      <section className="space-y-1.5 pt-2.5 border-t border-[#1c222e]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
            Custom
          </h3>
          <button
            onClick={() => {
              setEditingTemplate(null);
              setBuilderOpen(true);
            }}
            title="إنشاء تخطيط مخصّص جديد"
            aria-label="إنشاء تخطيط مخصّص جديد"
            className="w-6 h-5 flex items-center justify-center tc-key-off hover:bg-[#1f375b] hover:text-[#93c5fd] cursor-pointer"
          >
            <Plus size={13} strokeWidth={2.5} />
          </button>
        </div>

        <div className="grid grid-cols-3 gap-1.5">
          {customLayouts.map((tpl) => {
            const isStaged = preview.layout === 'custom' && preview.customLayoutId === tpl.id;
            const isLive = program.layout === 'custom' && program.customLayoutId === tpl.id;
            return (
              <div
                key={tpl.id}
                className={`group relative w-full aspect-[16/9] overflow-hidden transition-colors duration-150 ${
                  isLive
                    ? 'bg-[#1f375b] hover:bg-[#26426d]'
                    : isStaged
                      ? 'bg-[#172840] hover:bg-[#1e3352]'
                      : 'bg-[#11161f] hover:bg-[#1a2232]'
                }`}
              >
                <button
                  onClick={() => applyCustomLayout(tpl.id, true)}
                  title={tpl.name}
                  aria-label={tpl.name}
                  aria-pressed={isLive}
                  className="w-full h-full p-1 flex items-center justify-center cursor-pointer"
                >
                  <CustomLayoutDiagram
                    template={tpl}
                    active={isLive}
                    live={isStaged && !isLive}
                  />
                </button>

                {/* Hover quick actions: Edit / Mirror / Delete */}
                <div className="absolute top-0.5 right-0.5 flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity duration-150 bg-[#07090d]/85 p-0.5 z-10">
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      setEditingTemplate(tpl);
                      setBuilderOpen(true);
                    }}
                    title="تعديل"
                    aria-label={`تعديل ${tpl.name}`}
                    className="w-4 h-4 flex items-center justify-center text-[#cbd5e1] hover:text-[#60a5fa] hover:bg-[#172554] cursor-pointer"
                  >
                    <Pencil size={9} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      mirrorCustomLayout(tpl.id);
                    }}
                    title="عكس أفقي"
                    aria-label={`عكس ${tpl.name}`}
                    className="w-4 h-4 flex items-center justify-center text-[#cbd5e1] hover:text-[#93c5fd] hover:bg-[#172554] cursor-pointer"
                  >
                    <FlipHorizontal2 size={9} />
                  </button>
                  <button
                    onClick={(e) => {
                      e.stopPropagation();
                      deleteCustomLayout(tpl.id);
                    }}
                    title="حذف"
                    aria-label={`حذف ${tpl.name}`}
                    className="w-4 h-4 flex items-center justify-center text-[#cbd5e1] hover:text-[#fca5a5] hover:bg-[#3f1d24] cursor-pointer"
                  >
                    <Trash2 size={9} />
                  </button>
                </div>

                {/* Hover template name overlay */}
                <span className="pointer-events-none absolute inset-x-0 bottom-0 py-0.5 px-1 bg-[#07090d]/90 text-[9px] font-bold text-[#f1f5f9] text-center truncate opacity-0 group-hover:opacity-100 transition-opacity duration-150 leading-tight">
                  {tpl.name}
                </span>
              </div>
            );
          })}
        </div>
      </section>

      {/* Compact Hero Split Controls */}
      {(preview.layout === 'hero-side' ||
        preview.layout === 'hero-bottom' ||
        preview.layout === 'auto-grid') && (
        <section className="space-y-1.5 pt-2.5 border-t border-[#1c222e]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
              Hero
            </h3>
            <div className="flex items-center gap-1">
              {preview.layout !== 'hero-bottom' && (
                <>
                  <button
                    onClick={() => updateGeometry({ heroSide: 'left' })}
                    title="Main Left"
                    className={`w-7 h-6 flex items-center justify-center cursor-pointer ${
                      geometry.heroSide === 'left' ? 'tc-key-blue' : 'tc-key-off'
                    }`}
                  >
                    <AlignLeft size={14} />
                  </button>
                  <button
                    onClick={() => updateGeometry({ heroSide: 'right' })}
                    title="Main Right"
                    className={`w-7 h-6 flex items-center justify-center cursor-pointer ${
                      geometry.heroSide === 'right' ? 'tc-key-blue' : 'tc-key-off'
                    }`}
                  >
                    <AlignRight size={14} />
                  </button>
                </>
              )}
              <SmartNumberInput
                value={ratioPct}
                onChange={(next) => updateGeometry({ heroRatio: next / 100 })}
                min={50}
                max={76}
                step={1}
                unit="%"
                size="sm"
                valueWidthClass="w-12"
                ariaLabel="Hero ratio percent"
              />
            </div>
          </div>
          <input
            type="range"
            min={50}
            max={76}
            value={ratioPct}
            onChange={(e) => updateGeometry({ heroRatio: Number(e.target.value) / 100 })}
            className="console-slider"
          />
        </section>
      )}

      {/* Compact PiP Corner & Scale Controls */}
      {preview.layout === 'pip-corner' && (
        <section className="space-y-1.5 pt-2.5 border-t border-[#1c222e]">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
              PiP
            </h3>
            <div className="flex items-center gap-1.5">
              <div className="grid grid-cols-4 gap-1">
                {PIP_CORNERS.map((c) => {
                  const active = geometry.pipCorner === c.id;
                  return (
                    <button
                      key={c.id}
                      onClick={() => updateGeometry({ pipCorner: c.id })}
                      title={c.title}
                      className={`w-7 h-6 flex items-center justify-center cursor-pointer ${
                        active ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      <svg viewBox="0 0 36 22" className="w-5 h-3.5">
                        <rect
                          x="1"
                          y="1"
                          width="34"
                          height="20"
                          fill="none"
                          stroke="currentColor"
                          strokeOpacity="0.45"
                          strokeWidth="1.6"
                        />
                        <rect x={c.cx} y={c.cy} width="8" height="5" fill="currentColor" />
                      </svg>
                    </button>
                  );
                })}
              </div>
              <SmartNumberInput
                value={pipPct}
                onChange={(next) => updateGeometry({ pipScale: next / 100 })}
                min={18}
                max={38}
                step={1}
                unit="%"
                size="sm"
                valueWidthClass="w-12"
                ariaLabel="PiP scale percent"
              />
            </div>
          </div>
          <input
            type="range"
            min={18}
            max={38}
            value={pipPct}
            onChange={(e) => updateGeometry({ pipScale: Number(e.target.value) / 100 })}
            className="console-slider"
          />
          {computed.overlapBlocked && (
            <div className="px-2 py-1 bg-[#142033] text-[10px] font-mono text-[#93c5fd] leading-snug">
              {activeRule === 'graphics-protected'
                ? 'Graphics active — auto split protects slides/charts from overlap.'
                : 'Multiple Guests active — auto split prevents Guest overlap.'}
            </div>
          )}
        </section>
      )}

      {/* Compact Voice-Over Control (ducks Video feeds when Host mic is live) */}
      <section className="space-y-1.5 pt-2.5 border-t border-[#1c222e]">
        <div className="flex items-center justify-between gap-2">
          <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
            Voice-Over
          </h3>
          <div className="flex items-center gap-1">
            {preview.voiceOver && (
              <SmartNumberInput
                value={preview.voiceOverDuckLevel ?? 20}
                onChange={(next) => setVoiceOver({ voiceOverDuckLevel: next })}
                min={0}
                max={80}
                step={1}
                unit="%"
                size="sm"
                valueWidthClass="w-12"
                ariaLabel="Video duck level percent"
                title="Video audio level (%) while Host is speaking"
              />
            )}
            <button
              onClick={() => setVoiceOver({ voiceOver: !preview.voiceOver })}
              title="Automatically duck Video audio when Host mic is live"
              aria-pressed={Boolean(preview.voiceOver)}
              className={`h-6 px-2.5 text-[10px] font-mono font-bold cursor-pointer ${
                preview.voiceOver ? 'tc-key-green' : 'tc-key-off'
              }`}
            >
              {preview.voiceOver ? 'ON' : 'OFF'}
            </button>
          </div>
        </div>
        {preview.voiceOver && (
          <input
            type="range"
            min={0}
            max={80}
            value={preview.voiceOverDuckLevel ?? 20}
            onChange={(e) => setVoiceOver({ voiceOverDuckLevel: Number(e.target.value) })}
            className="console-slider"
          />
        )}
      </section>

      {/* Auto-Hero Section */}
      <AutoHeroSection />

      {/* Compact Signal Loss */}
      <section className="space-y-1.5 pt-2.5 border-t border-[#1c222e]">
        <h2 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
          Loss
        </h2>
        <div className="grid grid-cols-3 gap-1">
          {OFFLINE_OPTIONS.map(({ id, label, Icon, title }) => {
            const active = preview.offlineBehavior === id;
            return (
              <button
                key={id}
                onClick={() => setOfflineBehavior(id)}
                title={title}
                className={`h-8 flex items-center justify-center gap-1.5 transition-colors cursor-pointer ${
                  active ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                <Icon size={13} strokeWidth={2.2} />
                <span className="text-[10px] font-mono font-bold leading-none">{label}</span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Compact Frame Geometry */}
      <section className="space-y-2 pt-2.5 border-t border-[#1c222e]">
        <h2 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
          Frame
        </h2>

        <div className="grid grid-cols-1 gap-2">
          <div className="space-y-1">
            <div className="flex justify-between items-center text-[11px] font-mono">
              <span className="text-[#9aa3b4]">Pad</span>
              <SmartNumberInput
                value={geometry.outerMargin}
                onChange={(next) => updateGeometry({ outerMargin: next })}
                min={0}
                max={96}
                step={1}
                unit="px"
                size="sm"
                valueWidthClass="w-12"
                ariaLabel="Outer margin padding"
              />
            </div>
            <input
              type="range"
              min={0}
              max={96}
              value={geometry.outerMargin}
              onChange={(e) => updateGeometry({ outerMargin: Number(e.target.value) })}
              className="console-slider"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between items-center text-[11px] font-mono">
              <span className="text-[#9aa3b4]">Gap</span>
              <SmartNumberInput
                value={geometry.windowGap}
                onChange={(next) => updateGeometry({ windowGap: next })}
                min={0}
                max={56}
                step={1}
                unit="px"
                size="sm"
                valueWidthClass="w-12"
                ariaLabel="Window gap"
              />
            </div>
            <input
              type="range"
              min={0}
              max={56}
              value={geometry.windowGap}
              onChange={(e) => updateGeometry({ windowGap: Number(e.target.value) })}
              className="console-slider"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between items-center text-[11px] font-mono">
              <span className="text-[#9aa3b4]">Line</span>
              <SmartNumberInput
                value={geometry.borderWidth}
                onChange={(next) => updateGeometry({ borderWidth: next })}
                min={0}
                max={8}
                step={1}
                unit="px"
                size="sm"
                valueWidthClass="w-12"
                ariaLabel="Border width"
              />
            </div>
            <input
              type="range"
              min={0}
              max={8}
              value={geometry.borderWidth}
              onChange={(e) => updateGeometry({ borderWidth: Number(e.target.value) })}
              className="console-slider"
            />
          </div>

          <div className="space-y-1">
            <div className="flex justify-between items-center text-[11px] font-mono">
              <span className="text-[#9aa3b4]">Rad</span>
              <SmartNumberInput
                value={geometry.borderRadius}
                onChange={(next) => updateGeometry({ borderRadius: next })}
                min={0}
                max={40}
                step={1}
                unit="px"
                size="sm"
                valueWidthClass="w-12"
                ariaLabel="Border radius"
              />
            </div>
            <input
              type="range"
              min={0}
              max={40}
              value={geometry.borderRadius}
              onChange={(e) => updateGeometry({ borderRadius: Number(e.target.value) })}
              className="console-slider"
            />
          </div>
        </div>

        <div className="grid grid-cols-5 gap-1">
          <button
            onClick={() => updateGeometry({ fitMode: 'cover' })}
            title="Cover"
            className={`h-7 text-[10px] font-mono font-bold flex items-center justify-center gap-1 cursor-pointer ${
              geometry.fitMode === 'cover' ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <Crop size={12} />
            <span>Fill</span>
          </button>
          <button
            onClick={() => updateGeometry({ fitMode: 'contain' })}
            title="Contain"
            className={`h-7 text-[10px] font-mono font-bold flex items-center justify-center gap-1 cursor-pointer ${
              geometry.fitMode === 'contain' ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <Square size={11} />
            <span>Fit</span>
          </button>
          <button
            onClick={() => updateGeometry({ transparentBg: !geometry.transparentBg })}
            title="Alpha background"
            className={`h-7 text-[10px] font-mono font-bold flex items-center justify-center gap-1 cursor-pointer ${
              geometry.transparentBg ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            <CircleSlash size={11} />
            <span>α</span>
          </button>
          <label className="h-7 bg-[#090b0f] px-1.5 flex items-center justify-center gap-1 cursor-pointer" title="Border color">
            <input
              type="color"
              value={geometry.borderColor}
              onChange={(e) => updateGeometry({ borderColor: e.target.value })}
              className="w-3.5 h-3.5 cursor-pointer bg-transparent border-0 p-0"
            />
            <span className="text-[9px] font-mono text-[#9aa3b4]">LN</span>
          </label>
          <label className="h-7 bg-[#090b0f] px-1.5 flex items-center justify-center gap-1 cursor-pointer" title="Background color">
            <input
              type="color"
              value={geometry.backgroundColor}
              onChange={(e) => updateGeometry({ backgroundColor: e.target.value, transparentBg: false })}
              className="w-3.5 h-3.5 cursor-pointer bg-transparent border-0 p-0"
            />
            <span className="text-[9px] font-mono text-[#9aa3b4]">BG</span>
          </label>
        </div>
      </section>

      <LayoutBuilderModal
        open={builderOpen}
        initialTemplate={editingTemplate}
        onClose={() => setBuilderOpen(false)}
      />
    </div>
  );
}
