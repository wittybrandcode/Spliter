export type WelcomeBootPhase = 'loading' | 'awaiting-click' | 'exiting' | 'ready';

export const WELCOME_BOOT_DURATION_MS = 1450;
export const WELCOME_BOOT_EXIT_MS = 420;
export const WELCOME_BOOT_VIEWBOX_W = 440;
export const WELCOME_BOOT_VIEWBOX_H = 176;

/**
 * Computes eased stroke/reveal progress [0..1] for the Arabic SVG wordmark boot animation.
 * Smooth cubic-bezier ease-out so the calligraphy glides briskly from right to left.
 */
export function computeStrokeFormationProgress(
  elapsedMs: number,
  durationMs: number = WELCOME_BOOT_DURATION_MS,
): number {
  if (!Number.isFinite(elapsedMs) || elapsedMs <= 0) return 0;
  if (!Number.isFinite(durationMs) || durationMs <= 0) return 1;
  const t = Math.min(1, elapsedMs / durationMs);
  return 1 - Math.pow(1 - t, 2.8);
}

/**
 * Returns an SVG clip rect sweeping right-to-left to match Arabic reading direction.
 */
export function computeRtlWordmarkRevealClip(
  progress: number,
  viewBoxWidth: number = WELCOME_BOOT_VIEWBOX_W,
  viewBoxHeight: number = WELCOME_BOOT_VIEWBOX_H,
): { x: number; y: number; width: number; height: number } {
  const clamped = Number.isFinite(progress) ? Math.max(0, Math.min(1, progress)) : 0;
  const width = Math.round(viewBoxWidth * clamped * 100) / 100;
  const x = Math.round((viewBoxWidth - width) * 100) / 100;
  return { x, y: 0, width, height: viewBoxHeight };
}

export function resolveInitialBootPhase(
  skipBoot: boolean,
  reducedMotion: boolean,
): WelcomeBootPhase {
  if (skipBoot) return 'ready';
  if (reducedMotion) return 'awaiting-click';
  return 'loading';
}
