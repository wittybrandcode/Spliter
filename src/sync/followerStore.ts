import { create } from 'zustand';
import { SceneSnapshot, TransitionStyle } from '../types';
import {
  computeConnectionState,
  DEFAULT_RUNTIME_SYNC,
  FollowerConnectionState,
  OutputChannelKind,
  PreviewUpdatePayload,
  ProgramTransitionPayload,
  ProxyFramePayload,
  RuntimeSyncPayload,
  shouldAcceptEnvelope,
  SyncEnvelope,
  SyncSnapshotPayload,
} from './protocol';

export interface OutputFollowerState {
  program: SceneSnapshot | null;
  preview: SceneSnapshot | null;
  transitionStyle: TransitionStyle;
  namesTriggerId: number;
  skipTransition: boolean;
  runtime: RuntimeSyncPayload;
  proxyFrames: Record<number, string>;
  connectionState: FollowerConnectionState;
  leaderSessionId: string | null;
  lastLeaderActivityAt: number | null;
  lastSnapshotAt: number | null;
  lastTransitionStartedAt: number | null;
  lastSeqByChannel: Partial<Record<OutputChannelKind, number>>;
  droppedOutOfOrderCount: number;

  applyEnvelope: (envelope: SyncEnvelope, selfSourceId: string, now?: number) => boolean;
  evaluateHealth: (now?: number) => void;
  patchSnapshotLocal: (
    target: 'pvw' | 'pgm',
    updater: (prev: SceneSnapshot) => SceneSnapshot,
  ) => void;
  bumpNamesTriggerLocal: () => void;
  setShowAllNamesLocal: (showAll: boolean) => void;
  reset: () => void;
}

const initialState = {
  program: null as SceneSnapshot | null,
  preview: null as SceneSnapshot | null,
  transitionStyle: 'smooth' as TransitionStyle,
  namesTriggerId: 1,
  skipTransition: true,
  runtime: DEFAULT_RUNTIME_SYNC,
  proxyFrames: {} as Record<number, string>,
  connectionState: 'connecting' as FollowerConnectionState,
  leaderSessionId: null as string | null,
  lastLeaderActivityAt: null as number | null,
  lastSnapshotAt: null as number | null,
  lastTransitionStartedAt: null as number | null,
  lastSeqByChannel: {} as Partial<Record<OutputChannelKind, number>>,
  droppedOutOfOrderCount: 0,
};

export const useOutputFollowerStore = create<OutputFollowerState>((set, get) => ({
  ...initialState,

  applyEnvelope: (envelope, selfSourceId, now = Date.now()) => {
    const state = get();
    const decision = shouldAcceptEnvelope(
      envelope,
      selfSourceId,
      state.leaderSessionId,
      state.lastSeqByChannel,
    );

    if (!decision.accept) {
      if (decision.reason === 'out-of-order') {
        set({ droppedOutOfOrderCount: state.droppedOutOfOrderCount + 1 });
      }
      return false;
    }

    const nextSeqMap: Partial<Record<OutputChannelKind, number>> = decision.resetSession
      ? { [envelope.channel]: envelope.seq }
      : { ...state.lastSeqByChannel, [envelope.channel]: envelope.seq };

    const nextSessionId = decision.resetSession
      ? envelope.sessionId
      : state.leaderSessionId ?? envelope.sessionId;

    switch (envelope.type) {
      case 'SYNC_SNAPSHOT': {
        const payload = envelope.payload as SyncSnapshotPayload;
        if (!payload || !payload.program || !payload.preview) return false;
        set({
          program: payload.program,
          preview: payload.preview,
          transitionStyle: payload.transitionStyle ?? state.transitionStyle,
          namesTriggerId:
            typeof payload.namesTriggerId === 'number'
              ? payload.namesTriggerId
              : state.namesTriggerId,
          // Always snap cleanly without replaying an old entrance animation on initial boot/reload
          skipTransition: true,
          runtime: payload.runtime ?? state.runtime,
          leaderSessionId: nextSessionId,
          lastLeaderActivityAt: now,
          lastSnapshotAt: now,
          lastSeqByChannel: nextSeqMap,
          connectionState: 'synced',
        });
        return true;
      }

      case 'PVW_UPDATE': {
        const payload = envelope.payload as PreviewUpdatePayload;
        if (!payload || !payload.preview) return false;
        const hasAny = Boolean(state.program || payload.preview);
        set({
          preview: payload.preview,
          skipTransition: false,
          leaderSessionId: nextSessionId,
          lastLeaderActivityAt: now,
          lastSeqByChannel: nextSeqMap,
          connectionState: computeConnectionState(now, now, hasAny),
        });
        return true;
      }

      case 'PGM_TRANSITION': {
        const payload = envelope.payload as ProgramTransitionPayload;
        if (!payload || !payload.program) return false;
        set({
          program: payload.program,
          transitionStyle: payload.transitionStyle ?? state.transitionStyle,
          namesTriggerId:
            typeof payload.namesTriggerId === 'number'
              ? payload.namesTriggerId
              : state.namesTriggerId,
          skipTransition: Boolean(payload.skipTransition),
          lastTransitionStartedAt: payload.transitionStartedAt ?? now,
          leaderSessionId: nextSessionId,
          lastLeaderActivityAt: now,
          lastSeqByChannel: nextSeqMap,
          connectionState: 'synced',
        });
        return true;
      }

      case 'RUNTIME_UPDATE': {
        const payload = envelope.payload as RuntimeSyncPayload;
        if (!payload) return false;
        set({
          runtime: {
            showGuides: Boolean(payload.showGuides),
            selectedSlotId:
              typeof payload.selectedSlotId === 'number' ? payload.selectedSlotId : null,
            useProxyFeeds: Boolean(payload.useProxyFeeds),
            frozenSlots: payload.frozenSlots ?? {},
            staleSlots: payload.staleSlots ?? {},
            audioLevels: payload.audioLevels ?? {},
            audioSourceLevels: payload.audioSourceLevels ?? {},
          },
          leaderSessionId: nextSessionId,
          lastLeaderActivityAt: now,
          lastSeqByChannel: nextSeqMap,
          connectionState: computeConnectionState(
            now,
            now,
            Boolean(state.program || state.preview),
          ),
        });
        return true;
      }

      case 'PROXY_FRAME': {
        const payload = envelope.payload as ProxyFramePayload;
        if (!payload) return false;
        const nextFrames = payload.clearAll
          ? {}
          : payload.dataUrl
            ? { ...state.proxyFrames, [payload.slotId]: payload.dataUrl }
            : (() => {
                const copy = { ...state.proxyFrames };
                delete copy[payload.slotId];
                return copy;
              })();
        set({
          proxyFrames: nextFrames,
          leaderSessionId: nextSessionId,
          lastLeaderActivityAt: now,
          lastSeqByChannel: nextSeqMap,
        });
        return true;
      }

      case 'HEARTBEAT': {
        const hbPayload = envelope.payload as { role?: string } | null;
        if (hbPayload && hbPayload.role === 'follower') {
          return false;
        }
        set({
          leaderSessionId: nextSessionId,
          lastLeaderActivityAt: now,
          lastSeqByChannel: nextSeqMap,
          connectionState: computeConnectionState(
            now,
            now,
            Boolean(state.program || state.preview),
          ),
        });
        return true;
      }

      default:
        return false;
    }
  },

  evaluateHealth: (now = Date.now()) => {
    const state = get();
    const hasSnapshot = Boolean(state.program || state.preview);
    const next = computeConnectionState(state.lastLeaderActivityAt, now, hasSnapshot);
    if (next !== state.connectionState) {
      set({ connectionState: next });
    }
  },

  patchSnapshotLocal: (target, updater) => {
    const state = get();
    if (target === 'pvw') {
      if (!state.preview) return;
      set({ preview: updater(state.preview) });
      return;
    }
    if (!state.program) return;
    set({ program: updater(state.program) });
  },

  bumpNamesTriggerLocal: () => {
    set((s) => ({ namesTriggerId: s.namesTriggerId + 1 }));
  },

  setShowAllNamesLocal: (showAll) => {
    set((s) => ({
      ...(s.program
        ? { program: { ...s.program, nameplate: { ...s.program.nameplate, showAll } } }
        : {}),
      ...(s.preview
        ? { preview: { ...s.preview, nameplate: { ...s.preview.nameplate, showAll } } }
        : {}),
    }));
  },

  reset: () => set({ ...initialState }),
}));
