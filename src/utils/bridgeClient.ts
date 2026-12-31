export type BridgeConnectionStatus = 'disconnected' | 'connecting' | 'connected' | 'error';

export interface BridgeLogEntry {
  id: number;
  direction: 'in' | 'out' | 'sys';
  message: string;
  timestamp: string;
}

export interface BridgeStatusEvent {
  casparConnected: boolean;
  casparHost: string;
  casparPort: number;
  lastError: string | null;
  queueDepth: number;
}

export interface BridgeRemoteAction {
  action: 'take' | 'preset' | 'hero' | 'toggle_slot' | 'audio' | 'names_trigger' | 'auto_hero_lock';
  index?: number;
  autoTake?: boolean;
  slotId?: number;
  mode?: 'afv' | 'on' | 'mute';
  locked?: boolean;
}

export interface BridgeAckEvent {
  seq: number;
  ok: boolean;
  error?: string;
}

interface BridgeListeners {
  onStatus?: (status: BridgeConnectionStatus, error?: string | null) => void;
  onCasparStatus?: (event: BridgeStatusEvent) => void;
  onSources?: (sources: string[]) => void;
  onRemoteAction?: (action: BridgeRemoteAction) => void;
  onAudioLevels?: (levels: Record<number, number>) => void;
  onAudioSourceLevels?: (levels: Record<string, number>) => void;
  onProxyFrame?: (slotId: number, dataUrl: string) => void;
  onProxyClear?: (slotId: number) => void;
  onSignalStatus?: (slotId: number, status: 'online' | 'reconnecting' | 'offline') => void;
  onAck?: (ack: BridgeAckEvent) => void;
  onLog?: (entry: Omit<BridgeLogEntry, 'id'>) => void;
}

const RECONNECT_MIN_MS = 1000;
const RECONNECT_MAX_MS = 15000;
const HEARTBEAT_INTERVAL_MS = 10000;

class StudioBridgeClient {
  private ws: WebSocket | null = null;
  private listeners: BridgeListeners = {};
  private lastUrl = '';
  private lastToken = '';
  private manualDisconnect = false;
  private reconnectAttempts = 0;
  private reconnectTimer: number | null = null;
  private heartbeatTimer: number | null = null;
  private commandSeq = 0;
  public status: BridgeConnectionStatus = 'disconnected';
  public lastAckSeq = 0;

  public configure(listeners: BridgeListeners) {
    this.listeners = listeners;
  }

  private emitStatus(status: BridgeConnectionStatus, error?: string | null) {
    this.status = status;
    this.listeners.onStatus?.(status, error);
  }

  private emitLog(direction: 'in' | 'out' | 'sys', message: string) {
    this.listeners.onLog?.({
      direction,
      message,
      timestamp: new Date().toLocaleTimeString(),
    });
  }

  private clearTimers() {
    if (this.reconnectTimer !== null) {
      window.clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
  }

  private startHeartbeat() {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
    }
    this.heartbeatTimer = window.setInterval(() => {
      if (this.ws && this.ws.readyState === WebSocket.OPEN) {
        this.ws.send(JSON.stringify({ type: 'PING', ts: Date.now() }));
      }
    }, HEARTBEAT_INTERVAL_MS);
  }

  private scheduleReconnect() {
    if (this.manualDisconnect || !this.lastUrl || this.reconnectTimer !== null) return;
    const delay = Math.min(
      RECONNECT_MAX_MS,
      RECONNECT_MIN_MS * Math.pow(2, Math.min(this.reconnectAttempts, 5)),
    );
    this.reconnectAttempts += 1;
    this.emitLog('sys', `إعادة الاتصال تلقائياً خلال ${Math.round(delay / 1000)} ث...`);
    this.reconnectTimer = window.setTimeout(() => {
      this.reconnectTimer = null;
      if (!this.manualDisconnect && this.lastUrl) {
        this.openSocket(this.lastUrl, this.lastToken);
      }
    }, delay);
  }

  public connect(url: string, token?: string) {
    const trimmed = url.trim();
    if (!trimmed) {
      this.emitStatus('error', 'عنوان الـ Bridge مطلوب');
      return;
    }
    this.manualDisconnect = false;
    this.reconnectAttempts = 0;
    this.lastUrl = trimmed;
    this.lastToken = (token ?? '').trim();
    this.openSocket(this.lastUrl, this.lastToken);
  }

  private openSocket(trimmed: string, token: string) {
    this.closeSocketOnly();
    this.emitStatus('connecting');
    this.emitLog('sys', `جارٍ الاتصال بـ ${trimmed}...`);

    try {
      const ws = new WebSocket(trimmed);
      this.ws = ws;

      ws.onopen = () => {
        this.reconnectAttempts = 0;
        this.emitStatus('connected');
        this.emitLog('sys', 'تم الاتصال بجسر NDI بنجاح');
        if (token) {
          ws.send(JSON.stringify({ type: 'AUTH', token }));
        }
        ws.send(JSON.stringify({ type: 'PING', ts: Date.now() }));
        this.startHeartbeat();
      };

      ws.onmessage = (event) => {
        try {
          const data = JSON.parse(String(event.data));
          if (data.type === 'ACK' && typeof data.seq === 'number') {
            this.lastAckSeq = data.seq;
            this.listeners.onAck?.({
              seq: data.seq,
              ok: data.ok !== false,
              ...(typeof data.error === 'string' ? { error: data.error } : {}),
            });
          } else if (data.type === 'STATUS') {
            this.listeners.onCasparStatus?.({
              casparConnected: Boolean(data.casparConnected),
              casparHost: String(data.casparHost ?? '127.0.0.1'),
              casparPort: Number(data.casparPort ?? 5250),
              lastError: data.lastError ?? null,
              queueDepth: Number(data.queueDepth ?? 0),
            });
          } else if (data.type === 'SOURCES' && Array.isArray(data.sources)) {
            this.listeners.onSources?.(data.sources.map(String));
            this.emitLog('sys', `تم اكتشاف ${data.sources.length} مصدر`);
          } else if (data.type === 'REMOTE_ACTION' && typeof data.action === 'string') {
            this.listeners.onRemoteAction?.({
              action: data.action as BridgeRemoteAction['action'],
              ...(typeof data.index === 'number' ? { index: data.index } : {}),
              ...(typeof data.autoTake === 'boolean' ? { autoTake: data.autoTake } : {}),
              ...(typeof data.slotId === 'number' ? { slotId: data.slotId } : {}),
              ...(typeof data.locked === 'boolean' ? { locked: data.locked } : {}),
              ...(data.mode === 'afv' || data.mode === 'on' || data.mode === 'mute'
                ? { mode: data.mode }
                : {}),
            });
          } else if (data.type === 'AUDIO_LEVELS' && data.levels && typeof data.levels === 'object') {
            const parsed: Record<number, number> = {};
            for (const [k, v] of Object.entries(data.levels as Record<string, unknown>)) {
              const id = Number(k);
              const val = Number(v);
              if (Number.isInteger(id) && id > 0 && Number.isFinite(val)) {
                parsed[id] = Math.min(100, Math.max(0, Math.round(val)));
              }
            }
            this.listeners.onAudioLevels?.(parsed);
          } else if (
            data.type === 'AUDIO_SOURCE_LEVELS' &&
            data.levels &&
            typeof data.levels === 'object'
          ) {
            const parsed: Record<string, number> = {};
            for (const [k, v] of Object.entries(data.levels as Record<string, unknown>)) {
              const key = k.trim().toUpperCase().slice(0, 64);
              const val = Number(v);
              if (key && Number.isFinite(val)) {
                parsed[key] = Math.min(100, Math.max(0, Math.round(val)));
              }
            }
            this.listeners.onAudioSourceLevels?.(parsed);
          } else if (
            data.type === 'PROXY_FRAME' &&
            typeof data.slotId === 'number' &&
            typeof data.dataUrl === 'string' &&
            /^data:image\/(?:jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(data.dataUrl)
          ) {
            this.listeners.onProxyFrame?.(data.slotId, data.dataUrl);
          } else if (data.type === 'PROXY_CLEAR' && typeof data.slotId === 'number') {
            this.listeners.onProxyClear?.(data.slotId);
          } else if (
            data.type === 'SIGNAL_STATUS' &&
            typeof data.slotId === 'number' &&
            (data.status === 'online' || data.status === 'reconnecting' || data.status === 'offline')
          ) {
            this.listeners.onSignalStatus?.(data.slotId, data.status);
          } else if (data.type === 'LOG') {
            this.emitLog(
              data.direction === 'in' || data.direction === 'out' ? data.direction : 'sys',
              String(data.message ?? ''),
            );
          } else if (data.type === 'ERROR') {
            this.emitLog('sys', `خطأ: ${String(data.message ?? 'غير معروف')}`);
          }
        } catch {
          this.emitLog('sys', 'تم تجاهل رسالة غير صالحة من الـ Bridge');
        }
      };

      ws.onerror = () => {
        this.emitStatus('error', 'تعذّر الوصول إلى جسر NDI المحلي');
        this.emitLog('sys', 'فشل اتصال WebSocket — تأكد من تشغيل `npm run bridge`.');
      };

      ws.onclose = () => {
        if (this.ws === ws) {
          this.ws = null;
        }
        if (this.heartbeatTimer !== null) {
          window.clearInterval(this.heartbeatTimer);
          this.heartbeatTimer = null;
        }
        if (this.status !== 'error') {
          this.emitStatus('disconnected');
        }
        this.listeners.onCasparStatus?.({
          casparConnected: false,
          casparHost: '127.0.0.1',
          casparPort: 5250,
          lastError: null,
          queueDepth: 0,
        });
        if (!this.manualDisconnect) {
          this.scheduleReconnect();
        }
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'عنوان WebSocket غير صالح';
      this.emitStatus('error', msg);
      this.emitLog('sys', msg);
    }
  }

  private closeSocketOnly() {
    if (this.heartbeatTimer !== null) {
      window.clearInterval(this.heartbeatTimer);
      this.heartbeatTimer = null;
    }
    if (this.ws) {
      const existing = this.ws;
      this.ws = null;
      try {
        existing.close();
      } catch {
        // Ignore close errors
      }
    }
  }

  public disconnect(silent = false) {
    this.manualDisconnect = true;
    this.clearTimers();
    this.closeSocketOnly();
    this.emitStatus('disconnected');
    if (!silent) {
      this.emitLog('sys', 'تم قطع الاتصال بالـ Bridge');
    }
  }

  public send(payload: Record<string, unknown>): boolean {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) {
      return false;
    }
    this.commandSeq += 1;
    this.ws.send(JSON.stringify({ ...payload, seq: this.commandSeq }));
    return true;
  }

  public requestSources(): boolean {
    return this.send({ type: 'LIST_SOURCES' });
  }

  public clearChannel(channel: number): boolean {
    return this.send({ type: 'CLEAR_CHANNEL', channel });
  }

  public sendRawCommand(command: string): boolean {
    return this.send({ type: 'RAW_AMCP', command });
  }

  public syncState(state: Record<string, unknown>): boolean {
    return this.send({ type: 'STATE_SYNC', state });
  }
}

export const bridgeClient = new StudioBridgeClient();
