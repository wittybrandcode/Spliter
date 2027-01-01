import { create } from 'zustand';
import {
  AudioMode,
  AutoHeroSettings,
  CustomLayoutTemplate,
  GeometrySettings,
  LayoutMode,
  NameplateDisplayMode,
  NameplatePreset,
  NameplateSettings,
  NavTab,
  OfflineBehavior,
  OutputSettings,
  RundownItem,
  ScenePreset,
  SceneSnapshot,
  SlotConfig,
  SourceTag,
  TransitionStyle,
  ViewMode,
  VoiceStatementPreset,
} from '../types';
import {
  buildDefaultPresets,
  DEFAULT_NAMEPLATE_PRESETS,
  DEFAULT_OUTPUT_SETTINGS,
  DEFAULT_SCENE,
  DEFAULT_SLOTS,
  FEED_LIBRARY,
} from '../data/defaultStudio';
import {
  bridgeClient,
  BridgeConnectionStatus,
  BridgeLogEntry,
  BridgeRemoteAction,
} from '../utils/bridgeClient';
import { buildBridgePayload } from '../utils/amcpGenerator';
import type { ParsedRundownCue } from '../domain/rundownImport';
import { resolveSlotTag } from '../utils/sourceTags';
import {
  buildDefaultCustomLayouts,
  cloneZoneTree,
  isValidCustomTemplate,
  mirrorZoneTree,
} from '../utils/customLayoutEngine';
import {
  normalizeAnchor,
  normalizeAnimation,
  normalizeNameplate,
  normalizeTheme,
} from '../utils/nameplateRenderer';
import { applySourceSwap, evaluateSourceSwap, SwapEvaluation } from '../utils/swapRules';
import {
  APP_SCHEMA_VERSION,
  LEGACY_STORAGE_KEYS,
  readStorageWithMigration,
  STORAGE_KEYS,
} from '../utils/appBrand';
import { deepCloneValue, nameplatesEqual, slotsEqual, snapshotsEqual } from '../utils/equality';
import { useTelemetryStore } from './useTelemetryStore';
import { LeaderSyncPublisher } from '../sync/leaderPublisher';
import { getSameOriginSyncWsUrl, isOutputWindow } from '../sync/protocol';
import { useWindowManagerStore } from '../sync/windowManager';
import { getNextRundownIndex } from '../utils/broadcastHelpers';
import {
  getOnAirLockBlockedReason,
  isActionAllowedUnderOnAirLock,
  StudioActionKind,
} from '../domain/onAirLock';
import {
  parseProjectFile,
  recordRecentProject,
  serializeProjectFile,
} from '../domain/projectFile';

const STORAGE_KEY = STORAGE_KEYS.studio;
const CUSTOM_LAYOUTS_KEY = STORAGE_KEYS.customLayouts;
const NAMEPLATE_PRESETS_KEY = STORAGE_KEYS.nameplatePresets;
const INPUTS_SEED_FLAG = STORAGE_KEYS.inputsSeedFlag;

function loadNameplatePresets(): NameplatePreset[] {
  if (typeof window === 'undefined') return DEFAULT_NAMEPLATE_PRESETS;
  try {
    const raw = readStorageWithMigration(NAMEPLATE_PRESETS_KEY, LEGACY_STORAGE_KEYS.nameplatePresets);
    if (!raw) return DEFAULT_NAMEPLATE_PRESETS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const custom = parsed
        .filter(
          (p): p is NameplatePreset =>
            Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && p.settings && !p.builtIn),
        )
        .map((p) => ({
          id: p.id,
          name: p.name,
          builtIn: false,
          settings: {
            theme: p.settings.theme ? normalizeTheme(p.settings.theme) : undefined,
            accentColor: p.settings.accentColor,
            anchor: p.settings.anchor ? normalizeAnchor(p.settings.anchor) : undefined,
            placement: 'per-slot' as const,
            showRoleTagBadge: typeof p.settings.showRoleTagBadge === 'boolean' ? p.settings.showRoleTagBadge : undefined,
            displayMode:
              p.settings.displayMode === 'badge-only' ||
              p.settings.displayMode === 'identity-only' ||
              p.settings.displayMode === 'voice-statement' ||
              p.settings.displayMode === 'both'
                ? p.settings.displayMode
                : undefined,
            infoLayout: p.settings.infoLayout === 'inline' ? ('inline' as const) : p.settings.infoLayout === 'stacked' ? ('stacked' as const) : undefined,
            cornerRadius: typeof p.settings.cornerRadius === 'number' ? Math.max(0, Math.min(16, p.settings.cornerRadius)) : undefined,
            livePulse: typeof p.settings.livePulse === 'boolean' ? p.settings.livePulse : undefined,
            liveBgColor: typeof p.settings.liveBgColor === 'string' ? p.settings.liveBgColor : undefined,
            liveTextColor: typeof p.settings.liveTextColor === 'string' ? p.settings.liveTextColor : undefined,
            locationBgColor: typeof p.settings.locationBgColor === 'string' ? p.settings.locationBgColor : undefined,
            locationTextColor: typeof p.settings.locationTextColor === 'string' ? p.settings.locationTextColor : undefined,
            nameBgColor: typeof p.settings.nameBgColor === 'string' ? p.settings.nameBgColor : undefined,
            nameTextColor: typeof p.settings.nameTextColor === 'string' ? p.settings.nameTextColor : undefined,
            infoBgColor: typeof p.settings.infoBgColor === 'string' ? p.settings.infoBgColor : undefined,
            infoTextColor: typeof p.settings.infoTextColor === 'string' ? p.settings.infoTextColor : undefined,
            scalePct: typeof p.settings.scalePct === 'number' ? Math.max(75, Math.min(135, p.settings.scalePct)) : undefined,
            autoScale: typeof p.settings.autoScale === 'boolean' ? p.settings.autoScale : undefined,
            animation: p.settings.animation ? normalizeAnimation(p.settings.animation) : undefined,
            animDurationMs: typeof p.settings.animDurationMs === 'number' ? Math.max(200, Math.min(900, p.settings.animDurationMs)) : undefined,
          },
        }));
      return [...DEFAULT_NAMEPLATE_PRESETS, ...custom];
    }
  } catch {
    // ignore corrupt storage
  }
  return DEFAULT_NAMEPLATE_PRESETS;
}

function persistNameplatePresets(list: NameplatePreset[]) {
  if (typeof window === 'undefined' || isOutputWindow()) return;
  try {
    const customOnly = list.filter((p) => !p.builtIn);
    localStorage.setItem(NAMEPLATE_PRESETS_KEY, JSON.stringify(customOnly));
  } catch {
    // ignore quota errors
  }
}

function loadCustomLayouts(): CustomLayoutTemplate[] {
  if (typeof window === 'undefined') return buildDefaultCustomLayouts();
  try {
    const raw = readStorageWithMigration(CUSTOM_LAYOUTS_KEY, LEGACY_STORAGE_KEYS.customLayouts);
    if (!raw) return buildDefaultCustomLayouts();
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      const valid = parsed.filter(isValidCustomTemplate);
      if (valid.length > 0) return valid;
    }
  } catch {
    // ignore corrupt storage
  }
  return buildDefaultCustomLayouts();
}

function persistCustomLayouts(list: CustomLayoutTemplate[]) {
  if (typeof window === 'undefined' || isOutputWindow()) return;
  try {
    localStorage.setItem(CUSTOM_LAYOUTS_KEY, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

const DEFAULT_VOICE_PRESETS: VoiceStatementPreset[] = [
  {
    id: 'voice-phone-1',
    name: 'مداخلة هاتفية 1',
    role: 'تصريح صوتي مباشر',
    audioOnlySource: 'PHONE-IN-01',
    displayMode: 'voice-statement',
    autoOutSeconds: 0,
    builtIn: true,
  },
  {
    id: 'voice-correspondent',
    name: 'مراسل ميداني (صوت فقط)',
    role: 'متابعة ميدانية',
    audioOnlySource: 'MIC-FIELD-01',
    displayMode: 'voice-statement',
    autoOutSeconds: 10,
    builtIn: true,
  },
];

function loadVoicePresets(): VoiceStatementPreset[] {
  if (typeof window === 'undefined') return DEFAULT_VOICE_PRESETS;
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.voicePresets);
    if (!raw) return DEFAULT_VOICE_PRESETS;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length > 0) {
      return parsed.filter(
        (p): p is VoiceStatementPreset =>
          Boolean(p && typeof p.id === 'string' && typeof p.name === 'string'),
      );
    }
  } catch {
    // fall back cleanly
  }
  return DEFAULT_VOICE_PRESETS;
}

function persistVoicePresets(list: VoiceStatementPreset[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEYS.voicePresets, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

function loadRundown(): RundownItem[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_KEYS.rundown);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(
        (item): item is RundownItem =>
          Boolean(item && typeof item.id === 'string' && typeof item.title === 'string' && item.snapshot),
      );
    }
  } catch {
    // ignore malformed storage
  }
  return [];
}

function persistRundown(list: RundownItem[]) {
  if (typeof window === 'undefined') return;
  try {
    localStorage.setItem(STORAGE_KEYS.rundown, JSON.stringify(list));
  } catch {
    // ignore quota errors
  }
}

let leaderPublisher: LeaderSyncPublisher | null = null;
function getLeaderPublisher(): LeaderSyncPublisher | null {
  if (typeof window === 'undefined' || isOutputWindow()) return null;
  if (!leaderPublisher) {
    leaderPublisher = new LeaderSyncPublisher();
  }
  return leaderPublisher;
}

function deepClone<T>(v: T): T {
  return deepCloneValue(v);
}

export function normalizeNdiSource(source: string): string {
  return source.trim().toUpperCase();
}

export function getMaxHosts(snap: SceneSnapshot): number {
  const raw = typeof snap.maxHosts === 'number' ? Math.round(snap.maxHosts) : 1;
  return Math.max(1, Math.min(4, raw));
}

export function getActiveHostIds(snap: SceneSnapshot): number[] {
  if (!snap.hostModeEnabled) return [];
  const validIds = new Set(snap.slots.map((sl) => sl.id));
  const raw = Array.isArray(snap.hostSlotIds)
    ? snap.hostSlotIds
    : snap.hostSlotId != null
      ? [snap.hostSlotId]
      : [];
  const unique = Array.from(new Set(raw.filter((id) => validIds.has(id))));
  return unique.slice(0, getMaxHosts(snap));
}

/**
 * Applies a preset cleanly WITHOUT overwriting live slot wiring (names, roles, NDI addresses, locks, gains, audio modes).
 * Role-aware: maps Host(s), Graphics, Video, and Guest slots dynamically so moving sources or renaming presenters
 * never breaks a preset's broadcast composition.
 */
export function applyPresetToSnapshot(current: SceneSnapshot, preset: ScenePreset): SceneSnapshot {
  const pSnap = preset.snapshot;
  const maxHosts = getMaxHosts(current);
  const curHostIds = getActiveHostIds(current);
  const pHostIds = getActiveHostIds(pSnap);
  const presetEnabledSlots = pSnap.slots.filter((sl) => sl.enabled);
  const presetTotalCount = presetEnabledSlots.length;
  const presetHadHero =
    pSnap.heroSlotId !== null && presetEnabledSlots.some((sl) => sl.id === pSnap.heroSlotId);

  const useRoleMapping = preset.hostAware !== false && (curHostIds.length > 0 || presetEnabledSlots.some((sl) => {
    const t = resolveSlotTag(sl, pHostIds);
    return t === 'graphics' || t === 'video';
  }));

  let nextEnabledSet: Set<number>;
  let nextHeroSlotId: number | null;

  if (useRoleMapping) {
    const neededHost = presetEnabledSlots.filter((sl) => resolveSlotTag(sl, pHostIds) === 'host').length;
    const neededGraphics = presetEnabledSlots.filter((sl) => resolveSlotTag(sl, pHostIds) === 'graphics').length;
    const neededVideo = presetEnabledSlots.filter((sl) => resolveSlotTag(sl, pHostIds) === 'video').length;
    const neededGuest = presetEnabledSlots.filter((sl) => resolveSlotTag(sl, pHostIds) === 'guest').length;

    const availHosts = current.slots.filter((sl) => resolveSlotTag(sl, curHostIds) === 'host');
    const availGraphics = current.slots.filter((sl) => resolveSlotTag(sl, curHostIds) === 'graphics');
    const availVideo = current.slots.filter((sl) => resolveSlotTag(sl, curHostIds) === 'video');
    const availGuests = current.slots.filter((sl) => resolveSlotTag(sl, curHostIds) === 'guest');

    const pickPreferEnabled = (pool: SlotConfig[], count: number, picked: Set<number>) => {
      const remaining = pool.filter((sl) => !picked.has(sl.id));
      const ordered = [
        ...remaining.filter((sl) => sl.enabled),
        ...remaining.filter((sl) => !sl.enabled),
      ];
      return ordered.slice(0, count);
    };

    const chosen = new Set<number>();
    const chosenHosts = pickPreferEnabled(availHosts, neededHost, chosen);
    chosenHosts.forEach((s) => chosen.add(s.id));

    const chosenGraphics = pickPreferEnabled(availGraphics, neededGraphics, chosen);
    chosenGraphics.forEach((s) => chosen.add(s.id));

    const chosenVideo = pickPreferEnabled(availVideo, neededVideo, chosen);
    chosenVideo.forEach((s) => chosen.add(s.id));

    const chosenGuests = pickPreferEnabled(availGuests, neededGuest, chosen);
    chosenGuests.forEach((s) => chosen.add(s.id));

    // If a requested role is missing in the live studio, gracefully fill remaining slots with available speakers
    if (chosen.size < presetTotalCount) {
      const fallback = pickPreferEnabled(
        [...availGuests, ...availHosts, ...availVideo, ...availGraphics],
        presetTotalCount - chosen.size,
        chosen,
      );
      fallback.forEach((s) => chosen.add(s.id));
    }

    nextEnabledSet = chosen;
    const presetHeroSlot = presetHadHero
      ? presetEnabledSlots.find((sl) => sl.id === pSnap.heroSlotId)
      : null;
    const presetHeroTag = presetHeroSlot ? resolveSlotTag(presetHeroSlot, pHostIds) : null;

    if (!presetHadHero) {
      nextHeroSlotId = null;
    } else if (presetHeroTag === 'graphics' && chosenGraphics[0]) {
      nextHeroSlotId = chosenGraphics[0].id;
    } else if (presetHeroTag === 'video' && chosenVideo[0]) {
      nextHeroSlotId = chosenVideo[0].id;
    } else if (chosenHosts[0]) {
      nextHeroSlotId = chosenHosts[0].id;
    } else {
      nextHeroSlotId = Array.from(chosen)[0] ?? null;
    }
  } else {
    nextEnabledSet = new Set<number>(presetEnabledSlots.map((sl) => sl.id));
    nextHeroSlotId =
      pSnap.heroSlotId !== null && current.slots.some((sl) => sl.id === pSnap.heroSlotId)
        ? pSnap.heroSlotId
        : null;
  }

  // HARD INVARIANT: Stage/LED Wall resolution and safe-zone calibration belong to the global
  // StageConfig and MUST NEVER be silently overwritten when recalling a Scene Preset.
  const nextGeometry: GeometrySettings = {
    ...deepClone(pSnap.geometry),
    stageWidth: current.geometry.stageWidth,
    stageHeight: current.geometry.stageHeight,
    safeMarginX: current.geometry.safeMarginX,
    safeMarginY: current.geometry.safeMarginY,
    tickerHeight: current.geometry.tickerHeight,
    tickerBottomOffset: current.geometry.tickerBottomOffset,
  };

  const isCustomPreset = pSnap.layout === 'custom' && Boolean(pSnap.activeCustomLayout);

  return {
    ...current,
    layout: pSnap.layout,
    customLayoutId: isCustomPreset ? pSnap.customLayoutId ?? pSnap.activeCustomLayout!.id : null,
    activeCustomLayout: isCustomPreset ? deepClone(pSnap.activeCustomLayout!) : null,
    offlineBehavior: pSnap.offlineBehavior,
    heroSlotId: nextHeroSlotId,
    hostModeEnabled: curHostIds.length > 0,
    hostSlotId: curHostIds[0] ?? null,
    hostSlotIds: curHostIds,
    maxHosts,
    voiceOver: pSnap.voiceOver !== undefined ? pSnap.voiceOver : current.voiceOver,
    voiceOverDuckLevel:
      pSnap.voiceOverDuckLevel !== undefined ? pSnap.voiceOverDuckLevel : current.voiceOverDuckLevel,
    geometry: nextGeometry,
    slots: current.slots.map((sl) => ({
      ...sl,
      enabled: nextEnabledSet.has(sl.id),
    })),
  };
}

/**
 * Checks whether a preset currently matches a scene snapshot for accurate green active stroke feedback.
 * Role-aware so changing presenter names or reassigning graphics/video channels keeps tally accurate.
 */
export function presetMatchesSnapshot(preset: ScenePreset, snap: SceneSnapshot): boolean {
  const pSnap = preset.snapshot;
  if (pSnap.layout !== snap.layout) return false;
  if (pSnap.geometry.heroSide !== snap.geometry.heroSide) return false;
  if (pSnap.geometry.pipCorner !== snap.geometry.pipCorner) return false;

  const pHostIds = getActiveHostIds(pSnap);
  const sHostIds = getActiveHostIds(snap);

  const pEnabled = pSnap.slots.filter((sl) => sl.enabled);
  const sEnabled = snap.slots.filter((sl) => sl.enabled);
  if (pEnabled.length !== sEnabled.length) return false;

  const pHasHero = pSnap.heroSlotId !== null && pEnabled.some((sl) => sl.id === pSnap.heroSlotId);
  const sHasHero = snap.heroSlotId !== null && sEnabled.some((sl) => sl.id === snap.heroSlotId);

  if (preset.hostAware !== false) {
    const countRole = (list: SlotConfig[], hosts: number[], role: SourceTag) =>
      list.filter((sl) => resolveSlotTag(sl, hosts) === role).length;
    const roles: SourceTag[] = ['host', 'guest', 'graphics', 'video'];
    const rolesMatch = roles.every(
      (r) => countRole(pEnabled, pHostIds, r) === countRole(sEnabled, sHostIds, r),
    );
    if (!rolesMatch) return false;
    return pHasHero === sHasHero;
  }

  const pKey = pEnabled.map((sl) => sl.id).sort((a, b) => a - b).join(',');
  const sKey = sEnabled.map((sl) => sl.id).sort((a, b) => a - b).join(',');
  if (pKey !== sKey) return false;
  return pSnap.heroSlotId === snap.heroSlotId;
}

const DEFAULT_AUTO_HERO: AutoHeroSettings = {
  enabled: false,
  locked: false,
  threshold: 40,
  holdSeconds: 2,
  cooldownSeconds: 3,
  autoTake: false,
};

interface PersistedState {
  schemaVersion?: number;
  program: SceneSnapshot;
  preview: SceneSnapshot;
  presets: ScenePreset[];
  output: OutputSettings;
  transitionStyle: TransitionStyle;
  directMode: boolean;
  autoHero?: AutoHeroSettings;
}

function loadPersisted(): PersistedState | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = readStorageWithMigration(STORAGE_KEY, LEGACY_STORAGE_KEYS.studio);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && parsed.program && parsed.preview && Array.isArray(parsed.program.slots)) {
      const hydrate = (snap: SceneSnapshot): SceneSnapshot => {
        const merged: SceneSnapshot = {
          ...DEFAULT_SCENE,
          ...snap,
          slots: snap.slots.map((sl) => ({
            ...sl,
            showLive: sl.showLive ?? true,
            liveText: typeof sl.liveText === 'string' ? sl.liveText : 'مباشر',
            showLocation: Boolean(sl.showLocation),
            locationText: typeof sl.locationText === 'string' ? sl.locationText : '',
          })),
          geometry: { ...DEFAULT_SCENE.geometry, ...(snap.geometry ?? {}) },
          nameplate: normalizeNameplate(snap.nameplate, DEFAULT_SCENE.nameplate),
        };
        const maxHosts = getMaxHosts(merged);
        const rawIds = Array.isArray(merged.hostSlotIds)
          ? merged.hostSlotIds
          : merged.hostModeEnabled && merged.hostSlotId != null
            ? [merged.hostSlotId]
            : [];
        const validIds = new Set(merged.slots.map((sl) => sl.id));
        const hostSlotIds = Array.from(new Set(rawIds.filter((id) => validIds.has(id)))).slice(
          0,
          maxHosts,
        );
        return {
          ...merged,
          maxHosts,
          hostSlotIds,
          hostSlotId: hostSlotIds[0] ?? null,
          hostModeEnabled: hostSlotIds.length > 0,
        };
      };
      const shouldSeedNewInputs = !localStorage.getItem(INPUTS_SEED_FLAG);
      const appendMissingDefaults = (snap: SceneSnapshot): SceneSnapshot => {
        if (!shouldSeedNewInputs) return snap;
        const existingIds = new Set(snap.slots.map((sl) => sl.id));
        const additions = DEFAULT_SLOTS.filter((sl) => sl.id >= 6 && !existingIds.has(sl.id)).map(
          (sl) => deepClone({ ...sl, enabled: false }),
        );
        if (additions.length === 0) return snap;
        return { ...snap, slots: [...snap.slots, ...additions] };
      };
      if (shouldSeedNewInputs && !isOutputWindow()) {
        try {
          localStorage.setItem(INPUTS_SEED_FLAG, '1');
        } catch {
          // Ignore quota errors
        }
      }

      return {
        ...parsed,
        program: appendMissingDefaults(hydrate(parsed.program)),
        preview: appendMissingDefaults(hydrate(parsed.preview)),
        presets: Array.isArray(parsed.presets)
          ? parsed.presets.map((p: ScenePreset) => ({ ...p, snapshot: hydrate(p.snapshot) }))
          : [],
        autoHero: { ...DEFAULT_AUTO_HERO, ...(parsed.autoHero ?? {}) },
      } as PersistedState;
    }
  } catch {
    // Ignore invalid storage payloads
  }
  return null;
}

let persistTimer: number | null = null;
let pendingPersistState: PersistedState | null = null;

function flushPersistState() {
  if (typeof window === 'undefined' || isOutputWindow() || !pendingPersistState) return;
  if (persistTimer !== null) {
    window.clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({ ...pendingPersistState, schemaVersion: APP_SCHEMA_VERSION }),
    );
  } catch {
    // Ignore quota errors
  } finally {
    pendingPersistState = null;
  }
}

function persistState(state: PersistedState, immediate = false) {
  if (typeof window === 'undefined' || isOutputWindow()) return;
  pendingPersistState = state;
  if (immediate) {
    flushPersistState();
    return;
  }
  if (persistTimer !== null) return;
  persistTimer = window.setTimeout(() => {
    flushPersistState();
  }, 180);
}

if (typeof window !== 'undefined' && !isOutputWindow()) {
  window.addEventListener('beforeunload', flushPersistState);
}

export function broadcastProgram(
  program: SceneSnapshot,
  transitionStyle: TransitionStyle,
  namesTriggerId = 0,
  skipTransition = false,
) {
  getLeaderPublisher()?.publishProgram(program, transitionStyle, namesTriggerId, skipTransition);
}

export function forceLeaderResyncAll() {
  getLeaderPublisher()?.publishSnapshot();
}

export function setLeaderWebSocketBridge(bridgeUrl: string | null) {
  const pub = getLeaderPublisher();
  if (!pub) return;
  const targetUrl = bridgeUrl ?? getSameOriginSyncWsUrl();
  pub.setWebSocketBridge(targetUrl, (status) => {
    useWindowManagerStore.getState().setWsRelayStatus(status);
  });
}

function sendCompactStateToBridge(
  preview: SceneSnapshot,
  presets: ScenePreset[],
  isDirty: boolean,
  directMode: boolean,
) {
  if (bridgeClient.status !== 'connected') return;
  bridgeClient.syncState({
    layout: preview.layout,
    manualOrder: Boolean(preview.manualOrder),
    heroSlotId: preview.heroSlotId,
    isDirty,
    directMode,
    stageWidth: preview.geometry.stageWidth ?? 1920,
    stageHeight: preview.geometry.stageHeight ?? 1080,
    presets: presets.map((p) => ({ id: p.id, name: p.name })),
    slots: preview.slots.map((sl) => ({
      id: sl.id,
      name: sl.name,
      ndiSource: sl.ndiSource,
      enabled: sl.enabled,
      audioMode: sl.audioMode,
      signalStatus: sl.signalStatus,
      isHero: preview.heroSlotId === sl.id,
      flipH: Boolean(sl.flipH),
      audioDelayMs: sl.audioDelayMs ?? 0,
      crop: {
        top: sl.cropTop ?? 0,
        right: sl.cropRight ?? 0,
        bottom: sl.cropBottom ?? 0,
        left: sl.cropLeft ?? 0,
      },
      color: {
        brightness: sl.brightness ?? 100,
        contrast: sl.contrast ?? 100,
        saturation: sl.saturation ?? 100,
        warmth: sl.warmth ?? 0,
      },
    })),
  });
}

export interface StudioStore {
  program: SceneSnapshot;
  preview: SceneSnapshot;
  isDirty: boolean;
  takeCounter: number;
  namesTriggerId: number;
  presets: ScenePreset[];
  customLayouts: CustomLayoutTemplate[];
  nameplatePresets: NameplatePreset[];
  voicePresets: VoiceStatementPreset[];
  rundown: RundownItem[];
  activeRundownIndex: number | null;
  output: OutputSettings;
  transitionStyle: TransitionStyle;
  directMode: boolean;
  viewMode: ViewMode;
  showGuides: boolean;
  activeTab: NavTab;
  selectedSlotId: number | null;
  cleanOutputModal: boolean;
  isLeaderActive: boolean;
  activeLeaderSourceId: string | null;
  onAirLocked: boolean;
  lastLockWarning: string | null;
  projectName: string;

  // Live Bridge runtime state (non-persisted)
  bridgeStatus: BridgeConnectionStatus;
  casparConnected: boolean;
  casparEndpoint: string;
  bridgeError: string | null;
  autoPushOnTake: boolean;
  autoPlaySources: boolean;
  discoveredSources: string[];
  bridgeLogs: BridgeLogEntry[];

  // Optional Auto-Hero voice switching
  autoHero: AutoHeroSettings;
  audioLevels: Record<number, number>;
  audioSourceLevels: Record<string, number>;
  autoHeroCandidateId: number | null;
  autoHeroProgress: number;

  // Live Proxy Thumbnails (320x180 @ 5-10fps from local bridge) & freeze/stale detection
  useProxyFeeds: boolean;
  proxyFrames: Record<number, string>;
  frozenSlots: Record<number, boolean>;
  staleSlots: Record<number, boolean>;
  runSignalWatchdog: () => void;

  // Undo / Redo history (non-persisted preview history stack)
  past: SceneSnapshot[];
  future: SceneSnapshot[];
  undo: () => void;
  redo: () => void;

  // Navigation & UI
  setActiveTab: (tab: NavTab) => void;
  setViewMode: (mode: ViewMode) => void;
  setShowGuides: (show: boolean) => void;
  setSelectedSlotId: (id: number | null) => void;
  setTransitionStyle: (style: TransitionStyle) => void;
  setDirectMode: (direct: boolean) => void;
  setCleanOutputModal: (open: boolean) => void;
  setOnAirLocked: (locked: boolean) => void;
  toggleOnAirLocked: () => void;
  clearLockWarning: () => void;
  setProjectName: (name: string) => void;
  exportProjectJson: (name?: string) => string;
  importProjectJson: (rawJson: string, filePath?: string) => { ok: boolean; error?: string; projectName?: string };

  // Live switching
  take: () => void;
  resetPreview: () => void;
  directTakeSlot: (slotId: number) => void;
  directLoadPreset: (presetId: string) => void;
  directSetLayout: (layout: LayoutMode) => void;
  directPushNamesToProgram: () => void;

  // Urgent live audio (immediately applies to PGM when slot is in PGM)
  lastUnmutedAudioMode: Record<number, 'afv' | 'on'>;
  toggleSlotMicLive: (slotId: number) => void;
  setSlotAudioModeLive: (slotId: number, mode: AudioMode) => void;

  // Scene mutations (applied to preview, and mirrored to program when directMode is active)
  setLayout: (layout: LayoutMode) => void;
  applyCustomLayout: (id: string, toProgram?: boolean) => void;
  saveCustomLayout: (template: CustomLayoutTemplate, applyNow?: boolean) => void;
  deleteCustomLayout: (id: string) => void;
  duplicateCustomLayout: (id: string) => void;
  mirrorCustomLayout: (id: string) => void;
  importCustomLayoutsJson: (json: string) => number;
  setOfflineBehavior: (behavior: OfflineBehavior) => void;
  setManualOrder: (enabled: boolean) => void;
  setHeroSlot: (slotId: number | null) => void;
  updateGeometry: (patch: Partial<GeometrySettings>) => void;
  updateNameplate: (patch: Partial<NameplateSettings>) => void;
  applyDisplayModeToAll: (mode: NameplateDisplayMode) => void;
  saveNameplatePreset: (name: string) => void;
  applyNameplatePreset: (id: string) => void;
  deleteNameplatePreset: (id: string) => void;
  saveVoicePreset: (preset: Omit<VoiceStatementPreset, 'id'>) => void;
  deleteVoicePreset: (id: string) => void;
  applyVoicePresetToSlot: (presetId: string, slotId: number) => void;

  // Show Rundown / Cue List
  addRundownItem: (title: string, presetId?: string | null, note?: string) => void;
  importRundownCues: (cues: ParsedRundownCue[]) => number;
  updateRundownItem: (id: string, patch: Partial<Pick<RundownItem, 'title' | 'note'>>) => void;
  removeRundownItem: (id: string) => void;
  moveRundownItem: (id: string, direction: 'up' | 'down') => void;
  loadRundownItem: (index: number) => void;
  loadNextRundownItem: () => RundownItem | null;

  // Multi-tab leader control
  claimControlLeadership: () => void;

  // Slot CRUD
  addSlot: () => void;
  removeSlot: (slotId: number) => void;
  moveSlot: (slotId: number, direction: 'up' | 'down') => void;
  swapSlots: (slotIdA: number, slotIdB: number) => SwapEvaluation;
  updateSlot: (slotId: number, patch: Partial<SlotConfig>) => void;
  toggleSlotEnabled: (slotId: number) => void;
  toggleSlotSourceLock: (slotId: number) => void;
  toggleSlotLowerThird: (slotId: number) => void;
  setAllSlotsLowerThird: (enabled: boolean) => void;
  setProgramNamesLive: (live: boolean) => void;
  cycleAudioMode: (slotId: number) => void;
  toggleSlotSignal: (slotId: number) => void;
  toggleSlotFrozenTest: (slotId: number) => void;
  hotSwapNdiSource: (slotId: number, newNdiSource: string, pushLive?: boolean) => boolean;

  // Host / Guest system (strict lock quota) & source classification tags
  toggleHostMode: () => void;
  setHostSlot: (slotId: number) => void;
  setMaxHosts: (count: number) => void;
  setSlotTag: (slotId: number, tag: SourceTag) => void;
  setVoiceOver: (patch: { voiceOver?: boolean; voiceOverDuckLevel?: number }) => void;

  // Presets
  savePreset: (name: string) => void;
  updatePreset: (presetId: string) => void;
  renamePreset: (presetId: string, name: string) => void;
  duplicatePreset: (presetId: string) => void;
  movePreset: (presetId: string, direction: 'up' | 'down') => void;
  togglePresetLock: (presetId: string) => void;
  loadPreset: (presetId: string) => void;
  deletePreset: (presetId: string) => void;

  // Output / Bridge settings
  updateOutput: (patch: Partial<OutputSettings>) => void;
  importSnapshotJson: (json: string) => boolean;
  syncFromExternal: (program: SceneSnapshot, transitionStyle: TransitionStyle) => void;
  connectBridge: () => void;
  disconnectBridge: () => void;
  pushProgramToBridge: (playNewSources?: boolean) => boolean;
  scanBridgeSources: () => boolean;
  clearCasparChannel: () => boolean;
  setAutoPushOnTake: (enabled: boolean) => void;
  setAutoPlaySources: (enabled: boolean) => void;
  clearBridgeLogs: () => void;
  triggerNames: () => void;

  // Auto-Hero actions
  updateAutoHero: (patch: Partial<AutoHeroSettings>) => void;
  toggleAutoHeroLock: () => void;
  setAudioLevels: (levels: Record<number, number>) => void;
  setSlotTestLevel: (slotId: number, level: number) => void;
  setAudioSourceTestLevel: (sourceName: string, level: number) => void;
  setAutoHeroTelemetry: (candidateId: number | null, progress: number) => void;
  promoteAutoHero: (slotId: number) => void;

  // Proxy thumbnail actions
  setUseProxyFeeds: (enabled: boolean) => void;
  setProxyFrame: (slotId: number, dataUrl: string) => void;
  clearProxyFrame: (slotId: number) => void;
  clearAllProxies: () => void;
}

const persisted = loadPersisted();
const initialProgram = persisted?.program ?? deepClone(DEFAULT_SCENE);
const initialPreview = persisted?.preview ?? deepClone(DEFAULT_SCENE);
const initialPresets = persisted?.presets ?? buildDefaultPresets(DEFAULT_SCENE);
const initialOutput = persisted?.output ?? deepClone(DEFAULT_OUTPUT_SETTINGS);
const initialTransition = persisted?.transitionStyle ?? 'smooth';
const initialDirect = persisted?.directMode ?? false;
const initialAutoHero = persisted?.autoHero ?? deepClone(DEFAULT_AUTO_HERO);

const MAX_HISTORY = 40;
let lastHistoryPushAt = 0;

function saveAndReturn(
  state: StudioStore,
  nextPreview: SceneSnapshot,
  forceProgram = false,
  skipHistory = false,
  blockDirectLivePush = false,
): Partial<StudioStore> {
  const shouldPushLive = forceProgram || (state.directMode && !blockDirectLivePush);
  const nextProgram = shouldPushLive ? deepClone(nextPreview) : state.program;
  const nextDirty = !snapshotsEqual(nextPreview, nextProgram);

  persistState(
    {
      program: nextProgram,
      preview: nextPreview,
      presets: state.presets,
      output: state.output,
      transitionStyle: state.transitionStyle,
      directMode: state.directMode,
      autoHero: state.autoHero,
    },
    shouldPushLive,
  );

  if (shouldPushLive) {
    broadcastProgram(nextProgram, state.transitionStyle);
    if (state.bridgeStatus === 'connected' && state.autoPushOnTake) {
      const payload = buildBridgePayload(nextProgram, state.output);
      bridgeClient.send({ ...payload, playNewSources: state.autoPlaySources });
    }
  }

  sendCompactStateToBridge(nextPreview, state.presets, nextDirty, state.directMode);

  let nextPast = state.past;
  let nextFuture = state.future;
  if (!skipHistory && !snapshotsEqual(state.preview, nextPreview)) {
    const now = Date.now();
    // Coalesce rapid continuous drags (sliders, panning) into a single clean undo step
    if (state.past.length === 0 || now - lastHistoryPushAt > 450) {
      nextPast = [...state.past.slice(-(MAX_HISTORY - 1)), deepClone(state.preview)];
    }
    lastHistoryPushAt = now;
    nextFuture = [];
  }

  return {
    preview: nextPreview,
    program: nextProgram,
    isDirty: nextDirty,
    takeCounter: shouldPushLive ? state.takeCounter + 1 : state.takeCounter,
    past: nextPast,
    future: nextFuture,
  };
}

function commitProgramOnly(
  state: StudioStore,
  nextProgram: SceneSnapshot,
  nextPreview: SceneSnapshot,
  bumpNamesTrigger = false,
): Partial<StudioStore> {
  const nextDirty = !snapshotsEqual(nextPreview, nextProgram);
  const nextTriggerId = bumpNamesTrigger ? state.namesTriggerId + 1 : state.namesTriggerId;

  persistState(
    {
      program: nextProgram,
      preview: nextPreview,
      presets: state.presets,
      output: state.output,
      transitionStyle: state.transitionStyle,
      directMode: state.directMode,
      autoHero: state.autoHero,
    },
    true,
  );

  broadcastProgram(nextProgram, state.transitionStyle, nextTriggerId);
  if (state.bridgeStatus === 'connected' && state.autoPushOnTake) {
    const payload = buildBridgePayload(nextProgram, state.output);
    bridgeClient.send({
      ...payload,
      playNewSources: state.autoPlaySources,
      ...(bumpNamesTrigger ? { triggerId: nextTriggerId } : {}),
    });
  }
  sendCompactStateToBridge(nextPreview, state.presets, nextDirty, state.directMode);

  return {
    program: nextProgram,
    preview: nextPreview,
    isDirty: nextDirty,
    takeCounter: state.takeCounter + 1,
    namesTriggerId: nextTriggerId,
  };
}

export const useStudioStore = create<StudioStore>((set, get) => ({
  program: initialProgram,
  preview: initialPreview,
  isDirty: !snapshotsEqual(initialPreview, initialProgram),
  takeCounter: 0,
  namesTriggerId: 1,
  presets: initialPresets,
  customLayouts: loadCustomLayouts(),
  nameplatePresets: loadNameplatePresets(),
  voicePresets: loadVoicePresets(),
  rundown: loadRundown(),
  activeRundownIndex: null,
  output: initialOutput,
  transitionStyle: initialTransition,
  directMode: initialDirect,
  viewMode: 'dual',
  showGuides: true,
  activeTab: 'studio',
  selectedSlotId: 1,
  cleanOutputModal: false,
  isLeaderActive: true,
  activeLeaderSourceId: null,
  onAirLocked: false,
  lastLockWarning: null,
  projectName: 'نشرة الأخبار الرئيسية',

  bridgeStatus: 'disconnected',
  casparConnected: false,
  casparEndpoint: '127.0.0.1:5250',
  bridgeError: null,
  autoPushOnTake: true,
  autoPlaySources: false,
  discoveredSources: [],
  bridgeLogs: [],

  autoHero: initialAutoHero,
  audioLevels: {},
  audioSourceLevels: {},
  autoHeroCandidateId: null,
  autoHeroProgress: 0,

  useProxyFeeds: true,
  proxyFrames: {},
  frozenSlots: {},
  staleSlots: {},
  past: [],
  future: [],
  lastUnmutedAudioMode: {},

  undo: () =>
    set((s) => {
      if (s.past.length === 0) return {};
      const previous = s.past[s.past.length - 1];
      const nextPast = s.past.slice(0, -1);
      const nextFuture = [deepClone(s.preview), ...s.future].slice(0, MAX_HISTORY);
      lastHistoryPushAt = 0;
      // Broadcast safety: Undo always stages into PVW cleanly without jumping PGM live in directMode
      return {
        ...saveAndReturn(s, deepClone(previous), false, true, true),
        past: nextPast,
        future: nextFuture,
      };
    }),

  redo: () =>
    set((s) => {
      if (s.future.length === 0) return {};
      const next = s.future[0];
      const nextFuture = s.future.slice(1);
      const nextPast = [...s.past.slice(-(MAX_HISTORY - 1)), deepClone(s.preview)];
      lastHistoryPushAt = 0;
      // Broadcast safety: Redo stages into PVW cleanly so operator confirms live switch via TAKE
      return {
        ...saveAndReturn(s, deepClone(next), false, true, true),
        past: nextPast,
        future: nextFuture,
      };
    }),

  setActiveTab: (activeTab) => set({ activeTab }),
  setViewMode: (viewMode) => set({ viewMode }),
  setShowGuides: (showGuides) => set({ showGuides }),
  setSelectedSlotId: (selectedSlotId) => set({ selectedSlotId }),
  setCleanOutputModal: (cleanOutputModal) => set({ cleanOutputModal }),

  setTransitionStyle: (transitionStyle) => {
    const s = get();
    // Keep CasparCG transitionFrames synced sensibly with selected style
    const nextFrames = transitionStyle === 'cut' ? 0 : transitionStyle === 'snappy' ? 10 : 18;
    const nextOutput = { ...s.output, transitionFrames: nextFrames };
    persistState({
      program: s.program,
      preview: s.preview,
      presets: s.presets,
      output: nextOutput,
      transitionStyle,
      directMode: s.directMode,
      autoHero: s.autoHero,
    });
    set({ transitionStyle, output: nextOutput });
  },

  setDirectMode: (directMode) => {
    const s = get();
    const nextProgram = directMode ? deepClone(s.preview) : s.program;
    persistState({
      program: nextProgram,
      preview: s.preview,
      presets: s.presets,
      output: s.output,
      transitionStyle: s.transitionStyle,
      directMode,
      autoHero: s.autoHero,
    });
    if (directMode) {
      broadcastProgram(nextProgram, s.transitionStyle);
    }
    set({
      directMode,
      program: nextProgram,
      isDirty: !snapshotsEqual(s.preview, nextProgram),
    });
  },

  take: () => {
    const s = get();
    const nextProgram = deepClone(s.preview);
    persistState(
      {
        program: nextProgram,
        preview: s.preview,
        presets: s.presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      },
      true,
    );
    const nextTriggerId = s.namesTriggerId + 1;
    broadcastProgram(nextProgram, s.transitionStyle, nextTriggerId);
    if (s.bridgeStatus === 'connected' && s.autoPushOnTake) {
      const payload = buildBridgePayload(nextProgram, s.output);
      bridgeClient.send({ ...payload, playNewSources: s.autoPlaySources, triggerId: nextTriggerId });
    }
    sendCompactStateToBridge(s.preview, s.presets, false, s.directMode);
    set({
      program: nextProgram,
      isDirty: false,
      takeCounter: s.takeCounter + 1,
      namesTriggerId: nextTriggerId,
    });
  },

  resetPreview: () => {
    const s = get();
    const nextPreview = deepClone(s.program);
    persistState({
      program: s.program,
      preview: nextPreview,
      presets: s.presets,
      output: s.output,
      transitionStyle: s.transitionStyle,
      directMode: s.directMode,
      autoHero: s.autoHero,
    });
    sendCompactStateToBridge(nextPreview, s.presets, false, s.directMode);
    set({ preview: nextPreview, isDirty: false });
  },

  directTakeSlot: (slotId) =>
    set((s) => {
      const pvwSlot = s.preview.slots.find((sl) => sl.id === slotId);
      const pgmSlot = s.program.slots.find((sl) => sl.id === slotId);
      if (!pvwSlot) return {};

      const heroDiffers =
        (s.preview.heroSlotId === slotId) !== (s.program.heroSlotId === slotId);
      const slotDiffers = !pgmSlot || !slotsEqual(pvwSlot, pgmSlot);

      if (slotDiffers || heroDiffers) {
        // Commit ONLY this slot's pending PVW state directly to PGM (preserve all other PVW edits)
        const nextProgramSlots = pgmSlot
          ? s.program.slots.map((sl) => (sl.id === slotId ? deepClone(pvwSlot) : sl))
          : [...s.program.slots, deepClone(pvwSlot)];
        const nextHeroSlotId =
          s.preview.heroSlotId === slotId
            ? slotId
            : s.program.heroSlotId === slotId
              ? null
              : s.program.heroSlotId;
        const nextProgram: SceneSnapshot = {
          ...s.program,
          slots: nextProgramSlots,
          heroSlotId: nextHeroSlotId,
        };
        return commitProgramOnly(s, nextProgram, s.preview);
      }

      // Synced & OFF on air: one-click direct TAKE puts the source ON AIR (never accidentally cuts an on-air source off)
      if (!pvwSlot.enabled) {
        const enable = (list: SlotConfig[]) =>
          list.map((sl) => (sl.id === slotId ? { ...sl, enabled: true } : sl));
        const nextProgram: SceneSnapshot = { ...s.program, slots: enable(s.program.slots) };
        const nextPreview: SceneSnapshot = { ...s.preview, slots: enable(s.preview.slots) };
        return commitProgramOnly(s, nextProgram, nextPreview);
      }

      return {};
    }),

  directLoadPreset: (presetId) =>
    set((s) => {
      const found = s.presets.find((p) => p.id === presetId);
      if (!found) return {};
      const nextProgram = applyPresetToSnapshot(s.program, found);
      const nextPreview = s.isDirty ? s.preview : applyPresetToSnapshot(s.preview, found);
      return commitProgramOnly(s, nextProgram, nextPreview, true);
    }),

  directSetLayout: (layout) =>
    set((s) => {
      const clearCustom =
        layout === 'custom'
          ? {}
          : { customLayoutId: null, activeCustomLayout: null };
      const nextProgram: SceneSnapshot = { ...s.program, layout, ...clearCustom };
      const nextPreview: SceneSnapshot =
        s.preview.layout === s.program.layout || s.preview.layout === layout
          ? { ...s.preview, layout, ...clearCustom }
          : s.preview;
      return commitProgramOnly(s, nextProgram, nextPreview);
    }),

  directPushNamesToProgram: () =>
    set((s) => {
      const pvwById = new Map(s.preview.slots.map((sl) => [sl.id, sl]));
      const nameplateChanged = !nameplatesEqual(s.preview.nameplate, s.program.nameplate);
      let slotsChanged = false;
      const nextProgramSlots = s.program.slots.map((sl) => {
        const pvwSlot = pvwById.get(sl.id);
        if (!pvwSlot) return sl;
        const slMode = sl.displayMode ?? s.program.nameplate.displayMode ?? 'both';
        const pvwMode = pvwSlot.displayMode ?? s.preview.nameplate.displayMode ?? 'both';
        if (
          sl.name === pvwSlot.name &&
          sl.role === pvwSlot.role &&
          sl.showLowerThird === pvwSlot.showLowerThird &&
          (sl.showLive ?? true) === (pvwSlot.showLive ?? true) &&
          (sl.liveText ?? 'مباشر') === (pvwSlot.liveText ?? 'مباشر') &&
          Boolean(sl.showLocation) === Boolean(pvwSlot.showLocation) &&
          (sl.locationText ?? '') === (pvwSlot.locationText ?? '') &&
          (sl.audioOnlySource ?? '') === (pvwSlot.audioOnlySource ?? '') &&
          sl.autoOutSeconds === pvwSlot.autoOutSeconds &&
          sl.displayMode === pvwSlot.displayMode &&
          slMode === pvwMode
        ) {
          return sl;
        }
        slotsChanged = true;
        return {
          ...sl,
          name: pvwSlot.name,
          role: pvwSlot.role,
          showLowerThird: pvwSlot.showLowerThird,
          showLive: pvwSlot.showLive ?? true,
          liveText: pvwSlot.liveText ?? 'مباشر',
          showLocation: Boolean(pvwSlot.showLocation),
          locationText: pvwSlot.locationText ?? '',
          audioOnlySource: pvwSlot.audioOnlySource ?? '',
          autoOutSeconds: pvwSlot.autoOutSeconds,
          displayMode: pvwSlot.displayMode,
        };
      });
      if (!nameplateChanged && !slotsChanged) return {};
      const nextProgram: SceneSnapshot = {
        ...s.program,
        nameplate: deepClone(s.preview.nameplate),
        slots: slotsChanged ? nextProgramSlots : s.program.slots,
      };
      return commitProgramOnly(s, nextProgram, s.preview, true);
    }),

  setProgramNamesLive: (live) =>
    set((s) => {
      const nextProgram: SceneSnapshot = {
        ...s.program,
        nameplate: { ...s.program.nameplate, showAll: live },
      };
      // Keep PVW master gate synced too when pushing/pulling directly on PGM,
      // so pulling off air does NOT falsely trigger dirty/orange PUSH state
      // while preserving every speaker's individual `showLowerThird` toggle.
      const nextPreview: SceneSnapshot = {
        ...s.preview,
        nameplate: { ...s.preview.nameplate, showAll: live },
      };
      return commitProgramOnly(s, nextProgram, nextPreview, live);
    }),

  toggleSlotMicLive: (slotId) =>
    set((s) => {
      const pgmSlot = s.program.slots.find((sl) => sl.id === slotId);
      const pvwSlot = s.preview.slots.find((sl) => sl.id === slotId);
      const refSlot = pgmSlot?.enabled ? pgmSlot : pvwSlot ?? pgmSlot;
      if (!refSlot) return {};

      const isCurrentlyMuted = refSlot.audioMode === 'mute';
      let nextMode: AudioMode;
      const nextMemory = { ...s.lastUnmutedAudioMode };

      if (isCurrentlyMuted) {
        nextMode = nextMemory[slotId] ?? 'afv';
      } else {
        nextMemory[slotId] = refSlot.audioMode === 'on' ? 'on' : 'afv';
        nextMode = 'mute';
      }

      const patchAudio = (list: SlotConfig[]) =>
        list.map((sl) => (sl.id === slotId ? { ...sl, audioMode: nextMode } : sl));

      const nextPreview: SceneSnapshot = { ...s.preview, slots: patchAudio(s.preview.slots) };
      const shouldCommitLive = Boolean(pgmSlot) || s.directMode;

      if (shouldCommitLive) {
        const nextProgram: SceneSnapshot = { ...s.program, slots: patchAudio(s.program.slots) };
        return {
          ...commitProgramOnly(s, nextProgram, nextPreview),
          lastUnmutedAudioMode: nextMemory,
        };
      }

      return {
        ...saveAndReturn(s, nextPreview),
        lastUnmutedAudioMode: nextMemory,
      };
    }),

  setSlotAudioModeLive: (slotId, mode) =>
    set((s) => {
      const pgmSlot = s.program.slots.find((sl) => sl.id === slotId);
      const nextMemory = { ...s.lastUnmutedAudioMode };
      if (mode !== 'mute') {
        nextMemory[slotId] = mode;
      }

      const patchAudio = (list: SlotConfig[]) =>
        list.map((sl) => (sl.id === slotId ? { ...sl, audioMode: mode } : sl));

      const nextPreview: SceneSnapshot = { ...s.preview, slots: patchAudio(s.preview.slots) };
      const shouldCommitLive = Boolean(pgmSlot?.enabled) || s.directMode;

      if (shouldCommitLive) {
        const nextProgram: SceneSnapshot = { ...s.program, slots: patchAudio(s.program.slots) };
        return {
          ...commitProgramOnly(s, nextProgram, nextPreview),
          lastUnmutedAudioMode: nextMemory,
        };
      }

      return {
        ...saveAndReturn(s, nextPreview),
        lastUnmutedAudioMode: nextMemory,
      };
    }),

  setLayout: (layout) =>
    set((s) =>
      saveAndReturn(s, {
        ...s.preview,
        layout,
        ...(layout === 'custom' ? {} : { customLayoutId: null, activeCustomLayout: null }),
      }),
    ),

  applyCustomLayout: (id, toProgram = false) =>
    set((s) => {
      const found = s.customLayouts.find((t) => t.id === id);
      if (!found) return {};
      const copy: CustomLayoutTemplate = { ...found, tree: cloneZoneTree(found.tree) };
      const nextPreview: SceneSnapshot = {
        ...s.preview,
        layout: 'custom',
        customLayoutId: found.id,
        activeCustomLayout: copy,
      };
      if (toProgram) {
        const nextProgram: SceneSnapshot = {
          ...s.program,
          layout: 'custom',
          customLayoutId: found.id,
          activeCustomLayout: copy,
        };
        return commitProgramOnly(s, nextProgram, nextPreview);
      }
      return saveAndReturn(s, nextPreview);
    }),

  saveCustomLayout: (template, applyNow = false) =>
    set((s) => {
      const clean: CustomLayoutTemplate = {
        ...template,
        name: template.name.trim() || 'تخطيط مخصص',
        tree: cloneZoneTree(template.tree),
      };
      const exists = s.customLayouts.some((t) => t.id === clean.id);
      const customLayouts = exists
        ? s.customLayouts.map((t) => (t.id === clean.id ? clean : t))
        : [...s.customLayouts, clean];
      persistCustomLayouts(customLayouts);

      const isPvwUsing = s.preview.customLayoutId === clean.id;
      const isPgmUsing = s.program.customLayoutId === clean.id;
      if (applyNow || isPvwUsing || isPgmUsing) {
        const nextPreview: SceneSnapshot =
          applyNow || isPvwUsing
            ? { ...s.preview, layout: 'custom', customLayoutId: clean.id, activeCustomLayout: clean }
            : s.preview;
        const nextProgram: SceneSnapshot =
          applyNow || isPgmUsing
            ? { ...s.program, layout: 'custom', customLayoutId: clean.id, activeCustomLayout: clean }
            : s.program;
        return {
          customLayouts,
          ...commitProgramOnly(s, nextProgram, nextPreview),
        };
      }
      return { customLayouts };
    }),

  deleteCustomLayout: (id) =>
    set((s) => {
      if (!isActionAllowedUnderOnAirLock(s.onAirLocked, 'deleteCustomLayout')) {
        return { lastLockWarning: getOnAirLockBlockedReason('deleteCustomLayout') };
      }
      const customLayouts = s.customLayouts.filter((t) => t.id !== id);
      persistCustomLayouts(customLayouts);
      const fallback = { layout: 'hero-side' as LayoutMode, customLayoutId: null, activeCustomLayout: null };
      const nextPreview = s.preview.customLayoutId === id ? { ...s.preview, ...fallback } : s.preview;
      const nextProgram = s.program.customLayoutId === id ? { ...s.program, ...fallback } : s.program;
      if (nextPreview !== s.preview || nextProgram !== s.program) {
        return {
          customLayouts,
          ...commitProgramOnly(s, nextProgram, nextPreview),
        };
      }
      return { customLayouts };
    }),

  duplicateCustomLayout: (id) =>
    set((s) => {
      const found = s.customLayouts.find((t) => t.id === id);
      if (!found) return {};
      const copy: CustomLayoutTemplate = {
        id: `custom-${Date.now().toString(36)}`,
        name: `${found.name} (نسخة)`,
        tree: cloneZoneTree(found.tree),
        createdAt: Date.now(),
      };
      const customLayouts = [...s.customLayouts, copy];
      persistCustomLayouts(customLayouts);
      return { customLayouts };
    }),

  mirrorCustomLayout: (id) =>
    set((s) => {
      const found = s.customLayouts.find((t) => t.id === id);
      if (!found) return {};
      const mirrored: CustomLayoutTemplate = {
        ...found,
        tree: mirrorZoneTree(found.tree),
      };
      const customLayouts = s.customLayouts.map((t) => (t.id === id ? mirrored : t));
      persistCustomLayouts(customLayouts);
      const nextPreview =
        s.preview.customLayoutId === id
          ? { ...s.preview, activeCustomLayout: mirrored }
          : s.preview;
      const nextProgram =
        s.program.customLayoutId === id
          ? { ...s.program, activeCustomLayout: mirrored }
          : s.program;
      if (nextPreview !== s.preview || nextProgram !== s.program) {
        return { customLayouts, ...commitProgramOnly(s, nextProgram, nextPreview) };
      }
      return { customLayouts };
    }),

  importCustomLayoutsJson: (json) => {
    try {
      const parsed = JSON.parse(json);
      const items = Array.isArray(parsed) ? parsed : [parsed];
      const valid = items.filter(isValidCustomTemplate).map((t, idx) => ({
        ...t,
        id: `custom-imp-${Date.now().toString(36)}-${idx}`,
        tree: cloneZoneTree(t.tree),
        createdAt: Date.now() + idx,
      }));
      if (valid.length === 0) return 0;
      set((s) => {
        const customLayouts = [...s.customLayouts, ...valid];
        persistCustomLayouts(customLayouts);
        return { customLayouts };
      });
      return valid.length;
    } catch {
      return 0;
    }
  },

  setOfflineBehavior: (offlineBehavior) =>
    set((s) => saveAndReturn(s, { ...s.preview, offlineBehavior })),

  setManualOrder: (manualOrder) =>
    set((s) => saveAndReturn(s, { ...s.preview, manualOrder })),

  setHeroSlot: (slotId) =>
    set((s) => {
      const nextHero = s.preview.heroSlotId === slotId ? null : slotId;
      return saveAndReturn(s, { ...s.preview, heroSlotId: nextHero });
    }),

  updateGeometry: (patch) =>
    set((s) => {
      const touchesStructure =
        patch.stageWidth !== undefined ||
        patch.stageHeight !== undefined ||
        patch.transparentBg !== undefined ||
        patch.fitMode !== undefined;
      if (touchesStructure && !isActionAllowedUnderOnAirLock(s.onAirLocked, 'updateGeometry')) {
        return { lastLockWarning: getOnAirLockBlockedReason('updateGeometry') };
      }
      return saveAndReturn(s, {
        ...s.preview,
        geometry: { ...s.preview.geometry, ...patch },
      });
    }),

  updateNameplate: (patch) =>
    set((s) => {
      const merged: NameplateSettings = {
        ...s.preview.nameplate,
        ...patch,
        placement: 'per-slot',
        showLiveBug: false,
      };
      if (typeof patch.rtl === 'boolean') {
        merged.accentSide = patch.rtl ? 'right' : 'left';
      }
      return saveAndReturn(s, {
        ...s.preview,
        nameplate: merged,
      });
    }),

  applyDisplayModeToAll: (mode) =>
    set((s) =>
      saveAndReturn(s, {
        ...s.preview,
        nameplate: {
          ...s.preview.nameplate,
          displayMode: mode,
          placement: 'per-slot',
          showLiveBug: false,
        },
        slots: s.preview.slots.map((sl) => ({
          ...sl,
          displayMode: mode,
        })),
      }),
    ),

  saveNameplatePreset: (name) =>
    set((s) => {
      const cleanName = name.trim();
      if (!cleanName) return {};
      const np = s.preview.nameplate;
      const preset: NameplatePreset = {
        id: `lt-custom-${Date.now()}`,
        name: cleanName,
        builtIn: false,
        settings: {
          theme: np.theme,
          accentColor: np.accentColor,
          anchor: np.anchor,
          placement: 'per-slot',
          showRoleTagBadge: np.showRoleTagBadge,
          displayMode: np.displayMode,
          infoLayout: np.infoLayout,
          cornerRadius: np.cornerRadius,
          livePulse: np.livePulse,
          liveBgColor: np.liveBgColor,
          liveTextColor: np.liveTextColor,
          locationBgColor: np.locationBgColor,
          locationTextColor: np.locationTextColor,
          nameBgColor: np.nameBgColor,
          nameTextColor: np.nameTextColor,
          infoBgColor: np.infoBgColor,
          infoTextColor: np.infoTextColor,
          scalePct: np.scalePct,
          autoScale: np.autoScale,
          animation: np.animation,
          animDurationMs: np.animDurationMs,
        },
      };
      const nameplatePresets = [...s.nameplatePresets, preset];
      persistNameplatePresets(nameplatePresets);
      return { nameplatePresets };
    }),

  applyNameplatePreset: (id) =>
    set((s) => {
      const found = s.nameplatePresets.find((p) => p.id === id);
      if (!found) return {};
      return saveAndReturn(s, {
        ...s.preview,
        nameplate: {
          ...s.preview.nameplate,
          ...deepClone(found.settings),
          placement: 'per-slot',
          showLiveBug: false,
        },
      });
    }),

  deleteNameplatePreset: (id) =>
    set((s) => {
      if (!isActionAllowedUnderOnAirLock(s.onAirLocked, 'deleteNameplatePreset')) {
        return { lastLockWarning: getOnAirLockBlockedReason('deleteNameplatePreset') };
      }
      const found = s.nameplatePresets.find((p) => p.id === id);
      if (!found || found.builtIn) return {};
      const nameplatePresets = s.nameplatePresets.filter((p) => p.id !== id);
      persistNameplatePresets(nameplatePresets);
      return { nameplatePresets };
    }),

  addSlot: () =>
    set((s) => {
      const maxId = s.preview.slots.reduce((m, sl) => Math.max(m, sl.id), 0);
      const nextId = maxId + 1;
      const sample = FEED_LIBRARY[(nextId - 1) % FEED_LIBRARY.length];
      const usedSet = new Set(s.preview.slots.map((sl) => normalizeNdiSource(sl.ndiSource)));
      const availableDiscovered = s.discoveredSources.find(
        (src) => src.trim() && !usedSet.has(normalizeNdiSource(src)),
      );
      const defaultCandidate = `NDI-CALLER-${String(nextId).padStart(2, '0')}.LOCAL`;
      const ndiSource = availableDiscovered ?? defaultCandidate;
      const newSlot: SlotConfig = {
        id: nextId,
        name: `ضيف ${nextId}`,
        role: 'متحدث',
        ndiSource,
        sourceType: 'ndi',
        imageUrl: sample.url,
        enabled: true,
        showLowerThird: true,
        showLive: true,
        liveText: 'مباشر',
        showLocation: false,
        locationText: '',
        audioMode: 'afv',
        gain: 100,
        signalStatus: 'online',
        sourceLocked: false,
        sourceTag: 'guest',
      };
      return {
        ...saveAndReturn(s, {
          ...s.preview,
          slots: [...s.preview.slots, newSlot],
        }),
        selectedSlotId: nextId,
      };
    }),

  removeSlot: (slotId) =>
    set((s) => {
      if (!isActionAllowedUnderOnAirLock(s.onAirLocked, 'deleteSlot')) {
        return { lastLockWarning: getOnAirLockBlockedReason('deleteSlot') };
      }
      if (s.preview.slots.length <= 1) return {};
      const slots = s.preview.slots.filter((sl) => sl.id !== slotId);
      const heroSlotId = s.preview.heroSlotId === slotId ? null : s.preview.heroSlotId;
      const hostSlotIds = getActiveHostIds(s.preview).filter((id) => id !== slotId);
      return {
        ...saveAndReturn(s, {
          ...s.preview,
          slots,
          heroSlotId,
          hostSlotIds,
          hostSlotId: hostSlotIds[0] ?? null,
          hostModeEnabled: hostSlotIds.length > 0,
        }),
        selectedSlotId: s.selectedSlotId === slotId ? slots[0]?.id ?? null : s.selectedSlotId,
      };
    }),

  moveSlot: (slotId, direction) =>
    set((s) => {
      const idx = s.preview.slots.findIndex((sl) => sl.id === slotId);
      if (idx === -1) return {};
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= s.preview.slots.length) return {};
      const nextSlots = [...s.preview.slots];
      const [moved] = nextSlots.splice(idx, 1);
      nextSlots.splice(targetIdx, 0, moved);
      return saveAndReturn(s, { ...s.preview, slots: nextSlots });
    }),

  swapSlots: (slotIdA, slotIdB) => {
    const s = get();
    const evaluation = evaluateSourceSwap(s.preview, slotIdA, slotIdB);
    if (!evaluation.allowed) return evaluation;
    const nextPreview = applySourceSwap(s.preview, slotIdA, slotIdB);
    if (!nextPreview) return { allowed: false, reason: 'تعذر تبديل المصدرين' };
    set(saveAndReturn(s, nextPreview));
    return evaluation;
  },

  updateSlot: (slotId, patch) =>
    set((s) => {
      const target = s.preview.slots.find((sl) => sl.id === slotId);
      if (!target) return {};

      let safePatch = patch;
      if (patch.ndiSource !== undefined) {
        const nextNorm = normalizeNdiSource(patch.ndiSource);
        const curNorm = normalizeNdiSource(target.ndiSource);
        if (target.sourceLocked && nextNorm !== curNorm) {
          // Locked slot's NDI source cannot be altered until unlocked
          const { ndiSource: _ignored, ...rest } = patch;
          safePatch = rest;
        } else if (nextNorm.length > 0 && nextNorm !== curNorm) {
          const conflictingLock = s.preview.slots.find(
            (sl) =>
              sl.id !== slotId &&
              sl.sourceLocked &&
              normalizeNdiSource(sl.ndiSource) === nextNorm,
          );
          if (conflictingLock) {
            // Exclusively locked to another slot — block duplicate assignment
            const { ndiSource: _ignored, ...rest } = patch;
            safePatch = rest;
          }
        }
      }

      if (Object.keys(safePatch).length === 0) return {};

      return {
        ...saveAndReturn(s, {
          ...s.preview,
          slots: s.preview.slots.map((sl) => (sl.id === slotId ? { ...sl, ...safePatch } : sl)),
        }),
      };
    }),

  toggleSlotSourceLock: (slotId) =>
    set((s) => {
      const target = s.preview.slots.find((sl) => sl.id === slotId);
      if (!target) return {};

      const willLock = !target.sourceLocked;
      if (willLock) {
        const norm = normalizeNdiSource(target.ndiSource);
        if (!norm) return {};
        const duplicateOwner = s.preview.slots.find(
          (sl) => sl.id !== slotId && normalizeNdiSource(sl.ndiSource) === norm,
        );
        if (duplicateOwner) {
          // Cannot lock a source currently assigned to another slot
          return {};
        }
      }

      const slots = s.preview.slots.map((sl) =>
        sl.id === slotId ? { ...sl, sourceLocked: willLock } : sl,
      );
      return saveAndReturn(s, { ...s.preview, slots });
    }),

  toggleSlotEnabled: (slotId) =>
    set((s) => {
      const slots = s.preview.slots.map((sl) =>
        sl.id === slotId ? { ...sl, enabled: !sl.enabled } : sl,
      );
      const heroSlotId =
        s.preview.heroSlotId === slotId && !slots.find((sl) => sl.id === slotId)?.enabled
          ? null
          : s.preview.heroSlotId;
      return saveAndReturn(s, { ...s.preview, slots, heroSlotId });
    }),

  toggleSlotLowerThird: (slotId) =>
    set((s) =>
      saveAndReturn(s, {
        ...s.preview,
        slots: s.preview.slots.map((sl) =>
          sl.id === slotId ? { ...sl, showLowerThird: !sl.showLowerThird } : sl,
        ),
      }),
    ),

  setAllSlotsLowerThird: (enabled) =>
    set((s) =>
      saveAndReturn(s, {
        ...s.preview,
        nameplate: enabled
          ? { ...s.preview.nameplate, showAll: true }
          : s.preview.nameplate,
        slots: s.preview.slots.map((sl) => ({ ...sl, showLowerThird: enabled })),
      }),
    ),

  cycleAudioMode: (slotId) =>
    set((s) => {
      const order: AudioMode[] = ['afv', 'on', 'mute'];
      return saveAndReturn(s, {
        ...s.preview,
        slots: s.preview.slots.map((sl) => {
          if (sl.id !== slotId) return sl;
          const next = order[(order.indexOf(sl.audioMode) + 1) % order.length];
          return { ...sl, audioMode: next };
        }),
      });
    }),

  toggleSlotSignal: (slotId) =>
    set((s) =>
      saveAndReturn(s, {
        ...s.preview,
        slots: s.preview.slots.map((sl) =>
          sl.id === slotId
            ? { ...sl, signalStatus: sl.signalStatus === 'online' ? 'reconnecting' : 'online' }
            : sl,
        ),
      }),
    ),

  toggleSlotFrozenTest: (slotId) =>
    set((s) =>
      saveAndReturn(s, {
        ...s.preview,
        slots: s.preview.slots.map((sl) =>
          sl.id === slotId ? { ...sl, frozenTest: !sl.frozenTest } : sl,
        ),
      }),
    ),

  hotSwapNdiSource: (slotId, newNdiSource, pushLive = false) => {
    const s = get();
    const target = s.preview.slots.find((sl) => sl.id === slotId);
    const trimmed = newNdiSource.trim();
    if (!target || !trimmed || target.sourceLocked) return false;
    const nextNorm = normalizeNdiSource(trimmed);
    const conflictLocked = s.preview.slots.find(
      (sl) =>
        sl.id !== slotId &&
        sl.sourceLocked &&
        normalizeNdiSource(sl.ndiSource) === nextNorm,
    );
    if (conflictLocked) return false;

    const patchFeed = (list: SlotConfig[]) =>
      list.map((sl) =>
        sl.id === slotId ? { ...sl, ndiSource: trimmed, signalStatus: 'online' as const, frozenTest: false } : sl,
      );

    // Clear stale freeze/stale state for this re-bound slot via telemetry slice
    useTelemetryStore.getState().clearProxyFrame(slotId);
    const tState = useTelemetryStore.getState();

    const nextPreview: SceneSnapshot = { ...s.preview, slots: patchFeed(s.preview.slots) };
    const pgmHasSlot = s.program.slots.some((sl) => sl.id === slotId);
    if (pushLive && pgmHasSlot) {
      const nextProgram: SceneSnapshot = { ...s.program, slots: patchFeed(s.program.slots) };
      set({
        ...commitProgramOnly(s, nextProgram, nextPreview),
        frozenSlots: tState.frozenSlots,
        staleSlots: tState.staleSlots,
      });
    } else {
      set({
        ...saveAndReturn(s, nextPreview),
        frozenSlots: tState.frozenSlots,
        staleSlots: tState.staleSlots,
      });
    }
    return true;
  },

  toggleHostMode: () =>
    set((s) => {
      const curHosts = getActiveHostIds(s.preview);
      if (curHosts.length > 0) {
        return saveAndReturn(s, {
          ...s.preview,
          hostModeEnabled: false,
          hostSlotIds: [],
          hostSlotId: null,
        });
      }
      const fallbackHost =
        s.preview.slots.find((sl) => sl.enabled)?.id ?? s.preview.slots[0]?.id ?? null;
      const nextHosts = fallbackHost !== null ? [fallbackHost] : [];
      return saveAndReturn(s, {
        ...s.preview,
        hostModeEnabled: nextHosts.length > 0,
        hostSlotIds: nextHosts,
        hostSlotId: nextHosts[0] ?? null,
      });
    }),

  setHostSlot: (slotId) =>
    set((s) => {
      const exists = s.preview.slots.some((sl) => sl.id === slotId);
      if (!exists) return {};
      const maxHosts = getMaxHosts(s.preview);
      const curHosts = getActiveHostIds(s.preview);
      const isAlreadyHost = curHosts.includes(slotId);

      let nextHosts: number[];
      if (isAlreadyHost) {
        nextHosts = curHosts.filter((id) => id !== slotId);
      } else {
        if (curHosts.length >= maxHosts) return {};
        nextHosts = [...curHosts, slotId];
      }

      const nextSlots = s.preview.slots.map((sl) =>
        sl.id === slotId
          ? { ...sl, sourceTag: (isAlreadyHost ? 'guest' : 'host') as SourceTag }
          : sl,
      );

      return saveAndReturn(s, {
        ...s.preview,
        slots: nextSlots,
        hostModeEnabled: nextHosts.length > 0,
        hostSlotIds: nextHosts,
        hostSlotId: nextHosts[0] ?? null,
      });
    }),

  setMaxHosts: (count) =>
    set((s) => {
      if (!isActionAllowedUnderOnAirLock(s.onAirLocked, 'setMaxHosts')) {
        return { lastLockWarning: getOnAirLockBlockedReason('setMaxHosts') };
      }
      const nextMax = Math.max(1, Math.min(4, Math.round(count)));
      const curHosts = getActiveHostIds(s.preview);
      const trimmedHosts = curHosts.slice(0, nextMax);
      const dropped = new Set(curHosts.slice(nextMax));
      const nextSlots = dropped.size
        ? s.preview.slots.map((sl) =>
            dropped.has(sl.id) ? { ...sl, sourceTag: 'guest' as SourceTag } : sl,
          )
        : s.preview.slots;
      return saveAndReturn(s, {
        ...s.preview,
        slots: nextSlots,
        maxHosts: nextMax,
        hostSlotIds: trimmedHosts,
        hostSlotId: trimmedHosts[0] ?? null,
        hostModeEnabled: trimmedHosts.length > 0,
      });
    }),

  setSlotTag: (slotId, tag) =>
    set((s) => {
      const target = s.preview.slots.find((sl) => sl.id === slotId);
      if (!target) return {};
      const maxHosts = getMaxHosts(s.preview);
      const curHosts = getActiveHostIds(s.preview);
      const isAlreadyHost = curHosts.includes(slotId);
      const prevTag = resolveSlotTag(target, curHosts);

      let nextHosts = curHosts;
      if (tag === 'host') {
        if (!isAlreadyHost) {
          if (curHosts.length >= maxHosts) return {};
          nextHosts = [...curHosts, slotId];
        }
      } else if (isAlreadyHost) {
        nextHosts = curHosts.filter((id) => id !== slotId);
      }

      const nextSlots = s.preview.slots.map((sl) => {
        if (sl.id !== slotId) return sl;
        // Phase 2 smart defaults:
        // - Graphics always defaults to contain (zero crop) and mute (zero accidental audio).
        // - Leaving Graphics restores cover and AFV when previously muted/contained by Graphics defaults.
        if (tag === 'graphics') {
          return {
            ...sl,
            sourceTag: tag,
            fitMode: 'contain' as const,
            audioMode: 'mute' as const,
          };
        }
        return {
          ...sl,
          sourceTag: tag,
          ...(prevTag === 'graphics' && sl.fitMode === 'contain' ? { fitMode: 'cover' as const } : {}),
          ...(prevTag === 'graphics' && sl.audioMode === 'mute' ? { audioMode: 'afv' as const } : {}),
        };
      });

      return saveAndReturn(s, {
        ...s.preview,
        slots: nextSlots,
        hostSlotIds: nextHosts,
        hostSlotId: nextHosts[0] ?? null,
        hostModeEnabled: nextHosts.length > 0,
      });
    }),

  setVoiceOver: (patch) =>
    set((s) =>
      saveAndReturn(s, {
        ...s.preview,
        ...(patch.voiceOver !== undefined ? { voiceOver: patch.voiceOver } : {}),
        ...(patch.voiceOverDuckLevel !== undefined
          ? { voiceOverDuckLevel: Math.max(0, Math.min(80, Math.round(patch.voiceOverDuckLevel))) }
          : {}),
      }),
    ),

  savePreset: (name) =>
    set((s) => {
      const trimmed = name.trim();
      if (!trimmed) return {};
      const activeCount = s.preview.slots.filter((sl) => sl.enabled).length;
      const preset: ScenePreset = {
        id: `preset-${Date.now()}`,
        name: trimmed,
        description: `${activeCount} · ${s.preview.layout}`,
        snapshot: deepClone(s.preview),
        locked: false,
        hostAware: true,
      };
      const presets = [...s.presets, preset];
      persistState({
        program: s.program,
        preview: s.preview,
        presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      });
      sendCompactStateToBridge(s.preview, presets, s.isDirty, s.directMode);
      return { presets };
    }),

  updatePreset: (presetId) =>
    set((s) => {
      const target = s.presets.find((p) => p.id === presetId);
      if (!target || target.locked) return {};
      const activeCount = s.preview.slots.filter((sl) => sl.enabled).length;
      const presets = s.presets.map((p) =>
        p.id === presetId
          ? {
              ...p,
              description: `${activeCount} · ${s.preview.layout}`,
              snapshot: deepClone(s.preview),
            }
          : p,
      );
      persistState({
        program: s.program,
        preview: s.preview,
        presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      });
      sendCompactStateToBridge(s.preview, presets, s.isDirty, s.directMode);
      return { presets };
    }),

  renamePreset: (presetId, name) =>
    set((s) => {
      const trimmed = name.trim();
      if (!trimmed) return {};
      const presets = s.presets.map((p) =>
        p.id === presetId ? { ...p, name: trimmed } : p,
      );
      persistState({
        program: s.program,
        preview: s.preview,
        presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      });
      sendCompactStateToBridge(s.preview, presets, s.isDirty, s.directMode);
      return { presets };
    }),

  duplicatePreset: (presetId) =>
    set((s) => {
      const idx = s.presets.findIndex((p) => p.id === presetId);
      if (idx === -1) return {};
      const source = s.presets[idx];
      const copy: ScenePreset = {
        id: `preset-${Date.now()}`,
        name: `${source.name} 2`,
        description: source.description,
        snapshot: deepClone(source.snapshot),
        locked: false,
        hostAware: source.hostAware ?? true,
      };
      const presets = [...s.presets];
      presets.splice(idx + 1, 0, copy);
      persistState({
        program: s.program,
        preview: s.preview,
        presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      });
      sendCompactStateToBridge(s.preview, presets, s.isDirty, s.directMode);
      return { presets };
    }),

  movePreset: (presetId, direction) =>
    set((s) => {
      const idx = s.presets.findIndex((p) => p.id === presetId);
      if (idx === -1) return {};
      const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
      if (targetIdx < 0 || targetIdx >= s.presets.length) return {};
      const presets = [...s.presets];
      const [moved] = presets.splice(idx, 1);
      presets.splice(targetIdx, 0, moved);
      persistState({
        program: s.program,
        preview: s.preview,
        presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      });
      sendCompactStateToBridge(s.preview, presets, s.isDirty, s.directMode);
      return { presets };
    }),

  togglePresetLock: (presetId) =>
    set((s) => {
      const presets = s.presets.map((p) =>
        p.id === presetId ? { ...p, locked: !p.locked } : p,
      );
      persistState({
        program: s.program,
        preview: s.preview,
        presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      });
      return { presets };
    }),

  loadPreset: (presetId) =>
    set((s) => {
      const found = s.presets.find((p) => p.id === presetId);
      if (!found) return {};
      return saveAndReturn(s, applyPresetToSnapshot(s.preview, found));
    }),

  deletePreset: (presetId) =>
    set((s) => {
      if (!isActionAllowedUnderOnAirLock(s.onAirLocked, 'deletePreset')) {
        return { lastLockWarning: getOnAirLockBlockedReason('deletePreset') };
      }
      const target = s.presets.find((p) => p.id === presetId);
      if (!target || target.locked || s.presets.length <= 1) return {};
      const presets = s.presets.filter((p) => p.id !== presetId);
      persistState({
        program: s.program,
        preview: s.preview,
        presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      });
      sendCompactStateToBridge(s.preview, presets, s.isDirty, s.directMode);
      return { presets };
    }),

  updateOutput: (patch) =>
    set((s) => {
      if (!isActionAllowedUnderOnAirLock(s.onAirLocked, 'updateOutput')) {
        return { lastLockWarning: getOnAirLockBlockedReason('updateOutput') };
      }
      const output = { ...s.output, ...patch };
      persistState({
        program: s.program,
        preview: s.preview,
        presets: s.presets,
        output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero: s.autoHero,
      });
      return { output };
    }),

  importSnapshotJson: (json) => {
    const cur = get();
    if (!isActionAllowedUnderOnAirLock(cur.onAirLocked, 'importSnapshot')) {
      set({ lastLockWarning: getOnAirLockBlockedReason('importSnapshot') });
      return false;
    }
    try {
      const parsed = JSON.parse(json);
      const snap: SceneSnapshot = parsed.program ?? parsed;
      if (!snap || !Array.isArray(snap.slots) || !snap.geometry || !snap.nameplate) {
        return false;
      }
      const s = get();
      set(saveAndReturn(s, deepClone(snap)));
      return true;
    } catch {
      return false;
    }
  },

  setOnAirLocked: (locked) => set({ onAirLocked: locked, lastLockWarning: null }),
  toggleOnAirLocked: () =>
    set((s) => ({ onAirLocked: !s.onAirLocked, lastLockWarning: null })),
  clearLockWarning: () => set({ lastLockWarning: null }),
  setProjectName: (name) => set({ projectName: name.trim() || 'Untitled Show' }),

  exportProjectJson: (name) => {
    const s = get();
    const projectName = (name ?? s.projectName).trim() || 'Untitled Show';
    const raw = serializeProjectFile(projectName, {
      program: s.program,
      preview: s.preview,
      presets: s.presets,
      customLayouts: s.customLayouts,
      nameplatePresets: s.nameplatePresets,
      voicePresets: s.voicePresets,
      rundown: s.rundown,
      output: s.output,
      transitionStyle: s.transitionStyle,
      directMode: s.directMode,
      autoHero: s.autoHero,
    });
    recordRecentProject({ name: projectName, savedAt: new Date().toISOString() });
    return raw;
  },

  importProjectJson: (rawJson, filePath) => {
    const cur = get();
    const blockCheck: StudioActionKind = 'importProject';
    if (!isActionAllowedUnderOnAirLock(cur.onAirLocked, blockCheck)) {
      const msg = getOnAirLockBlockedReason(blockCheck);
      set({ lastLockWarning: msg });
      return { ok: false, error: msg };
    }
    const parsed = parseProjectFile(rawJson);
    if ('error' in parsed) {
      return { ok: false, error: parsed.error };
    }
    const { project } = parsed;
    const { data } = project;
    persistState({
      program: data.program,
      preview: data.preview,
      presets: data.presets,
      output: data.output,
      transitionStyle: data.transitionStyle,
      directMode: data.directMode,
      autoHero: data.autoHero,
    });
    persistCustomLayouts(data.customLayouts);
    persistNameplatePresets(data.nameplatePresets);
    persistVoicePresets(data.voicePresets);
    persistRundown(data.rundown);
    recordRecentProject({
      name: project.projectName,
      path: filePath,
      savedAt: project.savedAt,
    });
    set({
      projectName: project.projectName,
      program: data.program,
      preview: data.preview,
      presets: data.presets,
      customLayouts: data.customLayouts,
      nameplatePresets: data.nameplatePresets,
      voicePresets: data.voicePresets,
      rundown: data.rundown,
      output: data.output,
      transitionStyle: data.transitionStyle,
      directMode: data.directMode,
      autoHero: data.autoHero,
      isDirty: !snapshotsEqual(data.preview, data.program),
      activeRundownIndex: null,
      past: [],
      future: [],
      lastLockWarning: null,
    });
    broadcastProgram(data.program, data.transitionStyle, get().namesTriggerId);
    return { ok: true, projectName: project.projectName };
  },

  syncFromExternal: (program, transitionStyle) =>
    set({
      program,
      preview: program,
      transitionStyle,
      isDirty: false,
    }),

  connectBridge: () => {
    const { output } = get();
    const handleRemoteAction = (ev: BridgeRemoteAction) => {
      const store = get();
      if (ev.action === 'take') {
        store.take();
      } else if (ev.action === 'names_trigger') {
        store.triggerNames();
      } else if (ev.action === 'preset' && typeof ev.index === 'number') {
        const preset = store.presets[ev.index - 1];
        if (preset) {
          store.loadPreset(preset.id);
          if (ev.autoTake && !store.directMode) {
            get().take();
          }
        }
      } else if (ev.action === 'hero' && typeof ev.slotId === 'number') {
        const exists = store.preview.slots.find((sl) => sl.id === ev.slotId);
        if (exists) {
          if (!exists.enabled) store.toggleSlotEnabled(exists.id);
          get().setHeroSlot(exists.id);
        }
      } else if (ev.action === 'toggle_slot' && typeof ev.slotId === 'number') {
        const exists = store.preview.slots.find((sl) => sl.id === ev.slotId);
        if (exists) store.toggleSlotEnabled(exists.id);
      } else if (ev.action === 'audio' && typeof ev.slotId === 'number') {
        const exists = store.preview.slots.find((sl) => sl.id === ev.slotId);
        if (exists) {
          if (ev.mode) {
            store.updateSlot(exists.id, { audioMode: ev.mode });
          } else {
            store.cycleAudioMode(exists.id);
          }
        }
      } else if (ev.action === 'auto_hero_lock') {
        if (typeof ev.locked === 'boolean') {
          store.updateAutoHero({ locked: ev.locked });
        } else {
          store.toggleAutoHeroLock();
        }
      }
    };

    bridgeClient.configure({
      onStatus: (bridgeStatus, error) => {
        set({ bridgeStatus, bridgeError: error ?? null });
        if (bridgeStatus === 'connected') {
          const cur = get();
          sendCompactStateToBridge(cur.preview, cur.presets, cur.isDirty, cur.directMode);
        }
      },
      onCasparStatus: (ev) =>
        set({
          casparConnected: ev.casparConnected,
          casparEndpoint: `${ev.casparHost}:${ev.casparPort}`,
          bridgeError: ev.lastError,
        }),
      onSources: (discoveredSources) => set({ discoveredSources }),
      onRemoteAction: handleRemoteAction,
      onAudioLevels: (levels) => get().setAudioLevels(levels),
      onAudioSourceLevels: (levels) => {
        useTelemetryStore.getState().setAudioSourceLevels(levels);
        set({ audioSourceLevels: useTelemetryStore.getState().audioSourceLevels });
      },
      onProxyFrame: (slotId, dataUrl) => get().setProxyFrame(slotId, dataUrl),
      onProxyClear: (slotId) => get().clearProxyFrame(slotId),
      onSignalStatus: (slotId, status) => {
        const s = get();
        const exists = s.preview.slots.find((sl) => sl.id === slotId);
        if (!exists || exists.signalStatus === status) return;
        s.updateSlot(slotId, { signalStatus: status });
      },
      onLog: (entry) =>
        set((s) => ({
          bridgeLogs: [
            { ...entry, id: Date.now() + Math.random() },
            ...s.bridgeLogs,
          ].slice(0, 80),
        })),
    });
    const desktopBridge =
      typeof window !== 'undefined'
        ? (window as unknown as { spliterDesktop?: { bridgeUrl?: string } }).spliterDesktop
            ?.bridgeUrl
        : undefined;
    const effectiveBridgeUrl =
      output.bridgeUrl && output.bridgeUrl.trim()
        ? output.bridgeUrl
        : desktopBridge || 'ws://127.0.0.1:8080';
    bridgeClient.connect(effectiveBridgeUrl, output.bridgeToken);
  },

  disconnectBridge: () => bridgeClient.disconnect(),

  pushProgramToBridge: (playNewSources) => {
    const s = get();
    if (s.bridgeStatus !== 'connected') return false;
    const payload = buildBridgePayload(s.program, s.output);
    return bridgeClient.send({
      ...payload,
      playNewSources: playNewSources ?? s.autoPlaySources,
    });
  },

  scanBridgeSources: () => bridgeClient.requestSources(),

  clearCasparChannel: () => {
    const s = get();
    if (!isActionAllowedUnderOnAirLock(s.onAirLocked, 'clearChannel')) {
      set({ lastLockWarning: getOnAirLockBlockedReason('clearChannel') });
      return false;
    }
    return bridgeClient.clearChannel(s.output.casparChannel);
  },

  setAutoPushOnTake: (autoPushOnTake) => set({ autoPushOnTake }),

  setAutoPlaySources: (autoPlaySources) => set({ autoPlaySources }),

  clearBridgeLogs: () => set({ bridgeLogs: [] }),

  triggerNames: () => {
    const s = get();
    const nextTriggerId = s.namesTriggerId + 1;
    broadcastProgram(s.program, s.transitionStyle, nextTriggerId);
    if (s.bridgeStatus === 'connected' && s.casparConnected) {
      const payload = buildBridgePayload(s.program, s.output);
      bridgeClient.send({ ...payload, playNewSources: false, triggerId: nextTriggerId });
    }
    set({ namesTriggerId: nextTriggerId });
  },

  updateAutoHero: (patch) =>
    set((s) => {
      const autoHero = { ...s.autoHero, ...patch };
      persistState({
        program: s.program,
        preview: s.preview,
        presets: s.presets,
        output: s.output,
        transitionStyle: s.transitionStyle,
        directMode: s.directMode,
        autoHero,
      });
      return {
        autoHero,
        ...(patch.enabled === false || patch.locked === true
          ? { autoHeroCandidateId: null, autoHeroProgress: 0 }
          : {}),
      };
    }),

  toggleAutoHeroLock: () => {
    const s = get();
    s.updateAutoHero({ locked: !s.autoHero.locked });
  },

  setAudioLevels: (levels) => {
    useTelemetryStore.getState().setAudioLevels(levels);
    set({ audioLevels: useTelemetryStore.getState().audioLevels });
  },

  saveVoicePreset: (preset) =>
    set((s) => {
      const cleanName = preset.name.trim();
      if (!cleanName) return {};
      const nextItem: VoiceStatementPreset = {
        id: `voice-${Date.now().toString(36)}`,
        name: cleanName,
        role: preset.role.trim(),
        audioOnlySource: preset.audioOnlySource.trim(),
        displayMode: preset.displayMode ?? 'voice-statement',
        autoOutSeconds: preset.autoOutSeconds,
        builtIn: false,
      };
      const nextList = [...s.voicePresets, nextItem];
      persistVoicePresets(nextList);
      return { voicePresets: nextList };
    }),

  deleteVoicePreset: (id) =>
    set((s) => {
      if (!isActionAllowedUnderOnAirLock(s.onAirLocked, 'deleteVoicePreset')) {
        return { lastLockWarning: getOnAirLockBlockedReason('deleteVoicePreset') };
      }
      const nextList = s.voicePresets.filter((p) => p.id !== id || p.builtIn);
      persistVoicePresets(nextList);
      return { voicePresets: nextList };
    }),

  applyVoicePresetToSlot: (presetId, slotId) =>
    set((s) => {
      const found = s.voicePresets.find((p) => p.id === presetId);
      if (!found) return {};
      const nextPreview: SceneSnapshot = {
        ...s.preview,
        slots: s.preview.slots.map((sl) =>
          sl.id === slotId
            ? {
                ...sl,
                name: found.name,
                role: found.role,
                audioOnlySource: found.audioOnlySource,
                displayMode: found.displayMode ?? 'voice-statement',
                showLowerThird: true,
                ...(typeof found.autoOutSeconds === 'number'
                  ? { autoOutSeconds: found.autoOutSeconds }
                  : {}),
              }
            : sl,
        ),
      };
      return saveAndReturn(s, nextPreview);
    }),

  addRundownItem: (title, presetId = null, note) =>
    set((s) => {
      const cleanTitle = title.trim();
      if (!cleanTitle) return {};
      const matchedPreset = presetId ? s.presets.find((p) => p.id === presetId) : null;
      const snapshot = matchedPreset
        ? applyPresetToSnapshot(s.preview, matchedPreset)
        : deepClone(s.preview);
      const item: RundownItem = {
        id: `cue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
        title: cleanTitle,
        presetId: matchedPreset?.id ?? null,
        snapshot,
        note: note?.trim() || undefined,
      };
      const nextList = [...s.rundown, item];
      persistRundown(nextList);
      return { rundown: nextList };
    }),

  importRundownCues: (cues) => {
    if (!Array.isArray(cues) || cues.length === 0) return 0;
    let added = 0;
    set((s) => {
      const nextItems: RundownItem[] = [];
      cues.slice(0, 200).forEach((cue, idx) => {
        const cleanTitle = (cue.title ?? '').trim();
        if (!cleanTitle) return;
        const matchedPreset = cue.presetId
          ? s.presets.find((p) => p.id === cue.presetId || p.name === cue.presetId)
          : null;
        const baseSnap = matchedPreset
          ? applyPresetToSnapshot(s.preview, matchedPreset)
          : deepClone(s.preview);
        const targetSlotIdx = baseSnap.slots.findIndex((sl) => sl.enabled);
        const patchIdx = targetSlotIdx >= 0 ? targetSlotIdx : 0;
        const patchedSlots = baseSnap.slots.map((sl, slIdx) => {
          if (slIdx !== patchIdx) return sl;
          return {
            ...sl,
            ...(cue.name ? { name: cue.name } : {}),
            ...(cue.role ? { role: cue.role } : {}),
            ...(cue.location ? { locationText: cue.location, showLocation: true } : {}),
            ...(cue.displayMode ? { displayMode: cue.displayMode } : {}),
            ...(typeof cue.autoOutSeconds === 'number'
              ? { autoOutSeconds: cue.autoOutSeconds }
              : {}),
          };
        });
        nextItems.push({
          id: `cue-imp-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 5)}`,
          title: cleanTitle,
          presetId: matchedPreset?.id ?? null,
          snapshot: { ...baseSnap, slots: patchedSlots },
          note: cue.note?.trim() || undefined,
        });
        added += 1;
      });
      if (nextItems.length === 0) return {};
      const nextList = [...s.rundown, ...nextItems];
      persistRundown(nextList);
      return { rundown: nextList };
    });
    return added;
  },

  updateRundownItem: (id, patch) =>
    set((s) => {
      const nextList = s.rundown.map((item) =>
        item.id === id
          ? {
              ...item,
              ...(patch.title !== undefined ? { title: patch.title.trim() || item.title } : {}),
              ...(patch.note !== undefined ? { note: patch.note } : {}),
            }
          : item,
      );
      persistRundown(nextList);
      return { rundown: nextList };
    }),

  removeRundownItem: (id) =>
    set((s) => {
      const idx = s.rundown.findIndex((item) => item.id === id);
      if (idx < 0) return {};
      const nextList = s.rundown.filter((item) => item.id !== id);
      persistRundown(nextList);
      let nextActive = s.activeRundownIndex;
      if (nextList.length === 0) nextActive = null;
      else if (nextActive !== null) {
        if (nextActive === idx) nextActive = Math.min(idx, nextList.length - 1);
        else if (nextActive > idx) nextActive -= 1;
      }
      return { rundown: nextList, activeRundownIndex: nextActive };
    }),

  moveRundownItem: (id, direction) =>
    set((s) => {
      const idx = s.rundown.findIndex((item) => item.id === id);
      if (idx < 0) return {};
      const target = direction === 'up' ? idx - 1 : idx + 1;
      if (target < 0 || target >= s.rundown.length) return {};
      const nextList = [...s.rundown];
      const [moved] = nextList.splice(idx, 1);
      nextList.splice(target, 0, moved);
      persistRundown(nextList);
      let nextActive = s.activeRundownIndex;
      if (nextActive === idx) nextActive = target;
      else if (nextActive === target) nextActive = idx;
      return { rundown: nextList, activeRundownIndex: nextActive };
    }),

  loadRundownItem: (index) =>
    set((s) => {
      const item = s.rundown[index];
      if (!item) return {};
      return {
        ...saveAndReturn(s, deepClone(item.snapshot), false, false, true),
        activeRundownIndex: index,
      };
    }),

  loadNextRundownItem: () => {
    const s = get();
    const nextIdx = getNextRundownIndex(s.activeRundownIndex, s.rundown.length, false);
    if (nextIdx === null) return null;
    const item = s.rundown[nextIdx];
    if (!item) return null;
    set({
      ...saveAndReturn(s, deepClone(item.snapshot), false, false, true),
      activeRundownIndex: nextIdx,
    });
    return item;
  },

  claimControlLeadership: () => {
    getLeaderPublisher()?.claimLeadership(true);
    set({ isLeaderActive: true });
  },

  setSlotTestLevel: (slotId, level) => {
    useTelemetryStore.getState().setSlotTestLevel(slotId, level);
    set({ audioLevels: useTelemetryStore.getState().audioLevels });
  },

  setAudioSourceTestLevel: (sourceName, level) => {
    useTelemetryStore.getState().setAudioSourceTestLevel(sourceName, level);
    set({ audioSourceLevels: useTelemetryStore.getState().audioSourceLevels });
  },

  setAutoHeroTelemetry: (autoHeroCandidateId, autoHeroProgress) => {
    useTelemetryStore.getState().setAutoHeroTelemetry(autoHeroCandidateId, autoHeroProgress);
    set((s) =>
      s.autoHeroCandidateId === autoHeroCandidateId && s.autoHeroProgress === autoHeroProgress
        ? s
        : { autoHeroCandidateId, autoHeroProgress },
    );
  },

  promoteAutoHero: (slotId) => {
    const s = get();
    if (!s.autoHero.enabled || s.autoHero.locked) return;
    const exists = s.preview.slots.find((sl) => sl.id === slotId && sl.enabled);
    if (!exists) return;
    set(saveAndReturn(s, { ...s.preview, heroSlotId: slotId }, s.autoHero.autoTake));
  },

  setUseProxyFeeds: (useProxyFeeds) => set({ useProxyFeeds }),

  setProxyFrame: (slotId, dataUrl) => {
    const tStore = useTelemetryStore.getState();
    tStore.setProxyFrame(slotId, dataUrl);
    const after = useTelemetryStore.getState();
    getLeaderPublisher()?.publishProxyFrame(slotId, after.proxyFrames[slotId] ?? null);
    set({
      proxyFrames: after.proxyFrames,
      frozenSlots: after.frozenSlots,
      staleSlots: after.staleSlots,
    });
  },

  clearProxyFrame: (slotId) => {
    useTelemetryStore.getState().clearProxyFrame(slotId);
    const after = useTelemetryStore.getState();
    getLeaderPublisher()?.publishProxyFrame(slotId, null);
    set({
      proxyFrames: after.proxyFrames,
      frozenSlots: after.frozenSlots,
      staleSlots: after.staleSlots,
    });
  },

  clearAllProxies: () => {
    useTelemetryStore.getState().clearAllProxies();
    getLeaderPublisher()?.publishClearAllProxyFrames();
    set({ proxyFrames: {}, frozenSlots: {}, staleSlots: {} });
  },

  runSignalWatchdog: () => {
    const changed = useTelemetryStore.getState().runSignalWatchdog();
    if (!changed) return;
    const after = useTelemetryStore.getState();
    set({
      frozenSlots: after.frozenSlots,
      staleSlots: after.staleSlots,
      audioLevels: after.audioLevels,
      audioSourceLevels: after.audioSourceLevels,
    });
  },
}));

// Attach Control Leader sync publisher only in the main studio window (never in output follower windows)
if (typeof window !== 'undefined' && !isOutputWindow()) {
  const pub = getLeaderPublisher();
  if (pub) {
    pub.attach(
      {
        getSnapshot: () => {
          const s = useStudioStore.getState();
          return {
            program: s.program,
            preview: s.preview,
            transitionStyle: s.transitionStyle,
            namesTriggerId: s.namesTriggerId,
            runtime: {
              showGuides: s.showGuides,
              selectedSlotId: s.selectedSlotId,
              useProxyFeeds: s.useProxyFeeds,
              frozenSlots: s.frozenSlots,
              staleSlots: s.staleSlots,
              audioLevels: s.audioLevels,
              audioSourceLevels: s.audioSourceLevels,
            },
            proxyFrames: s.proxyFrames,
          };
        },
      },
      {
        onHello: (sourceId, payload) => {
          useWindowManagerStore
            .getState()
            .registerHello(sourceId, payload.target, payload.mode, payload.title);
        },
        onBye: (sourceId) => {
          useWindowManagerStore.getState().registerBye(sourceId);
        },
        onActivity: (sourceId) => {
          useWindowManagerStore.getState().recordActivity(sourceId);
        },
        onPrune: () => {
          useWindowManagerStore.getState().prune();
        },
        onLeaderStatus: (isLeader, activeLeaderSourceId) => {
          useStudioStore.setState({
            isLeaderActive: isLeader,
            activeLeaderSourceId,
          });
        },
      },
    );

    // Zero-config built-in same-origin /sync WebSocket relay (works across iframes, tabs, browsers, and LAN)
    const builtInSyncUrl = getSameOriginSyncWsUrl();
    if (builtInSyncUrl) {
      pub.setWebSocketBridge(builtInSyncUrl, (status) => {
        useWindowManagerStore.getState().setWsRelayStatus(status);
      });
    }

    useStudioStore.subscribe((state, prev) => {
      if (state.preview !== prev.preview) {
        pub.publishPreview(state.preview);
      }

      const discreteRuntimeChanged =
        state.showGuides !== prev.showGuides ||
        state.selectedSlotId !== prev.selectedSlotId ||
        state.useProxyFeeds !== prev.useProxyFeeds ||
        state.frozenSlots !== prev.frozenSlots ||
        state.staleSlots !== prev.staleSlots;
      const audioChanged =
        state.audioLevels !== prev.audioLevels ||
        state.audioSourceLevels !== prev.audioSourceLevels;

      if (discreteRuntimeChanged || audioChanged) {
        pub.publishRuntime(
          {
            showGuides: state.showGuides,
            selectedSlotId: state.selectedSlotId,
            useProxyFeeds: state.useProxyFeeds,
            frozenSlots: state.frozenSlots,
            staleSlots: state.staleSlots,
            audioLevels: state.audioLevels,
            audioSourceLevels: state.audioSourceLevels,
          },
          discreteRuntimeChanged,
        );
      }
    });
  }
}
