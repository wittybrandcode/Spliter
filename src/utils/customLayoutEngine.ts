import {
  CompositionRule,
  CustomLayoutTemplate,
  FitMode,
  LayoutZoneNode,
  PipCorner,
  Rect,
  SlotConfig,
  SourceTag,
  ZoneEmptyPolicy,
  ZoneRole,
} from '../types';
import { resolveSlotTag } from './sourceTags';
import { deepCloneValue } from './equality';

let idSeq = 1;
export function genZoneId(prefix = 'z'): string {
  idSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${idSeq}`;
}

export interface FlattenedZone {
  id: string;
  rect: Rect;
  role: ZoneRole;
  fitMode?: FitMode;
  borderless?: boolean;
  emptyPolicy?: ZoneEmptyPolicy;
  fallbackRole?: ZoneRole;
  pinnedSlotId?: number | null;
  pip?: {
    enabled: boolean;
    role: ZoneRole;
    corner: PipCorner;
    scale: number;
  };
}

/**
 * Recursively computes exact non-overlapping rectangles for every leaf zone in a split tree.
 */
export function flattenZoneTree(node: LayoutZoneNode, area: Rect, gap: number): FlattenedZone[] {
  if (node.type === 'leaf') {
    return [
      {
        id: node.id,
        rect: area,
        role: node.role,
        fitMode: node.fitMode,
        borderless: node.borderless,
        emptyPolicy: node.emptyPolicy,
        fallbackRole: node.fallbackRole,
        pinnedSlotId: node.pinnedSlotId,
        pip: node.pip,
      },
    ];
  }

  const ratio = Math.max(0.2, Math.min(0.8, node.ratio));
  if (node.direction === 'row') {
    const availW = Math.max(20, area.width - gap);
    const wA = availW * ratio;
    const wB = availW - wA;
    const rectA: Rect = { x: area.x, y: area.y, width: wA, height: area.height };
    const rectB: Rect = { x: area.x + wA + gap, y: area.y, width: wB, height: area.height };
    return [...flattenZoneTree(node.a, rectA, gap), ...flattenZoneTree(node.b, rectB, gap)];
  }

  const availH = Math.max(20, area.height - gap);
  const hA = availH * ratio;
  const hB = availH - hA;
  const rectA: Rect = { x: area.x, y: area.y, width: area.width, height: hA };
  const rectB: Rect = { x: area.x, y: area.y + hA + gap, width: area.width, height: hB };
  return [...flattenZoneTree(node.a, rectA, gap), ...flattenZoneTree(node.b, rectB, gap)];
}

/**
 * Mirrors every horizontal split (`row`) left-to-right and flips PiP corners accordingly.
 */
export function mirrorZoneTree(node: LayoutZoneNode): LayoutZoneNode {
  if (node.type === 'leaf') {
    if (!node.pip) return { ...node };
    const flippedCorner: PipCorner =
      node.pip.corner === 'top-left'
        ? 'top-right'
        : node.pip.corner === 'top-right'
          ? 'top-left'
          : node.pip.corner === 'bottom-left'
            ? 'bottom-right'
            : 'bottom-left';
    return {
      ...node,
      pip: { ...node.pip, corner: flippedCorner },
    };
  }
  if (node.direction === 'row') {
    return {
      ...node,
      ratio: Number((1 - node.ratio).toFixed(3)),
      a: mirrorZoneTree(node.b),
      b: mirrorZoneTree(node.a),
    };
  }
  return {
    ...node,
    a: mirrorZoneTree(node.a),
    b: mirrorZoneTree(node.b),
  };
}

export function cloneZoneTree(node: LayoutZoneNode): LayoutZoneNode {
  return deepCloneValue(node);
}

export function updateZoneNode(
  root: LayoutZoneNode,
  targetId: string,
  updater: (node: LayoutZoneNode) => LayoutZoneNode,
): LayoutZoneNode {
  if (root.id === targetId) return updater(root);
  if (root.type === 'leaf') return root;
  return {
    ...root,
    a: updateZoneNode(root.a, targetId, updater),
    b: updateZoneNode(root.b, targetId, updater),
  };
}

export function splitLeafNode(
  root: LayoutZoneNode,
  targetId: string,
  direction: 'row' | 'col',
): { tree: LayoutZoneNode; newLeafId: string } {
  const newLeafId = genZoneId('z');
  const tree = updateZoneNode(root, targetId, (node) => {
    if (node.type !== 'leaf') return node;
    const sibling: LayoutZoneNode = {
      type: 'leaf',
      id: newLeafId,
      role: node.role === 'graphics' ? 'guest' : node.role === 'host' ? 'guest' : 'any',
    };
    return {
      type: 'split',
      id: genZoneId('sp'),
      direction,
      ratio: 0.5,
      a: node,
      b: sibling,
    };
  });
  return { tree, newLeafId };
}

export function removeLeafNode(root: LayoutZoneNode, targetId: string): LayoutZoneNode {
  if (root.type === 'leaf') return root;
  if (root.a.id === targetId) return root.b;
  if (root.b.id === targetId) return root.a;
  return {
    ...root,
    a: removeLeafNode(root.a, targetId),
    b: removeLeafNode(root.b, targetId),
  };
}

export function findFirstLeafId(node: LayoutZoneNode): string {
  if (node.type === 'leaf') return node.id;
  return findFirstLeafId(node.a);
}

export function findLeafById(node: LayoutZoneNode, id: string): Extract<LayoutZoneNode, { type: 'leaf' }> | null {
  if (node.type === 'leaf') return node.id === id ? node : null;
  return findLeafById(node.a, id) ?? findLeafById(node.b, id);
}

export function countLeaves(node: LayoutZoneNode): number {
  if (node.type === 'leaf') return 1;
  return countLeaves(node.a) + countLeaves(node.b);
}

export function treeHasGraphicsZone(node: LayoutZoneNode): boolean {
  if (node.type === 'leaf') return node.role === 'graphics';
  return treeHasGraphicsZone(node.a) || treeHasGraphicsZone(node.b);
}

export function canZoneHostPip(role: ZoneRole): boolean {
  // HARD INVARIANT: Graphics zones can NEVER accept any overlaid PiP container.
  return role !== 'graphics';
}

export function getAllowedPipRoles(parentRole: ZoneRole): ZoneRole[] {
  // HARD INVARIANT: Graphics never goes inside PiP, and Guest never overlays Guest.
  if (parentRole === 'guest') return ['video', 'host'];
  return ['host', 'guest', 'video', 'any'];
}

export function isValidCustomTemplate(raw: unknown): raw is CustomLayoutTemplate {
  if (!raw || typeof raw !== 'object') return false;
  const t = raw as Partial<CustomLayoutTemplate>;
  return (
    typeof t.id === 'string' &&
    typeof t.name === 'string' &&
    Boolean(t.tree && typeof t.tree === 'object' && ('type' in t.tree))
  );
}

export interface CustomLayoutComputeOptions {
  heroSlotId?: number | null;
  voiceOver?: boolean;
}

export interface CustomLayoutRectResult {
  rects: Record<
    number,
    {
      rect: Rect;
      isHero: boolean;
      isPip: boolean;
      zIndex: number;
      zoneFitMode?: FitMode;
      zoneBorderless?: boolean;
    }
  >;
  compositionRule: CompositionRule;
  overlapBlocked: boolean;
  overflowSlotIds: number[];
  collapsedZoneCount: number;
  graphicsFallbackProtected: boolean;
}

function isFaceSafeAspect(rect: Rect, stageWidth: number): boolean {
  const aspect = rect.width / Math.max(1, rect.height);
  const minFaceW = Math.max(110, Math.round(stageWidth * 0.135));
  return rect.width >= minFaceW && aspect >= 0.6 && aspect <= 2.4;
}

/**
 * Returns any slot IDs that are pinned to more than one zone leaf in a custom layout tree.
 */
export function findDuplicatePinnedSlots(node: LayoutZoneNode): number[] {
  const counts = new Map<number, number>();
  const walk = (n: LayoutZoneNode) => {
    if (n.type === 'leaf') {
      if (n.pinnedSlotId != null) {
        counts.set(n.pinnedSlotId, (counts.get(n.pinnedSlotId) ?? 0) + 1);
      }
      return;
    }
    walk(n.a);
    walk(n.b);
  };
  walk(node);
  return Array.from(counts.entries())
    .filter(([, count]) => count > 1)
    .map(([slotId]) => slotId);
}

function countLeavesOf(node: LayoutZoneNode): number {
  if (node.type === 'leaf') return 1;
  return countLeavesOf(node.a) + countLeavesOf(node.b);
}

/**
 * Recursively prunes leaf zones marked `emptyPolicy: 'collapse'` when they have no matching
 * source (pinned slot, primary role, or explicit fallbackRole), expanding siblings to fill 100%.
 */
function collapseEmptyZones(
  node: LayoutZoneNode,
  canSatisfyLeaf: (leaf: Extract<LayoutZoneNode, { type: 'leaf' }>) => boolean,
): { node: LayoutZoneNode | null; collapsed: number } {
  if (node.type === 'leaf') {
    if (node.emptyPolicy === 'collapse' && !canSatisfyLeaf(node)) {
      return { node: null, collapsed: 1 };
    }
    return { node, collapsed: 0 };
  }

  const left = collapseEmptyZones(node.a, canSatisfyLeaf);
  const right = collapseEmptyZones(node.b, canSatisfyLeaf);
  const totalCollapsed = left.collapsed + right.collapsed;

  if (!left.node && !right.node) return { node: null, collapsed: totalCollapsed };
  if (!left.node) return { node: right.node, collapsed: totalCollapsed };
  if (!right.node) return { node: left.node, collapsed: totalCollapsed };

  return {
    node: { ...node, a: left.node, b: right.node },
    collapsed: totalCollapsed,
  };
}

export function computeCustomLayoutRects(
  template: CustomLayoutTemplate,
  workArea: Rect,
  gap: number,
  participatingSlots: SlotConfig[],
  activeHostIds: number[],
  options?: CustomLayoutComputeOptions,
): CustomLayoutRectResult {
  const tagOf = (s: SlotConfig): SourceTag => resolveSlotTag(s, activeHostIds);
  const explicitHeroId =
    options?.heroSlotId != null && participatingSlots.some((s) => s.id === options.heroSlotId)
      ? options.heroSlotId
      : null;
  const voiceOver = Boolean(options?.voiceOver);

  // Pre-pass: check available counts per tag for smart collapse-on-empty
  const rolePoolCount: Record<SourceTag, number> = { host: 0, guest: 0, video: 0, graphics: 0 };
  const slotById = new Map<number, SlotConfig>();
  participatingSlots.forEach((s) => {
    slotById.set(s.id, s);
    rolePoolCount[tagOf(s)] += 1;
  });

  // Track reservations during collapse check so 2 collapse zones of same role don't both stay alive for 1 source
  const collapseReserved: Record<SourceTag, number> = { host: 0, guest: 0, video: 0, graphics: 0 };
  const collapseReservedIds = new Set<number>();
  const canSatisfyLeaf = (leaf: Extract<LayoutZoneNode, { type: 'leaf' }>): boolean => {
    if (leaf.pinnedSlotId != null) {
      const pinned = slotById.get(leaf.pinnedSlotId);
      if (pinned && !collapseReservedIds.has(pinned.id)) {
        collapseReservedIds.add(pinned.id);
        return true;
      }
    }
    const checkRole = (r: ZoneRole | undefined): boolean => {
      if (!r) return false;
      if (r === 'any') {
        const totalAvail = participatingSlots.filter((s) => !collapseReservedIds.has(s.id)).length;
        return totalAvail > 0;
      }
      if (rolePoolCount[r] > collapseReserved[r]) {
        collapseReserved[r] += 1;
        return true;
      }
      return false;
    };
    if (checkRole(leaf.role)) return true;
    if (leaf.fallbackRole && checkRole(leaf.fallbackRole)) return true;
    return false;
  };

  let collapsedZoneCount = 0;
  let workingTree = template.tree;
  if (countLeavesOf(template.tree) > 1 && participatingSlots.length > 0) {
    const collapsed = collapseEmptyZones(template.tree, canSatisfyLeaf);
    if (collapsed.node) {
      workingTree = collapsed.node;
      collapsedZoneCount = collapsed.collapsed;
    }
  }

  const zones = flattenZoneTree(workingTree, workArea, gap);
  const rects: CustomLayoutRectResult['rects'] = {};
  const areaOf = (r: Rect) => r.width * r.height;
  const zonesByAreaDesc = [...zones].sort((a, b) => areaOf(b.rect) - areaOf(a.rect));
  const largestZoneId = zonesByAreaDesc[0]?.id;

  // Priority-sorted pool respecting director's explicit Hero crown (`heroSlotId`)
  // and `voiceOver` mode (Video takes precedence over Host when unpinned).
  const roleRank: Record<SourceTag, number> = voiceOver
    ? { video: 0, host: 1, guest: 2, graphics: 3 }
    : { host: 0, guest: 1, video: 2, graphics: 3 };

  const sortedPool = [...participatingSlots].sort((a, b) => {
    if (explicitHeroId !== null) {
      if (a.id === explicitHeroId) return -1;
      if (b.id === explicitHeroId) return 1;
    }
    const ta = roleRank[tagOf(a)];
    const tb = roleRank[tagOf(b)];
    if (ta !== tb) return ta - tb;
    return a.id - b.id;
  });

  const usedIds = new Set<number>();
  const zoneAssignment = new Map<string, { slot: SlotConfig; isFallback: boolean }>();

  let hasGraphicsProtected = false;
  let graphicsFallbackProtected = false;
  let hasOverlay = false;
  let overlayBlocked = false;

  const pickByRole = (
    role: ZoneRole,
    disallowGraphics = false,
    preferHero = true,
  ): SlotConfig | null => {
    if (role !== 'any') {
      if (preferHero && explicitHeroId !== null && !usedIds.has(explicitHeroId)) {
        const heroSlot = slotById.get(explicitHeroId);
        if (heroSlot && tagOf(heroSlot) === role) return heroSlot;
      }
      return sortedPool.find((sl) => !usedIds.has(sl.id) && tagOf(sl) === role) ?? null;
    }
    return (
      sortedPool.find(
        (sl) => !usedIds.has(sl.id) && (!disallowGraphics || tagOf(sl) !== 'graphics'),
      ) ?? null
    );
  };

  // PASS 0: Explicit Director Slot Pins (`pinnedSlotId`)
  for (const z of zonesByAreaDesc) {
    if (z.pinnedSlotId == null || zoneAssignment.has(z.id)) continue;
    const pinned = slotById.get(z.pinnedSlotId);
    if (!pinned || usedIds.has(pinned.id)) continue;
    const pinnedTag = tagOf(pinned);
    zoneAssignment.set(z.id, { slot: pinned, isFallback: z.role !== 'any' && z.role !== pinnedTag });
    usedIds.add(pinned.id);
    if (pinnedTag === 'graphics') {
      hasGraphicsProtected = true;
      if (z.role !== 'graphics') graphicsFallbackProtected = true;
    }
  }

  // PASS 1: Exact-Role Zones (largest zone first: `graphics` -> `host`/`video` -> `guest`)
  // Because `zonesByAreaDesc` is sorted largest-first and `pickByRole` prefers `heroSlotId`,
  // the Crowned source ALWAYS lands in the largest rectangle matching its role.
  const exactRoleOrder: ZoneRole[] = voiceOver
    ? ['graphics', 'video', 'host', 'guest']
    : ['graphics', 'host', 'video', 'guest'];

  for (const r of exactRoleOrder) {
    for (const z of zonesByAreaDesc) {
      if (z.role !== r || zoneAssignment.has(z.id)) continue;
      const chosen = pickByRole(r, false, true);
      if (chosen) {
        zoneAssignment.set(z.id, { slot: chosen, isFallback: false });
        usedIds.add(chosen.id);
        if (tagOf(chosen) === 'graphics') hasGraphicsProtected = true;
      }
    }
  }

  // PASS 2: Generic `any` Zones (largest first, favoring face-safe aspect for Host/Guest)
  for (const z of zonesByAreaDesc) {
    if (z.role !== 'any' || zoneAssignment.has(z.id)) continue;
    const faceSafe = isFaceSafeAspect(z.rect, workArea.width);
    let chosen: SlotConfig | null = null;
    if (!faceSafe) {
      // Avoid cramming a Guest/Host portrait into an ultra-narrow strip if Video/Graphics is available
      chosen =
        sortedPool.find(
          (sl) => !usedIds.has(sl.id) && (tagOf(sl) === 'video' || tagOf(sl) === 'graphics'),
        ) ?? pickByRole('any');
    } else {
      chosen = pickByRole('any');
    }
    if (chosen) {
      zoneAssignment.set(z.id, { slot: chosen, isFallback: false });
      usedIds.add(chosen.id);
      if (tagOf(chosen) === 'graphics') hasGraphicsProtected = true;
    }
  }

  // PASS 3A: Explicit `fallbackRole` (skipping `blank` zones)
  for (const z of zonesByAreaDesc) {
    if (zoneAssignment.has(z.id) || z.emptyPolicy === 'blank' || !z.fallbackRole) continue;
    const chosen = pickByRole(z.fallbackRole, false, true);
    if (chosen) {
      const chosenTag = tagOf(chosen);
      zoneAssignment.set(z.id, { slot: chosen, isFallback: chosenTag !== z.role });
      usedIds.add(chosen.id);
      if (chosenTag === 'graphics') {
        hasGraphicsProtected = true;
        if (z.role !== 'graphics') graphicsFallbackProtected = true;
      }
    }
  }

  // PASS 3B: Smart Safe Fallback for remaining empty zones (skipping `blank` zones)
  // Avoid placing a `graphics` source into a non-graphics zone that has an active PiP if non-PiP empty zone exists.
  for (const z of zonesByAreaDesc) {
    if (zoneAssignment.has(z.id) || z.emptyPolicy === 'blank') continue;
    const wantsNonGraphics = Boolean(z.pip?.enabled);
    const leftover =
      (wantsNonGraphics
        ? sortedPool.find((sl) => !usedIds.has(sl.id) && tagOf(sl) !== 'graphics')
        : null) ?? sortedPool.find((sl) => !usedIds.has(sl.id));
    if (leftover) {
      const leftoverTag = tagOf(leftover);
      zoneAssignment.set(z.id, { slot: leftover, isFallback: leftoverTag !== z.role });
      usedIds.add(leftover.id);
      if (leftoverTag === 'graphics') {
        hasGraphicsProtected = true;
        if (z.role !== 'graphics') graphicsFallbackProtected = true;
      }
    }
  }

  // Emit base zone rects with decoupled fallback framing & forced Graphics protection
  zones.forEach((z, idx) => {
    const assigned = zoneAssignment.get(z.id);
    if (!assigned) return;
    const { slot, isFallback } = assigned;
    const actualTag = tagOf(slot);

    // CRITICAL INVARIANT:
    // - If actual source is `graphics`, ALWAYS protect it (`contain` + block any PiP on it).
    // - If a non-graphics source fell back into a `graphics` zone, DO NOT inherit the zone's
    //   `contain` or `borderless` styling meant for slides!
    const effectiveFitMode: FitMode | undefined =
      actualTag === 'graphics'
        ? 'contain'
        : isFallback && z.role === 'graphics'
          ? 'cover'
          : z.fitMode;

    const effectiveBorderless: boolean | undefined =
      isFallback && z.role === 'graphics' ? false : z.borderless;

    rects[slot.id] = {
      rect: z.rect,
      isHero: explicitHeroId !== null ? slot.id === explicitHeroId : z.id === largestZoneId,
      isPip: false,
      zIndex: 10 + idx,
      zoneFitMode: effectiveFitMode,
      zoneBorderless: effectiveBorderless,
    };

    // PASS 4: Controlled PiP Overlay (hard-blocked over ANY `graphics` source, even in fallback!)
    if (z.pip?.enabled) {
      if (actualTag === 'graphics' || !canZoneHostPip(z.role)) {
        overlayBlocked = true;
        return;
      }
      const pipSlot = pickByRole(z.pip.role, true, false);
      if (!pipSlot) return;
      const pipTag = tagOf(pipSlot);
      // Hard Invariants: never overlay graphics, never Guest-on-Guest!
      if (pipTag === 'graphics' || (actualTag === 'guest' && pipTag === 'guest')) {
        overlayBlocked = true;
        return;
      }
      usedIds.add(pipSlot.id);
      const scale = Math.max(0.18, Math.min(0.4, z.pip.scale || 0.28));
      const inset = Math.max(12, Math.min(26, gap || 16));
      const pipW = Math.max(80, Math.min(z.rect.width - inset * 2, z.rect.width * scale));
      const pipH = Math.max(45, Math.min(z.rect.height - inset * 2, (pipW * 9) / 16));
      const finalW = (pipH * 16) / 9;
      const isRight = z.pip.corner === 'top-right' || z.pip.corner === 'bottom-right';
      const isBottom = z.pip.corner === 'bottom-left' || z.pip.corner === 'bottom-right';
      const px = isRight ? z.rect.x + z.rect.width - finalW - inset : z.rect.x + inset;
      const py = isBottom ? z.rect.y + z.rect.height - pipH - inset : z.rect.y + inset;

      rects[pipSlot.id] = {
        rect: { x: px, y: py, width: finalW, height: pipH },
        isHero: false,
        isPip: true,
        zIndex: 25 + idx,
      };
      hasOverlay = true;
    }
  });

  const overflowSlotIds = participatingSlots
    .filter((s) => !usedIds.has(s.id))
    .map((s) => s.id);

  const compositionRule: CompositionRule = hasGraphicsProtected
    ? 'graphics-protected'
    : hasOverlay
      ? 'host-overlay'
      : 'standard';

  return {
    rects,
    compositionRule,
    overlapBlocked: overlayBlocked,
    overflowSlotIds,
    collapsedZoneCount,
    graphicsFallbackProtected,
  };
}

export function buildDefaultCustomLayouts(): CustomLayoutTemplate[] {
  return [
    {
      id: 'custom-news-tri',
      name: 'أخبار · ثلاثي',
      createdAt: 1,
      tree: {
        type: 'split',
        id: 'tri-root',
        direction: 'row',
        ratio: 0.36,
        a: {
          type: 'split',
          id: 'tri-rail',
          direction: 'col',
          ratio: 0.54,
          a: { type: 'leaf', id: 'tri-vid', role: 'video' },
          b: { type: 'leaf', id: 'tri-host', role: 'host' },
        },
        b: { type: 'leaf', id: 'tri-gfx', role: 'graphics', fitMode: 'contain', borderless: true },
      },
    },
    {
      id: 'custom-report-pip',
      name: 'تقرير + تعليق',
      createdAt: 2,
      tree: {
        type: 'split',
        id: 'rep-root',
        direction: 'row',
        ratio: 0.68,
        a: {
          type: 'leaf',
          id: 'rep-vid',
          role: 'video',
          pip: { enabled: true, role: 'host', corner: 'bottom-left', scale: 0.28 },
        },
        b: { type: 'leaf', id: 'rep-guest', role: 'guest' },
      },
    },
    {
      id: 'custom-two-hosts',
      name: 'مذيعان + ضيف',
      createdAt: 3,
      tree: {
        type: 'split',
        id: 'th-root',
        direction: 'col',
        ratio: 0.52,
        a: {
          type: 'split',
          id: 'th-top',
          direction: 'row',
          ratio: 0.5,
          a: { type: 'leaf', id: 'th-h1', role: 'host' },
          b: { type: 'leaf', id: 'th-h2', role: 'host' },
        },
        b: { type: 'leaf', id: 'th-g1', role: 'guest' },
      },
    },
  ];
}

/**
 * Flips every vertical split (`col`) top-to-bottom and flips PiP corners vertically.
 */
export function flipZoneTreeVertical(node: LayoutZoneNode): LayoutZoneNode {
  if (node.type === 'leaf') {
    if (!node.pip) return { ...node };
    const flippedCorner: PipCorner =
      node.pip.corner === 'top-left'
        ? 'bottom-left'
        : node.pip.corner === 'bottom-left'
          ? 'top-left'
          : node.pip.corner === 'top-right'
            ? 'bottom-right'
            : 'top-right';
    return {
      ...node,
      pip: { ...node.pip, corner: flippedCorner },
    };
  }
  if (node.direction === 'col') {
    return {
      ...node,
      ratio: Number((1 - node.ratio).toFixed(3)),
      a: flipZoneTreeVertical(node.b),
      b: flipZoneTreeVertical(node.a),
    };
  }
  return {
    ...node,
    a: flipZoneTreeVertical(node.a),
    b: flipZoneTreeVertical(node.b),
  };
}

export function findNodeById(node: LayoutZoneNode, id: string): LayoutZoneNode | null {
  if (node.id === id) return node;
  if (node.type === 'leaf') return null;
  return findNodeById(node.a, id) ?? findNodeById(node.b, id);
}

export function countSplits(node: LayoutZoneNode): number {
  if (node.type === 'leaf') return 0;
  return 1 + countSplits(node.a) + countSplits(node.b);
}

export function swapSplitChildren(root: LayoutZoneNode, splitId: string): LayoutZoneNode {
  return updateZoneNode(root, splitId, (node) => {
    if (node.type !== 'split') return node;
    return {
      ...node,
      ratio: Number((1 - node.ratio).toFixed(3)),
      a: node.b,
      b: node.a,
    };
  });
}

export function rotateSplitDirection(root: LayoutZoneNode, splitId: string): LayoutZoneNode {
  return updateZoneNode(root, splitId, (node) => {
    if (node.type !== 'split') return node;
    return { ...node, direction: node.direction === 'row' ? 'col' : 'row' };
  });
}

export function equalizeTreeRatios(node: LayoutZoneNode): LayoutZoneNode {
  if (node.type === 'leaf') return { ...node };
  return {
    ...node,
    ratio: 0.5,
    a: equalizeTreeRatios(node.a),
    b: equalizeTreeRatios(node.b),
  };
}

export function swapTwoLeaves(root: LayoutZoneNode, idA: string, idB: string): LayoutZoneNode {
  if (idA === idB) return root;
  const leafA = findLeafById(root, idA);
  const leafB = findLeafById(root, idB);
  if (!leafA || !leafB) return root;

  const payloadA = {
    role: leafA.role,
    fitMode: leafA.fitMode,
    borderless: leafA.borderless,
    pip: leafA.pip ? { ...leafA.pip } : undefined,
  };
  const payloadB = {
    role: leafB.role,
    fitMode: leafB.fitMode,
    borderless: leafB.borderless,
    pip: leafB.pip ? { ...leafB.pip } : undefined,
  };

  const mapNode = (n: LayoutZoneNode): LayoutZoneNode => {
    if (n.type === 'leaf') {
      if (n.id === idA) return { ...n, ...payloadB };
      if (n.id === idB) return { ...n, ...payloadA };
      return n;
    }
    return { ...n, a: mapNode(n.a), b: mapNode(n.b) };
  };
  return mapNode(root);
}

export function splitLeafIntoThree(
  root: LayoutZoneNode,
  targetId: string,
  direction: 'row' | 'col',
): { tree: LayoutZoneNode; newLeafId: string } {
  const newId1 = genZoneId('z');
  const newId2 = genZoneId('z');
  const tree = updateZoneNode(root, targetId, (node) => {
    if (node.type !== 'leaf') return node;
    const siblingRole: ZoneRole = node.role === 'graphics' ? 'guest' : node.role === 'host' ? 'guest' : 'any';
    return {
      type: 'split',
      id: genZoneId('sp'),
      direction,
      ratio: 0.35,
      a: node,
      b: {
        type: 'split',
        id: genZoneId('sp'),
        direction,
        ratio: 0.5,
        a: { type: 'leaf', id: newId1, role: siblingRole },
        b: { type: 'leaf', id: newId2, role: siblingRole },
      },
    };
  });
  return { tree, newLeafId: newId1 };
}

function buildBalancedList(
  leaves: Extract<LayoutZoneNode, { type: 'leaf' }>[],
  direction: 'row' | 'col',
): LayoutZoneNode {
  if (leaves.length === 0) {
    return { type: 'leaf', id: genZoneId('z'), role: 'any' };
  }
  if (leaves.length === 1) return leaves[0];
  if (leaves.length === 2) {
    return {
      type: 'split',
      id: genZoneId('sp'),
      direction,
      ratio: 0.5,
      a: leaves[0],
      b: leaves[1],
    };
  }
  const mid = Math.ceil(leaves.length / 2);
  const ratio = Number((mid / leaves.length).toFixed(2));
  return {
    type: 'split',
    id: genZoneId('sp'),
    direction,
    ratio: Math.max(0.25, Math.min(0.75, ratio)),
    a: buildBalancedList(leaves.slice(0, mid), direction),
    b: buildBalancedList(leaves.slice(mid), direction),
  };
}

export interface SmartLayoutOptions {
  hosts: number;
  guests: number;
  videos: number;
  graphics: number;
  focus: 'balanced' | 'graphics' | 'video' | 'host';
  side: 'left' | 'right' | 'top';
  allowPip: boolean;
}

/**
 * Procedurally generates a mathematically gap-free Split-Tree complying with all invariants:
 * - Graphics is unified, always gets a dedicated protected leaf (never overlapped, default `contain`).
 * - Guests never overlap Guests in splits or PiP.
 * - Host/Video may host a controlled PiP overlay when requested.
 */
export function generateSmartLayoutTree(opts: SmartLayoutOptions): LayoutZoneNode {
  const hostLeaves: Extract<LayoutZoneNode, { type: 'leaf' }>[] = Array.from(
    { length: Math.max(0, Math.min(2, opts.hosts)) },
    () => ({ type: 'leaf', id: genZoneId('z'), role: 'host' }),
  );
  const guestLeaves: Extract<LayoutZoneNode, { type: 'leaf' }>[] = Array.from(
    { length: Math.max(0, Math.min(4, opts.guests)) },
    () => ({ type: 'leaf', id: genZoneId('z'), role: 'guest' }),
  );
  const videoLeaves: Extract<LayoutZoneNode, { type: 'leaf' }>[] = Array.from(
    { length: Math.max(0, Math.min(2, opts.videos)) },
    () => ({ type: 'leaf', id: genZoneId('z'), role: 'video' }),
  );
  const gfxLeaves: Extract<LayoutZoneNode, { type: 'leaf' }>[] = Array.from(
    { length: Math.max(0, Math.min(1, opts.graphics)) },
    () => ({
      type: 'leaf',
      id: genZoneId('z'),
      role: 'graphics',
      fitMode: 'contain',
      borderless: true,
    }),
  );

  let heroNode: LayoutZoneNode | null = null;
  let secondary: Extract<LayoutZoneNode, { type: 'leaf' }>[] = [];

  if (gfxLeaves.length > 0 && (opts.focus === 'graphics' || opts.focus === 'balanced')) {
    heroNode = gfxLeaves[0];
    secondary = [...videoLeaves, ...hostLeaves, ...guestLeaves];
  } else if (videoLeaves.length > 0 && opts.focus === 'video') {
    const mainVid = { ...videoLeaves[0] };
    if (opts.allowPip && hostLeaves.length > 0) {
      mainVid.pip = {
        enabled: true,
        role: 'host',
        corner: opts.side === 'right' ? 'bottom-left' : 'bottom-right',
        scale: 0.28,
      };
      hostLeaves.shift();
    }
    heroNode = mainVid;
    secondary = [...gfxLeaves, ...videoLeaves.slice(1), ...hostLeaves, ...guestLeaves];
  } else if (hostLeaves.length > 0 && opts.focus === 'host') {
    const mainHost = { ...hostLeaves[0] };
    if (opts.allowPip && videoLeaves.length > 0 && gfxLeaves.length === 0) {
      mainHost.pip = {
        enabled: true,
        role: 'video',
        corner: opts.side === 'right' ? 'top-left' : 'top-right',
        scale: 0.28,
      };
      videoLeaves.shift();
    }
    heroNode = mainHost;
    secondary = [...gfxLeaves, ...hostLeaves.slice(1), ...videoLeaves, ...guestLeaves];
  }

  const allFlat = [...gfxLeaves, ...hostLeaves, ...videoLeaves, ...guestLeaves];
  if (allFlat.length === 0) {
    return { type: 'leaf', id: genZoneId('z'), role: 'any' };
  }

  if (!heroNode) {
    // Pure balanced grid
    if (allFlat.length <= 2) return buildBalancedList(allFlat, 'row');
    if (allFlat.length === 3) {
      return {
        type: 'split',
        id: genZoneId('sp'),
        direction: opts.side === 'top' ? 'col' : 'row',
        ratio: 0.55,
        a: allFlat[0],
        b: buildBalancedList(allFlat.slice(1), opts.side === 'top' ? 'row' : 'col'),
      };
    }
    const splitAt = Math.ceil(allFlat.length / 2);
    return {
      type: 'split',
      id: genZoneId('sp'),
      direction: 'col',
      ratio: 0.5,
      a: buildBalancedList(allFlat.slice(0, splitAt), 'row'),
      b: buildBalancedList(allFlat.slice(splitAt), 'row'),
    };
  }

  if (secondary.length === 0) return heroNode;

  const isTop = opts.side === 'top';
  const secondaryTree = buildBalancedList(secondary, isTop ? 'row' : 'col');
  const heroShare = opts.focus === 'graphics' ? 0.65 : 0.65;

  if (isTop) {
    return {
      type: 'split',
      id: genZoneId('sp'),
      direction: 'col',
      ratio: 0.68,
      a: heroNode,
      b: secondaryTree,
    };
  }

  return opts.side === 'left'
    ? {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'row',
        ratio: heroShare,
        a: heroNode,
        b: secondaryTree,
      }
    : {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'row',
        ratio: Number((1 - heroShare).toFixed(2)),
        a: secondaryTree,
        b: heroNode,
      };
}

export interface LayoutBlueprint {
  id: string;
  name: string;
  desc: string;
  build: () => LayoutZoneNode;
}

export const LAYOUT_BLUEPRINTS: LayoutBlueprint[] = [
  {
    id: 'bp-news-tri',
    name: 'أخبار · ثلاثي',
    desc: 'جرافيكس محمي + فيديو ومقدم',
    build: () => ({
      type: 'split',
      id: genZoneId('sp'),
      direction: 'row',
      ratio: 0.35,
      a: {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'col',
        ratio: 0.5,
        a: { type: 'leaf', id: genZoneId('z'), role: 'video' },
        b: { type: 'leaf', id: genZoneId('z'), role: 'host' },
      },
      b: {
        type: 'leaf',
        id: genZoneId('z'),
        role: 'graphics',
        fitMode: 'contain',
        borderless: true,
      },
    }),
  },
  {
    id: 'bp-l-shape',
    name: 'حرف L · استوديو',
    desc: 'مساحة رئيسية + عمود وشريط ضيوف',
    build: () => ({
      type: 'split',
      id: genZoneId('sp'),
      direction: 'col',
      ratio: 0.72,
      a: {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'row',
        ratio: 0.7,
        a: {
          type: 'leaf',
          id: genZoneId('z'),
          role: 'graphics',
          fitMode: 'contain',
          borderless: true,
        },
        b: { type: 'leaf', id: genZoneId('z'), role: 'host' },
      },
      b: {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'row',
        ratio: 0.5,
        a: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
        b: { type: 'leaf', id: genZoneId('z'), role: 'video' },
      },
    }),
  },
  {
    id: 'bp-report-pip',
    name: 'تقرير + تعليق PiP',
    desc: 'فيديو مع نافذة مقدم + ضيف منفصل',
    build: () => ({
      type: 'split',
      id: genZoneId('sp'),
      direction: 'row',
      ratio: 0.7,
      a: {
        type: 'leaf',
        id: genZoneId('z'),
        role: 'video',
        pip: { enabled: true, role: 'host', corner: 'bottom-left', scale: 0.28 },
      },
      b: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
    }),
  },
  {
    id: 'bp-panel-4',
    name: 'مقدم + 3 ضيوف',
    desc: 'عمود المقدم مقابل لوحة ضيوف متزنة',
    build: () => ({
      type: 'split',
      id: genZoneId('sp'),
      direction: 'row',
      ratio: 0.4,
      a: { type: 'leaf', id: genZoneId('z'), role: 'host' },
      b: {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'col',
        ratio: 0.5,
        a: {
          type: 'split',
          id: genZoneId('sp'),
          direction: 'row',
          ratio: 0.5,
          a: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
          b: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
        },
        b: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
      },
    }),
  },
  {
    id: 'bp-quad',
    name: 'شبكة رباعية 2×2',
    desc: 'أربع مناطق متساوية بدون تراكب',
    build: () => ({
      type: 'split',
      id: genZoneId('sp'),
      direction: 'col',
      ratio: 0.5,
      a: {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'row',
        ratio: 0.5,
        a: { type: 'leaf', id: genZoneId('z'), role: 'host' },
        b: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
      },
      b: {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'row',
        ratio: 0.5,
        a: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
        b: { type: 'leaf', id: genZoneId('z'), role: 'video' },
      },
    }),
  },
  {
    id: 'bp-two-hosts',
    name: 'مذيعان + ضيف',
    desc: 'مقدمان بالأعلى وضيف بعرض كامل',
    build: () => ({
      type: 'split',
      id: genZoneId('sp'),
      direction: 'col',
      ratio: 0.5,
      a: {
        type: 'split',
        id: genZoneId('sp'),
        direction: 'row',
        ratio: 0.5,
        a: { type: 'leaf', id: genZoneId('z'), role: 'host' },
        b: { type: 'leaf', id: genZoneId('z'), role: 'host' },
      },
      b: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
    }),
  },
  {
    id: 'bp-split-50',
    name: 'ثنائي متوازن 50/50',
    desc: 'مقدم وضيف جنب إلى جنب',
    build: () => ({
      type: 'split',
      id: genZoneId('sp'),
      direction: 'row',
      ratio: 0.5,
      a: { type: 'leaf', id: genZoneId('z'), role: 'host' },
      b: { type: 'leaf', id: genZoneId('z'), role: 'guest' },
    }),
  },
  {
    id: 'bp-solo',
    name: 'إطار منفرد كامل',
    desc: 'منطقة واحدة كاملة 100%',
    build: () => ({
      type: 'leaf',
      id: genZoneId('z'),
      role: 'graphics',
      fitMode: 'contain',
      borderless: true,
    }),
  },
];

