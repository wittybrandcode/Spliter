import { useMemo, useState } from 'react';
import { Check, Copy, Download, Terminal } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { deriveBridgeHttpBase } from '../utils/ndiBandwidth';

interface EndpointRow {
  id: string;
  method: 'GET' | 'POST';
  label: string;
  path: string;
}

export function CompanionSection() {
  const { output, presets, preview } = useStudioStore();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const baseUrl = useMemo(() => deriveBridgeHttpBase(output.bridgeUrl), [output.bridgeUrl]);
  const firstSlotId = preview.slots[0]?.id ?? 1;

  const endpoints: EndpointRow[] = useMemo(
    () => [
      { id: 'take', method: 'POST', label: 'TAKE', path: '/api/v1/take' },
      { id: 'preset', method: 'POST', label: 'Preset 1', path: '/api/v1/preset/1?take=1' },
      { id: 'hero', method: 'POST', label: `Hero #${firstSlotId}`, path: `/api/v1/hero/${firstSlotId}` },
      { id: 'toggle', method: 'POST', label: `Show #${firstSlotId}`, path: `/api/v1/slot/${firstSlotId}/toggle` },
      { id: 'audio', method: 'POST', label: `Mute #${firstSlotId}`, path: `/api/v1/slot/${firstSlotId}/audio?mode=mute` },
      { id: 'names', method: 'POST', label: 'Titles', path: '/api/v1/names/trigger' },
      { id: 'autohero', method: 'POST', label: 'Auto-Hero Lock', path: '/api/v1/auto-hero/lock' },
      { id: 'clear', method: 'POST', label: `Clear CH${output.casparChannel}`, path: `/api/v1/clear?channel=${output.casparChannel}` },
      { id: 'state', method: 'GET', label: 'State JSON', path: '/api/v1/state' },
    ],
    [firstSlotId, output.casparChannel],
  );

  const copyValue = async (value: string, id: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard may be restricted inside sandboxed frames
    }
  };

  const exportCompanionMap = () => {
    const manifest = {
      name: 'ScenaFlow Broadcast Control',
      baseUrl,
      authHeader: 'Authorization: Bearer <BRIDGE_API_TOKEN> (optional)',
      actions: [
        { label: 'TAKE', method: 'POST', url: `${baseUrl}/api/v1/take` },
        { label: 'Re-trigger Lower Thirds', method: 'POST', url: `${baseUrl}/api/v1/names/trigger` },
        { label: 'Toggle Auto-Hero Lock', method: 'POST', url: `${baseUrl}/api/v1/auto-hero/lock` },
        { label: `Clear CH${output.casparChannel}`, method: 'POST', url: `${baseUrl}/api/v1/clear?channel=${output.casparChannel}` },
        { label: 'Read State', method: 'GET', url: `${baseUrl}/api/v1/state` },
      ],
      presets: presets.map((preset, idx) => ({
        button: `Preset ${idx + 1}: ${preset.name}`,
        method: 'POST',
        url: `${baseUrl}/api/v1/preset/${idx + 1}?take=1`,
      })),
      slots: preview.slots.map((slot) => ({
        slotId: slot.id,
        name: slot.name,
        hero: `${baseUrl}/api/v1/hero/${slot.id}`,
        toggle: `${baseUrl}/api/v1/slot/${slot.id}/toggle`,
        audioCycle: `${baseUrl}/api/v1/slot/${slot.id}/audio`,
        mute: `${baseUrl}/api/v1/slot/${slot.id}/audio?mode=mute`,
        afv: `${baseUrl}/api/v1/slot/${slot.id}/audio?mode=afv`,
        on: `${baseUrl}/api/v1/slot/${slot.id}/audio?mode=on`,
      })),
    };

    const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ndibox-companion-actions.json';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
          Companion
        </h2>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => copyValue(`curl -X POST ${baseUrl}/api/v1/take`, 'curl')}
            title="Copy curl TAKE"
            className="h-8 px-3 tc-key-off text-[11px] font-mono font-bold flex items-center gap-1.5 cursor-pointer"
          >
            {copiedId === 'curl' ? <Check size={15} className="text-[#4ade80]" /> : <Terminal size={15} />}
            <span>curl</span>
          </button>
          <button
            onClick={exportCompanionMap}
            title="Export Companion JSON action map"
            className="w-9 h-8 tc-key-off flex items-center justify-center cursor-pointer"
          >
            <Download size={16} />
          </button>
        </div>
      </div>

      <div className="space-y-1">
        {endpoints.map((ep) => {
          const fullUrl = `${baseUrl}${ep.path}`;
          return (
            <div
              key={ep.id}
              className="flex items-center gap-2 h-9 px-2 bg-[#12161e]"
            >
              <span
                className={`w-11 shrink-0 text-[11px] font-mono font-bold text-center py-0.5 ${
                  ep.method === 'GET' ? 'bg-[#1b2d4d] text-[#93c5fd]' : 'bg-[#2a2415] text-[#fbbf24]'
                }`}
              >
                {ep.method}
              </span>
              <span className="flex-1 min-w-0 text-[12px] font-medium text-[#eef1f5] truncate" title={fullUrl}>
                {ep.label}
              </span>
              <button
                onClick={() => copyValue(fullUrl, ep.id)}
                title={fullUrl}
                className="w-8 h-7 shrink-0 tc-key-off flex items-center justify-center cursor-pointer"
              >
                {copiedId === ep.id ? <Check size={15} className="text-[#4ade80]" /> : <Copy size={15} />}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
