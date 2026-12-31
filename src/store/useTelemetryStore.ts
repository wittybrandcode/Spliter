import { create } from 'zustand';

export const FREEZE_THRESHOLD_MS = 3000;
export const STALE_FRAME_MS = 3500;
export const AUDIO_STALE_MS = 2500;

interface FrameTrackerEntry {
  sig: string;
  since: number;
  lastReceivedAt: number;
}

const frameTracker: Record<number, FrameTrackerEntry> = {};
const audioUpdatedAt: Record<number, number> = {};
const audioSourceUpdatedAt: Record<string, number> = {};

function frameSignature(dataUrl: string): string {
  const len = dataUrl.length;
  if (len <= 120) return `${len}:${dataUrl}`;
  return `${len}:${dataUrl.slice(32, 72)}:${dataUrl.slice(Math.floor(len / 2), Math.floor(len / 2) + 40)}:${dataUrl.slice(len - 40)}`;
}

export interface TelemetryStore {
  proxyFrames: Record<number, string>;
  audioLevels: Record<number, number>;
  audioSourceLevels: Record<string, number>;
  frozenSlots: Record<number, boolean>;
  staleSlots: Record<number, boolean>;
  autoHeroCandidateId: number | null;
  autoHeroProgress: number;

  setProxyFrame: (slotId: number, dataUrl: string) => void;
  clearProxyFrame: (slotId: number) => void;
  clearAllProxies: () => void;
  setAudioLevels: (levels: Record<number, number>) => void;
  setSlotTestLevel: (slotId: number, level: number) => void;
  setAudioSourceLevels: (levels: Record<string, number>) => void;
  setAudioSourceTestLevel: (sourceName: string, level: number) => void;
  setAutoHeroTelemetry: (candidateId: number | null, progress: number) => void;
  runSignalWatchdog: (now?: number) => boolean;
}

export const useTelemetryStore = create<TelemetryStore>((set) => ({
  proxyFrames: {},
  audioLevels: {},
  audioSourceLevels: {},
  frozenSlots: {},
  staleSlots: {},
  autoHeroCandidateId: null,
  autoHeroProgress: 0,

  setProxyFrame: (slotId, dataUrl) =>
    set((s) => {
      const now = Date.now();
      const sig = frameSignature(dataUrl);
      const prev = frameTracker[slotId];
      let isFrozen = Boolean(s.frozenSlots[slotId]);
      if (!prev || prev.sig !== sig) {
        frameTracker[slotId] = { sig, since: now, lastReceivedAt: now };
        isFrozen = false;
      } else {
        prev.lastReceivedAt = now;
        if (now - prev.since >= FREEZE_THRESHOLD_MS) {
          isFrozen = true;
        }
      }

      const nextFrozen =
        Boolean(s.frozenSlots[slotId]) === isFrozen
          ? s.frozenSlots
          : { ...s.frozenSlots, [slotId]: isFrozen };

      const nextStale = s.staleSlots[slotId]
        ? (() => {
            const copy = { ...s.staleSlots };
            delete copy[slotId];
            return copy;
          })()
        : s.staleSlots;

      return {
        proxyFrames: { ...s.proxyFrames, [slotId]: dataUrl },
        frozenSlots: nextFrozen,
        staleSlots: nextStale,
      };
    }),

  clearProxyFrame: (slotId) =>
    set((s) => {
      delete frameTracker[slotId];
      if (!(slotId in s.proxyFrames) && !(slotId in s.frozenSlots) && !(slotId in s.staleSlots)) {
        return s;
      }
      const next = { ...s.proxyFrames };
      delete next[slotId];
      const nextFrozen = { ...s.frozenSlots };
      delete nextFrozen[slotId];
      const nextStale = { ...s.staleSlots };
      delete nextStale[slotId];
      return { proxyFrames: next, frozenSlots: nextFrozen, staleSlots: nextStale };
    }),

  clearAllProxies: () => {
    Object.keys(frameTracker).forEach((k) => delete frameTracker[Number(k)]);
    set({ proxyFrames: {}, frozenSlots: {}, staleSlots: {} });
  },

  setAudioLevels: (levels) => {
    const now = Date.now();
    Object.keys(levels).forEach((k) => {
      audioUpdatedAt[Number(k)] = now;
    });
    set({ audioLevels: levels });
  },

  setSlotTestLevel: (slotId, level) => {
    const clamped = Math.max(0, Math.min(100, Math.round(level)));
    if (clamped > 0) {
      // Keep manual test level alive for 30s unless cleared to 0
      audioUpdatedAt[slotId] = Date.now() + 27500;
    } else {
      delete audioUpdatedAt[slotId];
    }
    set((s) => ({
      audioLevels: {
        ...s.audioLevels,
        [slotId]: clamped,
      },
    }));
  },

  setAudioSourceLevels: (levels) => {
    const now = Date.now();
    const normalized: Record<string, number> = {};
    Object.entries(levels).forEach(([k, v]) => {
      const key = k.trim().toUpperCase();
      if (!key) return;
      normalized[key] = Math.max(0, Math.min(100, Math.round(v)));
      audioSourceUpdatedAt[key] = now;
    });
    set({ audioSourceLevels: normalized });
  },

  setAudioSourceTestLevel: (sourceName, level) => {
    const key = sourceName.trim().toUpperCase();
    if (!key) return;
    const clamped = Math.max(0, Math.min(100, Math.round(level)));
    if (clamped > 0) {
      audioSourceUpdatedAt[key] = Date.now() + 27500;
    } else {
      delete audioSourceUpdatedAt[key];
    }
    set((s) => ({
      audioSourceLevels: {
        ...s.audioSourceLevels,
        [key]: clamped,
      },
    }));
  },

  setAutoHeroTelemetry: (autoHeroCandidateId, autoHeroProgress) =>
    set((s) =>
      s.autoHeroCandidateId === autoHeroCandidateId && s.autoHeroProgress === autoHeroProgress
        ? s
        : { autoHeroCandidateId, autoHeroProgress },
    ),

  runSignalWatchdog: (now = Date.now()) => {
    let changed = false;
    set((s) => {
      let nextStale = s.staleSlots;
      let nextFrozen = s.frozenSlots;
      let nextAudio = s.audioLevels;

      // 1) Detect streams that stopped sending proxy frames entirely
      for (const [idStr, entry] of Object.entries(frameTracker)) {
        const id = Number(idStr);
        const isStale = now - entry.lastReceivedAt >= STALE_FRAME_MS;
        if (Boolean(s.staleSlots[id]) !== isStale) {
          if (nextStale === s.staleSlots) nextStale = { ...s.staleSlots };
          if (isStale) nextStale[id] = true;
          else delete nextStale[id];
          changed = true;
        }
        // Mirror stale into frozenSlots so any freeze badge consumer sees it cleanly
        if (isStale && !s.frozenSlots[id]) {
          if (nextFrozen === s.frozenSlots) nextFrozen = { ...s.frozenSlots };
          nextFrozen[id] = true;
          changed = true;
        }
      }

      // 2) Decay stale audio levels back to 0 so Auto-Hero cannot stick on dead telemetry
      for (const [idStr, level] of Object.entries(s.audioLevels)) {
        const id = Number(idStr);
        if (level <= 0) continue;
        const lastAt = audioUpdatedAt[id];
        if (lastAt !== undefined && now - lastAt >= AUDIO_STALE_MS) {
          if (nextAudio === s.audioLevels) nextAudio = { ...s.audioLevels };
          nextAudio[id] = 0;
          delete audioUpdatedAt[id];
          changed = true;
        }
      }

      let nextAudioSource = s.audioSourceLevels;
      for (const [key, level] of Object.entries(s.audioSourceLevels)) {
        if (level <= 0) continue;
        const lastAt = audioSourceUpdatedAt[key];
        if (lastAt !== undefined && now - lastAt >= AUDIO_STALE_MS) {
          if (nextAudioSource === s.audioSourceLevels) {
            nextAudioSource = { ...s.audioSourceLevels };
          }
          nextAudioSource[key] = 0;
          delete audioSourceUpdatedAt[key];
          changed = true;
        }
      }

      if (!changed) return s;
      return {
        staleSlots: nextStale,
        frozenSlots: nextFrozen,
        audioLevels: nextAudio,
        audioSourceLevels: nextAudioSource,
      };
    });
    return changed;
  },
}));
