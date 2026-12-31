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
