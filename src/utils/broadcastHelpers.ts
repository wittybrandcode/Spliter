import { NameplateSettings, SceneSnapshot, SlotConfig } from '../types';
import { resolveEffectiveDisplayMode } from './nameplateRenderer';

export type PreTakeWarningCode =
  | 'voice-no-audio'
  | 'empty-live-text'
  | 'empty-location'
  | 'empty-badge';

export interface PreTakeWarning {
  code: PreTakeWarningCode;
  slotId: number;
  slotName: string;
  message: string;
}

export interface PreTakeGuardrailResult {
  warnings: PreTakeWarning[];
  canTakeCleanly: boolean;
}

/**
 * Normalizes an audio source key for consistent dictionary lookups across UI, store, and sync.
 */
export function normalizeAudioSourceKey(raw: string | null | undefined): string {
  return (raw ?? '').trim().toUpperCase();
}

/**
 * Checks active on-air preview slots for common broadcast mistakes before pressing TAKE.
 */
export function evaluatePreTakeGuardrails(snapshot: SceneSnapshot): PreTakeGuardrailResult {
  const warnings: PreTakeWarning[] = [];
  if (!snapshot.nameplate.showAll) {
    return { warnings, canTakeCleanly: true };
  }

  for (const slot of snapshot.slots) {
    if (!slot.enabled || slot.signalStatus !== 'online') continue;
    const mode = resolveEffectiveDisplayMode(slot, snapshot.nameplate);
    const slotName = slot.name.trim() || `مصدر #${slot.id}`;
    const audioOnlySrc = (slot.audioOnlySource ?? '').trim();

    if (mode === 'voice-statement' && slot.showLowerThird && !audioOnlySrc) {
      warnings.push({
        code: 'voice-no-audio',
        slotId: slot.id,
        slotName,
        message: `${slotName} (#${slot.id}): نوع «تصريح صوتي» بدون مصدر صوت فقط مرتبط.`,
      });
    }

    if (mode === 'badge-only') {
      const showLive = slot.showLive ?? true;
      const showLoc = Boolean(slot.showLocation);
      if (!showLive && !showLoc) {
        warnings.push({
          code: 'empty-badge',
          slotId: slot.id,
          slotName,
          message: `${slotName} (#${slot.id}): نوع «مباشر + مكان» لكن كلا الخيارين مخفيان.`,
        });
      } else {
        if (showLive && !(slot.liveText ?? 'مباشر').trim()) {
          warnings.push({
            code: 'empty-live-text',
            slotId: slot.id,
            slotName,
            message: `${slotName} (#${slot.id}): عبارة «مباشر» مفعّلة لكن النص فارغ.`,
          });
        }
        if (showLoc && !(slot.locationText ?? '').trim()) {
          warnings.push({
            code: 'empty-location',
            slotId: slot.id,
            slotName,
            message: `${slotName} (#${slot.id}): خانة «المكان» مفعّلة لكن بدون نص موقع.`,
          });
        }
      }
    }

    if (mode === 'both' && (slot.showLive ?? true) && !(slot.liveText ?? 'مباشر').trim()) {
      warnings.push({
        code: 'empty-live-text',
        slotId: slot.id,
        slotName,
        message: `${slotName} (#${slot.id}): عبارة «مباشر» مفعّلة لكن النص فارغ.`,
      });
    }
  }

  return {
    warnings,
    canTakeCleanly: warnings.length === 0,
  };
}

/**
 * Resolves the effective Lower-Third Auto-Out timeout in seconds for a single slot.
 * Explicit `slot.autoOutSeconds === 0` keeps that slot permanently visible even when global Auto-Out is set.
 */
export function resolveSlotAutoOutSeconds(
  slot: Pick<SlotConfig, 'autoOutSeconds'>,
  nameplate: Pick<NameplateSettings, 'autoOutSeconds'>,
): number {
  if (
    typeof slot.autoOutSeconds === 'number' &&
    Number.isFinite(slot.autoOutSeconds) &&
    slot.autoOutSeconds >= 0
  ) {
    return Math.min(120, Math.round(slot.autoOutSeconds));
  }
  const globalSecs = nameplate.autoOutSeconds ?? 0;
  return Number.isFinite(globalSecs) && globalSecs > 0
    ? Math.min(120, Math.round(globalSecs))
    : 0;
}

/**
 * Resolves the meter level (0..100) driving a slot's voice-statement bars and AUD mini-meter.
 * When `audioOnlySource` is linked, prefers that source's meter reading before falling back to the video slot.
 */
export function resolveAudioMeterLevel(
  slot: Pick<SlotConfig, 'id' | 'audioOnlySource'>,
  audioLevelsBySlot: Record<number, number> | undefined,
  audioLevelsBySource: Record<string, number> | undefined,
): number {
  const key = normalizeAudioSourceKey(slot.audioOnlySource);
  if (key && audioLevelsBySource) {
    const bound = audioLevelsBySource[key];
    if (typeof bound === 'number' && Number.isFinite(bound)) {
      return Math.max(0, Math.min(100, bound));
    }
  }
  const fallback = audioLevelsBySlot?.[slot.id];
  if (typeof fallback === 'number' && Number.isFinite(fallback)) {
    return Math.max(0, Math.min(100, fallback));
  }
  return 0;
}

/**
 * Computes the next cue index in a linear rundown queue (clamps at the end cleanly or wraps when requested).
 */
export function getNextRundownIndex(
  currentIndex: number | null,
  totalItems: number,
  wrap = false,
): number | null {
  if (totalItems <= 0) return null;
  if (currentIndex === null || currentIndex < 0 || currentIndex >= totalItems) return 0;
  if (currentIndex + 1 < totalItems) return currentIndex + 1;
  return wrap ? 0 : currentIndex;
}
