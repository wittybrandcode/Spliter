import assert from 'node:assert/strict';
import { test } from 'node:test';
import { APP_VERSION } from '../domain/appVersion.ts';
import {
  UPDATE_PROGRESS_EVENT,
  createBrowserPlatformBridge,
  createTauriPlatformBridge,
  isTauriDesktopRuntime,
  resolveGlobalTauriInvoke,
} from './platformBridge.ts';

test('browser bridge reports web runtime and safely no-ops update checks', async () => {
  const bridge = createBrowserPlatformBridge();
  const info = bridge.getRuntimeInfo();
  assert.equal(info.runtime, 'web');
  assert.equal(info.version, APP_VERSION);
  assert.equal(info.supportsDesktopAutoUpdate, false);
  assert.equal(await bridge.checkForDesktopUpdate('stable'), null);
  await assert.rejects(() => bridge.downloadAndInstallDesktopUpdate('stable'));
});

test('tauri bridge invokes expected Rust commands and forwards progress events', async () => {
  const calls: Array<{ cmd: string; args?: Record<string, unknown> }> = [];
  let listenerCallback: ((event: { payload: unknown }) => void) | null = null;
  let unlistened = false;

  const bridge = createTauriPlatformBridge({
    invoke: async <T,>(cmd: string, args?: Record<string, unknown>): Promise<T> => {
      calls.push({ cmd, args });
      if (cmd === 'check_update') {
        return {
          version: '1.1.0',
          currentVersion: '1.0.0',
          pubDate: '2026-12-31T00:00:00Z',
          notes: 'New release',
          channel: 'stable',
          downloadSizeBytes: 9_400_000,
        } as T;
      }
      if (cmd === 'install_update' && listenerCallback) {
        listenerCallback({
          payload: { downloadedBytes: 4_700_000, totalBytes: 9_400_000, percent: 50 },
        });
      }
      return undefined as T;
    },
    listen: async (event, handler) => {
      assert.equal(event, UPDATE_PROGRESS_EVENT);
      listenerCallback = handler as (event: { payload: unknown }) => void;
      return () => {
        unlistened = true;
      };
    },
  });

  const info = bridge.getRuntimeInfo();
  assert.equal(info.runtime, 'tauri-windows');
  assert.equal(info.supportsDesktopAutoUpdate, true);

  const found = await bridge.checkForDesktopUpdate('stable');
  assert.equal(found?.version, '1.1.0');

  const progressSeen: Array<number | null> = [];
  await bridge.downloadAndInstallDesktopUpdate('stable', (p) => progressSeen.push(p.percent));
  assert.deepEqual(progressSeen, [50]);
  assert.equal(unlistened, true);

  await bridge.cancelDesktopUpdateDownload?.();
  await bridge.relaunchDesktopApp();
  await bridge.closeMainWindow?.();
  await bridge.getBridgeStatus();
  await bridge.restartBridge();
  await bridge.getBridgeConfig();
  await bridge.saveBridgeConfig({
    bridgeHost: '127.0.0.1',
    bridgePort: 8080,
    bridgeToken: 'abc',
    casparHost: '127.0.0.1',
    casparPort: 5250,
    casparChannel: 1,
    maintenanceMode: false,
    autoStart: true,
  });
  await bridge.saveProjectFile({ suggestedName: 'news.spliter', contents: '{}' });
  await bridge.openProjectFile();
  await bridge.exportDiagnosticsBundle('{"ok":true}');

  assert.deepEqual(
    calls.map((c) => c.cmd),
    [
      'check_update',
      'install_update',
      'cancel_update_download',
      'apply_staged_update_and_relaunch',
      'close_main_window',
      'get_bridge_status',
      'restart_bridge',
      'get_bridge_config',
      'save_bridge_config',
      'save_project_file',
      'open_project_file',
      'export_diagnostics_bundle',
    ],
  );
});

test('browser bridge returns null for desktop-only managed bridge APIs', async () => {
  const bridge = createBrowserPlatformBridge();
  assert.equal(await bridge.getBridgeStatus(), null);
  assert.equal(await bridge.restartBridge(), null);
  assert.equal(await bridge.getBridgeConfig(), null);
  assert.equal(
    await bridge.saveBridgeConfig({
      bridgeHost: '127.0.0.1',
      bridgePort: 8080,
      bridgeToken: 't',
      casparHost: '127.0.0.1',
      casparPort: 5250,
      casparChannel: 1,
      maintenanceMode: false,
      autoStart: true,
    }),
    null,
  );
});

test('resolveGlobalTauriInvoke supports both __TAURI_INTERNALS__ and __TAURI__.core', () => {
  const fn = async <T,>() => undefined as T;
  assert.equal(isTauriDesktopRuntime({}), false);
  assert.equal(resolveGlobalTauriInvoke({ __TAURI_INTERNALS__: { invoke: fn } }), fn);
  assert.equal(resolveGlobalTauriInvoke({ __TAURI__: { core: { invoke: fn } } }), fn);
  assert.equal(isTauriDesktopRuntime({ __TAURI_INTERNALS__: { invoke: fn } }), true);
});
