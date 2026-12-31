import { OUTPUT_BROADCAST_CHANNEL } from '../utils/appBrand';
import {
  getSameOriginSyncWsUrl,
  isValidEnvelope,
  normalizeSyncWebSocketUrl,
  SyncEnvelope,
  TransportMode,
} from './protocol';

export type SyncMessageHandler = (envelope: SyncEnvelope) => void;
export type WebSocketSyncStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface OutputTransport {
  send(envelope: SyncEnvelope): void;
  subscribe(handler: SyncMessageHandler): () => void;
  close(): void;
}

const POST_MESSAGE_TAG = '__spliter_sync_v1';

// Module-level popup registry so launchOutputWindow() can register handles immediately
const registeredPopupWindows = new Set<Window>();

export function registerPopupWindow(win: Window | null | undefined): void {
  if (!win || typeof window === 'undefined' || win === window) return;
  try {
    if (win.closed) return;
  } catch {
    // Cross-origin check fallback
  }
  registeredPopupWindows.add(win);
}

class NoopOutputTransport implements OutputTransport {
  send(): void {
    // No-op when transport is unavailable
  }
  subscribe(): () => void {
    return () => {};
  }
  close(): void {
    // No-op
  }
}

/**
 * Direct window.postMessage transport between Studio and opened popups.
 * Immune to Chrome BroadcastChannel/localStorage storage partitioning in iframes.
 */
export class PostMessageTransport implements OutputTransport {
  private readonly handlers = new Set<SyncMessageHandler>();
  private readonly onMessage: (event: MessageEvent) => void;
  private closed = false;

  constructor() {
    this.onMessage = (event: MessageEvent) => {
      if (this.closed || typeof window === 'undefined') return;
      if (event.origin !== window.location.origin) return;
      const data = event.data as { __tag?: unknown; envelope?: unknown } | null;
      if (!data || data.__tag !== POST_MESSAGE_TAG) return;
      if (!isValidEnvelope(data.envelope)) return;

      // Remember valid same-origin peer window for direct replies (e.g. popup -> opener or opener -> popup)
      const sourceWin = event.source as Window | null;
      if (sourceWin && sourceWin !== window) {
        try {
          if (!sourceWin.closed) registeredPopupWindows.add(sourceWin);
        } catch {
          // Ignore inaccessible window properties
        }
      }

      const envelope = data.envelope;
      this.handlers.forEach((handler) => {
        try {
          handler(envelope);
        } catch {
          // Isolate subscriber errors
        }
      });
    };

    if (typeof window !== 'undefined') {
      window.addEventListener('message', this.onMessage);
    }
  }

  send(envelope: SyncEnvelope): void {
    if (this.closed || typeof window === 'undefined') return;
    const origin = window.location.origin;
    if (!origin || origin === 'null') return;
    const packet = { __tag: POST_MESSAGE_TAG, envelope };

    // Follower -> Leader opener
    try {
      const opener = window.opener as Window | null;
      if (opener && opener !== window && !opener.closed) {
        opener.postMessage(packet, origin);
      }
    } catch {
      // Ignore closed/inaccessible opener
    }

    // Leader -> every registered popup handle
    for (const win of Array.from(registeredPopupWindows)) {
      try {
        if (win.closed) {
          registeredPopupWindows.delete(win);
          continue;
        }
        win.postMessage(packet, origin);
      } catch {
        registeredPopupWindows.delete(win);
      }
    }
  }

  subscribe(handler: SyncMessageHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  close(): void {
    this.closed = true;
    this.handlers.clear();
    if (typeof window !== 'undefined') {
      window.removeEventListener('message', this.onMessage);
    }
  }
}

export class BroadcastChannelTransport implements OutputTransport {
  private channel: BroadcastChannel | null = null;
  private handlers = new Set<SyncMessageHandler>();
  private closed = false;

  constructor(channelName: string = OUTPUT_BROADCAST_CHANNEL) {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(channelName);
        this.channel.onmessage = (event) => {
          if (this.closed) return;
          if (!isValidEnvelope(event.data)) return;
          this.handlers.forEach((handler) => {
            try {
              handler(event.data);
            } catch {
              // Isolate subscriber errors so other listeners continue receiving
            }
          });
        };
      } catch {
        this.channel = null;
      }
    }
  }

  send(envelope: SyncEnvelope): void {
    if (this.closed || !this.channel) return;
    try {
      this.channel.postMessage(envelope);
    } catch {
      // Ignore closed channel or serialization failure safely
    }
  }

  subscribe(handler: SyncMessageHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  close(): void {
    this.closed = true;
    this.handlers.clear();
    try {
      this.channel?.close();
    } catch {
      // Ignore close errors
    }
    this.channel = null;
  }
}

const WS_RECONNECT_MIN_MS = 800;
const WS_RECONNECT_MAX_MS = 10000;

export class WebSocketTransport implements OutputTransport {
  private readonly url: string | null;
  private readonly onStatus?: (status: WebSocketSyncStatus) => void;
  private ws: WebSocket | null = null;
  private handlers = new Set<SyncMessageHandler>();
  private reconnectTimer: number | null = null;
  private reconnectAttempts = 0;
  private closed = false;

  constructor(rawUrl: string, onStatus?: (status: WebSocketSyncStatus) => void) {
    this.url = normalizeSyncWebSocketUrl(rawUrl);
    this.onStatus = onStatus;
    if (this.url && typeof WebSocket !== 'undefined') {
      this.openSocket();
    } else {
      this.onStatus?.('error');
    }
  }

  private openSocket(): void {
    if (this.closed || !this.url) return;
    this.onStatus?.('connecting');
    try {
      const ws = new WebSocket(this.url);
      this.ws = ws;

      ws.onopen = () => {
        if (this.closed) {
          ws.close();
          return;
        }
        this.reconnectAttempts = 0;
        this.onStatus?.('connected');
      };

      ws.onmessage = (event) => {
        if (this.closed) return;
        let parsed: unknown;
        try {
          parsed = JSON.parse(String(event.data));
        } catch {
          return;
        }
        if (!isValidEnvelope(parsed)) return;
        this.handlers.forEach((handler) => {
          try {
            handler(parsed);
          } catch {
            // Isolate subscriber errors
          }
        });
      };

      ws.onerror = () => {
        if (!this.closed) {
          this.onStatus?.('error');
        }
      };

      ws.onclose = () => {
        this.ws = null;
        if (this.closed) {
          this.onStatus?.('disconnected');
          return;
        }
        this.onStatus?.('disconnected');
        this.scheduleReconnect();
      };
    } catch {
      this.onStatus?.('error');
      this.scheduleReconnect();
    }
  }

  private scheduleReconnect(): void {
    if (this.closed || this.reconnectTimer !== null || typeof window === 'undefined') return;
    const delay = Math.min(
      WS_RECONNECT_MAX_MS,
      WS_RECONNECT_MIN_MS * Math.pow(2, Math.min(this.reconnectAttempts, 5)),
    );
    this.reconnectAttempts += 1;
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      this.openSocket();
    }, delay);
  }

  send(envelope: SyncEnvelope): void {
    if (this.closed || !this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    try {
      this.ws.send(JSON.stringify(envelope));
    } catch {
      // Ignore transient send errors
    }
  }

  subscribe(handler: SyncMessageHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  close(): void {
    this.closed = true;
    this.handlers.clear();
    if (this.reconnectTimer !== null && typeof window !== 'undefined') {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    try {
      this.ws?.close();
    } catch {
      // Ignore close errors
    }
    this.ws = null;
    this.onStatus?.('disconnected');
  }
}

const MAX_DEDUP_KEYS = 512;

export class CompositeOutputTransport implements OutputTransport {
  private readonly transports: OutputTransport[];
  private readonly unsubscribers: Array<() => void> = [];
  private readonly handlers = new Set<SyncMessageHandler>();
  private readonly seenKeys = new Set<string>();
  private readonly seenOrder: string[] = [];
  private closed = false;

  constructor(transports: OutputTransport[]) {
    this.transports = transports;
    for (const transport of transports) {
      const unsub = transport.subscribe((envelope) => {
        if (this.closed) return;
        const key = `${envelope.sessionId}:${envelope.sourceId}:${envelope.channel}:${envelope.seq}:${envelope.type}`;
        if (this.seenKeys.has(key)) return;
        this.seenKeys.add(key);
        this.seenOrder.push(key);
        if (this.seenOrder.length > MAX_DEDUP_KEYS) {
          const oldest = this.seenOrder.shift();
          if (oldest) this.seenKeys.delete(oldest);
        }
        this.handlers.forEach((handler) => {
          try {
            handler(envelope);
          } catch {
            // Isolate subscriber errors
          }
        });
      });
      this.unsubscribers.push(unsub);
    }
  }

  send(envelope: SyncEnvelope): void {
    if (this.closed) return;
    for (const transport of this.transports) {
      transport.send(envelope);
    }
  }

  subscribe(handler: SyncMessageHandler): () => void {
    this.handlers.add(handler);
    return () => {
      this.handlers.delete(handler);
    };
  }

  close(): void {
    this.closed = true;
    this.handlers.clear();
    for (const unsub of this.unsubscribers) unsub();
    for (const transport of this.transports) transport.close();
  }
}

export function createLocalOutputTransport(
  channelName: string = OUTPUT_BROADCAST_CHANNEL,
): OutputTransport {
  const transports: OutputTransport[] = [];
  if (typeof window !== 'undefined') {
    transports.push(new PostMessageTransport());
  }
  if (typeof BroadcastChannel !== 'undefined') {
    transports.push(new BroadcastChannelTransport(channelName));
  }
  if (transports.length === 0) return new NoopOutputTransport();
  if (transports.length === 1) return transports[0];
  return new CompositeOutputTransport(transports);
}

export function createOutputTransport(options: {
  mode: TransportMode;
  bridgeUrl?: string | null;
  channelName?: string;
  onWsStatus?: (status: WebSocketSyncStatus) => void;
}): OutputTransport {
  const channelName = options.channelName ?? OUTPUT_BROADCAST_CHANNEL;
  const explicitWsUrl = normalizeSyncWebSocketUrl(options.bridgeUrl);
  const autoWsUrl = explicitWsUrl ?? getSameOriginSyncWsUrl();

  if (options.mode === 'ws') {
    if (!autoWsUrl) {
      options.onWsStatus?.('error');
      return new NoopOutputTransport();
    }
    return new WebSocketTransport(autoWsUrl, options.onWsStatus);
  }

  const local = createLocalOutputTransport(channelName);
  if (options.mode === 'bc' || !autoWsUrl) {
    return local;
  }

  const remote = new WebSocketTransport(autoWsUrl, options.onWsStatus);
  return new CompositeOutputTransport([local, remote]);
}
