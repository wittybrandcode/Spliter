import { SceneSnapshot, TransitionStyle } from '../types';
import {
  createSyncEnvelope,
  createSyncId,
  getTransitionDurationMs,
  HEARTBEAT_INTERVAL_MS,
  HeartbeatPayload,
  LeaderStatusPayload,
  normalizeSyncWebSocketUrl,
  OutputChannelKind,
  PreviewUpdatePayload,
  ProgramTransitionPayload,
  ProxyFramePayload,
  RUNTIME_THROTTLE_MS,
  RuntimeSyncPayload,
  SyncEnvelope,
  SyncSnapshotPayload,
  WindowLifecyclePayload,
} from './protocol';
import {
  createLocalOutputTransport,
  OutputTransport,
  WebSocketSyncStatus,
  WebSocketTransport,
} from './transport';

export interface LeaderSnapshotProvider {
  getSnapshot: () => {
    program: SceneSnapshot;
    preview: SceneSnapshot;
    transitionStyle: TransitionStyle;
    namesTriggerId: number;
    runtime: RuntimeSyncPayload;
    proxyFrames: Record<number, string>;
  };
}

export interface LeaderWindowEventHandlers {
  onHello?: (sourceId: string, payload: WindowLifecyclePayload) => void;
  onBye?: (sourceId: string) => void;
  onActivity?: (sourceId: string) => void;
  onPrune?: () => void;
  onLeaderStatus?: (isLeader: boolean, activeLeaderSourceId: string | null) => void;
}

export class LeaderSyncPublisher {
  readonly sessionId: string;
  readonly sourceId: string;
  private localTransport: OutputTransport;
  private wsTransport: WebSocketTransport | null = null;
  private wsUrl: string | null = null;
  private wsUnsubscribe: (() => void) | null = null;
  private provider: LeaderSnapshotProvider | null = null;
  private windowHandlers: LeaderWindowEventHandlers = {};
  private seqByChannel: Record<OutputChannelKind, number> = {
    pgm: 0,
    pvw: 0,
    runtime: 0,
    proxy: 0,
    control: 0,
  };
  private heartbeatTimer: number | null = null;
  private pendingPreview: SceneSnapshot | null = null;
  private previewRafId: number | null = null;
  private previewTimeoutId: number | null = null;
  private pendingRuntime: RuntimeSyncPayload | null = null;
  private runtimeTimer: number | null = null;
  private lastRuntimeSentAt = 0;
  private unsubscribe: (() => void) | null = null;
  private focusHandler: (() => void) | null = null;
  private visibilityHandler: (() => void) | null = null;
  private activeLeader = true;
  private started = false;

  constructor(transport?: OutputTransport) {
    this.sessionId = createSyncId('session');
    this.sourceId = createSyncId('leader');
    this.localTransport = transport ?? createLocalOutputTransport();
  }

  private nextSeq(channel: OutputChannelKind): number {
    this.seqByChannel[channel] += 1;
    return this.seqByChannel[channel];
  }

  private sendAll(envelope: SyncEnvelope): void {
    this.localTransport.send(envelope);
    this.wsTransport?.send(envelope);
  }

  private handleIncoming(envelope: SyncEnvelope): void {
    if (envelope.sourceId === this.sourceId) return;
    if (envelope.type === 'SYNC_REQUEST') {
      this.windowHandlers.onActivity?.(envelope.sourceId);
      this.publishSnapshot();
      return;
    }
    if (envelope.type === 'WINDOW_HELLO') {
      const payload = envelope.payload as WindowLifecyclePayload;
      if (payload && (payload.target === 'pvw' || payload.target === 'pgm')) {
        this.windowHandlers.onHello?.(envelope.sourceId, payload);
      }
      return;
    }
    if (envelope.type === 'WINDOW_BYE') {
      this.windowHandlers.onBye?.(envelope.sourceId);
      return;
    }
    if (envelope.type === 'LEADER_STATUS') {
      const status = envelope.payload as LeaderStatusPayload | null;
      if (status) {
        const isLeader =
          status.activeLeaderSourceId === null || status.activeLeaderSourceId === this.sourceId;
        this.activeLeader = isLeader;
        this.windowHandlers.onLeaderStatus?.(isLeader, status.activeLeaderSourceId ?? null);
      }
      return;
    }
    if (envelope.type === 'HEARTBEAT') {
      const hb = envelope.payload as HeartbeatPayload | null;
      if (hb && hb.role === 'follower' && (hb.target === 'pvw' || hb.target === 'pgm')) {
        this.windowHandlers.onHello?.(envelope.sourceId, {
          target: hb.target,
          mode: hb.mode ?? 'clean',
          title: hb.title,
        });
      } else {
        this.windowHandlers.onActivity?.(envelope.sourceId);
      }
    }
  }

  isActiveLeader(): boolean {
    return this.activeLeader;
  }

  claimLeadership(pushSnapshot = true): void {
    this.activeLeader = true;
    this.windowHandlers.onLeaderStatus?.(true, this.sourceId);
    this.sendAll(
      createSyncEnvelope<HeartbeatPayload>({
        sessionId: this.sessionId,
        sourceId: this.sourceId,
        channel: 'control',
        seq: this.nextSeq('control'),
        type: 'LEADER_CLAIM',
        payload: { role: 'leader', claim: true },
      }),
    );
    if (pushSnapshot) {
      this.publishSnapshot();
    }
  }

  attach(
    provider: LeaderSnapshotProvider,
    windowHandlers?: LeaderWindowEventHandlers,
  ): void {
    this.provider = provider;
    if (windowHandlers) {
      this.windowHandlers = windowHandlers;
    }
    if (this.started) return;
    this.started = true;

    this.unsubscribe = this.localTransport.subscribe((envelope) => {
      this.handleIncoming(envelope);
    });

    if (typeof window !== 'undefined') {
      this.heartbeatTimer = window.setInterval(() => {
        if (this.activeLeader) {
          this.sendHeartbeat();
        }
        this.windowHandlers.onPrune?.();
      }, HEARTBEAT_INTERVAL_MS);

      this.focusHandler = () => {
        if (!this.activeLeader) {
          this.claimLeadership(true);
        }
      };
      this.visibilityHandler = () => {
        if (document.visibilityState === 'visible' && !this.activeLeader) {
          this.claimLeadership(true);
        }
      };
      window.addEventListener('focus', this.focusHandler);
      document.addEventListener('visibilitychange', this.visibilityHandler);
    }
  }

  setWebSocketBridge(
    rawBridgeUrl: string | null,
    onStatus?: (status: WebSocketSyncStatus) => void,
  ): void {
    const normalized = normalizeSyncWebSocketUrl(rawBridgeUrl);
    if (normalized === this.wsUrl && this.wsTransport) return;

    this.wsUnsubscribe?.();
    this.wsUnsubscribe = null;
    this.wsTransport?.close();
    this.wsTransport = null;
    this.wsUrl = normalized;

    if (!normalized) {
      onStatus?.('disconnected');
      return;
    }

    const ws = new WebSocketTransport(normalized, (status) => {
      onStatus?.(status);
      if (status === 'connected') {
        // Claim leadership explicitly when a freshly focused studio tab connects
        const shouldClaim = typeof document === 'undefined' || document.visibilityState === 'visible';
        if (shouldClaim) {
          this.claimLeadership(true);
        }
      }
    });
    this.wsUnsubscribe = ws.subscribe((envelope) => {
      this.handleIncoming(envelope);
    });
    this.wsTransport = ws;
  }

  private sendHeartbeat(): void {
    this.sendAll(
      createSyncEnvelope<HeartbeatPayload>({
        sessionId: this.sessionId,
        sourceId: this.sourceId,
        channel: 'control',
        seq: this.nextSeq('control'),
        type: 'HEARTBEAT',
        payload: { role: 'leader' },
      }),
    );
  }

  publishSnapshot(): void {
    if (!this.provider) return;
    const snap = this.provider.getSnapshot();
    const seq = this.nextSeq('pgm');
    this.sendAll(
      createSyncEnvelope<SyncSnapshotPayload>({
        sessionId: this.sessionId,
        sourceId: this.sourceId,
        channel: 'pgm',
        seq,
        type: 'SYNC_SNAPSHOT',
        payload: {
          program: snap.program,
          preview: snap.preview,
          transitionStyle: snap.transitionStyle,
          namesTriggerId: snap.namesTriggerId,
          runtime: snap.runtime,
        },
      }),
    );

    Object.entries(snap.proxyFrames).forEach(([idStr, dataUrl]) => {
      const slotId = Number(idStr);
      if (Number.isFinite(slotId) && dataUrl) {
        this.publishProxyFrame(slotId, dataUrl);
      }
    });
  }

  publishProgram(
    program: SceneSnapshot,
    transitionStyle: TransitionStyle,
    namesTriggerId = 0,
    skipTransition = false,
  ): void {
    const now = Date.now();
    this.sendAll(
      createSyncEnvelope<ProgramTransitionPayload>({
        sessionId: this.sessionId,
        sourceId: this.sourceId,
        channel: 'pgm',
        seq: this.nextSeq('pgm'),
        type: 'PGM_TRANSITION',
        ts: now,
        payload: {
          program,
          transitionStyle,
          namesTriggerId,
          transitionStartedAt: now,
          transitionDurationMs: skipTransition ? 0 : getTransitionDurationMs(transitionStyle),
          skipTransition,
        },
      }),
    );
  }

  publishPreview(preview: SceneSnapshot, immediate = false): void {
    this.pendingPreview = preview;
    const flush = () => {
      this.previewRafId = null;
      this.previewTimeoutId = null;
      if (!this.pendingPreview) return;
      const toSend = this.pendingPreview;
      this.pendingPreview = null;
      this.sendAll(
        createSyncEnvelope<PreviewUpdatePayload>({
          sessionId: this.sessionId,
          sourceId: this.sourceId,
          channel: 'pvw',
          seq: this.nextSeq('pvw'),
          type: 'PVW_UPDATE',
          payload: { preview: toSend },
        }),
      );
    };

    if (immediate) {
      if (typeof window !== 'undefined' && this.previewRafId !== null) {
        window.cancelAnimationFrame(this.previewRafId);
        this.previewRafId = null;
      }
      if (typeof window !== 'undefined' && this.previewTimeoutId !== null) {
        window.clearTimeout(this.previewTimeoutId);
        this.previewTimeoutId = null;
      }
      flush();
      return;
    }

    if (this.previewRafId !== null || this.previewTimeoutId !== null) return;
    if (typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function') {
      this.previewRafId = window.requestAnimationFrame(flush);
    } else if (typeof window !== 'undefined') {
      this.previewTimeoutId = window.setTimeout(flush, 16);
    } else {
      flush();
    }
  }

  publishRuntime(runtime: RuntimeSyncPayload, immediate = false): void {
    this.pendingRuntime = runtime;
    const flush = () => {
      if (this.runtimeTimer !== null && typeof window !== 'undefined') {
        window.clearTimeout(this.runtimeTimer);
        this.runtimeTimer = null;
      }
      if (!this.pendingRuntime) return;
      const toSend = this.pendingRuntime;
      this.pendingRuntime = null;
      this.lastRuntimeSentAt = Date.now();
      this.sendAll(
        createSyncEnvelope<RuntimeSyncPayload>({
          sessionId: this.sessionId,
          sourceId: this.sourceId,
          channel: 'runtime',
          seq: this.nextSeq('runtime'),
          type: 'RUNTIME_UPDATE',
          payload: toSend,
        }),
      );
    };

    const elapsed = Date.now() - this.lastRuntimeSentAt;
    if (immediate || elapsed >= RUNTIME_THROTTLE_MS) {
      flush();
      return;
    }
    if (this.runtimeTimer !== null || typeof window === 'undefined') return;
    this.runtimeTimer = window.setTimeout(flush, RUNTIME_THROTTLE_MS - elapsed);
  }

  publishProxyFrame(slotId: number, dataUrl: string | null): void {
    this.sendAll(
      createSyncEnvelope<ProxyFramePayload>({
        sessionId: this.sessionId,
        sourceId: this.sourceId,
        channel: 'proxy',
        seq: this.nextSeq('proxy'),
        type: 'PROXY_FRAME',
        payload: { slotId, dataUrl },
      }),
    );
  }

  publishClearAllProxyFrames(): void {
    this.sendAll(
      createSyncEnvelope<ProxyFramePayload>({
        sessionId: this.sessionId,
        sourceId: this.sourceId,
        channel: 'proxy',
        seq: this.nextSeq('proxy'),
        type: 'PROXY_FRAME',
        payload: { slotId: 0, dataUrl: null, clearAll: true },
      }),
    );
  }

  dispose(): void {
    if (typeof window !== 'undefined') {
      if (this.heartbeatTimer !== null) window.clearInterval(this.heartbeatTimer);
      if (this.previewRafId !== null) window.cancelAnimationFrame(this.previewRafId);
      if (this.previewTimeoutId !== null) window.clearTimeout(this.previewTimeoutId);
      if (this.runtimeTimer !== null) window.clearTimeout(this.runtimeTimer);
      if (this.focusHandler) window.removeEventListener('focus', this.focusHandler);
      if (this.visibilityHandler) {
        document.removeEventListener('visibilitychange', this.visibilityHandler);
      }
    }
    this.heartbeatTimer = null;
    this.previewRafId = null;
    this.previewTimeoutId = null;
    this.runtimeTimer = null;
    this.focusHandler = null;
    this.visibilityHandler = null;
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.wsUnsubscribe?.();
    this.wsUnsubscribe = null;
    this.wsTransport?.close();
    this.wsTransport = null;
    this.localTransport.close();
    this.started = false;
  }
}
