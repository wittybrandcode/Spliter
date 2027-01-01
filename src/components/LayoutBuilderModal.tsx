import type React from 'react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeftRight,
  Check,
  Columns2,
  Copy,
  Crop,
  Crosshair,
  Download,
  Equal,
  Eye,
  FlipHorizontal2,
  FlipVertical2,
  Grid3x3,
  Info,
  Layers,
  LayoutGrid,
  Minus,
  Plus,
  Redo2,
  RefreshCw,
  Rows2,
  Save,
  ShieldAlert,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
  Undo2,
  Upload,
  VolumeX,
  X,
} from 'lucide-react';
import { LayoutBuilderIcon } from './StudioIcons';
import {
  CustomLayoutTemplate,
  FitMode,
  LayoutZoneNode,
  PipCorner,
  Rect,
  SlotConfig,
  ZoneEmptyPolicy,
  ZoneRole,
} from '../types';
import { getActiveHostIds, useStudioStore } from '../store/useStudioStore';
import { SmartNumberInput } from './SmartNumberInput';
import {
  canZoneHostPip,
  cloneZoneTree,
  computeCustomLayoutRects,
  countLeaves,
  countSplits,
  equalizeTreeRatios,
  findFirstLeafId,
  findLeafById,
  findNodeById,
  flattenZoneTree,
  flipZoneTreeVertical,
  generateSmartLayoutTree,
  genZoneId,
  getAllowedPipRoles,
  LAYOUT_BLUEPRINTS,
  mirrorZoneTree,
  removeLeafNode,
  rotateSplitDirection,
  SmartLayoutOptions,
  splitLeafIntoThree,
  splitLeafNode,
  swapSplitChildren,
  swapTwoLeaves,
  findDuplicatePinnedSlots,
  updateZoneNode,
} from '../utils/customLayoutEngine';
import { getSafeAreaRect, getStageDimensions } from '../utils/layoutEngine';
import { SOURCE_TAG_META } from '../utils/sourceTags';

interface LayoutBuilderModalProps {
  open: boolean;
  initialTemplate: CustomLayoutTemplate | null;
  onClose: () => void;
}

type LeftTab = 'generator' | 'blueprints' | 'tree';
type SimScenario = 'live' | 'no-gfx' | 'dual-gfx' | 'extra-guests';

const SIM_SCENARIOS: { id: SimScenario; label: string; title: string }[] = [
  { id: 'live', label: 'الواقعي', title: 'المصادر النشطة الفعلية في الاستوديو' },
  { id: 'no-gfx', label: 'بدون جرافيكس', title: 'محاكاة غياب الجرافيكس لاختبار الطيّ والبديل الذكي' },
  { id: 'dual-gfx', label: '2 جرافيكس', title: 'محاكاة مصدرَي جرافيكس لاختبار الحماية التلقائية' },
  { id: 'extra-guests', label: '+2 ضيوف', title: 'محاكاة فائض ضيوف لاختبار تنبيه Overflow والأبعاد' },
];

const EMPTY_POLICY_OPTIONS: { id: ZoneEmptyPolicy; label: string; title: string }[] = [
  { id: 'fallback', label: 'بديل ذكي', title: 'استبدال بدور بديل أو مصدر متبقٍ عند الغياب' },
  { id: 'collapse', label: 'طيّ وتمديد', title: 'إخفاء المنطقة وتمديد الشقيق لملء 100% من الفراغ' },
  { id: 'blank', label: 'ترك فارغ', title: 'إبقاء المنطقة فارغة بدون سحب مصدر آخر إليها' },
];

function checkRoleAspect(
  role: ZoneRole,
  rect: Rect,
): { ok: boolean; reason: string } {
  const aspect = rect.width / Math.max(1, rect.height);
  if (role === 'graphics') {
    if (rect.width < 420) return { ok: false, reason: 'جرافيكس ضيق (<420px)' };
    if (aspect < 1.15 || aspect > 2.4) return { ok: false, reason: 'نسبة شريحة غير مثالية' };
    return { ok: true, reason: 'آمن للجرافيكس' };
  }
  if (role === 'host' || role === 'guest') {
    if (rect.width < 260) return { ok: false, reason: 'كادر وجه ضيق (<260px)' };
    if (aspect < 0.65 || aspect > 2.3) return { ok: false, reason: 'نسبة غير مناسبة للوجوه' };
    return { ok: true, reason: 'آمن للوجوه' };
  }
  if (rect.width < 280) return { ok: false, reason: 'منطقة ضيقة (<280px)' };
  if (aspect < 0.55 || aspect > 2.65) return { ok: false, reason: 'نسبة متطرفة' };
  return { ok: true, reason: 'آمن' };
}

function getStandardAspectTag(ratio: number): string | null {
  const candidates: [number, string][] = [
    [21 / 9, '21:9'],
    [16 / 9, '16:9'],
    [3 / 2, '3:2'],
    [4 / 3, '4:3'],
    [1, '1:1'],
    [4 / 5, '4:5'],
    [9 / 16, '9:16'],
  ];
  for (const [val, label] of candidates) {
    if (Math.abs(ratio - val) <= 0.1) return label;
  }
  return null;
}

function getRoleRuleHint(role: ZoneRole): string {
  switch (role) {
    case 'host':
      return 'مقدم رئيسي • يسمح بنافذة PiP في الزاوية';
    case 'guest':
      return 'ضيف • يُمنع تراكب ضيف فوق ضيف';
    case 'video':
      return 'فيديو / B-Roll • يسمح بنافذة PiP';
    case 'graphics':
      return 'جرافيكس وشرائح • محمي 100% من التراكب + كتم';
    default:
      return 'منطقة مرنة • تستقبل أي مصدر متبقٍ';
  }
}

function getRoleShortEn(role: ZoneRole): string {
  return ROLE_OPTIONS.find((r) => r.id === role)?.short ?? role.toUpperCase();
}

const ROLE_OPTIONS: { id: ZoneRole; label: string; short: string }[] = [
  { id: 'host', label: 'مقدم', short: 'HOST' },
  { id: 'guest', label: 'ضيف', short: 'GUEST' },
  { id: 'video', label: 'فيديو', short: 'VID' },
  { id: 'graphics', label: 'جرافيكس', short: 'GFX' },
  { id: 'any', label: 'أي', short: 'ANY' },
];

const PIP_CORNERS: { id: PipCorner; cx: number; cy: number; title: string }[] = [
  { id: 'top-left', cx: 5, cy: 5, title: 'أعلى اليسار' },
  { id: 'top-right', cx: 23, cy: 5, title: 'أعلى اليمين' },
  { id: 'bottom-left', cx: 5, cy: 13, title: 'أسفل اليسار' },
  { id: 'bottom-right', cx: 23, cy: 13, title: 'أسفل اليمين' },
];

const SNAP_STEPS = [1, 2, 5, 10] as const;
const RATIO_PRESETS = [0.25, 0.33, 0.5, 0.67, 0.75];

const ROLE_SURFACE_STYLE: Record<
  ZoneRole,
  { bg: string; border: string; text: string; pipStroke: string; miniFill: string }
> = {
  host: {
    bg: 'rgba(30, 58, 95, 0.72)',
    border: '#60a5fa',
    text: '#dbeafe',
    pipStroke: '#eab308',
    miniFill: 'rgba(59,130,246,0.34)',
  },
  guest: {
    bg: 'rgba(30, 41, 59, 0.76)',
    border: '#64748b',
    text: '#e2e8f0',
    pipStroke: '#94a3b8',
    miniFill: 'rgba(148,163,184,0.22)',
  },
  video: {
    bg: 'rgba(20, 46, 56, 0.76)',
    border: '#2dd4bf',
    text: '#ccfbf1',
    pipStroke: '#2dd4bf',
    miniFill: 'rgba(45,212,191,0.24)',
  },
  graphics: {
    bg: 'rgba(58, 48, 18, 0.72)',
    border: '#eab308',
    text: '#fef08a',
    pipStroke: '#eab308',
    miniFill: 'rgba(234,179,8,0.28)',
  },
  any: {
    bg: 'rgba(22, 27, 38, 0.76)',
    border: '#475569',
    text: '#cbd5e1',
    pipStroke: '#94a3b8',
    miniFill: 'rgba(100,116,139,0.2)',
  },
};

function makeBlankTemplate(): CustomLayoutTemplate {
  return {
    id: genZoneId('custom'),
    name: 'تخطيط مخصّص جديد',
    createdAt: Date.now(),
    tree: LAYOUT_BLUEPRINTS[0].build(),
  };
}

function snapRatio(raw: number, stepPct: number): number {
  const clamped = Math.max(0.2, Math.min(0.8, raw));
  const step = Math.max(0.5, stepPct) / 100;
  return Number((Math.round(clamped / step) * step).toFixed(3));
}

interface DividerGeom {
  splitId: string;
  direction: 'row' | 'col';
  ratio: number;
  parentArea: Rect;
  centerX: number; // stage px
  centerY: number; // stage px
  sizeA: number; // stage px
  sizeB: number; // stage px
}

/**
 * Computes exact split divider positions in 1920x1080 stage space,
 * matching flattenZoneTree math 1:1 so dividers never steal space from branch B.
 */
function collectSplitDividers(
  node: LayoutZoneNode,
  area: Rect,
  gap: number,
  out: DividerGeom[] = [],
): DividerGeom[] {
  if (node.type === 'leaf') return out;
  const ratio = Math.max(0.2, Math.min(0.8, node.ratio));

  if (node.direction === 'row') {
    const availW = Math.max(20, area.width - gap);
    const wA = availW * ratio;
    const wB = availW - wA;
    const rectA: Rect = { x: area.x, y: area.y, width: wA, height: area.height };
    const rectB: Rect = { x: area.x + wA + gap, y: area.y, width: wB, height: area.height };
    out.push({
      splitId: node.id,
      direction: 'row',
      ratio,
      parentArea: area,
      centerX: area.x + wA + gap / 2,
      centerY: area.y,
      sizeA: Math.round(wA),
      sizeB: Math.round(wB),
    });
    collectSplitDividers(node.a, rectA, gap, out);
    collectSplitDividers(node.b, rectB, gap, out);
    return out;
  }

  const availH = Math.max(20, area.height - gap);
  const hA = availH * ratio;
  const hB = availH - hA;
  const rectA: Rect = { x: area.x, y: area.y, width: area.width, height: hA };
  const rectB: Rect = { x: area.x, y: area.y + hA + gap, width: area.width, height: hB };
  out.push({
    splitId: node.id,
    direction: 'col',
    ratio,
    parentArea: area,
    centerX: area.x,
    centerY: area.y + hA + gap / 2,
    sizeA: Math.round(hA),
    sizeB: Math.round(hB),
  });
  collectSplitDividers(node.a, rectA, gap, out);
  collectSplitDividers(node.b, rectB, gap, out);
  return out;
}

function RoleIcon({
  role,
  size = 13,
  boxedHost = false,
}: {
  role: ZoneRole;
  size?: number;
  boxedHost?: boolean;
}) {
  if (role === 'any') return <LayoutGrid size={size} strokeWidth={2.2} />;
  const meta = SOURCE_TAG_META[role];
  const Icon = meta.Icon;
  if (role === 'host' && boxedHost) {
    return (
      <span className="w-4 h-4 bg-[#eab308] text-[#07090d] flex items-center justify-center shrink-0">
        <Icon size={10} strokeWidth={2.5} />
      </span>
    );
  }
  return <Icon size={size} strokeWidth={2.2} />;
}

function roleLabel(role: ZoneRole): string {
  return ROLE_OPTIONS.find((r) => r.id === role)?.label ?? role;
}

function BlueprintSvg({ tree }: { tree: LayoutZoneNode }) {
  const zones = flattenZoneTree(tree, { x: 2, y: 2, width: 60, height: 32 }, 1.6);
  return (
    <svg viewBox="0 0 64 36" className="w-full h-full">
      <rect x="0.5" y="0.5" width="63" height="35" fill="#070a0f" />
      {zones.map((z) => {
        const s = ROLE_SURFACE_STYLE[z.role];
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
              fill={s.miniFill}
              stroke={s.border}
              strokeWidth="0.95"
            />
            {showPip && (
              <rect
                x={px}
                y={py}
                width={pw}
                height={ph}
                fill="#07090d"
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

function Stepper({
  label,
  value,
  min,
  max,
  onChange,
  icon,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (next: number) => void;
  icon: React.ReactNode;
}) {
  return (
    <div className="flex items-center justify-between gap-2 px-2 h-8 bg-[#0b0f17]">
      <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#cbd5e1] min-w-0">
        {icon}
        <span className="truncate">{label}</span>
      </div>
      <div className="flex items-center gap-1 shrink-0">
        <button
          onClick={() => onChange(Math.max(min, value - 1))}
          disabled={value <= min}
          className="w-6 h-6 bg-[#182234] hover:bg-[#243654] text-[#e2e8f0] disabled:opacity-30 flex items-center justify-center cursor-pointer"
        >
          <Minus size={11} />
        </button>
        <span className="w-5 text-center text-[12px] font-mono font-bold tabular-nums text-[#f1f5f9]">
          {value}
        </span>
        <button
          onClick={() => onChange(Math.min(max, value + 1))}
          disabled={value >= max}
          className="w-6 h-6 bg-[#182234] hover:bg-[#243654] text-[#e2e8f0] disabled:opacity-30 flex items-center justify-center cursor-pointer"
        >
          <Plus size={11} />
        </button>
      </div>
    </div>
  );
}

interface ActiveDragState {
  splitId: string;
  direction: 'row' | 'col';
  parentArea: Rect; // 1920x1080 stage coords
  currentRatio: number;
  fineActive: boolean;
}

export function LayoutBuilderModal({
  open,
  initialTemplate,
  onClose,
}: LayoutBuilderModalProps) {
  const { preview, customLayouts, saveCustomLayout, importCustomLayoutsJson } = useStudioStore();
  const { geometry } = preview;
  const stageDims = useMemo(() => getStageDimensions(geometry), [geometry]);
  const stageW = stageDims.width;
  const stageH = stageDims.height;

  const [draftId, setDraftId] = useState('');
  const [name, setName] = useState('');
  const [tree, setTree] = useState<LayoutZoneNode>(() => makeBlankTemplate().tree);
  const [history, setHistory] = useState<LayoutZoneNode[]>([]);
  const [future, setFuture] = useState<LayoutZoneNode[]>([]);

  const [selectedNodeId, setSelectedNodeId] = useState<string>('');
  const [dragState, setDragState] = useState<ActiveDragState | null>(null);
  const [dragLeafId, setDragLeafId] = useState<string | null>(null);
  const [hoverSwapLeafId, setHoverSwapLeafId] = useState<string | null>(null);

  const [leftTab, setLeftTab] = useState<LeftTab>('generator');
  // Default to pure Schematic Types Blueprint mode (icons only, no source photos/names)
  const [showLivePreview, setShowLivePreview] = useState(false);
  const [showHud, setShowHud] = useState(true);
  const [showSafeGuide, setShowSafeGuide] = useState(true);
  const [showGrid, setShowGrid] = useState(false);
  const [showTicker, setShowTicker] = useState(true);
  const [simScenario, setSimScenario] = useState<SimScenario>('live');
  const [snapStep, setSnapStep] = useState<number>(5);
  const [previewGap, setPreviewGap] = useState<number>(geometry.windowGap);
  const [previewPad, setPreviewPad] = useState<number>(geometry.outerMargin);
  const [feedback, setFeedback] = useState<string | null>(null);

  // Smart generator state
  const [genOpts, setGenOpts] = useState<SmartLayoutOptions>({
    hosts: 1,
    guests: 1,
    videos: 1,
    graphics: 1,
    focus: 'graphics',
    side: 'right',
    allowPip: true,
  });

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const feedbackTimerRef = useRef<number | null>(null);
  const dragOriginTreeRef = useRef<LayoutZoneNode | null>(null);

  const blueprintPreviews = useMemo(
    () => LAYOUT_BLUEPRINTS.map((bp) => ({ ...bp, previewTree: bp.build() })),
    [],
  );

  const flashFeedback = useCallback((msg: string) => {
    setFeedback(msg);
    if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    feedbackTimerRef.current = window.setTimeout(() => setFeedback(null), 2600);
  }, []);

  const commitTree = useCallback(
    (nextTree: LayoutZoneNode, nextSelectId?: string) => {
      setHistory((prev) => [...prev.slice(-39), cloneZoneTree(tree)]);
      setFuture([]);
      setTree(nextTree);
      if (nextSelectId) setSelectedNodeId(nextSelectId);
    },
    [tree],
  );

  const handleUndo = useCallback(() => {
    setHistory((prev) => {
      if (prev.length === 0) return prev;
      const previous = prev[prev.length - 1];
      setFuture((f) => [cloneZoneTree(tree), ...f.slice(0, 39)]);
      setTree(previous);
      if (!findNodeById(previous, selectedNodeId)) {
        setSelectedNodeId(findFirstLeafId(previous));
      }
      return prev.slice(0, -1);
    });
  }, [tree, selectedNodeId]);

  const handleRedo = useCallback(() => {
    setFuture((prev) => {
      if (prev.length === 0) return prev;
      const next = prev[0];
      setHistory((h) => [...h.slice(-39), cloneZoneTree(tree)]);
      setTree(next);
      if (!findNodeById(next, selectedNodeId)) {
        setSelectedNodeId(findFirstLeafId(next));
      }
      return prev.slice(1);
    });
  }, [tree, selectedNodeId]);

  useEffect(() => {
    if (!open) return;
    const base = initialTemplate ? initialTemplate : makeBlankTemplate();
    const cloned = cloneZoneTree(base.tree);
    setDraftId(base.id);
    setName(base.name);
    setTree(cloned);
    setHistory([]);
    setFuture([]);
    setSelectedNodeId(findFirstLeafId(cloned));
    setFeedback(null);
    setDragState(null);
    setDragLeafId(null);
    setHoverSwapLeafId(null);
    setPreviewGap(geometry.windowGap);
    setPreviewPad(geometry.outerMargin);
  }, [open, initialTemplate, geometry.windowGap, geometry.outerMargin]);

  // Keyboard shortcuts: Escape, Ctrl+Z/Y, and Arrow-key precision nudging for selected split
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isInput =
        target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable);
      if (e.key === 'Escape') {
        onClose();
        return;
      }
      if (isInput) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        if (e.shiftKey) handleRedo();
        else handleUndo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault();
        handleRedo();
        return;
      }
      const node = findNodeById(tree, selectedNodeId);
      if (node?.type === 'split') {
        const deltaStep = e.altKey ? 0.005 : e.shiftKey ? 0.05 : 0.01;
        if (node.direction === 'row' && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
          e.preventDefault();
          const dir = e.key === 'ArrowRight' ? 1 : -1;
          const nextRatio = Number(Math.max(0.2, Math.min(0.8, node.ratio + dir * deltaStep)).toFixed(3));
          commitTree(
            updateZoneNode(tree, node.id, (n) => (n.type === 'split' ? { ...n, ratio: nextRatio } : n)),
          );
        } else if (node.direction === 'col' && (e.key === 'ArrowUp' || e.key === 'ArrowDown')) {
          e.preventDefault();
          const dir = e.key === 'ArrowDown' ? 1 : -1;
          const nextRatio = Number(Math.max(0.2, Math.min(0.8, node.ratio + dir * deltaStep)).toFixed(3));
          commitTree(
            updateZoneNode(tree, node.id, (n) => (n.type === 'split' ? { ...n, ratio: nextRatio } : n)),
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose, handleUndo, handleRedo, tree, selectedNodeId, commitTree]);

  // Exact LTR 1920x1080 split divider dragging (holds Shift for 0.5% ultra-fine precision)
  useEffect(() => {
    if (!dragState) return;
    const onMove = (e: PointerEvent) => {
      const stageEl = stageRef.current;
      if (!stageEl) return;
      const sr = stageEl.getBoundingClientRect();
      const stageX = ((e.clientX - sr.left) / Math.max(1, sr.width)) * stageW;
      const stageY = ((e.clientY - sr.top) / Math.max(1, sr.height)) * stageH;
      const { parentArea, direction, splitId } = dragState;

      let raw: number;
      if (direction === 'row') {
        const availW = Math.max(20, parentArea.width - previewGap);
        raw = (stageX - parentArea.x - previewGap / 2) / availW;
      } else {
        const availH = Math.max(20, parentArea.height - previewGap);
        raw = (stageY - parentArea.y - previewGap / 2) / availH;
      }

      const effectiveStep = e.shiftKey ? 0.5 : snapStep;
      const nextRatio = snapRatio(raw, effectiveStep);
      setDragState((prev) =>
        prev ? { ...prev, currentRatio: nextRatio, fineActive: e.shiftKey } : null,
      );
      setTree((prev) =>
        updateZoneNode(prev, splitId, (n) =>
          n.type === 'split' ? { ...n, ratio: nextRatio } : n,
        ),
      );
    };
    const onUp = () => {
      if (dragOriginTreeRef.current) {
        setHistory((prev) => [...prev.slice(-39), dragOriginTreeRef.current!]);
        setFuture([]);
        dragOriginTreeRef.current = null;
      }
      setDragState(null);
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
    };
  }, [dragState, snapStep, previewGap]);

  useEffect(() => {
    return () => {
      if (feedbackTimerRef.current) window.clearTimeout(feedbackTimerRef.current);
    };
  }, []);

  const safeArea = useMemo(
    () => getSafeAreaRect(geometry.safeZone, geometry),
    [geometry],
  );

  const workArea: Rect = useMemo(
    () => ({
      x: safeArea.x + previewPad,
      y: safeArea.y + previewPad,
      width: Math.max(160, safeArea.width - previewPad * 2),
      height: Math.max(90, safeArea.height - previewPad * 2),
    }),
    [safeArea, previewPad],
  );

  const flattenedZones = useMemo(
    () => flattenZoneTree(tree, workArea, previewGap),
    [tree, workArea, previewGap],
  );

  const splitDividers = useMemo(
    () => collectSplitDividers(tree, workArea, previewGap),
    [tree, workArea, previewGap],
  );

  const zoneRectMap = useMemo(() => {
    const m = new Map<string, Rect>();
    flattenedZones.forEach((z) => m.set(z.id, z.rect));
    return m;
  }, [flattenedZones]);

  // Real or Simulated studio source pool mapped onto the drafted zones using the 4-Pass resolver
  const livePreviewData = useMemo(() => {
    const activeHostIds = getActiveHostIds(preview);
    const realEnabled = preview.slots.filter((sl) => sl.enabled);
    const tagOf = (s: SlotConfig): ZoneRole =>
      activeHostIds.includes(s.id)
        ? 'host'
        : s.sourceTag && s.sourceTag !== 'host'
          ? s.sourceTag
          : s.sourceType === 'screen'
            ? 'graphics'
            : 'guest';

    let pool: SlotConfig[] = [...realEnabled];
    if (simScenario === 'no-gfx') {
      pool = pool.filter((s) => tagOf(s) !== 'graphics');
    } else if (simScenario === 'dual-gfx') {
      const existingGfx = pool.filter((s) => tagOf(s) === 'graphics').length;
      if (existingGfx < 2) {
        for (let i = existingGfx; i < 2; i += 1) {
          pool.push({
            id: 91 + i,
            name: `محاكاة جرافيكس ${i + 1}`,
            role: 'Graphics',
            ndiSource: `SIM-GFX-${i + 1}`,
            sourceType: 'screen',
            enabled: true,
            showLowerThird: false,
            audioMode: 'mute',
            gain: 100,
            signalStatus: 'online',
            fitMode: 'contain',
            sourceTag: 'graphics',
          });
        }
      }
    } else if (simScenario === 'extra-guests') {
      for (let i = 0; i < 2; i += 1) {
        pool.push({
          id: 93 + i,
          name: `محاكاة ضيف ${i + 1}`,
          role: 'Guest',
          ndiSource: `SIM-GUEST-${i + 1}`,
          sourceType: 'ndi',
          enabled: true,
          showLowerThird: true,
          audioMode: 'afv',
          gain: 100,
          signalStatus: 'online',
          sourceTag: 'guest',
        });
      }
    }

    const draftTpl: CustomLayoutTemplate = {
      id: draftId || 'draft',
      name: name || 'draft',
      tree,
      createdAt: 0,
    };
    const res = computeCustomLayoutRects(
      draftTpl,
      workArea,
      previewGap,
      pool,
      activeHostIds,
      { heroSlotId: preview.heroSlotId, voiceOver: Boolean(preview.voiceOver) },
    );
    const byZoneId = new Map<string, SlotConfig>();
    flattenedZones.forEach((z) => {
      const matchEntry = Object.entries(res.rects).find(
        ([, r]) =>
          !r.isPip &&
          Math.abs(r.rect.x - z.rect.x) < 2 &&
          Math.abs(r.rect.y - z.rect.y) < 2 &&
          Math.abs(r.rect.width - z.rect.width) < 2 &&
          Math.abs(r.rect.height - z.rect.height) < 2,
      );
      if (matchEntry) {
        const slot = pool.find((s) => s.id === Number(matchEntry[0]));
        if (slot) byZoneId.set(z.id, slot);
      }
    });

    const resolvedItems = Object.entries(res.rects)
      .map(([slotIdStr, geom]) => {
        const slot = pool.find((s) => s.id === Number(slotIdStr));
        return slot ? { slot, tag: tagOf(slot), ...geom } : null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    const overflowSlots = res.overflowSlotIds
      .map((id) => pool.find((s) => s.id === id))
      .filter((x): x is SlotConfig => Boolean(x));

    return {
      byZoneId,
      resolvedItems,
      overflowSlots,
      matchedCount: Object.keys(res.rects).length,
      totalEnabled: pool.length,
      compositionRule: res.compositionRule,
      collapsedZoneCount: res.collapsedZoneCount,
      graphicsFallbackProtected: res.graphicsFallbackProtected,
    };
  }, [preview, draftId, name, tree, workArea, previewGap, flattenedZones, simScenario]);

  const selectedNode = useMemo(() => findNodeById(tree, selectedNodeId), [tree, selectedNodeId]);
  const selectedLeaf = selectedNode?.type === 'leaf' ? selectedNode : null;
  const selectedSplit = selectedNode?.type === 'split' ? selectedNode : null;
  const totalLeaves = useMemo(() => countLeaves(tree), [tree]);
  const totalSplits = useMemo(() => countSplits(tree), [tree]);

  // Guardrails & role-aware aspect validation audit
  const validation = useMemo(() => {
    const gfxZones = flattenedZones.filter((z) => z.role === 'graphics');
    const aspectIssues = flattenedZones
      .map((z) => ({ zone: z, check: checkRoleAspect(z.role, z.rect) }))
      .filter((item) => !item.check.ok);
    const protectedOk = gfxZones.every((z) => !z.pip?.enabled);
    const guestOk = flattenedZones.every(
      (z) => !(z.role === 'guest' && z.pip?.enabled && z.pip.role === 'guest'),
    );
    const duplicatePinnedIds = findDuplicatePinnedSlots(tree);
    return {
      gfxCount: gfxZones.length,
      badAspectZones: aspectIssues,
      protectedOk,
      guestOk,
      duplicatePinnedIds,
    };
  }, [flattenedZones, tree]);

  if (!open) return null;

  const tickerHeight = Math.max(40, Math.min(420, geometry.tickerHeight ?? 200));
  const tickerBottom = Math.max(0, Math.min(180, geometry.tickerBottomOffset ?? 54));
  const tickerTopPx = stageH - tickerHeight - tickerBottom;

  const safePct = {
    left: (safeArea.x / stageW) * 100,
    top: (safeArea.y / stageH) * 100,
    width: (safeArea.width / stageW) * 100,
    height: (safeArea.height / stageH) * 100,
  };

  const handleSplit = (direction: 'row' | 'col') => {
    if (!selectedLeaf) return;
    if (totalLeaves >= 8) {
      flashFeedback('الحد الأقصى 8 مناطق');
      return;
    }
    const res = splitLeafNode(tree, selectedLeaf.id, direction);
    commitTree(res.tree, res.newLeafId);
  };

  const handleSplitThree = (direction: 'row' | 'col') => {
    if (!selectedLeaf) return;
    if (totalLeaves + 2 > 8) {
      flashFeedback('الحد الأقصى 8 مناطق');
      return;
    }
    const res = splitLeafIntoThree(tree, selectedLeaf.id, direction);
    commitTree(res.tree, res.newLeafId);
    flashFeedback('تم التقسيم إلى 3 مناطق متساوية');
  };

  const handleDeleteLeaf = () => {
    if (!selectedLeaf || totalLeaves <= 1) return;
    const next = removeLeafNode(tree, selectedLeaf.id);
    commitTree(next, findFirstLeafId(next));
  };

  const updateSelectedLeaf = (
    updater: (
      leaf: Extract<LayoutZoneNode, { type: 'leaf' }>,
    ) => Extract<LayoutZoneNode, { type: 'leaf' }>,
  ) => {
    if (!selectedLeaf) return;
    const next = updateZoneNode(tree, selectedLeaf.id, (n) => (n.type === 'leaf' ? updater(n) : n));
    commitTree(next);
  };

  const handleRoleChange = (role: ZoneRole) => {
    updateSelectedLeaf((leaf) => {
      if (role === 'graphics') {
        return { ...leaf, role, fitMode: leaf.fitMode ?? 'contain', pip: undefined };
      }
      const allowed = getAllowedPipRoles(role);
      const nextPip = leaf.pip
        ? {
            ...leaf.pip,
            role: allowed.includes(leaf.pip.role) ? leaf.pip.role : allowed[0],
          }
        : undefined;
      return { ...leaf, role, pip: nextPip };
    });
  };

  const handleTogglePip = () => {
    if (!selectedLeaf || !canZoneHostPip(selectedLeaf.role)) return;
    updateSelectedLeaf((leaf) => {
      if (leaf.pip?.enabled) {
        return { ...leaf, pip: { ...leaf.pip, enabled: false } };
      }
      const allowed = getAllowedPipRoles(leaf.role);
      const defaultRole: ZoneRole = allowed.includes('host') ? 'host' : allowed[0];
      return {
        ...leaf,
        pip: {
          enabled: true,
          role: leaf.pip && allowed.includes(leaf.pip.role) ? leaf.pip.role : defaultRole,
          corner: leaf.pip?.corner ?? 'bottom-left',
          scale: leaf.pip?.scale ?? 0.28,
        },
      };
    });
  };

  const handleMirrorH = () => {
    commitTree(mirrorZoneTree(tree));
    flashFeedback('تم العكس الأفقي');
  };

  const handleFlipV = () => {
    commitTree(flipZoneTreeVertical(tree));
    flashFeedback('تم العكس العمودي');
  };

  const handleEqualize = () => {
    commitTree(equalizeTreeRatios(tree));
    flashFeedback('تم توحيد جميع النسب 50/50');
  };

  const handleGenerate = () => {
    const generated = generateSmartLayoutTree(genOpts);
    commitTree(generated, findFirstLeafId(generated));
    flashFeedback('تم توليد تخطيط متوافق مع قواعد الحماية');
  };

  const handleLoadBlueprint = (bpId: string) => {
    const bp = LAYOUT_BLUEPRINTS.find((b) => b.id === bpId);
    if (!bp) return;
    const built = bp.build();
    commitTree(built, findFirstLeafId(built));
    if (!name.trim() || name === 'تخطيط مخصّص جديد') {
      setName(bp.name);
    }
    flashFeedback(`تم تحميل قالب: ${bp.name}`);
  };

  const handleExportJson = () => {
    const template: CustomLayoutTemplate = {
      id: draftId || genZoneId('custom'),
      name: name.trim() || 'تخطيط مخصّص',
      tree: cloneZoneTree(tree),
      createdAt: initialTemplate?.createdAt ?? Date.now(),
    };
    const payload = JSON.stringify([template], null, 2);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `ndibox-layout-${template.id}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    flashFeedback('تم تصدير القالب بصيغة JSON');
  };

  const handleExportAllJson = () => {
    const payload = JSON.stringify(customLayouts, null, 2);
    const blob = new Blob([payload], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ndibox-custom-layouts.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    flashFeedback(`تم تصدير ${customLayouts.length} قوالب`);
  };

  const handleImportFile = (file: File | undefined) => {
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = typeof reader.result === 'string' ? reader.result : '';
      const count = importCustomLayoutsJson(text);
      flashFeedback(count > 0 ? `تم استيراد ${count} قالب بنجاح` : 'ملف JSON غير صالح');
    };
    reader.readAsText(file);
  };

  const handleSave = (asCopy = false) => {
    const template: CustomLayoutTemplate = {
      id: asCopy ? genZoneId('custom') : draftId || genZoneId('custom'),
      name: (name.trim() || 'تخطيط مخصّص') + (asCopy ? ' (نسخة)' : ''),
      tree: cloneZoneTree(tree),
      createdAt: asCopy ? Date.now() : (initialTemplate?.createdAt ?? Date.now()),
    };
    saveCustomLayout(template, true);
    onClose();
  };

  const renderTreeExplorer = (node: LayoutZoneNode, depth = 0): React.ReactNode => {
    const isSel = node.id === selectedNodeId;
    if (node.type === 'leaf') {
      const rect = zoneRectMap.get(node.id);
      return (
        <button
          key={node.id}
          onClick={() => setSelectedNodeId(node.id)}
          style={{ paddingRight: `${8 + depth * 12}px` }}
          className={`w-full py-1.5 pl-2 text-right flex items-center justify-between gap-1.5 cursor-pointer transition-colors ${
            isSel ? 'bg-[#1f375b] text-white' : 'bg-[#0b0f17] hover:bg-[#141c2b] text-[#cbd5e1]'
          }`}
        >
          <span className="flex items-center gap-1.5 min-w-0 text-[11px] font-bold">
            <RoleIcon role={node.role} size={12} boxedHost />
            <span className="truncate">{roleLabel(node.role)}</span>
            {node.pip?.enabled && (
              <span className="px-1 bg-[#eab308]/20 text-[#facc15] text-[8px] font-mono">
                +PiP
              </span>
            )}
          </span>
          {rect && (
            <span dir="ltr" className="text-[9px] font-mono text-[#64748b] tabular-nums shrink-0">
              {Math.round(rect.width)}×{Math.round(rect.height)}
            </span>
          )}
        </button>
      );
    }

    const isRow = node.direction === 'row';
    const pctA = Math.round(node.ratio * 100);
    return (
      <div key={node.id} className="space-y-0.5">
        <div
          style={{ paddingRight: `${6 + depth * 12}px` }}
          className={`w-full py-1 pl-1 flex items-center justify-between gap-1 transition-colors ${
            isSel ? 'bg-[#172c4a] text-[#93c5fd]' : 'bg-[#0e131d] text-[#94a3b8]'
          }`}
        >
          <button
            onClick={() => setSelectedNodeId(node.id)}
            className="flex-1 flex items-center gap-1.5 text-[10px] font-mono font-bold cursor-pointer text-right min-w-0"
          >
            {isRow ? <Columns2 size={11} /> : <Rows2 size={11} />}
            <span className="truncate">
              {isRow ? 'عمودي (يمين/يسار)' : 'أفقي (أعلى/أسفل)'} · {pctA}%
            </span>
          </button>
          <div className="flex items-center gap-0.5 shrink-0">
            <button
              onClick={() => commitTree(swapSplitChildren(tree, node.id))}
              title="عكس الفرعين A ↔ B"
              className="w-5 h-5 bg-[#182234] hover:bg-[#243654] text-[#cbd5e1] flex items-center justify-center cursor-pointer"
            >
              <ArrowLeftRight size={10} />
            </button>
            <button
              onClick={() => commitTree(rotateSplitDirection(tree, node.id))}
              title="تدوير اتجاه التقسيم"
              className="w-5 h-5 bg-[#182234] hover:bg-[#243654] text-[#cbd5e1] flex items-center justify-center cursor-pointer"
            >
              <RefreshCw size={10} />
            </button>
          </div>
        </div>
        <div className="space-y-0.5">
          {renderTreeExplorer(node.a, depth + 1)}
          {renderTreeExplorer(node.b, depth + 1)}
        </div>
      </div>
    );
  };

  const renderExactStage = () => {
    const stageArea = stageW * stageH;

    if (simScenario !== 'live' && livePreviewData.collapsedZoneCount > 0) {
      return (
        <>
          {livePreviewData.resolvedItems.map((item, idx) => {
            const st = ROLE_SURFACE_STYLE[item.tag];
            const ratio = item.rect.width / Math.max(1, item.rect.height);
            const stdTag = getStandardAspectTag(ratio);
            const areaPct = ((item.rect.width * item.rect.height) / stageArea) * 100;
            const check = checkRoleAspect(item.tag, item.rect);
            const effectiveFit = item.zoneFitMode ?? (item.tag === 'graphics' ? 'contain' : 'cover');
            const isHostRole = item.tag === 'host';
            const isCompact = item.rect.width < 430 || item.rect.height < 270;
            return (
              <div
                key={item.slot.id}
                style={{
                  left: `${(item.rect.x / stageW) * 100}%`,
                  top: `${(item.rect.y / stageH) * 100}%`,
                  width: `${(item.rect.width / stageW) * 100}%`,
                  height: `${(item.rect.height / stageH) * 100}%`,
                  backgroundColor: showLivePreview ? st.bg : '#0a0f18',
                  backgroundImage: showLivePreview
                    ? undefined
                    : `linear-gradient(to right, rgba(148,163,184,0.06) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.06) 1px, transparent 1px)`,
                  backgroundSize: showLivePreview ? undefined : '24px 24px',
                  boxShadow: `inset 0 0 0 1.5px ${st.border}`,
                  zIndex: item.zIndex,
                }}
                className="absolute flex flex-col items-center justify-center overflow-hidden"
              >
                {showLivePreview && item.slot.imageUrl && (
                  <>
                    <img
                      src={item.slot.imageUrl}
                      alt={item.slot.name}
                      draggable={false}
                      className={`absolute inset-0 w-full h-full pointer-events-none opacity-60 ${
                        effectiveFit === 'contain' ? 'object-contain bg-[#06090e]' : 'object-cover'
                      }`}
                    />
                    <div className="absolute inset-0 bg-[#05080f]/45 pointer-events-none" />
                  </>
                )}

                {!showLivePreview && (
                  <div
                    style={{ backgroundColor: st.bg, opacity: 0.36 }}
                    className="absolute inset-0 pointer-events-none"
                  />
                )}

                {showHud && (
                  <div
                    dir="ltr"
                    className="pointer-events-none absolute top-1.5 left-1.5 right-1.5 z-[3] flex items-center justify-between gap-1 text-[9px] font-mono font-bold tabular-nums"
                  >
                    <div className="flex items-center gap-1">
                      <span className="px-1.5 py-0.5 bg-[#070a10]/90 text-[#e2e8f0]">Z{idx + 1}</span>
                      {!isCompact && (
                        <span className="px-1.5 py-0.5 bg-[#070a10]/85 text-[#93c5fd]">
                          {areaPct.toFixed(1)}%
                        </span>
                      )}
                    </div>
                    <span
                      className={`px-1.5 py-0.5 ${
                        check.ok ? 'bg-[#070a10]/85 text-[#86efac]' : 'bg-[#78350f] text-[#fde68a]'
                      }`}
                    >
                      {ratio.toFixed(2)}:1{stdTag && !isCompact ? ` (${stdTag})` : ''}
                    </span>
                  </div>
                )}

                <div
                  dir="rtl"
                  style={{ color: st.text }}
                  className="relative z-[2] flex flex-col items-center gap-1.5 pointer-events-none px-2 text-center"
                >
                  {showLivePreview ? (
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-[#070a10]/85">
                      <RoleIcon role={item.tag} size={13} boxedHost />
                      <span className="text-[11px] font-bold">
                        #{item.slot.id} {item.slot.name}
                      </span>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center gap-1">
                      <div
                        className={`flex items-center justify-center ${
                          isCompact ? 'w-9 h-9' : 'w-12 h-12'
                        } ${isHostRole ? 'bg-[#eab308] text-[#07090d]' : 'bg-[#0c1320]/90'}`}
                        style={
                          isHostRole
                            ? undefined
                            : { boxShadow: `inset 0 0 0 1.5px ${st.border}`, color: st.border }
                        }
                      >
                        <RoleIcon role={item.tag} size={isCompact ? 18 : 24} />
                      </div>
                      <span className={`${isCompact ? 'text-[11px]' : 'text-[13px]'} font-bold leading-none`}>
                        {roleLabel(item.tag)}
                      </span>
                    </div>
                  )}
                  <span
                    dir="ltr"
                    className="px-2 py-0.5 bg-[#070a10]/85 text-[10px] font-mono font-bold text-[#93c5fd] tabular-nums"
                  >
                    {Math.round(item.rect.width)} × {Math.round(item.rect.height)} px
                  </span>
                </div>

                {showHud && !isCompact && (
                  <div
                    dir="rtl"
                    className="pointer-events-none absolute bottom-1.5 left-1.5 right-1.5 z-[3] flex items-center justify-center flex-wrap gap-1 text-[8px] font-mono font-bold"
                  >
                    <span className="px-1.5 py-0.5 bg-[#070a10]/85 text-[#cbd5e1] uppercase">
                      {effectiveFit === 'contain' ? 'FIT · احتواء' : 'FILL · ملء'}
                    </span>
                    {item.tag === 'graphics' && (
                      <span className="px-1.5 py-0.5 bg-[#070a10]/90 text-[#fde047]">
                        محمي · كتم
                      </span>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          <div
            dir="rtl"
            className="pointer-events-none absolute top-2 left-1/2 -translate-x-1/2 z-40 px-2.5 py-1 bg-[#eab308] text-[#07090d] text-[10px] font-bold"
          >
            معاينة الطيّ التلقائي ({livePreviewData.collapsedZoneCount} منطقة مطوية) — اختر «الواقعي» للتعديل
          </div>
        </>
      );
    }

    // Identify the largest zone by area to mark primary/hero zone cleanly
    const maxZoneArea = flattenedZones.reduce(
      (acc, item) => Math.max(acc, item.rect.width * item.rect.height),
      0,
    );

    return (
      <>
        {flattenedZones.map((z, idx) => {
          const node = findLeafById(tree, z.id);
          if (!node) return null;
          const style = ROLE_SURFACE_STYLE[node.role];
          const isSelected = node.id === selectedNodeId;
          const isDropTarget = hoverSwapLeafId === node.id && dragLeafId && dragLeafId !== node.id;
          const pipAllowed = canZoneHostPip(node.role);
          const pipVisible = Boolean(pipAllowed && node.pip?.enabled);
          const pipScalePct = Math.round((node.pip?.scale ?? 0.28) * 100);
          const pipCorner = node.pip?.corner ?? 'bottom-left';
          const isRight = pipCorner === 'top-right' || pipCorner === 'bottom-right';
          const isBottom = pipCorner === 'bottom-left' || pipCorner === 'bottom-right';
          const liveSlot = showLivePreview ? livePreviewData.byZoneId.get(node.id) : undefined;
          const aspectCheck = checkRoleAspect(node.role, z.rect);
          const aspectBad = !aspectCheck.ok;
          const ratio = z.rect.width / Math.max(1, z.rect.height);
          const stdTag = getStandardAspectTag(ratio);
          const zoneArea = z.rect.width * z.rect.height;
          const areaPct = (zoneArea / stageArea) * 100;
          const isPrimary = flattenedZones.length > 1 && Math.abs(zoneArea - maxZoneArea) < 1;
          const isHostRole = node.role === 'host';
          const effectiveFit: FitMode = node.fitMode ?? (node.role === 'graphics' ? 'contain' : 'cover');
          const isTiny = z.rect.width < 290 || z.rect.height < 185;
          const isCompact = z.rect.width < 440 || z.rect.height < 280;
          const isLarge = z.rect.width >= 560 && z.rect.height >= 360;

          return (
            <div
              key={node.id}
              draggable
              onDragStart={(e) => {
                e.stopPropagation();
                setDragLeafId(node.id);
                e.dataTransfer.effectAllowed = 'move';
              }}
              onDragOver={(e) => {
                if (!dragLeafId || dragLeafId === node.id) return;
                e.preventDefault();
                e.stopPropagation();
                setHoverSwapLeafId(node.id);
              }}
              onDragLeave={() => {
                if (hoverSwapLeafId === node.id) setHoverSwapLeafId(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                if (dragLeafId && dragLeafId !== node.id) {
                  commitTree(swapTwoLeaves(tree, dragLeafId, node.id), node.id);
                  flashFeedback('تم تبديل المنطقتين بنجاح');
                }
                setDragLeafId(null);
                setHoverSwapLeafId(null);
              }}
              onDragEnd={() => {
                setDragLeafId(null);
                setHoverSwapLeafId(null);
              }}
              onClick={(e) => {
                e.stopPropagation();
                setSelectedNodeId(node.id);
              }}
              style={{
                left: `${(z.rect.x / stageW) * 100}%`,
                top: `${(z.rect.y / stageH) * 100}%`,
                width: `${(z.rect.width / stageW) * 100}%`,
                height: `${(z.rect.height / stageH) * 100}%`,
                backgroundColor: showLivePreview ? style.bg : '#090d14',
                backgroundImage: showLivePreview
                  ? undefined
                  : 'linear-gradient(to right, rgba(148,163,184,0.065) 1px, transparent 1px), linear-gradient(to bottom, rgba(148,163,184,0.065) 1px, transparent 1px)',
                backgroundSize: showLivePreview ? undefined : '24px 24px',
                boxShadow: isDropTarget
                  ? 'inset 0 0 0 3px #facc15'
                  : isSelected
                    ? 'inset 0 0 0 2px #60a5fa'
                    : aspectBad
                      ? 'inset 0 0 0 1.5px #f59e0b'
                      : `inset 0 0 0 1px ${style.border}`,
              }}
              className="absolute flex flex-col items-center justify-center cursor-pointer overflow-hidden transition-shadow"
            >
              {/* Schematic Blueprint Role Tint & Technical Registration Guides */}
              {!showLivePreview && (
                <>
                  <div
                    style={{ backgroundColor: style.bg, opacity: isSelected ? 0.44 : 0.32 }}
                    className="absolute inset-0 pointer-events-none"
                  />
                  {/* Center hairline crosshair for alignment reference */}
                  {showHud && !isTiny && (
                    <div className="pointer-events-none absolute inset-0 opacity-20">
                      <div className="absolute left-1/2 top-3 bottom-3 w-px -translate-x-1/2 bg-[#94a3b8]/40" />
                      <div className="absolute top-1/2 left-3 right-3 h-px -translate-y-1/2 bg-[#94a3b8]/40" />
                    </div>
                  )}
                  {/* Broadcast corner L-ticks */}
                  <div className="pointer-events-none absolute inset-2 opacity-45">
                    <span
                      style={{ borderColor: style.border }}
                      className="absolute top-0 left-0 w-2.5 h-2.5 border-t border-l"
                    />
                    <span
                      style={{ borderColor: style.border }}
                      className="absolute top-0 right-0 w-2.5 h-2.5 border-t border-r"
                    />
                    <span
                      style={{ borderColor: style.border }}
                      className="absolute bottom-0 left-0 w-2.5 h-2.5 border-b border-l"
                    />
                    <span
                      style={{ borderColor: style.border }}
                      className="absolute bottom-0 right-0 w-2.5 h-2.5 border-b border-r"
                    />
                  </div>
                </>
              )}

              {/* Optional Live Source Image Background (ONLY in Live Sources mode) */}
              {showLivePreview && liveSlot?.imageUrl && (
                <>
                  <img
                    src={liveSlot.imageUrl}
                    alt={liveSlot.name}
                    draggable={false}
                    className={`absolute inset-0 w-full h-full pointer-events-none opacity-55 ${
                      effectiveFit === 'contain' ? 'object-contain bg-[#06090e]' : 'object-cover'
                    }`}
                  />
                  <div className="absolute inset-0 bg-[#05080f]/45 pointer-events-none" />
                </>
              )}

              {/* Top Telemetry HUD Header */}
              {showHud && (
                <div
                  dir="ltr"
                  className={`pointer-events-none absolute top-1.5 left-1.5 z-[4] flex items-center justify-between gap-1 text-[9px] font-mono font-bold tabular-nums ${
                    isSelected ? 'right-[86px]' : 'right-1.5'
                  }`}
                >
                  <div className="flex items-center gap-1 min-w-0">
                    <span
                      className={`px-1.5 py-0.5 shrink-0 ${
                        isSelected ? 'bg-[#2563eb] text-white' : 'bg-[#070a10]/90 text-[#e2e8f0]'
                      }`}
                    >
                      Z{idx + 1}
                    </span>
                    {isPrimary && !isTiny && (
                      <span className="px-1.5 py-0.5 bg-[#1e293b]/95 text-[#93c5fd] shrink-0">
                        MAIN
                      </span>
                    )}
                    {!isCompact && (
                      <span className="px-1.5 py-0.5 bg-[#070a10]/85 text-[#cbd5e1] shrink-0">
                        {areaPct.toFixed(1)}%
                      </span>
                    )}
                  </div>
                  {!isTiny && (
                    <span
                      title={aspectCheck.reason}
                      className={`px-1.5 py-0.5 shrink-0 ${
                        aspectBad ? 'bg-[#78350f] text-[#fde68a]' : 'bg-[#070a10]/85 text-[#86efac]'
                      }`}
                    >
                      {ratio.toFixed(2)}:1{stdTag && !isCompact ? ` (${stdTag})` : ''}
                    </span>
                  )}
                </div>
              )}

              {/* Center Zone Identity */}
              <div
                dir="rtl"
                style={{ color: style.text }}
                className="relative z-[2] flex flex-col items-center gap-1.5 pointer-events-none px-2 text-center max-w-full"
              >
                {showLivePreview ? (
                  <>
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-[#070a10]/85">
                      <RoleIcon role={node.role} size={14} boxedHost />
                      <span className="text-[11px] font-bold leading-none">
                        {roleLabel(node.role)}
                      </span>
                    </div>
                    {liveSlot && (
                      <span className="px-1.5 py-0.5 bg-[#070a10]/85 text-[10px] font-bold text-[#e2e8f0] max-w-full truncate">
                        #{liveSlot.id} {liveSlot.name}
                      </span>
                    )}
                  </>
                ) : (
                  /* Schematic Types Blueprint: Prominent Icon + Role Label + No Photos */
                  <div className="flex flex-col items-center gap-1">
                    <div
                      className={`flex items-center justify-center ${
                        isTiny ? 'w-8 h-8' : isLarge ? 'w-14 h-14' : 'w-11 h-11'
                      } ${isHostRole ? 'bg-[#eab308] text-[#07090d]' : 'bg-[#0a101b]/90'}`}
                      style={
                        isHostRole
                          ? { boxShadow: '0 0 18px rgba(234,179,8,0.22)' }
                          : { boxShadow: `inset 0 0 0 1.5px ${style.border}`, color: style.border }
                      }
                    >
                      <RoleIcon role={node.role} size={isTiny ? 16 : isLarge ? 28 : 22} />
                    </div>
                    <div className="flex items-center gap-1.5 px-2 py-0.5 bg-[#070a10]/80">
                      <span
                        className={`${
                          isTiny ? 'text-[10px]' : isLarge ? 'text-[14px]' : 'text-[12px]'
                        } font-bold leading-none`}
                      >
                        {roleLabel(node.role)}
                      </span>
                      {!isTiny && (
                        <span
                          dir="ltr"
                          className="text-[9px] font-mono font-bold text-[#94a3b8] leading-none"
                        >
                          {getRoleShortEn(node.role)}
                        </span>
                      )}
                    </div>
                    {showHud && !isCompact && (
                      <span className="px-2 py-0.5 bg-[#070a10]/70 text-[9px] text-[#cbd5e1] leading-snug max-w-[92%] truncate">
                        {getRoleRuleHint(node.role)}
                      </span>
                    )}
                  </div>
                )}

                {/* Exact Dimensions & Coordinates Readout */}
                <div
                  dir="ltr"
                  className="flex items-center justify-center flex-wrap gap-1 text-[9px] font-mono font-bold tabular-nums"
                >
                  <span
                    className={`px-1.5 py-0.5 ${
                      aspectBad
                        ? 'bg-[#78350f] text-[#fde68a]'
                        : 'bg-[#070a10]/85 text-[#f1f5f9]'
                    }`}
                  >
                    {Math.round(z.rect.width)}×{Math.round(z.rect.height)}
                    {!isTiny ? ' px' : ''}
                  </span>
                  {showHud && !isCompact && (
                    <span className="px-1.5 py-0.5 bg-[#070a10]/75 text-[#94a3b8]">
                      X:{Math.round(z.rect.x)} Y:{Math.round(z.rect.y)}
                    </span>
                  )}
                </div>

                {/* Aspect Warning Micro-Banner when risky */}
                {showHud && aspectBad && !isTiny && (
                  <span className="px-1.5 py-0.5 bg-[#78350f]/95 text-[#fde68a] text-[9px] font-bold leading-none">
                    ⚠ {aspectCheck.reason}
                  </span>
                )}
              </div>

              {/* Bottom Technical Properties & Design Helper Strip */}
              {showHud && !isTiny && (
                <div
                  dir="rtl"
                  className="pointer-events-none absolute bottom-1.5 left-1.5 right-1.5 z-[4] flex flex-wrap items-center justify-center gap-1 text-[8px] font-mono font-bold"
                >
                  <span className="px-1.5 py-0.5 bg-[#070a10]/85 text-[#cbd5e1]">
                    {effectiveFit === 'contain' ? 'FIT · احتواء' : 'FILL · ملء'}
                    {!node.fitMode && !isCompact ? ' (تلقائي)' : ''}
                  </span>

                  {node.role === 'graphics' ? (
                    <span className="px-1.5 py-0.5 bg-[#070a10]/90 text-[#fde047] flex items-center gap-1">
                      <ShieldCheck size={9} />
                      <span>محمي</span>
                      {!isCompact && (
                        <>
                          <span>·</span>
                          <VolumeX size={9} />
                          <span>كتم</span>
                        </>
                      )}
                    </span>
                  ) : node.role === 'guest' ? (
                    !isCompact && (
                      <span className="px-1.5 py-0.5 bg-[#070a10]/85 text-[#cbd5e1]">
                        لا تراكب ضيف
                      </span>
                    )
                  ) : pipVisible && node.pip ? (
                    <span className="px-1.5 py-0.5 bg-[#1e3a5f] text-[#dbeafe]">
                      PiP: {roleLabel(node.pip.role)} {pipScalePct}%
                    </span>
                  ) : (
                    !isCompact && (
                      <span className="px-1.5 py-0.5 bg-[#070a10]/75 text-[#94a3b8]">
                        PiP: متاح
                      </span>
                    )
                  )}

                  {node.emptyPolicy === 'collapse' && (
                    <span className="px-1.5 py-0.5 bg-[#0f3d2e] text-[#86efac]">طيّ وتمديد</span>
                  )}
                  {node.emptyPolicy === 'blank' && (
                    <span className="px-1.5 py-0.5 bg-[#334155] text-[#e2e8f0]">ترك فارغ</span>
                  )}
                  {node.emptyPolicy !== 'collapse' &&
                    node.emptyPolicy !== 'blank' &&
                    node.fallbackRole && (
                      <span className="px-1.5 py-0.5 bg-[#172554] text-[#93c5fd]">
                        بديل: {roleLabel(node.fallbackRole)}
                      </span>
                    )}

                  {node.pinnedSlotId != null && (
                    <span className="px-1.5 py-0.5 bg-[#1d4ed8] text-white">
                      مثبت #{node.pinnedSlotId}
                    </span>
                  )}

                  {node.borderless && (
                    <span className="px-1.5 py-0.5 bg-[#070a10]/85 text-[#cbd5e1]">بدون إطار</span>
                  )}
                </div>
              )}

              {/* Controlled PiP preview inside leaf */}
              {pipVisible && node.pip && (
                <div
                  dir="rtl"
                  style={{
                    width: `${pipScalePct}%`,
                    aspectRatio: '16 / 9',
                    top: isBottom ? undefined : '16%',
                    bottom: isBottom ? '16%' : undefined,
                    left: isRight ? undefined : '5%',
                    right: isRight ? '5%' : undefined,
                    boxShadow: `inset 0 0 0 1.5px ${ROLE_SURFACE_STYLE[node.pip.role].pipStroke}`,
                  }}
                  className="pointer-events-none absolute z-[3] bg-[#07090d]/92 flex flex-col items-center justify-center gap-0.5 text-[9px] font-bold text-[#f1f5f9]"
                >
                  <div className="flex items-center gap-1">
                    <RoleIcon role={node.pip.role} size={11} boxedHost />
                    <span className="truncate">{roleLabel(node.pip.role)}</span>
                  </div>
                  <span dir="ltr" className="text-[7px] font-mono text-[#94a3b8]">
                    PiP {pipScalePct}%
                  </span>
                </div>
              )}

              {/* Quick inline toolbar on selected leaf */}
              {isSelected && (
                <div
                  dir="rtl"
                  onClick={(e) => e.stopPropagation()}
                  className="absolute top-1.5 right-1.5 flex items-center gap-0.5 bg-[#07090d]/95 p-0.5 z-10"
                >
                  <button
                    onClick={() => handleSplit('row')}
                    title="تقسيم عمودي (يمين / يسار)"
                    className="w-6 h-6 flex items-center justify-center bg-[#182234] hover:bg-[#243654] text-[#e2e8f0] cursor-pointer"
                  >
                    <Columns2 size={12} />
                  </button>
                  <button
                    onClick={() => handleSplit('col')}
                    title="تقسيم أفقي (أعلى / أسفل)"
                    className="w-6 h-6 flex items-center justify-center bg-[#182234] hover:bg-[#243654] text-[#e2e8f0] cursor-pointer"
                  >
                    <Rows2 size={12} />
                  </button>
                  <button
                    onClick={handleDeleteLeaf}
                    disabled={totalLeaves <= 1}
                    title="دمج / حذف المنطقة"
                    className="w-6 h-6 flex items-center justify-center bg-[#182234] hover:bg-[#3f1d24] text-[#fca5a5] disabled:opacity-30 cursor-pointer"
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              )}
            </div>
          );
        })}

      {/* Exact-positioned interactive split divider handles */}
      {splitDividers.map((d) => {
        const isRow = d.direction === 'row';
        const isDraggingThis = dragState?.splitId === d.splitId;
        const isSelectedSplit = selectedNodeId === d.splitId;
        const pctA = Number((d.ratio * 100).toFixed(1));
        const pctB = Number(((1 - d.ratio) * 100).toFixed(1));

        return (
          <div
            key={d.splitId}
            onClick={(e) => {
              e.stopPropagation();
              setSelectedNodeId(d.splitId);
            }}
            onDoubleClick={(e) => {
              e.stopPropagation();
              commitTree(
                updateZoneNode(tree, d.splitId, (n) => (n.type === 'split' ? { ...n, ratio: 0.5 } : n)),
              );
              flashFeedback('تم ضبط الفاصل على 50% / 50%');
            }}
            onPointerDown={(e) => {
              e.preventDefault();
              e.stopPropagation();
              dragOriginTreeRef.current = cloneZoneTree(tree);
              setSelectedNodeId(d.splitId);
              setDragState({
                splitId: d.splitId,
                direction: d.direction,
                parentArea: d.parentArea,
                currentRatio: d.ratio,
                fineActive: e.shiftKey,
              });
            }}
            title={
              isRow
                ? 'اسحب يميناً أو يساراً • Shift للدقة العالية 0.5% • نقر مزدوج 50/50'
                : 'اسحب أعلى أو أسفل • Shift للدقة العالية 0.5% • نقر مزدوج 50/50'
            }
            style={
              isRow
                ? {
                    left: `${(d.centerX / stageW) * 100}%`,
                    top: `${(d.parentArea.y / stageH) * 100}%`,
                    height: `${(d.parentArea.height / stageH) * 100}%`,
                    width: '14px',
                    transform: 'translateX(-50%)',
                  }
                : {
                    top: `${(d.centerY / stageH) * 100}%`,
                    left: `${(d.parentArea.x / stageW) * 100}%`,
                    width: `${(d.parentArea.width / stageW) * 100}%`,
                    height: '14px',
                    transform: 'translateY(-50%)',
                  }
            }
            className={`group absolute flex items-center justify-center z-20 ${
              isRow ? 'cursor-col-resize' : 'cursor-row-resize'
            }`}
          >
            {/* Visual divider line */}
            <div
              className={`transition-colors flex items-center justify-center ${
                isRow ? 'h-full' : 'w-full'
              } ${
                isDraggingThis
                  ? isRow
                    ? 'w-[3px] bg-[#60a5fa]'
                    : 'h-[3px] bg-[#60a5fa]'
                  : isSelectedSplit
                    ? isRow
                      ? 'w-[3px] bg-[#3b82f6]'
                      : 'h-[3px] bg-[#3b82f6]'
                    : isRow
                      ? 'w-[2px] bg-[#334155]/70 group-hover:w-[3px] group-hover:bg-[#60a5fa]'
                      : 'h-[2px] bg-[#334155]/70 group-hover:h-[3px] group-hover:bg-[#60a5fa]'
              }`}
            >
              <span
                className={`${isRow ? 'w-[3px] h-7' : 'h-[3px] w-7'} ${
                  isDraggingThis || isSelectedSplit
                    ? 'bg-white'
                    : 'bg-[#94a3b8]/80 group-hover:bg-white'
                }`}
              />
            </div>

            {isDraggingThis && (
              <div
                dir="ltr"
                className="pointer-events-none absolute px-2 py-0.5 bg-[#070a10] text-[10px] font-mono font-bold text-[#93c5fd] whitespace-nowrap z-40"
                style={{ boxShadow: '0 0 0 1px #3b82f6' }}
              >
                {pctA}% / {pctB}% &nbsp;•&nbsp; {d.sizeA} / {d.sizeB}px
                {dragState?.fineActive ? ' (FINE)' : ''}
              </div>
            )}
          </div>
        );
      })}
    </>
    );
  };

  const pipAllowed = selectedLeaf ? canZoneHostPip(selectedLeaf.role) : false;
  const allowedPipRoles = selectedLeaf ? getAllowedPipRoles(selectedLeaf.role) : [];
  const pipScalePct = Math.round((selectedLeaf?.pip?.scale ?? 0.28) * 100);
  const selectedLeafRect = selectedLeaf ? zoneRectMap.get(selectedLeaf.id) : undefined;
  const selectedLeafAspect = selectedLeafRect
    ? selectedLeafRect.width / Math.max(1, selectedLeafRect.height)
    : null;

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-[#04060a]/92 flex items-center justify-center p-2 sm:p-3"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-[1440px] h-[94vh] bg-[#0d1118] flex flex-col overflow-hidden"
        style={{ boxShadow: '0 0 0 1px #232c3d' }}
      >
        {/* Top Studio Toolbar */}
        <header className="px-3 py-2 bg-[#121722] border-b border-[#1f2736] flex items-center justify-between gap-2 flex-wrap shrink-0">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <span className="w-7 h-7 bg-[#1f375b] text-[#93c5fd] flex items-center justify-center shrink-0">
              <LayoutBuilderIcon size={17} />
            </span>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="اسم التخطيط المخصّص..."
              aria-label="اسم التخطيط المخصّص"
              className="w-full max-w-[230px] h-8 px-2.5 bg-[#090c12] text-[12px] font-bold text-[#f1f5f9] focus:outline-none focus:bg-[#141c2b]"
            />
            <span className="hidden md:inline-flex items-center gap-1 px-2 h-6 bg-[#0b0f17] text-[10px] font-mono text-[#94a3b8] shrink-0">
              {totalLeaves} مناطق · {totalSplits} فواصل
            </span>
            {feedback && (
              <span className="px-2 h-6 bg-[#172554] text-[#93c5fd] text-[11px] font-bold flex items-center gap-1 shrink-0">
                <Check size={12} />
                <span>{feedback}</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-1 shrink-0 flex-wrap">
            {/* History */}
            <button
              onClick={handleUndo}
              disabled={history.length === 0}
              title="تراجع (Ctrl+Z)"
              className="w-8 h-8 tc-key-off hover:bg-[#1f293b] disabled:opacity-30 flex items-center justify-center cursor-pointer"
            >
              <Undo2 size={14} />
            </button>
            <button
              onClick={handleRedo}
              disabled={future.length === 0}
              title="إعادة (Ctrl+Y)"
              className="w-8 h-8 tc-key-off hover:bg-[#1f293b] disabled:opacity-30 flex items-center justify-center cursor-pointer"
            >
              <Redo2 size={14} />
            </button>

            <span className="w-px h-5 bg-[#232c3d] mx-0.5" />

            {/* Transform tools */}
            <button
              onClick={handleMirrorH}
              title="عكس أفقي (يمين ↔ يسار)"
              className="h-8 px-2 tc-key-off hover:bg-[#1f293b] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <FlipHorizontal2 size={13} />
              <span className="hidden xl:inline">عكس</span>
            </button>
            <button
              onClick={handleFlipV}
              title="عكس عمودي (أعلى ↔ أسفل)"
              className="h-8 px-2 tc-key-off hover:bg-[#1f293b] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <FlipVertical2 size={13} />
            </button>
            <button
              onClick={handleEqualize}
              title="توحيد جميع النسب إلى 50/50"
              className="h-8 px-2 tc-key-off hover:bg-[#1f293b] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
            >
              <Equal size={13} />
              <span className="hidden xl:inline">توازن</span>
            </button>

            <span className="w-px h-5 bg-[#232c3d] mx-0.5" />

            {/* Import / Export */}
            <button
              onClick={handleExportJson}
              title="تصدير القالب JSON"
              className="w-8 h-8 tc-key-off hover:bg-[#1f293b] flex items-center justify-center cursor-pointer"
            >
              <Download size={14} />
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              title="استيراد قوالب JSON"
              className="w-8 h-8 tc-key-off hover:bg-[#1f293b] flex items-center justify-center cursor-pointer"
            >
              <Upload size={14} />
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,application/json"
              className="hidden"
              onChange={(e) => {
                handleImportFile(e.target.files?.[0]);
                e.target.value = '';
              }}
            />

            {initialTemplate && (
              <button
                onClick={() => handleSave(true)}
                title="حفظ كقالب جديد منفصل"
                className="h-8 px-2.5 tc-key-off hover:bg-[#1f293b] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <Copy size={13} />
                <span className="hidden lg:inline">نسخة</span>
              </button>
            )}

            <button
              onClick={() => handleSave(false)}
              className="h-8 px-3 tc-key-green text-[12px] font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <Save size={14} />
              <span>حفظ وتطبيق</span>
            </button>

            <button
              onClick={onClose}
              title="إغلاق"
              aria-label="إغلاق المحرر"
              className="w-8 h-8 tc-key-off hover:bg-[#3f1d24] hover:text-[#fca5a5] flex items-center justify-center cursor-pointer"
            >
              <X size={16} />
            </button>
          </div>
        </header>

        {/* Main 3-Column Studio Workspace */}
        <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
          {/* LEFT RAIL: Smart Generator / Blueprints / Zone Tree */}
          <aside className="w-full lg:w-[260px] shrink-0 bg-[#10151e] border-b lg:border-b-0 lg:border-l border-[#1f2736] flex flex-col min-h-0">
            <div className="grid grid-cols-3 bg-[#0b0f17] border-b border-[#1f2736] shrink-0">
              {([
                { id: 'generator' as LeftTab, label: 'توليد', Icon: Sparkles },
                { id: 'blueprints' as LeftTab, label: 'قوالب', Icon: LayoutGrid },
                { id: 'tree' as LeftTab, label: 'الشجرة', Icon: Layers },
              ]).map((t) => {
                const active = leftTab === t.id;
                const Icon = t.Icon;
                return (
                  <button
                    key={t.id}
                    onClick={() => setLeftTab(t.id)}
                    className={`h-9 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      active
                        ? 'bg-[#1f375b] text-[#93c5fd]'
                        : 'text-[#94a3b8] hover:bg-[#141a26] hover:text-[#e2e8f0]'
                    }`}
                  >
                    <Icon size={12} />
                    <span>{t.label}</span>
                  </button>
                );
              })}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-3">
              {leftTab === 'generator' && (
                <>
                  <div className="space-y-1.5">
                    <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                      عدد المصادر المطلوبة
                    </h3>
                    <Stepper
                      label="المقدمون (Host)"
                      value={genOpts.hosts}
                      min={0}
                      max={2}
                      icon={<RoleIcon role="host" size={11} boxedHost />}
                      onChange={(hosts) => setGenOpts((o) => ({ ...o, hosts }))}
                    />
                    <Stepper
                      label="الضيوف (Guest)"
                      value={genOpts.guests}
                      min={0}
                      max={4}
                      icon={<RoleIcon role="guest" size={12} />}
                      onChange={(guests) => setGenOpts((o) => ({ ...o, guests }))}
                    />
                    <Stepper
                      label="الفيديو (Video)"
                      value={genOpts.videos}
                      min={0}
                      max={2}
                      icon={<RoleIcon role="video" size={12} />}
                      onChange={(videos) => setGenOpts((o) => ({ ...o, videos }))}
                    />
                    <Stepper
                      label="الجرافيكس (Graphics)"
                      value={genOpts.graphics}
                      min={0}
                      max={1}
                      icon={<RoleIcon role="graphics" size={12} />}
                      onChange={(graphics) => setGenOpts((o) => ({ ...o, graphics }))}
                    />
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-[#1f2736]">
                    <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                      أولوية المساحة الرئيسية
                    </h3>
                    <div className="grid grid-cols-2 gap-1">
                      {([
                        { id: 'graphics', label: 'جرافيكس' },
                        { id: 'video', label: 'فيديو' },
                        { id: 'host', label: 'مقدم' },
                        { id: 'balanced', label: 'متوازن' },
                      ] as const).map((f) => (
                        <button
                          key={f.id}
                          onClick={() => setGenOpts((o) => ({ ...o, focus: f.id }))}
                          className={`h-7 text-[11px] font-bold cursor-pointer ${
                            genOpts.focus === f.id ? 'tc-key-blue' : 'tc-key-off hover:bg-[#1f293b]'
                          }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5 pt-2 border-t border-[#1f2736]">
                    <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                      موضع المساحة الرئيسية
                    </h3>
                    <div className="grid grid-cols-3 gap-1">
                      {([
                        { id: 'right', label: 'يمين' },
                        { id: 'left', label: 'يسار' },
                        { id: 'top', label: 'أعلى' },
                      ] as const).map((s) => (
                        <button
                          key={s.id}
                          onClick={() => setGenOpts((o) => ({ ...o, side: s.id }))}
                          className={`h-7 text-[11px] font-bold cursor-pointer ${
                            genOpts.side === s.id ? 'tc-key-blue' : 'tc-key-off hover:bg-[#1f293b]'
                          }`}
                        >
                          {s.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <button
                    onClick={() => setGenOpts((o) => ({ ...o, allowPip: !o.allowPip }))}
                    className={`w-full h-8 px-2.5 text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                      genOpts.allowPip ? 'tc-key-blue' : 'tc-key-off'
                    }`}
                  >
                    <span>دمج PiP تلقائياً عند السماح</span>
                    <span className="text-[10px] font-mono">
                      {genOpts.allowPip ? 'ON' : 'OFF'}
                    </span>
                  </button>

                  <button
                    onClick={handleGenerate}
                    className="w-full h-9 tc-key-green text-[12px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Sparkles size={14} />
                    <span>توليد التخطيط الآن</span>
                  </button>

                  <p className="text-[10px] text-[#94a3b8] leading-relaxed bg-[#0b0f17] p-2">
                    يحترم المولّد تلقائياً حماية الجرافيكس (منفرد بوضع Fit وبدون تراكب) ومنع تراكب ضيف فوق ضيف.
                  </p>
                </>
              )}

              {leftTab === 'blueprints' && (
                <div className="space-y-2">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#94a3b8]">
                    <span>قوالب جاهزة للبداية السريعة</span>
                    <button
                      onClick={handleExportAllJson}
                      className="text-[#93c5fd] hover:underline cursor-pointer"
                    >
                      تصدير الكل ({customLayouts.length})
                    </button>
                  </div>
                  <div className="grid grid-cols-2 gap-1.5">
                    {blueprintPreviews.map((bp) => (
                      <button
                        key={bp.id}
                        onClick={() => handleLoadBlueprint(bp.id)}
                        title={bp.desc}
                        className="group p-1.5 bg-[#0b0f17] hover:bg-[#17253b] text-right flex flex-col gap-1 cursor-pointer transition-colors"
                      >
                        <div className="w-full aspect-[16/9]">
                          <BlueprintSvg tree={bp.previewTree} />
                        </div>
                        <span className="text-[10px] font-bold text-[#e2e8f0] truncate">
                          {bp.name}
                        </span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {leftTab === 'tree' && (
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-[10px] font-mono text-[#94a3b8]">
                    <span>التسلسل الهيكلي (Split-Tree)</span>
                    <span className="text-[#64748b]">{totalLeaves}Z</span>
                  </div>
                  <div className="space-y-0.5">{renderTreeExplorer(tree)}</div>
                  <p className="text-[9px] text-[#64748b] leading-snug pt-1">
                    يمكنك أيضاً سحب أي منطقة فوق منطقة أخرى داخل مساحة الرسم لتبديل أدوارهما مباشرة.
                  </p>
                </div>
              )}
            </div>
          </aside>

          {/* CENTER STAGE: Precision Interactive 16:9 Canvas */}
          <main className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#070a0f]">
            {/* Canvas view controls strip */}
            <div className="px-3 py-1.5 bg-[#0d121c] border-b border-[#1b2332] flex items-center justify-between gap-2 flex-wrap shrink-0">
              <div className="flex items-center gap-1 flex-wrap">
                {/* Dual System Switch: Schematic Types Blueprint vs Live Sources */}
                <div className="flex items-center gap-0.5 bg-[#06090e] p-0.5">
                  <button
                    onClick={() => setShowLivePreview(false)}
                    title="بناء التخطيط بأنواع المخارج والأيقونات فقط دون صور أو مصادر حقيقية"
                    className={`h-6 px-2.5 text-[10px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      !showLivePreview ? 'tc-key-blue' : 'text-[#8b95a7] hover:text-[#f1f5f9]'
                    }`}
                  >
                    <Crosshair size={11} />
                    <span>أنواع (مخطط)</span>
                  </button>
                  <button
                    onClick={() => setShowLivePreview(true)}
                    title="معاينة التخطيط على مصادر الاستوديو الحقيقية"
                    className={`h-6 px-2.5 text-[10px] font-bold flex items-center gap-1.5 cursor-pointer transition-colors ${
                      showLivePreview ? 'tc-key-blue' : 'text-[#8b95a7] hover:text-[#f1f5f9]'
                    }`}
                  >
                    <Eye size={11} />
                    <span>مصادر حية</span>
                  </button>
                </div>

                <span className="w-px h-4 bg-[#232c3d] mx-0.5 hidden sm:inline-block" />

                <button
                  onClick={() => setShowHud((v) => !v)}
                  title="إظهار أو إخفاء البيانات الهندسية والأدوات المساعدة داخل كل مخرج"
                  className={`h-6 px-2 text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer ${
                    showHud ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  <Info size={11} />
                  <span>HUD</span>
                </button>
                <button
                  onClick={() => setShowSafeGuide((v) => !v)}
                  className={`h-6 px-2 text-[10px] font-mono font-bold cursor-pointer ${
                    showSafeGuide ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  SAFE
                </button>
                <button
                  onClick={() => setShowGrid((v) => !v)}
                  className={`h-6 px-2 text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer ${
                    showGrid ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  <Grid3x3 size={11} />
                  <span>GRID</span>
                </button>
                <button
                  onClick={() => setShowTicker((v) => !v)}
                  className={`h-6 px-2 text-[10px] font-mono font-bold cursor-pointer ${
                    showTicker ? 'tc-key-blue' : 'tc-key-off'
                  }`}
                >
                  TICKER
                </button>
                <span className="w-px h-4 bg-[#232c3d] mx-1 hidden sm:inline-block" />
                <div className="flex items-center gap-0.5 bg-[#070a0f] p-0.5">
                  {SIM_SCENARIOS.map((sc) => (
                    <button
                      key={sc.id}
                      onClick={() => setSimScenario(sc.id)}
                      title={sc.title}
                      className={`h-5 px-2 text-[9px] font-bold cursor-pointer transition-colors ${
                        simScenario === sc.id
                          ? sc.id === 'live'
                            ? 'bg-[#1e293b] text-[#e2e8f0]'
                            : 'bg-[#eab308] text-[#07090d]'
                          : 'text-[#64748b] hover:text-[#cbd5e1]'
                      }`}
                    >
                      {sc.label}
                    </button>
                  ))}
                </div>
              </div>

              <div dir="ltr" className="flex items-center gap-2 flex-wrap">
                <div className="flex items-center gap-1 text-[10px] font-mono text-[#94a3b8]">
                  <span>SNAP:</span>
                  {SNAP_STEPS.map((st) => (
                    <button
                      key={st}
                      onClick={() => setSnapStep(st)}
                      className={`px-1.5 h-6 text-[10px] font-mono font-bold cursor-pointer ${
                        snapStep === st ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      {st}%
                    </button>
                  ))}
                </div>
                <div className="hidden xl:flex items-center gap-2">
                  <SmartNumberInput
                    label="GAP"
                    value={previewGap}
                    onChange={(next) => setPreviewGap(next)}
                    min={0}
                    max={48}
                    step={2}
                    size="sm"
                    valueWidthClass="w-10"
                    ariaLabel="Zone gap in pixels"
                  />
                  <SmartNumberInput
                    label="PAD"
                    value={previewPad}
                    onChange={(next) => setPreviewPad(next)}
                    min={0}
                    max={80}
                    step={2}
                    size="sm"
                    valueWidthClass="w-10"
                    ariaLabel="Outer padding in pixels"
                  />
                </div>
              </div>
            </div>

            {/* Canvas frame area — dynamically matches configured Stage / LED Wall aspect ratio */}
            <div className="flex-1 min-h-0 p-3 sm:p-4 flex items-center justify-center overflow-auto">
              <div
                ref={stageRef}
                dir="ltr"
                className="relative w-full max-w-[880px] bg-[#030508] overflow-hidden"
                style={{ aspectRatio: `${stageW} / ${stageH}`, boxShadow: 'inset 0 0 0 1px #222c3f' }}
              >
                {/* Safe area outline */}
                {showSafeGuide && (
                  <div
                    style={{
                      left: `${safePct.left}%`,
                      top: `${safePct.top}%`,
                      width: `${safePct.width}%`,
                      height: `${safePct.height}%`,
                      boxShadow: 'inset 0 0 0 1px rgba(74, 222, 128, 0.35)',
                    }}
                    className="pointer-events-none absolute"
                  />
                )}

                {/* Exact 1920x1080 zones + draggable split dividers */}
                {renderExactStage()}

                {/* Rule of Thirds & Center Crosshair Overlay */}
                {showGrid && (
                  <div className="pointer-events-none absolute inset-0 z-30">
                    <div className="absolute inset-y-0 left-1/3 w-px bg-white/15" />
                    <div className="absolute inset-y-0 left-2/3 w-px bg-white/15" />
                    <div className="absolute inset-x-0 top-1/3 h-px bg-white/15" />
                    <div className="absolute inset-x-0 top-2/3 h-px bg-white/15" />
                    <div className="absolute inset-y-0 left-1/2 w-px bg-[#60a5fa]/30" />
                    <div className="absolute inset-x-0 top-1/2 h-px bg-[#60a5fa]/30" />
                  </div>
                )}

                {/* Protected Ticker Zone indicator */}
                {showTicker && geometry.safeZone === 'news-ticker' && (
                  <div
                    style={{
                      left: `${safePct.left}%`,
                      width: `${safePct.width}%`,
                      top: `${(tickerTopPx / stageH) * 100}%`,
                      height: `${(tickerHeight / stageH) * 100}%`,
                      borderTop: '1px dashed rgba(250, 204, 21, 0.7)',
                      borderBottom: '1px dashed rgba(250, 204, 21, 0.35)',
                    }}
                    className="pointer-events-none absolute z-30 bg-[#eab308]/10 flex items-center justify-center"
                  >
                    <span className="px-2 py-0.5 bg-[#07090d]/85 text-[10px] font-mono font-bold text-[#facc15]">
                      منطقة الشريط الإخباري المحمية (TICKER)
                    </span>
                  </div>
                )}
              </div>
            </div>
          </main>

          {/* RIGHT INSPECTOR: Precision Leaf & Split Controls */}
          <aside className="w-full lg:w-[270px] shrink-0 bg-[#10151e] border-t lg:border-t-0 lg:border-r border-[#1f2736] p-3 space-y-3.5 overflow-y-auto min-h-0">
            {selectedSplit ? (
              <>
                <section className="space-y-2">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#93c5fd]">
                      خصائص الفاصل (Split)
                    </h3>
                    <span className="text-[10px] font-mono text-[#64748b]">
                      {selectedSplit.direction === 'row' ? 'ROW' : 'COL'}
                    </span>
                  </div>

                  <div className="grid grid-cols-2 gap-1">
                    <button
                      onClick={() =>
                        commitTree(
                          updateZoneNode(tree, selectedSplit.id, (n) =>
                            n.type === 'split' ? { ...n, direction: 'row' } : n,
                          ),
                        )
                      }
                      className={`h-8 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                        selectedSplit.direction === 'row' ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      <Columns2 size={13} />
                      <span>يمين/يسار</span>
                    </button>
                    <button
                      onClick={() =>
                        commitTree(
                          updateZoneNode(tree, selectedSplit.id, (n) =>
                            n.type === 'split' ? { ...n, direction: 'col' } : n,
                          ),
                        )
                      }
                      className={`h-8 text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                        selectedSplit.direction === 'col' ? 'tc-key-blue' : 'tc-key-off'
                      }`}
                    >
                      <Rows2 size={13} />
                      <span>أعلى/أسفل</span>
                    </button>
                  </div>
                </section>

                <section className="space-y-2 pt-3 border-t border-[#1f2736]">
                  {(() => {
                    const activeDiv = splitDividers.find((d) => d.splitId === selectedSplit.id);
                    const pctVal = Number((selectedSplit.ratio * 100).toFixed(1));
                    const setRatioSafe = (nextRatio: number) => {
                      const clamped = Number(Math.max(0.2, Math.min(0.8, nextRatio)).toFixed(3));
                      commitTree(
                        updateZoneNode(tree, selectedSplit.id, (n) =>
                          n.type === 'split' ? { ...n, ratio: clamped } : n,
                        ),
                      );
                    };
                    return (
                      <>
                        <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                          <span className="text-[#94a3b8]">نسبة الفرع الأول (A)</span>
                          <SmartNumberInput
                            value={pctVal}
                            onChange={(next) => setRatioSafe(next / 100)}
                            min={20}
                            max={80}
                            step={0.5}
                            precision={1}
                            unit="%"
                            size="sm"
                            valueWidthClass="w-14"
                            ariaLabel="Split first branch ratio percent"
                          />
                        </div>
                        <div dir="ltr">
                          <input
                            type="range"
                            min={20}
                            max={80}
                            step={0.5}
                            value={pctVal}
                            onChange={(e) => {
                              const r = Number(e.target.value) / 100;
                              setTree((prev) =>
                                updateZoneNode(prev, selectedSplit.id, (n) =>
                                  n.type === 'split' ? { ...n, ratio: r } : n,
                                ),
                              );
                            }}
                            className="console-slider"
                          />
                        </div>
                        {activeDiv && (
                          <div dir="ltr" className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                            <div className="px-2 py-1 bg-[#090c12] flex justify-between">
                              <span className="text-[#64748b]">A ({pctVal}%)</span>
                              <span className="text-[#93c5fd] font-bold tabular-nums">{activeDiv.sizeA}px</span>
                            </div>
                            <div className="px-2 py-1 bg-[#090c12] flex justify-between">
                              <span className="text-[#64748b]">B ({Number((100 - pctVal).toFixed(1))}%)</span>
                              <span className="text-[#cbd5e1] font-bold tabular-nums">{activeDiv.sizeB}px</span>
                            </div>
                          </div>
                        )}
                      </>
                    );
                  })()}
                  <div dir="ltr" className="grid grid-cols-5 gap-1">
                    {RATIO_PRESETS.map((rp) => {
                      const active = Math.abs(selectedSplit.ratio - rp) < 0.015;
                      return (
                        <button
                          key={rp}
                          onClick={() =>
                            commitTree(
                              updateZoneNode(tree, selectedSplit.id, (n) =>
                                n.type === 'split' ? { ...n, ratio: rp } : n,
                              ),
                            )
                          }
                          className={`h-6 text-[9px] font-mono font-bold cursor-pointer ${
                            active ? 'tc-key-blue' : 'tc-key-off hover:bg-[#1f293b]'
                          }`}
                        >
                          {Math.round(rp * 100)}
                        </button>
                      );
                    })}
                  </div>
                  <p className="text-[9px] text-[#64748b] leading-snug">
                    دقة إضافية: أسهم لوحة المفاتيح (±1%) • Shift (±5% أو سحب 0.5%) • Alt+سهم (±0.5%).
                  </p>
                </section>

                <section className="space-y-1.5 pt-3 border-t border-[#1f2736]">
                  <button
                    onClick={() => commitTree(swapSplitChildren(tree, selectedSplit.id))}
                    className="w-full h-8 px-2.5 tc-key-off hover:bg-[#1f293b] text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <ArrowLeftRight size={13} />
                    <span>تبديل الفرعين (A ↔ B)</span>
                  </button>
                  <button
                    onClick={handleEqualize}
                    className="w-full h-8 px-2.5 tc-key-off hover:bg-[#1f293b] text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Equal size={13} />
                    <span>توحيد جميع الفواصل 50/50</span>
                  </button>
                </section>
              </>
            ) : selectedLeaf ? (
              <>
                {/* Split / Merge actions */}
                <section className="space-y-1.5">
                  <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                    تقسيم المنطقة المحدّدة
                  </h3>
                  <div className="grid grid-cols-2 gap-1">
                    <button
                      onClick={() => handleSplit('row')}
                      className="h-8 tc-key-off hover:bg-[#1f293b] text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Columns2 size={13} />
                      <span>تقسيم ×2 عمودي</span>
                    </button>
                    <button
                      onClick={() => handleSplit('col')}
                      className="h-8 tc-key-off hover:bg-[#1f293b] text-[11px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <Rows2 size={13} />
                      <span>تقسيم ×2 أفقي</span>
                    </button>
                    <button
                      onClick={() => handleSplitThree('row')}
                      className="h-7 tc-key-off hover:bg-[#1f293b] text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <span>×3 أعمدة</span>
                    </button>
                    <button
                      onClick={() => handleSplitThree('col')}
                      className="h-7 tc-key-off hover:bg-[#1f293b] text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
                    >
                      <span>×3 صفوف</span>
                    </button>
                  </div>
                  <button
                    onClick={handleDeleteLeaf}
                    disabled={totalLeaves <= 1}
                    className="w-full h-7 tc-key-off hover:bg-[#3f1d24] text-[#fca5a5] disabled:opacity-30 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Trash2 size={12} />
                    <span>دمج / حذف المنطقة</span>
                  </button>
                </section>

                {/* Role selection */}
                <section className="space-y-1.5 pt-3 border-t border-[#1f2736]">
                  <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                    نوع المصدر (Role)
                  </h3>
                  <div className="grid grid-cols-2 gap-1">
                    {ROLE_OPTIONS.map((opt) => {
                      const active = selectedLeaf.role === opt.id;
                      const isHost = opt.id === 'host';
                      return (
                        <button
                          key={opt.id}
                          onClick={() => handleRoleChange(opt.id)}
                          className={`h-8 px-2 text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                            active
                              ? isHost
                                ? 'bg-[#eab308] text-[#07090d]'
                                : 'tc-key-blue'
                              : 'tc-key-off hover:bg-[#1f293b]'
                          } ${opt.id === 'any' ? 'col-span-2' : ''}`}
                        >
                          <RoleIcon role={opt.id} size={13} />
                          <span>{opt.label}</span>
                        </button>
                      );
                    })}
                  </div>
                </section>

                {/* Fit mode & Borderless */}
                <section className="space-y-2 pt-3 border-t border-[#1f2736]">
                  <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                    التأطير والإطار
                  </h3>
                  <div className="grid grid-cols-3 gap-1">
                    {([
                      { id: undefined, label: 'تلقائي', Icon: LayoutGrid },
                      { id: 'cover' as FitMode, label: 'Fill', Icon: Crop },
                      { id: 'contain' as FitMode, label: 'Fit', Icon: Square },
                    ] as const).map((item) => {
                      const active = selectedLeaf.fitMode === item.id;
                      const Icon = item.Icon;
                      return (
                        <button
                          key={item.label}
                          onClick={() =>
                            updateSelectedLeaf((leaf) => ({ ...leaf, fitMode: item.id }))
                          }
                          className={`h-7 text-[10px] font-mono font-bold flex items-center justify-center gap-1 cursor-pointer ${
                            active ? 'tc-key-blue' : 'tc-key-off hover:bg-[#1f293b]'
                          }`}
                        >
                          <Icon size={11} />
                          <span>{item.label}</span>
                        </button>
                      );
                    })}
                  </div>
                  <button
                    onClick={() =>
                      updateSelectedLeaf((leaf) => ({
                        ...leaf,
                        borderless: !leaf.borderless,
                      }))
                    }
                    className={`w-full h-8 px-2.5 text-[11px] font-bold flex items-center justify-between cursor-pointer ${
                      selectedLeaf.borderless ? 'tc-key-blue' : 'tc-key-off hover:bg-[#1f293b]'
                    }`}
                  >
                    <span>بدون إطار (Borderless)</span>
                    <span className="text-[10px] font-mono">
                      {selectedLeaf.borderless ? 'ON' : 'OFF'}
                    </span>
                  </button>
                </section>

                {/* Priority Policy: Empty Policy, Fallback Role & Optional Slot Pin */}
                <section className="space-y-2 pt-3 border-t border-[#1f2736]">
                  <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                    سياسة الأولوية والغياب
                  </h3>

                  <div className="space-y-1">
                    <span className="text-[10px] text-[#94a3b8]">عند غياب مصدر الدور</span>
                    <div className="grid grid-cols-3 gap-1">
                      {EMPTY_POLICY_OPTIONS.map((pol) => {
                        const active = (selectedLeaf.emptyPolicy ?? 'fallback') === pol.id;
                        return (
                          <button
                            key={pol.id}
                            title={pol.title}
                            onClick={() =>
                              updateSelectedLeaf((leaf) => ({
                                ...leaf,
                                emptyPolicy: pol.id,
                              }))
                            }
                            className={`h-7 px-1 text-[10px] font-bold cursor-pointer ${
                              active ? 'tc-key-blue' : 'tc-key-off hover:bg-[#1f293b]'
                            }`}
                          >
                            {pol.label}
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  {(selectedLeaf.emptyPolicy ?? 'fallback') === 'fallback' && (
                    <div className="space-y-1">
                      <span className="text-[11px] text-[#94a3b8]">الدور البديل الصريح</span>
                      <select
                        value={selectedLeaf.fallbackRole ?? ''}
                        onChange={(e) => {
                          const val = e.target.value as ZoneRole | '';
                          updateSelectedLeaf((leaf) => ({
                            ...leaf,
                            fallbackRole: val === '' ? undefined : val,
                          }));
                        }}
                        className="w-full h-8 px-2.5 bg-[#090c12] text-[12px] font-bold text-[#e2e8f0] focus:outline-none cursor-pointer"
                      >
                        <option value="">تلقائي (أفضل مصدر متبقٍ)</option>
                        <option value="video">فيديو (Video)</option>
                        <option value="host">مقدم (Host)</option>
                        <option value="guest">ضيف (Guest)</option>
                        <option value="any">أي مصدر (Any)</option>
                      </select>
                    </div>
                  )}

                  <div className="space-y-1">
                    <span className="text-[11px] text-[#94a3b8]">تثبيت مدخل محدد (اختياري)</span>
                    <select
                      value={selectedLeaf.pinnedSlotId ?? ''}
                      onChange={(e) => {
                        const raw = e.target.value;
                        updateSelectedLeaf((leaf) => ({
                          ...leaf,
                          pinnedSlotId: raw === '' ? null : Number(raw),
                        }));
                      }}
                      className="w-full h-8 px-2.5 bg-[#090c12] text-[12px] font-bold text-[#e2e8f0] focus:outline-none cursor-pointer"
                    >
                      <option value="">تلقائي حسب النوع (Auto)</option>
                      {preview.slots.map((sl) => (
                        <option key={sl.id} value={sl.id}>
                          #{sl.id} {sl.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </section>

                {/* Controlled PiP Overlay */}
                <section className="space-y-2 pt-3 border-t border-[#1f2736]">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                      نافذة عائمة (PiP)
                    </h3>
                    {pipAllowed && (
                      <button
                        onClick={handleTogglePip}
                        className={`h-6 px-2.5 text-[10px] font-mono font-bold cursor-pointer ${
                          selectedLeaf.pip?.enabled ? 'tc-key-green' : 'tc-key-off'
                        }`}
                      >
                        {selectedLeaf.pip?.enabled ? 'ON' : 'OFF'}
                      </button>
                    )}
                  </div>

                  {!pipAllowed ? (
                    <div className="p-2 bg-[#2b230d] text-[#fde047] text-[11px] flex items-start gap-2 leading-snug">
                      <ShieldAlert size={14} className="shrink-0 mt-0.5" />
                      <span>محمي — ممنوع التراكب فوق الجرافيكس.</span>
                    </div>
                  ) : (
                    selectedLeaf.pip?.enabled && (
                      <div className="space-y-2">
                        <div className="grid grid-cols-2 gap-1">
                          {allowedPipRoles.map((r) => {
                            const active = selectedLeaf.pip?.role === r;
                            return (
                              <button
                                key={r}
                                onClick={() =>
                                  updateSelectedLeaf((leaf) =>
                                    leaf.pip ? { ...leaf, pip: { ...leaf.pip, role: r } } : leaf,
                                  )
                                }
                                className={`h-7 px-1.5 text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer ${
                                  active
                                    ? r === 'host'
                                      ? 'bg-[#eab308] text-[#07090d]'
                                      : 'tc-key-blue'
                                    : 'tc-key-off hover:bg-[#1f293b]'
                                }`}
                              >
                                <RoleIcon role={r} size={11} />
                                <span>{roleLabel(r)}</span>
                              </button>
                            );
                          })}
                        </div>
                        {selectedLeaf.role === 'guest' && (
                          <p className="text-[9px] text-[#93c5fd] leading-snug">
                            مقيد: يُمنع وضع ضيف فوق ضيف.
                          </p>
                        )}
                        <div className="grid grid-cols-4 gap-1">
                          {PIP_CORNERS.map((c) => {
                            const active = selectedLeaf.pip?.corner === c.id;
                            return (
                              <button
                                key={c.id}
                                title={c.title}
                                onClick={() =>
                                  updateSelectedLeaf((leaf) =>
                                    leaf.pip ? { ...leaf, pip: { ...leaf.pip, corner: c.id } } : leaf,
                                  )
                                }
                                className={`h-7 flex items-center justify-center cursor-pointer ${
                                  active ? 'tc-key-blue' : 'tc-key-off hover:bg-[#1f293b]'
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
                        <div className="space-y-1">
                          <div className="flex items-center justify-between gap-2 text-[11px] font-mono">
                            <span className="text-[#94a3b8]">الحجم</span>
                            <SmartNumberInput
                              value={pipScalePct}
                              onChange={(next) => {
                                updateSelectedLeaf((leaf) =>
                                  leaf.pip ? { ...leaf, pip: { ...leaf.pip, scale: next / 100 } } : leaf,
                                );
                              }}
                              min={18}
                              max={38}
                              step={1}
                              unit="%"
                              size="sm"
                              valueWidthClass="w-12"
                              ariaLabel="PiP scale percent"
                            />
                          </div>
                          <input
                            type="range"
                            min={18}
                            max={38}
                            value={pipScalePct}
                            onChange={(e) => {
                              const val = Number(e.target.value) / 100;
                              updateSelectedLeaf((leaf) =>
                                leaf.pip ? { ...leaf, pip: { ...leaf.pip, scale: val } } : leaf,
                              );
                            }}
                            className="console-slider"
                          />
                        </div>
                      </div>
                    )
                  )}
                </section>

                {/* Computed 1920x1080 Geometry Readout */}
                {selectedLeafRect && (
                  <section className="space-y-1.5 pt-3 border-t border-[#1f2736]">
                    <h3 className="text-[10px] font-mono font-bold uppercase tracking-widest text-[#94a3b8]">
                      الإحداثيات ({stageW}×{stageH})
                    </h3>
                    {validation.duplicatePinnedIds.length > 0 && (
                      <div className="p-1.5 bg-[#451a03] border border-[#f59e0b]/40 text-[#fcd34d] text-[10px] leading-snug">
                        تعارض تثبيت: المصدر #{validation.duplicatePinnedIds.join(', #')} مكرر في أكثر من منطقة.
                      </div>
                    )}
                    <div className="grid grid-cols-2 gap-1 text-[10px] font-mono">
                      <div className="px-2 py-1 bg-[#090c12] flex justify-between">
                        <span className="text-[#64748b]">X</span>
                        <span className="text-[#e2e8f0] tabular-nums">{Math.round(selectedLeafRect.x)}</span>
                      </div>
                      <div className="px-2 py-1 bg-[#090c12] flex justify-between">
                        <span className="text-[#64748b]">Y</span>
                        <span className="text-[#e2e8f0] tabular-nums">{Math.round(selectedLeafRect.y)}</span>
                      </div>
                      <div className="px-2 py-1 bg-[#090c12] flex justify-between">
                        <span className="text-[#64748b]">W</span>
                        <span className="text-[#e2e8f0] tabular-nums">{Math.round(selectedLeafRect.width)}</span>
                      </div>
                      <div className="px-2 py-1 bg-[#090c12] flex justify-between">
                        <span className="text-[#64748b]">H</span>
                        <span className="text-[#e2e8f0] tabular-nums">{Math.round(selectedLeafRect.height)}</span>
                      </div>
                    </div>
                    {selectedLeafAspect !== null && selectedLeafRect && (() => {
                      const check = checkRoleAspect(selectedLeaf.role, selectedLeafRect);
                      return (
                        <div className="px-2 py-1 bg-[#090c12] flex items-center justify-between gap-2 text-[10px] font-mono">
                          <span className="text-[#64748b] truncate">{check.reason}</span>
                          <span
                            dir="ltr"
                            className={`tabular-nums font-bold shrink-0 ${
                              check.ok ? 'text-[#86efac]' : 'text-[#fbbf24]'
                            }`}
                          >
                            {selectedLeafAspect.toFixed(2)}:1
                          </span>
                        </div>
                      );
                    })()}
                  </section>
                )}
              </>
            ) : null}
          </aside>
        </div>

        {/* Bottom Guardrails & Validation Bar */}
        <footer className="px-3 py-1.5 bg-[#0b0f17] border-t border-[#1f2736] flex items-center justify-between gap-2 flex-wrap text-[10px] font-mono shrink-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <span
              className={`px-1.5 h-5 flex items-center gap-1 font-bold ${
                validation.protectedOk
                  ? 'bg-[#143022] text-[#86efac]'
                  : 'bg-[#3f1d24] text-[#fca5a5]'
              }`}
            >
              <ShieldCheck size={11} />
              <span>
                {validation.gfxCount > 0
                  ? `الجرافيكس محمي (${validation.gfxCount})`
                  : 'قواعد حماية الجرافيكس نشطة'}
              </span>
            </span>
            <span
              className={`px-1.5 h-5 flex items-center gap-1 font-bold ${
                validation.guestOk
                  ? 'bg-[#142033] text-[#93c5fd]'
                  : 'bg-[#3f1d24] text-[#fca5a5]'
              }`}
            >
              <Check size={11} />
              <span>فصل الضيوف مفعّل</span>
            </span>
            {livePreviewData.collapsedZoneCount > 0 && (
              <span className="px-1.5 h-5 bg-[#172554] text-[#93c5fd] flex items-center gap-1 font-bold">
                <span>طيّ تلقائي: {livePreviewData.collapsedZoneCount}</span>
              </span>
            )}
            {livePreviewData.graphicsFallbackProtected && (
              <span className="px-1.5 h-5 bg-[#451a03] text-[#fde047] flex items-center gap-1 font-bold">
                <ShieldAlert size={11} />
                <span>حماية جرافيكس احتياطية</span>
              </span>
            )}
            {validation.badAspectZones.length > 0 && (
              <span
                title={validation.badAspectZones
                  .map((it) => `${roleLabel(it.zone.role)}: ${it.check.reason}`)
                  .join(' • ')}
                className="px-1.5 h-5 bg-[#3b290b] text-[#fde047] flex items-center gap-1 font-bold"
              >
                <AlertTriangle size={11} />
                <span>تحذير أبعاد: {validation.badAspectZones.length}</span>
              </span>
            )}
            {livePreviewData.overflowSlots.length > 0 && (
              <span
                title={`خارج الإطار: ${livePreviewData.overflowSlots
                  .map((s) => `#${s.id} ${s.name}`)
                  .join('، ')}`}
                className="px-1.5 h-5 bg-[#451a03] text-[#fdba74] flex items-center gap-1 font-bold"
              >
                <span>+{livePreviewData.overflowSlots.length} خارج الإطار</span>
              </span>
            )}
          </div>

          <div className="flex items-center gap-3 text-[#94a3b8]">
            {simScenario !== 'live' && (
              <span className="px-1.5 h-5 bg-[#eab308] text-[#07090d] font-bold flex items-center">
                محاكاة: {SIM_SCENARIOS.find((s) => s.id === simScenario)?.label}
              </span>
            )}
            <span>
              مطابقة:{' '}
              <strong dir="ltr" className="text-[#e2e8f0] tabular-nums">
                {livePreviewData.matchedCount}/{livePreviewData.totalEnabled}
              </strong>
            </span>
          </div>
        </footer>
      </div>
    </div>
  );
}
