import { Lock, Mic, ShieldCheck, Unlock } from 'lucide-react';
import { getActiveHostIds, useStudioStore } from '../store/useStudioStore';
import { resolveSlotTag } from '../utils/sourceTags';

export function AutoHeroSection() {
  const {
    preview,
    autoHero,
    audioLevels,
    autoHeroCandidateId,
    autoHeroProgress,
    updateAutoHero,
    toggleAutoHeroLock,
    setSlotTestLevel,
  } = useStudioStore();

  const activeCandidate =
    autoHeroCandidateId !== null
      ? preview.slots.find((sl) => sl.id === autoHeroCandidateId)
      : null;
  const activeHostIds = getActiveHostIds(preview);
  const hasLiveGraphics = preview.slots.some(
    (sl) =>
      sl.enabled &&
      sl.signalStatus === 'online' &&
      resolveSlotTag(sl, activeHostIds) === 'graphics',
  );

  return (
    <section className="space-y-2.5 pt-3 border-t border-[#1c222e]">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Mic
            size={16}
            className={autoHero.enabled && !autoHero.locked ? 'text-[#4ade80]' : 'text-[#8b95a7]'}
          />
          <h3 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
            Auto-Hero
          </h3>
        </div>
        <button
          onClick={() => updateAutoHero({ enabled: !autoHero.enabled })}
          className={`h-8 px-3.5 text-[11px] font-mono font-bold cursor-pointer ${
            autoHero.enabled ? 'tc-key-green' : 'tc-key-off'
          }`}
        >
          {autoHero.enabled ? 'ON' : 'OFF'}
        </button>
      </div>

      {autoHero.enabled && (
        <div className="space-y-2.5">
          <div className="grid grid-cols-2 gap-1.5">
            <button
              onClick={toggleAutoHeroLock}
              title="Manual override lock (L)"
              className={`h-9 px-3 text-[12px] font-mono font-bold flex items-center justify-center gap-1.5 cursor-pointer ${
                autoHero.locked ? 'tc-key-blue' : 'tc-key-green'
              }`}
            >
              {autoHero.locked ? <Lock size={15} /> : <Unlock size={15} />}
              <span>{autoHero.locked ? 'LOCK' : 'AUTO'}</span>
            </button>

            <button
              onClick={() => updateAutoHero({ autoTake: !autoHero.autoTake })}
              title="Stage in PVW or fire TAKE automatically"
              className={`h-9 px-3 text-[12px] font-mono font-bold cursor-pointer ${
                autoHero.autoTake ? 'tc-key-green' : 'tc-key-off'
              }`}
            >
              {autoHero.autoTake ? 'AUTO TAKE' : 'PVW ONLY'}
            </button>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-mono text-[#9aa3b4]">
                <span>Hold</span>
                <span className="tabular-nums font-semibold text-[#e6eaf2]">{autoHero.holdSeconds.toFixed(1)}s</span>
              </div>
              <input
                type="range"
                min={10}
                max={80}
                step={5}
                value={Math.round(autoHero.holdSeconds * 10)}
                onChange={(e) => updateAutoHero({ holdSeconds: Number(e.target.value) / 10 })}
                className="console-slider"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-mono text-[#9aa3b4]">
                <span>Trig</span>
                <span className="tabular-nums font-semibold text-[#e6eaf2]">{autoHero.threshold}%</span>
              </div>
              <input
                type="range"
                min={15}
                max={90}
                value={autoHero.threshold}
                onChange={(e) => updateAutoHero({ threshold: Number(e.target.value) })}
                className="console-slider"
              />
            </div>

            <div className="space-y-1">
              <div className="flex justify-between text-[11px] font-mono text-[#9aa3b4]">
                <span>Cool</span>
                <span className="tabular-nums font-semibold text-[#e6eaf2]">{autoHero.cooldownSeconds}s</span>
              </div>
              <input
                type="range"
                min={1}
                max={10}
                value={autoHero.cooldownSeconds}
                onChange={(e) => updateAutoHero({ cooldownSeconds: Number(e.target.value) })}
                className="console-slider"
              />
            </div>
          </div>

          {hasLiveGraphics && (
            <div className="px-2 py-1.5 bg-[#1a2232] text-[#facc15] text-[10px] font-mono font-bold flex items-center gap-1.5">
              <ShieldCheck size={13} strokeWidth={2.4} className="shrink-0" />
              <span>GFX LOCK — Graphics protected from Auto-Hero</span>
            </div>
          )}

          {activeCandidate && !autoHero.locked && !hasLiveGraphics && (
            <div className="p-2 bg-[#090b0f] space-y-1.5">
              <div className="flex items-center justify-between text-[12px] font-mono">
                <span className="text-[#e6eaf2] truncate" dir="auto">{activeCandidate.name}</span>
                <span className="tabular-nums font-bold text-[#60a5fa]">{autoHeroProgress}%</span>
              </div>
              <div className="w-full h-1.5 bg-[#1a1e26] overflow-hidden">
                <div className="h-full bg-[#2563eb]" style={{ width: `${autoHeroProgress}%` }} />
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5" title="Manual speak test trigger">
            {preview.slots
              .filter(
                (sl) =>
                  sl.enabled && resolveSlotTag(sl, activeHostIds) !== 'graphics',
              )
              .map((slot) => {
                const level = audioLevels[slot.id] ?? 0;
                const active = level >= autoHero.threshold;
                return (
                  <button
                    key={slot.id}
                    onClick={() => setSlotTestLevel(slot.id, active ? 0 : Math.min(100, autoHero.threshold + 25))}
                    title={`Test speak: ${slot.name}`}
                    className={`w-9 h-8 text-[12px] font-mono font-bold cursor-pointer ${
                      active ? 'tc-key-green' : 'tc-key-off'
                    }`}
                  >
                    {slot.id}
                  </button>
                );
              })}
          </div>
        </div>
      )}
    </section>
  );
}
