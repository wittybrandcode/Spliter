import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateClockDriftMs, formatStudioClock } from './studioClock.ts';

test('formatStudioClock formats 24h and 12h UTC clocks deterministically', () => {
  const sample = new Date('2027-01-01T14:05:09.000Z');
  assert.equal(formatStudioClock(sample, '24h', true), '14:05:09 UTC');
  assert.equal(formatStudioClock(sample, '12h', true), '02:05:09 PM UTC');
  const midnight = new Date('2027-01-01T00:00:00.000Z');
  assert.equal(formatStudioClock(midnight, '12h', true), '12:00:00 AM UTC');
});

test('evaluateClockDriftMs classifies synced, warn, and critical drift', () => {
  assert.equal(evaluateClockDriftMs(10_000, 10_200).status, 'synced');
  assert.equal(evaluateClockDriftMs(12_000, 10_000).status, 'warn');
  assert.equal(evaluateClockDriftMs(12_000, 10_000).label, '+2000ms');
  assert.equal(evaluateClockDriftMs(20_000, 10_000).status, 'critical');
});
