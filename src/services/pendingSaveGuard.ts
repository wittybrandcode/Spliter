export const DEFAULT_CLOSE_FLUSH_TIMEOUT_MS = 2500;

export interface SafeCloseDeps {
  hasPendingSaves: () => boolean;
  flushPendingSaves: () => Promise<void>;
  destroyWindow: () => Promise<void>;
  fallbackClose: () => Promise<void>;
  timeoutMs?: number;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Flush timed out after ${timeoutMs}ms`));
    }, timeoutMs);
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      },
    );
  });
}

let inFlightClose = false;

export async function runSafeDesktopClose(deps: SafeCloseDeps): Promise<'immediate' | 'flushed' | 'fallback' | 'ignored'> {
  if (!deps.hasPendingSaves()) {
    return 'immediate';
  }
  if (inFlightClose) {
    return 'ignored';
  }
  inFlightClose = true;
  const timeoutMs = deps.timeoutMs ?? DEFAULT_CLOSE_FLUSH_TIMEOUT_MS;

  try {
    try {
      await withTimeout(deps.flushPendingSaves(), timeoutMs);
    } catch {
      // Never trap the window open if a flush hangs or errors
    }

    try {
      await deps.destroyWindow();
      return 'flushed';
    } catch {
      await deps.fallbackClose();
      return 'fallback';
    }
  } finally {
    inFlightClose = false;
  }
}

export function resetCloseGuardForTests(): void {
  inFlightClose = false;
}
