import dgram from 'node:dgram';

/**
 * Pure OSC 1.0 packet & bundle decoder tailored for CasparCG telemetry
 * (default UDP port 6250) plus an optional UDP listener with safe fallback.
 */

export interface OscMessage {
  address: string;
  args: Array<number | string>;
}

export interface CasparAudioReading {
  channel: number;
  layer: number | null;
  level: number; // normalized 0..100 for SPLITER audioMeters / Auto-Hero
  dbfs: number;
  kind: 'pFS' | 'dBFS' | 'volume';
}

const MAX_OSC_PACKET_BYTES = 65_536;
const MAX_OSC_BUNDLE_DEPTH = 4;

/**
 * Converts a linear amplitude ratio (0..1+) or dBFS value into a smooth
 * broadcast meter percentage (0..100) using -60dBFS floor to 0dBFS ceiling.
 */
export function dbfsToNormalizedMeter(dbfs: number): number {
  if (!Number.isFinite(dbfs)) return 0;
  if (dbfs <= -60) return 0;
  if (dbfs >= 0) return 100;
  return Math.round(((dbfs + 60) / 60) * 100);
}

export function linearAmplitudeToNormalizedMeter(amp: number): number {
  if (!Number.isFinite(amp) || amp <= 0.0001) return 0;
  const clamped = Math.min(2, amp);
  const dbfs = 20 * Math.log10(clamped);
  return dbfsToNormalizedMeter(dbfs);
}

function readPaddedString(buf: Buffer, offset: number): { value: string; nextOffset: number } | null {
  if (offset >= buf.length) return null;
  const nul = buf.indexOf(0, offset);
  if (nul === -1) return null;
  const value = buf.toString('utf8', offset, nul);
  const rawLen = nul - offset + 1;
  const paddedLen = Math.ceil(rawLen / 4) * 4;
  const nextOffset = offset + paddedLen;
  if (nextOffset > buf.length) return null;
  return { value, nextOffset };
}

export function parseOscMessage(buf: Buffer, start = 0, end = buf.length): OscMessage | null {
  if (end - start < 4 || end - start > MAX_OSC_PACKET_BYTES) return null;
  const slice = buf.subarray(start, end);
  const addr = readPaddedString(slice, 0);
  if (!addr || !addr.value.startsWith('/')) return null;

  if (addr.nextOffset >= slice.length) {
    return { address: addr.value, args: [] };
  }

  const tagStr = readPaddedString(slice, addr.nextOffset);
  if (!tagStr || !tagStr.value.startsWith(',')) {
    return null;
  }

  const tags = tagStr.value.slice(1);
  let cursor = tagStr.nextOffset;
  const args: Array<number | string> = [];

  for (let i = 0; i < tags.length; i += 1) {
    const tag = tags[i];
    if (tag === 'f') {
      if (cursor + 4 > slice.length) return null;
      const val = slice.readFloatBE(cursor);
      args.push(Number.isFinite(val) ? val : 0);
      cursor += 4;
    } else if (tag === 'i') {
      if (cursor + 4 > slice.length) return null;
      args.push(slice.readInt32BE(cursor));
      cursor += 4;
    } else if (tag === 'd') {
      if (cursor + 8 > slice.length) return null;
      const val = slice.readDoubleBE(cursor);
      args.push(Number.isFinite(val) ? val : 0);
      cursor += 8;
    } else if (tag === 'h') {
      if (cursor + 8 > slice.length) return null;
      args.push(Number(slice.readBigInt64BE(cursor)));
      cursor += 8;
    } else if (tag === 's') {
      const s = readPaddedString(slice, cursor);
      if (!s) return null;
      args.push(s.value);
      cursor = s.nextOffset;
    } else if (tag === 'T') {
      args.push(1);
    } else if (tag === 'F' || tag === 'N') {
      args.push(0);
    } else if (tag === 'b') {
      if (cursor + 4 > slice.length) return null;
      const blobLen = slice.readInt32BE(cursor);
      if (blobLen < 0) return null;
      const paddedBlob = Math.ceil(blobLen / 4) * 4;
      if (cursor + 4 + paddedBlob > slice.length) return null;
      cursor += 4 + paddedBlob;
    } else {
      // Unknown tag — stop safely without throwing
      break;
    }
  }

  return { address: addr.value, args };
}

export function parseOscPacket(buf: Buffer, depth = 0): OscMessage[] {
  if (!Buffer.isBuffer(buf) || buf.length < 4 || buf.length > MAX_OSC_PACKET_BYTES) return [];
  if (depth > MAX_OSC_BUNDLE_DEPTH) return [];

  // OSC bundle starts with "#bundle\0" (8 bytes) + 8-byte timetag
  if (buf.length >= 16 && buf.subarray(0, 8).equals(Buffer.from('#bundle\0', 'utf8'))) {
    const out: OscMessage[] = [];
    let offset = 16;
    while (offset + 4 <= buf.length) {
      const elemSize = buf.readInt32BE(offset);
      offset += 4;
      if (elemSize <= 0 || offset + elemSize > buf.length) break;
      const nested = parseOscPacket(buf.subarray(offset, offset + elemSize), depth + 1);
      for (const m of nested) out.push(m);
      offset += elemSize;
    }
    return out;
  }

  const single = parseOscMessage(buf);
  return single ? [single] : [];
}

/**
 * Extracts normalized CasparCG audio meter telemetry from decoded OSC messages.
 * Handles common CasparCG 2.3/2.4+ OSC paths:
 *  - /channel/<ch>/stage/layer/<layer>/mixer/audio/pFS
 *  - /channel/<ch>/stage/layer/<layer>/audio/dBFS
 *  - /channel/<ch>/stage/layer/<layer>/mixer/audio/volume
 *  - /channel/<ch>/mixer/audio/volume
 */
export function extractCasparAudioReadings(messages: OscMessage[]): CasparAudioReading[] {
  const readings: CasparAudioReading[] = [];

  for (const msg of messages) {
    const numericArgs = msg.args.filter((a): a is number => typeof a === 'number' && Number.isFinite(a));
    if (numericArgs.length === 0) continue;

    // Peak across stereo/multi-channel arguments
    const peak = numericArgs.reduce((max, v) => (v > max ? v : max), numericArgs[0]);

    const layerMatch = msg.address.match(
      /^\/channel\/(\d+)\/stage\/layer\/(\d+)\/(?:mixer\/)?audio\/(pFS|dBFS|volume)$/i,
    );
    if (layerMatch) {
      const channel = Number(layerMatch[1]);
      const layer = Number(layerMatch[2]);
      const rawKind = layerMatch[3].toLowerCase();
      if (!Number.isInteger(channel) || !Number.isInteger(layer)) continue;

      if (rawKind === 'dbfs') {
        readings.push({
          channel,
          layer,
          dbfs: peak,
          level: dbfsToNormalizedMeter(peak),
          kind: 'dBFS',
        });
      } else if (rawKind === 'pfs') {
        // CasparCG pFS is typically negative dBFS (-60..0) OR linear (0..1) depending on version
        const isDbfs = peak < 0 || peak <= -1;
        readings.push({
          channel,
          layer,
          dbfs: isDbfs ? peak : peak <= 0.0001 ? -60 : 20 * Math.log10(Math.min(2, peak)),
          level: isDbfs ? dbfsToNormalizedMeter(peak) : linearAmplitudeToNormalizedMeter(peak),
          kind: 'pFS',
        });
      } else {
        readings.push({
          channel,
          layer,
          dbfs: peak <= 0.0001 ? -60 : 20 * Math.log10(Math.min(2, peak)),
          level: linearAmplitudeToNormalizedMeter(peak),
          kind: 'volume',
        });
      }
      continue;
    }

    const chMatch = msg.address.match(/^\/channel\/(\d+)\/mixer\/audio\/(pFS|dBFS|volume)$/i);
    if (chMatch) {
      const channel = Number(chMatch[1]);
      const rawKind = chMatch[2].toLowerCase();
      if (!Number.isInteger(channel)) continue;
      const isDbfs = rawKind === 'dbfs' || (rawKind === 'pfs' && peak < 0);
      readings.push({
        channel,
        layer: null,
        dbfs: isDbfs ? peak : peak <= 0.0001 ? -60 : 20 * Math.log10(Math.min(2, peak)),
        level: isDbfs ? dbfsToNormalizedMeter(peak) : linearAmplitudeToNormalizedMeter(peak),
        kind: rawKind === 'dbfs' ? 'dBFS' : rawKind === 'pfs' ? 'pFS' : 'volume',
      });
    }
  }

  return readings;
}

export interface CasparOscListenerOptions {
  host: string;
  port: number;
  onReadings: (readings: CasparAudioReading[]) => void;
  onLog?: (level: 'info' | 'warn', message: string) => void;
}

export class CasparOscListener {
  private socket: dgram.Socket | null = null;
  public listening = false;
  public lastPacketAt: string | null = null;
  public packetCount = 0;
  public lastError: string | null = null;

  constructor(private readonly options: CasparOscListenerOptions) {}

  public start(): void {
    if (this.socket) return;
    try {
      const sock = dgram.createSocket('udp4');
      this.socket = sock;

      sock.on('message', (msg) => {
        if (msg.length > MAX_OSC_PACKET_BYTES) return;
        const parsed = parseOscPacket(msg);
        if (parsed.length === 0) return;
        this.packetCount += 1;
        this.lastPacketAt = new Date().toISOString();
        const readings = extractCasparAudioReadings(parsed);
        if (readings.length > 0) {
          this.options.onReadings(readings);
        }
      });

      sock.on('error', (err) => {
        this.listening = false;
        this.lastError = err.message;
        this.options.onLog?.('warn', `OSC listener error (${this.options.host}:${this.options.port}): ${err.message}`);
        this.stop();
      });

      sock.on('listening', () => {
        this.listening = true;
        this.lastError = null;
        this.options.onLog?.('info', `OSC audio listener bound to udp://${this.options.host}:${this.options.port}`);
      });

      sock.bind(this.options.port, this.options.host);
    } catch (err) {
      this.listening = false;
      this.lastError = err instanceof Error ? err.message : String(err);
      this.options.onLog?.('warn', `OSC listener failed to start: ${this.lastError}`);
    }
  }

  public stop(): void {
    if (!this.socket) return;
    try {
      this.socket.close();
    } catch {
      // Ignore close race
    }
    this.socket = null;
    this.listening = false;
  }

  public getStatus() {
    return {
      listening: this.listening,
      host: this.options.host,
      port: this.options.port,
      packetCount: this.packetCount,
      lastPacketAt: this.lastPacketAt,
      lastError: this.lastError,
    };
  }
}
