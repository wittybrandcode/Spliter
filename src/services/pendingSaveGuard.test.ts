import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { resetCloseGuardForTests, runSafeDesktopClose } from './pendingSaveGuard.ts';

const ROOT = path.resolve(import.meta.dirname, '..', '..');

test('src-tauri/capabilities/default.json grants core:window:allow-close and core:window:allow-destroy', () => {
  const capPath = path.join(ROOT, 'src-tauri', 'capabilities', 'default.json');
  const cap = JSON.parse(fs.readFileSync(capPath, 'utf8')) as { permissions: string[] };
  assert.ok(
    cap.permissions.includes('core:window:allow-close'),
    'capabilities/default.json must include core:window:allow-close',
  );
  assert.ok(
    cap.permissions.includes('core:window:allow-destroy'),
    'capabilities/default.json must include core:window:allow-destroy to avoid Tauri v2 close trap',
  );
});

test('runSafeDesktopClose returns immediate when no writes are pending', async () => {
  resetCloseGuardForTests();
  let flushed = false;
  const res = await runSafeDesktopClose({
    hasPendingSaves: () => false,
    flushPendingSaves: async () => {
      flushed = true;
    },
    destroyWindow: async () => {},
    fallbackClose: async () => {},
  });
  assert.equal(res, 'immediate');
  assert.equal(flushed, false);
});

test('runSafeDesktopClose falls back to close_main_window when destroyWindow rejects', async () => {
  resetCloseGuardForTests();
  let fallbackCalled = false;
  let flushed = false;
  const res = await runSafeDesktopClose({
    hasPendingSaves: () => true,
    flushPendingSaves: async () => {
      flushed = true;
    },
    destroyWindow: async () => {
      throw new Error('destroy denied');
    },
    fallbackClose: async () => {
      fallbackCalled = true;
    },
  });
  assert.equal(res, 'fallback');
  assert.equal(flushed, true);
  assert.equal(fallbackCalled, true);
});

test('runSafeDesktopClose does not hang when flushPendingSaves times out', async () => {
  resetCloseGuardForTests();
  let destroyed = false;
  const res = await runSafeDesktopClose({
    hasPendingSaves: () => true,
    flushPendingSaves: () => new Promise<void>(() => {}),
    destroyWindow: async () => {
      destroyed = true;
    },
    fallbackClose: async () => {},
    timeoutMs: 30,
  });
  assert.equal(res, 'flushed');
  assert.equal(destroyed, true);
});
