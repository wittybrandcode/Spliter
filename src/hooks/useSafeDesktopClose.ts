import { useEffect } from 'react';
import { runSafeDesktopClose } from '../services/pendingSaveGuard';
import { getStudioPlatformBridge, isTauriDesktopRuntime } from '../services/platformBridge';

interface TauriWindowHandle {
  onCloseRequested?: (
    handler: (event: { preventDefault: () => void }) => Promise<void> | void,
  ) => Promise<() => void>;
  destroy?: () => Promise<void>;
}

interface TauriGlobalWithWindow {
  __TAURI__?: {
    window?: {
      getCurrentWindow?: () => TauriWindowHandle;
    };
  };
}

/**
 * Registers Tauri v2 native window close protection without ever calling
 * event.preventDefault() inside browser `beforeunload` (which stalls WebView2).
 */
export function useSafeDesktopClose(options: {
  hasPendingSaves: () => boolean;
  flushPendingSaves: () => Promise<void>;
}) {
  useEffect(() => {
    if (!isTauriDesktopRuntime()) return;
    const tauriWin = (window as unknown as TauriGlobalWithWindow).__TAURI__?.window?.getCurrentWindow?.();
    if (!tauriWin?.onCloseRequested) return;

    let unlisten: (() => void) | null = null;
    let disposed = false;

    void tauriWin
      .onCloseRequested(async (event) => {
        if (!options.hasPendingSaves()) return;
        event.preventDefault();
        const bridge = getStudioPlatformBridge();
        await runSafeDesktopClose({
          hasPendingSaves: options.hasPendingSaves,
          flushPendingSaves: options.flushPendingSaves,
          destroyWindow: async () => {
            if (!tauriWin.destroy) throw new Error('window.destroy unavailable');
            await tauriWin.destroy();
          },
          fallbackClose: async () => {
            await bridge.closeMainWindow?.();
          },
        });
      })
      .then((fn) => {
        if (disposed) fn();
        else unlisten = fn;
      })
      .catch(() => {
        // Ignore if window listener registration is unavailable
      });

    return () => {
      disposed = true;
      unlisten?.();
    };
  }, [options]);
}
