import type http from 'node:http';

/**
 * Isolated low-latency Proxy Video Hub for PVW/PGM thumbnails & MJPEG streams.
 * Strictly decoupled from AMCP / control WebSocket channels so heavy preview
 * frames never block or delay TAKE commands.
 */

export type ProxyImageMime = 'image/jpeg' | 'image/png' | 'image/webp';

export interface ProxyFrameRecord {
  slotId: number;
  mime: ProxyImageMime;
  bytes: Buffer;
  dataUrl: string;
  updatedAt: string;
  updatedAtMs: number;
  seq: number;
  fpsEstimate: number;
}

export interface ProxySlotStats {
  slotId: number;
  mime: ProxyImageMime;
  bytes: number;
  updatedAt: string;
  ageMs: number;
  stale: boolean;
  fpsEstimate: number;
  seq: number;
}

export interface ProxyHubOptions {
  maxBytes?: number;
  maxSlots?: number;
  staleAfterMs?: number;
  maxStreamClientsPerSlot?: number;
}

export const DEFAULT_MAX_PROXY_BYTES = 184_320; // 180KB (supports sharp 640x360 JPEG)
export const DEFAULT_MAX_PROXY_SLOTS = 32;
export const DEFAULT_STALE_AFTER_MS = 3500;
export const MJPEG_BOUNDARY = 'spliterframe';

export function detectProxyImageMime(buf: Buffer): ProxyImageMime | null {
  if (!Buffer.isBuffer(buf) || buf.length < 12) return null;
  // JPEG: FF D8 FF
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    buf[0] === 0x89 &&
    buf[1] === 0x50 &&
    buf[2] === 0x4e &&
    buf[3] === 0x47 &&
    buf[4] === 0x0d &&
    buf[5] === 0x0a &&
    buf[6] === 0x1a &&
    buf[7] === 0x0a
  ) {
    return 'image/png';
  }
  // WebP: RIFF....WEBP
  if (
    buf.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buf.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return 'image/webp';
  }
  return null;
}

export function formatMjpegPart(mime: ProxyImageMime, bytes: Buffer): Buffer {
  const header = Buffer.from(
    `--${MJPEG_BOUNDARY}\r\nContent-Type: ${mime}\r\nContent-Length: ${bytes.length}\r\n\r\n`,
    'ascii',
  );
  const footer = Buffer.from('\r\n', 'ascii');
  return Buffer.concat([header, bytes, footer]);
}

export class ProxyVideoHub {
  private readonly maxBytes: number;
  private readonly maxSlots: number;
  private readonly staleAfterMs: number;
  private readonly maxStreamClientsPerSlot: number;
  private readonly frames = new Map<number, ProxyFrameRecord>();
  private readonly mjpegSubscribers = new Map<number, Set<http.ServerResponse>>();
  private droppedFrames = 0;

  constructor(options: ProxyHubOptions = {}) {
    this.maxBytes = options.maxBytes ?? DEFAULT_MAX_PROXY_BYTES;
    this.maxSlots = options.maxSlots ?? DEFAULT_MAX_PROXY_SLOTS;
    this.staleAfterMs = options.staleAfterMs ?? DEFAULT_STALE_AFTER_MS;
    this.maxStreamClientsPerSlot = options.maxStreamClientsPerSlot ?? 8;
  }

  public get size(): number {
    return this.frames.size;
  }

  public get(slotId: number): ProxyFrameRecord | undefined {
    return this.frames.get(slotId);
  }

  public ingest(
    slotId: number,
    bytes: Buffer,
    nowMs = Date.now(),
  ): { ok: true; record: ProxyFrameRecord } | { ok: false; status: number; error: string } {
    if (!Number.isInteger(slotId) || slotId < 1 || slotId > 999) {
      return { ok: false, status: 400, error: 'Slot ID must be a positive integer' };
    }
    if (!this.frames.has(slotId) && this.frames.size >= this.maxSlots) {
      return { ok: false, status: 429, error: 'Max proxy slot limit reached' };
    }
    if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > this.maxBytes) {
      return { ok: false, status: 413, error: `Proxy image must be 1..${this.maxBytes} bytes` };
    }
    const mime = detectProxyImageMime(bytes);
    if (!mime) {
      return { ok: false, status: 415, error: 'Only valid JPEG, PNG, or WebP images are allowed' };
    }

    const prev = this.frames.get(slotId);
    const deltaMs = prev ? Math.max(1, nowMs - prev.updatedAtMs) : 0;
    const instantFps = deltaMs > 0 ? Math.min(60, 1000 / deltaMs) : 0;
    const fpsEstimate = prev
      ? Number((prev.fpsEstimate * 0.7 + instantFps * 0.3).toFixed(1))
      : 0;
    const seq = prev ? prev.seq + 1 : 1;

    const record: ProxyFrameRecord = {
      slotId,
      mime,
      bytes,
      dataUrl: `data:${mime};base64,${bytes.toString('base64')}`,
      updatedAt: new Date(nowMs).toISOString(),
      updatedAtMs: nowMs,
      seq,
      fpsEstimate,
    };
    this.frames.set(slotId, record);

    this.pushToMjpegSubscribers(slotId, record);
    return { ok: true, record };
  }

  public clear(slotId: number): void {
    this.frames.delete(slotId);
    const subs = this.mjpegSubscribers.get(slotId);
    if (subs) {
      for (const res of subs) {
        try {
          res.end();
        } catch {
          // Ignore already-closed stream
        }
      }
      this.mjpegSubscribers.delete(slotId);
    }
  }

  public attachMjpegClient(slotId: number, res: http.ServerResponse): boolean {
    let subs = this.mjpegSubscribers.get(slotId);
    if (!subs) {
      subs = new Set();
      this.mjpegSubscribers.set(slotId, subs);
    }
    if (subs.size >= this.maxStreamClientsPerSlot) {
      return false;
    }

    res.writeHead(200, {
      'Content-Type': `multipart/x-mixed-replace; boundary=${MJPEG_BOUNDARY}`,
      'Cache-Control': 'no-store, no-cache, must-revalidate',
      Connection: 'close',
      Pragma: 'no-cache',
    });

    subs.add(res);
    const cleanup = () => {
      subs?.delete(res);
      if (subs && subs.size === 0) this.mjpegSubscribers.delete(slotId);
    };
    res.on('close', cleanup);
    res.on('error', cleanup);

    const existing = this.frames.get(slotId);
    if (existing) {
      try {
        res.write(formatMjpegPart(existing.mime, existing.bytes));
      } catch {
        cleanup();
      }
    }
    return true;
  }

  private pushToMjpegSubscribers(slotId: number, record: ProxyFrameRecord): void {
    const subs = this.mjpegSubscribers.get(slotId);
    if (!subs || subs.size === 0) return;

    const part = formatMjpegPart(record.mime, record.bytes);
    for (const res of Array.from(subs)) {
      if (res.destroyed || res.writableEnded) {
        subs.delete(res);
        continue;
      }
      // Drop frame instead of buffering indefinitely on slow consumers (backpressure)
      if (res.writableLength > this.maxBytes * 2) {
        this.droppedFrames += 1;
        continue;
      }
      try {
        res.write(part);
      } catch {
        subs.delete(res);
      }
    }
  }

  public getStats(nowMs = Date.now()): {
    slotCount: number;
    droppedFrames: number;
    streamClients: number;
    slots: ProxySlotStats[];
  } {
    let streamClients = 0;
    this.mjpegSubscribers.forEach((s) => {
      streamClients += s.size;
    });

    const slots: ProxySlotStats[] = [];
    this.frames.forEach((rec) => {
      const ageMs = Math.max(0, nowMs - rec.updatedAtMs);
      slots.push({
        slotId: rec.slotId,
        mime: rec.mime,
        bytes: rec.bytes.length,
        updatedAt: rec.updatedAt,
        ageMs,
        stale: ageMs > this.staleAfterMs,
        fpsEstimate: rec.fpsEstimate,
        seq: rec.seq,
      });
    });

    return {
      slotCount: this.frames.size,
      droppedFrames: this.droppedFrames,
      streamClients,
      slots,
    };
  }

  public closeAllStreams(): void {
    this.mjpegSubscribers.forEach((subs) => {
      subs.forEach((res) => {
        try {
          res.end();
        } catch {
          // Ignore close errors
        }
      });
    });
    this.mjpegSubscribers.clear();
  }
}
