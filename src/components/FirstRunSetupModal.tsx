import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Download,
  RefreshCw,
  Server,
  Sparkles,
  Wifi,
  WifiOff,
  X,
} from 'lucide-react';
import { useStudioStore } from '../store/useStudioStore';
import {
  type BridgeRuntimeStatus,
  getStudioPlatformBridge,
  isTauriDesktopRuntime,
} from '../services/platformBridge';
import {
  buildCasparMultiNdiXml,
  readFirstRunDismissed,
  validateCasparSetupInput,
  writeFirstRunDismissed,
  wsUrlToHttpBase,
} from '../domain/firstRunSetup';

interface FirstRunSetupModalProps {
  open: boolean;
  onClose: () => void;
  managedBridgeStatus?: BridgeRuntimeStatus | null;
  onBridgeStatusUpdated?: (status: BridgeRuntimeStatus) => void;
}

export function FirstRunSetupModal({
  open,
  onClose,
  managedBridgeStatus,
  onBridgeStatusUpdated,
}: FirstRunSetupModalProps) {
  const { output, updateOutput, connectBridge } = useStudioStore();
  const isDesktop = isTauriDesktopRuntime();

  const [casparHost, setCasparHost] = useState('127.0.0.1');
  const [casparPort, setCasparPort] = useState('5250');
  const [casparChannel, setCasparChannel] = useState(String(output.casparChannel || 1));
  const [fps, setFps] = useState<25 | 30 | 50 | 60>(output.fps || 50);
  const [dontShowAgain, setDontShowAgain] = useState<boolean>(() => readFirstRunDismissed());

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState<{ kind: 'ok' | 'warn' | 'err'; text: string } | null>(null);
  const [healthState, setHealthState] = useState<{
    bridgeReachable: boolean;
    casparConnected: boolean;
  } | null>(null);

  useEffect(() => {
    if (!open) return;
    setNotice(null);
    setCasparChannel(String(managedBridgeStatus?.casparChannel ?? output.casparChannel ?? 1));
    setCasparHost(managedBridgeStatus?.casparHost ?? '127.0.0.1');
    setCasparPort(String(managedBridgeStatus?.casparPort ?? 5250));
    setFps(output.fps || 50);
    setDontShowAgain(readFirstRunDismissed());
  }, [managedBridgeStatus, open, output.casparChannel, output.fps]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose, open]);

  if (!open) return null;

  const handleDismissToggle = (checked: boolean) => {
    setDontShowAgain(checked);
    writeFirstRunDismissed(checked);
  };

  const handleSaveAndApply = async () => {
    const parsedPort = Number(casparPort.trim());
    const parsedChannel = Number(casparChannel.trim());
    const check = validateCasparSetupInput({
      casparHost,
      casparPort: parsedPort,
      casparChannel: parsedChannel,
      fps,
    });
    if (!check.valid) {
      setNotice({ kind: 'err', text: check.error ?? 'بيانات الاتصال غير صالحة.' });
      return;
    }

    setSaving(true);
    setNotice(null);
    try {
      updateOutput({ casparChannel: parsedChannel, fps });
      if (isDesktop) {
        const bridge = getStudioPlatformBridge();
        const existingCfg = await bridge.getBridgeConfig();
        if (existingCfg) {
          const updated = await bridge.saveBridgeConfig(
            {
              ...existingCfg,
              casparHost: casparHost.trim(),
              casparPort: parsedPort,
              casparChannel: parsedChannel,
            },
            true,
          );
          if (updated) {
            onBridgeStatusUpdated?.(updated);
            updateOutput({
              bridgeUrl: updated.bridgeUrl,
              bridgeToken: updated.bridgeToken,
              casparChannel: updated.casparChannel,
              fps,
            });
            connectBridge();
          }
        }
        setNotice({
          kind: 'ok',
          text: 'تم حفظ إعدادات CasparCG وإعادة تشغيل الجسر المدمج بنجاح.',
        });
      } else {
        setNotice({
          kind: 'ok',
          text: 'تم حفظ القناة ومعدل الإطارات. في نسخة سطح المكتب Windows يتم تطبيق العنوان والمنفذ مباشرة على الجسر المدمج.',
        });
      }
    } catch (err) {
      setNotice({
        kind: 'err',
        text: `تعذّر حفظ الإعدادات: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleTestConnection = async () => {
    const base = wsUrlToHttpBase(managedBridgeStatus?.bridgeUrl ?? output.bridgeUrl);
    if (!base) {
      setHealthState({ bridgeReachable: false, casparConnected: false });
      setNotice({ kind: 'err', text: 'عنوان الجسر غير مضبوط بعد.' });
      return;
    }
    setTesting(true);
    setNotice(null);
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    try {
      const res = await fetch(`${base}/health`, { signal: controller.signal });
      if (!res.ok) {
        setHealthState({ bridgeReachable: false, casparConnected: false });
        setNotice({ kind: 'err', text: `لم يستجب الجسر بشكل سليم (HTTP ${res.status}).` });
        return;
      }
      const data = (await res.json()) as { casparConnected?: boolean };
      const casparOk = Boolean(data.casparConnected);
      setHealthState({ bridgeReachable: true, casparConnected: casparOk });
      if (casparOk) {
        setNotice({
          kind: 'ok',
          text: 'ممتاز! الجسر متصل الآن مباشرةً بخادم CasparCG وجاهز للبث.',
        });
      } else {
        setNotice({
          kind: 'warn',
          text: 'الجسر يعمل، لكن CasparCG غير متصل بعد. تأكد من تشغيل CasparCG Server وفتح منفذ TCP 5250 في جدار الحماية.',
        });
      }
    } catch {
      setHealthState({ bridgeReachable: false, casparConnected: false });
      setNotice({
        kind: 'err',
        text: 'تعذّر الوصول للجسر المحلي. اضغط "إعادة تشغيل الجسر" من الإعدادات أو تأكد من تشغيله.',
      });
    } finally {
      window.clearTimeout(timer);
      setTesting(false);
    }
  };

  const handleDownloadXml = () => {
    const xml = buildCasparMultiNdiXml({
      amcpPort: Number(casparPort) || 5250,
      oscPort: 6250,
      fps,
    });
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'casparcg.config';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    setNotice({
      kind: 'ok',
      text: 'تم تحميل ملف casparcg.config — ضعه داخل مجلد CasparCG Server ثم أعد تشغيله.',
    });
  };

  const handleCopyXml = async () => {
    const xml = buildCasparMultiNdiXml({
      amcpPort: Number(casparPort) || 5250,
      oscPort: 6250,
      fps,
    });
    try {
      await navigator.clipboard.writeText(xml);
      setNotice({ kind: 'ok', text: 'تم نسخ إعداد casparcg.config إلى الحافظة.' });
    } catch {
      setNotice({ kind: 'warn', text: 'تعذّر النسخ التلقائي — استخدم زر تحميل الملف.' });
    }
  };

  const runtimeLabel =
    managedBridgeStatus?.nodeRuntime === 'bundled'
      ? 'مدمج مستقل (لا يتطلب Node.js)'
      : managedBridgeStatus?.nodeRuntime === 'system'
        ? 'Node.js من النظام'
        : isDesktop
          ? 'جاري الفحص...'
          : 'وضع المتصفح (خارج Windows .exe)';

  return (
    <div
      dir="rtl"
      role="dialog"
      aria-modal="true"
      aria-label="معالج إعداد CasparCG لأول تشغيل"
      data-testid="first-run-setup-modal"
      className="fixed inset-0 z-50 bg-black/80 flex items-center justify-center p-4"
    >
      <div className="w-full max-w-[560px] bg-[#0e1116] border border-[#263042] shadow-2xl flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="px-4 py-3 border-b border-[#1c2330] flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Sparkles size={18} className="text-[#38bdf8] shrink-0" />
            <div className="min-w-0">
              <h2 className="text-[13px] font-bold text-[#f1f5f9] truncate">
                معالج الإعداد السريع لـ CasparCG ومخارج NDI
              </h2>
              <p className="text-[10px] text-[#7c8799] font-mono" dir="ltr">
                First-Run Broadcast Setup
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

        <div className="p-4 space-y-4 overflow-y-auto custom-scroll flex-1">
          {/* 1. Embedded Bridge Runtime Summary */}
          <div className="p-3 bg-[#090c11] border border-[#1c2330] space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-1.5 text-[11px] font-bold text-[#e2e8f0]">
                <Server size={14} className="text-[#38bdf8]" />
                <span>محرك الجسر المدمج داخل التطبيق</span>
              </div>
              <span
                className={`text-[10px] font-mono font-bold ${
                  managedBridgeStatus?.running ? 'text-[#4ade80]' : 'text-[#fbbf24]'
                }`}
                dir="ltr"
              >
                {managedBridgeStatus?.running ? 'RUNNING' : isDesktop ? 'STARTING' : 'WEB'}
              </span>
            </div>
            <div className="text-[11px] text-[#94a3b8] flex items-center justify-between gap-2">
              <span>بيئة التشغيل:</span>
              <span className="text-[#cbd5e1] font-semibold">{runtimeLabel}</span>
            </div>
          </div>

          {/* 2. CasparCG Connection Form */}
          <div className="space-y-2.5">
            <h3 className="text-[12px] font-bold text-[#f1f5f9]">
              1. عنوان خادم CasparCG Server
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1 col-span-2 sm:col-span-1">
                <label htmlFor="setup-caspar-host" className="text-[11px] text-[#9aa3b4] block">
                  عنوان الخادم (Host / IP)
                </label>
                <input
                  id="setup-caspar-host"
                  data-testid="setup-caspar-host"
                  type="text"
                  dir="ltr"
                  value={casparHost}
                  onChange={(e) => setCasparHost(e.target.value)}
                  placeholder="127.0.0.1"
                  className="w-full h-9 px-2.5 bg-[#070a0f] border border-[#263042] text-[12px] font-mono text-white focus:outline-none focus:border-[#3b82f6]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="setup-caspar-port" className="text-[11px] text-[#9aa3b4] block">
                  منفذ AMCP (TCP)
                </label>
                <input
                  id="setup-caspar-port"
                  data-testid="setup-caspar-port"
                  type="number"
                  dir="ltr"
                  min={1}
                  max={65535}
                  value={casparPort}
                  onChange={(e) => setCasparPort(e.target.value)}
                  className="w-full h-9 px-2.5 bg-[#070a0f] border border-[#263042] text-[12px] font-mono text-white focus:outline-none focus:border-[#3b82f6]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="setup-caspar-channel" className="text-[11px] text-[#9aa3b4] block">
                  القناة الرئيسية (PGM)
                </label>
                <input
                  id="setup-caspar-channel"
                  data-testid="setup-caspar-channel"
                  type="number"
                  dir="ltr"
                  min={1}
                  max={16}
                  value={casparChannel}
                  onChange={(e) => setCasparChannel(e.target.value)}
                  className="w-full h-9 px-2.5 bg-[#070a0f] border border-[#263042] text-[12px] font-mono text-white focus:outline-none focus:border-[#3b82f6]"
                />
              </div>
              <div className="space-y-1">
                <label htmlFor="setup-fps" className="text-[11px] text-[#9aa3b4] block">
                  معدل الإطارات (FPS)
                </label>
                <select
                  id="setup-fps"
                  data-testid="setup-fps"
                  dir="ltr"
                  value={fps}
                  onChange={(e) => setFps(Number(e.target.value) as 25 | 30 | 50 | 60)}
                  className="w-full h-9 px-2.5 bg-[#070a0f] border border-[#263042] text-[12px] font-mono text-white"
                >
                  <option value={25}>1080p25</option>
                  <option value={30}>1080p30</option>
                  <option value={50}>1080p50</option>
                  <option value={60}>1080p60</option>
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 pt-1">
              <button
                type="button"
                data-testid="setup-save-btn"
                disabled={saving}
                onClick={() => void handleSaveAndApply()}
                className="h-9 tc-key-blue text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <CheckCircle2 size={14} />
                <span>{saving ? 'جاري الحفظ...' : 'حفظ وتطبيق الإعدادات'}</span>
              </button>
              <button
                type="button"
                data-testid="setup-test-btn"
                disabled={testing}
                onClick={() => void handleTestConnection()}
                className="h-9 tc-key-green text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              >
                <RefreshCw size={14} className={testing ? 'animate-spin' : ''} />
                <span>{testing ? 'جاري الاختبار...' : 'اختبار الاتصال الآن'}</span>
              </button>
            </div>
          </div>

          {/* Live Health Indicator */}
          {healthState && (
            <div className="p-2.5 bg-[#090c11] border border-[#1c2330] flex items-center justify-between text-[11px]">
              <span className="flex items-center gap-1.5">
                {healthState.casparConnected ? (
                  <Wifi size={14} className="text-[#4ade80]" />
                ) : (
                  <WifiOff size={14} className="text-[#fbbf24]" />
                )}
                <span className="text-[#cbd5e1]">
                  الجسر: {healthState.bridgeReachable ? 'متصل' : 'متوقف'} · CasparCG:{' '}
                  {healthState.casparConnected ? 'متصل' : 'بانتظار الاتصال'}
                </span>
              </span>
            </div>
          )}

          {/* 3. Ready-to-use casparcg.config */}
          <div className="space-y-2 pt-2 border-t border-[#1c2330]">
            <h3 className="text-[12px] font-bold text-[#f1f5f9]">
              2. ملف تهيئة CasparCG لمخارج NDI المتعددة
            </h3>
            <p className="text-[11px] text-[#94a3b8] leading-relaxed">
              تأكد من تثبيت <span dir="ltr" className="font-mono text-[#cbd5e1]">CasparCG Server 2.4+</span> و{' '}
              <span dir="ltr" className="font-mono text-[#cbd5e1]">NDI Runtime</span>، ثم ضع الملف التالي داخل مجلد CasparCG لإنشاء مخارج{' '}
              <span dir="ltr" className="font-mono text-[#cbd5e1]">SPLITER-PGM</span> و{' '}
              <span dir="ltr" className="font-mono text-[#cbd5e1]">SPLITER-OVERLAY</span> و{' '}
              <span dir="ltr" className="font-mono text-[#cbd5e1]">SPLITER-PVW</span> وتفعيل{' '}
              <span dir="ltr" className="font-mono text-[#cbd5e1]">OSC UDP 6250</span>.
            </p>
            <div className="grid grid-cols-2 gap-2">
              <button
                type="button"
                data-testid="setup-download-xml-btn"
                onClick={handleDownloadXml}
                className="h-9 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Download size={14} />
                <span>تحميل casparcg.config</span>
              </button>
              <button
                type="button"
                data-testid="setup-copy-xml-btn"
                onClick={() => void handleCopyXml()}
                className="h-9 tc-key-off text-[11px] font-bold flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Copy size={14} />
                <span>نسخ الإعداد للحافظة</span>
              </button>
            </div>
          </div>

          {notice && (
            <div
              role="status"
              data-testid="setup-notice"
              className={`px-3 py-2 text-[11px] leading-snug ${
                notice.kind === 'ok'
                  ? 'bg-[#0b1f14] text-[#86efac]'
                  : notice.kind === 'warn'
                    ? 'bg-[#221806] text-[#fde68a]'
                    : 'bg-[#271014] text-[#fca5a5]'
              }`}
            >
              {notice.text}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-4 py-3 border-t border-[#1c2330] flex items-center justify-between gap-2 shrink-0">
          <label className="flex items-center gap-2 text-[11px] text-[#94a3b8] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={dontShowAgain}
              onChange={(e) => handleDismissToggle(e.target.checked)}
              className="accent-[#3b82f6]"
            />
            <span>عدم الإظهار تلقائياً عند التشغيل</span>
          </label>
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
