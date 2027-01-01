import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Captions,
  Clock,
  ExternalLink,
  FolderOpen,
  LayoutGrid,
  MonitorPlay,
  Radio,
  RefreshCw,
  Settings,
  SlidersHorizontal,
} from 'lucide-react';
import { APP_GITHUB_URL, APP_RELEASE_INFO } from '../domain/appVersion';
import {
  WELCOME_BOOT_DURATION_MS,
  WELCOME_BOOT_EXIT_MS,
  type WelcomeBootPhase,
  computeStrokeFormationProgress,
  resolveInitialBootPhase,
} from '../domain/welcomeBootState';
import {
  type StudioLocale,
  type WelcomeSessionSummary,
  readPreferredLocale,
  readShowWelcomeOnStartup,
  writePreferredLocale,
  writeShowWelcomeOnStartup,
} from '../domain/welcomeScreenModel';
import type { RecentProjectEntry } from '../domain/projectFile';
import type { NavTab } from '../types';
import { WelcomeBootStage } from './welcome/WelcomeBootStage';

interface WelcomeScreenProps {
  session: WelcomeSessionSummary;
  onEnterStudio: (initialTab?: NavTab) => void;
  onOpenUpdates: () => void;
  onOpenProject?: (path?: string) => void;
  recentProjects?: RecentProjectEntry[];
  skipBoot?: boolean;
  updateAvailableVersion?: string | null;
}

export function WelcomeScreen({
  session,
  onEnterStudio,
  onOpenUpdates,
  onOpenProject,
  recentProjects = [],
  skipBoot = false,
  updateAvailableVersion = null,
}: WelcomeScreenProps) {
  const [locale, setLocale] = useState<StudioLocale>(readPreferredLocale);
  const [showOnStartup, setShowOnStartup] = useState<boolean>(readShowWelcomeOnStartup);
  const [phase, setPhase] = useState<WelcomeBootPhase>(() => {
    const reducedMotion =
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    return resolveInitialBootPhase(skipBoot, Boolean(reducedMotion));
  });
  const [strokeProgress, setStrokeProgress] = useState<number>(() => (skipBoot ? 1 : 0));

  const isRtl = locale === 'ar';
  const tr = (en: string, ar: string) => (isRtl ? ar : en);

  useEffect(() => {
    if (phase !== 'loading') return;
    let rafId = 0;
    const start = performance.now();

    const tick = (now: number) => {
      const elapsed = now - start;
      const progress = computeStrokeFormationProgress(elapsed, WELCOME_BOOT_DURATION_MS);
      setStrokeProgress(progress);
      if (elapsed >= WELCOME_BOOT_DURATION_MS) {
        setPhase('awaiting-click');
        return;
      }
      rafId = window.requestAnimationFrame(tick);
    };

    rafId = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(rafId);
  }, [phase]);

  const handleEnterFromBoot = () => {
    if (phase !== 'awaiting-click') return;
    setPhase('exiting');
    window.setTimeout(() => {
      setPhase('ready');
    }, WELCOME_BOOT_EXIT_MS);
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (phase === 'awaiting-click' && (e.key === 'Enter' || e.key === ' ')) {
        e.preventDefault();
        handleEnterFromBoot();
      } else if (phase === 'ready' && e.key === 'Escape') {
        e.preventDefault();
        onEnterStudio();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  const handleLocaleToggle = (next: StudioLocale) => {
    setLocale(next);
    writePreferredLocale(next);
  };

  const handleStartupPrefChange = (checked: boolean) => {
    setShowOnStartup(checked);
    writeShowWelcomeOnStartup(checked);
  };

  const quickActions: Array<{
    id: NavTab | 'monitors';
    title: string;
    desc: string;
    Icon: typeof SlidersHorizontal;
    tab?: NavTab;
  }> = [
    {
      id: 'studio',
      title: tr('Sources & Camera Control', 'المصادر وتصحيح الضيف'),
      desc: tr('Crop, color, flip & audio meters', 'القص، الألوان، القلب ومستوى الصوت'),
      Icon: SlidersHorizontal,
      tab: 'studio',
    },
    {
      id: 'layouts',
      title: tr('Layouts & Auto-Hero', 'التخطيطات والـ Auto-Hero'),
      desc: tr('Dynamic grids & speaker switching', 'شبكات العرض والتبديل التلقائي للمتحدث'),
      Icon: LayoutGrid,
      tab: 'layouts',
    },
    {
      id: 'names',
      title: tr('Lower-Thirds & Voice', 'الأسماء والتصريح الصوتي'),
      desc: tr('Nameplates, live badges & voice presets', 'بطاقات الهوية وشارات البث والقوالب'),
      Icon: Captions,
      tab: 'names',
    },
    {
      id: 'output',
      title: tr('CasparCG & Multi-NDI', 'CasparCG ومخارج NDI'),
      desc: tr('AMCP bridge & standalone outputs', 'جسر البث ونوافذ الإخراج المستقلة'),
      Icon: Radio,
      tab: 'output',
    },
    {
      id: 'monitors',
      title: tr('Dual Studio Monitors', 'شاشات المعاينة والبث'),
      desc: tr('PVW / PGM workspace & rundown cues', 'مساحة العمل وقائمة فقرات البث'),
      Icon: MonitorPlay,
    },
    {
      id: 'settings',
      title: tr('Canvas & System Settings', 'إعدادات الشاشة والنظام'),
      desc: tr('Safe zones, ticker height & format', 'المناطق الآمنة والشريط الإخباري'),
      Icon: Settings,
      tab: 'settings',
    },
  ];

  const EnterArrow = isRtl ? ArrowLeft : ArrowRight;

  if (phase !== 'ready') {
    return (
      <WelcomeBootStage
        phase={phase}
        strokeProgress={strokeProgress}
        onEnter={handleEnterFromBoot}
        loadingLabel={tr('Loading SPLITER Studio', 'جاري تحميل استوديو سبليتر')}
        enterLabel={tr('Click to enter SPLITER', 'اضغط للدخول إلى سبليتر')}
        reloadLabel={tr('Reload SPLITER Studio', 'إعادة تحميل استوديو سبليتر')}
      />
    );
  }

  return (
    <div
      dir={isRtl ? 'rtl' : 'ltr'}
      data-testid="welcome-screen"
      className="fixed inset-0 z-[90] flex flex-col bg-[#090b0e] text-[#eef1f5] overflow-hidden select-none"
    >
      {/* Subtle architectural broadcast grid & calm cobalt glow */}
      <div aria-hidden="true" className="welcome-boot-grid pointer-events-none absolute inset-0" />
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background: isRtl
            ? 'radial-gradient(ellipse 58% 48% at 88% 8%, rgba(37, 99, 235, 0.18) 0%, rgba(9, 11, 14, 0) 70%)'
            : 'radial-gradient(ellipse 58% 48% at 12% 8%, rgba(37, 99, 235, 0.18) 0%, rgba(9, 11, 14, 0) 70%)',
        }}
      />

      {/* Main Content */}
      <div className="relative z-10 flex-1 overflow-y-auto custom-scroll px-5 py-8 sm:px-10 sm:py-12 flex items-center justify-center">
        <div className="w-full max-w-[1040px] space-y-5">
          {/* Top Quiet Action Strip */}
          <div className="flex items-center justify-between gap-4 welcome-card-enter">
            <div className="flex items-center gap-2 text-[12px] font-mono text-[#94a3b8]">
              <span className="w-1.5 h-1.5 bg-[#dc2626]" aria-hidden="true" />
              <span dir="ltr">{APP_RELEASE_INFO.brandEn} BROADCAST STUDIO</span>
            </div>

            <div className="flex items-center gap-3">
              <div className="flex items-center bg-[#0f131a] p-0.5 welcome-hairline">
                <button
                  type="button"
                  onClick={() => handleLocaleToggle('ar')}
                  className={`h-7 px-2.5 text-[11px] font-semibold cursor-pointer transition-colors ${
                    locale === 'ar' ? 'bg-[#2563eb] text-white' : 'text-[#94a3b8] hover:text-white'
                  }`}
                >
                  عربي
                </button>
                <button
                  type="button"
                  onClick={() => handleLocaleToggle('en')}
                  className={`h-7 px-2.5 text-[11px] font-mono font-semibold cursor-pointer transition-colors ${
                    locale === 'en' ? 'bg-[#2563eb] text-white' : 'text-[#94a3b8] hover:text-white'
                  }`}
                >
                  EN
                </button>
              </div>

              <button
                type="button"
                data-testid="welcome-check-updates-btn"
                onClick={onOpenUpdates}
                className="h-8 px-3 welcome-liquid-glass-interactive bg-[#0f131a]/80 text-[12px] font-medium text-[#cbd5e1] hover:text-white flex items-center gap-2 cursor-pointer"
              >
                <RefreshCw size={13} strokeWidth={2} />
                <span>
                  {updateAvailableVersion
                    ? tr(`Update v${updateAvailableVersion}`, `تحديث v${updateAvailableVersion}`)
                    : tr('About & Updates', 'حول والتحديثات')}
                </span>
              </button>
            </div>
          </div>

          {/* Primary Split Grid: Brand Lockup Card + Active Session Card */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
            {/* Hero Brand Lockup Glass Card (MAHARIF watermark stroke style) */}
            <div className="lg:col-span-7 welcome-liquid-glass-brand welcome-card-enter p-6 sm:p-8 flex flex-col justify-between min-h-[260px]">
              {/* Oversized subtle cropped watermark wordmark */}
              <svg
                viewBox="0 0 560 220"
                aria-hidden="true"
                className={`pointer-events-none select-none absolute -bottom-9 ${
                  isRtl ? '-left-6' : '-right-6'
                } w-[360px] sm:w-[420px] h-auto opacity-45`}
              >
                <defs>
                  <filter id="spliter-wm-stroke" x="-10%" y="-10%" width="120%" height="120%">
                    <feMorphology in="SourceAlpha" operator="dilate" radius="1.4" result="dilated" />
                    <feComposite in="dilated" in2="SourceAlpha" operator="out" result="ring" />
                    <feFlood floodColor="#FFFFFF" floodOpacity="1" result="white" />
                    <feComposite in="white" in2="ring" operator="in" />
                  </filter>
                  <mask id="spliter-wm-mask" maskUnits="userSpaceOnUse" x="0" y="0" width="560" height="220">
                    <text
                      x={isRtl ? 16 : 544}
                      y="170"
                      direction="rtl"
                      lang="ar"
                      textAnchor={isRtl ? 'start' : 'end'}
                      fontFamily='"IBM Plex Sans Arabic", sans-serif'
                      fontSize="168"
                      fontWeight="700"
                      fill="#FFFFFF"
                      filter="url(#spliter-wm-stroke)"
                    >
                      {APP_RELEASE_INFO.brandAr}
                    </text>
                  </mask>
                  <linearGradient id="spliter-wm-grad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#93C5FD" stopOpacity="0.65" />
                    <stop offset="55%" stopColor="#2563EB" stopOpacity="0.28" />
                    <stop offset="100%" stopColor="#2563EB" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <g mask="url(#spliter-wm-mask)">
                  <rect width="560" height="220" fill="url(#spliter-wm-grad)" />
                </g>
              </svg>

              <div className="relative z-10 flex flex-col items-start">
                <button
                  type="button"
                  data-testid="welcome-about-btn"
                  onClick={onOpenUpdates}
                  aria-label={tr('About SPLITER & Release Notes', 'حول سبليتر وملاحظات الإصدار')}
                  className="group/logo flex flex-col items-start text-start bg-transparent cursor-pointer focus-visible:outline-1 focus-visible:outline-[#3b82f6]"
                >
                  <div className="flex items-center gap-3.5">
                    <img
                      src="/spliter-icon.svg"
                      alt=""
                      aria-hidden="true"
                      width={46}
                      height={46}
                      className="w-11 h-11 shrink-0"
                    />
                    <span className="text-[44px] sm:text-[52px] font-bold leading-none text-white tracking-tight">
                      {APP_RELEASE_INFO.brandAr}
                    </span>
                  </div>
                  <div
                    dir="ltr"
                    data-testid="welcome-brand-version"
                    className="mt-2 inline-flex items-baseline gap-2.5 text-[12px] font-mono uppercase tracking-[0.32em] text-[#60a5fa] group-hover/logo:text-[#93c5fd] transition-colors"
                  >
                    <span className="font-semibold">{APP_RELEASE_INFO.brandEn}</span>
                    <span className="tracking-[0.14em] text-[#94a3b8] normal-case tabular-nums">
                      {APP_RELEASE_INFO.releaseTag}
                    </span>
                  </div>
                </button>

                <div className="h-px w-full bg-white/[0.10] my-5" />

                <h1 className="text-lg sm:text-[21px] font-semibold text-[#f8fafc] leading-snug max-w-[52ch]">
                  {tr(
                    'Live Stage Control & Multi-Port NDI',
                    'تحكم احترافي بإخراج البث وتوزيع الشاشات',
                  )}
                </h1>
                <p className="mt-2 text-[13px] text-[#cbd5e1]/80 leading-relaxed max-w-[54ch]">
                  {tr(APP_RELEASE_INFO.sloganEn, APP_RELEASE_INFO.sloganAr)}
                </p>
              </div>
            </div>

            {/* Active Session & Direct Enter Card */}
            <div
              data-testid="welcome-session-card"
              className="lg:col-span-5 welcome-liquid-glass welcome-card-enter welcome-stagger-1 p-6 flex flex-col justify-between gap-5"
            >
              <div className="space-y-4">
                <div>
                  <div className="text-[11px] text-[#94a3b8] font-medium">
                    {tr('Current Session', 'الجلسة الحالية')}
                  </div>
                  <div className="text-[17px] font-semibold text-white mt-0.5 truncate">
                    {session.layoutName}
                  </div>
                </div>

                {/* Unboxed quiet studio specs */}
                <div className="grid grid-cols-2 gap-y-3 gap-x-4 pt-3 border-t border-white/[0.08] text-[12px]">
                  <div>
                    <div className="text-[#94a3b8] text-[11px]">
                      {tr('Active Sources', 'المصادر النشطة')}
                    </div>
                    <div className="font-mono font-semibold text-[#f1f5f9] tabular-nums mt-0.5">
                      <span dir="ltr" className="inline-block">
                        {session.activeSources} / {session.totalSources}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[#94a3b8] text-[11px]">
                      {tr('Rundown Cues', 'فقرات البث')}
                    </div>
                    <div className="font-mono font-semibold text-[#f1f5f9] tabular-nums mt-0.5">
                      <span dir="ltr" className="inline-block">
                        {session.rundownCues}
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[#94a3b8] text-[11px]">
                      {tr('Output Format', 'صيغة الإخراج')}
                    </div>
                    <div className="font-mono font-semibold text-[#f1f5f9] tabular-nums mt-0.5">
                      <span dir="ltr" className="inline-block">
                        {session.outputResolution} · {session.fps}p
                      </span>
                    </div>
                  </div>
                  <div>
                    <div className="text-[#94a3b8] text-[11px]">
                      {tr('CasparCG Channel', 'قناة CasparCG')}
                    </div>
                    <div className="font-mono font-semibold text-[#f1f5f9] tabular-nums mt-0.5">
                      <span dir="ltr" className="inline-block">
                        CH {session.casparChannel}
                      </span>
                    </div>
                  </div>
                </div>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  data-testid="welcome-enter-studio-btn"
                  onClick={() => onEnterStudio()}
                  className="w-full h-11 px-4 bg-[#2563eb] hover:bg-[#3b82f6] text-white text-[13px] font-semibold flex items-center justify-center gap-2 cursor-pointer transition-colors"
                >
                  <span>{tr('Enter Broadcast Studio', 'الدخول إلى الاستوديو')}</span>
                  <EnterArrow size={16} strokeWidth={2.2} />
                </button>
                {onOpenProject && (
                  <button
                    type="button"
                    data-testid="welcome-open-project-btn"
                    onClick={() => onOpenProject()}
                    className="w-full h-9 px-3 bg-[#10151f] hover:bg-[#172030] text-[#cbd5e1] hover:text-white text-[12px] font-medium flex items-center justify-center gap-2 cursor-pointer transition-colors welcome-hairline"
                  >
                    <FolderOpen size={14} strokeWidth={2} />
                    <span>
                      {isRtl ? (
                        <>
                          فتح مشروع <span dir="ltr" className="inline-block font-mono">.spliter</span>
                        </>
                      ) : (
                        <>Open .spliter Project</>
                      )}
                    </span>
                  </button>
                )}
                {recentProjects.length > 0 && onOpenProject && (
                  <div className="pt-2 border-t border-white/[0.08] space-y-1">
                    <div className="text-[10px] font-medium text-[#94a3b8] flex items-center gap-1.5">
                      <Clock size={11} />
                      <span>{tr('Recent Projects', 'المشاريع الأخيرة')}</span>
                    </div>
                    <div className="space-y-0.5 max-h-[76px] overflow-y-auto custom-scroll">
                      {recentProjects.slice(0, 3).map((proj, idx) => (
                        <button
                          key={`${proj.name}-${proj.path ?? idx}`}
                          type="button"
                          onClick={() => onOpenProject(proj.path)}
                          className="w-full px-2 py-1 text-start text-[11px] text-[#cbd5e1] hover:text-white hover:bg-white/[0.06] flex items-center justify-between gap-2 cursor-pointer transition-colors"
                        >
                          <span className="truncate font-medium">{proj.name}</span>
                          <span className="text-[10px] font-mono text-[#64748b] shrink-0" dir="ltr">
                            {proj.savedAt.slice(0, 10)}
                          </span>
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                <div className="text-[11px] text-[#94a3b8] text-center">
                  {tr(
                    'All scenes, layouts, and presets are preserved locally.',
                    'يتم حفظ المشاهد والتخطيطات والإعدادات تلقائياً.',
                  )}
                </div>
              </div>
            </div>
          </div>

          {/* Direct Section Launchers Grid */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 welcome-card-enter welcome-stagger-2">
            {quickActions.map(({ id, title, desc, Icon, tab }) => (
              <button
                key={id}
                type="button"
                onClick={() => onEnterStudio(tab)}
                className="group welcome-liquid-glass-interactive p-4 text-start flex items-start gap-3.5 cursor-pointer"
              >
                <div className="w-9 h-9 shrink-0 bg-[#2563eb]/15 text-[#60a5fa] group-hover:bg-[#2563eb] group-hover:text-white flex items-center justify-center transition-colors">
                  <Icon size={18} strokeWidth={1.9} />
                </div>
                <div className="min-w-0">
                  <div className="text-[13px] font-semibold text-[#f1f5f9] group-hover:text-white transition-colors truncate">
                    {title}
                  </div>
                  <div className="text-[11px] text-[#94a3b8] leading-snug mt-0.5 line-clamp-2">
                    {desc}
                  </div>
                </div>
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Quiet Glass Footer */}
      <footer className="relative z-10 welcome-liquid-glass-footer px-5 sm:px-10 py-3 flex flex-wrap items-center justify-between gap-3 text-[12px] text-[#94a3b8]">
        <label className="inline-flex items-center gap-2 cursor-pointer hover:text-[#e2e8f0] transition-colors">
          <input
            type="checkbox"
            checked={showOnStartup}
            onChange={(e) => handleStartupPrefChange(e.target.checked)}
            className="accent-[#2563eb] w-3.5 h-3.5 cursor-pointer"
          />
          <span>
            {tr(
              'Show welcome screen on startup',
              'إظهار الشاشة الترحيبية عند التشغيل',
            )}
          </span>
        </label>

        <div className="flex items-center gap-4 font-mono text-[11px]">
          <span className="text-[#cbd5e1] tabular-nums">{APP_RELEASE_INFO.releaseTag}</span>
          <a
            href={APP_GITHUB_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 text-[#94a3b8] hover:text-white transition-colors"
          >
            <span>GitHub</span>
            <ExternalLink size={12} />
          </a>
        </div>
      </footer>
    </div>
  );
}
