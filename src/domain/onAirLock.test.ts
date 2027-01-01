import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  getOnAirLockBlockedReason,
  isActionAllowedUnderOnAirLock,
} from './onAirLock.ts';

test('On-Air Lock permits live broadcast actions and blocks destructive edits', () => {
  const liveOps = [
    'take',
    'toggleLowerThird',
    'pushNames',
    'nextCue',
    'audioMute',
    'audioMode',
    'autoHeroLock',
    'loadPreset',
    'setHeroSlot',
  ] as const;

  const destructiveOps = [
    'deleteSlot',
    'deletePreset',
    'deleteCustomLayout',
    'deleteNameplatePreset',
    'deleteVoicePreset',
    'updateGeometry',
    'updateOutput',
    'setMaxHosts',
    'clearChannel',
    'importProject',
    'importSnapshot',
  ] as const;

  for (const op of liveOps) {
    assert.equal(isActionAllowedUnderOnAirLock(true, op), true, `${op} must stay allowed on-air`);
    assert.equal(isActionAllowedUnderOnAirLock(false, op), true);
  }

  for (const op of destructiveOps) {
    assert.equal(isActionAllowedUnderOnAirLock(true, op), false, `${op} must be blocked on-air`);
    assert.equal(isActionAllowedUnderOnAirLock(false, op), true, `${op} must work when unlocked`);
    assert.ok(getOnAirLockBlockedReason(op).length > 5);
  }
});
