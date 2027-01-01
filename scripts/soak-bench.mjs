#!/usr/bin/env node
/**
 * SPLITER Live Bridge Soak, Latency & Recovery Benchmark Harness.
 *
 * Tests real end-to-end `dist-server/bridge.cjs` against:
 *  - Mock CasparCG AMCP TCP server (PLAY/MIXER/CG/CLEAR/INFO)
 *  - 50 timed SCENE_TAKE commands (reports p50 / p95 / p99 latency)
 *  - Concurrent JPEG proxy uploads & MJPEG stream endpoint
 *  - Real UDP OSC audio meter packet
 *  - Real TCP MOS <roCreate> rundown injection + <roAck> validation
 *  - Simulated CasparCG disconnect + reconnect + INFO state reconciliation
 *  - Server-authoritative Auto-Out timer firing with 0 UI clients
 *
 * Usage:
 *   npm run build:desktop-server && npm run bench:bridge
 */

import net from 'node:net';
import dgram from 'node:dgram';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { WebSocket } from 'ws';

const BRIDGE_PORT = 18980;
const CASPAR_PORT = 15250;
const OSC_PORT = 16250;
const MOS_PORT = 10549;
const TOKEN = 'bench-secret-token-123456';

const MIN_JPEG = Buffer.from([
  0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46, 0x49, 0x46, 0x00, 0x01, 0x01, 0x00, 0x00, 0x01,
  0x00, 0x01, 0x00, 0x00, 0xff, 0xd9,
]);

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function percentile(sorted, p) {
  if (sorted.length === 0) return 0;
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return Number(sorted[idx].toFixed(2));
}

function buildOscFloatMessage(address, value) {
  const pad = (buf) => {
    const rem = (buf.length + 1) % 4;
    const zeros = rem === 0 ? 1 : 1 + (4 - rem);
    return Buffer.concat([buf, Buffer.alloc(zeros)]);
  };
  const valBuf = Buffer.alloc(4);
  valBuf.writeFloatBE(value, 0);
  return Buffer.concat([pad(Buffer.from(address, 'ascii')), pad(Buffer.from(',f', 'ascii')), valBuf]);
}

function createMockCasparServer() {
  const sockets = new Set();
  let infoReceivedAt = 0;
  let playAfterReconcile = 0;
  let autoOutCgSeen = false;
  let cmdCount = 0;

  const server = net.createServer((socket) => {
    sockets.add(socket);
    socket.on('error', () => {});
    socket.on('close', () => sockets.delete(socket));
    let buf = '';
    socket.on('data', (chunk) => {
      buf += chunk.toString('utf8');
      let idx = buf.indexOf('\r\n');
      while (idx !== -1) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 2);
        cmdCount += 1;
        if (line.startsWith('INFO ')) {
          infoReceivedAt = performance.now();
          socket.write(
            '201 INFO OK\r\n<channel><stage><layers><layer_10><type>ndi-producer</type></layer_10></layers></stage></channel>\r\n',
          );
        } else {
          if (infoReceivedAt > 0 && line.startsWith('PLAY ')) {
            playAfterReconcile += 1;
          }
          if (
            line.includes('CG 1-30 UPDATE') &&
            (line.includes('"showAllNames":false') || line.includes('\\"showAllNames\\":false'))
          ) {
            autoOutCgSeen = true;
          }
          socket.write('202 OK\r\n');
        }
        idx = buf.indexOf('\r\n');
      }
    });
  });

  return {
    server,
    start: () => new Promise((res) => server.listen(CASPAR_PORT, '127.0.0.1', res)),
    dropAllClients: () => {
      for (const s of sockets) s.destroy();
      sockets.clear();
    },
    stop: () =>
      new Promise((res) => {
        for (const s of sockets) s.destroy();
        server.close(() => res());
      }),
    getStats: () => ({ infoReceivedAt, playAfterReconcile, autoOutCgSeen, cmdCount }),
    resetReconcileMarkers: () => {
      infoReceivedAt = 0;
      playAfterReconcile = 0;
    },
  };
}

async function waitForHealth(url, timeoutMs = 6000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    try {
      const r = await fetch(`${url}/health`);
      if (r.ok) return await r.json();
    } catch {
      // retry
    }
    await sleep(100);
  }
  throw new Error('Bridge did not become healthy in time');
}

async function sendMosCreate(port) {
  return new Promise((resolve, reject) => {
    const client = net.connect(port, '127.0.0.1', () => {
      const xml =
        '<mos><mosID>NRCS.TEST</mosID><messageID>42</messageID><roCreate><roID>RO-BENCH-1</roID><roSlug>نشرة التجربة</roSlug><story><storyID>S1</storyID><storySlug>افتتاحية الأخبار</storySlug></story><story><storyID>S2</storyID><storySlug>مقابلة خاصة</storySlug></story></roCreate></mos>';
      client.write(xml);
    });
    let reply = '';
    client.on('data', (chunk) => {
      reply += chunk.toString('utf8');
      if (reply.includes('</mos>')) {
        client.end();
        resolve(reply);
      }
    });
    client.on('error', reject);
    setTimeout(() => {
      client.destroy();
      reject(new Error('MOS ACK timeout'));
    }, 3000);
  });
}

async function run() {
  const bridgeEntry = path.resolve(process.cwd(), 'dist-server', 'bridge.cjs');
  if (!fs.existsSync(bridgeEntry)) {
    console.error('dist-server/bridge.cjs not found. Run `npm run build:desktop-server` first.');
    process.exit(1);
  }

  const tempLogDir = fs.mkdtempSync(path.join(os.tmpdir(), 'spliter-bench-'));
  const mockCaspar = createMockCasparServer();
  await mockCaspar.start();

  const child = spawn(process.execPath, [bridgeEntry], {
    env: {
      ...process.env,
      BRIDGE_HOST: '127.0.0.1',
      BRIDGE_PORT: String(BRIDGE_PORT),
      BRIDGE_API_TOKEN: TOKEN,
      BRIDGE_REQUIRE_TOKEN: '1',
      CASPAR_HOST: '127.0.0.1',
      CASPAR_PORT: String(CASPAR_PORT),
      CASPAR_CHANNEL: '1',
      OSC_ENABLED: '1',
      OSC_HOST: '127.0.0.1',
      OSC_PORT: String(OSC_PORT),
      MOS_ENABLED: '1',
      MOS_HOST: '127.0.0.1',
      MOS_PORT: String(MOS_PORT),
      AIRLOG_DIR: tempLogDir,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const baseUrl = `http://127.0.0.1:${BRIDGE_PORT}`;
  const authHeaders = { Authorization: `Bearer ${TOKEN}` };

  try {
    await waitForHealth(baseUrl);
    // Wait for AMCP TCP connect
    let connected = false;
    for (let i = 0; i < 30; i += 1) {
      const h = await (await fetch(`${baseUrl}/health`)).json();
      if (h.casparConnected) {
        connected = true;
        break;
      }
      await sleep(100);
    }
    if (!connected) throw new Error('Bridge did not connect to mock CasparCG');

    const ws = new WebSocket(`ws://127.0.0.1:${BRIDGE_PORT}`);
    await new Promise((res, rej) => {
      ws.once('open', res);
      ws.once('error', rej);
    });

    const pendingAcks = new Map();
    let seq = 1;
    ws.on('message', (raw) => {
      try {
        const msg = JSON.parse(String(raw));
        if (msg.type === 'ACK' && pendingAcks.has(msg.seq)) {
          const { resolve, t0 } = pendingAcks.get(msg.seq);
          pendingAcks.delete(msg.seq);
          resolve({ ok: msg.ok, latencyMs: performance.now() - t0, error: msg.error });
        }
      } catch {
        // ignore
      }
    });

    const sendCmd = (payload) =>
      new Promise((resolve, reject) => {
        const id = seq++;
        const t0 = performance.now();
        pendingAcks.set(id, { resolve, t0 });
        ws.send(JSON.stringify({ ...payload, seq: id }));
        setTimeout(() => {
          if (pendingAcks.has(id)) {
            pendingAcks.delete(id);
            reject(new Error(`ACK timeout for seq ${id}`));
          }
        }, 3000);
      });

    const authAck = await sendCmd({ type: 'AUTH', token: TOKEN });
    if (!authAck.ok) throw new Error(`WS AUTH failed: ${authAck.error}`);

    const diagStart = await (await fetch(`${baseUrl}/api/v1/diagnostics`, { headers: authHeaders })).json();
    const startRssBytes = diagStart.memoryRssBytes || 0;

    // 1. Concurrent proxy upload noise while sending 50 SCENE_TAKE commands
    let proxyUploadsOk = 0;
    const proxyPromise = (async () => {
      for (let i = 0; i < 20; i += 1) {
        const res = await fetch(`${baseUrl}/api/v1/proxy/1`, {
          method: 'POST',
          headers: { ...authHeaders, 'Content-Type': 'image/jpeg' },
          body: MIN_JPEG,
        });
        if (res.ok) proxyUploadsOk += 1;
      }
    })();

    const latencies = [];
    for (let i = 0; i < 50; i += 1) {
      const ack = await sendCmd({
        type: 'SCENE_TAKE',
        layout: 'dual',
        showAllNames: true,
        output: { channel: 1, baseLayer: 10, overlayLayer: 30, autoOutSeconds: i === 49 ? 0.45 : 0 },
        slots: [
          {
            id: 1,
            name: 'Guest 1',
            ndiSource: 'CALLER-1',
            state: 'live',
            enabled: true,
            layer: 10,
            audioMode: 'on',
            rect: { x: 0, y: 0, w: 0.5, h: 1 },
          },
          {
            id: 2,
            name: 'Guest 2',
            ndiSource: 'CALLER-2',
            state: 'live',
            enabled: true,
            layer: 11,
            audioMode: 'afv',
            rect: { x: 0.5, y: 0, w: 0.5, h: 1 },
          },
        ],
      });
      if (!ack.ok) throw new Error(`SCENE_TAKE #${i} failed: ${ack.error}`);
      latencies.push(ack.latencyMs);
    }
    await proxyPromise;

    // 2. Real UDP OSC packet
    const udp = dgram.createSocket('udp4');
    const oscPacket = buildOscFloatMessage('/channel/1/stage/layer/10/audio/1/pFS', -6.0);
    await new Promise((res) => udp.send(oscPacket, OSC_PORT, '127.0.0.1', () => res()));
    udp.close();

    // 3. Real MOS TCP <roCreate>
    const mosReply = await sendMosCreate(MOS_PORT);
    const mosAckOk = mosReply.includes('<roStatus>ACK</roStatus>');
    const mosPendingRes = await (await fetch(`${baseUrl}/api/v1/mos/pending`, { headers: authHeaders })).json();

    // 4. Close UI WS completely and verify server-authoritative Auto-Out still fires
    ws.close();
    await sleep(750);

    // 5. Simulate CasparCG drop + reconnect and verify automatic INFO reconciliation
    mockCaspar.resetReconcileMarkers();
    const dropAt = performance.now();
    mockCaspar.dropAllClients();
    let reconcileMs = null;
    for (let i = 0; i < 60; i += 1) {
      if (mockCaspar.getStats().infoReceivedAt > 0) {
        reconcileMs = Math.round(mockCaspar.getStats().infoReceivedAt - dropAt);
        break;
      }
      await sleep(100);
    }

    const diagEnd = await (await fetch(`${baseUrl}/api/v1/diagnostics`, { headers: authHeaders })).json();
    const sorted = [...latencies].sort((a, b) => a - b);
    const casparStats = mockCaspar.getStats();

    const report = {
      takeCount: latencies.length,
      latencyMs: {
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        p99: percentile(sorted, 99),
        max: Number(Math.max(...sorted).toFixed(2)),
      },
      proxyUploadsOk,
      proxySlots: diagEnd.proxy?.slotCount ?? 0,
      oscPackets: diagEnd.osc?.packetCount ?? 0,
      mosAckOk,
      mosPendingCount: mosPendingRes.pending?.length ?? 0,
      autoOutFiredWithZeroUi: casparStats.autoOutCgSeen,
      reconcileMs,
      rssDeltaMB: Number(((diagEnd.memoryRssBytes - startRssBytes) / (1024 * 1024)).toFixed(2)),
      casparCmdsProcessed: casparStats.cmdCount,
    };

    console.log(JSON.stringify(report, null, 2));

    if (
      report.latencyMs.p99 >= 200 ||
      !report.mosAckOk ||
      report.mosPendingCount < 1 ||
      report.oscPackets < 1 ||
      !report.autoOutFiredWithZeroUi ||
      report.reconcileMs === null
    ) {
      process.exitCode = 1;
    }
  } finally {
    child.kill('SIGTERM');
    await sleep(300);
    if (!child.killed) child.kill('SIGKILL');
    await mockCaspar.stop();
    try {
      fs.rmSync(tempLogDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup errors
    }
  }
}

run().catch((err) => {
  console.error('[soak-bench] FAILED:', err);
  process.exit(1);
});
