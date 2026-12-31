import {
  type DesktopUpdateChannel,
  type DesktopUpdateDescriptor,
  type DesktopUpdateProgress,
  type StudioPlatformBridge,
  getStudioPlatformBridge,
} from './platformBridge.ts';

export type DesktopUpdatePhase =
  | 'idle'
  | 'checking'
  | 'available'
  | 'downloading'
  | 'readyToRestart'
  | 'upToDate'
  | 'webRuntime'
  | 'error';

export type DesktopUpdateErrorKind = 'network' | 'integrity' | 'precheck' | 'unknown';

export interface DesktopUpdaterSnapshot {
  phase: DesktopUpdatePhase;
  channel: DesktopUpdateChannel;
  availableUpdate: DesktopUpdateDescriptor | null;
  progress: DesktopUpdateProgress | null;
  errorMessage: string | null;
  errorKind: DesktopUpdateErrorKind | null;
  skippedVersion: string | null;
  autoCheckEnabled: boolean;
  modalOpen: boolean;
  lastCheckedAt: number | null;
}

export interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export const UPDATE_SKIPPED_VERSION_KEY = 'spliter.updater.skippedVersion';
export const UPDATE_AUTO_CHECK_KEY = 'spliter.updater.autoCheck';
export const UPDATE_CHANNEL_KEY = 'spliter.updater.channel';
export const STARTUP_UPDATE_CHECK_DELAY_MS = 3000;

function getDefaultStorage(): StorageLike | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

export function classifyDesktopUpdateError(message: string): DesktopUpdateErrorKind {
  const lower = message.toLowerCase();
  if (
    lower.includes('precheck') ||
    lower.includes('snapshot') ||
    lower.includes('backup') ||
    lower.includes('save failed')
  ) {
    return 'precheck';
  }
  if (
    lower.includes('sha-256') ||
    lower.includes('sha256') ||
    lower.includes('checksum') ||
    lower.includes('digest') ||
    lower.includes('invalid pe') ||
    lower.includes('mz') ||
    lower.includes('integrity') ||
    lower.includes('untrusted') ||
    lower.includes('allowlist') ||
    lower.includes('redirect') ||
    lower.includes('incomplete download') ||
    lower.includes('too small')
  ) {
    return 'integrity';
  }
  if (
    lower.includes('network') ||
    lower.includes('timeout') ||
    lower.includes('timed out') ||
    lower.includes('offline') ||
    lower.includes('connection') ||
    lower.includes('reset') ||
    lower.includes('dns') ||
    lower.includes('http ') ||
    lower.includes('status 5') ||
    lower.includes('status 4') ||
    lower.includes('rate limit') ||
    lower.includes('fetch')
  ) {
    return 'network';
  }
  return 'unknown';
}

function readSkippedVersion(storage: StorageLike | null): string | null {
  try {
    const val = storage?.getItem(UPDATE_SKIPPED_VERSION_KEY);
    return val && val.trim().length > 0 ? val.trim() : null;
  } catch {
    return null;
  }
}

function readAutoCheck(storage: StorageLike | null): boolean {
  try {
    const val = storage?.getItem(UPDATE_AUTO_CHECK_KEY);
    return val === null ? true : val !== 'false';
  } catch {
    return true;
  }
}

function readChannel(storage: StorageLike | null): DesktopUpdateChannel {
  try {
    return storage?.getItem(UPDATE_CHANNEL_KEY) === 'beta' ? 'beta' : 'stable';
  } catch {
    return 'stable';
  }
}

export interface DesktopUpdaterStore {
  getSnapshot(): DesktopUpdaterSnapshot;
  subscribe(listener: () => void): () => void;
  setModalOpen(open: boolean): void;
  setAutoCheckEnabled(enabled: boolean): void;
  setChannel(channel: DesktopUpdateChannel): void;
  skipAvailableVersion(): void;
  clearSkippedVersion(): void;
  checkForUpdates(options?: { silent?: boolean; openModalIfFound?: boolean }): Promise<DesktopUpdateDescriptor | null>;
  installAvailableUpdate(options?: {
    beforeInstall?: () => Promise<void> | void;
    autoRelaunch?: boolean;
  }): Promise<boolean>;
  cancelDownload(): Promise<void>;
  relaunchNow(): Promise<void>;
  dismissError(): void;
}

export function createDesktopUpdaterStore(options?: {
  bridge?: StudioPlatformBridge;
  storage?: StorageLike | null;
  now?: () => number;
}): DesktopUpdaterStore {
  const getBridge = () => options?.bridge ?? getStudioPlatformBridge();
  const storage = options?.storage === undefined ? getDefaultStorage() : options.storage;
  const now = options?.now ?? (() => Date.now());

  let state: DesktopUpdaterSnapshot = {
    phase: 'idle',
    channel: readChannel(storage),
    availableUpdate: null,
    progress: null,
    errorMessage: null,
    errorKind: null,
    skippedVersion: readSkippedVersion(storage),
    autoCheckEnabled: readAutoCheck(storage),
    modalOpen: false,
    lastCheckedAt: null,
  };

  let activeInstallId = 0;
  let activeCheckId = 0;
  const listeners = new Set<() => void>();

  const emit = () => {
    for (const listener of listeners) {
      listener();
    }
  };

  const patch = (partial: Partial<DesktopUpdaterSnapshot>) => {
    state = { ...state, ...partial };
    emit();
  };

  return {
    getSnapshot() {
      return state;
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    setModalOpen(open) {
      patch({ modalOpen: open });
    },

    setAutoCheckEnabled(enabled) {
      try {
        storage?.setItem(UPDATE_AUTO_CHECK_KEY, enabled ? 'true' : 'false');
      } catch {
        // Ignore storage error
      }
      patch({ autoCheckEnabled: enabled });
    },

    setChannel(channel) {
      try {
        storage?.setItem(UPDATE_CHANNEL_KEY, channel);
      } catch {
        // Ignore storage error
      }
      patch({ channel });
    },

    skipAvailableVersion() {
      const version = state.availableUpdate?.version;
      if (!version) return;
      try {
        storage?.setItem(UPDATE_SKIPPED_VERSION_KEY, version);
      } catch {
        // Ignore storage error
      }
      patch({ skippedVersion: version, modalOpen: false });
    },

    clearSkippedVersion() {
      try {
        storage?.removeItem(UPDATE_SKIPPED_VERSION_KEY);
      } catch {
        // Ignore storage error
      }
      patch({ skippedVersion: null });
    },

    async checkForUpdates(checkOpts) {
      const silent = checkOpts?.silent ?? false;
      const openModalIfFound = checkOpts?.openModalIfFound ?? !silent;
      const bridge = getBridge();
      const runtime = bridge.getRuntimeInfo();

      if (!runtime.supportsDesktopAutoUpdate) {
        if (!silent) {
          patch({
            phase: 'webRuntime',
            errorMessage: null,
            errorKind: null,
            lastCheckedAt: now(),
            modalOpen: true,
          });
        }
        return null;
      }

      if (state.phase === 'downloading' || state.phase === 'readyToRestart') {
        return state.availableUpdate;
      }

      const checkId = ++activeCheckId;
      patch({
        phase: 'checking',
        errorMessage: null,
        errorKind: null,
        ...(silent ? {} : { modalOpen: true }),
      });

      try {
        const descriptor = await bridge.checkForDesktopUpdate(state.channel);
        if (checkId !== activeCheckId) return null;

        if (!descriptor) {
          patch({
            phase: 'upToDate',
            availableUpdate: null,
            progress: null,
            errorMessage: null,
            errorKind: null,
            lastCheckedAt: now(),
          });
          return null;
        }

        // If a newer version arrived than the previously skipped one, clear stale skip
        let skippedVersion = state.skippedVersion;
        if (skippedVersion && skippedVersion !== descriptor.version) {
          skippedVersion = null;
          try {
            storage?.removeItem(UPDATE_SKIPPED_VERSION_KEY);
          } catch {
            // Ignore storage error
          }
        }

        const isSkipped = silent && skippedVersion === descriptor.version;
        patch({
          phase: 'available',
          availableUpdate: descriptor,
          progress: null,
          errorMessage: null,
          errorKind: null,
          skippedVersion,
          lastCheckedAt: now(),
          modalOpen: isSkipped ? false : openModalIfFound,
        });
        return descriptor;
      } catch (err) {
        if (checkId !== activeCheckId) return null;
        const message = err instanceof Error ? err.message : String(err);
        if (silent) {
          // Offline/network failures on startup check must degrade quietly
          patch({
            phase: 'idle',
            errorMessage: null,
            errorKind: null,
            lastCheckedAt: now(),
          });
          return null;
        }
        patch({
          phase: 'error',
          errorMessage: message,
          errorKind: classifyDesktopUpdateError(message),
          lastCheckedAt: now(),
          modalOpen: true,
        });
        return null;
      }
    },

    async installAvailableUpdate(installOpts) {
      if (state.phase === 'downloading' || state.phase === 'readyToRestart') {
        return false;
      }
      if (!state.availableUpdate) {
        return false;
      }

      const bridge = getBridge();
      if (!bridge.getRuntimeInfo().supportsDesktopAutoUpdate) {
        patch({ phase: 'webRuntime', modalOpen: true });
        return false;
      }

      const installId = ++activeInstallId;

      // Mandatory pre-install safety snapshot BEFORE starting download
      if (installOpts?.beforeInstall) {
        try {
          await installOpts.beforeInstall();
        } catch (err) {
          if (installId !== activeInstallId) return false;
          const message = err instanceof Error ? err.message : String(err);
          patch({
            phase: 'error',
            errorMessage: message,
            errorKind: 'precheck',
            progress: null,
            modalOpen: true,
          });
          return false;
        }
      }

      if (installId !== activeInstallId) return false;

      patch({
        phase: 'downloading',
        progress: {
          downloadedBytes: 0,
          totalBytes: state.availableUpdate.downloadSizeBytes ?? null,
          percent: 0,
        },
        errorMessage: null,
        errorKind: null,
        modalOpen: true,
      });

      try {
        await bridge.downloadAndInstallDesktopUpdate(state.channel, (progress) => {
          if (installId !== activeInstallId) return;
          patch({ progress });
        });

        if (installId !== activeInstallId) return false;

        patch({
          phase: 'readyToRestart',
          progress: {
            downloadedBytes: state.availableUpdate.downloadSizeBytes ?? state.progress?.totalBytes ?? 0,
            totalBytes: state.availableUpdate.downloadSizeBytes ?? state.progress?.totalBytes ?? null,
            percent: 100,
          },
          errorMessage: null,
          errorKind: null,
        });

        if (installOpts?.autoRelaunch !== false) {
          await bridge.relaunchDesktopApp();
        }
        return true;
      } catch (err) {
        if (installId !== activeInstallId) return false;
        const message = err instanceof Error ? err.message : String(err);
        if (message.includes('UPDATE_CANCELLED')) {
          patch({
            phase: 'available',
            progress: null,
            errorMessage: null,
            errorKind: null,
          });
          return false;
        }
        patch({
          phase: 'error',
          errorMessage: message,
          errorKind: classifyDesktopUpdateError(message),
          progress: null,
          modalOpen: true,
        });
        return false;
      }
    },

    async cancelDownload() {
      if (state.phase !== 'downloading') return;
      activeInstallId += 1;
      const bridge = getBridge();
      patch({
        phase: 'available',
        progress: null,
        errorMessage: null,
        errorKind: null,
      });
      try {
        await bridge.cancelDesktopUpdateDownload?.();
      } catch {
        // Already reset UI safely; stale callbacks are dropped by activeInstallId
      }
    },

    async relaunchNow() {
      await getBridge().relaunchDesktopApp();
    },

    dismissError() {
      if (state.availableUpdate) {
        patch({ phase: 'available', errorMessage: null, errorKind: null });
      } else {
        patch({ phase: 'idle', errorMessage: null, errorKind: null, modalOpen: false });
      }
    },
  };
}

export const desktopUpdaterStore = createDesktopUpdaterStore();
