import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Download,
  ExternalLink,
  RefreshCw,
  X,
} from 'lucide-react';
import {
  APP_RELEASES_URL,
  APP_RELEASE_INFO,
  APP_VERSION_TAG,
  formatVersionTag,
} from '../domain/appVersion';
import type { StudioLocale } from '../domain/welcomeScreenModel';
import {
  extractUpdateHighlights,
  formatDownloadSize,
  formatUpdatePubDate,
} from '../services/desktopUpdateNotes';
import type {
  DesktopUpdateErrorKind,
  DesktopUpdaterSnapshot,
} from '../services/desktopUpdaterService';

interface DesktopUpdateModalProps {
  snapshot: DesktopUpdaterSnapshot;
  locale: StudioLocale;
  onClose: () => void;
  onCheckNow: () => void;
  onInstall: () => void;
  onCancelDownload: () => void;
  onSkipVersion: () => void;
  onToggleAutoCheck: (enabled: boolean) => void;
  onRelaunch: () => void;
}

function getErrorHint(kind: DesktopUpdateErrorKind | null, locale: StudioLocale): string {
  const isRtl = locale === 'ar';
  switch (kind) {
    case 'network':
      return isRtl
        ? 'تعذر الاتصال بخادم GitHub Releases. تحقق من اتصال الإنترنت وأعد المحاولة.'
        : 'Could not reach GitHub Releases. Check your connection and try again.';
    case 'integrity':
      return isRtl
        ? 'تم إيقاف التحديث لأن التحقق الأمني من الملف (SHA-256 أو توقيع PE) لم ينجح.'
        : 'Update aborted because file integrity verification (SHA-256 or PE header) failed.';
    case 'precheck':
      return isRtl
        ? 'تعذر حفظ نسخة احتياطية من الجلسة الحالية قبل التحديث. لم يتم تنزيل أي ملف.'
        : 'Could not back up your active session before updating. No files were downloaded.';
    default:
      return isRtl
        ? 'حدث خطأ غير متوقع أثناء عملية التحديث. يمكنك إعادة المحاولة الآن.'
        : 'An unexpected error occurred while updating. You can retry now.';
  }
}

export function DesktopUpdateModal({
  snapshot,
  locale,
  onClose,
  onCheckNow,
  onInstall,
  onCancelDownload,
  onSkipVersion,
  onToggleAutoCheck,
  onRelaunch,
}: DesktopUpdateModalProps) {
  if (!snapshot.modalOpen) return null;

  const isRtl = locale === 'ar';
  const tr = (en: string, ar: string) => (isRtl ? ar : en);
  const ArrowIcon = isRtl ? ArrowLeft : ArrowRight;

  const update = snapshot.availableUpdate;
  const highlights = extractUpdateHighlights({
    notes: update?.notes ?? '',
    version: update?.version ?? APP_RELEASE_INFO.version,
    locale,
    maxItems: 5,
  });

  const pubDateLabel = formatUpdatePubDate(update?.pubDate, locale);
  const sizeLabel = formatDownloadSize(update?.downloadSizeBytes);
  const metaParts = [pubDateLabel, sizeLabel].filter(Boolean);

  const isDownloading = snapshot.phase === 'downloading';
  const isChecking = snapshot.phase === 'checking';
  const isError = snapshot.phase === 'error';
  const isAvailable = snapshot.phase === 'available';
  const isUpToDate = snapshot.phase === 'upToDate';
  const isWeb = snapshot.phase === 'webRuntime';
  const isReadyToRestart = snapshot.phase === 'readyToRestart';

  const progressPct = snapshot.progress?.percent ?? null;
  const downloadedSize = formatDownloadSize(snapshot.progress?.downloadedBytes);
  const totalSize = formatDownloadSize(snapshot.progress?.totalBytes);

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      data-testid="desktop-update-modal"
      className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm select-none"
      role="dialog"
      aria-modal="true"
      aria-labelledby="spliter-update-title"
    >
      <div className="w-full max-w-[500px] welcome-liquid-glass-modal p-6 space-y-5 text-[#eef1f5]">
        {/* Header */}
        <div className="flex items-start justify-between gap-4">
          <div className="flex items-center gap-3">
            <img
              src="/spliter-icon.svg"
              alt=""
              aria-hidden="true"
              width={36}
              height={36}
              className="w-9 h-9 shrink-0"
            />
            <div>
              <h2 id="spliter-update-title" className="text-[16px] font-semibold text-white">
                {isAvailable || isDownloading || isReadyToRestart
                  ? tr('Update Available', 'تحديث جديد متاح')
                  : isUpToDate
                    ? tr('You are up to date', 'النسخة محدثة بالكامل')
                    : isError
                      ? tr('Update Error', 'تعذر إتمام التحديث')
                      : tr('About SPLITER & Updates', 'حول سبليتر والتحديثات')}
              </h2>
              <div className="text-[12px] text-[#94a3b8] font-mono tabular-nums mt-0.5">
                {APP_RELEASE_INFO.brandEn} {APP_VERSION_TAG}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={isDownloading ? onCancelDownload : onClose}
            aria-label={tr('Close', 'إغلاق')}
            className="w-8 h-8 flex items-center justify-center text-[#94a3b8] hover:text-white hover:bg-white/[0.06] cursor-pointer transition-colors"
          >
            <X size={16} />
          </button>
        </div>

        {/* Single Compact Version Transition Row (when update exists) */}
        {update && (
          <div className="flex flex-wrap items-center justify-between gap-3 py-2.5 border-y border-white/[0.08]">
            <div dir="ltr" className="flex items-center gap-2 font-mono text-[13px] font-semibold tabular-nums">
              <span className="text-[#94a3b8]">{APP_VERSION_TAG}</span>
              <ArrowIcon size={14} className="text-[#60a5fa]" />
              <span className="text-[#60a5fa]">{formatVersionTag(update.version)}</span>
            </div>
            {metaParts.length > 0 && (
              <div className="text-[12px] text-[#94a3b8] font-mono tabular-nums">
                {metaParts.join(' · ')}
              </div>
            )}
          </div>
        )}

        {/* Body Content */}
        {isChecking && (
          <div className="py-6 flex items-center justify-center gap-3 text-[13px] text-[#cbd5e1]">
            <RefreshCw size={16} className="animate-spin text-[#60a5fa]" />
            <span>{tr('Checking GitHub Releases...', 'جاري التحقق من التحديثات...')}</span>
          </div>
        )}

        {isWeb && (
          <div className="space-y-3 text-[13px] text-[#cbd5e1] leading-relaxed">
            <p>
              {tr(
                'Automatic in-app updates run inside the Windows desktop app (.exe). In web preview, you can review the latest releases on GitHub.',
                'التحديثات التلقائية داخل التطبيق تعمل في نسخة ويندوز المكتبية (.exe). في نسخة المتصفح يمكنك مراجعة أحدث الإصدارات عبر GitHub.',
              )}
            </p>
            <div className="pt-2 space-y-1.5">
              <div className="text-[11px] font-semibold text-[#94a3b8]">
                {tr("What's New in This Version", 'ما الجديد في هذا الإصدار')}
              </div>
              <ul className="space-y-1.5 text-[12px] text-[#cbd5e1]/90">
                {highlights.map((line, i) => (
                  <li key={i} dir="auto" className="flex items-start gap-2">
                    <span className="w-1 h-1 bg-[#60a5fa] mt-2 shrink-0" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        )}

        {isUpToDate && (
          <div className="py-4 flex items-center gap-3 text-[13px] text-[#86efac]">
            <CheckCircle2 size={18} className="shrink-0" />
            <span>
              {tr(
                `SPLITER ${APP_VERSION_TAG} is the latest release.`,
                `أنت تستخدم أحدث إصدار من سبليتر (${APP_VERSION_TAG}).`,
              )}
            </span>
          </div>
        )}

        {(isAvailable || isDownloading || isReadyToRestart) && (
          <div className="space-y-4">
            <div className="space-y-2">
              <div className="text-[12px] font-semibold text-[#cbd5e1]">
                {tr("What's New", 'ما الجديد')}
              </div>
              <ul className="space-y-1.5 text-[13px] text-[#e2e8f0]/90 leading-relaxed">
                {highlights.map((line, i) => (
                  <li key={i} dir="auto" className="flex items-start gap-2.5">
                    <span className="w-1.5 h-1.5 bg-[#2563eb] mt-2 shrink-0" />
                    <span>{line}</span>
                  </li>
                ))}
              </ul>
            </div>

            {isDownloading && (
              <div className="space-y-2 pt-2">
                <div className="flex items-center justify-between text-[12px] font-mono tabular-nums text-[#cbd5e1]">
                  <span>
                    {downloadedSize
                      ? `${downloadedSize}${totalSize ? ` / ${totalSize}` : ''}`
                      : tr('Downloading...', 'جاري التحميل...')}
                  </span>
                  <span>{progressPct !== null ? `${progressPct}%` : '—'}</span>
                </div>
                <div className="w-full h-1.5 bg-white/[0.08] overflow-hidden">
                  <div
                    className="h-full bg-[#2563eb] transition-[width] duration-200"
                    style={{ width: `${progressPct !== null ? progressPct : 25}%` }}
                  />
                </div>
              </div>
            )}

            {isReadyToRestart && (
              <div className="flex items-center gap-2 text-[12px] text-[#86efac]">
                <CheckCircle2 size={15} />
                <span>
                  {tr(
                    'Verified and ready. Restarting to finish installation.',
                    'تم التحقق من الملف بنجاح وجاهز لإعادة التشغيل.',
                  )}
                </span>
              </div>
            )}

            <p className="text-[11px] text-[#94a3b8]">
              {tr(
                'Your active session is saved automatically before restarting.',
                'يتم حفظ جلستك الحالية تلقائياً قبل إعادة التشغيل.',
              )}
            </p>
          </div>
        )}

        {isError && (
          <div className="p-3 bg-[#7f1d1d]/30 space-y-1.5 text-[12px] welcome-error-frame">
            <div className="flex items-center gap-2 text-[#fca5a5] font-semibold">
              <AlertTriangle size={15} className="shrink-0" />
              <span>{getErrorHint(snapshot.errorKind, locale)}</span>
            </div>
            {snapshot.errorMessage && (
              <div dir="ltr" className="font-mono text-[11px] text-[#fecaca]/75 break-words">
                {snapshot.errorMessage}
              </div>
            )}
          </div>
        )}

        {/* Startup Check Preference */}
        <label className="flex items-center gap-2 text-[12px] text-[#94a3b8] hover:text-[#e2e8f0] cursor-pointer">
          <input
            type="checkbox"
            checked={snapshot.autoCheckEnabled}
            onChange={(e) => onToggleAutoCheck(e.target.checked)}
            className="accent-[#2563eb] w-3.5 h-3.5 cursor-pointer"
          />
          <span>
            {tr(
              'Check for updates automatically on startup',
              'التحقق من التحديثات تلقائياً عند التشغيل',
            )}
          </span>
        </label>

        {/* Contextual Footer */}
        <div className="pt-3 border-t border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-3">
            {isAvailable && update && (
              <button
                type="button"
                onClick={onSkipVersion}
                className="text-[12px] text-[#94a3b8] hover:text-white bg-transparent cursor-pointer"
              >
                {tr('Skip version', 'تخطي هذا الإصدار')}
              </button>
            )}
            <a
              href={APP_RELEASES_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[12px] text-[#94a3b8] hover:text-white"
            >
              <span>{tr('Releases', 'الإصدارات')}</span>
              <ExternalLink size={12} />
            </a>
          </div>

          <div className="flex items-center gap-2">
            {isDownloading ? (
              <button
                type="button"
                onClick={onCancelDownload}
                className="h-9 px-4 bg-[#1e2430] hover:bg-[#2b3446] text-[#e2e8f0] text-[12px] font-semibold cursor-pointer"
              >
                {tr('Cancel Download', 'إلغاء التحميل')}
              </button>
            ) : (
              <button
                type="button"
                onClick={onClose}
                className="h-9 px-4 bg-[#1e2430] hover:bg-[#2b3446] text-[#cbd5e1] text-[12px] font-semibold cursor-pointer"
              >
                {isAvailable ? tr('Later', 'لاحقاً') : tr('Close', 'إغلاق')}
              </button>
            )}

            {isAvailable && (
              <button
                type="button"
                onClick={onInstall}
                className="h-9 px-4 bg-[#2563eb] hover:bg-[#3b82f6] text-white text-[12px] font-semibold flex items-center gap-2 cursor-pointer"
              >
                <Download size={14} />
                <span>{tr('Update & Restart', 'تحديث وإعادة التشغيل')}</span>
              </button>
            )}

            {isError && update && (
              <button
                type="button"
                onClick={onInstall}
                className="h-9 px-4 bg-[#2563eb] hover:bg-[#3b82f6] text-white text-[12px] font-semibold flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw size={14} />
                <span>{tr('Retry', 'إعادة المحاولة')}</span>
              </button>
            )}

            {isReadyToRestart && (
              <button
                type="button"
                onClick={onRelaunch}
                className="h-9 px-4 bg-[#16a34a] hover:bg-[#22c55e] text-white text-[12px] font-semibold cursor-pointer"
              >
                {tr('Restart Now', 'إعادة التشغيل الآن')}
              </button>
            )}

            {(isUpToDate || isWeb || (isError && !update)) && (
              <button
                type="button"
                onClick={onCheckNow}
                className="h-9 px-4 bg-[#2563eb] hover:bg-[#3b82f6] text-white text-[12px] font-semibold flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw size={14} />
                <span>{tr('Check Again', 'فحص التحديثات')}</span>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
