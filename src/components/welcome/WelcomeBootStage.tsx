import { MousePointerClick } from 'lucide-react';
import {
  WELCOME_BOOT_VIEWBOX_H,
  WELCOME_BOOT_VIEWBOX_W,
  type WelcomeBootPhase,
  computeRtlWordmarkRevealClip,
} from '../../domain/welcomeBootState';
import { APP_RELEASE_INFO } from '../../domain/appVersion';

interface WelcomeBootStageProps {
  phase: WelcomeBootPhase;
  strokeProgress: number;
  onEnter: () => void;
  hasLoadError?: boolean;
  onReload?: () => void;
  loadingLabel: string;
  enterLabel: string;
  reloadLabel: string;
}

/**
 * MAHARIF-inspired minimalist 3-stage Arabic boot screen:
 * 1) Hairline outline of `سبليتر` progressively draws right-to-left via RTL clip rect.
 * 2) Transitions smoothly into pure crisp white fill with a gentle floating pointer cue.
 * 3) On click/Enter, dissolves cleanly into the liquid-glass Welcome Workspace.
 */
export function WelcomeBootStage({
  phase,
  strokeProgress,
  onEnter,
  hasLoadError = false,
  onReload,
  loadingLabel,
  enterLabel,
  reloadLabel,
}: WelcomeBootStageProps) {
  const isReloadMode = hasLoadError;
  const isComplete = !isReloadMode && (phase === 'awaiting-click' || phase === 'exiting');
  const isInteractive = isReloadMode || phase === 'awaiting-click';
  const isExiting = !isReloadMode && phase === 'exiting';
  const clipRect = computeRtlWordmarkRevealClip(isComplete || isReloadMode ? 1 : strokeProgress);

  const logoContent = (
    <div className="flex flex-col items-center gap-4">
      <svg
        viewBox={`0 0 ${WELCOME_BOOT_VIEWBOX_W} ${WELCOME_BOOT_VIEWBOX_H}`}
        aria-hidden="true"
        focusable="false"
        className={`w-[280px] sm:w-[360px] h-auto overflow-visible transition-all duration-500 ${
          isReloadMode ? 'animate-pulse' : ''
        }`}
        style={
          isReloadMode
            ? {
                filter:
                  'drop-shadow(0 0 12px rgba(251, 146, 60, 0.7)) drop-shadow(0 0 28px rgba(249, 115, 22, 0.4))',
              }
            : undefined
        }
      >
        <defs>
          <filter
            id="spliter-boot-outline-filter"
            x="-15%"
            y="-20%"
            width="130%"
            height="140%"
          >
            <feMorphology in="SourceAlpha" operator="dilate" radius="1.45" result="dilated" />
            <feComposite in="dilated" in2="SourceAlpha" operator="out" result="ring" />
            <feFlood floodColor="#FFFFFF" floodOpacity="1" result="white" />
            <feComposite in="white" in2="ring" operator="in" />
          </filter>
          <mask
            id="spliter-boot-outline-mask"
            maskUnits="userSpaceOnUse"
            x="0"
            y="0"
            width={WELCOME_BOOT_VIEWBOX_W}
            height={WELCOME_BOOT_VIEWBOX_H}
          >
            <text
              x={WELCOME_BOOT_VIEWBOX_W / 2}
              y="124"
              direction="rtl"
              lang="ar"
              textAnchor="middle"
              fontFamily='"IBM Plex Sans Arabic", "DM Sans", sans-serif'
              fontSize="118"
              fontWeight="700"
              fill="#FFFFFF"
              filter="url(#spliter-boot-outline-filter)"
            >
              {APP_RELEASE_INFO.brandAr}
            </text>
          </mask>
          <clipPath id="spliter-boot-rtl-clip">
            <rect
              x={clipRect.x}
              y={clipRect.y}
              width={clipRect.width}
              height={clipRect.height}
            />
          </clipPath>
        </defs>

        {/* Faint base guide outline */}
        <g mask="url(#spliter-boot-outline-mask)" opacity={isReloadMode ? 0 : 0.14}>
          <rect
            width={WELCOME_BOOT_VIEWBOX_W}
            height={WELCOME_BOOT_VIEWBOX_H}
            fill="#93C5FD"
          />
        </g>

        {/* Progressive RTL outline stroke formation */}
        <g
          mask="url(#spliter-boot-outline-mask)"
          clipPath="url(#spliter-boot-rtl-clip)"
          style={{
            opacity: isComplete && !isReloadMode ? 0.3 : 1,
            transition: 'opacity 360ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        >
          <rect
            width={WELCOME_BOOT_VIEWBOX_W}
            height={WELCOME_BOOT_VIEWBOX_H}
            fill={isReloadMode ? '#FB923C' : '#DBEAFE'}
          />
        </g>

        {/* Pure white filled Arabic wordmark once formation completes */}
        <text
          x={WELCOME_BOOT_VIEWBOX_W / 2}
          y="124"
          direction="rtl"
          lang="ar"
          textAnchor="middle"
          fontFamily='"IBM Plex Sans Arabic", "DM Sans", sans-serif'
          fontSize="118"
          fontWeight="700"
          fill={isReloadMode ? '#FDBA74' : '#FFFFFF'}
          style={{
            opacity: isComplete || isReloadMode ? 1 : 0,
            transition: 'opacity 420ms cubic-bezier(0.22, 1, 0.36, 1)',
            filter:
              isComplete && !isReloadMode
                ? 'drop-shadow(0 0 22px rgba(59, 130, 246, 0.28))'
                : undefined,
          }}
        >
          {APP_RELEASE_INFO.brandAr}
        </text>
      </svg>

      {/* Single-source brand + version caption */}
      <div
        dir="ltr"
        data-testid="welcome-boot-version"
        className="flex items-center gap-3 text-[13px] font-mono tracking-[0.34em] uppercase"
      >
        <span className="font-semibold text-[#60a5fa]">{APP_RELEASE_INFO.brandEn}</span>
        <span className="w-1 h-1 bg-[#dc2626]" aria-hidden="true" />
        <span className="tracking-[0.14em] text-[#94a3b8] normal-case tabular-nums">
          {APP_RELEASE_INFO.releaseTag}
        </span>
      </div>

      {/* Minimalist floating pointer cue when ready to enter */}
      <div
        className="h-9 flex items-center justify-center transition-opacity duration-300"
        style={{ opacity: isInteractive ? 1 : 0 }}
        aria-hidden={!isInteractive}
      >
        {isInteractive && (
          <div className="welcome-boot-cue-float flex items-center gap-2 text-[12px] text-[#cbd5e1]/85 font-medium">
            <MousePointerClick
              size={16}
              strokeWidth={1.6}
              className={isReloadMode ? 'text-[#fb923c]' : 'text-[#60a5fa]'}
            />
            <span>{isReloadMode ? reloadLabel : enterLabel}</span>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div
      data-testid="welcome-boot-stage"
      data-boot-phase={phase}
      className={`fixed inset-0 z-[100] flex items-center justify-center bg-[#090b0e] overflow-hidden select-none transition-opacity duration-400 ${
        isExiting ? 'opacity-0 pointer-events-none' : 'opacity-100'
      }`}
    >
      {/* Subtle architectural broadcast grid */}
      <div aria-hidden="true" className="welcome-boot-grid pointer-events-none absolute inset-0" />

      {/* Center soft cobalt vignette */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0"
        style={{
          background:
            'radial-gradient(circle at 50% 48%, rgba(37, 99, 235, 0.14) 0%, rgba(9, 11, 14, 0) 56%)',
        }}
      />

      {/* Crisp corner broadcast registration marks */}
      <div aria-hidden="true" className="pointer-events-none fixed inset-6 hidden sm:block">
        <span className="absolute top-0 left-0 w-5 h-px bg-white/20" />
        <span className="absolute top-0 left-0 h-5 w-px bg-white/20" />
        <span className="absolute top-0 right-0 w-5 h-px bg-white/20" />
        <span className="absolute top-0 right-0 h-5 w-px bg-white/20" />
        <span className="absolute bottom-0 left-0 w-5 h-px bg-white/20" />
        <span className="absolute bottom-0 left-0 h-5 w-px bg-white/20" />
        <span className="absolute bottom-0 right-0 w-5 h-px bg-white/20" />
        <span className="absolute bottom-0 right-0 h-5 w-px bg-white/20" />
      </div>

      {isInteractive ? (
        <button
          type="button"
          data-testid="welcome-boot-enter-btn"
          onClick={isReloadMode ? onReload : onEnter}
          aria-label={isReloadMode ? reloadLabel : enterLabel}
          className="relative z-10 p-6 sm:p-10 bg-transparent cursor-pointer focus-visible:outline-1 focus-visible:outline-[#3b82f6] transition-transform duration-300 hover:scale-[1.015] active:scale-[0.99]"
        >
          {logoContent}
        </button>
      ) : (
        <div
          role="status"
          aria-label={loadingLabel}
          className="relative z-10 p-6 sm:p-10"
        >
          {logoContent}
        </div>
      )}
    </div>
  );
}
