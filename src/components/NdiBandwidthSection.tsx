import { useMemo, useState } from 'react';
import { Minus, Plus, RotateCcw } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { getStageDimensions } from '../utils/layoutEngine';
import {
  calculateNdiBandwidth,
  LinkCapacityGbps,
  NdiProfile,
  NdiResolution,
} from '../utils/ndiBandwidth';

const PROFILES: { id: NdiProfile; label: string }[] = [
  { id: 'full', label: 'Full' },
  { id: 'hx3', label: 'HX3' },
  { id: 'hx2', label: 'HX2' },
];

export function NdiBandwidthSection() {
  const { program, output } = useStudioStore();
  const stage = useMemo(() => getStageDimensions(program.geometry), [program.geometry]);
  const sceneActiveCount = useMemo(
    () => program.slots.filter((sl) => sl.enabled).length,
    [program.slots],
  );

  const [manualCount, setManualCount] = useState<number | null>(null);
  const [profile, setProfile] = useState<NdiProfile>('full');
  const [resolution, setResolution] = useState<NdiResolution>('custom');
  const [linkGbps, setLinkGbps] = useState<LinkCapacityGbps>(1);
  const [includeProgramOut, setIncludeProgramOut] = useState(true);
  const [includeReturnFeed, setIncludeReturnFeed] = useState(false);

  const inputCount = manualCount ?? sceneActiveCount;
  const alphaMode = output.ndiAlphaMode ?? 'off';

  const result = useMemo(
    () =>
      calculateNdiBandwidth({
        inputCount,
        includeProgramOut,
        includeReturnFeed,
        profile,
        resolution,
        customWidth: stage.width,
        customHeight: stage.height,
        alphaMode,
        fps: output.fps,
        linkGbps,
        headroomPct: 20,
      }),
    [
      inputCount,
      includeProgramOut,
      includeReturnFeed,
      profile,
      resolution,
      stage.width,
      stage.height,
      alphaMode,
      output.fps,
      linkGbps,
    ],
  );

  const barColor =
    result.status === 'critical'
      ? 'bg-[#ef4444]'
      : result.status === 'caution'
        ? 'bg-[#f59e0b]'
        : 'bg-[#22c55e]';

  const statusTextClass =
    result.status === 'critical'
      ? 'text-[#f87171]'
      : result.status === 'caution'
        ? 'text-[#fbbf24]'
        : 'text-[#4ade80]';

  const formatRate = (mbps: number) =>
    mbps >= 1000 ? `${(mbps / 1000).toFixed(2)}G` : `${mbps}M`;

  return (
    <section className="space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
          نطاق شبكة NDI
        </h2>
        <span className={`text-[13px] font-mono tabular-nums font-bold ${statusTextClass}`}>
          {result.utilizationPct}% / {linkGbps}G
        </span>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        {PROFILES.map((item) => (
          <button
            key={item.id}
            onClick={() => setProfile(item.id)}
            className={`h-9 text-[12px] font-mono font-bold cursor-pointer ${
              profile === item.id ? 'tc-key-blue' : 'tc-key-off'
            }`}
          >
            {item.label}
          </button>
        ))}
      </div>

      <div className="grid grid-cols-3 gap-2">
        <div className="space-y-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-mono text-[#9aa3b4]">مداخل</span>
            {manualCount !== null && (
              <button
                onClick={() => setManualCount(null)}
                className="w-6 h-5 tc-key-off flex items-center justify-center cursor-pointer"
                title="مزامنة مع المشهد"
              >
                <RotateCcw size={12} />
              </button>
            )}
          </div>
          <div className="h-9 flex items-center justify-between bg-[#090b0f]">
            <button onClick={() => setManualCount(Math.max(1, inputCount - 1))} className="w-8 h-9 tc-key-off flex items-center justify-center cursor-pointer">
              <Minus size={15} />
            </button>
            <span className="text-[13px] font-mono font-bold tabular-nums text-white">{inputCount}</span>
            <button onClick={() => setManualCount(Math.min(32, inputCount + 1))} className="w-8 h-9 tc-key-off flex items-center justify-center cursor-pointer">
              <Plus size={15} />
            </button>
          </div>
        </div>

        <label className="space-y-1">
          <span className="text-[11px] font-mono text-[#9aa3b4] block">{output.fps}p</span>
          <select
            value={resolution}
            onChange={(e) => setResolution(e.target.value as NdiResolution)}
            className="w-full h-9 px-2 bg-[#090b0f] border border-[#2a3140] text-[11px] font-mono text-white"
          >
            <option value="custom">{stage.width}×{stage.height}</option>
            <option value="720p">720p</option>
            <option value="1080p">1080p</option>
            <option value="2160p">4K</option>
          </select>
        </label>

        <label className="space-y-1">
          <span className="text-[11px] font-mono text-[#9aa3b4] block">NIC</span>
          <select
            value={linkGbps}
            onChange={(e) => setLinkGbps(Number(e.target.value) as LinkCapacityGbps)}
            className="w-full h-9 px-2 bg-[#090b0f] border border-[#2a3140] text-[12px] font-mono tabular-nums text-white"
          >
            <option value={1}>1G</option>
            <option value={2.5}>2.5G</option>
            <option value={10}>10G</option>
          </select>
        </label>
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          onClick={() => setIncludeProgramOut(!includeProgramOut)}
          className={`h-9 px-3 text-[12px] font-mono font-bold flex items-center justify-between cursor-pointer ${
            includeProgramOut ? 'tc-key-blue' : 'tc-key-off'
          }`}
        >
          <span>PGM{alphaMode === 'fill-key' ? ' ×2' : alphaMode === 'straight' ? ' +α' : ''}</span>
          <span>{includeProgramOut ? `${result.pgmOutMbps}M` : '0'}</span>
        </button>
        <button
          onClick={() => setIncludeReturnFeed(!includeReturnFeed)}
          className={`h-9 px-3 text-[12px] font-mono font-bold flex items-center justify-between cursor-pointer ${
            includeReturnFeed ? 'tc-key-blue' : 'tc-key-off'
          }`}
        >
          <span>RET</span>
          <span>{includeReturnFeed ? '+1' : '0'}</span>
        </button>
      </div>

      <div className="p-3 bg-[#07090c] space-y-2.5" title={result.summary}>
        <div className="w-full h-2.5 bg-[#1a1e26] overflow-hidden">
          <div className={`h-full transition-all duration-300 ${barColor}`} style={{ width: `${Math.min(100, result.utilizationPct)}%` }} />
        </div>
        <div className="grid grid-cols-3 gap-1.5 text-center">
          <div>
            <div className="text-[11px] font-mono text-[#7c8799]">CH</div>
            <div className="text-[13px] font-mono font-bold tabular-nums text-[#eef1f5]">{result.perStreamMbps}M</div>
          </div>
          <div>
            <div className="text-[11px] font-mono text-[#7c8799]">RAW</div>
            <div className="text-[13px] font-mono font-bold tabular-nums text-[#eef1f5]">{formatRate(result.rawTotalMbps)}</div>
          </div>
          <div>
            <div className="text-[11px] font-mono text-[#7c8799]">+20%</div>
            <div className={`text-[13px] font-mono tabular-nums font-bold ${statusTextClass}`}>{formatRate(result.recommendedMbps)}</div>
          </div>
        </div>
        <p className="text-[11px] text-[#94a3b8] leading-snug text-center">{result.summary}</p>
      </div>
    </section>
  );
}
