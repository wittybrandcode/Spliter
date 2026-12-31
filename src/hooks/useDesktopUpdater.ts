import { useEffect, useSyncExternalStore } from 'react';
import {
  STARTUP_UPDATE_CHECK_DELAY_MS,
  desktopUpdaterStore,
} from '../services/desktopUpdaterService';
import { isTauriDesktopRuntime } from '../services/platformBridge';

export function useDesktopUpdater(options?: { enableStartupCheck?: boolean }) {
  const enableStartupCheck = options?.enableStartupCheck ?? true;

  const snapshot = useSyncExternalStore(
    desktopUpdaterStore.subscribe,
    desktopUpdaterStore.getSnapshot,
    desktopUpdaterStore.getSnapshot,
  );

  useEffect(() => {
    if (!enableStartupCheck) return;
    if (!snapshot.autoCheckEnabled) return;
    if (!isTauriDesktopRuntime()) return;

    const timer = window.setTimeout(() => {
      void desktopUpdaterStore.checkForUpdates({ silent: true, openModalIfFound: true });
    }, STARTUP_UPDATE_CHECK_DELAY_MS);

    return () => {
      window.clearTimeout(timer);
    };
  }, [enableStartupCheck, snapshot.autoCheckEnabled]);

  return {
    ...snapshot,
    isDesktopRuntime: isTauriDesktopRuntime(),
    setModalOpen: desktopUpdaterStore.setModalOpen,
    setAutoCheckEnabled: desktopUpdaterStore.setAutoCheckEnabled,
    setChannel: desktopUpdaterStore.setChannel,
    skipAvailableVersion: desktopUpdaterStore.skipAvailableVersion,
    clearSkippedVersion: desktopUpdaterStore.clearSkippedVersion,
    checkForUpdates: desktopUpdaterStore.checkForUpdates,
    installAvailableUpdate: desktopUpdaterStore.installAvailableUpdate,
    cancelDownload: desktopUpdaterStore.cancelDownload,
    relaunchNow: desktopUpdaterStore.relaunchNow,
    dismissError: desktopUpdaterStore.dismissError,
  };
}
