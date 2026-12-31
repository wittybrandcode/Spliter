import { useMemo, useState } from 'react';
import { Check, Copy, Image as ImageIcon, Trash2 } from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { deriveBridgeHttpBase } from '../utils/ndiBandwidth';

export function ProxyAndTallySection() {
  const { output, useProxyFeeds, setUseProxyFeeds, proxyFrames, clearAllProxies } = useStudioStore();
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const baseUrl = useMemo(() => deriveBridgeHttpBase(output.bridgeUrl), [output.bridgeUrl]);
  const activeProxyCount = Object.keys(proxyFrames).length;

  const copyValue = async (text: string, id: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      setTimeout(() => setCopiedId(null), 1500);
    } catch {
      // Clipboard may be blocked in restricted frames
    }
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <ImageIcon size={17} className={activeProxyCount > 0 ? 'text-[#4ade80]' : 'text-[#9aa3b4]'} />
          <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
            Proxy & Tally
          </h2>
        </div>
        <span className="text-[12px] font-mono font-bold tabular-nums text-[#cbd5e1]">{activeProxyCount}</span>
      </div>

      <div className="flex gap-1.5">
        <button
          onClick={() => setUseProxyFeeds(!useProxyFeeds)}
          className={`flex-1 h-9 px-3 text-[12px] font-mono font-bold flex items-center justify-between cursor-pointer ${
            useProxyFeeds ? 'tc-key-blue' : 'tc-key-off'
          }`}
        >
          <span>PROXY</span>
          <span>{useProxyFeeds ? 'ON' : 'OFF'}</span>
        </button>
        <button
          onClick={clearAllProxies}
          disabled={activeProxyCount === 0}
          title="Clear cached proxy frames"
          className="w-10 h-9 tc-key-off hover:text-[#fca5a5] disabled:opacity-30 flex items-center justify-center cursor-pointer"
        >
          <Trash2 size={17} />
        </button>
      </div>

      <div className="space-y-1">
        {[
          { id: 'proxy', method: 'POST', label: 'Proxy Frame #1', path: '/api/v1/proxy/1' },
          { id: 'tally', method: 'GET', label: 'PGM/PVW Tally', path: '/api/v1/tally' },
          { id: 'signal', method: 'POST', label: 'Signal Status #1', path: '/api/v1/tally/signal/1?status=reconnecting' },
        ].map((row) => {
          const fullUrl = `${baseUrl}${row.path}`;
          return (
            <div key={row.id} className="flex items-center gap-2 h-9 px-2 bg-[#12161e]">
              <span
                className={`w-11 shrink-0 text-[11px] font-mono font-bold text-center py-0.5 ${
                  row.method === 'GET' ? 'bg-[#1b2d4d] text-[#93c5fd]' : 'bg-[#2a2415] text-[#fbbf24]'
                }`}
              >
                {row.method}
              </span>
              <span className="flex-1 min-w-0 text-[12px] font-medium text-[#eef1f5] truncate" title={fullUrl}>
                {row.label}
              </span>
              <button
                onClick={() => copyValue(fullUrl, row.id)}
                title={fullUrl}
                className="w-8 h-7 shrink-0 tc-key-off flex items-center justify-center cursor-pointer"
              >
                {copiedId === row.id ? <Check size={15} className="text-[#4ade80]" /> : <Copy size={15} />}
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}
