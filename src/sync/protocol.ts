import { SceneSnapshot, TransitionStyle } from '../types';

export const SYNC_PROTOCOL_VERSION = 1 as const;
export const HEARTBEAT_INTERVAL_MS = 1500;
export const STALE_AFTER_MS = 4500;
export const STANDBY_AFTER_MS = 9000;
export const RUNTIME_THROTTLE_MS = 66; // ~15 Hz max for high-frequency runtime telemetry

export type OutputTarget = 'pvw' | 'pgm';
export type OutputMode = 'clean' | 'monitor' | 'overlay';
export type TransportMode = 'auto' | 'bc' | 'ws';
export type OutputChannelKind = 'pgm' | 'pvw' | 'runtime' | 'proxy' | 'control';
export type FollowerConnectionState = 'connecting' | 'synced' | 'stale' | 'standby';

export type SyncMessageType =
  | 'SYNC_REQUEST'
  | 'SYNC_SNAPSHOT'
  | 'PVW_UPDATE'
  | 'PGM_TRANSITION'
  | 'RUNTIME_UPDATE'
  | 'PROXY_FRAME'
  | 'HEARTBEAT'
  | 'WINDOW_HELLO'
  | 'WINDOW_BYE'
  | 'CONTROL_COMMAND'
  | 'LEADER_CLAIM'
  | 'LEADER_STATUS';

export interface RuntimeSyncPayload {
  showGuides: boolean;
  selectedSlotId: number | null;
  useProxyFeeds: boolean;
  frozenSlots: Record<number, boolean>;
  staleSlots: Record<number, boolean>;
  audioLevels: Record<number, number>;
  audioSourceLevels?: Record<string, number>;
}

export interface ProxyFramePayload {
  slotId: number;
  dataUrl: string | null;
  clearAll?: boolean;
}

export interface PreviewUpdatePayload {
  preview: SceneSnapshot;
}

export interface ProgramTransitionPayload {
  program: SceneSnapshot;
  transitionStyle: TransitionStyle;
  namesTriggerId: number;
  transitionStartedAt: number;
  transitionDurationMs: number;
  skipTransition?: boolean;
}

export interface SyncSnapshotPayload {
  program: SceneSnapshot;
  preview: SceneSnapshot;
  transitionStyle: TransitionStyle;
  namesTriggerId: number;
  runtime: RuntimeSyncPayload;
}

export interface SyncRequestPayload {
  target?: OutputTarget;
  mode?: OutputMode;
  reason?: 'boot' | 'reconnect' | 'manual';
}

export interface HeartbeatPayload {
  role: 'leader' | 'follower';
  claim?: boolean;
  activeTargetCount?: number;
  target?: OutputTarget;
  mode?: OutputMode;
  title?: string;
}

export interface LeaderStatusPayload {
  activeLeaderSourceId: string | null;
  activeLeaderSessionId: string | null;
  ts: number;
}

export interface WindowLifecyclePayload {
  target: OutputTarget;
  mode: OutputMode;
  title?: string;
}

export interface SyncEnvelope<T = unknown> {
  protocolVersion: typeof SYNC_PROTOCOL_VERSION;
  sessionId: string;
  sourceId: string;
  channel: OutputChannelKind;
  seq: number;
  ts: number;
  type: SyncMessageType;
  payload: T;
}

export const DEFAULT_RUNTIME_SYNC: RuntimeSyncPayload = {
  showGuides: false,
  selectedSlotId: null,
  useProxyFeeds: true,
  frozenSlots: {},
  staleSlots: {},
  audioLevels: {},
};

const VALID_TYPES = new Set<SyncMessageType>([
  'SYNC_REQUEST',
  'SYNC_SNAPSHOT',
  'PVW_UPDATE',
  'PGM_TRANSITION',
  'RUNTIME_UPDATE',
  'PROXY_FRAME',
  'HEARTBEAT',
  'WINDOW_HELLO',
  'WINDOW_BYE',
  'CONTROL_COMMAND',
  'LEADER_CLAIM',
  'LEADER_STATUS',
]);

const VALID_CHANNELS = new Set<OutputChannelKind>([
  'pgm',
  'pvw',
  'runtime',
  'proxy',
  'control',
]);

let localIdCounter = 0;

export function createSyncId(prefix: string): string {
  localIdCounter += 1;
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${localIdCounter}-${rand}`;
}

export function getTransitionDurationMs(style: TransitionStyle): number {
  if (style === 'cut') return 0;
  if (style === 'snappy') return 280;
  return 560;
}

export function normalizeSyncWebSocketUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'ws:' && parsed.protocol !== 'wss:') {
      return null;
    }
    if (!parsed.pathname || parsed.pathname === '/') {
      parsed.pathname = '/sync';
    } else if (!parsed.pathname.endsWith('/sync')) {
      parsed.pathname = `${parsed.pathname.replace(/\/+$/, '')}/sync`;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function getSameOriginSyncWsUrl(locationLike?: {
  protocol: string;
  host: string;
}): string | null {
  const loc =
    locationLike ?? (typeof window !== 'undefined' ? window.location : null);
  if (!loc || !loc.host) return null;
  const wsProto = loc.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${wsProto}//${loc.host}/sync`;
}

export function parseOutputParams(search: string): {
  outputParam: OutputTarget | null;
  outputMode: OutputMode;
  overlayOnly: boolean;
  transportMode: TransportMode;
  bridgeSyncUrl: string | null;
} {
  const params = new URLSearchParams(search);
  const rawOutput = params.get('output');
  const outputParam: OutputTarget | null =
    rawOutput === 'pgm' || rawOutput === 'pvw' ? rawOutput : null;

  const rawMode = params.get('mode');
  const legacyOverlay = params.get('layer') === 'overlay';

  let outputMode: OutputMode;
  if (rawMode === 'clean' || rawMode === 'monitor' || rawMode === 'overlay') {
    outputMode = rawMode;
  } else if (legacyOverlay) {
    outputMode = 'overlay';
  } else if (outputParam === 'pvw') {
    outputMode = 'monitor';
  } else {
    outputMode = 'clean';
  }

  const rawTransport = params.get('transport');
  const transportMode: TransportMode =
    rawTransport === 'bc' || rawTransport === 'ws' || rawTransport === 'auto'
      ? rawTransport
      : 'auto';

  const bridgeSyncUrl = normalizeSyncWebSocketUrl(params.get('bridge'));

  return {
    outputParam,
    outputMode,
    overlayOnly: outputMode === 'overlay',
    transportMode,
    bridgeSyncUrl,
  };
}

export function isOutputSearch(search: string): boolean {
  return parseOutputParams(search).outputParam !== null;
}

export function isOutputWindow(): boolean {
  if (typeof window === 'undefined') return false;
  return isOutputSearch(window.location.search);
}

export function createSyncEnvelope<T>(params: {
  sessionId: string;
  sourceId: string;
  channel: OutputChannelKind;
  seq: number;
  type: SyncMessageType;
  payload: T;
  ts?: number;
}): SyncEnvelope<T> {
  return {
    protocolVersion: SYNC_PROTOCOL_VERSION,
    sessionId: params.sessionId,
    sourceId: params.sourceId,
    channel: params.channel,
    seq: params.seq,
    ts: params.ts ?? Date.now(),
    type: params.type,
    payload: params.payload,
  };
}

export function isValidEnvelope(raw: unknown): raw is SyncEnvelope {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const e = raw as Partial<SyncEnvelope>;
  return (
    e.protocolVersion === SYNC_PROTOCOL_VERSION &&
    typeof e.sessionId === 'string' &&
    e.sessionId.length > 0 &&
    typeof e.sourceId === 'string' &&
    e.sourceId.length > 0 &&
    typeof e.channel === 'string' &&
    VALID_CHANNELS.has(e.channel as OutputChannelKind) &&
    typeof e.seq === 'number' &&
    Number.isFinite(e.seq) &&
    e.seq >= 0 &&
    typeof e.ts === 'number' &&
    Number.isFinite(e.ts) &&
    typeof e.type === 'string' &&
    VALID_TYPES.has(e.type as SyncMessageType) &&
    'payload' in e
  );
}

export function shouldAcceptEnvelope(
  envelope: SyncEnvelope,
  selfSourceId: string,
  activeSessionId: string | null,
  lastSeqByChannel: Partial<Record<OutputChannelKind, number>>,
): { accept: boolean; resetSession: boolean; reason?: 'self' | 'out-of-order' } {
  if (envelope.sourceId === selfSourceId) {
    return { accept: false, resetSession: false, reason: 'self' };
  }

  // Control requests and window lifecycle messages are accepted across sessions
  if (
    envelope.type === 'SYNC_REQUEST' ||
    envelope.type === 'WINDOW_HELLO' ||
    envelope.type === 'WINDOW_BYE' ||
    envelope.type === 'LEADER_CLAIM' ||
    envelope.type === 'LEADER_STATUS'
  ) {
    return { accept: true, resetSession: false };
  }

  // If leader restarted with a new sessionId, accept snapshot or heartbeat cleanly
  if (activeSessionId && envelope.sessionId !== activeSessionId) {
    if (envelope.type === 'SYNC_SNAPSHOT' || envelope.type === 'HEARTBEAT' || envelope.type === 'PGM_TRANSITION' || envelope.type === 'PVW_UPDATE') {
      return { accept: true, resetSession: true };
    }
    return { accept: false, resetSession: false, reason: 'out-of-order' };
  }

  // SYNC_SNAPSHOT resets sequence floor for the channel if it's newer or same session restart
  if (envelope.type === 'SYNC_SNAPSHOT') {
    const prev = lastSeqByChannel[envelope.channel];
    if (typeof prev === 'number' && envelope.seq < prev) {
      return { accept: false, resetSession: false, reason: 'out-of-order' };
    }
    return { accept: true, resetSession: false };
  }

  const prev = lastSeqByChannel[envelope.channel];
  if (typeof prev === 'number' && envelope.seq <= prev) {
    return { accept: false, resetSession: false, reason: 'out-of-order' };
  }

  return { accept: true, resetSession: false };
}

export function computeConnectionState(
  lastLeaderActivityAt: number | null,
  now: number,
  hasSnapshot: boolean,
): FollowerConnectionState {
  if (!hasSnapshot || lastLeaderActivityAt === null) {
    return 'connecting';
  }
  const elapsed = Math.max(0, now - lastLeaderActivityAt);
  if (elapsed >= STANDBY_AFTER_MS) return 'standby';
  if (elapsed >= STALE_AFTER_MS) return 'stale';
  return 'synced';
}
