import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  dbfsToNormalizedMeter,
  extractCasparAudioReadings,
  linearAmplitudeToNormalizedMeter,
  parseOscPacket,
} from './oscListener.ts';

function padOscString(str: string): Buffer {
  const raw = Buffer.from(`${str}\0`, 'utf8');
  const paddedLen = Math.ceil(raw.length / 4) * 4;
  const out = Buffer.alloc(paddedLen);
  raw.copy(out);
  return out;
}

function encodeOscMessage(address: string, floats: number[]): Buffer {
  const tags = `,${'f'.repeat(floats.length)}`;
  const argBuf = Buffer.alloc(floats.length * 4);
  floats.forEach((f, idx) => argBuf.writeFloatBE(f, idx * 4));
  return Buffer.concat([padOscString(address), padOscString(tags), argBuf]);
}

function encodeOscBundle(elements: Buffer[]): Buffer {
  const header = Buffer.concat([Buffer.from('#bundle\0', 'utf8'), Buffer.alloc(8)]);
  const body = elements.flatMap((elem) => {
    const len = Buffer.alloc(4);
    len.writeInt32BE(elem.length, 0);
    return [len, elem];
  });
  return Buffer.concat([header, ...body]);
}

test('dbfs and linear amplitude convert smoothly to 0..100 meter range', () => {
  assert.equal(dbfsToNormalizedMeter(-72), 0);
  assert.equal(dbfsToNormalizedMeter(-30), 50);
  assert.equal(dbfsToNormalizedMeter(0), 100);
  assert.equal(dbfsToNormalizedMeter(3), 100);
  assert.equal(linearAmplitudeToNormalizedMeter(0), 0);
  assert.equal(linearAmplitudeToNormalizedMeter(1), 100);
  assert.ok(linearAmplitudeToNormalizedMeter(0.25) > 70);
});

test('parseOscPacket decodes single messages and nested bundles safely', () => {
  const msg1 = encodeOscMessage('/channel/1/stage/layer/10/mixer/audio/pFS', [-12, -18]);
  const msg2 = encodeOscMessage('/channel/1/stage/layer/11/mixer/audio/volume', [0.5, 0.25]);
  const bundle = encodeOscBundle([msg1, msg2]);

  const parsed = parseOscPacket(bundle);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].address, '/channel/1/stage/layer/10/mixer/audio/pFS');
  assert.equal(parsed[1].address, '/channel/1/stage/layer/11/mixer/audio/volume');

  const readings = extractCasparAudioReadings(parsed);
  assert.equal(readings.length, 2);
  assert.equal(readings[0].channel, 1);
  assert.equal(readings[0].layer, 10);
  assert.equal(readings[0].kind, 'pFS');
  assert.equal(readings[0].level, 80); // (-12 + 60) / 60 * 100 = 80
  assert.equal(readings[1].layer, 11);
  assert.equal(readings[1].kind, 'volume');
  assert.ok(readings[1].level >= 88 && readings[1].level <= 92);
});

test('parseOscPacket rejects malformed or truncated packets gracefully', () => {
  assert.deepEqual(parseOscPacket(Buffer.alloc(0)), []);
  assert.deepEqual(parseOscPacket(Buffer.from('garbage')), []);
  assert.deepEqual(parseOscPacket(Buffer.from('/bad\0,ff\0\x01')), []);
});
