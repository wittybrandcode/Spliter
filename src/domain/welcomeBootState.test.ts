import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  WELCOME_BOOT_DURATION_MS,
  WELCOME_BOOT_VIEWBOX_W,
  computeRtlWordmarkRevealClip,
  computeStrokeFormationProgress,
  resolveInitialBootPhase,
} from './welcomeBootState.ts';

test('computeStrokeFormationProgress clamps and eases monotonically', () => {
  assert.equal(computeStrokeFormationProgress(-100), 0);
  assert.equal(computeStrokeFormationProgress(0), 0);
  const mid = computeStrokeFormationProgress(WELCOME_BOOT_DURATION_MS / 2);
  assert.ok(mid > 0.5 && mid < 1, `Expected ease-out midpoint > 0.5, got ${mid}`);
  assert.equal(computeStrokeFormationProgress(WELCOME_BOOT_DURATION_MS), 1);
  assert.equal(computeStrokeFormationProgress(WELCOME_BOOT_DURATION_MS * 3), 1);
});

test('computeRtlWordmarkRevealClip reveals from right edge toward left', () => {
  const start = computeRtlWordmarkRevealClip(0);
  assert.equal(start.x, WELCOME_BOOT_VIEWBOX_W);
  assert.equal(start.width, 0);

  const half = computeRtlWordmarkRevealClip(0.5);
  assert.equal(half.x, WELCOME_BOOT_VIEWBOX_W / 2);
  assert.equal(half.width, WELCOME_BOOT_VIEWBOX_W / 2);

  const full = computeRtlWordmarkRevealClip(1);
  assert.equal(full.x, 0);
  assert.equal(full.width, WELCOME_BOOT_VIEWBOX_W);
});

test('resolveInitialBootPhase honors skipBoot and reducedMotion', () => {
  assert.equal(resolveInitialBootPhase(true, false), 'ready');
  assert.equal(resolveInitialBootPhase(false, true), 'awaiting-click');
  assert.equal(resolveInitialBootPhase(false, false), 'loading');
});
