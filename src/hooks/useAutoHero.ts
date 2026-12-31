import { useEffect, useRef } from 'react';
import { getActiveHostIds, useStudioStore } from '../store/useStudioStore';
import { resolveSlotTag } from '../utils/sourceTags';
import { layoutSupportsHero } from '../utils/layoutEngine';

/**
 * Deterministic voice-activated Hero promotion controller + periodic signal watchdog.
 * - Uses a consistent snapshot source of truth (`program` when autoTake is ON, `preview` otherwise).
 * - Respects `custom` layout structure (doesn't hard-block if a separate speaker zone exists).
 * - Runs the freeze/stale frame & audio decay watchdog even when Auto-Hero is disabled.
 */
export function useAutoHero() {
  const candidateRef = useRef<{ slotId: number; startedAt: number } | null>(null);
  const lastSwitchRef = useRef<number>(0);
  const lastWatchdogRef = useRef<number>(0);

  useEffect(() => {
    const tick = () => {
      const now = Date.now();
      const s = useStudioStore.getState();

      // Always keep the freeze/stale frame & audio-decay watchdog running every ~500ms
      if (now - lastWatchdogRef.current >= 500) {
        lastWatchdogRef.current = now;
        s.runSignalWatchdog();
      }

      const { autoHero, preview, program, audioLevels, autoHeroCandidateId, autoHeroProgress } = s;

      if (!autoHero.enabled || autoHero.locked) {
        candidateRef.current = null;
        if (autoHeroCandidateId !== null || autoHeroProgress !== 0) {
          s.setAutoHeroTelemetry(null, 0);
        }
        return;
      }

      // Single consistent source of truth for candidate discovery and current hero comparison
      const activeSnap = autoHero.autoTake ? program : preview;
      if (!layoutSupportsHero(activeSnap.layout)) {
        candidateRef.current = null;
        if (autoHeroCandidateId !== null || autoHeroProgress !== 0) {
          s.setAutoHeroTelemetry(null, 0);
        }
        return;
      }

      const activeHostIds = getActiveHostIds(activeSnap);

      // Protect Graphics: block global Auto-Hero only when live graphics share non-custom stage
      const hasLiveGraphics = activeSnap.slots.some(
        (sl) =>
          sl.enabled &&
          sl.signalStatus === 'online' &&
          resolveSlotTag(sl, activeHostIds) === 'graphics',
      );
      if (hasLiveGraphics && activeSnap.layout !== 'custom') {
        candidateRef.current = null;
        if (autoHeroCandidateId !== null || autoHeroProgress !== 0) {
          s.setAutoHeroTelemetry(null, 0);
        }
        return;
      }

      // In custom layouts, skip Auto-Hero if manualOrder is locked with no dynamic hero benefit
      if (activeSnap.layout === 'custom' && !activeSnap.activeCustomLayout) {
        candidateRef.current = null;
        if (autoHeroCandidateId !== null || autoHeroProgress !== 0) {
          s.setAutoHeroTelemetry(null, 0);
        }
        return;
      }

      const cooldownMs = Math.max(1000, autoHero.cooldownSeconds * 1000);
      if (now - lastSwitchRef.current < cooldownMs) {
        candidateRef.current = null;
        if (autoHeroCandidateId !== null || autoHeroProgress !== 0) {
          s.setAutoHeroTelemetry(null, 0);
        }
        return;
      }

      // Find loudest eligible speaker above threshold (exclude graphics & muted/offline feeds)
      let loudestId: number | null = null;
      let loudestLevel = autoHero.threshold - 0.01;

      for (const slot of activeSnap.slots) {
        if (!slot.enabled || slot.signalStatus !== 'online' || slot.audioMode === 'mute') continue;
        const tag = resolveSlotTag(slot, activeHostIds);
        if (tag === 'graphics') continue;
        const level = audioLevels[slot.id] ?? 0;
        if (level >= autoHero.threshold && level > loudestLevel) {
          loudestLevel = level;
          loudestId = slot.id;
        }
      }

      if (loudestId === null) {
        candidateRef.current = null;
        if (autoHeroCandidateId !== null || autoHeroProgress !== 0) {
          s.setAutoHeroTelemetry(null, 0);
        }
        return;
      }

      if (loudestId === activeSnap.heroSlotId) {
        candidateRef.current = null;
        if (autoHeroCandidateId !== null || autoHeroProgress !== 0) {
          s.setAutoHeroTelemetry(null, 0);
        }
        return;
      }

      if (!candidateRef.current || candidateRef.current.slotId !== loudestId) {
        candidateRef.current = { slotId: loudestId, startedAt: now };
        s.setAutoHeroTelemetry(loudestId, 0);
        return;
      }

      const holdMs = Math.max(1000, autoHero.holdSeconds * 1000);
      const elapsed = now - candidateRef.current.startedAt;
      const pct = Math.min(100, Math.round((elapsed / holdMs) * 100));

      if (elapsed >= holdMs) {
        lastSwitchRef.current = now;
        const winnerId = candidateRef.current.slotId;
        candidateRef.current = null;
        s.setAutoHeroTelemetry(null, 0);
        s.promoteAutoHero(winnerId);
      } else {
        s.setAutoHeroTelemetry(loudestId, pct);
      }
    };

    const timer = window.setInterval(tick, 100);
    return () => window.clearInterval(timer);
  }, []);
}
