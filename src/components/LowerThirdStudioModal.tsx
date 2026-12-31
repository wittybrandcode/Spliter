import { useEffect, useMemo, useState } from 'react';
import {
  ArrowUpToLine,
  Captions,
  Check,
  Grid3x3,
  Image as ImageIcon,
  Play,
  Shield,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import { StageMonitor } from './StageMonitor';
import { hasPendingNamesChanges, NamesPanel } from '../panels/NamesPanel';
import { LowerThirdStudioIcon } from './StudioIcons';

interface LowerThirdStudioModalProps {
  open: boolean;
  onClose: () => void;
}

type StageBackdrop = 'alpha' | 'live' | 'dark';

export function LowerThirdStudioModal({ open, onClose }: LowerThirdStudioModalProps) {
  const {
    program,
    preview,
    namesTriggerId,
    transitionStyle,
    updateNameplate,
    directPushNamesToProgram,
  } = useStudioStore();

  const [backdrop, setBackdrop] = useState<StageBackdrop>('live');
  const [showSafe, setShowSafe] = useState(true);
  const [localTrigger, setLocalTrigger] = useState(0);
  const [toast, setToast] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  const namesPending = useMemo(
    () => hasPendingNamesChanges(preview, program),
    [preview, program],
  );

  if (!open) return null;

  const { nameplate } = preview;
  const pgmNamesOn = program.nameplate.showAll;

  const flashToast = (msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast(null), 2000);
  };

  // Replays animation strictly inside the designer preview without flashing live PGM
  const handleReplayPreview = () => {
    setLocalTrigger((k) => k + 1);
    flashToast('إعادة تشغيل الحركة في المعاينة فقط');
  };

  const handleTakeToPgm = () => {
    directPushNamesToProgram();
    flashToast('تم دفع التصميم وأسماء المتحدثين إلى الهواء (PGM)');
  };

  const stageSnapshot =
    backdrop === 'dark'
      ? {
          ...preview,
          geometry: { ...preview.geometry, backgroundColor: '#05080f', transparentBg: false },
        }
      : preview;

  return (
    <div
      dir="rtl"
      className="fixed inset-0 z-50 bg-[#05080d]/95 flex flex-col overflow-hidden"
      role="dialog"
      aria-modal="true"
      aria-label="استوديو إدارة Lower-Third والرسوميات"
    >
      {/* Top Studio Header Bar */}
      <header className="px-3 sm:px-4 h-12 bg-[#0d121c] border-b border-[#1f2838] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 bg-[#2563eb] text-white flex items-center justify-center shrink-0">
            <LowerThirdStudioIcon size={20} />
          </div>
          <div className="min-w-0">
            <h2 className="text-[13px] sm:text-[14px] font-bold text-[#f1f5f9] leading-none truncate">
              استوديو إدارة Lower-Third والرسوميات
            </h2>
            <p className="text-[10px] font-mono text-[#64748b] leading-none mt-1 truncate">
              {preview.geometry.stageWidth ?? 1920}×{preview.geometry.stageHeight ?? 1080} • {nameplate.theme.toUpperCase()} • {nameplate.theme === 'ribbon' ? 'FULL-WIDTH' : nameplate.anchor.toUpperCase()}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          {toast && (
            <span className="hidden md:flex items-center gap-1 px-2.5 h-8 bg-[#0f3d2e] text-[#86efac] text-[11px] font-bold">
              <Check size={13} />
              <span>{toast}</span>
            </span>
          )}

          <button
            onClick={() => updateNameplate({ showAll: !nameplate.showAll })}
            className={`h-8 px-3 text-[11px] font-mono font-bold flex items-center gap-1.5 cursor-pointer ${
              nameplate.showAll ? 'tc-key-green' : 'tc-key-off'
            }`}
          >
            <Captions size={15} />
            <span>{nameplate.showAll ? 'PVW ON' : 'PVW OFF'}</span>
          </button>

          <button
            onClick={handleReplayPreview}
            title="تجربة الحركة داخل المعاينة فقط (لا يؤثر على الهواء)"
            className="h-8 px-3 tc-key-off hover:bg-[#222c3f] text-[11px] font-bold flex items-center gap-1.5 cursor-pointer"
          >
            <Play size={13} />
            <span className="hidden sm:inline">تجربة</span>
          </button>

          <button
            onClick={handleTakeToPgm}
            disabled={!namesPending}
            className={`h-8 px-3 text-[11px] font-mono font-bold flex items-center gap-1.5 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer ${
              namesPending ? 'tc-key-orange' : 'tc-key-off'
            }`}
          >
            <ArrowUpToLine size={14} />
            <span>TAKE → PGM</span>
          </button>

          <span
            className={`h-8 px-2.5 text-[10px] font-mono font-bold hidden sm:flex items-center ${
              pgmNamesOn ? 'bg-[#dc2626] text-white' : 'bg-[#090c12] text-[#64748b]'
            }`}
          >
            PGM {pgmNamesOn ? 'LIVE' : 'OFF'}
          </span>

          <button
            onClick={onClose}
            title="إغلاق (Esc)"
            aria-label="إغلاق"
            className="w-8 h-8 tc-key-off hover:bg-[#3f1d24] hover:text-[#fca5a5] flex items-center justify-center cursor-pointer"
          >
            <X size={16} />
          </button>
        </div>
      </header>

      {/* Main 2-Column Studio Body */}
      <div className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden">
        {/* Right Sidebar: Clean 3-Tab Lower-Third Inspector */}
        <aside className="w-full lg:w-[340px] shrink-0 bg-[#0e121a] border-b lg:border-b-0 lg:border-l border-[#1f2838] overflow-y-auto custom-scroll p-3 min-h-0 max-h-[45vh] lg:max-h-none">
          <NamesPanel embeddedInModal />
        </aside>

        {/* Center Live 16:9 Broadcast Stage Preview */}
        <main className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#06090e]">
          {/* Stage Toolbar */}
          <div className="px-3 py-1.5 bg-[#0b1018] border-b border-[#1b2332] flex items-center justify-between gap-2 flex-wrap shrink-0">
            <div className="flex items-center gap-0.5 bg-[#06090e] p-0.5">
              <button
                onClick={() => setBackdrop('live')}
                className={`h-7 px-2.5 text-[10px] font-bold flex items-center gap-1.5 cursor-pointer ${
                  backdrop === 'live' ? 'tc-key-blue' : 'text-[#8b95a7] hover:text-[#e2e8f0]'
                }`}
              >
                <ImageIcon size={12} />
                <span>معاينة حية</span>
              </button>
              <button
                onClick={() => setBackdrop('alpha')}
                className={`h-7 px-2.5 text-[10px] font-bold flex items-center gap-1.5 cursor-pointer ${
                  backdrop === 'alpha' ? 'tc-key-blue' : 'text-[#8b95a7] hover:text-[#e2e8f0]'
                }`}
              >
                <Grid3x3 size={12} />
                <span>شفاف (Alpha)</span>
              </button>
              <button
                onClick={() => setBackdrop('dark')}
                className={`h-7 px-2.5 text-[10px] font-bold flex items-center gap-1.5 cursor-pointer ${
                  backdrop === 'dark' ? 'tc-key-blue' : 'text-[#8b95a7] hover:text-[#e2e8f0]'
                }`}
              >
                <span>داكن</span>
              </button>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                onClick={() => setShowSafe((v) => !v)}
                className={`h-7 px-2.5 text-[10px] font-mono font-bold flex items-center gap-1 cursor-pointer ${
                  showSafe ? 'tc-key-blue' : 'tc-key-off'
                }`}
              >
                <Shield size={12} />
                <span>SAFE</span>
              </button>
              <span
                dir="ltr"
                className="px-2 h-7 bg-[#090c12] text-[10px] font-mono font-bold text-[#94a3b8] flex items-center"
              >
                {nameplate.animation.toUpperCase()} · {nameplate.animDurationMs}ms
              </span>
            </div>
          </div>

          {/* 16:9 Stage Viewport (Auto-Out disabled while designing) */}
          <div className="flex-1 min-h-0 p-3 sm:p-5 flex items-center justify-center overflow-hidden">
            <div className="w-full h-full max-w-[1160px] flex items-center justify-center">
              <StageMonitor
                snapshot={stageSnapshot}
                transitionStyle={transitionStyle}
                showGuides={showSafe}
                overlayOnly={backdrop === 'alpha'}
                namesTriggerId={namesTriggerId + localTrigger}
                disableAutoOut
                tallyType={namesPending ? 'pvw' : 'pgm'}
              />
            </div>
          </div>

          {/* Clean Status Footer */}
          <footer className="px-4 py-1.5 bg-[#0b1018] border-t border-[#1b2332] flex items-center justify-between gap-2 text-[10px] text-[#64748b] shrink-0">
            <span>
              التعديلات وتجربة الحركة محصورة في المعاينة فقط. اضغط <strong className="text-[#f59e0b]">TAKE → PGM</strong> لدفع التصميم وأسماء المتحدثين للهواء.
            </span>
            <span dir="ltr" className="font-mono text-[#94a3b8]">
              {nameplate.rtl ? 'RTL' : 'LTR'} · {nameplate.theme === 'ribbon' ? 'RIBBON' : nameplate.anchor.toUpperCase()}
            </span>
          </footer>
        </main>
      </div>
    </div>
  );
}
