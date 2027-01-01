import dgram from 'node:dgram';

/**
 * SPLITER NDI Tally & Reverse Signal Companion Worker.
 *
 * Polls the bridge's `GET /api/v1/tally` endpoint, computes tally transitions
 * (`pgm` | `pvw` | `off`) per slot/NDI source, and dispatches updates to:
 *   - stdout structured JSONL (pipe directly into a native libNDI C++/Python helper)
 *   - optional UDP Tally packets (e.g. hardware tally lights / GPI bridges)
 *
 * Usage:
 *   BRIDGE_URL=http://127.0.0.1:8080 BRIDGE_API_TOKEN=... npx tsx bridge/ndiTallyWorker.ts
 */

export type TallyColor = 'pgm' | 'pvw' | 'off';

export interface TallySlotRecord {
  id: number;
  name: string;
  ndiSource: string;
  tally: TallyColor;
  programState: 'live' | 'hold' | 'hidden';
  signalStatus: string;
}

export interface TallyDiffEvent {
  slotId: number;
  ndiSource: string;
  previous: TallyColor | null;
  current: TallyColor;
  onProgram: boolean;
  onPreview: boolean;
  ts: string;
}

/**
 * Pure diff helper comparing previous tally states against the newest snapshot.
 */
export function computeTallyDiff(
  previousMap: ReadonlyMap<number, TallyColor>,
  slots: TallySlotRecord[],
  nowIso = new Date().toISOString(),
): { nextMap: Map<number, TallyColor>; events: TallyDiffEvent[] } {
  const nextMap = new Map<number, TallyColor>();
  const events: TallyDiffEvent[] = [];

  for (const slot of slots) {
    nextMap.set(slot.id, slot.tally);
    const prev = previousMap.get(slot.id) ?? null;
    if (prev !== slot.tally) {
      events.push({
        slotId: slot.id,
        ndiSource: slot.ndiSource,
        previous: prev,
        current: slot.tally,
        onProgram: slot.tally === 'pgm',
        onPreview: slot.tally === 'pvw',
        ts: nowIso,
      });
    }
  }

  return { nextMap, events };
}

export function encodeUdpTallyPacket(ev: TallyDiffEvent): Buffer {
  // Compact 1-line JSON packet for GPI / Arduino / Companion tally receivers
  return Buffer.from(
    JSON.stringify({
      type: 'NDI_TALLY',
      slotId: ev.slotId,
      source: ev.ndiSource,
      tally: ev.current,
      pgm: ev.onProgram,
      pvw: ev.onPreview,
    }),
    'utf8',
  );
}

async function runCliWorker() {
  const baseUrl = (process.env.BRIDGE_URL || 'http://127.0.0.1:8080').replace(/\/$/, '');
  const token = (process.env.BRIDGE_API_TOKEN || '').trim();
  const pollMs = Math.max(150, Number(process.env.TALLY_POLL_MS || 500));
  const udpTarget = (process.env.TALLY_UDP_TARGET || '').trim(); // host:port

  let udpHost = '';
  let udpPort = 0;
  let udpSocket: dgram.Socket | null = null;
  if (udpTarget && udpTarget.includes(':')) {
    const [h, p] = udpTarget.split(':');
    udpHost = h.trim();
    udpPort = Number(p);
    if (udpHost && Number.isInteger(udpPort) && udpPort > 0 && udpPort <= 65535) {
      udpSocket = dgram.createSocket('udp4');
    }
  }

  let prevMap = new Map<number, TallyColor>();
  const headers: Record<string, string> = {};
  if (token) headers.Authorization = `Bearer ${token}`;

  console.error(`[ndi-tally-worker] Polling ${baseUrl}/api/v1/tally every ${pollMs}ms`);

  const tick = async () => {
    try {
      const res = await fetch(`${baseUrl}/api/v1/tally`, { headers });
      if (!res.ok) return;
      const data = (await res.json()) as { slots?: TallySlotRecord[] };
      if (!Array.isArray(data.slots)) return;

      const { nextMap, events } = computeTallyDiff(prevMap, data.slots);
      prevMap = nextMap;

      for (const ev of events) {
        process.stdout.write(`${JSON.stringify(ev)}\n`);
        if (udpSocket) {
          udpSocket.send(encodeUdpTallyPacket(ev), udpPort, udpHost);
        }
      }
    } catch {
      // Quiet retry on transient bridge disconnect
    }
  };

  const timer = setInterval(() => void tick(), pollMs);
  void tick();

  const stop = () => {
    clearInterval(timer);
    if (udpSocket) udpSocket.close();
    process.exit(0);
  };
  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
}

// Execute only when launched directly (never during unit tests)
const isDirectRun =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.endsWith('ndiTallyWorker.ts');

if (isDirectRun) {
  void runCliWorker();
}
