import {
  CompositionRule,
  ComputedSlotLayout,
  ComputedStageLayout,
  FitMode,
  GeometrySettings,
  LayoutMode,
  Rect,
  SafeZoneProfile,
  SceneSnapshot,
  SlotConfig,
  SourceTag,
} from '../types';
import { resolveSlotTag } from './sourceTags';
import { computeCustomLayoutRects } from './customLayoutEngine';

export const STAGE_WIDTH = 1920;
export const STAGE_HEIGHT = 1080;

export function getStageDimensions(geometry?: Partial<GeometrySettings>): {
  width: number;
  height: number;
} {
  const rawW = typeof geometry?.stageWidth === 'number' && Number.isFinite(geometry.stageWidth)
    ? Math.round(geometry.stageWidth)
    : STAGE_WIDTH;
  const rawH = typeof geometry?.stageHeight === 'number' && Number.isFinite(geometry.stageHeight)
    ? Math.round(geometry.stageHeight)
    : STAGE_HEIGHT;
  return {
    width: Math.max(640, Math.min(7680, rawW)),
    height: Math.max(360, Math.min(4320, rawH)),
  };
}

export function layoutSupportsHero(layout: LayoutMode): boolean {
  return layout === 'auto-grid' || layout === 'hero-side' || layout === 'hero-bottom' || layout === 'pip-corner';
}

export function getSafeAreaRect(
  profile: SafeZoneProfile,
  geometry?: Partial<GeometrySettings>,
): Rect {
  const { width: stageW, height: stageH } = getStageDimensions(geometry);
  const rawMX = Math.max(0, Math.min(400, geometry?.safeMarginX ?? 96));
  const rawMY = Math.max(0, Math.min(300, geometry?.safeMarginY ?? 54));
  const marginX = Math.min(rawMX, Math.floor((stageW - 320) / 2));
  const marginY = Math.min(rawMY, Math.floor((stageH - 240) / 2));
  const tickerH = Math.max(40, Math.min(Math.floor(stageH * 0.45), geometry?.tickerHeight ?? 200));
  const tickerBottom = Math.max(0, Math.min(Math.floor(stageH * 0.25), geometry?.tickerBottomOffset ?? 54));

  switch (profile) {
    case 'news-ticker': {
      const reservedBottom = Math.min(stageH - marginY - 240, tickerH + tickerBottom);
      return {
        x: marginX,
        y: marginY,
        width: Math.max(320, stageW - marginX * 2),
        height: Math.max(240, stageH - marginY - reservedBottom),
      };
    }
    case 'broadcast-90':
      return {
        x: marginX,
        y: marginY,
        width: Math.max(320, stageW - marginX * 2),
        height: Math.max(240, stageH - marginY * 2),
      };
    case 'full':
    default:
      return { x: 0, y: 0, width: stageW, height: stageH };
  }
}

export function normalizeRect(
  r: Rect,
  stageW = STAGE_WIDTH,
  stageH = STAGE_HEIGHT,
): Rect {
  return {
    x: Number((r.x / Math.max(1, stageW)).toFixed(5)),
    y: Number((r.y / Math.max(1, stageH)).toFixed(5)),
    width: Number((r.width / Math.max(1, stageW)).toFixed(5)),
    height: Number((r.height / Math.max(1, stageH)).toFixed(5)),
  };
}

/**
 * Picks optimal (cols, rows) to keep every cell close to 16:9 aspect ratio.
 */
function pickBestGrid(count: number, areaW: number, areaH: number): { cols: number; rows: number } {
  if (count <= 1) return { cols: 1, rows: 1 };
  const targetRatio = 16 / 9;
  let best = { cols: Math.ceil(Math.sqrt(count)), rows: Math.ceil(count / Math.ceil(Math.sqrt(count))) };
  let bestScore = Number.POSITIVE_INFINITY;

  for (let cols = 1; cols <= count; cols++) {
    const rows = Math.ceil(count / cols);
    const cellW = areaW / cols;
    const cellH = areaH / rows;
    const cellRatio = cellW / Math.max(1, cellH);
    const ratioPenalty = Math.abs(Math.log(cellRatio / targetRatio));
    const emptyCells = cols * rows - count;
    const score = ratioPenalty + emptyCells * 0.14;
    if (score < bestScore) {
      bestScore = score;
      best = { cols, rows };
    }
  }
  return best;
}

function centerRect(x: number, y: number): Rect {
  return { x, y, width: 0, height: 0 };
}

function computeAudioVolume(
  slot: SlotConfig,
  isSlotVisiblyLive: boolean,
  duckMultiplier = 1,
): number {
  const baseGain = Math.max(0, Math.min(1.5, slot.gain / 100));
  if (slot.signalStatus !== 'online') return 0;
  if (slot.audioMode === 'mute') return 0;
  const effective = baseGain * duckMultiplier;
  if (slot.audioMode === 'on') return Number(effective.toFixed(4));
  return isSlotVisiblyLive ? Number(effective.toFixed(4)) : 0;
}

/**
 * Places a clean three-zone layout when Graphics, Video, and Speakers are ALL live together:
 *  - Zone 1 (primary wide, 100% unobstructed): Graphics
 *  - Zone 2 (upper secondary rail): Video
 *  - Zone 3 (lower secondary rail): Speakers (Host -> Guest, never overlapping)
 */
function placeThreeZoneSplit(
  rects: Record<number, { rect: Rect; isHero: boolean; isPip: boolean; zIndex: number }>,
  graphicsIds: number[],
  videoIds: number[],
  speakerIds: number[],
  workArea: Rect,
  gap: number,
  heroRatio: number,
  heroSide: 'left' | 'right',
) {
  const { x: WX, y: WY, width: WW, height: WH } = workArea;
  const clampedRatio = Math.max(0.56, Math.min(0.72, heroRatio));
  const primaryW = (WW - gap) * clampedRatio;
  const sideW = WW - primaryW - gap;
  const heroOnRight = heroSide === 'right';
  const primaryX = heroOnRight ? WX + sideW + gap : WX;
  const sideX = heroOnRight ? WX : WX + primaryW + gap;

  // Zone 1: Graphics (unobstructed)
  if (graphicsIds.length === 1) {
    rects[graphicsIds[0]] = {
      rect: { x: primaryX, y: WY, width: primaryW, height: WH },
      isHero: true,
      isPip: false,
      zIndex: 15,
    };
  } else {
    const gRows = graphicsIds.length;
    const gH = (WH - (gRows - 1) * gap) / gRows;
    graphicsIds.forEach((id, i) => {
      rects[id] = {
        rect: { x: primaryX, y: WY + i * (gH + gap), width: primaryW, height: gH },
        isHero: i === 0,
        isPip: false,
        zIndex: 15 + i,
      };
    });
  }

  // Side column split vertically: Video on top (~54%), Speakers below (~46%)
  const videoZoneH = (WH - gap) * 0.54;
  const speakerZoneH = WH - videoZoneH - gap;
  const speakerY = WY + videoZoneH + gap;

  // Zone 2: Video
  const vW = (sideW - (videoIds.length - 1) * gap) / videoIds.length;
  videoIds.forEach((id, i) => {
    rects[id] = {
      rect: { x: sideX + i * (vW + gap), y: WY, width: vW, height: videoZoneH },
      isHero: false,
      isPip: false,
      zIndex: 12 + i,
    };
  });

  // Zone 3: Speakers (Host first, zero overlap)
  const spCols = speakerIds.length <= 2 ? speakerIds.length : 2;
  const spRows = Math.ceil(speakerIds.length / spCols);
  const spH = (speakerZoneH - (spRows - 1) * gap) / spRows;
  speakerIds.forEach((id, i) => {
    const r = Math.floor(i / spCols);
    const c = i % spCols;
    const inRow = r === spRows - 1 && speakerIds.length % spCols !== 0 ? speakerIds.length % spCols : spCols;
    const spW = (sideW - (inRow - 1) * gap) / inRow;
    rects[id] = {
      rect: { x: sideX + c * (spW + gap), y: speakerY + r * (spH + gap), width: spW, height: spH },
      isHero: false,
      isPip: false,
      zIndex: 10 + i,
    };
  });
}

/**
 * Places a non-overlapping primary group alongside a secondary rail.
 * Guarantees zero overlap between any two windows (used for Hero Side,
 * protected Graphics splits, and Guest non-overlap fallbacks).
 */
function placeSideSplit(
  rects: Record<number, { rect: Rect; isHero: boolean; isPip: boolean; zIndex: number }>,
  primaryIds: number[],
  secondaryIds: number[],
  workArea: Rect,
  gap: number,
  heroRatio: number,
  heroSide: 'left' | 'right',
  equalWhenSinglePair = false,
) {
  const { x: WX, y: WY, width: WW, height: WH } = workArea;

  if (secondaryIds.length === 0) {
    const count = primaryIds.length;
    if (count === 1) {
      rects[primaryIds[0]] = {
        rect: { x: WX, y: WY, width: WW, height: WH },
        isHero: true,
        isPip: false,
        zIndex: 10,
      };
      return;
    }
    const { cols, rows } = pickBestGrid(count, WW, WH);
    const itemH = (WH - (rows - 1) * gap) / rows;
    const itemW = (WW - (cols - 1) * gap) / cols;
    primaryIds.forEach((id, i) => {
      const r = Math.floor(i / cols);
      const c = i % cols;
      const inRow = r === rows - 1 && count % cols !== 0 ? count % cols : cols;
      const rowW = inRow * itemW + (inRow - 1) * gap;
      const startX = WX + (WW - rowW) / 2;
      rects[id] = {
        rect: { x: startX + c * (itemW + gap), y: WY + r * (itemH + gap), width: itemW, height: itemH },
        isHero: i === 0,
        isPip: false,
        zIndex: 10 + i,
      };
    });
    return;
  }

  const M = secondaryIds.length;
  const clampedRatio = Math.max(0.5, Math.min(0.76, heroRatio));
  const adaptiveRatio =
    equalWhenSinglePair && primaryIds.length === 1 && M === 1
      ? 0.5
      : M >= 6
        ? Math.min(clampedRatio, 0.56)
        : M >= 4
          ? Math.min(clampedRatio, 0.62)
          : clampedRatio;

  const primaryW = (WW - gap) * adaptiveRatio;
  const sideW = WW - primaryW - gap;
  const heroOnRight = heroSide === 'right';
  const primaryX = heroOnRight ? WX + sideW + gap : WX;
  const sideX = heroOnRight ? WX : WX + primaryW + gap;

  // Place primary group (single hero or stacked protected graphics) with zero overlap
  if (primaryIds.length === 1) {
    rects[primaryIds[0]] = {
      rect: { x: primaryX, y: WY, width: primaryW, height: WH },
      isHero: true,
      isPip: false,
      zIndex: 15,
    };
  } else {
    const pCount = primaryIds.length;
    const pCols = pCount <= 2 ? 1 : 2;
    const pRows = Math.ceil(pCount / pCols);
    const pH = (WH - (pRows - 1) * gap) / pRows;
    const pW = (primaryW - (pCols - 1) * gap) / pCols;
    primaryIds.forEach((id, i) => {
      const r = Math.floor(i / pCols);
      const c = i % pCols;
      const inRow = r === pRows - 1 && pCount % pCols !== 0 ? pCount % pCols : pCols;
      const rowW = inRow * pW + (inRow - 1) * gap;
      const startX = primaryX + (primaryW - rowW) / 2;
      rects[id] = {
        rect: { x: startX + c * (pW + gap), y: WY + r * (pH + gap), width: pW, height: pH },
        isHero: i === 0,
        isPip: false,
        zIndex: 15 + i,
      };
    });
  }

  // Place secondary rail cleanly with zero overlap
  const sideCols = M <= 3 ? 1 : M <= 6 ? 2 : 3;
  const sideRows = Math.ceil(M / sideCols);
  const itemH = (WH - (sideRows - 1) * gap) / sideRows;

  secondaryIds.forEach((id, i) => {
    const row = Math.floor(i / sideCols);
    const col = i % sideCols;
    const itemsInRow = row === sideRows - 1 && M % sideCols !== 0 ? M % sideCols : sideCols;
    const itemW = (sideW - (itemsInRow - 1) * gap) / itemsInRow;

    rects[id] = {
      rect: {
        x: sideX + col * (itemW + gap),
        y: WY + row * (itemH + gap),
        width: itemW,
        height: itemH,
      },
      isHero: false,
      isPip: false,
      zIndex: 10 + i,
    };
  });
}

/**
 * Places PiP corner overlays over a Host/Video canvas while strictly guaranteeing
 * zero overlap between PiP windows (never clamps one Guest on top of another).
 */
function placeCornerPips(
  rects: Record<number, { rect: Rect; isHero: boolean; isPip: boolean; zIndex: number }>,
  pipIds: number[],
  workArea: Rect,
  corner: GeometrySettings['pipCorner'],
  pipScale: number,
  gap: number,
) {
  if (pipIds.length === 0) return;
  const { x: WX, y: WY, width: WW, height: WH } = workArea;
  const inset = Math.max(16, gap || 24);
  const pipGap = Math.max(12, Math.min(28, gap || 16));
  const clampedScale = Math.max(0.16, Math.min(0.4, pipScale));

  const isRight = corner === 'top-right' || corner === 'bottom-right';
  const isBottom = corner === 'bottom-left' || corner === 'bottom-right';

  let pipW = WW * clampedScale;
  let pipH = (pipW * 9) / 16;

  const count = pipIds.length;
  const maxAvailH = Math.max(80, WH - inset * 2);
  const maxAvailW = Math.max(120, WW - inset * 2);

  // If vertical stack fits cleanly, stack along the side edge; otherwise arrange horizontally along the corner edge
  const neededStackH = count * pipH + (count - 1) * pipGap;
  if (count === 1 || neededStackH <= maxAvailH) {
    pipIds.forEach((id, idx) => {
      const px = isRight ? WX + WW - pipW - inset : WX + inset;
      const py = isBottom
        ? WY + WH - inset - pipH - idx * (pipH + pipGap)
        : WY + inset + idx * (pipH + pipGap);
      rects[id] = {
        rect: { x: px, y: py, width: pipW, height: pipH },
        isHero: false,
        isPip: true,
        zIndex: 20 + idx,
      };
    });
    return;
  }

  // Horizontal non-overlapping shelf along the selected top/bottom edge
  const maxRowW = (maxAvailW - (count - 1) * pipGap) / count;
  pipW = Math.min(pipW, maxRowW);
  pipH = Math.min(maxAvailH, (pipW * 9) / 16);
  pipW = (pipH * 16) / 9;

  const totalW = count * pipW + (count - 1) * pipGap;
  const startX = isRight ? WX + WW - inset - totalW : WX + inset;
  const py = isBottom ? WY + WH - inset - pipH : WY + inset;

  pipIds.forEach((id, idx) => {
    rects[id] = {
      rect: { x: startX + idx * (pipW + pipGap), y: py, width: pipW, height: pipH },
      isHero: false,
      isPip: true,
      zIndex: 20 + idx,
    };
  });
}

export function computeStageLayout(snapshot: SceneSnapshot): ComputedStageLayout {
  const { layout, offlineBehavior, heroSlotId, hostModeEnabled, hostSlotId, hostSlotIds, slots, geometry, manualOrder } = snapshot;
  const { width: stageW, height: stageH } = getStageDimensions(geometry);
  const safeArea = getSafeAreaRect(geometry.safeZone, geometry);
  const pad = Math.max(0, Math.min(200, geometry.outerMargin));
  const gap = Math.max(0, Math.min(80, geometry.windowGap));

  const workArea: Rect = {
    x: safeArea.x + pad,
    y: safeArea.y + pad,
    width: Math.max(100, safeArea.width - pad * 2),
    height: Math.max(100, safeArea.height - pad * 2),
  };

  const slotById = new Map<number, SlotConfig>();
  slots.forEach((s) => slotById.set(s.id, s));

  const enabledSlots = slots.filter((s) => s.enabled);
  const participatingSlots =
    offlineBehavior === 'expand'
      ? enabledSlots.filter((s) => s.signalStatus === 'online')
      : enabledSlots;

  const rawParticipantIds = participatingSlots.map((s) => s.id);
  const designatedHosts =
    Array.isArray(hostSlotIds) && hostSlotIds.length > 0
      ? hostSlotIds
      : hostModeEnabled && hostSlotId != null
        ? [hostSlotId]
        : [];
  const activeHostIds = hostModeEnabled
    ? designatedHosts.filter((id) => rawParticipantIds.includes(id))
    : [];

  const tagOf = (id: number): SourceTag => {
    const sl = slotById.get(id);
    if (!sl) return 'guest';
    return resolveSlotTag(sl, activeHostIds);
  };

  // Broadcast role-aware ordering: Hosts -> Guests -> Video -> Graphics
  const hostIds = rawParticipantIds.filter((id) => tagOf(id) === 'host');
  const orderedHostIds = [
    ...activeHostIds.filter((id) => hostIds.includes(id)),
    ...hostIds.filter((id) => !activeHostIds.includes(id)),
  ];
  const guestIds = rawParticipantIds.filter((id) => tagOf(id) === 'guest');
  const videoIds = rawParticipantIds.filter((id) => tagOf(id) === 'video');
  const graphicsIds = rawParticipantIds.filter((id) => tagOf(id) === 'graphics');

  const participantIds = manualOrder
    ? [...rawParticipantIds]
    : [...orderedHostIds, ...guestIds, ...videoIds, ...graphicsIds];

  // Explicit director Crown choice always takes precedence when valid
  const explicitHeroId =
    heroSlotId !== null && participantIds.includes(heroSlotId) ? heroSlotId : null;

  // Smart default hero:
  // - Manual order: first slot in array leads splits so drag-to-swap visibly trades the hero box.
  // - Auto role order: Graphics lead splits so they remain legible; Host leads PiP (safe for overlays).
  const smartSplitHeroId = manualOrder
    ? (explicitHeroId ?? participantIds[0] ?? null)
    : (explicitHeroId ?? graphicsIds[0] ?? orderedHostIds[0] ?? videoIds[0] ?? participantIds[0] ?? null);
  const smartPipMainId =
    explicitHeroId ?? orderedHostIds[0] ?? videoIds[0] ?? guestIds[0] ?? participantIds[0] ?? null;

  const rects: Record<
    number,
    {
      rect: Rect;
      isHero: boolean;
      isPip: boolean;
      zIndex: number;
      zoneFitMode?: FitMode;
      zoneBorderless?: boolean;
    }
  > = {};
  let compositionRule: CompositionRule = 'standard';
  let overlapBlocked = false;
  let overflowSlotIds: number[] = [];
  let collapsedZoneCount = 0;
  let graphicsFallbackProtected = false;

  if (participantIds.length > 0) {
    const N = participantIds.length;
    const { x: WX, y: WY, width: WW, height: WH } = workArea;

    if (layout === 'custom' && snapshot.activeCustomLayout) {
      const customResult = computeCustomLayoutRects(
        snapshot.activeCustomLayout,
        workArea,
        gap,
        participatingSlots,
        activeHostIds,
        {
          heroSlotId: explicitHeroId,
          voiceOver: Boolean(snapshot.voiceOver),
        },
      );
      Object.assign(rects, customResult.rects);
      compositionRule = customResult.compositionRule;
      overlapBlocked = customResult.overlapBlocked;
      overflowSlotIds = customResult.overflowSlotIds;
      collapsedZoneCount = customResult.collapsedZoneCount;
      graphicsFallbackProtected = customResult.graphicsFallbackProtected;
    } else if (layout === 'pip-corner') {
      if (N === 1) {
        const onlyId = participantIds[0];
        rects[onlyId] = {
          rect: { x: WX, y: WY, width: WW, height: WH },
          isHero: true,
          isPip: false,
          zIndex: 10,
        };
      } else if (graphicsIds.length > 0) {
        // HARD INVARIANT: Graphics can NEVER have any container overlapped on top of them.
        const speakerIds = [...orderedHostIds, ...guestIds];
        if (videoIds.length > 0 && speakerIds.length > 0) {
          placeThreeZoneSplit(rects, graphicsIds, videoIds, speakerIds, workArea, gap, Math.max(0.62, geometry.heroRatio), geometry.heroSide);
        } else {
          const others = participantIds.filter((id) => !graphicsIds.includes(id));
          placeSideSplit(rects, graphicsIds, others, workArea, gap, Math.max(0.62, geometry.heroRatio), geometry.heroSide);
        }
        compositionRule = 'graphics-protected';
        overlapBlocked = true;
      } else {
        const mainId = smartPipMainId ?? participantIds[0];
        const mainTag = tagOf(mainId);
        const others = participantIds.filter((id) => id !== mainId);
        const hasGuestOnGuest = mainTag === 'guest' && others.some((id) => tagOf(id) === 'guest');

        if (hasGuestOnGuest) {
          // HARD INVARIANT: Guests must NEVER overlap other Guests.
          placeSideSplit(rects, [mainId], others, workArea, gap, geometry.heroRatio, geometry.heroSide, explicitHeroId === null);
          compositionRule = 'guest-split';
          overlapBlocked = true;
        } else {
          // Host or Video canvas — overlay corner PiPs cleanly with zero inter-PiP collision
          rects[mainId] = {
            rect: { x: WX, y: WY, width: WW, height: WH },
            isHero: true,
            isPip: false,
            zIndex: 10,
          };
          placeCornerPips(rects, others, workArea, geometry.pipCorner, geometry.pipScale, gap);
          compositionRule = mainTag === 'host' ? 'host-overlay' : 'video-overlay';
        }
      }
    } else if (layout === 'single-row') {
      const itemW = (WW - (N - 1) * gap) / N;
      const idealH = Math.min(WH, itemW * (9 / 16) * 1.45);
      const itemH = N >= 5 ? Math.max(WH * 0.52, idealH) : WH;
      const startY = WY + (WH - itemH) / 2;

      participantIds.forEach((id, i) => {
        rects[id] = {
          rect: { x: WX + i * (itemW + gap), y: startY, width: itemW, height: itemH },
          isHero: explicitHeroId === id || (explicitHeroId === null && orderedHostIds[0] === id),
          isPip: false,
          zIndex: 10 + i,
        };
      });
      if (graphicsIds.length > 0) compositionRule = 'graphics-protected';
    } else if (layout === 'two-tier') {
      const rows = Math.min(2, N);
      const topCount = Math.ceil(N / rows);
      const itemH = (WH - (rows - 1) * gap) / rows;

      participantIds.forEach((id, idx) => {
        const row = idx < topCount ? 0 : 1;
        const col = row === 0 ? idx : idx - topCount;
        const countInRow = row === 0 ? topCount : N - topCount;
        const itemW = (WW - (countInRow - 1) * gap) / countInRow;
        const totalRowW = countInRow * itemW + (countInRow - 1) * gap;
        const rowStartX = WX + (WW - totalRowW) / 2;

        rects[id] = {
          rect: {
            x: rowStartX + col * (itemW + gap),
            y: WY + row * (itemH + gap),
            width: itemW,
            height: itemH,
          },
          isHero: explicitHeroId === id || (explicitHeroId === null && orderedHostIds[0] === id),
          isPip: false,
          zIndex: 10 + idx,
        };
      });
      if (graphicsIds.length > 0) compositionRule = 'graphics-protected';
    } else if (layout === 'hero-bottom') {
      const mainId = smartSplitHeroId ?? participantIds[0];
      const others = participantIds.filter((id) => id !== mainId);
      if (others.length === 0) {
        rects[mainId] = { rect: { x: WX, y: WY, width: WW, height: WH }, isHero: true, isPip: false, zIndex: 10 };
      } else {
        const ratio = Math.max(0.5, Math.min(0.76, geometry.heroRatio));
        const heroH = (WH - gap) * ratio;
        const stripH = WH - heroH - gap;
        rects[mainId] = {
          rect: { x: WX, y: WY, width: WW, height: heroH },
          isHero: true,
          isPip: false,
          zIndex: 15,
        };
        const itemW = (WW - (others.length - 1) * gap) / others.length;
        others.forEach((id, i) => {
          rects[id] = {
            rect: { x: WX + i * (itemW + gap), y: WY + heroH + gap, width: itemW, height: stripH },
            isHero: false,
            isPip: false,
            zIndex: 10 + i,
          };
        });
      }
      if (graphicsIds.length > 0) compositionRule = 'graphics-protected';
    } else if (layout === 'hero-side' || (layout === 'auto-grid' && explicitHeroId !== null)) {
      const speakerIds = [...orderedHostIds, ...guestIds];
      if (!manualOrder && graphicsIds.length > 0 && videoIds.length > 0 && speakerIds.length > 0 && explicitHeroId === null) {
        placeThreeZoneSplit(rects, graphicsIds, videoIds, speakerIds, workArea, gap, Math.max(0.62, geometry.heroRatio), geometry.heroSide);
      } else {
        const mainId = smartSplitHeroId ?? participantIds[0];
        const others = participantIds.filter((id) => id !== mainId);
        placeSideSplit(rects, [mainId], others, workArea, gap, geometry.heroRatio, geometry.heroSide);
      }
      if (graphicsIds.length > 0) compositionRule = 'graphics-protected';
    } else {
      // Aspect-safe Smart Auto Grid (zero overlap)
      const { cols, rows } = pickBestGrid(N, WW, WH);
      const itemH = (WH - (rows - 1) * gap) / rows;
      const baseItemW = (WW - (cols - 1) * gap) / cols;

      participantIds.forEach((id, i) => {
        const row = Math.floor(i / cols);
        const col = i % cols;
        const itemsInRow = row === rows - 1 && N % cols !== 0 ? N % cols : cols;
        const shouldCenterLastRow = itemsInRow < cols && N >= 3;
        const itemW = shouldCenterLastRow
          ? baseItemW
          : (WW - (itemsInRow - 1) * gap) / itemsInRow;
        const rowTotalW = itemsInRow * itemW + (itemsInRow - 1) * gap;
        const rowStartX = WX + (WW - rowTotalW) / 2;

        rects[id] = {
          rect: {
            x: rowStartX + col * (itemW + gap),
            y: WY + row * (itemH + gap),
            width: itemW,
            height: itemH,
          },
          isHero: false,
          isPip: false,
          zIndex: 10 + i,
        };
      });
      if (graphicsIds.length > 0) compositionRule = 'graphics-protected';
    }
  }

  // Voice-Over ducking: when enabled and at least one live Host mic is open, duck Video feeds cleanly
  const hostSpeakingLive =
    Boolean(snapshot.voiceOver) &&
    orderedHostIds.some((id) => {
      const sl = slotById.get(id);
      return Boolean(sl && sl.enabled && sl.signalStatus === 'online' && sl.audioMode !== 'mute');
    });
  const duckMultiplier = hostSpeakingLive
    ? Math.max(0, Math.min(0.8, (snapshot.voiceOverDuckLevel ?? 20) / 100))
    : 1;

  // Build final output record for EVERY slot in the scene
  const computedSlots: Record<number, ComputedSlotLayout> = {};
  const orderedActiveIds: number[] = [];
  const stageCenter = centerRect(workArea.x + workArea.width / 2, workArea.y + workArea.height / 2);

  slots.forEach((slot) => {
    const entry = rects[slot.id];
    const slotTag = resolveSlotTag(slot, activeHostIds);
    const slotDuck = slotTag === 'video' ? duckMultiplier : 1;

    if (!slot.enabled || !entry) {
      computedSlots[slot.id] = {
        slotId: slot.id,
        px: stageCenter,
        norm: normalizeRect(stageCenter, stageW, stageH),
        visible: false,
        state: 'hidden',
        isHero: false,
        isPip: false,
        zIndex: 1,
        audioVolume: computeAudioVolume(slot, false, slotDuck),
      };
      return;
    }

    const isOnline = slot.signalStatus === 'online';
    if (!isOnline && offlineBehavior === 'hide') {
      computedSlots[slot.id] = {
        slotId: slot.id,
        px: entry.rect,
        norm: normalizeRect(entry.rect, stageW, stageH),
        visible: false,
        state: 'hidden',
        isHero: entry.isHero,
        isPip: entry.isPip,
        zIndex: entry.zIndex,
        audioVolume: computeAudioVolume(slot, false, slotDuck),
      };
      return;
    }

    const state: 'live' | 'hold' = isOnline ? 'live' : 'hold';
    orderedActiveIds.push(slot.id);
    computedSlots[slot.id] = {
      slotId: slot.id,
      px: entry.rect,
      norm: normalizeRect(entry.rect, stageW, stageH),
      visible: true,
      state,
      isHero: entry.isHero,
      isPip: entry.isPip,
      zIndex: entry.zIndex,
      audioVolume: computeAudioVolume(slot, state === 'live', slotDuck),
      zoneFitMode: entry.zoneFitMode,
      zoneBorderless: entry.zoneBorderless,
    };
  });

  return {
    stageWidth: stageW,
    stageHeight: stageH,
    safeArea,
    workArea,
    slots: computedSlots,
    orderedActiveIds,
    compositionRule,
    overlapBlocked,
    overflowSlotIds,
    collapsedZoneCount,
    graphicsFallbackProtected,
  };
}
