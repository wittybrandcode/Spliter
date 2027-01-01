import assert from 'node:assert/strict';
import test from 'node:test';
import {
  detectProxyImageMime,
  formatMjpegPart,
  MJPEG_BOUNDARY,
  ProxyVideoHub,
} from './proxyServer.ts';

function fakeJpeg(extra = 16): Buffer {
  return Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(extra, 0x42)]);
}

function fakePng(extra = 16): Buffer {
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(extra, 0x11),
  ]);
}

test('detectProxyImageMime identifies JPEG/PNG and rejects arbitrary bytes', () => {
  assert.equal(detectProxyImageMime(fakeJpeg()), 'image/jpeg');
  assert.equal(detectProxyImageMime(fakePng()), 'image/png');
  assert.equal(detectProxyImageMime(Buffer.from('not-an-image-at-all')), null);
});

test('ProxyVideoHub ingests frames, tracks FPS/stale state, and enforces limits', () => {
  const hub = new ProxyVideoHub({ maxBytes: 1024, maxSlots: 2, staleAfterMs: 1000 });
  const r1 = hub.ingest(1, fakeJpeg(64), 1000);
  assert.equal(r1.ok, true);
  const r2 = hub.ingest(1, fakeJpeg(64), 1100);
  assert.equal(r2.ok, true);
  if (r2.ok) {
    assert.equal(r2.record.seq, 2);
    assert.ok(r2.record.fpsEstimate > 0);
  }

  // Reject oversized
  const big = hub.ingest(1, fakeJpeg(2048), 1200);
  assert.equal(big.ok, false);
  if (!big.ok) assert.equal(big.status, 413);

  // Reject non-image
  const bad = hub.ingest(2, Buffer.from('hello world payload bytes'), 1200);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.status, 415);

  // Fill slot 2, reject slot 3
  assert.equal(hub.ingest(2, fakePng(32), 1200).ok, true);
  const overflow = hub.ingest(3, fakeJpeg(16), 1200);
  assert.equal(overflow.ok, false);
  if (!overflow.ok) assert.equal(overflow.status, 429);

  // Check stale detection after threshold
  const freshStats = hub.getStats(1500);
  assert.equal(freshStats.slots.find((s) => s.slotId === 1)?.stale, false);
  const staleStats = hub.getStats(5000);
  assert.equal(staleStats.slots.find((s) => s.slotId === 1)?.stale, true);

  // Verify MJPEG framing
  const part = formatMjpegPart('image/jpeg', fakeJpeg(8));
  assert.ok(part.toString('ascii').includes(`--${MJPEG_BOUNDARY}\r\nContent-Type: image/jpeg`));
});
