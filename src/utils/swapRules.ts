import { CustomLayoutTemplate, LayoutZoneNode, SceneSnapshot, SlotConfig, SourceTag, ZoneRole } from '../types';
import { resolveSlotTag, SOURCE_TAG_META } from './sourceTags';
import { computeStageLayout, getSafeAreaRect, getStageDimensions } from './layoutEngine';
import { cloneZoneTree, flattenZoneTree } from './customLayoutEngine';
import { SLOT_DRAG_MIME } from './appBrand';

export { SLOT_DRAG_MIME };

export interface SwapEvaluation {
  allowed: boolean;
  reason?: string;
  label?: string;
}

let activeDraggedSlotId: number | null = null;

export function setActiveDraggedSlotId(id: number | null) {
  activeDraggedSlotId = id;
}

export function getActiveDraggedSlotId(): number | null {
  return activeDraggedSlotId;
}

function getActiveHostIdsFromSnapshot(snapshot: SceneSnapshot): number[] {
  if (!snapshot.hostModeEnabled) return [];
  if (Array.isArray(snapshot.hostSlotIds) && snapshot.hostSlotIds.length > 0) {
    return snapshot.hostSlotIds;
  }
  return snapshot.hostSlotId != null ? [snapshot.hostSlotId] : [];
}

function roleAcceptsTag(role: ZoneRole | undefined, tag: SourceTag): boolean {
  if (!role) return false;
  return role === 'any' || role === tag;
}

function findLeafByPinnedSlot(node: LayoutZoneNode, slotId: number): Extract<LayoutZoneNode, { type: 'leaf' }> | null {
  if (node.type === 'leaf') {
    return node.pinnedSlotId === slotId ? node : null;
  }
  return findLeafByPinnedSlot(node.a, slotId) ?? findLeafByPinnedSlot(node.b, slotId);
}

function swapPinnedSlotsInTree(
  node: LayoutZoneNode,
  slotIdA: number,
  slotIdB: number,
  assignZoneA?: string,
  assignZoneB?: string,
): LayoutZoneNode {
  if (node.type === 'leaf') {
    if (assignZoneA && assignZoneB) {
      if (node.id === assignZoneA) return { ...node, pinnedSlotId: slotIdB };
      if (node.id === assignZoneB) return { ...node, pinnedSlotId: slotIdA };
      if (node.pinnedSlotId === slotIdA) return { ...node, pinnedSlotId: slotIdB };
      if (node.pinnedSlotId === slotIdB) return { ...node, pinnedSlotId: slotIdA };
      return node;
    }
    if (node.pinnedSlotId === slotIdA) return { ...node, pinnedSlotId: slotIdB };
    if (node.pinnedSlotId === slotIdB) return { ...node, pinnedSlotId: slotIdA };
    return node;
  }
  return {
    ...node,
    a: swapPinnedSlotsInTree(node.a, slotIdA, slotIdB, assignZoneA, assignZoneB),
    b: swapPinnedSlotsInTree(node.b, slotIdA, slotIdB, assignZoneA, assignZoneB),
  };
}

function findCustomZoneLeaf(
  snapshot: SceneSnapshot,
  slotId: number,
  computedRect?: { x: number; y: number; width: number; height: number },
): Extract<LayoutZoneNode, { type: 'leaf' }> | null {
  if (snapshot.layout !== 'custom' || !snapshot.activeCustomLayout) return null;
  const pinned = findLeafByPinnedSlot(snapshot.activeCustomLayout.tree, slotId);
  if (pinned) return pinned;
  if (!computedRect) return null;

  const { width: stageW, height: stageH } = getStageDimensions(snapshot.geometry);
  const safeArea = getSafeAreaRect(snapshot.geometry.safeZone, snapshot.geometry);
  const pad = snapshot.geometry.outerMargin;
  const workArea = {
    x: Math.max(0, safeArea.x + pad),
    y: Math.max(0, safeArea.y + pad),
    width: Math.max(100, Math.min(stageW, safeArea.width - pad * 2)),
    height: Math.max(100, Math.min(stageH, safeArea.height - pad * 2)),
  };
  const leaves = flattenZoneTree(snapshot.activeCustomLayout.tree, workArea, snapshot.geometry.windowGap);
  const hit = leaves.find(
    (l) =>
      Math.abs(l.rect.x - computedRect.x) <= 6 &&
      Math.abs(l.rect.y - computedRect.y) <= 6 &&
      Math.abs(l.rect.width - computedRect.width) <= 6 &&
      Math.abs(l.rect.height - computedRect.height) <= 6,
  );
  if (!hit) return null;

  const walk = (n: LayoutZoneNode): Extract<LayoutZoneNode, { type: 'leaf' }> | null => {
    if (n.type === 'leaf') return n.id === hit.id ? n : null;
    return walk(n.a) ?? walk(n.b);
  };
  return walk(snapshot.activeCustomLayout.tree);
}

/**
 * Evaluates whether swapping two sources obeys all NDI Box Engine stage rules:
 * 1. Exclusive source lock (`sourceLocked`) blocks swapping.
 * 2. Graphics protection forbids putting Graphics inside PiP overlays.
 * 3. Custom layout strict zones enforce role/fallbackRole matching.
 * 4. In role-grouped auto layouts (manualOrder === false), cross-role swaps
 *    without transferring Hero would NOT visually trade box positions.
 */
export function evaluateSourceSwap(
  snapshot: SceneSnapshot,
  slotIdA: number,
  slotIdB: number,
): SwapEvaluation {
  if (slotIdA === slotIdB) return { allowed: false };
  const slotA = snapshot.slots.find((s) => s.id === slotIdA);
  const slotB = snapshot.slots.find((s) => s.id === slotIdB);
  if (!slotA || !slotB) return { allowed: false, reason: 'مصدر غير موجود' };

  if (slotA.sourceLocked || slotB.sourceLocked) {
    const locked = slotA.sourceLocked ? slotA : slotB;
    return {
      allowed: false,
      reason: `المصدر #${locked.id} مقفل حصرياً — فك القفل أولاً للتبديل`,
    };
  }

  const activeHostIds = getActiveHostIdsFromSnapshot(snapshot);
  const tagA = resolveSlotTag(slotA, activeHostIds);
  const tagB = resolveSlotTag(slotB, activeHostIds);

  const stageLayout = computeStageLayout(snapshot);
  const compA = stageLayout.slots[slotIdA];
  const compB = stageLayout.slots[slotIdB];

  // Graphics protection in PiP mode
  if (snapshot.layout === 'pip-corner' && compA?.visible && compB?.visible) {
    const involvesPip = compA.isPip || compB.isPip;
    if (involvesPip && (tagA === 'graphics' || tagB === 'graphics')) {
      return {
        allowed: false,
        reason: 'الجرافيكس محمي ولا يمكن وضعه أو تراكبه داخل نافذة PiP',
      };
    }
  }

  // Strict zone rules in Custom Layouts
  if (snapshot.layout === 'custom' && snapshot.activeCustomLayout) {
    const leafA = findCustomZoneLeaf(snapshot, slotIdA, compA?.visible ? compA.px : undefined);
    const leafB = findCustomZoneLeaf(snapshot, slotIdB, compB?.visible ? compB.px : undefined);

    if (leafA && !(roleAcceptsTag(leafA.role, tagB) || roleAcceptsTag(leafA.fallbackRole, tagB))) {
      return {
        allowed: false,
        reason: `منطقة #${slotA.id} مخصصة لـ ${leafA.role === 'any' ? 'الكل' : SOURCE_TAG_META[leafA.role].label} ولا تقبل ${SOURCE_TAG_META[tagB].label}`,
      };
    }
    if (leafB && !(roleAcceptsTag(leafB.role, tagA) || roleAcceptsTag(leafB.fallbackRole, tagA))) {
      return {
        allowed: false,
        reason: `منطقة #${slotB.id} مخصصة لـ ${leafB.role === 'any' ? 'الكل' : SOURCE_TAG_META[leafB.role].label} ولا تقبل ${SOURCE_TAG_META[tagA].label}`,
      };
    }
    if ((leafA?.pip?.enabled && tagB === 'graphics') || (leafB?.pip?.enabled && tagA === 'graphics')) {
      return {
        allowed: false,
        reason: 'الجرافيكس محمي ولا يمكن وضعه في منطقة تحتوي PiP',
      };
    }
  }

  const willSwapHero =
    slotA.enabled &&
    slotB.enabled &&
    (snapshot.heroSlotId === slotIdA || snapshot.heroSlotId === slotIdB);

  // Prevent silent UX lie: in auto role-grouped layouts, swapping two enabled sources of
  // different roles will NOT actually swap their on-screen boxes unless manualOrder is ON or Hero moves.
  if (
    !snapshot.manualOrder &&
    snapshot.layout !== 'custom' &&
    slotA.enabled &&
    slotB.enabled &&
    tagA !== tagB &&
    !willSwapHero
  ) {
    return {
      allowed: false,
      reason: 'فعّل «الترتيب الحر» أولاً لتبديل مواقع مصدرين من نوعين مختلفين على الشاشة',
    };
  }

  return {
    allowed: true,
    label: willSwapHero ? 'تبديل + الرئيسي' : 'تبديل',
  };
}

/**
 * Pure snapshot transform performing a rule-validated source swap.
 * Preserves every source's own identity (`id`, `name`, `role`, `sourceTag`, `audioMode`, `ndiSource`).
 */
export function applySourceSwap(
  snapshot: SceneSnapshot,
  slotIdA: number,
  slotIdB: number,
): SceneSnapshot | null {
  const check = evaluateSourceSwap(snapshot, slotIdA, slotIdB);
  if (!check.allowed) return null;

  const idxA = snapshot.slots.findIndex((s) => s.id === slotIdA);
  const idxB = snapshot.slots.findIndex((s) => s.id === slotIdB);
  if (idxA === -1 || idxB === -1) return null;

  const nextSlots: SlotConfig[] = [...snapshot.slots];
  const temp = nextSlots[idxA];
  nextSlots[idxA] = nextSlots[idxB];
  nextSlots[idxB] = temp;

  // Transfer Hero crown cleanly when both swapped sources are enabled
  let nextHeroSlotId = snapshot.heroSlotId;
  if (nextSlots[idxA].enabled && nextSlots[idxB].enabled) {
    if (snapshot.heroSlotId === slotIdA) nextHeroSlotId = slotIdB;
    else if (snapshot.heroSlotId === slotIdB) nextHeroSlotId = slotIdA;
  }

  // Update custom layout explicit pins (and pin active zones so their boxes visibly trade places)
  let nextCustomLayout: CustomLayoutTemplate | null | undefined = snapshot.activeCustomLayout;
  if (snapshot.layout === 'custom' && snapshot.activeCustomLayout) {
    const stageLayout = computeStageLayout(snapshot);
    const leafA = findCustomZoneLeaf(snapshot, slotIdA, stageLayout.slots[slotIdA]?.visible ? stageLayout.slots[slotIdA].px : undefined);
    const leafB = findCustomZoneLeaf(snapshot, slotIdB, stageLayout.slots[slotIdB]?.visible ? stageLayout.slots[slotIdB].px : undefined);
    const nextTree = swapPinnedSlotsInTree(
      cloneZoneTree(snapshot.activeCustomLayout.tree),
      slotIdA,
      slotIdB,
      leafA && leafB && leafA.id !== leafB.id ? leafA.id : undefined,
      leafA && leafB && leafA.id !== leafB.id ? leafB.id : undefined,
    );
    nextCustomLayout = {
      ...snapshot.activeCustomLayout,
      tree: nextTree,
    };
  }

  // Preserve stage ordering when swapping two active hosts
  let nextHostSlotIds = snapshot.hostSlotIds;
  let nextHostSlotId = snapshot.hostSlotId;
  if (Array.isArray(snapshot.hostSlotIds) && snapshot.hostSlotIds.length >= 2) {
    const hIdxA = snapshot.hostSlotIds.indexOf(slotIdA);
    const hIdxB = snapshot.hostSlotIds.indexOf(slotIdB);
    if (hIdxA !== -1 && hIdxB !== -1) {
      nextHostSlotIds = [...snapshot.hostSlotIds];
      nextHostSlotIds[hIdxA] = slotIdB;
      nextHostSlotIds[hIdxB] = slotIdA;
      nextHostSlotId = nextHostSlotIds[0] ?? null;
    }
  }

  return {
    ...snapshot,
    slots: nextSlots,
    heroSlotId: nextHeroSlotId,
    hostSlotIds: nextHostSlotIds,
    hostSlotId: nextHostSlotId,
    ...(snapshot.layout === 'custom' ? { activeCustomLayout: nextCustomLayout } : {}),
  };
}
