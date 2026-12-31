import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const IS_PROD = process.env.NODE_ENV === 'production';

const MAX_SYNC_PAYLOAD_BYTES = 2 * 1024 * 1024;
const MAX_CACHED_PROXY_FRAMES = 32;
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

const EXTRA_ALLOWED_ORIGINS = new Set(
  (process.env.SYNC_ALLOWED_ORIGINS || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean),
);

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

function isOriginAllowed(req: http.IncomingMessage): boolean {
  const origin = req.headers.origin;
  // Non-browser clients (OBS/CasparCG/Node) may omit Origin
  if (typeof origin !== 'string' || !origin) return true;
  if (EXTRA_ALLOWED_ORIGINS.has(origin)) return true;

  const host = req.headers.host;
  if (typeof host === 'string' && host) {
    try {
      const originUrl = new URL(origin);
      // Allow strict same-host origin (handles http/https and reverse proxies cleanly)
      if (originUrl.host === host) return true;
      const fwdHost = req.headers['x-forwarded-host'];
      if (typeof fwdHost === 'string' && originUrl.host === fwdHost.split(',')[0].trim()) {
        return true;
      }
    } catch {
      return false;
    }
  }
  return false;
}

interface SyncRelayCache {
  sessionId: string | null;
  snapshot: string | null;
  program: string | null;
  preview: string | null;
  runtime: string | null;
  proxyFrames: Map<number, string>;
}

interface ActiveLeaderInfo {
  ws: WebSocket;
  sourceId: string;
  sessionId: string;
  lastSeenAt: number;
}

const LEADER_STALE_MS = 10_000;
let activeLeader: ActiveLeaderInfo | null = null;

const syncCache: SyncRelayCache = {
  sessionId: null,
  snapshot: null,
  program: null,
  preview: null,
  runtime: null,
  proxyFrames: new Map(),
};

function broadcastLeaderStatus(syncWss: WebSocketServer) {
  const payload = JSON.stringify({
    protocolVersion: SYNC_PROTOCOL_VERSION,
    sessionId: activeLeader?.sessionId ?? 'server',
    sourceId: 'sync-server',
    channel: 'control',
    seq: Date.now(),
    ts: Date.now(),
    type: 'LEADER_STATUS',
    payload: {
      activeLeaderSourceId: activeLeader?.sourceId ?? null,
      activeLeaderSessionId: activeLeader?.sessionId ?? null,
      ts: Date.now(),
    },
  });
  syncWss.clients.forEach((client) => {
    if (client.readyState === WebSocket.OPEN) {
      client.send(payload);
    }
  });
}

function setActiveLeader(
  syncWss: WebSocketServer,
  ws: WebSocket,
  sourceId: string,
  sessionId: string,
  forceNotify = false,
) {
  const changed =
    !activeLeader ||
    activeLeader.sourceId !== sourceId ||
    activeLeader.sessionId !== sessionId;
  activeLeader = { ws, sourceId, sessionId, lastSeenAt: Date.now() };
  if (changed || forceNotify) {
    broadcastLeaderStatus(syncWss);
  }
}

function isLeaderEnvelope(e: ValidSyncEnvelope): boolean {
  if (
    e.type === 'LEADER_CLAIM' ||
    e.type === 'SYNC_SNAPSHOT' ||
    e.type === 'PGM_TRANSITION' ||
    e.type === 'PVW_UPDATE' ||
    e.type === 'RUNTIME_UPDATE' ||
    e.type === 'PROXY_FRAME'
  ) {
    return true;
  }
  if (e.type === 'HEARTBEAT') {
    const hb = e.payload as { role?: unknown } | null;
    return hb?.role === 'leader';
  }
  return false;
}

function cacheSyncEnvelope(envelope: ValidSyncEnvelope, serialized: string) {
  if (
    envelope.type === 'SYNC_SNAPSHOT' &&
    syncCache.sessionId &&
    syncCache.sessionId !== envelope.sessionId
  ) {
    syncCache.program = null;
    syncCache.preview = null;
    syncCache.runtime = null;
    syncCache.proxyFrames.clear();
  }

  switch (envelope.type) {
    case 'SYNC_SNAPSHOT':
      syncCache.sessionId = envelope.sessionId;
      syncCache.snapshot = serialized;
      break;
    case 'PGM_TRANSITION':
      syncCache.sessionId = envelope.sessionId;
      syncCache.program = serialized;
      break;
    case 'PVW_UPDATE':
      syncCache.sessionId = envelope.sessionId;
      syncCache.preview = serialized;
      break;
    case 'RUNTIME_UPDATE':
      syncCache.sessionId = envelope.sessionId;
      syncCache.runtime = serialized;
      break;
    case 'PROXY_FRAME': {
      const payload = envelope.payload as { slotId?: unknown; dataUrl?: unknown; clearAll?: unknown } | null;
      if (!payload || typeof payload !== 'object') break;
      if (payload.clearAll) {
        syncCache.proxyFrames.clear();
        break;
      }
      if (typeof payload.slotId !== 'number' || !Number.isInteger(payload.slotId)) break;
      if (payload.dataUrl === null) {
        syncCache.proxyFrames.delete(payload.slotId);
      } else if (typeof payload.dataUrl === 'string' && payload.dataUrl.length > 0) {
        if (!syncCache.proxyFrames.has(payload.slotId) && syncCache.proxyFrames.size >= MAX_CACHED_PROXY_FRAMES) {
          const oldestKey = syncCache.proxyFrames.keys().next().value;
          if (typeof oldestKey === 'number') syncCache.proxyFrames.delete(oldestKey);
        }
        syncCache.proxyFrames.set(payload.slotId, serialized);
      }
      break;
    }
    default:
      break;
  }
}

function sendCachedStateToSocket(ws: WebSocket) {
  if (ws.readyState !== WebSocket.OPEN) return;
  if (syncCache.snapshot) ws.send(syncCache.snapshot);
  if (syncCache.program) ws.send(syncCache.program);
  if (syncCache.preview) ws.send(syncCache.preview);
  if (syncCache.runtime) ws.send(syncCache.runtime);
  syncCache.proxyFrames.forEach((serialized) => {
    if (ws.readyState === WebSocket.OPEN) ws.send(serialized);
  });
}

async function startServer() {
  const app = express();
  const server = http.createServer(app);

  // Built-in same-origin WebSocket relay for independent PVW/PGM output windows
  const syncWss = new WebSocketServer({
    noServer: true,
    maxPayload: MAX_SYNC_PAYLOAD_BYTES,
  });

  syncWss.on('connection', (ws) => {
    sendCachedStateToSocket(ws);
    // Tell newly joined client who the active leader is immediately
    ws.send(
      JSON.stringify({
        protocolVersion: SYNC_PROTOCOL_VERSION,
        sessionId: activeLeader?.sessionId ?? 'server',
        sourceId: 'sync-server',
        channel: 'control',
        seq: Date.now(),
        ts: Date.now(),
        type: 'LEADER_STATUS',
        payload: {
          activeLeaderSourceId: activeLeader?.sourceId ?? null,
          activeLeaderSessionId: activeLeader?.sessionId ?? null,
          ts: Date.now(),
        },
      }),
    );

    ws.on('close', () => {
      if (activeLeader?.ws === ws) {
        activeLeader = null;
        broadcastLeaderStatus(syncWss);
      }
    });

    ws.on('message', (data, isBinary) => {
      if (isBinary) return;
      const text = typeof data === 'string' ? data : data.toString('utf8');
      if (Buffer.byteLength(text, 'utf8') > MAX_SYNC_PAYLOAD_BYTES) return;

      let parsed: unknown;
      try {
        parsed = JSON.parse(text);
      } catch {
        return;
      }
      if (!isValidSyncEnvelope(parsed)) return;

      const leaderFresh =
        activeLeader &&
        activeLeader.ws.readyState === WebSocket.OPEN &&
        Date.now() - activeLeader.lastSeenAt < LEADER_STALE_MS;

      if (parsed.type === 'LEADER_CLAIM') {
        setActiveLeader(syncWss, ws, parsed.sourceId, parsed.sessionId, true);
        return;
      }

      if (parsed.type === 'SYNC_REQUEST') {
        // Route SYNC_REQUEST strictly to the single active leader to avoid stale tab races
        if (leaderFresh && activeLeader && activeLeader.ws !== ws) {
          activeLeader.ws.send(JSON.stringify(parsed));
        } else {
          sendCachedStateToSocket(ws);
        }
        return;
      }

      if (isLeaderEnvelope(parsed)) {
        const hb = parsed.payload as { claim?: unknown } | null;
        const explicitClaim = parsed.type === 'HEARTBEAT' && hb?.claim === true;
        const isCurrentLeader = activeLeader?.sourceId === parsed.sourceId;
        const isUserMutation =
          parsed.type === 'PGM_TRANSITION' || parsed.type === 'PVW_UPDATE';

        if (!leaderFresh || isCurrentLeader || explicitClaim || isUserMutation) {
          setActiveLeader(syncWss, ws, parsed.sourceId, parsed.sessionId);
        } else {
          // Ignore stale background leader snapshots/heartbeats so they never overwrite standalone outputs
          return;
        }
      }

      const serialized = JSON.stringify(parsed);
      cacheSyncEnvelope(parsed, serialized);

      // Relay to all other clients without self-echo
      syncWss.clients.forEach((client) => {
        if (client !== ws && client.readyState === WebSocket.OPEN) {
          client.send(serialized);
        }
      });
    });
  });

  server.on('upgrade', (req, socket, head) => {
    let pathname = '/';
    try {
      const parsed = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      pathname = parsed.pathname;
    } catch {
      socket.write('HTTP/1.1 400 Bad Request\r\n\r\n');
      socket.destroy();
      return;
    }

    if (pathname !== '/sync') {
      // Leave non-/sync upgrades untouched (e.g. if Vite HMR is ever enabled)
      return;
    }

    if (!isOriginAllowed(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\n\r\n');
      socket.destroy();
      return;
    }

    syncWss.handleUpgrade(req, socket, head, (ws) => {
      syncWss.emit('connection', ws, req);
    });
  });

  // Lightweight sync health endpoint for UI diagnostics
  app.get('/api/sync/status', (_req, res) => {
    res.json({
      clients: syncWss.clients.size,
      activeLeaderSourceId: activeLeader?.sourceId ?? null,
      activeLeaderSessionId: activeLeader?.sessionId ?? null,
      hasSnapshot: Boolean(syncCache.snapshot),
      hasProgram: Boolean(syncCache.program),
      hasPreview: Boolean(syncCache.preview),
      cachedProxyFrames: syncCache.proxyFrames.size,
    });
  });

  if (IS_PROD) {
    const distDir = process.env.STATIC_DIR
      ? path.resolve(process.env.STATIC_DIR)
      : path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        allowedHosts: true,
        hmr: {
          server,
          path: '/__vite_hmr',
        },
        watch: process.env.DISABLE_HMR === 'true' ? null : {},
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  server.listen(PORT, HOST, () => {
    console.log(`[spliter] running at http://localhost:${PORT} (sync relay: /sync)`);
  });
}

startServer().catch((err) => {
  console.error('[spliter] failed to start server:', err);
  process.exit(1);
});
