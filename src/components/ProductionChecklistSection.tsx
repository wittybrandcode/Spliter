import { useEffect, useState } from 'react';
import { CheckSquare, Download, RotateCcw, Square } from 'lucide-react';
import { STORAGE_KEYS } from '../utils/appBrand';

const STORAGE_KEY = STORAGE_KEYS.rehearsalChecklist;

const CHECK_ITEMS = [
  { id: 'hold', label: 'Hold Slate', title: 'No window jumps when caller NDI drops' },
  { id: 'align', label: 'Alignment ≤ 1px', title: 'PVW/PGM preview matches NDI output framing' },
  { id: 'afv', label: 'AFV Fade', title: 'Hidden slot smoothly fades audio to zero' },
  { id: 'lipsync', label: 'Lip-Sync', title: 'Verified on CasparCG CH1 NDI output' },
  { id: 'soak', label: '2h 50/60fps', title: 'Stable framerate with 8 active NDI feeds' },
  { id: 'recover', label: 'Auto-Recover', title: 'Scene & presets restore after reload' },
];

export function ProductionChecklistSection() {
  const [checked, setChecked] = useState<Record<string, boolean>>(() => {
    if (typeof window === 'undefined') return {};
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  });

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(checked));
    } catch {
      // Ignore quota errors
    }
  }, [checked]);

  const completedCount = CHECK_ITEMS.filter((item) => checked[item.id]).length;

  const exportReport = () => {
    const lines = [
      '# ScenaFlow Live Studio Rehearsal Report',
      `Date: ${new Date().toISOString()}`,
      `Completed: ${completedCount}/${CHECK_ITEMS.length}`,
      '',
      ...CHECK_ITEMS.map(
        (item) => `- [${checked[item.id] ? 'x' : ' '}] **${item.label}** — ${item.title}`,
      ),
      '',
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/markdown;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'ndibox-rehearsal-report.md';
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-[11px] font-mono font-bold uppercase tracking-widest text-[#9aa3b4]">
          Sign-Off
        </h2>
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] font-mono font-bold tabular-nums text-[#cbd5e1] mr-1">
            {completedCount}/{CHECK_ITEMS.length}
          </span>
          <button
            onClick={exportReport}
            title="Export rehearsal report (.md)"
            className="w-9 h-8 tc-key-off flex items-center justify-center cursor-pointer"
          >
            <Download size={16} />
          </button>
          <button
            onClick={() => setChecked({})}
            disabled={completedCount === 0}
            title="Reset checklist"
            className="w-9 h-8 tc-key-off disabled:opacity-30 flex items-center justify-center cursor-pointer"
          >
            <RotateCcw size={16} />
          </button>
        </div>
      </div>

      <div className="space-y-1.5">
        {CHECK_ITEMS.map((item) => {
          const done = Boolean(checked[item.id]);
          return (
            <button
              key={item.id}
              onClick={() => setChecked((prev) => ({ ...prev, [item.id]: !prev[item.id] }))}
              title={item.title}
              className={`w-full h-10 px-3 flex items-center gap-2.5 cursor-pointer transition-colors ${
                done
                  ? 'bg-[#132f1e] text-[#bbf7d0]'
                  : 'bg-[#12161e] hover:bg-[#1a2130] text-[#e6eaf2]'
              }`}
            >
              {done ? (
                <CheckSquare size={18} className="shrink-0 text-[#4ade80]" />
              ) : (
                <Square size={18} className="shrink-0 text-[#6e7788]" />
              )}
              <span className="text-[13px] font-semibold truncate">{item.label}</span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
