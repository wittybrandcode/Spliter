import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  UPDATE_SKIPPED_VERSION_KEY,
  type StorageLike,
  classifyDesktopUpdateError,
  createDesktopUpdaterStore,
} from './desktopUpdaterService.ts';
import {
  createBrowserPlatformBridge,
  type DesktopUpdateDescriptor,
  type DesktopUpdateProgress,
  type StudioPlatformBridge,
} from './platformBridge.ts';

function makeMockBridge(overrides: Partial<StudioPlatformBridge>): StudioPlatformBridge {
  return {
    ...createBrowserPlatformBridge(),
    ...overrides,
  };
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      map.set(k, v);
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
}

function makeDescriptor(version: string): DesktopUpdateDescriptor {
  return {
    version,
    currentVersion: '1.0.0',
    pubDate: '2026-12-30T12:00:00Z',
    notes: 'New features',
    channel: 'stable',
    downloadSizeBytes: 10_000_000,
  };
}

test('web runtime falls back cleanly without errors', async () => {
  const bridge = makeMockBridge({
    getRuntimeInfo: () => ({
      runtime: 'web',
      version: '1.0.0',
      supportsNativeFileDialog: false,
      supportsDesktopAutoUpdate: false,
    }),
    checkForDesktopUpdate: async () => null,
    downloadAndInstallDesktopUpdate: async () => {},
    relaunchDesktopApp: async () => {},
  });

  const store = createDesktopUpdaterStore({ bridge, storage: createMemoryStorage() });
  assert.equal(await store.checkForUpdates({ silent: true }), null);
  assert.equal(store.getSnapshot().phase, 'idle');

  await store.checkForUpdates({ silent: false });
  assert.equal(store.getSnapshot().phase, 'webRuntime');
  assert.equal(store.getSnapshot().modalOpen, true);
});

test('silent offline startup check degrades quietly to idle', async () => {
  const bridge = makeMockBridge({
    getRuntimeInfo: () => ({
      runtime: 'tauri-windows',
      version: '1.0.0',
      supportsNativeFileDialog: true,
      supportsDesktopAutoUpdate: true,
    }),
    checkForDesktopUpdate: async () => {
      throw new Error('Network timeout while contacting GitHub');
    },
    downloadAndInstallDesktopUpdate: async () => {},
    relaunchDesktopApp: async () => {},
  });

  const store = createDesktopUpdaterStore({ bridge, storage: createMemoryStorage() });
  await store.checkForUpdates({ silent: true });
  assert.equal(store.getSnapshot().phase, 'idle');
  assert.equal(store.getSnapshot().modalOpen, false);
});

test('skip-version suppresses matching release and clears automatically when newer arrives', async () => {
  let latest = makeDescriptor('1.4.0');
  const storage = createMemoryStorage();
  const bridge = makeMockBridge({
    getRuntimeInfo: () => ({
      runtime: 'tauri-windows',
      version: '1.0.0',
      supportsNativeFileDialog: true,
      supportsDesktopAutoUpdate: true,
    }),
    checkForDesktopUpdate: async () => latest,
    downloadAndInstallDesktopUpdate: async () => {},
    relaunchDesktopApp: async () => {},
  });

  const store = createDesktopUpdaterStore({ bridge, storage });
  await store.checkForUpdates({ silent: true, openModalIfFound: true });
  assert.equal(store.getSnapshot().modalOpen, true);

  store.skipAvailableVersion();
  assert.equal(storage.getItem(UPDATE_SKIPPED_VERSION_KEY), '1.4.0');
  assert.equal(store.getSnapshot().modalOpen, false);

  await store.checkForUpdates({ silent: true, openModalIfFound: true });
  assert.equal(store.getSnapshot().modalOpen, false);

  latest = makeDescriptor('1.5.0');
  await store.checkForUpdates({ silent: true, openModalIfFound: true });
  assert.equal(store.getSnapshot().skippedVersion, null);
  assert.equal(storage.getItem(UPDATE_SKIPPED_VERSION_KEY), null);
  assert.equal(store.getSnapshot().modalOpen, true);
});

test('pre-install backup failure aborts with precheck error before download', async () => {
  let downloaded = false;
  const bridge = makeMockBridge({
    getRuntimeInfo: () => ({
      runtime: 'tauri-windows',
      version: '1.0.0',
      supportsNativeFileDialog: true,
      supportsDesktopAutoUpdate: true,
    }),
    checkForDesktopUpdate: async () => makeDescriptor('1.2.0'),
    downloadAndInstallDesktopUpdate: async () => {
      downloaded = true;
    },
    relaunchDesktopApp: async () => {},
  });

  const store = createDesktopUpdaterStore({ bridge, storage: createMemoryStorage() });
  await store.checkForUpdates({ silent: false });
  const ok = await store.installAvailableUpdate({
    beforeInstall: async () => {
      throw new Error('snapshot backup failed: disk full');
    },
  });

  assert.equal(ok, false);
  assert.equal(downloaded, false);
  assert.equal(store.getSnapshot().phase, 'error');
  assert.equal(store.getSnapshot().errorKind, 'precheck');
});

test('network failure and integrity failure classify accurately and allow retry', async () => {
  let failWith = 'Connection reset by peer';
  const bridge = makeMockBridge({
    getRuntimeInfo: () => ({
      runtime: 'tauri-windows',
      version: '1.0.0',
      supportsNativeFileDialog: true,
      supportsDesktopAutoUpdate: true,
    }),
    checkForDesktopUpdate: async () => makeDescriptor('1.2.0'),
    downloadAndInstallDesktopUpdate: async () => {
      if (failWith) throw new Error(failWith);
    },
    relaunchDesktopApp: async () => {},
  });

  const store = createDesktopUpdaterStore({ bridge, storage: createMemoryStorage() });
  await store.checkForUpdates({ silent: false });

  await store.installAvailableUpdate({ autoRelaunch: false });
  assert.equal(store.getSnapshot().errorKind, 'network');

  failWith = 'SHA-256 digest mismatch for installer';
  await store.installAvailableUpdate({ autoRelaunch: false });
  assert.equal(store.getSnapshot().errorKind, 'integrity');

  failWith = '';
  const ok = await store.installAvailableUpdate({ autoRelaunch: false });
  assert.equal(ok, true);
  assert.equal(store.getSnapshot().phase, 'readyToRestart');
});

test('double-click guard blocks concurrent installs and cancel drops stale callbacks', async () => {
  let resolveDownload: (() => void) | null = null;
  let emitProgress: ((p: DesktopUpdateProgress) => void) | null = null;
  let cancelCalls = 0;

  const bridge = makeMockBridge({
    getRuntimeInfo: () => ({
      runtime: 'tauri-windows',
      version: '1.0.0',
      supportsNativeFileDialog: true,
      supportsDesktopAutoUpdate: true,
    }),
    checkForDesktopUpdate: async () => makeDescriptor('1.3.0'),
    downloadAndInstallDesktopUpdate: async (_ch, onProgress) => {
      emitProgress = onProgress ?? null;
      await new Promise<void>((resolve) => {
        resolveDownload = resolve;
      });
    },
    cancelDesktopUpdateDownload: async () => {
      cancelCalls += 1;
    },
    relaunchDesktopApp: async () => {},
  });

  const store = createDesktopUpdaterStore({ bridge, storage: createMemoryStorage() });
  await store.checkForUpdates({ silent: false });

  const firstRun = store.installAvailableUpdate({ autoRelaunch: false });
  await Promise.resolve();
  assert.equal(store.getSnapshot().phase, 'downloading');

  const secondRun = await store.installAvailableUpdate({ autoRelaunch: false });
  assert.equal(secondRun, false);

  await store.cancelDownload();
  assert.equal(cancelCalls, 1);
  assert.equal(store.getSnapshot().phase, 'available');

  // Stale callback and completion must be ignored completely
  emitProgress?.({ downloadedBytes: 999, totalBytes: 1000, percent: 99 });
  resolveDownload?.();
  await firstRun;
  assert.equal(store.getSnapshot().phase, 'available');
  assert.equal(store.getSnapshot().progress, null);
});

test('classifyDesktopUpdateError covers key failure categories', () => {
  assert.equal(classifyDesktopUpdateError('network timeout'), 'network');
  assert.equal(classifyDesktopUpdateError('Invalid PE header'), 'integrity');
  assert.equal(classifyDesktopUpdateError('snapshot backup failed'), 'precheck');
  assert.equal(classifyDesktopUpdateError('something weird'), 'unknown');
});
