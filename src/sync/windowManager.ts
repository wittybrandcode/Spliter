import { create } from 'zustand';
import {
  isOutputWindow,
  normalizeSyncWebSocketUrl,
  OutputMode,
  OutputTarget,
  TransportMode,
} from './protocol';
import { registerPopupWindow } from './transport';

export interface OutputWindowPreset {
  id: 'pgm-clean' | 'pgm-overlay' | 'pvw-monitor' | 'pvw-clean';
  target: OutputTarget;
  mode: OutputMode;
  titleAr: string;
  shortLabel: string;
  descriptionAr: string;
}

export const OUTPUT_WINDOW_PRESETS: OutputWindowPreset[] = [
  {
    id: 'pgm-clean',
    target: 'pgm',
    mode: 'clean',
    titleAr: 'بث نظيف (PGM Clean)',
    shortLabel: 'PGM CLEAN',
    descriptionAr: 'مخرج البث 16:9 بدون حدود أو أدوات',
  },
  {
    id: 'pgm-overlay',
    target: 'pgm',
    mode: 'overlay',
    titleAr: 'طبقة الأسماء الشفافة (Overlay)',
    shortLabel: 'PGM OVERLAY',
    descriptionAr: 'شريط Lower-Third بخلفية شفافة لـ Key/Fill',
  },
  {
    id: 'pvw-monitor',
    target: 'pvw',
    mode: 'monitor',
    titleAr: 'معاينة كاملة (PVW Monitor)',
    shortLabel: 'PVW MONITOR',
    descriptionAr: 'مطابقة للنافذة الداخلية مع أدلة الأمان والأرقام',
  },
  {
    id: 'pvw-clean',
    target: 'pvw',
    mode: 'clean',
    titleAr: 'معاينة نظيفة (PVW Clean)',
    shortLabel: 'PVW CLEAN',
    descriptionAr: 'معاينة 16:9 نظيفة بدون أي شارات',
  },
];

export interface TrackedOutputWindow {
  sourceId: string;
  target: OutputTarget;
  mode: OutputMode;
  title: string;
  lastSeenAt: number;
  status: 'online' | 'stale';
}

export interface DetectedScreenInfo {
  id: string;
  label: string;
  left: number;
  top: number;
  width: number;
  height: number;
  isPrimary: boolean;
}

export interface DisplayProfile {
  id: string;
  name: string;
  /** Maps OutputWindowPreset['id'] -> screen id */
  assignments: Partial<Record<OutputWindowPreset['id'], string>>;
  transportMode: TransportMode;
  createdAt: string;
}

const PROFILES_STORAGE_KEY = 'ndibox-display-profiles-v1';
export const WINDOW_STALE_MS = 4500;
export const WINDOW_PRUNE_MS = 15000;

export function buildOutputUrl(
  preset: Pick<OutputWindowPreset, 'target' | 'mode'>,
  options?: {
    origin?: string;
    pathname?: string;
    transportMode?: TransportMode;
    bridgeUrl?: string | null;
  },
): string {
  const origin =
    options?.origin ?? (typeof window !== 'undefined' ? window.location.origin : '');
  const pathname =
    options?.pathname ?? (typeof window !== 'undefined' ? window.location.pathname : '/');
  const params = new URLSearchParams();
  params.set('output', preset.target);
  params.set('mode', preset.mode);

  const normalizedWs = normalizeSyncWebSocketUrl(options?.bridgeUrl);
  if (options?.transportMode === 'ws' && normalizedWs) {
    params.set('transport', 'ws');
    params.set('bridge', normalizedWs);
  } else if (options?.transportMode === 'bc') {
    params.set('transport', 'bc');
  } else if (normalizedWs) {
    params.set('transport', 'auto');
    params.set('bridge', normalizedWs);
  }

  return `${origin}${pathname}?${params.toString()}`;
}

export function pruneStaleWindows(
  windows: TrackedOutputWindow[],
  now: number,
  staleMs: number = WINDOW_STALE_MS,
  pruneMs: number = WINDOW_PRUNE_MS,
): TrackedOutputWindow[] {
  const out: TrackedOutputWindow[] = [];
  for (const win of windows) {
    const age = Math.max(0, now - win.lastSeenAt);
    if (age >= pruneMs) continue;
    const status = age >= staleMs ? 'stale' : 'online';
    out.push(win.status === status ? win : { ...win, status });
  }
  return out;
}

function loadDisplayProfiles(): DisplayProfile[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(PROFILES_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (p): p is DisplayProfile =>
          Boolean(p && typeof p.id === 'string' && typeof p.name === 'string' && p.assignments),
      )
      .slice(0, 20)
      .map((p) => ({
        id: p.id.slice(0, 64),
        name: p.name.trim().slice(0, 64),
        assignments: typeof p.assignments === 'object' && p.assignments ? p.assignments : {},
        transportMode:
          p.transportMode === 'ws' || p.transportMode === 'bc' ? p.transportMode : 'auto',
        createdAt: typeof p.createdAt === 'string' ? p.createdAt : new Date().toISOString(),
      }));
  } catch {
    return [];
  }
}

function persistDisplayProfiles(profiles: DisplayProfile[]) {
  if (typeof window === 'undefined' || isOutputWindow()) return;
  try {
    localStorage.setItem(PROFILES_STORAGE_KEY, JSON.stringify(profiles.slice(0, 20)));
  } catch {
    // Ignore storage quota errors
  }
}

interface ScreenDetailsLike {
  screens?: Array<{
    label?: string;
    left?: number;
    top?: number;
    width?: number;
    height?: number;
    isPrimary?: boolean;
  }>;
}

interface WindowManagerState {
  windows: TrackedOutputWindow[];
  detectedScreens: DetectedScreenInfo[];
  screenApiStatus: 'idle' | 'supported' | 'unsupported' | 'denied';
  displayProfiles: DisplayProfile[];
  activeProfileId: string | null;
  draftAssignments: Partial<Record<OutputWindowPreset['id'], string>>;
  preferredTransport: TransportMode;
  networkRelayEnabled: boolean;
  wsRelayStatus: 'disconnected' | 'connecting' | 'connected' | 'error';

  registerHello: (
    sourceId: string,
    target: OutputTarget,
    mode: OutputMode,
    title?: string,
    now?: number,
  ) => void;
  registerBye: (sourceId: string) => void;
  recordActivity: (sourceId: string, now?: number) => void;
  prune: (now?: number) => void;

  setPreferredTransport: (mode: TransportMode) => void;
  setNetworkRelayEnabled: (enabled: boolean) => void;
  setWsRelayStatus: (status: 'disconnected' | 'connecting' | 'connected' | 'error') => void;
  setDraftAssignment: (presetId: OutputWindowPreset['id'], screenId: string) => void;

  detectScreens: () => Promise<DetectedScreenInfo[]>;
  saveDisplayProfile: (name: string) => DisplayProfile | null;
  applyDisplayProfile: (profileId: string) => void;
  deleteDisplayProfile: (profileId: string) => void;
  reset: () => void;
}

const initialProfiles = typeof window !== 'undefined' && !isOutputWindow() ? loadDisplayProfiles() : [];

export const useWindowManagerStore = create<WindowManagerState>((set, get) => ({
  windows: [],
  detectedScreens: [],
  screenApiStatus: 'idle',
  displayProfiles: initialProfiles,
  activeProfileId: null,
  draftAssignments: {},
  preferredTransport: 'auto',
  networkRelayEnabled: false,
  wsRelayStatus: 'disconnected',

  registerHello: (sourceId, target, mode, title, now = Date.now()) => {
    set((s) => {
      const existing = s.windows.find((w) => w.sourceId === sourceId);
      const nextWin: TrackedOutputWindow = {
        sourceId,
        target,
        mode,
        title: title || `${target.toUpperCase()} ${mode.toUpperCase()}`,
        lastSeenAt: now,
        status: 'online',
      };
      if (existing) {
        return {
          windows: s.windows.map((w) => (w.sourceId === sourceId ? nextWin : w)),
        };
      }
      return { windows: [...s.windows, nextWin] };
    });
  },

  registerBye: (sourceId) => {
    set((s) => ({
      windows: s.windows.filter((w) => w.sourceId !== sourceId),
    }));
  },

  recordActivity: (sourceId, now = Date.now()) => {
    set((s) => {
      const idx = s.windows.findIndex((w) => w.sourceId === sourceId);
      if (idx === -1) return s;
      const copy = s.windows.slice();
      copy[idx] = { ...copy[idx], lastSeenAt: now, status: 'online' };
      return { windows: copy };
    });
  },

  prune: (now = Date.now()) => {
    set((s) => {
      const next = pruneStaleWindows(s.windows, now);
      if (
        next.length === s.windows.length &&
        next.every((w, i) => w.status === s.windows[i].status)
      ) {
        return s;
      }
      return { windows: next };
    });
  },

  setPreferredTransport: (preferredTransport) => set({ preferredTransport }),
  setNetworkRelayEnabled: (networkRelayEnabled) => set({ networkRelayEnabled }),
  setWsRelayStatus: (wsRelayStatus) => set({ wsRelayStatus }),

  setDraftAssignment: (presetId, screenId) =>
    set((s) => ({
      draftAssignments: { ...s.draftAssignments, [presetId]: screenId },
    })),

  detectScreens: async () => {
    if (typeof window === 'undefined') return [];
    const w = window as unknown as {
      getScreenDetails?: () => Promise<ScreenDetailsLike>;
    };
    if (typeof w.getScreenDetails !== 'function') {
      const fallback: DetectedScreenInfo[] = [
        {
          id: 'screen-0',
          label: 'الشاشة الحالية (Primary)',
          left: window.screenX || 0,
          top: window.screenY || 0,
          width: window.screen?.width || 1920,
          height: window.screen?.height || 1080,
          isPrimary: true,
        },
      ];
      set({ detectedScreens: fallback, screenApiStatus: 'unsupported' });
      return fallback;
    }

    try {
      const details = await w.getScreenDetails();
      const rawScreens = Array.isArray(details?.screens) ? details.screens : [];
      const screens: DetectedScreenInfo[] = rawScreens.map((sc, idx) => ({
        id: `screen-${idx}`,
        label: sc.label?.trim() || (sc.isPrimary ? `الشاشة الرئيسية ${idx + 1}` : `شاشة ${idx + 1}`),
        left: typeof sc.left === 'number' ? sc.left : 0,
        top: typeof sc.top === 'number' ? sc.top : 0,
        width: typeof sc.width === 'number' ? sc.width : 1920,
        height: typeof sc.height === 'number' ? sc.height : 1080,
        isPrimary: Boolean(sc.isPrimary),
      }));
      set({ detectedScreens: screens, screenApiStatus: 'supported' });
      return screens;
    } catch {
      set({ screenApiStatus: 'denied' });
      return [];
    }
  },

  saveDisplayProfile: (name) => {
    const clean = name.trim().slice(0, 64);
    if (!clean) return null;
    const state = get();
    const profile: DisplayProfile = {
      id: `dp-${Date.now().toString(36)}`,
      name: clean,
      assignments: { ...state.draftAssignments },
      transportMode: state.preferredTransport,
      createdAt: new Date().toISOString(),
    };
    const next = [profile, ...state.displayProfiles].slice(0, 20);
    persistDisplayProfiles(next);
    set({ displayProfiles: next, activeProfileId: profile.id });
    return profile;
  },

  applyDisplayProfile: (profileId) => {
    const state = get();
    const found = state.displayProfiles.find((p) => p.id === profileId);
    if (!found) return;
    set({
      activeProfileId: found.id,
      draftAssignments: { ...found.assignments },
      preferredTransport: found.transportMode,
    });
  },

  deleteDisplayProfile: (profileId) => {
    set((s) => {
      const next = s.displayProfiles.filter((p) => p.id !== profileId);
      persistDisplayProfiles(next);
      return {
        displayProfiles: next,
        activeProfileId: s.activeProfileId === profileId ? null : s.activeProfileId,
      };
    });
  },

  reset: () =>
    set({
      windows: [],
      detectedScreens: [],
      screenApiStatus: 'idle',
      displayProfiles: [],
      activeProfileId: null,
      draftAssignments: {},
      preferredTransport: 'auto',
      networkRelayEnabled: false,
      wsRelayStatus: 'disconnected',
    }),
}));

export function launchOutputWindow(
  preset: OutputWindowPreset,
  options?: {
    transportMode?: TransportMode;
    bridgeUrl?: string | null;
    screen?: DetectedScreenInfo | null;
  },
): 'opened' | 'blocked' {
  if (typeof window === 'undefined') return 'blocked';
  const url = buildOutputUrl(preset, {
    transportMode: options?.transportMode,
    bridgeUrl: options?.bridgeUrl,
  });

  const features: string[] = ['popup=yes', 'noopener=no', 'noreferrer=no'];
  if (options?.screen) {
    features.push(
      `left=${Math.round(options.screen.left)}`,
      `top=${Math.round(options.screen.top)}`,
      `width=${Math.round(options.screen.width)}`,
      `height=${Math.round(options.screen.height)}`,
    );
  } else {
    features.push('width=1280', 'height=720');
  }

  try {
    const handle = window.open(url, `spliter-${preset.id}`, features.join(','));
    if (!handle) return 'blocked';
    registerPopupWindow(handle);
    handle.focus?.();
    return 'opened';
  } catch {
    return 'blocked';
  }
}
