import assert from 'node:assert/strict';
import test from 'node:test';
import {
  computeTallyDiff,
  encodeUdpTallyPacket,
  type TallyColor,
} from './ndiTallyWorker.ts';

test('computeTallyDiff emits only changed slot tally transitions', () => {
  const prev = new Map<number, TallyColor>([
    [1, 'pgm'],
    [2, 'pvw'],
  ]);
  const { nextMap, events } = computeTallyDiff(
    prev,
    [
      { id: 1, name: 'Host', ndiSource: 'CAM-1', tally: 'pgm', programState: 'live', signalStatus: 'online' },
      { id: 2, name: 'Guest', ndiSource: 'CAM-2', tally: 'pgm', programState: 'live', signalStatus: 'online' },
      { id: 3, name: 'GFX', ndiSource: 'GFX-1', tally: 'off', programState: 'hidden', signalStatus: 'online' },
    ],
    '2027-01-01T12:00:00.000Z',
  );

  assert.equal(nextMap.get(2), 'pgm');
  assert.equal(events.length, 2);
  assert.equal(events[0].slotId, 2);
  assert.equal(events[0].previous, 'pvw');
  assert.equal(events[0].onProgram, true);
  assert.equal(events[1].slotId, 3);
  assert.equal(events[1].onProgram, false);

  const pkt = JSON.parse(encodeUdpTallyPacket(events[0]).toString('utf8'));
  assert.equal(pkt.type, 'NDI_TALLY');
  assert.equal(pkt.pgm, true);
  assert.equal(pkt.pvw, false);
});
