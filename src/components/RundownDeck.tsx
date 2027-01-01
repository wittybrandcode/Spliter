import type React from 'react';
import { useRef, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ChevronLeft,
  Download,
  ListOrdered,
  Play,
  Plus,
  Radio,
  Trash2,
  Upload,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { getNextRundownIndex } from '../utils/broadcastHelpers';
import { exportRundownCsv, parseRundownImport } from '../domain/rundownImport';

interface MosPendingPacket {
  id: string;
  roId: string;
  roSlug: string;
  action: 'create' | 'replace' | 'story' | 'delete';
  stories: Array<{ id: string; title: string; note?: string }>;
}

function toBridgeHttpBase(rawWsUrl: string): string | null {
  try {
    const parsed = new URL(rawWsUrl.trim());
    if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
    else if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.pathname = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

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
    importRundownCues,
    removeRundownItem,
    moveRundownItem,
    loadRundownItem,
    loadNextRundownItem,
    output,
  } = useStudioStore();

  const [titleDraft, setTitleDraft] = useState('');
  const [selectedPresetId, setSelectedPresetId] = useState<string>('');
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [mosPending, setMosPending] = useState<MosPendingPacket[]>([]);
  const [mosLoading, setMosLoading] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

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

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1_048_576) {
      setImportNotice('حجم الملف يتجاوز 1MB.');
      e.target.value = '';
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const parsed = parseRundownImport(String(reader.result ?? ''), file.name);
      if ('error' in parsed) {
        setImportNotice(parsed.error);
        return;
      }
      const count = importRundownCues(parsed.items);
      const warnSuffix = parsed.warnings.length > 0 ? ` (${parsed.warnings[0]})` : '';
      setImportNotice(`تم استيراد ${count} فقرة (${parsed.format.toUpperCase()})${warnSuffix}`);
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleExportCsv = () => {
    if (rundown.length === 0) return;
    const csv = exportRundownCsv(rundown);
    const blob = new Blob(['\uFEFF' + csv], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'spliter-rundown.csv';
    a.click();
    URL.revokeObjectURL(url);
    setImportNotice(`تم تصدير ${rundown.length} فقرة إلى ملف CSV.`);
  };

  const handleFetchMos = async () => {
    const base = toBridgeHttpBase(output.bridgeUrl || '');
    if (!base) {
      setImportNotice('اضبط عنوان الجسر (Bridge) أولاً لجلب فقرات MOS.');
      return;
    }
    setMosLoading(true);
    try {
      const headers: Record<string, string> = {};
      if (output.bridgeToken?.trim()) {
        headers.Authorization = `Bearer ${output.bridgeToken.trim()}`;
      }
      const res = await fetch(`${base}/api/v1/mos/pending`, { headers });
      if (!res.ok) {
        setImportNotice(`تعذّر جلب MOS (HTTP ${res.status}).`);
        return;
      }
      const data = (await res.json()) as {
        status?: { listening?: boolean };
        pending?: MosPendingPacket[];
      };
      const items = Array.isArray(data.pending) ? data.pending : [];
      setMosPending(items);
      if (items.length === 0) {
        setImportNotice(
          data.status?.listening
            ? 'MOS متصل ولا توجد نشرات بانتظار المراجعة.'
            : 'MOS غير مفعّل (شغّل الجسر مع MOS_ENABLED=1).',
        );
      }
    } catch {
      setImportNotice('تعذّر الاتصال بالجسر لجلب فقرات MOS.');
    } finally {
      setMosLoading(false);
    }
  };

  const handleDismissMos = async (packetId: string) => {
    const base = toBridgeHttpBase(output.bridgeUrl || '');
    if (base) {
      const headers: Record<string, string> = {};
      if (output.bridgeToken?.trim()) {
        headers.Authorization = `Bearer ${output.bridgeToken.trim()}`;
      }
      await fetch(`${base}/api/v1/mos/pending/${encodeURIComponent(packetId)}/dismiss`, {
        method: 'POST',
        headers,
      }).catch(() => {});
    }
    setMosPending((prev) => prev.filter((p) => p.id !== packetId));
  };

  const handleApproveMos = async (packet: MosPendingPacket) => {
    const cues = packet.stories.map((s) => ({ title: s.title }));
    if (cues.length === 0) {
      setImportNotice('لا تحتوي رسالة MOS على فقرات للاستيراد.');
      await handleDismissMos(packet.id);
      return;
    }
    const added = importRundownCues(cues);
    setImportNotice(`تم اعتماد ${added} فقرة من نشرة MOS (${packet.roSlug}).`);
    await handleDismissMos(packet.id);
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

        {/* CSV / JSON NRCS Import, Export & MOS Review */}
        <div className="grid grid-cols-3 gap-1 pt-0.5">
          <button
            type="button"
            data-testid="rundown-import-btn"
            onClick={() => fileInputRef.current?.click()}
            className="h-7 tc-key-off text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer"
          >
            <Upload size={11} />
            <span>
              استيراد <span dir="ltr" className="inline-block font-mono">CSV</span>
            </span>
          </button>
          <button
            type="button"
            data-testid="rundown-export-csv-btn"
            disabled={rundown.length === 0}
            onClick={handleExportCsv}
            className="h-7 tc-key-off text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
          >
            <Download size={11} />
            <span>
              تصدير <span dir="ltr" className="inline-block font-mono">CSV</span>
            </span>
          </button>
          <button
            type="button"
            data-testid="rundown-mos-btn"
            disabled={mosLoading}
            onClick={() => { void handleFetchMos(); }}
            className="h-7 tc-key-off text-[10px] font-bold flex items-center justify-center gap-1 cursor-pointer disabled:opacity-50"
          >
            <Radio size={11} />
            <span dir="ltr" className="inline-block font-mono">MOS</span>
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".csv,.json,text/csv,application/json"
            onChange={handleImportFile}
            className="hidden"
          />
        </div>

        {mosPending.length > 0 && (
          <div className="space-y-1 pt-0.5" data-testid="mos-pending-list">
            {mosPending.map((pkt) => (
              <div
                key={pkt.id}
                className="p-1.5 bg-[#0e1b2d] flex items-center justify-between gap-1.5"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-[10px] font-bold text-[#bfdbfe] truncate">
                    {pkt.roSlug}
                  </div>
                  <div className="text-[9px] text-[#94a3b8]">
                    {pkt.stories.length} فقرات · {pkt.action.toUpperCase()}
                  </div>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <button
                    type="button"
                    onClick={() => { void handleApproveMos(pkt); }}
                    className="h-6 px-2 tc-key-green text-[9px] font-bold cursor-pointer"
                  >
                    اعتماد
                  </button>
                  <button
                    type="button"
                    onClick={() => { void handleDismissMos(pkt.id); }}
                    className="h-6 px-1.5 tc-key-off text-[9px] cursor-pointer"
                  >
                    تجاهل
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {importNotice && (
          <div
            role="status"
            data-testid="rundown-import-notice"
            className="px-2 py-1 bg-[#0a1628] text-[10px] text-[#bfdbfe] leading-snug"
          >
            {importNotice}
          </div>
        )}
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
