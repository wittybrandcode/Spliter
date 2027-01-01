import net from 'node:net';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { WebSocketServer, WebSocket } from 'ws';
import {
  BridgeSceneTakeInput,
  clampNum,
  planSceneTakeAmcp,
} from '../src/utils/casparAmcpPlanner';
import { AirLogger } from './airLog';
import {
  isRawAmcpAllowed,
  resolveEffectiveBridgeToken,
  timingSafeTokenEqual,
} from './securityPolicy';
import { CasparOscListener, type CasparAudioReading } from './oscListener';
import { parseCasparInfoLayers, planReconciliationAmcp } from './stateReconciler';
import { FailoverController, type CasparNodeId } from './failoverController';
import { DEFAULT_MAX_PROXY_BYTES, ProxyVideoHub } from './proxyServer';
import { MosTcpAdapter } from './mosAdapter';

/**
 * SPLITER Local Bridge: WebSocket <-> CasparCG AMCP (TCP)
 *
 * Run locally alongside CasparCG Server 2.4+:
 *   npm run bridge
 *
 * Environment variables (all optional):
 *   BRIDGE_HOST=127.0.0.1
 *   BRIDGE_PORT=8080
 *   BRIDGE_API_TOKEN=          # Auto-generated CSPRNG token if bound to LAN or BRIDGE_REQUIRE_TOKEN=1
 *   BRIDGE_REQUIRE_TOKEN=0     # Set to 1 by Tauri desktop shell
 *   BRIDGE_MAINTENANCE_MODE=0  # Set to 1 to allow RAW_AMCP commands
 *   AIRLOG_DIR=./logs          # Directory for daily JSONL Air-Log rotation
 *   CASPAR_HOST=127.0.0.1
 *   CASPAR_PORT=5250
 *   CASPAR_CHANNEL=1
 *   NDI_SOURCES="CAM-1,CALLER-1,CALLER-2"
 */

const BRIDGE_HOST = process.env.BRIDGE_HOST || '127.0.0.1';
const BRIDGE_PORT = Number(process.env.BRIDGE_PORT || 8080);
const TOKEN_RESOLUTION = resolveEffectiveBridgeToken({
  configuredToken: process.env.BRIDGE_API_TOKEN,
  host: BRIDGE_HOST,
  requireToken: process.env.BRIDGE_REQUIRE_TOKEN === '1',
});
const BRIDGE_API_TOKEN = TOKEN_RESOLUTION.token;
const RAW_AMCP_ALLOWED = isRawAmcpAllowed(process.env);
const BRIDGE_STARTED_AT = new Date().toISOString();
const AIRLOG_DIR = (process.env.AIRLOG_DIR || path.join(process.cwd(), 'logs')).trim();
const airLog = new AirLogger({ dir: AIRLOG_DIR });
const BRIDGE_ALLOWED_ORIGINS = new Set(
  (process.env.BRIDGE_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);
const CASPAR_HOST = process.env.CASPAR_HOST || '127.0.0.1';
const CASPAR_PORT = Number(process.env.CASPAR_PORT || 5250);
const CASPAR_BACKUP_HOST = (process.env.CASPAR_BACKUP_HOST || '').trim();
const CASPAR_BACKUP_PORT = Number(process.env.CASPAR_BACKUP_PORT || CASPAR_PORT);
const CASPAR_AUTO_FAILOVER = process.env.CASPAR_AUTO_FAILOVER === '1';
const OSC_ENABLED = process.env.OSC_ENABLED !== '0';
const OSC_HOST = process.env.OSC_HOST || '127.0.0.1';
const OSC_PORT = Number(process.env.OSC_PORT || 6250);
const MOS_ENABLED = process.env.MOS_ENABLED === '1';
const MOS_HOST = process.env.MOS_HOST || '127.0.0.1';
const MOS_PORT = Number(process.env.MOS_PORT || 10540);
const DEFAULT_CHANNEL = Number(process.env.CASPAR_CHANNEL || 1);
const MAX_HTTP_BODY_BYTES = 4096;
const MAX_SYNC_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_CACHED_PROXY_FRAMES = 32;
const MAX_AMCP_QUEUE_DEPTH = Number(process.env.MAX_AMCP_QUEUE_DEPTH || 256);

const SYNC_PROTOCOL_VERSION = 1;
const VALID_SYNC_CHANNELS = new Set(['pgm', 'pvw', 'runtime', 'proxy', 'control']);
const VALID_SYNC_TYPES = new Set([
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

interface ValidSyncEnvelope {
  protocolVersion: 1;
  sessionId: string;
  sourceId: string;
  channel: 'pgm' | 'pvw' | 'runtime' | 'proxy' | 'control';
  seq: number;
  ts: number;
  type: string;
  payload: unknown;
}

function isValidSyncEnvelope(raw: unknown): raw is ValidSyncEnvelope {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
  const e = raw as Record<string, unknown>;
  return (
    e.protocolVersion === SYNC_PROTOCOL_VERSION &&
    typeof e.sessionId === 'string' &&
    e.sessionId.length > 0 &&
    e.sessionId.length <= 128 &&
    typeof e.sourceId === 'string' &&
    e.sourceId.length > 0 &&
    e.sourceId.length <= 128 &&
    typeof e.channel === 'string' &&
    VALID_SYNC_CHANNELS.has(e.channel) &&
    typeof e.seq === 'number' &&
    Number.isFinite(e.seq) &&
    e.seq >= 0 &&
    typeof e.ts === 'number' &&
    Number.isFinite(e.ts) &&
    typeof e.type === 'string' &&
    VALID_SYNC_TYPES.has(e.type) &&
    'payload' in e
  );
}

function timingSafeTokenMatch(provided: string, expected: string): boolean {
  return timingSafeTokenEqual(provided, expected);
}

function isSyncOriginAllowed(req: http.IncomingMessage): boolean {
  if (BRIDGE_ALLOWED_ORIGINS.size === 0) return true;
  const origin = req.headers.origin;
  if (typeof origin !== 'string' || !origin) return false;
  return BRIDGE_ALLOWED_ORIGINS.has(origin);
}

function isSyncAuthorized(req: http.IncomingMessage, url: URL): boolean {
  if (!BRIDGE_API_TOKEN) return true;
  const authHeader = req.headers.authorization;
  if (typeof authHeader === 'string' && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token && timingSafeTokenMatch(token, BRIDGE_API_TOKEN)) return true;
  }
  const queryToken = (url.searchParams.get('token') || '').trim();
  if (queryToken && timingSafeTokenMatch(queryToken, BRIDGE_API_TOKEN)) return true;
  return false;
}

type SceneTakePayload = BridgeSceneTakeInput;

interface RemoteUiState {
  layout: string;
  heroSlotId: number | null;
  isDirty: boolean;
  directMode: boolean;
  presets: Array<{ index: number; id: string; name: string }>;
  slots: Array<{
    id: number;
    name: string;
    enabled: boolean;
    audioMode: 'afv' | 'on' | 'mute';
    signalStatus: string;
    isHero: boolean;
  }>;
  updatedAt: string;
}

const ALLOWED_AUDIO_MODES = new Set(['afv', 'on', 'mute']);

const clamp = clampNum;

function fmt(n: number): string {
  return n.toFixed(4);
}

class AmcpClient {
  private socket: net.Socket | null = null;
  private buffer = '';
  private queue: Array<{
    cmd: string;
    resolve: (reply: string) => void;
    reject: (err: Error) => void;
  }> = [];
  private inFlight: {
    cmd: string;
    resolve: (reply: string) => void;
    reject: (err: Error) => void;
    lines: string[];
    expectedMultiLine: boolean;
  } | null = null;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private reconnectAttempts = 0;
  private stopped = false;
  private hasConnectedOnce = false;

  public connected = false;
  public lastError: string | null = null;

  constructor(
    private host: string,
    private port: number,
    private onStatus: () => void,
    private onLog: (dir: 'in' | 'out' | 'sys', message: string) => void,
    private onConnectChange?: (connected: boolean, isReconnect: boolean, error?: string | null) => void,
    private label = 'MAIN',
  ) {}

  public start() {
    this.stopped = false;
    this.connect();
  }

  public stop() {
    this.stopped = true;
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }
    this.connected = false;
    this.flushQueueWithError(new Error('Bridge stopped'));
  }

  private scheduleReconnect() {
    if (this.stopped || this.reconnectTimer) return;
    const delayMs = this.reconnectAttempts === 0 ? 1000 : 3000;
    this.reconnectAttempts += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delayMs);
  }

  private connect() {
    if (this.stopped) return;
    if (this.socket) {
      this.socket.destroy();
      this.socket = null;
    }

    const sock = new net.Socket();
    this.socket = sock;
    this.buffer = '';

    sock.connect(this.port, this.host, () => {
      const isReconnect = this.hasConnectedOnce;
      this.hasConnectedOnce = true;
      this.reconnectAttempts = 0;
      this.connected = true;
      this.lastError = null;
      this.onLog('sys', `[${this.label}] Connected to CasparCG AMCP at ${this.host}:${this.port}`);
      this.onConnectChange?.(true, isReconnect, null);
      this.onStatus();
      this.pump();
    });

    sock.on('data', (chunk: Buffer) => {
      this.buffer += chunk.toString('utf8');
      this.handleBuffer();
    });

    sock.on('error', (err) => {
      this.lastError = err.message;
      if (this.connected) {
        this.onLog('sys', `[${this.label}] CasparCG error: ${err.message}`);
      }
      this.connected = false;
      this.onConnectChange?.(false, false, err.message);
      this.onStatus();
    });

    sock.on('close', () => {
      const wasConnected = this.connected;
      this.connected = false;
      this.socket = null;
      if (wasConnected) {
        this.onLog('sys', `[${this.label}] CasparCG connection closed. Retrying in 3s...`);
      }
      this.flushQueueWithError(new Error('CasparCG disconnected'));
      this.onConnectChange?.(false, false);
      this.onStatus();
      this.scheduleReconnect();
    });
  }

  private flushQueueWithError(err: Error) {
    if (this.inFlight) {
      this.inFlight.reject(err);
      this.inFlight = null;
    }
    while (this.queue.length > 0) {
      const item = this.queue.shift()!;
      item.reject(err);
    }
  }

  private handleBuffer() {
    while (true) {
      const nl = this.buffer.indexOf('\r\n');
      if (nl === -1) break;
      const line = this.buffer.slice(0, nl);
      this.buffer = this.buffer.slice(nl + 2);

      if (!this.inFlight) continue;

      if (this.inFlight.lines.length === 0) {
        // First line carries status code: 200 multi-line, 201 single-data-line, 202 no-data
        const code = parseInt(line.slice(0, 3), 10);
        this.inFlight.lines.push(line);
        if (code === 200) {
          this.inFlight.expectedMultiLine = true;
        } else if (code === 201) {
          this.inFlight.expectedMultiLine = false;
          // 201 expects 1 following line of data
        } else {
          // 202 or 4xx/5xx finishes immediately on 1 line
          this.finishInFlight();
        }
      } else {
        if (this.inFlight.expectedMultiLine) {
          if (line.length === 0) {
            this.finishInFlight();
          } else {
            this.inFlight.lines.push(line);
          }
        } else {
          this.inFlight.lines.push(line);
          this.finishInFlight();
        }
      }
    }
  }

  private finishInFlight() {
    if (!this.inFlight) return;
    const finished = this.inFlight;
    this.inFlight = null;
    const reply = finished.lines.join('\n');
    this.onLog('in', reply.replace(/\n/g, ' | ').slice(0, 240));
    finished.resolve(reply);
    this.pump();
  }

  public send(cmd: string): Promise<string> {
    const clean = cmd.replace(/[\r\n\0]/g, ' ').trim();
    if (!clean) return Promise.resolve('');
    if (!this.connected || !this.socket) {
      return Promise.reject(new Error('CasparCG is not connected'));
    }
    if (this.queue.length >= MAX_AMCP_QUEUE_DEPTH) {
      return Promise.reject(new Error(`AMCP queue backpressure limit reached (${MAX_AMCP_QUEUE_DEPTH})`));
    }

    return new Promise((resolve, reject) => {
      this.queue.push({ cmd: clean, resolve, reject });
      this.pump();
    });
  }

  private pump() {
    if (this.inFlight || !this.connected || !this.socket) return;
    const next = this.queue.shift();
    if (!next) return;

    this.inFlight = {
      ...next,
      lines: [],
      expectedMultiLine: false,
    };
    this.onLog('out', next.cmd);
    this.socket.write(`${next.cmd}\r\n`);
  }

  public get queueDepth(): number {
    return this.queue.length + (this.inFlight ? 1 : 0);
  }
}

// Track which NDI source is currently playing on each layer to avoid unnecessary reloads
const activeLayerSources = new Map<string, string>();
let latestUiState: RemoteUiState | null = null;
const programTally = new Map<number, { ndiSource: string; state: 'live' | 'hold' | 'hidden'; enabled: boolean }>();
let lastProgramChannel = DEFAULT_CHANNEL;
let lastProgramPayload: SceneTakePayload | null = null;
let autoOutTimer: NodeJS.Timeout | null = null;
let reconcilingMain = false;

function clearAutoOutTimer() {
  if (autoOutTimer) {
    clearTimeout(autoOutTimer);
    autoOutTimer = null;
  }
}

const ALLOWED_SIGNAL_STATUS = new Set(['online', 'reconnecting', 'offline']);
const proxyHub = new ProxyVideoHub();

const mosAdapter = new MosTcpAdapter({
  host: MOS_HOST,
  port: MOS_PORT,
  onRundown: (packet) => {
    airLog.write('mos', 'info', `MOS ${packet.action} ${packet.roId}`, {
      roSlug: packet.roSlug,
      storyCount: packet.stories.length,
    });
    broadcast({ type: 'MOS_RUNDOWN_READY', packet });
  },
  onLog: (level, message) => {
    airLog.write('mos', level, message);
  },
});

function readRawBody(req: http.IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > maxBytes) {
        req.destroy();
        reject(new Error(`Payload exceeds ${maxBytes} bytes limit`));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

function buildTallySnapshot() {
  const slotIds = new Set<number>();
  programTally.forEach((_v, k) => slotIds.add(k));
  latestUiState?.slots.forEach((sl) => slotIds.add(sl.id));

  const slots = Array.from(slotIds)
    .sort((a, b) => a - b)
    .map((id) => {
      const pgm = programTally.get(id);
      const pvw = latestUiState?.slots.find((sl) => sl.id === id);
      const isOnAir = Boolean(pgm && pgm.enabled && pgm.state === 'live');
      const isPreview = Boolean(pvw && pvw.enabled);
      const tally: 'pgm' | 'pvw' | 'off' = isOnAir ? 'pgm' : isPreview ? 'pvw' : 'off';
      return {
        id,
        name: pvw?.name ?? `Slot ${id}`,
        ndiSource: pgm?.ndiSource ?? '',
        tally,
        programState: pgm?.state ?? 'hidden',
        signalStatus: pvw?.signalStatus ?? 'online',
      };
    });

  return {
    channel: lastProgramChannel,
    updatedAt: new Date().toISOString(),
    slots,
  };
}

function sendJson(res: http.ServerResponse, status: number, body: unknown) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(JSON.stringify(body));
}

function isAuthorized(req: http.IncomingMessage): boolean {
  if (!BRIDGE_API_TOKEN) return true;
  const authHeader = req.headers.authorization;
  const tokenHeader = req.headers['x-bridge-token'];
  let candidate = '';
  if (typeof authHeader === 'string' && authHeader.toLowerCase().startsWith('bearer ')) {
    candidate = authHeader.slice(7).trim();
  } else if (typeof tokenHeader === 'string') {
    candidate = tokenHeader.trim();
  }
  if (!candidate) return false;
  const expectedBuf = Buffer.from(BRIDGE_API_TOKEN, 'utf8');
  const candidateBuf = Buffer.from(candidate, 'utf8');
  if (expectedBuf.length !== candidateBuf.length) return false;
  return crypto.timingSafeEqual(expectedBuf, candidateBuf);
}

function readJsonBody(req: http.IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > MAX_HTTP_BODY_BYTES) {
        req.destroy();
        reject(new Error('Request body too large'));
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      if (chunks.length === 0) {
        resolve({});
        return;
      }
      try {
        const parsed = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {});
      } catch {
        reject(new Error('Invalid JSON body'));
      }
    });
    req.on('error', reject);
  });
}

function dispatchRemoteAction(action: Record<string, unknown>): number {
  let delivered = 0;
  const payload = JSON.stringify({ type: 'REMOTE_ACTION', ...action });
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
      delivered += 1;
    }
  }
  return delivered;
}

function parsePositiveInt(raw: string): number | null {
  if (!/^\d+$/.test(raw)) return null;
  const num = Number(raw);
  if (!Number.isSafeInteger(num) || num < 1 || num > 999) return null;
  return num;
}

// Setup HTTP health + Bitfocus Companion / Stream Deck REST API + WebSocket server
const server = http.createServer(async (req, res) => {
  const url = new URL(req.url || '/', `http://${BRIDGE_HOST}:${BRIDGE_PORT}`);
  const pathname = url.pathname;
  const method = (req.method || 'GET').toUpperCase();

  if (method === 'GET' && pathname === '/health') {
    sendJson(res, 200, {
      ok: true,
      casparConnected: amcp.connected,
      casparHost: CASPAR_HOST,
      casparPort: CASPAR_PORT,
      queueDepth: amcp.queueDepth,
      uiClients: wss.clients.size,
      authRequired: Boolean(BRIDGE_API_TOKEN),
    });
    return;
  }

  if (pathname.startsWith('/api/v1/')) {
    if (!isAuthorized(req)) {
      sendJson(res, 401, { ok: false, error: 'Unauthorized: invalid or missing bridge token' });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/state') {
      sendJson(res, 200, {
        ok: true,
        casparConnected: amcp.connected,
        uiClients: wss.clients.size,
        queueDepth: amcp.queueDepth,
        proxyCount: proxyHub.size,
        mosPendingCount: mosAdapter.getStatus().pendingCount,
        state: latestUiState,
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/diagnostics') {
      sendJson(res, 200, {
        ok: true,
        startedAt: BRIDGE_STARTED_AT,
        uptimeSeconds: Math.floor(process.uptime()),
        memoryRssBytes: process.memoryUsage().rss,
        host: BRIDGE_HOST,
        port: BRIDGE_PORT,
        authRequired: Boolean(BRIDGE_API_TOKEN),
        tokenAutoGenerated: TOKEN_RESOLUTION.autoGenerated,
        maintenanceMode: RAW_AMCP_ALLOWED,
        casparConnected: amcp.connected,
        casparHost: CASPAR_HOST,
        casparPort: CASPAR_PORT,
        lastError: amcp.lastError,
        queueDepth: amcp.queueDepth,
        autoOutArmed: Boolean(autoOutTimer),
        osc: oscListener.getStatus(),
        failover: failover.getStatus(),
        proxy: proxyHub.getStats(),
        mos: mosAdapter.getStatus(),
        uiClients: wss.clients.size,
        syncClients: syncWss.clients.size,
        proxyWsClients: proxyWss.clients.size,
        airLog: airLog.getStats(),
        recentEvents: airLog.getRecent(50),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/mos/pending') {
      sendJson(res, 200, {
        ok: true,
        status: mosAdapter.getStatus(),
        pending: mosAdapter.getPending(),
      });
      return;
    }

    if (method === 'GET' && pathname === '/api/v1/tally') {
      sendJson(res, 200, {
        ok: true,
        ...buildTallySnapshot(),
      });
      return;
    }

    const proxyStreamMatch = pathname.match(/^\/api\/v1\/proxy\/([^/]+)\/stream$/);
    if (proxyStreamMatch) {
      const slotId = parsePositiveInt(proxyStreamMatch[1]);
      if (!slotId) {
        sendJson(res, 400, { ok: false, error: 'Slot ID must be a positive integer' });
        return;
      }
      if (method !== 'GET') {
        sendJson(res, 405, { ok: false, error: 'Use GET for MJPEG proxy streams' });
        return;
      }
      const attached = proxyHub.attachMjpegClient(slotId, res);
      if (!attached) {
        sendJson(res, 429, { ok: false, error: 'Max MJPEG stream subscribers reached for this slot' });
      }
      return;
    }

    const proxyMatch = pathname.match(/^\/api\/v1\/proxy\/([^/]+)$/);
    if (proxyMatch) {
      const slotId = parsePositiveInt(proxyMatch[1]);
      if (!slotId) {
        sendJson(res, 400, { ok: false, error: 'Slot ID must be a positive integer' });
        return;
      }

      if (method === 'GET') {
        const entry = proxyHub.get(slotId);
        if (!entry) {
          sendJson(res, 404, { ok: false, error: 'No proxy frame available for slot' });
          return;
        }
        res.writeHead(200, {
          'Content-Type': entry.mime,
          'Content-Length': entry.bytes.length,
          'Cache-Control': 'no-store',
        });
        res.end(entry.bytes);
        return;
      }

      if (method === 'DELETE') {
        proxyHub.clear(slotId);
        broadcast({ type: 'PROXY_CLEAR', slotId });
        sendJson(res, 200, { ok: true, slotId, cleared: true });
        return;
      }

      if (method === 'POST') {
        try {
          const contentType = String(req.headers['content-type'] || '').toLowerCase();
          let imgBuf: Buffer;
          if (contentType.includes('application/json')) {
            const rawJson = await readRawBody(req, Math.ceil(DEFAULT_MAX_PROXY_BYTES * 1.4) + 1024);
            const parsed = JSON.parse(rawJson.toString('utf8')) as Record<string, unknown>;
            const dataUrl = typeof parsed.dataUrl === 'string' ? parsed.dataUrl : '';
            const b64Match = dataUrl.match(/^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/=]+)$/);
            if (!b64Match) {
              sendJson(res, 400, { ok: false, error: 'Invalid base64 image dataUrl' });
              return;
            }
            imgBuf = Buffer.from(b64Match[1], 'base64');
          } else {
            imgBuf = await readRawBody(req, DEFAULT_MAX_PROXY_BYTES);
          }

          const result = proxyHub.ingest(slotId, imgBuf);
          if ('error' in result) {
            sendJson(res, result.status, { ok: false, error: result.error });
            return;
          }

          const { record } = result;
          broadcast({ type: 'PROXY_FRAME', slotId, dataUrl: record.dataUrl, updatedAt: record.updatedAt });
          sendJson(res, 200, {
            ok: true,
            slotId,
            mime: record.mime,
            bytes: record.bytes.length,
            seq: record.seq,
            fpsEstimate: record.fpsEstimate,
          });
        } catch (err) {
          const message = err instanceof Error ? err.message : 'Proxy upload failed';
          sendJson(res, 400, { ok: false, error: message });
        }
        return;
      }

      sendJson(res, 405, { ok: false, error: 'Use GET, POST, or DELETE for proxy frames' });
      return;
    }

    if (method !== 'POST') {
      sendJson(res, 405, { ok: false, error: 'Use POST for control actions' });
      return;
    }

    try {
      if (pathname === '/api/v1/take') {
        const delivered = dispatchRemoteAction({ action: 'take' });
        broadcastLog('sys', `Companion/HTTP -> TAKE (delivered to ${delivered} UI)`);
        sendJson(res, 200, { ok: true, action: 'take', uiClients: delivered });
        return;
      }

      if (pathname === '/api/v1/names/trigger') {
        const delivered = dispatchRemoteAction({ action: 'names_trigger' });
        broadcastLog('sys', `Companion/HTTP -> NAMES TRIGGER (${delivered} UI)`);
        sendJson(res, 200, { ok: true, action: 'names_trigger', uiClients: delivered });
        return;
      }

      if (pathname === '/api/v1/clear') {
        const channelParam = url.searchParams.get('channel');
        const ch = channelParam
          ? Math.round(clamp(Number(channelParam), 1, 16, DEFAULT_CHANNEL))
          : DEFAULT_CHANNEL;
        clearAutoOutTimer();
        lastProgramPayload = null;
        if (amcp.connected) {
          await amcp.send(`CLEAR ${ch}`);
          for (const key of Array.from(activeLayerSources.keys())) {
            if (key.startsWith(`${ch}-`)) activeLayerSources.delete(key);
          }
        }
        if (backupAmcp?.connected) {
          await backupAmcp.send(`CLEAR ${ch}`).catch(() => {});
        }
        broadcastLog('sys', `Companion/HTTP -> CLEAR CH${ch}`);
        sendJson(res, 200, { ok: true, action: 'clear', channel: ch, casparSent: amcp.connected });
        return;
      }

      if (pathname === '/api/v1/failover/target') {
        const body = await readJsonBody(req);
        const rawTarget = String(body.target ?? url.searchParams.get('target') ?? '').toLowerCase();
        if (rawTarget !== 'main' && rawTarget !== 'backup') {
          sendJson(res, 400, { ok: false, error: 'target must be main or backup' });
          return;
        }
        const ok = failover.forceTarget(rawTarget as CasparNodeId);
        if (!ok) {
          sendJson(res, 400, { ok: false, error: 'Backup CasparCG host is not configured' });
          return;
        }
        airLog.write('failover', 'warn', `Manual failover target switched to ${rawTarget}`);
        broadcastStatus();
        sendJson(res, 200, { ok: true, failover: failover.getStatus() });
        return;
      }

      const presetMatch = pathname.match(/^\/api\/v1\/preset\/([^/]+)$/);
      if (presetMatch) {
        const index = parsePositiveInt(presetMatch[1]);
        if (!index) {
          sendJson(res, 400, { ok: false, error: 'Preset index must be a positive integer (1..999)' });
          return;
        }
        const autoTake = url.searchParams.get('take') === '1' || url.searchParams.get('take') === 'true';
        const delivered = dispatchRemoteAction({ action: 'preset', index, autoTake });
        broadcastLog('sys', `Companion/HTTP -> PRESET #${index}${autoTake ? ' + TAKE' : ''} (${delivered} UI)`);
        sendJson(res, 200, { ok: true, action: 'preset', index, autoTake, uiClients: delivered });
        return;
      }

      const heroMatch = pathname.match(/^\/api\/v1\/hero\/([^/]+)$/);
      if (heroMatch) {
        const slotId = parsePositiveInt(heroMatch[1]);
        if (!slotId) {
          sendJson(res, 400, { ok: false, error: 'Slot ID must be a positive integer' });
          return;
        }
        const delivered = dispatchRemoteAction({ action: 'hero', slotId });
        broadcastLog('sys', `Companion/HTTP -> HERO Slot ${slotId} (${delivered} UI)`);
        sendJson(res, 200, { ok: true, action: 'hero', slotId, uiClients: delivered });
        return;
      }

      const toggleMatch = pathname.match(/^\/api\/v1\/slot\/([^/]+)\/toggle$/);
      if (toggleMatch) {
        const slotId = parsePositiveInt(toggleMatch[1]);
        if (!slotId) {
          sendJson(res, 400, { ok: false, error: 'Slot ID must be a positive integer' });
          return;
        }
        const delivered = dispatchRemoteAction({ action: 'toggle_slot', slotId });
        broadcastLog('sys', `Companion/HTTP -> TOGGLE Slot ${slotId} (${delivered} UI)`);
        sendJson(res, 200, { ok: true, action: 'toggle_slot', slotId, uiClients: delivered });
        return;
      }

      const audioMatch = pathname.match(/^\/api\/v1\/slot\/([^/]+)\/audio$/);
      if (audioMatch) {
        const slotId = parsePositiveInt(audioMatch[1]);
        if (!slotId) {
          sendJson(res, 400, { ok: false, error: 'Slot ID must be a positive integer' });
          return;
        }
        const body = await readJsonBody(req);
        const rawMode = url.searchParams.get('mode') ?? (typeof body.mode === 'string' ? body.mode : null);
        const mode = rawMode && ALLOWED_AUDIO_MODES.has(rawMode.toLowerCase()) ? rawMode.toLowerCase() : null;
        if (rawMode !== null && !mode) {
          sendJson(res, 400, { ok: false, error: 'mode must be afv, on, or mute' });
          return;
        }
        const delivered = dispatchRemoteAction({ action: 'audio', slotId, ...(mode ? { mode } : {}) });
        broadcastLog('sys', `Companion/HTTP -> AUDIO Slot ${slotId}${mode ? `=${mode.toUpperCase()}` : ' cycle'} (${delivered} UI)`);
        sendJson(res, 200, { ok: true, action: 'audio', slotId, mode: mode ?? 'cycle', uiClients: delivered });
        return;
      }

      if (pathname === '/api/v1/auto-hero/lock') {
        const rawLock = url.searchParams.get('locked');
        const locked =
          rawLock === '1' || rawLock === 'true'
            ? true
            : rawLock === '0' || rawLock === 'false'
              ? false
              : undefined;
        const delivered = dispatchRemoteAction({
          action: 'auto_hero_lock',
          ...(typeof locked === 'boolean' ? { locked } : {}),
        });
        broadcastLog(
          'sys',
          `Companion/HTTP -> AUTO-HERO ${locked === true ? 'LOCK' : locked === false ? 'UNLOCK' : 'TOGGLE'} (${delivered} UI)`,
        );
        sendJson(res, 200, { ok: true, action: 'auto_hero_lock', locked: locked ?? 'toggle', uiClients: delivered });
        return;
      }

      if (pathname === '/api/v1/auto-hero/levels') {
        const body = await readJsonBody(req);
        const rawLevels = body.levels;
        if (!rawLevels || typeof rawLevels !== 'object' || Array.isArray(rawLevels)) {
          sendJson(res, 400, { ok: false, error: 'Body must include a levels object' });
          return;
        }
        const safeLevels: Record<string, number> = {};
        let count = 0;
        for (const [k, v] of Object.entries(rawLevels as Record<string, unknown>)) {
          if (count >= 32) break;
          const slotId = parsePositiveInt(k);
          if (!slotId) continue;
          const level = clamp(Number(v), 0, 100, 0);
          safeLevels[String(slotId)] = Math.round(level);
          count += 1;
        }
        broadcast({ type: 'AUDIO_LEVELS', levels: safeLevels });
        sendJson(res, 200, { ok: true, accepted: count });
        return;
      }

      if (pathname === '/api/v1/audio-source-levels') {
        const body = await readJsonBody(req);
        const rawLevels = body.levels;
        if (!rawLevels || typeof rawLevels !== 'object' || Array.isArray(rawLevels)) {
          sendJson(res, 400, { ok: false, error: 'Body must include a levels object' });
          return;
        }
        const safeLevels: Record<string, number> = {};
        let count = 0;
        for (const [k, v] of Object.entries(rawLevels as Record<string, unknown>)) {
          if (count >= 64) break;
          const key = String(k ?? '')
            .replace(/[\r\n\0]/g, '')
            .trim()
            .toUpperCase()
            .slice(0, 64);
          if (!key) continue;
          const level = clamp(Number(v), 0, 100, 0);
          safeLevels[key] = Math.round(level);
          count += 1;
        }
        broadcast({ type: 'AUDIO_SOURCE_LEVELS', levels: safeLevels });
        sendJson(res, 200, { ok: true, accepted: count });
        return;
      }

      if (pathname === '/api/v1/caspar/overlay/load') {
        const body = await readJsonBody(req);
        const rawUrl =
          typeof body.url === 'string' && body.url.trim()
            ? body.url.trim()
            : (process.env.CASPAR_OVERLAY_URL || 'http://127.0.0.1:3000/?output=pgm&mode=overlay').trim();
        let parsedUrl: URL;
        try {
          parsedUrl = new URL(rawUrl);
        } catch {
          sendJson(res, 400, { ok: false, error: 'Invalid overlay URL' });
          return;
        }
        if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
          sendJson(res, 400, { ok: false, error: 'Overlay URL must use http or https scheme' });
          return;
        }
        const ch = Math.round(clamp(body.channel ?? url.searchParams.get('channel'), 1, 16, DEFAULT_CHANNEL));
        const layer = Math.round(clamp(body.layer ?? url.searchParams.get('layer'), 1, 999, 30));
        const safeOverlayUrl = parsedUrl.toString().replace(/[\r\n\0"]/g, '');
        if (amcp.connected) {
          await amcp.send(`PLAY ${ch}-${layer} [HTML] "${safeOverlayUrl}"`);
        }
        broadcastLog('sys', `Overlay HTML5 -> CH${ch}-L${layer} (${safeOverlayUrl})`);
        sendJson(res, 200, { ok: true, channel: ch, layer, url: safeOverlayUrl, casparSent: amcp.connected });
        return;
      }

      const signalMatch = pathname.match(/^\/api\/v1\/tally\/signal\/([^/]+)$/);
      if (signalMatch) {
        const slotId = parsePositiveInt(signalMatch[1]);
        if (!slotId) {
          sendJson(res, 400, { ok: false, error: 'Slot ID must be a positive integer' });
          return;
        }
        const body = await readJsonBody(req);
        const rawStatus =
          url.searchParams.get('status') ?? (typeof body.status === 'string' ? body.status : '');
        const status = rawStatus.toLowerCase();
        if (!ALLOWED_SIGNAL_STATUS.has(status)) {
          sendJson(res, 400, { ok: false, error: 'status must be online, reconnecting, or offline' });
          return;
        }
        broadcast({ type: 'SIGNAL_STATUS', slotId, status });
        broadcastLog('sys', `Tally/libNDI -> Slot ${slotId} signal=${status.toUpperCase()}`);
        sendJson(res, 200, { ok: true, slotId, status });
        return;
      }

      if (pathname === '/api/v1/sync/status') {
        sendJson(res, 200, {
          ok: true,
          syncClients: syncWss.clients.size,
          hasSnapshot: Boolean(syncRelayCache.snapshot),
          cachedProxyCount: syncRelayCache.proxyFrames.size,
          lastSessionId: syncRelayCache.sessionId,
        });
        return;
      }

      const mosDismissMatch = pathname.match(/^\/api\/v1\/mos\/pending\/([^/]+)\/dismiss$/);
      if (mosDismissMatch) {
        const packetId = decodeURIComponent(mosDismissMatch[1]);
        const dismissed = mosAdapter.dismiss(packetId);
        sendJson(res, dismissed ? 200 : 404, {
          ok: dismissed,
          id: packetId,
          ...(dismissed ? { dismissed: true } : { error: 'MOS rundown packet not found' }),
        });
        return;
      }

      sendJson(res, 404, { ok: false, error: 'Unknown API endpoint' });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Request failed';
      sendJson(res, 400, { ok: false, error: message });
    }
    return;
  }

  res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8' });
  res.end('ScenaFlow CasparCG AMCP Bridge');
});

const wss = new WebSocketServer({ noServer: true });
const syncWss = new WebSocketServer({ noServer: true, maxPayload: MAX_SYNC_PAYLOAD_BYTES });
const proxyWss = new WebSocketServer({ noServer: true, maxPayload: DEFAULT_MAX_PROXY_BYTES + 1024 });

const syncRelayCache: {
  sessionId: string | null;
  snapshot: ValidSyncEnvelope | null;
  program: ValidSyncEnvelope | null;
  preview: ValidSyncEnvelope | null;
  runtime: ValidSyncEnvelope | null;
  proxyFrames: Map<number, ValidSyncEnvelope>;
} = {
  sessionId: null,
  snapshot: null,
  program: null,
  preview: null,
  runtime: null,
  proxyFrames: new Map(),
};

function cacheSyncEnvelope(env: ValidSyncEnvelope) {
  if (
    env.type === 'SYNC_SNAPSHOT' &&
    syncRelayCache.sessionId &&
    env.sessionId !== syncRelayCache.sessionId
  ) {
    syncRelayCache.program = null;
    syncRelayCache.preview = null;
    syncRelayCache.runtime = null;
    syncRelayCache.proxyFrames.clear();
  }

  if (env.type === 'SYNC_SNAPSHOT') {
    syncRelayCache.sessionId = env.sessionId;
    syncRelayCache.snapshot = env;
  } else if (env.type === 'PGM_TRANSITION') {
    syncRelayCache.sessionId = env.sessionId;
    syncRelayCache.program = env;
  } else if (env.type === 'PVW_UPDATE') {
    syncRelayCache.sessionId = env.sessionId;
    syncRelayCache.preview = env;
  } else if (env.type === 'RUNTIME_UPDATE') {
    syncRelayCache.runtime = env;
  } else if (env.type === 'PROXY_FRAME' && env.payload && typeof env.payload === 'object') {
    const p = env.payload as { slotId?: unknown; dataUrl?: unknown; clearAll?: unknown };
    if (p.clearAll === true) {
      syncRelayCache.proxyFrames.clear();
    } else if (typeof p.slotId === 'number' && Number.isInteger(p.slotId) && p.slotId > 0) {
      if (p.dataUrl === null) {
        syncRelayCache.proxyFrames.delete(p.slotId);
      } else if (
        typeof p.dataUrl === 'string' &&
        (syncRelayCache.proxyFrames.has(p.slotId) ||
          syncRelayCache.proxyFrames.size < MAX_CACHED_PROXY_FRAMES)
      ) {
        syncRelayCache.proxyFrames.set(p.slotId, env);
      }
    }
  }
}

function sendCachedSyncStateTo(ws: WebSocket) {
  const sendSafe = (env: ValidSyncEnvelope | null) => {
    if (!env || ws.readyState !== WebSocket.OPEN) return;
    ws.send(JSON.stringify(env));
  };
  sendSafe(syncRelayCache.snapshot);
  sendSafe(syncRelayCache.program);
  sendSafe(syncRelayCache.preview);
  sendSafe(syncRelayCache.runtime);
  for (const frameEnv of syncRelayCache.proxyFrames.values()) {
    sendSafe(frameEnv);
  }
}

function relaySyncEnvelope(env: ValidSyncEnvelope, sender: WebSocket) {
  const data = JSON.stringify(env);
  for (const client of syncWss.clients) {
    if (client !== sender && client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

server.on('upgrade', (req, socket, head) => {
  let reqUrl: URL;
  try {
    reqUrl = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
  } catch {
    socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
    socket.destroy();
    return;
  }

  if (reqUrl.pathname === '/sync') {
    if (!isSyncOriginAllowed(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!isSyncAuthorized(req, reqUrl)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    syncWss.handleUpgrade(req, socket, head, (ws) => {
      syncWss.emit('connection', ws, req);
    });
    return;
  }

  if (reqUrl.pathname === '/proxy') {
    if (!isSyncOriginAllowed(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!isSyncAuthorized(req, reqUrl)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\n\r\n');
      socket.destroy();
      return;
    }
    const slotParam = parsePositiveInt(reqUrl.searchParams.get('slot') || '');
    if (!slotParam) {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }
    proxyWss.handleUpgrade(req, socket, head, (ws) => {
      proxyWss.emit('connection', ws, req, slotParam);
    });
    return;
  }

  wss.handleUpgrade(req, socket, head, (ws) => {
    wss.emit('connection', ws, req);
  });
});

proxyWss.on('connection', (ws: WebSocket, _req: http.IncomingMessage, slotId: number) => {
  airLog.write('proxy', 'info', `Proxy ingest WS connected for slot ${slotId}`);
  ws.on('message', (data, isBinary) => {
    if (!isBinary) return;
    const buf = Buffer.isBuffer(data) ? data : Buffer.from(data as ArrayBuffer);
    const result = proxyHub.ingest(slotId, buf);
    if ('error' in result) {
      ws.send(JSON.stringify({ ok: false, error: result.error }));
      return;
    }
    broadcast({
      type: 'PROXY_FRAME',
      slotId,
      dataUrl: result.record.dataUrl,
      updatedAt: result.record.updatedAt,
    });
  });
});

syncWss.on('connection', (ws) => {
  broadcastLog('sys', `Output /sync client connected (${syncWss.clients.size} total)`);

  ws.on('message', (raw) => {
    let parsed: unknown;
    try {
      parsed = JSON.parse(String(raw));
    } catch {
      return;
    }
    if (!isValidSyncEnvelope(parsed)) return;

    const cleanEnvelope: ValidSyncEnvelope = {
      protocolVersion: 1,
      sessionId: parsed.sessionId,
      sourceId: parsed.sourceId,
      channel: parsed.channel,
      seq: parsed.seq,
      ts: parsed.ts,
      type: parsed.type,
      payload: parsed.payload,
    };

    cacheSyncEnvelope(cleanEnvelope);
    if (cleanEnvelope.type === 'SYNC_REQUEST') {
      sendCachedSyncStateTo(ws);
    }
    relaySyncEnvelope(cleanEnvelope, ws);
  });

  ws.on('close', () => {
    broadcastLog('sys', `Output /sync client disconnected (${syncWss.clients.size} remaining)`);
  });
});

function broadcast(payload: unknown) {
  const data = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === WebSocket.OPEN) {
      client.send(data);
    }
  }
}

function broadcastStatus() {
  broadcast({
    type: 'STATUS',
    casparConnected: amcp.connected,
    casparHost: CASPAR_HOST,
    casparPort: CASPAR_PORT,
    lastError: amcp.lastError,
    queueDepth: amcp.queueDepth,
    osc: oscListener.getStatus(),
    failover: failover.getStatus(),
  });
}

function broadcastLog(direction: 'in' | 'out' | 'sys', message: string) {
  broadcast({
    type: 'LOG',
    direction,
    message,
    timestamp: new Date().toISOString(),
  });
  const level = /error|failed|unauthorized|blocked/i.test(message) ? 'warn' : 'info';
  airLog.write('status', level, message, { direction });
  const prefix = direction === 'out' ? '>>' : direction === 'in' ? '<<' : '**';
  console.log(`[bridge] ${prefix} ${message}`);
}

const failover = new FailoverController({
  mainHost: CASPAR_HOST,
  mainPort: CASPAR_PORT,
  backupHost: CASPAR_BACKUP_HOST || null,
  backupPort: CASPAR_BACKUP_PORT,
  autoFailover: CASPAR_AUTO_FAILOVER,
});

// Throttled OSC audio telemetry relay (~10Hz max) so meters stay crisp without flooding WS
const pendingSlotLevels = new Map<string, number>();
const pendingSourceLevels = new Map<string, number>();
let oscFlushTimer: NodeJS.Timeout | null = null;

function flushOscLevels() {
  oscFlushTimer = null;
  if (pendingSlotLevels.size > 0) {
    const levels: Record<string, number> = {};
    pendingSlotLevels.forEach((v, k) => { levels[k] = v; });
    pendingSlotLevels.clear();
    broadcast({ type: 'AUDIO_LEVELS', levels });
  }
  if (pendingSourceLevels.size > 0) {
    const levels: Record<string, number> = {};
    pendingSourceLevels.forEach((v, k) => { levels[k] = v; });
    pendingSourceLevels.clear();
    broadcast({ type: 'AUDIO_SOURCE_LEVELS', levels });
  }
}

function handleOscReadings(readings: CasparAudioReading[]) {
  if (readings.length === 0) return;
  const slots = lastProgramPayload?.slots ?? [];
  const baseLayer = lastProgramPayload?.output?.baseLayer ?? 10;

  for (const reading of readings) {
    if (reading.layer === null) continue;
    const layerKey = `${reading.channel}-${reading.layer}`;
    const activeSrc = activeLayerSources.get(layerKey);
    if (activeSrc?.startsWith('AUDIO:')) {
      const srcName = activeSrc.slice(6).toUpperCase().slice(0, 64);
      if (srcName) pendingSourceLevels.set(srcName, reading.level);
      continue;
    }

    const matchedSlot = slots.find((s, idx) => (s.layer || baseLayer + idx) === reading.layer);
    if (matchedSlot) {
      pendingSlotLevels.set(String(matchedSlot.id), reading.level);
      if (matchedSlot.ndiSource) {
        pendingSourceLevels.set(matchedSlot.ndiSource.toUpperCase().slice(0, 64), reading.level);
      }
    }
  }

  if (!oscFlushTimer && (pendingSlotLevels.size > 0 || pendingSourceLevels.size > 0)) {
    oscFlushTimer = setTimeout(flushOscLevels, 100);
    oscFlushTimer.unref();
  }
}

const oscListener = new CasparOscListener({
  host: OSC_HOST,
  port: OSC_PORT,
  onReadings: handleOscReadings,
  onLog: (level, msg) => airLog.write('osc', level, msg),
});

async function reconcileMainAfterReconnect() {
  if (!lastProgramPayload || !amcp.connected || reconcilingMain) return;
  reconcilingMain = true;
  try {
    const ch = Math.round(clamp(lastProgramPayload.output?.channel, 1, 16, DEFAULT_CHANNEL));
    const reply = await amcp.send(`INFO ${ch}`);
    const actualLayers = parseCasparInfoLayers(reply);
    const plan = planReconciliationAmcp(lastProgramPayload, actualLayers, activeLayerSources, DEFAULT_CHANNEL);

    for (const item of plan.commands) {
      await amcp.send(item.cmd);
      if (item.trackLayerKey) {
        if (item.trackSource === null) activeLayerSources.delete(item.trackLayerKey);
        else if (typeof item.trackSource === 'string') activeLayerSources.set(item.trackLayerKey, item.trackSource);
      }
    }
    await amcp.send(plan.cgUpdateCommand).catch(() => {});

    airLog.write('reconcile', 'info', `State reconciled on CH${ch}`, {
      channel: ch,
      actualLayerCount: actualLayers.size,
      missingLayers: plan.missingLayers,
      commandCount: plan.commands.length,
    });
    broadcastLog(
      'sys',
      `Reconciled CH${ch}: restored ${plan.missingLayers.length} missing layer(s)`,
    );
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    airLog.write('reconcile', 'warn', `State reconciliation failed: ${msg}`);
  } finally {
    reconcilingMain = false;
  }
}

const amcp = new AmcpClient(
  CASPAR_HOST,
  CASPAR_PORT,
  broadcastStatus,
  broadcastLog,
  (connected, isReconnect, error) => {
    failover.setConnectionState('main', connected, error);
    if (connected && isReconnect && lastProgramPayload) {
      void reconcileMainAfterReconnect();
    }
  },
  'MAIN',
);

const backupAmcp = CASPAR_BACKUP_HOST
  ? new AmcpClient(
      CASPAR_BACKUP_HOST,
      CASPAR_BACKUP_PORT,
      broadcastStatus,
      broadcastLog,
      (connected, _isReconnect, error) => {
        failover.setConnectionState('backup', connected, error);
      },
      'BACKUP',
    )
  : null;

function scheduleAutoOutIfNeeded(payload: SceneTakePayload, channel: number, overlayLayer: number) {
  clearAutoOutTimer();
  const autoOutSeconds = clamp(payload.output?.autoOutSeconds, 0, 120, 0);
  if (!payload.showAllNames || autoOutSeconds <= 0) return;

  autoOutTimer = setTimeout(() => {
    autoOutTimer = null;
    const hidePayload = JSON.stringify({
      layout: String(payload.layout ?? ''),
      showAllNames: false,
      visibleNames: [],
    }).replace(/[\r\n]/g, ' ');
    const escaped = hidePayload.replace(/\\/g, '\\\\').replace(/"/g, '\\"');
    const cmd = `CG ${channel}-${overlayLayer} UPDATE 1 "${escaped}"`;
    if (amcp.connected) void amcp.send(cmd).catch(() => {});
    if (backupAmcp?.connected) void backupAmcp.send(cmd).catch(() => {});
    broadcast({ type: 'AUTO_OUT_FIRED', channel, overlayLayer, afterSeconds: autoOutSeconds });
    airLog.write('auto_out', 'info', `Server Auto-Out fired on CH${channel}-L${overlayLayer}`, {
      afterSeconds: autoOutSeconds,
    });
  }, Math.round(autoOutSeconds * 1000));
  autoOutTimer.unref();
}

async function executeSceneTake(payload: SceneTakePayload) {
  if (!Array.isArray(payload.slots)) {
    throw new Error('Invalid SCENE_TAKE payload: missing slots array');
  }

  lastProgramPayload = payload;
  const plan = planSceneTakeAmcp(payload, activeLayerSources, DEFAULT_CHANNEL);
  const overlayLayer = Math.round(clamp(payload.output?.overlayLayer, 1, 999, 30));

  let mainOk = false;
  let mainError: string | null = null;
  let backupOk: boolean | undefined;
  let backupError: string | null = null;

  const runOnMain = async () => {
    for (const item of plan.commands) {
      await amcp.send(item.cmd);
      if (item.trackLayerKey) {
        if (item.trackSource === null) {
          activeLayerSources.delete(item.trackLayerKey);
        } else if (typeof item.trackSource === 'string') {
          activeLayerSources.set(item.trackLayerKey, item.trackSource);
        }
      }
    }
    await amcp.send(plan.cgUpdateCommand).catch(() => {});
    mainOk = true;
  };

  const runOnBackup = async () => {
    if (!backupAmcp) return;
    try {
      for (const item of plan.commands) {
        await backupAmcp.send(item.cmd);
      }
      await backupAmcp.send(plan.cgUpdateCommand).catch(() => {});
      backupOk = true;
    } catch (err) {
      backupOk = false;
      backupError = err instanceof Error ? err.message : String(err);
    }
  };

  try {
    await Promise.all([
      runOnMain().catch((err) => {
        mainOk = false;
        mainError = err instanceof Error ? err.message : String(err);
      }),
      runOnBackup(),
    ]);
  } finally {
    failover.recordBatchOutcome({ mainOk, backupOk, mainError, backupError });
  }

  // Update authoritative reverse Tally table for external libNDI watchers
  lastProgramChannel = plan.channel;
  programTally.clear();
  for (const slot of payload.slots) {
    programTally.set(slot.id, {
      ndiSource: String(slot.ndiSource ?? ''),
      state: slot.state,
      enabled: Boolean(slot.enabled),
    });
  }
  broadcast({ type: 'TALLY_UPDATE', ...buildTallySnapshot() });

  scheduleAutoOutIfNeeded(payload, plan.channel, overlayLayer);

  airLog.write('take', mainOk || backupOk ? 'info' : 'error', `SCENE_TAKE CH${plan.channel}`, {
    channel: plan.channel,
    slotCount: payload.slots.length,
    commandCount: plan.commands.length,
    mainOk,
    ...(backupAmcp ? { backupOk } : {}),
  });

  if (!mainOk && !backupOk) {
    throw new Error(mainError || 'Both main and backup CasparCG nodes rejected SCENE_TAKE');
  }
}

async function listSources(): Promise<string[]> {
  const sources = new Set<string>();
  const envList = (process.env.NDI_SOURCES || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  envList.forEach((s) => sources.add(s));

  if (amcp.connected) {
    try {
      const reply = await amcp.send('CLS');
      const lines = reply.split('\n').slice(1);
      for (const line of lines) {
        const match = line.match(/"([^"]+)"/);
        if (match?.[1]) sources.add(match[1]);
      }
    } catch {
      // Return env/discovered list even if CLS is unsupported
    }
  }

  return Array.from(sources);
}

wss.on('connection', (ws) => {
  let wsAuthenticated = !BRIDGE_API_TOKEN;
  broadcastLog('sys', 'Spliter UI connected to local bridge');
  ws.send(
    JSON.stringify({
      type: 'STATUS',
      casparConnected: amcp.connected,
      casparHost: CASPAR_HOST,
      casparPort: CASPAR_PORT,
      lastError: amcp.lastError,
      queueDepth: amcp.queueDepth,
    }),
  );

  ws.on('message', async (raw) => {
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(String(raw));
    } catch {
      ws.send(JSON.stringify({ type: 'ERROR', message: 'Invalid JSON payload' }));
      return;
    }

    const seq = typeof msg.seq === 'number' && Number.isFinite(msg.seq) ? msg.seq : undefined;
    const ack = (ok: boolean, error?: string) => {
      if (seq !== undefined) {
        ws.send(JSON.stringify({ type: 'ACK', seq, ok, ...(error ? { error } : {}) }));
      }
    };

    try {
      if (msg.type === 'AUTH') {
        const candidate = typeof msg.token === 'string' ? msg.token.trim() : '';
        if (!BRIDGE_API_TOKEN || (candidate && timingSafeTokenMatch(candidate, BRIDGE_API_TOKEN))) {
          wsAuthenticated = true;
          ack(true);
        } else {
          wsAuthenticated = false;
          ack(false, 'Unauthorized: invalid bridge token');
          ws.send(JSON.stringify({ type: 'ERROR', message: 'Unauthorized: invalid bridge token' }));
        }
        return;
      }

      if (msg.type === 'PING') {
        ws.send(
          JSON.stringify({
            type: 'STATUS',
            casparConnected: amcp.connected,
            casparHost: CASPAR_HOST,
            casparPort: CASPAR_PORT,
            lastError: amcp.lastError,
            queueDepth: amcp.queueDepth,
          }),
        );
        ack(true);
        return;
      }

      if (!wsAuthenticated) {
        ack(false, 'Unauthorized: send AUTH first');
        ws.send(JSON.stringify({ type: 'ERROR', message: 'Unauthorized: bridge token required' }));
        return;
      }

      if (msg.type === 'LIST_SOURCES') {
        const sources = await listSources();
        ws.send(JSON.stringify({ type: 'SOURCES', sources }));
        ack(true);
      } else if (msg.type === 'STATE_SYNC' && msg.state && typeof msg.state === 'object') {
        const rawState = msg.state as Record<string, unknown>;
        latestUiState = {
          layout: String(rawState.layout ?? ''),
          heroSlotId: typeof rawState.heroSlotId === 'number' ? rawState.heroSlotId : null,
          isDirty: Boolean(rawState.isDirty),
          directMode: Boolean(rawState.directMode),
          presets: Array.isArray(rawState.presets)
            ? rawState.presets.slice(0, 50).map((p: Record<string, unknown>, i) => ({
                index: i + 1,
                id: String(p?.id ?? ''),
                name: String(p?.name ?? '').slice(0, 80),
              }))
            : [],
          slots: Array.isArray(rawState.slots)
            ? rawState.slots.slice(0, 32).map((sl: Record<string, unknown>) => ({
                id: Math.round(clamp(sl?.id, 1, 999, 1)),
                name: String(sl?.name ?? '').slice(0, 80),
                enabled: Boolean(sl?.enabled),
                audioMode:
                  sl?.audioMode === 'on' || sl?.audioMode === 'mute' ? sl.audioMode : 'afv',
                signalStatus: String(sl?.signalStatus ?? 'online').slice(0, 24),
                isHero: Boolean(sl?.isHero),
              }))
            : [],
          updatedAt: new Date().toISOString(),
        };
        ack(true);
      } else if (msg.type === 'SCENE_TAKE') {
        await executeSceneTake(msg as unknown as SceneTakePayload);
        ack(true);
      } else if (msg.type === 'CLEAR_CHANNEL') {
        const ch = Math.round(clamp(msg.channel, 1, 16, DEFAULT_CHANNEL));
        clearAutoOutTimer();
        lastProgramPayload = null;
        await amcp.send(`CLEAR ${ch}`);
        if (backupAmcp?.connected) {
          await backupAmcp.send(`CLEAR ${ch}`).catch(() => {});
        }
        for (const key of Array.from(activeLayerSources.keys())) {
          if (key.startsWith(`${ch}-`)) activeLayerSources.delete(key);
        }
        broadcastLog('sys', `Cleared CasparCG Channel ${ch}`);
        ack(true);
      } else if (msg.type === 'SET_AUDIO') {
        const ch = Math.round(clamp(msg.channel, 1, 16, DEFAULT_CHANNEL));
        const layer = Math.round(clamp(msg.layer, 1, 999, 10));
        const vol = clamp(msg.volume, 0, 1.5, 0);
        const fade = Math.round(clamp(msg.fadeFrames, 0, 30, 6));
        await amcp.send(`MIXER ${ch}-${layer} VOLUME ${fmt(vol)} ${fade} LINEAR`);
        ack(true);
      } else if (msg.type === 'RAW_AMCP' && typeof msg.command === 'string') {
        if (!RAW_AMCP_ALLOWED) {
          airLog.write('raw_amcp_blocked', 'warn', 'Blocked RAW_AMCP command outside Maintenance Mode');
          ack(false, 'RAW_AMCP disabled unless BRIDGE_MAINTENANCE_MODE=1');
          ws.send(
            JSON.stringify({
              type: 'ERROR',
              message: 'RAW_AMCP is disabled outside Maintenance Mode',
            }),
          );
          return;
        }
        airLog.write('raw_amcp', 'warn', `RAW_AMCP executed`, { length: msg.command.length });
        await amcp.send(msg.command);
        ack(true);
      } else {
        ack(false, `Unknown command: ${String(msg.type)}`);
        ws.send(JSON.stringify({ type: 'ERROR', message: `Unknown command: ${String(msg.type)}` }));
      }
    } catch (err) {
      const text = err instanceof Error ? err.message : String(err);
      airLog.write('command_error', 'error', text);
      broadcastLog('sys', `Command error: ${text}`);
      ack(false, text);
      ws.send(JSON.stringify({ type: 'ERROR', message: text }));
    }
  });
});

const rssMetricsTimer = setInterval(() => {
  const mem = process.memoryUsage();
  airLog.write('metrics', 'info', 'Bridge memory snapshot', {
    rssBytes: mem.rss,
    heapUsedBytes: mem.heapUsed,
    queueDepth: amcp.queueDepth,
    uiClients: wss.clients.size,
    syncClients: syncWss.clients.size,
    oscPackets: oscListener.packetCount,
  });
}, 5 * 60 * 1000);
rssMetricsTimer.unref();

server.listen(BRIDGE_PORT, BRIDGE_HOST, () => {
  airLog.write('boot', 'info', 'SPLITER Bridge started', {
    host: BRIDGE_HOST,
    port: BRIDGE_PORT,
    casparHost: CASPAR_HOST,
    casparPort: CASPAR_PORT,
    backupHost: CASPAR_BACKUP_HOST || null,
    oscEnabled: OSC_ENABLED,
    oscPort: OSC_PORT,
    mosEnabled: MOS_ENABLED,
    mosPort: MOS_PORT,
    authRequired: Boolean(BRIDGE_API_TOKEN),
    maintenanceMode: RAW_AMCP_ALLOWED,
  });
  console.log(`[bridge] WebSocket listening on ws://${BRIDGE_HOST}:${BRIDGE_PORT}`);
  console.log(`[bridge] Sync relay listening on ws://${BRIDGE_HOST}:${BRIDGE_PORT}/sync`);
  console.log(`[bridge] Proxy ingest WS listening on ws://${BRIDGE_HOST}:${BRIDGE_PORT}/proxy?slot=1`);
  console.log(`[bridge] Target CasparCG AMCP at ${CASPAR_HOST}:${CASPAR_PORT}`);
  if (CASPAR_BACKUP_HOST) {
    console.log(`[bridge] Backup CasparCG AMCP at ${CASPAR_BACKUP_HOST}:${CASPAR_BACKUP_PORT} (autoFailover=${CASPAR_AUTO_FAILOVER})`);
  }
  console.log(`[bridge] Air-Log directory: ${airLog.logDir}`);
  if (TOKEN_RESOLUTION.autoGenerated) {
    console.log('[bridge] Security: Auto-generated CSPRNG BRIDGE_API_TOKEN is active.');
  }
  if (!RAW_AMCP_ALLOWED) {
    console.log('[bridge] Security: RAW_AMCP disabled (set BRIDGE_MAINTENANCE_MODE=1 to enable).');
  }
  amcp.start();
  backupAmcp?.start();
  if (OSC_ENABLED) {
    oscListener.start();
  }
  if (MOS_ENABLED) {
    mosAdapter.start();
  }
});

const shutdown = (signal: string) => {
  airLog.write('shutdown', 'info', `Bridge shutting down (${signal})`);
  clearAutoOutTimer();
  clearInterval(rssMetricsTimer);
  if (oscFlushTimer) clearTimeout(oscFlushTimer);
  oscListener.stop();
  mosAdapter.stop();
  proxyHub.closeAllStreams();
  proxyWss.close();
  amcp.stop();
  backupAmcp?.stop();
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 2000).unref();
};

process.on('SIGINT', () => shutdown('SIGINT'));
process.on('SIGTERM', () => shutdown('SIGTERM'));
