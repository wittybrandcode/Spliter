import {
  CustomLayoutTemplate,
  GeometrySettings,
  LayoutZoneNode,
  NameplateSettings,
  SceneSnapshot,
  SlotConfig,
} from '../types';

/**
 * Fast deep clone using native `structuredClone` when available, with a safe fallback.
 */
export function deepCloneValue<T>(value: T): T {
  if (typeof structuredClone === 'function') {
    try {
      return structuredClone(value);
    } catch {
      // Fall through for any non-cloneable edge cases
    }
  }
  return JSON.parse(JSON.stringify(value)) as T;
}

function shallowRecordEqual(a: object | null | undefined, b: object | null | undefined): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  const recA = a as Record<string, unknown>;
  const recB = b as Record<string, unknown>;
  const keysA = Object.keys(recA);
  const keysB = Object.keys(recB);
  if (keysA.length !== keysB.length) return false;
  for (let i = 0; i < keysA.length; i += 1) {
    const key = keysA[i];
    if (!Object.prototype.hasOwnProperty.call(recB, key)) return false;
    if (!Object.is(recA[key], recB[key])) return false;
  }
  return true;
}

export function slotsEqual(a: SlotConfig | undefined, b: SlotConfig | undefined): boolean {
  return shallowRecordEqual(a, b);
}

export function geometriesEqual(a: GeometrySettings, b: GeometrySettings): boolean {
  return shallowRecordEqual(a, b);
}

export function nameplatesEqual(a: NameplateSettings, b: NameplateSettings): boolean {
  return shallowRecordEqual(a, b);
}

function zoneNodesEqual(a: LayoutZoneNode | undefined, b: LayoutZoneNode | undefined): boolean {
  if (a === b) return true;
  if (!a || !b || a.type !== b.type || a.id !== b.id) return false;
  if (a.type === 'leaf' && b.type === 'leaf') {
    return (
      a.role === b.role &&
      a.fitMode === b.fitMode &&
      a.borderless === b.borderless &&
      a.emptyPolicy === b.emptyPolicy &&
      a.fallbackRole === b.fallbackRole &&
      a.pinnedSlotId === b.pinnedSlotId &&
      shallowRecordEqual(a.pip, b.pip)
    );
  }
  if (a.type === 'split' && b.type === 'split') {
    return (
      a.direction === b.direction &&
      a.ratio === b.ratio &&
      zoneNodesEqual(a.a, b.a) &&
      zoneNodesEqual(a.b, b.b)
    );
  }
  return false;
}

export function customLayoutsEqual(
  a: CustomLayoutTemplate | null | undefined,
  b: CustomLayoutTemplate | null | undefined,
): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.id === b.id && a.name === b.name && zoneNodesEqual(a.tree, b.tree);
}

/**
 * Fast order-independent structural comparison for SceneSnapshot (replaces JSON.stringify).
 */
export function snapshotsEqual(a: SceneSnapshot, b: SceneSnapshot): boolean {
  if (a === b) return true;
  if (
    a.layout !== b.layout ||
    a.offlineBehavior !== b.offlineBehavior ||
    a.heroSlotId !== b.heroSlotId ||
    Boolean(a.hostModeEnabled) !== Boolean(b.hostModeEnabled) ||
    a.hostSlotId !== b.hostSlotId ||
    a.maxHosts !== b.maxHosts ||
    Boolean(a.voiceOver) !== Boolean(b.voiceOver) ||
    a.voiceOverDuckLevel !== b.voiceOverDuckLevel ||
    a.customLayoutId !== b.customLayoutId ||
    Boolean(a.manualOrder) !== Boolean(b.manualOrder)
  ) {
    return false;
  }

  const hostsA = a.hostSlotIds ?? [];
  const hostsB = b.hostSlotIds ?? [];
  if (hostsA.length !== hostsB.length) return false;
  for (let i = 0; i < hostsA.length; i += 1) {
    if (hostsA[i] !== hostsB[i]) return false;
  }

  if (a.slots.length !== b.slots.length) return false;
  for (let i = 0; i < a.slots.length; i += 1) {
    if (!slotsEqual(a.slots[i], b.slots[i])) return false;
  }

  if (!geometriesEqual(a.geometry, b.geometry)) return false;
  if (!nameplatesEqual(a.nameplate, b.nameplate)) return false;
  if (!customLayoutsEqual(a.activeCustomLayout, b.activeCustomLayout)) return false;

  return true;
}
