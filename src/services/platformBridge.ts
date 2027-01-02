import { APP_VERSION } from '../domain/appVersion.ts';

export type DesktopUpdateChannel = 'stable' | 'beta';

export interface DesktopUpdateDescriptor {
  version: string;
  currentVersion: string;
  pubDate: string | null;
  notes: string;
  channel: DesktopUpdateChannel;
  downloadSizeBytes?: number | null;
}

export interface DesktopUpdateProgress {
  downloadedBytes: number;
  totalBytes: number | null;
  percent: number | null;
}

export interface StudioRuntimeInfo {
  runtime: 'tauri-windows' | 'web';
  version: string;
  supportsNativeFileDialog: boolean;
  supportsDesktopAutoUpdate: boolean;
}

export interface BridgeConfig {
  bridgeHost: string;
  bridgePort: number;
  bridgeToken: string;
  casparHost: string;
  casparPort: number;
  casparChannel: number;
  maintenanceMode: boolean;
  autoStart: boolean;
}

export interface BridgeRuntimeStatus {
  running: boolean;
  pid: number | null;
  bridgeUrl: string;
  bridgeToken: string;
  casparHost: string;
  casparPort: number;
  casparChannel: number;
  maintenanceMode: boolean;
  restartCount: number;
  lastError: string | null;
  airLogDir: string;
  nodeRuntime?: 'bundled' | 'system';
}

export interface SaveFileResult {
  cancelled: boolean;
  path: string | null;
}

export interface OpenFileResult {
  cancelled: boolean;
  path: string | null;
  contents: string | null;
}

export interface StudioPlatformBridge {
  getRuntimeInfo(): StudioRuntimeInfo;
  checkForDesktopUpdate(channel: DesktopUpdateChannel): Promise<DesktopUpdateDescriptor | null>;
  downloadAndInstallDesktopUpdate(
    channel: DesktopUpdateChannel,
    onProgress?: (progress: DesktopUpdateProgress) => void,
  ): Promise<void>;
  cancelDesktopUpdateDownload?(): Promise<void>;
  relaunchDesktopApp(): Promise<void>;
  closeMainWindow?(): Promise<void>;
  getBridgeStatus(): Promise<BridgeRuntimeStatus | null>;
  restartBridge(): Promise<BridgeRuntimeStatus | null>;
  getBridgeConfig(): Promise<BridgeConfig | null>;
  saveBridgeConfig(config: BridgeConfig, restartNow?: boolean): Promise<BridgeRuntimeStatus | null>;
  saveProjectFile(options: {
    suggestedName: string;
    contents: string;
    path?: string | null;
  }): Promise<SaveFileResult>;
  openProjectFile(path?: string | null): Promise<OpenFileResult>;
  exportDiagnosticsBundle(extraJson?: string): Promise<SaveFileResult>;
}

export type TauriInvokeFn = <T = unknown>(
  cmd: string,
  args?: Record<string, unknown>,
) => Promise<T>;

export type TauriListenFn = <T = unknown>(
  event: string,
  handler: (event: { payload: T }) => void,
) => Promise<() => void>;

interface GlobalTauriShape {
  __TAURI_INTERNALS__?: {
    invoke?: TauriInvokeFn;
  };
  __TAURI__?: {
    core?: {
      invoke?: TauriInvokeFn;
    };
    event?: {
      listen?: TauriListenFn;
    };
  };
}

export const UPDATE_PROGRESS_EVENT = 'spliter://update-progress';

export function resolveGlobalTauriInvoke(
  win: unknown = typeof window !== 'undefined' ? window : undefined,
): TauriInvokeFn | null {
  if (!win || typeof win !== 'object') return null;
  const g = win as GlobalTauriShape;
  const fn = g.__TAURI_INTERNALS__?.invoke ?? g.__TAURI__?.core?.invoke;
  return typeof fn === 'function' ? fn : null;
}

export function resolveGlobalTauriListen(
  win: unknown = typeof window !== 'undefined' ? window : undefined,
): TauriListenFn | null {
  if (!win || typeof win !== 'object') return null;
  const g = win as GlobalTauriShape;
  const fn = g.__TAURI__?.event?.listen;
  return typeof fn === 'function' ? fn : null;
}

export function isTauriDesktopRuntime(
  win: unknown = typeof window !== 'undefined' ? window : undefined,
): boolean {
  return resolveGlobalTauriInvoke(win) !== null;
}

function triggerBrowserDownload(filename: string, contents: string, mimeType: string): void {
  if (typeof document === 'undefined' || typeof URL === 'undefined') return;
  const blob = new Blob([contents], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function createBrowserPlatformBridge(): StudioPlatformBridge {
  return {
    getRuntimeInfo() {
      return {
        runtime: 'web',
        version: APP_VERSION,
        supportsNativeFileDialog: false,
        supportsDesktopAutoUpdate: false,
      };
    },
    async checkForDesktopUpdate() {
      return null;
    },
    async downloadAndInstallDesktopUpdate() {
      throw new Error('Desktop auto-update is only available in the Windows desktop app.');
    },
    async cancelDesktopUpdateDownload() {
      // No-op in web runtime
    },
    async relaunchDesktopApp() {
      if (typeof window !== 'undefined') {
        window.location.reload();
      }
    },
    async getBridgeStatus() {
      return null;
    },
    async restartBridge() {
      return null;
    },
    async getBridgeConfig() {
      return null;
    },
    async saveBridgeConfig() {
      return null;
    },
    async saveProjectFile({ suggestedName, contents }) {
      const filename = suggestedName.endsWith('.spliter')
        ? suggestedName
        : `${suggestedName}.spliter`;
      triggerBrowserDownload(filename, contents, 'application/json;charset=utf-8');
      return { cancelled: false, path: filename };
    },
    async openProjectFile() {
      if (typeof document === 'undefined') {
        return { cancelled: true, path: null, contents: null };
      }
      return new Promise<OpenFileResult>((resolve) => {
        const input = document.createElement('input');
        input.type = 'file';
        input.accept = '.spliter,.json,application/json';
        let settled = false;
        const finish = (res: OpenFileResult) => {
          if (settled) return;
          settled = true;
          resolve(res);
        };
        input.addEventListener('change', () => {
          const file = input.files?.[0];
          if (!file) {
            finish({ cancelled: true, path: null, contents: null });
            return;
          }
          if (file.size > 10 * 1024 * 1024) {
            finish({ cancelled: true, path: null, contents: null });
            return;
          }
          file
            .text()
            .then((text) => finish({ cancelled: false, path: file.name, contents: text }))
            .catch(() => finish({ cancelled: true, path: null, contents: null }));
        });
        input.addEventListener('cancel', () => {
          finish({ cancelled: true, path: null, contents: null });
        });
        input.click();
      });
    },
    async exportDiagnosticsBundle(extraJson) {
      let clientState: unknown = null;
      if (extraJson) {
        try {
          clientState = JSON.parse(extraJson);
        } catch {
          clientState = { raw: extraJson.slice(0, 4096) };
        }
      }
      const bundle = {
        app: 'SPLITER',
        version: APP_VERSION,
        runtime: 'web',
        exportedAt: new Date().toISOString(),
        clientState,
      };
      const filename = `spliter-diagnostics-${new Date().toISOString().slice(0, 10)}.json`;
      triggerBrowserDownload(filename, JSON.stringify(bundle, null, 2), 'application/json;charset=utf-8');
      return { cancelled: false, path: filename };
    },
  };
}

export function createTauriPlatformBridge(options: {
  invoke: TauriInvokeFn;
  listen?: TauriListenFn | null;
}): StudioPlatformBridge {
  const { invoke, listen } = options;

  return {
    getRuntimeInfo() {
      return {
        runtime: 'tauri-windows',
        version: APP_VERSION,
        supportsNativeFileDialog: true,
        supportsDesktopAutoUpdate: true,
      };
    },
    async checkForDesktopUpdate(channel) {
      const payload = await invoke<DesktopUpdateDescriptor | null>('check_update', { channel });
      if (!payload) return null;
      return {
        ...payload,
        channel: payload.channel ?? channel,
        currentVersion: payload.currentVersion ?? APP_VERSION,
      };
    },
    async downloadAndInstallDesktopUpdate(channel, onProgress) {
      let unlisten: (() => void) | null = null;
      try {
        if (onProgress && listen) {
          unlisten = await listen<DesktopUpdateProgress>(UPDATE_PROGRESS_EVENT, (event) => {
            if (event?.payload) {
              onProgress(event.payload);
            }
          });
        }
        await invoke<void>('install_update', { channel });
      } finally {
        if (unlisten) {
          try {
            unlisten();
          } catch {
            // Ignore listener cleanup errors
          }
        }
      }
    },
    async cancelDesktopUpdateDownload() {
      await invoke<void>('cancel_update_download');
    },
    async relaunchDesktopApp() {
      await invoke<void>('apply_staged_update_and_relaunch');
    },
    async closeMainWindow() {
      await invoke<void>('close_main_window');
    },
    async getBridgeStatus() {
      return invoke<BridgeRuntimeStatus>('get_bridge_status');
    },
    async restartBridge() {
      return invoke<BridgeRuntimeStatus>('restart_bridge');
    },
    async getBridgeConfig() {
      return invoke<BridgeConfig>('get_bridge_config');
    },
    async saveBridgeConfig(config, restartNow = true) {
      return invoke<BridgeRuntimeStatus>('save_bridge_config', { config, restartNow });
    },
    async saveProjectFile({ suggestedName, contents, path }) {
      return invoke<SaveFileResult>('save_project_file', {
        suggestedName,
        contents,
        path: path ?? null,
      });
    },
    async openProjectFile(path) {
      return invoke<OpenFileResult>('open_project_file', {
        path: path ?? null,
      });
    },
    async exportDiagnosticsBundle(extraJson) {
      return invoke<SaveFileResult>('export_diagnostics_bundle', {
        extraJson: extraJson ?? null,
      });
    },
  };
}

let cachedBridge: StudioPlatformBridge | null = null;

export function getStudioPlatformBridge(): StudioPlatformBridge {
  if (cachedBridge) return cachedBridge;
  const invoke = resolveGlobalTauriInvoke();
  if (invoke) {
    cachedBridge = createTauriPlatformBridge({
      invoke,
      listen: resolveGlobalTauriListen(),
    });
  } else {
    cachedBridge = createBrowserPlatformBridge();
  }
  return cachedBridge;
}

export function resetPlatformBridgeCacheForTests(): void {
  cachedBridge = null;
}
