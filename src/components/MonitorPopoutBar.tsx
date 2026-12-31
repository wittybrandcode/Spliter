import { useState } from 'react';
import { Check, Copy, ExternalLink, Layers, MonitorPlay } from 'lucide-react';
import {
  buildOutputUrl,
  launchOutputWindow,
  OUTPUT_WINDOW_PRESETS,
  OutputWindowPreset,
  useWindowManagerStore,
} from '../sync/windowManager';

import { useStudioStore } from '../store/useStudioStore';

interface MonitorPopoutBarProps {
  target: 'pgm' | 'pvw';
}

export function MonitorPopoutBar({ target }: MonitorPopoutBarProps) {
  const windows = useWindowManagerStore((s) => s.windows);
  const detectedScreens = useWindowManagerStore((s) => s.detectedScreens);
  const draftAssignments = useWindowManagerStore((s) => s.draftAssignments);
  const isLeaderActive = useStudioStore((s) => s.isLeaderActive);
  const claimControlLeadership = useStudioStore((s) => s.claimControlLeadership);

  const [copied, setCopied] = useState(false);
  const [blockedPreset, setBlockedPreset] = useState<OutputWindowPreset | null>(null);

  const isPgm = target === 'pgm';
  const primaryPreset = OUTPUT_WINDOW_PRESETS.find(
    (p) => p.id === (isPgm ? 'pgm-clean' : 'pvw-monitor'),
  )!;
  const secondaryPreset = OUTPUT_WINDOW_PRESETS.find(
    (p) => p.id === (isPgm ? 'pgm-overlay' : 'pvw-clean'),
  )!;

  const onlineCount = windows.filter(
    (w) => w.target === target && w.status === 'online',
  ).length;

  const handleOpen = (preset: OutputWindowPreset) => {
    const screenId = draftAssignments[preset.id];
    const screen = detectedScreens.find((s) => s.id === screenId) ?? null;
    const result = launchOutputWindow(preset, { transportMode: 'auto', screen });
    if (result === 'blocked') {
      setBlockedPreset(preset);
    } else {
      setBlockedPreset(null);
    }
  };

  const handleCopy = async () => {
    const url = buildOutputUrl(primaryPreset, { transportMode: 'auto' });
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1500);
    } catch {
      setBlockedPreset(primaryPreset);
    }
  };

  const fallbackUrl = blockedPreset
    ? buildOutputUrl(blockedPreset, { transportMode: 'auto' })
    : null;

  return (
    <div
      className={`shrink-0 h-[26px] px-2 bg-[#0e1116] border-l-[3px] flex items-center justify-between gap-2 select-none ${
        isPgm ? 'border-[#dc2626]' : 'border-[#16a34a]'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        <span
          className={`text-[11px] font-mono font-bold tracking-wider ${
            isPgm ? 'text-[#f87171]' : 'text-[#4ade80]'
          }`}
        >
          {isPgm ? 'PGM' : 'PVW'}
        </span>
        {onlineCount > 0 && (
          <span
            dir="ltr"
            className="text-[10px] font-mono font-bold text-[#4ade80] tabular-nums"
          >
            {onlineCount} LIVE
          </span>
        )}
        {isPgm && !isLeaderActive && (
          <button
            type="button"
            onClick={claimControlLeadership}
            data-testid="claim-leader-btn"
            title="تبويب آخر يتحكم حالياً في النوافذ المستقلة — اضغط لاستلام التحكم هنا"
            className="h-5 px-1.5 bg-[#451a03] hover:bg-[#78350f] text-[#fbbf24] text-[9px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <span className="font-mono">STANDBY</span>
            <span>· استلام</span>
          </button>
        )}
        {blockedPreset && fallbackUrl && (
          <a
            href={fallbackUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={() => setBlockedPreset(null)}
            dir="rtl"
            className="text-[10px] font-bold text-[#93c5fd] underline hover:text-white truncate"
          >
            افتح في تبويب جديد
          </a>
        )}
      </div>

      <div dir="rtl" className="flex items-center gap-1 shrink-0">
        <button
          type="button"
          onClick={() => handleOpen(primaryPreset)}
          title={primaryPreset.titleAr}
          aria-label={`فتح نافذة مستقلة لـ ${isPgm ? 'PGM' : 'PVW'}`}
          className="h-5 px-1.5 tc-key-off text-[10px] font-bold flex items-center gap-1 cursor-pointer"
        >
          <ExternalLink size={11} />
          <span>فتح نافذة</span>
        </button>

        <button
          type="button"
          onClick={() => handleOpen(secondaryPreset)}
          title={secondaryPreset.titleAr}
          aria-label={secondaryPreset.titleAr}
          className="h-5 px-1.5 tc-key-off text-[10px] font-bold flex items-center gap-1 cursor-pointer"
        >
          {isPgm ? <Layers size={11} /> : <MonitorPlay size={11} />}
          <span>{isPgm ? 'شفاف' : 'نظيف'}</span>
        </button>

        <button
          type="button"
          onClick={handleCopy}
          title={`نسخ رابط ${primaryPreset.titleAr}`}
          aria-label={`نسخ رابط ${isPgm ? 'PGM' : 'PVW'}`}
          className="w-5 h-5 tc-key-off flex items-center justify-center cursor-pointer"
        >
          {copied ? <Check size={11} className="text-[#4ade80]" /> : <Copy size={11} />}
        </button>
      </div>
    </div>
  );
}
