import { useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  ListOrdered,
  Play,
  Plus,
  Trash2,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { getNextRundownIndex } from '../utils/broadcastHelpers';

/**
 * Compact sequential Show Rundown / Cue List deck.
 * Lets the director queue scenes (Opening -> Interview -> Voice Statement -> Outro)
 * and stage the next cue into PVW with a single NEXT click.
 */
export function RundownDeck() {
  const {
    rundown,
    activeRundownIndex,
    presets,
    addRundownItem,
    removeRundownItem,
    moveRundownItem,
    loadRundownItem,
    loadNextRundownItem,
  } = useStudioStore();

  const [titleDraft, setTitleDraft] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');

  const nextIdx = getNextRundownIndex(activeRundownIndex, rundown.length, false);
  const canAdvance =
    rundown.length > 0 &&
    nextIdx !== null &&
    (activeRundownIndex === null || nextIdx > activeRundownIndex);

  const handleAdd = () => {
    const clean = titleDraft.trim() || `فقرة ${rundown.length + 1}`;
    addRundownItem(clean, selectedPresetId || null);
    setTitleDraft('');
    setSelectedPresetId('');
  };

  return (
    <div dir="rtl" className="space-y-2" data-testid="rundown-deck">
      {/* Add cue bar */}
      <div className="space-y-1 bg-[#090c12] p-1.5">
        <div className="flex items-center gap-1">
          <input
            type="text"
            dir="auto"
            value={titleDraft}
            onChange={(e) => setTitleDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleAdd();
            }}
            placeholder="اسم الفقرة (مثال: تصريح صوتي مع صور)"
            aria-label="اسم الفقرة الجديدة"
            className="flex-1 min-w-0 h-8 px-2 bg-[#070a0f] text-[11px] text-white placeholder-[#5c6577] focus:outline-none focus:bg-[#101827]"
          />
          <button
            type="button"
            onClick={handleAdd}
            data-testid="rundown-add-btn"
            className="h-8 px-2.5 tc-key-blue text-[10px] font-bold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Plus size={13} />
            <span>إضافة</span>
          </button>
        </div>
        <div className="flex items-center gap-1">
          <select
            dir="auto"
            value={selectedPresetId}
            onChange={(e) => setSelectedPresetId(e.target.value)}
            aria-label="اختيار قالب للفقرة"
            className="flex-1 min-w-0 h-7 px-1.5 text-[10px] text-[#cbd5e1]"
          >
            <option value="">لقطة المعاينة الحالية (PVW)</option>
            {presets.map((p) => (
              <option key={p.id} value={p.id}>
                قالب: {p.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            onClick={loadNextRundownItem}
            disabled={!canAdvance}
            data-testid="rundown-next-btn"
            title="تجهيز الفقرة التالية داخل PVW"
            className={`h-7 px-2.5 text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-30 disabled:cursor-not-allowed ${
              canAdvance ? 'tc-key-green' : 'tc-key-off'
            }`}
          >
            <span>NEXT</span>
            <ChevronLeft size={12} />
          </button>
        </div>
      </div>

      {/* Empty state */}
      {rundown.length === 0 ? (
        <div className="p-3 bg-[#0c111a] text-center space-y-1">
          <ListOrdered size={18} className="mx-auto text-[#475569]" />
          <p className="text-[10px] text-[#94a3b8]">
            قائمة الفقرات فارغة. أضف مشاهد البرنامج بالترتيب لتجهيزها بزر NEXT.
          </p>
        </div>
      ) : (
        <div className="space-y-1 max-h-[260px] overflow-y-auto custom-scroll pl-0.5">
          {rundown.map((item, idx) => {
            const isCurrent = activeRundownIndex === idx;
            const isNext = canAdvance && nextIdx === idx;
            return (
              <div
                key={item.id}
                data-testid={`rundown-item-${idx}`}
                className={`p-1.5 flex items-center gap-1.5 transition-colors ${
                  isCurrent
                    ? 'bg-[#0e2017] border-r-2 border-[#22c55e]'
                    : isNext
                      ? 'bg-[#172133] border-r-2 border-[#3b82f6]'
                      : 'bg-[#12161f]'
                }`}
              >
                <button
                  type="button"
                  onClick={() => loadRundownItem(idx)}
                  title="تحميل هذه الفقرة إلى PVW"
                  className="flex-1 min-w-0 flex items-center gap-1.5 text-right cursor-pointer"
                >
                  <span
                    dir="ltr"
                    className={`w-6 h-6 text-[10px] font-mono font-bold flex items-center justify-center shrink-0 tabular-nums ${
                      isCurrent
                        ? 'bg-[#16a34a] text-white'
                        : isNext
                          ? 'bg-[#2563eb] text-white'
                          : 'bg-[#1f293b] text-[#cbd5e1]'
                    }`}
                  >
                    {idx + 1}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="text-[11px] font-bold text-[#e2e8f0] truncate flex items-center gap-1">
                      <span className="truncate">{item.title}</span>
                      {isCurrent && (
                        <span className="text-[8px] font-mono font-bold text-[#4ade80] shrink-0">
                          PVW
                        </span>
                      )}
                      {isNext && (
                        <span className="text-[8px] font-mono font-bold text-[#93c5fd] shrink-0">
                          NEXT
                        </span>
                      )}
                    </div>
                    <div className="text-[9px] text-[#64748b] truncate">
                      {item.snapshot.layout} · {item.snapshot.slots.filter((s) => s.enabled).length} نوافذ
                    </div>
                  </div>
                </button>

                <div className="flex items-center gap-0.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => loadRundownItem(idx)}
                    title="تجهيز في PVW"
                    aria-label={`تجهيز الفقرة ${item.title}`}
                    className="w-6 h-6 tc-key-off flex items-center justify-center cursor-pointer"
                  >
                    <Play size={10} />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveRundownItem(item.id, 'up')}
                    disabled={idx === 0}
                    title="رفع"
                    aria-label={`رفع الفقرة ${item.title}`}
                    className="w-6 h-6 tc-key-off flex items-center justify-center cursor-pointer disabled:opacity-25"
                  >
                    <ArrowUp size={10} />
                  </button>
                  <button
                    type="button"
                    onClick={() => moveRundownItem(item.id, 'down')}
                    disabled={idx === rundown.length - 1}
                    title="خفض"
                    aria-label={`خفض الفقرة ${item.title}`}
                    className="w-6 h-6 tc-key-off flex items-center justify-center cursor-pointer disabled:opacity-25"
                  >
                    <ArrowDown size={10} />
                  </button>
                  <button
                    type="button"
                    onClick={() => removeRundownItem(item.id)}
                    title="حذف"
                    aria-label={`حذف الفقرة ${item.title}`}
                    className="w-6 h-6 text-[#7c8799] hover:text-[#f87171] hover:bg-[#2a1417] flex items-center justify-center cursor-pointer"
                  >
                    <Trash2 size={10} />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
