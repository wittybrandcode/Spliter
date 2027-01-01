import fs from 'node:fs';
import path from 'node:path';

export type AirLogEventType =
  | 'boot'
  | 'shutdown'
  | 'take'
  | 'clear'
  | 'status'
  | 'amcp_error'
  | 'auth_fail'
  | 'raw_amcp_blocked'
  | 'raw_amcp'
  | 'remote_action'
  | 'command_error'
  | 'failover'
  | 'osc'
  | 'reconcile'
  | 'auto_out'
  | 'metrics'
  | 'mos'
  | 'proxy';

export interface AirLogEntry {
  ts: string;
  event: AirLogEventType;
  level: 'info' | 'warn' | 'error';
  message: string;
  meta?: Record<string, unknown>;
}

const DEFAULT_MAX_RETENTION_DAYS = 14;
const DEFAULT_MAX_TOTAL_BYTES = 50 * 1024 * 1024; // 50 MB
const AIRLOG_FILE_RE = /^airlog-(\d{4}-\d{2}-\d{2})\.jsonl$/;

export function formatAirLogFilename(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `airlog-${y}-${m}-${d}.jsonl`;
}

export class AirLogger {
  private readonly dir: string;
  private readonly maxRetentionDays: number;
  private readonly maxTotalBytes: number;
  private readonly ringBuffer: AirLogEntry[] = [];
  private readonly maxRingSize = 100;
  private lastPruneDay = '';

  constructor(options: {
    dir: string;
    maxRetentionDays?: number;
    maxTotalBytes?: number;
  }) {
    this.dir = options.dir;
    this.maxRetentionDays = options.maxRetentionDays ?? DEFAULT_MAX_RETENTION_DAYS;
    this.maxTotalBytes = options.maxTotalBytes ?? DEFAULT_MAX_TOTAL_BYTES;
    try {
      fs.mkdirSync(this.dir, { recursive: true });
    } catch {
      // Keep running in memory-only mode if log dir is not writable
    }
  }

  public get logDir(): string {
    return this.dir;
  }

  public write(
    event: AirLogEventType,
    level: AirLogEntry['level'],
    message: string,
    meta?: Record<string, unknown>,
  ): AirLogEntry {
    const now = new Date();
    const entry: AirLogEntry = {
      ts: now.toISOString(),
      event,
      level,
      message,
      ...(meta ? { meta } : {}),
    };

    this.ringBuffer.push(entry);
    if (this.ringBuffer.length > this.maxRingSize) {
      this.ringBuffer.shift();
    }

    const filename = formatAirLogFilename(now);
    const fullPath = path.join(this.dir, filename);
    try {
      fs.appendFileSync(fullPath, `${JSON.stringify(entry)}\n`, 'utf8');
      if (this.lastPruneDay !== filename) {
        this.lastPruneDay = filename;
        this.pruneOldLogs(now);
      }
    } catch {
      // Never crash broadcast control path on disk logging error
    }

    return entry;
  }

  public getRecent(limit = 50): AirLogEntry[] {
    return this.ringBuffer.slice(-Math.max(1, Math.min(limit, this.maxRingSize)));
  }

  public getStats(): { dir: string; fileCount: number; totalBytes: number; latestFile: string | null } {
    try {
      const files = fs
        .readdirSync(this.dir)
        .filter((f) => AIRLOG_FILE_RE.test(f))
        .sort();
      let totalBytes = 0;
      for (const f of files) {
        try {
          totalBytes += fs.statSync(path.join(this.dir, f)).size;
        } catch {
          // Ignore disappeared file
        }
      }
      return {
        dir: this.dir,
        fileCount: files.length,
        totalBytes,
        latestFile: files[files.length - 1] ?? null,
      };
    } catch {
      return { dir: this.dir, fileCount: 0, totalBytes: 0, latestFile: null };
    }
  }

  public pruneOldLogs(now: Date = new Date()): number {
    let removed = 0;
    try {
      const cutoffMs = now.getTime() - this.maxRetentionDays * 24 * 60 * 60 * 1000;
      const entries = fs
        .readdirSync(this.dir)
        .filter((name) => AIRLOG_FILE_RE.test(name))
        .map((name) => {
          const full = path.join(this.dir, name);
          const stat = fs.statSync(full);
          return { name, full, size: stat.size, mtimeMs: stat.mtimeMs };
        })
        .sort((a, b) => a.name.localeCompare(b.name));

      const remaining: typeof entries = [];
      for (const item of entries) {
        if (item.mtimeMs < cutoffMs) {
          try {
            fs.unlinkSync(item.full);
            removed += 1;
          } catch {
            // Ignore unlink error
          }
        } else {
          remaining.push(item);
        }
      }

      let totalBytes = remaining.reduce((sum, i) => sum + i.size, 0);
      while (totalBytes > this.maxTotalBytes && remaining.length > 1) {
        const oldest = remaining.shift()!;
        try {
          fs.unlinkSync(oldest.full);
          totalBytes -= oldest.size;
          removed += 1;
        } catch {
          break;
        }
      }
    } catch {
      // Ignore directory read error
    }
    return removed;
  }
}
