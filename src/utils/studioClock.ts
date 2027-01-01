/**
 * Pure Studio Clock & NTP Drift helpers for synchronized broadcast operation.
 */

export type ClockFormat = '24h' | '12h';

export interface ClockDriftReport {
  driftMs: number;
  absDriftMs: number;
  status: 'synced' | 'warn' | 'critical';
  label: string;
}

function pad2(n: number): string {
  return String(Math.floor(n)).padStart(2, '0');
}

export function formatStudioClock(
  date: Date,
  format: ClockFormat = '24h',
  useUtc = false,
): string {
  const rawHours = useUtc ? date.getUTCHours() : date.getHours();
  const minutes = useUtc ? date.getUTCMinutes() : date.getMinutes();
  const seconds = useUtc ? date.getUTCSeconds() : date.getSeconds();
  const tz = useUtc ? ' UTC' : '';

  if (format === '12h') {
    const suffix = rawHours >= 12 ? 'PM' : 'AM';
    const h12 = rawHours % 12 || 12;
    return `${pad2(h12)}:${pad2(minutes)}:${pad2(seconds)} ${suffix}${tz}`;
  }

  return `${pad2(rawHours)}:${pad2(minutes)}:${pad2(seconds)}${tz}`;
}

export function evaluateClockDriftMs(
  localMs: number,
  referenceServerMs: number,
  warnThresholdMs = 1500,
  criticalThresholdMs = 5000,
): ClockDriftReport {
  if (!Number.isFinite(localMs) || !Number.isFinite(referenceServerMs)) {
    return { driftMs: 0, absDriftMs: 0, status: 'synced', label: '0ms' };
  }
  const driftMs = Math.round(localMs - referenceServerMs);
  const absDriftMs = Math.abs(driftMs);
  const sign = driftMs > 0 ? '+' : '';
  const label = `${sign}${driftMs}ms`;

  if (absDriftMs >= criticalThresholdMs) {
    return { driftMs, absDriftMs, status: 'critical', label };
  }
  if (absDriftMs >= warnThresholdMs) {
    return { driftMs, absDriftMs, status: 'warn', label };
  }
  return { driftMs, absDriftMs, status: 'synced', label };
}
