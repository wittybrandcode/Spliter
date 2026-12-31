import { CSSProperties } from 'react';
import { NameplateDisplayMode, NameplateSettings, SourceTag } from '../types';
import {
  DEFAULT_LT_COLORS,
  getNameplateAlign,
  getNameplateAnimClass,
  hexToRgba,
  resolveSlotLowerThirdState,
} from '../utils/nameplateRenderer';
import { SOURCE_TAG_META } from '../utils/sourceTags';

interface NameplateGraphicProps {
  name: string;
  role: string;
  showLowerThird?: boolean;
  displayMode?: NameplateDisplayMode;
  showLive?: boolean;
  liveText?: string;
  showLocation?: boolean;
  locationText?: string;
  audioOnlySource?: string;
  audioLevel?: number; // 0..100 live audio meter level (optional)
  slotTag?: SourceTag;
  nameplate: NameplateSettings;
  scaleFactor?: number;
  animKey?: string | number;
  disableAnimation?: boolean;
}

const WAVE_BAR_SPECS = [
  { delay: '0ms', dur: '920ms', factor: 0.62 },
  { delay: '180ms', dur: '780ms', factor: 1.0 },
  { delay: '340ms', dur: '1040ms', factor: 0.78 },
  { delay: '120ms', dur: '860ms', factor: 0.94 },
  { delay: '260ms', dur: '980ms', factor: 0.56 },
];

/**
 * Single source of truth for on-air Lower-Third rendering across PVW, PGM, Clean Output,
 * Studio Modal, and mini theme previews.
 *
 * Implements flush-attached options controlled globally from one style object:
 * 01 - Live + Location bar (single row, zero gap: Live defaults Red/White, Location defaults White/Black)
 * 02 - Source Name + Secondary Info (zero gap in both 'inline' and 'stacked' layouts:
 *      Name defaults White/Black, Secondary Info defaults Black/White)
 * 03 - Voice Statement mode: Name + Info with flush-attached mic icon & animated audio waveform bars
 */
export function NameplateGraphic({
  name,
  role,
  showLowerThird = true,
  displayMode,
  showLive,
  liveText,
  showLocation,
  locationText,
  audioOnlySource,
  audioLevel,
  slotTag,
  nameplate,
  scaleFactor = 1,
  animKey = 0,
  disableAnimation = false,
}: NameplateGraphicProps) {
  const resolved = resolveSlotLowerThirdState(
    { name, role, showLowerThird, displayMode, showLive, liveText, showLocation, locationText, audioOnlySource },
    nameplate,
  );
  if (!resolved.hasAny) return null;

  const userMult = Math.max(0.75, Math.min(1.35, (nameplate.scalePct ?? 100) / 100));
  const s = Math.max(0.28, scaleFactor * userMult);
  const rtl = nameplate.rtl ?? true;
  const isRibbon = nameplate.theme === 'ribbon';
  const isGlass = nameplate.theme === 'glass';
  const isMinimal = nameplate.theme === 'minimal';
  const isDark = nameplate.theme === 'dark';
  const isInlineInfo = isRibbon || nameplate.infoLayout === 'inline';
  const align = isRibbon ? (rtl ? 'end' : 'start') : getNameplateAlign(nameplate.anchor);

  const rawRadius = Math.max(0, Math.min(16, nameplate.cornerRadius ?? 0));
  const radiusPx = Math.round(rawRadius * s);
  const durationMs = Math.max(200, Math.min(900, nameplate.animDurationMs ?? 400));
  const animClass = disableAnimation ? '' : getNameplateAnimClass(nameplate);

  // Unified global colors (editable from one single place, synced to all windows)
  const liveBgRaw = nameplate.liveBgColor ?? DEFAULT_LT_COLORS.liveBgColor;
  const liveTextColor = nameplate.liveTextColor ?? DEFAULT_LT_COLORS.liveTextColor;
  const locationBgRaw = nameplate.locationBgColor ?? DEFAULT_LT_COLORS.locationBgColor;
  const locationTextColor = nameplate.locationTextColor ?? DEFAULT_LT_COLORS.locationTextColor;
  const nameBgRaw = nameplate.nameBgColor ?? DEFAULT_LT_COLORS.nameBgColor;
  const nameTextColor = nameplate.nameTextColor ?? DEFAULT_LT_COLORS.nameTextColor;
  const infoBgRaw = nameplate.infoBgColor ?? DEFAULT_LT_COLORS.infoBgColor;
  const infoTextColor = nameplate.infoTextColor ?? DEFAULT_LT_COLORS.infoTextColor;

  const applyBg = (hex: string, glassAlpha = 80, solidAlpha = 98) => {
    if (isMinimal) return 'transparent';
    if (isGlass) return hexToRgba(hex, glassAlpha);
    return hexToRgba(hex, solidAlpha);
  };

  const shadow = isMinimal
    ? 'none'
    : `0 ${Math.round(8 * s)}px ${Math.round(22 * s)}px rgba(0, 0, 0, ${isGlass ? 0.34 : 0.44})`;
  const blur = isGlass ? 'blur(14px)' : undefined;
  const borderCss = isDark
    ? '1px solid rgba(255,255,255,0.16)'
    : isGlass
      ? '1px solid rgba(255,255,255,0.24)'
      : undefined;

  // Responsive typography scaled cleanly to slot width
  const badgeFontSize = Math.max(6.5, Math.round(16 * s));
  const nameFontSize = Math.max(8, Math.round(28 * s));
  const infoFontSize = Math.max(6.5, Math.round(18 * s));

  const badgePadX = Math.max(4, Math.round(13 * s));
  const badgePadY = Math.max(2, Math.round(5 * s));
  const namePadX = isMinimal ? Math.round(10 * s) : Math.max(6, Math.round(20 * s));
  const namePadY = isMinimal ? Math.round(2 * s) : Math.max(3, Math.round(9 * s));
  const infoPadX = isMinimal ? Math.round(10 * s) : Math.max(5, Math.round(16 * s));
  const infoPadY = isMinimal ? Math.round(1 * s) : Math.max(3, Math.round(7 * s));
  const liveDotSize = Math.max(3, Math.round(7 * s));

  // Voice statement audio block sizing (flush-attached on leading edge)
  const audioBlockPadX = Math.max(6, Math.round(14 * s));
  const audioBlockPadY = Math.max(4, Math.round(7 * s));
  const micIconSize = Math.max(10, Math.round(22 * s));
  const barWidth = Math.max(2, Math.round(3.5 * s));
  const barGap = Math.max(1.5, Math.round(3 * s));
  const barMaxHeight = Math.max(10, Math.round(26 * s));
  const hasLiveMeter = typeof audioLevel === 'number' && Number.isFinite(audioLevel) && audioLevel > 4;
  const meterNorm = hasLiveMeter ? Math.max(0.18, Math.min(1, audioLevel / 85)) : 0;

  // Logical CSS flex alignment: under dir="rtl", flex-start is RIGHT and flex-end is LEFT.
  const toFlexAlign = (target: 'start' | 'center' | 'end') => {
    if (target === 'center') return { cls: 'items-center text-center', itemsOnly: 'items-center' };
    const wantRight = target === 'end';
    const isStart = rtl ? wantRight : !wantRight;
    return {
      cls: isStart ? 'items-start text-right' : 'items-end text-left',
      itemsOnly: isStart ? 'items-start' : 'items-end',
    };
  };
  const flexAlign = toFlexAlign(align);
  const alignItemsCls = flexAlign.cls;

  const edgeSide: 'right' | 'left' = rtl ? 'right' : 'left';
  const textShadow = isMinimal
    ? `0 ${Math.max(1, Math.round(2 * s))}px ${Math.max(4, Math.round(12 * s))}px rgba(0,0,0,0.95)`
    : undefined;

  // Outer corner rounding only when radius > 0 so attached boxes always stay seamlessly flush
  const badgeBarRadius: CSSProperties =
    radiusPx > 0
      ? {
          borderTopLeftRadius: radiusPx,
          borderTopRightRadius: radiusPx,
          borderBottomLeftRadius: resolved.hasIdentityBar ? 0 : radiusPx,
          borderBottomRightRadius: resolved.hasIdentityBar ? 0 : radiusPx,
        }
      : { borderRadius: 0 };

  const identityBarRadius: CSSProperties =
    radiusPx > 0
      ? {
          borderTopLeftRadius: resolved.hasBadgeBar && !isRibbon ? 0 : radiusPx,
          borderTopRightRadius: resolved.hasBadgeBar && !isRibbon ? 0 : radiusPx,
          borderBottomLeftRadius: radiusPx,
          borderBottomRightRadius: radiusPx,
        }
      : { borderRadius: 0 };

  const waveAnimated = !disableAnimation && (nameplate.livePulse ?? true);

  return (
    <div
      dir={rtl ? 'rtl' : 'ltr'}
      className={`flex flex-col gap-0 ${isRibbon ? 'w-full items-stretch' : `max-w-full ${alignItemsCls}`}`}
    >
      {/* OPTION 01: Live + Location Bar — ALWAYS single line, flush attached (zero gap) */}
      {resolved.hasBadgeBar && (
        <div
          key={`b-${animKey}`}
          data-lt-radius="true"
          style={{
            ...badgeBarRadius,
            boxShadow: isMinimal ? 'none' : shadow,
            backdropFilter: blur,
            WebkitBackdropFilter: blur,
            border: borderCss,
            borderBottom: resolved.hasIdentityBar && borderCss ? 'none' : borderCss,
            overflow: 'hidden',
            animationDuration: disableAnimation ? undefined : `${durationMs}ms`,
            maxWidth: '100%',
            alignSelf: isRibbon ? 'flex-start' : undefined,
          }}
          className={`inline-flex flex-row items-stretch gap-0 ${animClass}`}
        >
          {resolved.showLive && (
            <div
              data-testid="lt-live-badge"
              style={{
                backgroundColor: isMinimal ? applyBg(liveBgRaw, 92, 96) : applyBg(liveBgRaw, 88, 98),
                color: liveTextColor,
                paddingLeft: badgePadX,
                paddingRight: badgePadX,
                paddingTop: badgePadY,
                paddingBottom: badgePadY,
                gap: Math.max(3, Math.round(6 * s)),
              }}
              className="inline-flex items-center justify-center shrink-0 leading-none"
            >
              {(nameplate.livePulse ?? true) && (
                <span
                  aria-hidden="true"
                  className="lt-live-dot shrink-0"
                  style={{
                    width: liveDotSize,
                    height: liveDotSize,
                    backgroundColor: liveTextColor,
                  }}
                />
              )}
              <span
                style={{ fontSize: `${badgeFontSize}px`, lineHeight: 1.15 }}
                className="font-extrabold whitespace-nowrap"
              >
                {resolved.liveText}
              </span>
            </div>
          )}

          {resolved.showLocation && (
            <div
              data-testid="lt-location-badge"
              style={{
                backgroundColor: isMinimal ? 'rgba(0,0,0,0.45)' : applyBg(locationBgRaw, 84, 98),
                color: isMinimal ? '#ffffff' : locationTextColor,
                paddingLeft: badgePadX,
                paddingRight: badgePadX,
                paddingTop: badgePadY,
                paddingBottom: badgePadY,
                textShadow,
              }}
              className="inline-flex items-center justify-center min-w-0 leading-none"
            >
              <span
                style={{ fontSize: `${badgeFontSize}px`, lineHeight: 1.15 }}
                className="font-bold whitespace-nowrap truncate max-w-full"
              >
                {resolved.locationText}
              </span>
            </div>
          )}
        </div>
      )}

      {/* OPTION 02 (+ optional flush-attached Voice Statement audio bars): */}
      {resolved.hasIdentityBar && (
        <div
          key={`id-${animKey}`}
          data-lt-radius="true"
          style={{
            ...identityBarRadius,
            boxShadow: isMinimal ? 'none' : shadow,
            backdropFilter: blur,
            WebkitBackdropFilter: blur,
            border: borderCss,
            overflow: 'hidden',
            position: 'relative',
            animationDuration: disableAnimation ? undefined : `${durationMs}ms`,
            animationDelay: disableAnimation || !resolved.hasBadgeBar ? undefined : '55ms',
          }}
          className={`${
            isRibbon ? 'w-full flex flex-row items-stretch gap-0' : 'inline-flex flex-row items-stretch gap-0 max-w-full'
          } ${animClass}`}
        >
          {isMinimal && !resolved.showAudioBars && (
            <span
              aria-hidden="true"
              style={{
                position: 'absolute',
                top: Math.round(2 * s),
                bottom: Math.round(2 * s),
                [edgeSide]: 0,
                width: Math.max(3, Math.round(5 * s)),
                backgroundColor: liveBgRaw,
                zIndex: 2,
              }}
            />
          )}

          {/* Voice Statement Flush Audio Indicator Block (Mic Icon + Animated Waveform Bars) */}
          {resolved.showAudioBars && (
            <div
              data-testid="lt-audio-bars"
              aria-label="تصريح صوتي"
              style={{
                backgroundColor: isMinimal ? 'transparent' : applyBg(liveBgRaw, 88, 98),
                color: isMinimal ? liveBgRaw : liveTextColor,
                paddingLeft: audioBlockPadX,
                paddingRight: audioBlockPadX,
                paddingTop: audioBlockPadY,
                paddingBottom: audioBlockPadY,
                gap: Math.max(4, Math.round(8 * s)),
                [rtl ? 'borderLeft' : 'borderRight']: isMinimal
                  ? `${Math.max(2, Math.round(3 * s))}px solid ${liveBgRaw}`
                  : undefined,
                filter: isMinimal ? `drop-shadow(0 ${Math.max(1, Math.round(2 * s))}px ${Math.max(3, Math.round(8 * s))}px rgba(0,0,0,0.9))` : undefined,
              }}
              className="inline-flex flex-row items-center justify-center shrink-0"
            >
              {/* Crisp Broadcast Mic Icon */}
              <svg
                aria-hidden="true"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.3"
                strokeLinecap="square"
                strokeLinejoin="miter"
                style={{ width: micIconSize, height: micIconSize }}
                className="shrink-0"
              >
                <rect x="9" y="3" width="6" height="10" fill="currentColor" fillOpacity="0.22" />
                <path d="M5 11a7 7 0 0 0 14 0" />
                <line x1="12" y1="18" x2="12" y2="21" />
                <line x1="8" y1="21" x2="16" y2="21" />
              </svg>

              {/* Animated Equalizer / Waveform Bars */}
              <div
                aria-hidden="true"
                className="flex flex-row items-end shrink-0"
                style={{ height: barMaxHeight, gap: barGap }}
              >
                {WAVE_BAR_SPECS.map((bar, idx) => (
                  <span
                    key={idx}
                    className={hasLiveMeter || !waveAnimated ? '' : 'lt-wave-bar'}
                    style={{
                      width: barWidth,
                      height: '100%',
                      backgroundColor: 'currentColor',
                      transformOrigin: 'bottom center',
                      transform: hasLiveMeter
                        ? `scaleY(${Math.max(0.2, Math.min(1, meterNorm * bar.factor)).toFixed(2)})`
                        : !waveAnimated
                          ? `scaleY(${bar.factor})`
                          : undefined,
                      transition: hasLiveMeter ? 'transform 110ms linear' : undefined,
                      animationDelay: hasLiveMeter || !waveAnimated ? undefined : bar.delay,
                      animationDuration: hasLiveMeter || !waveAnimated ? undefined : bar.dur,
                    }}
                  />
                ))}
              </div>
            </div>
          )}

          {/* Name + Secondary Info Container (keeps exact stacked/inline flush attachment) */}
          <div
            className={
              isRibbon
                ? 'flex-1 min-w-0 flex flex-row items-stretch gap-0'
                : isInlineInfo
                  ? 'inline-flex flex-row items-stretch gap-0 min-w-0 max-w-full'
                  : `inline-flex flex-col gap-0 min-w-0 max-w-full ${flexAlign.itemsOnly}`
            }
          >
            {resolved.showName && (
              <div
                data-testid="lt-name-box"
                style={{
                  backgroundColor: applyBg(nameBgRaw, 78, 98),
                  color: nameTextColor,
                  paddingTop: namePadY,
                  paddingBottom: namePadY,
                  paddingLeft:
                    isMinimal && !resolved.showAudioBars && edgeSide === 'left'
                      ? namePadX + Math.round(8 * s)
                      : namePadX,
                  paddingRight:
                    isMinimal && !resolved.showAudioBars && edgeSide === 'right'
                      ? namePadX + Math.round(8 * s)
                      : namePadX,
                  textShadow,
                  width: !isRibbon && !isInlineInfo ? '100%' : undefined,
                }}
                className={`${
                  isRibbon ? 'flex-1 min-w-0 flex items-center' : 'flex items-center min-w-0'
                } gap-2`}
              >
                {nameplate.showRoleTagBadge && slotTag && (
                  <span
                    style={{
                      fontSize: Math.max(6, Math.round(infoFontSize * 0.78)),
                      backgroundColor: slotTag === 'host' ? '#eab308' : liveBgRaw,
                      color: slotTag === 'host' ? '#07090d' : liveTextColor,
                      padding: `${Math.max(1, Math.round(2 * s))}px ${Math.max(3, Math.round(6 * s))}px`,
                    }}
                    className="font-mono font-bold uppercase shrink-0 leading-none"
                  >
                    {SOURCE_TAG_META[slotTag].shortLabel}
                  </span>
                )}
                <span
                  style={{ fontSize: `${nameFontSize}px`, lineHeight: 1.18 }}
                  className="font-extrabold whitespace-nowrap truncate max-w-full"
                >
                  {resolved.nameText}
                </span>
              </div>
            )}

            {resolved.showInfo && (
              <div
                data-testid="lt-info-box"
                style={{
                  backgroundColor: applyBg(infoBgRaw, 84, 98),
                  color: infoTextColor,
                  paddingTop: isInlineInfo ? namePadY : infoPadY,
                  paddingBottom: isInlineInfo ? namePadY : infoPadY,
                  paddingLeft:
                    isMinimal && !resolved.showAudioBars && edgeSide === 'left'
                      ? infoPadX + Math.round(8 * s)
                      : infoPadX,
                  paddingRight:
                    isMinimal && !resolved.showAudioBars && edgeSide === 'right'
                      ? infoPadX + Math.round(8 * s)
                      : infoPadX,
                  textShadow,
                  width: !isRibbon && !isInlineInfo ? '100%' : undefined,
                }}
                className={`${
                  isRibbon
                    ? 'shrink-0 flex items-center justify-center max-w-[42%]'
                    : isInlineInfo
                      ? 'shrink-0 flex items-center justify-center max-w-[52%]'
                      : 'flex items-center min-w-0'
                }`}
              >
                <span
                  style={{ fontSize: `${infoFontSize}px`, lineHeight: 1.22 }}
                  className="font-semibold whitespace-nowrap truncate max-w-full"
                >
                  {resolved.infoText}
                </span>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
