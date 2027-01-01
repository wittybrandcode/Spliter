import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  ClipboardCheck,
  RefreshCw,
  X,
  XCircle,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import {
  type BridgeDiagnosticsSnapshot,
  type CheckSeverity,
  evaluatePreShowChecks,
} from '../domain/preShowCheck';

interface PreShowCheckModalProps {
  open: boolean;
  onClose: () => void;
}

function wsUrlToHttpBase(wsUrl: string): string | null {
  const clean = wsUrl.trim();
  if (!clean) return null;
  try {
    const parsed = new URL(clean);
    if (parsed.protocol === 'ws:') parsed.protocol = 'http:';
    else if (parsed.protocol === 'wss:') parsed.protocol = 'https:';
    else if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    parsed.pathname = '';
    parsed.search = '';
    parsed.hash = '';
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return null;
  }
}

const STATUS_META: Record<
  CheckSeverity,
  { label: string; color: string; bg: string; Icon: typeof CheckCircle2 }
> = {
  pass: {
    label: 'PASS',
    color: 'text-[#4ade80]',
    bg: 'bg-[#0b1f14]',
    Icon: CheckCircle2,
  },
  warn: {
    label: 'WARN',
    color: 'text-[#fbbf24]',
    bg: 'bg-[#221806]',
    Icon: AlertTriangle,
  },
  fail: {
    label: 'FAIL',
    color: 'text-[#f87171]',
    bg: 'bg-[#271014]',
    Icon: XCircle,
  },
};

export function PreShowCheckModal({ open, onClose }: PreShowCheckModalProps) {
  const { projectName, output, onAirLocked, preview } = useStudioStore();
  const [loading, setLoading] = useState(false);
  const [diagnostics, setDiagnostics] = useState<BridgeDiagnosticsSnapshot | null>(null);
  const [diagnosticsError, setDiagnosticsError] = useState<string | null>(null);

  const runDiagnostics = useCallback(async () => {
    const base = wsUrlToHttpBase(output.bridgeUrl);
    if (!base) {
      setDiagnostics(null);
      setDiagnosticsError(null);
      return;
    }

    setLoading(true);
    setDiagnosticsError(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      const headers: Record<string, string> = {};
      if ((output.bridgeToken ?? '').trim()) {
        headers.Authorization = `Bearer ${(output.bridgeToken ?? '').trim()}`;
      }
      const res = await fetch(`${base}/api/v1/diagnostics`, {
        method: 'GET',
        headers,
        signal: controller.signal,
      });
      if (res.status === 401) {
        setDiagnostics(null);
        setDiagnosticsError('رفض الجسر الطلب (رمز API Token غير مطابق أو مفقود).');
        return;
      }
      if (!res.ok) {
        setDiagnostics(null);
        setDiagnosticsError(`استجاب الجسر بحالة HTTP ${res.status}.`);
        return;
      }
      const json = (await res.json()) as BridgeDiagnosticsSnapshot;
      setDiagnostics(json);
    } catch {
      setDiagnostics(null);
      setDiagnosticsError('تعذّر الاتصال بنقطة تشخيص الجسر (تأكد من تشغيل الجسر).');
    } finally {
      window.clearTimeout(timer);
      setLoading(false);
    }
  }, [output.bridgeToken, output.bridgeUrl]);

  useEffect(() => {
    if (!open) return;
    void runDiagnostics();
  }, [open, runDiagnostics]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const enabledSlots = preview.slots.filter((s) => s.enabled);
  const offlineSources = enabledSlots.filter((s) => s.signalStatus === 'offline').length;
  const missingNameSlots = enabledSlots.filter(
    (s) => s.showLowerThird && !s.name.trim(),
  ).length;

  const summary = evaluatePreShowChecks({
    projectName,
    bridgeUrl: output.bridgeUrl,
    bridgeTokenConfigured: Boolean((output.bridgeToken ?? '').trim()),
    onAirLocked,
    enabledSources: enabledSlots.length,
    offlineSources,
    missingNameSlots,
    diagnostics,
    diagnosticsError,
  });

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="فحص ما قبل البث"
      data-testid="preshow-check-modal"
      className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[540px] bg-[#0e1116] border border-[#263042] shadow-2xl flex flex-col max-h-[88vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#1c2330] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <ClipboardCheck size={18} className="text-[#3b82f6] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[13px] font-bold text-[#f1f5f9] truncate">
                فحص جاهزية ما قبل البث
              </h2>
              <p className="text-[10px] text-[#7c8799] font-mono" dir="ltr">
                Pre-Show System Check
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق"
            className="w-8 h-8 tc-key-off flex items-center justify-center cursor-pointer shrink-0"
          >
            <X size={15} />
          </button>
        </div>

        {/* Summary Strip */}
        <div className="px-4 py-2.5 bg-[#090c11] border-b border-[#1c2330] flex items-center justify-between gap-3 shrink-0">
          <div className="text-[11px] font-bold">
            {summary.ready ? (
              <span className="text-[#4ade80]">النظام جاهز للانتقال إلى الهواء (مع مراجعة التحذيرات إن وجدت)</span>
            ) : (
              <span className="text-[#f87171]">توجد أعطال حرجة يجب معالجتها قبل بدء النشرة</span>
            )}
          </div>
          <div className="flex items-center gap-2 font-mono text-[10px] font-bold shrink-0" dir="ltr">
            <span className="text-[#4ade80]">{summary.passCount} PASS</span>
            <span className="text-[#fbbf24]">{summary.warnCount} WARN</span>
            <span className="text-[#f87171]">{summary.failCount} FAIL</span>
          </div>
        </div>

        {/* Items */}
        <div className="p-3 space-y-1.5 overflow-y-auto custom-scroll flex-1">
          {summary.items.map((item) => {
            const meta = STATUS_META[item.status];
            const Icon = meta.Icon;
            return (
              <div
                key={item.id}
                data-testid={`preshow-item-${item.id}`}
                className={`p-2.5 flex items-start justify-between gap-2.5 ${meta.bg}`}
              >
                <div className="flex items-start gap-2 min-w-0">
                  <Icon size={15} className={`${meta.color} shrink-0 mt-0.5`} />
                  <div className="min-w-0">
                    <div className="text-[12px] font-bold text-[#f1f5f9]">{item.label}</div>
                    <div className="text-[11px] text-[#cbd5e1] leading-snug mt-0.5">
                      {item.detail}
                    </div>
                  </div>
                </div>
                <span
                  dir="ltr"
                  className={`text-[10px] font-mono font-bold shrink-0 ${meta.color}`}
                >
                  {meta.label}
                </span>
              </div>
            );
          })}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#1c2330] flex items-center justify-between gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void runDiagnostics()}
            disabled={loading}
            data-testid="preshow-recheck-btn"
            className="h-9 px-3.5 tc-key-blue text-[11px] font-bold flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw size={13} className={loading ? 'animate-spin' : ''} />
            <span>{loading ? 'جاري الفحص...' : 'إعادة الفحص'}</span>
          </button>
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-4 tc-key-off text-[11px] font-bold cursor-pointer"
          >
            إغلاق
          </button>
        </div>
      </div>
    </div>
  );
}
