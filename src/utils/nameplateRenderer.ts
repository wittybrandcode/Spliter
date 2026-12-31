import { CSSProperties } from 'react';
import {
  NameplateAnchor,
  NameplateAnimation,
  NameplateDisplayMode,
  NameplateSettings,
  NameplateTheme,
} from '../types';

export const TICKER_HEIGHT_PX = 58;

export function hexToRgba(hex: string, opacityPct: number): string {
  const cleaned = hex.replace('#', '').trim();
  const alpha = Math.max(0, Math.min(1, opacityPct / 100));
  if (cleaned.length === 3) {
    const r = Number.parseInt(cleaned[0] + cleaned[0], 16);
    const g = Number.parseInt(cleaned[1] + cleaned[1], 16);
    const b = Number.parseInt(cleaned[2] + cleaned[2], 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  } else if (cleaned.length === 6) {
    const r = Number.parseInt(cleaned.slice(0, 2), 16);
    const g = Number.parseInt(cleaned.slice(2, 4), 16);
    const b = Number.parseInt(cleaned.slice(4, 6), 16);
    if (!Number.isNaN(r) && !Number.isNaN(g) && !Number.isNaN(b)) {
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  return hex;
}

/** Ensures readable text color on top of an arbitrary accent hex. */
export function getContrastText(hex: string): '#07090d' | '#ffffff' {
  const cleaned = hex.replace('#', '').trim();
  if (cleaned.length !== 6) return '#ffffff';
  const r = Number.parseInt(cleaned.slice(0, 2), 16);
  const g = Number.parseInt(cleaned.slice(2, 4), 16);
  const b = Number.parseInt(cleaned.slice(4, 6), 16);
  if (Number.isNaN(r) || Number.isNaN(g) || Number.isNaN(b)) return '#ffffff';
  const lum = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return lum > 0.62 ? '#07090d' : '#ffffff';
}

export function normalizeTheme(raw: string | undefined): NameplateTheme {
  if (raw === 'news' || raw === 'dark' || raw === 'glass' || raw === 'ribbon' || raw === 'minimal') {
    return raw;
  }
  if (raw === 'broadcast' || raw === 'sharp') return 'news';
  if (raw === 'stripe' || raw === 'kinetic' || raw === 'outline') return 'dark';
  return 'news';
}

export function normalizeAnchor(raw: string | undefined, fallbackRtl = true): NameplateAnchor {
  if (
    raw === 'bottom-right' ||
    raw === 'bottom-center' ||
    raw === 'bottom-left' ||
    raw === 'top-right' ||
    raw === 'top-left'
  ) {
    return raw;
  }
  return fallbackRtl ? 'bottom-right' : 'bottom-left';
}

export function normalizeAnimation(raw: string | undefined): NameplateAnimation {
  if (raw === 'slide' || raw === 'rise' || raw === 'wipe' || raw === 'fade') return raw;
  if (raw === 'reveal' || raw === 'scale-x') return 'wipe';
  if (raw === 'slide-up' || raw === 'slide-down' || raw === 'pop') return 'rise';
  return 'slide';
}

export const DEFAULT_LT_COLORS = {
  liveBgColor: '#dc2626',
  liveTextColor: '#ffffff',
  locationBgColor: '#ffffff',
  locationTextColor: '#090d14',
  nameBgColor: '#ffffff',
  nameTextColor: '#090d14',
  infoBgColor: '#090d14',
  infoTextColor: '#ffffff',
} as const;

export function sanitizeHex(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const trimmed = raw.trim();
  if (/^#[0-9a-fA-F]{6}$/.test(trimmed) || /^#[0-9a-fA-F]{3}$/.test(trimmed)) {
    return trimmed;
  }
  return fallback;
}

export interface SlotLowerThirdInput {
  name: string;
  role: string;
  showLowerThird: boolean;
  displayMode?: NameplateDisplayMode;
  showLive?: boolean;
  liveText?: string;
  showLocation?: boolean;
  locationText?: string;
  audioOnlySource?: string;
}

export interface ResolvedSlotLowerThird {
  displayMode: NameplateDisplayMode;
  showLive: boolean;
  liveText: string;
  showLocation: boolean;
  locationText: string;
  hasBadgeBar: boolean;
  showName: boolean;
  showInfo: boolean;
  nameText: string;
  infoText: string;
  hasIdentityBar: boolean;
  showAudioBars: boolean;
  audioOnlySource: string;
  hasAny: boolean;
}

export function normalizeDisplayMode(raw: unknown): NameplateDisplayMode {
  if (raw === 'badge-only' || raw === 'identity-only' || raw === 'voice-statement') return raw;
  return 'both';
}

export function resolveEffectiveDisplayMode(
  slot: { displayMode?: NameplateDisplayMode },
  nameplate?: { displayMode?: NameplateDisplayMode },
): NameplateDisplayMode {
  if (slot.displayMode) return normalizeDisplayMode(slot.displayMode);
  return normalizeDisplayMode(nameplate?.displayMode);
}

export function getUniformDisplayMode(
  slots: Array<{ displayMode?: NameplateDisplayMode }>,
  nameplate?: { displayMode?: NameplateDisplayMode },
): NameplateDisplayMode | 'mixed' {
  if (slots.length === 0) return normalizeDisplayMode(nameplate?.displayMode);
  const first = resolveEffectiveDisplayMode(slots[0], nameplate);
  for (let i = 1; i < slots.length; i += 1) {
    if (resolveEffectiveDisplayMode(slots[i], nameplate) !== first) {
      return 'mixed';
    }
  }
  return first;
}

/**
 * Pure single-source-of-truth visibility resolver for Option 01 (Live + Location),
 * Option 02 (Source Name + Secondary Info), and Voice Statement (Name + Info + Audio Bars),
 * honoring per-slot displayMode with fallback to the global scene default.
 */
export function resolveSlotLowerThirdState(
  slot: SlotLowerThirdInput,
  nameplate: Pick<NameplateSettings, 'showName' | 'showRole'> & { displayMode?: NameplateDisplayMode },
): ResolvedSlotLowerThird {
  const mode = resolveEffectiveDisplayMode(slot, nameplate);
  const allowBadge = mode === 'both' || mode === 'badge-only';
  const allowIdentity = mode !== 'badge-only';
  const isVoiceStatement = mode === 'voice-statement';

  const liveText = (slot.liveText ?? 'مباشر').trim();
  const locationText = (slot.locationText ?? '').trim();
  const nameText = (slot.name ?? '').trim();
  const infoText = (slot.role ?? '').trim();
  const audioOnlySource = (slot.audioOnlySource ?? '').trim();

  const showLive = allowBadge && (slot.showLive ?? true) && liveText.length > 0;
  const showLocation = allowBadge && Boolean(slot.showLocation) && locationText.length > 0;
  const hasBadgeBar = showLive || showLocation;

  const showName = allowIdentity && Boolean(slot.showLowerThird) && (nameplate.showName ?? true) && nameText.length > 0;
  const showInfo = allowIdentity && Boolean(slot.showLowerThird) && (nameplate.showRole ?? true) && infoText.length > 0;
  const hasIdentityBar = showName || showInfo;
  const showAudioBars = isVoiceStatement && hasIdentityBar;

  return {
    displayMode: mode,
    showLive,
    liveText,
    showLocation,
    locationText,
    hasBadgeBar,
    showName,
    showInfo,
    nameText,
    infoText,
    hasIdentityBar,
    showAudioBars,
    audioOnlySource,
    hasAny: hasBadgeBar || hasIdentityBar,
  };
}

export function normalizeNameplate(raw: Partial<NameplateSettings> | undefined, base: NameplateSettings): NameplateSettings {
  const merged = { ...base, ...(raw ?? {}) } as NameplateSettings & {
    posX?: number;
    posY?: number;
  };
  const rtl = Boolean(merged.rtl ?? true);
  let anchor = normalizeAnchor(raw?.anchor, rtl);
  // Migrate legacy posX/posY once if anchor wasn't stored
  if (!raw?.anchor && typeof merged.posX === 'number' && typeof merged.posY === 'number') {
    const isTop = merged.posY < 35;
    if (merged.posX > 66) anchor = isTop ? 'top-right' : 'bottom-right';
    else if (merged.posX < 33) anchor = isTop ? 'top-left' : 'bottom-left';
    else anchor = isTop ? 'top-right' : 'bottom-center';
  }
  return {
    showAll: merged.showAll ?? base.showAll,
    theme: normalizeTheme(merged.theme),
    accentColor: sanitizeHex(merged.accentColor, base.accentColor),
    accentSide: rtl ? 'right' : 'left',
    anchor,
    // Always enforce per-slot mode (global bar mode removed per director spec)
    placement: 'per-slot',
    rtl,
    showName: merged.showName ?? true,
    showRole: merged.showRole ?? true,
    showRoleTagBadge: Boolean(merged.showRoleTagBadge),
    displayMode: normalizeDisplayMode(merged.displayMode),
    infoLayout: merged.infoLayout === 'inline' ? 'inline' : 'stacked',
    cornerRadius: Math.max(0, Math.min(16, Number(merged.cornerRadius ?? base.cornerRadius ?? 0) || 0)),
    livePulse: merged.livePulse ?? base.livePulse ?? true,
    liveBgColor: sanitizeHex(merged.liveBgColor, base.liveBgColor ?? DEFAULT_LT_COLORS.liveBgColor),
    liveTextColor: sanitizeHex(merged.liveTextColor, base.liveTextColor ?? DEFAULT_LT_COLORS.liveTextColor),
    locationBgColor: sanitizeHex(merged.locationBgColor, base.locationBgColor ?? DEFAULT_LT_COLORS.locationBgColor),
    locationTextColor: sanitizeHex(merged.locationTextColor, base.locationTextColor ?? DEFAULT_LT_COLORS.locationTextColor),
    nameBgColor: sanitizeHex(merged.nameBgColor, base.nameBgColor ?? DEFAULT_LT_COLORS.nameBgColor),
    nameTextColor: sanitizeHex(merged.nameTextColor, base.nameTextColor ?? DEFAULT_LT_COLORS.nameTextColor),
    infoBgColor: sanitizeHex(merged.infoBgColor, base.infoBgColor ?? DEFAULT_LT_COLORS.infoBgColor),
    infoTextColor: sanitizeHex(merged.infoTextColor, base.infoTextColor ?? DEFAULT_LT_COLORS.infoTextColor),
    scalePct: Math.max(75, Math.min(135, Number(merged.scalePct) || 100)),
    autoScale: merged.autoScale ?? true,
    margin: Math.max(0, Math.min(64, Number(merged.margin ?? 26))),
    animation: normalizeAnimation(merged.animation),
    animDurationMs: Math.max(200, Math.min(900, Number(merged.animDurationMs) || 400)),
    autoOutSeconds: Math.max(0, Math.min(30, Number(merged.autoOutSeconds) || 0)),
    showTitle: Boolean(merged.showTitle),
    programTitle: typeof merged.programTitle === 'string' ? merged.programTitle : base.programTitle,
    titleCorner: merged.titleCorner ?? (rtl ? 'top-right' : 'top-left'),
    // Global LIVE corner bug is permanently disabled in favor of per-window Option 01 badge
    showLiveBug: false,
    liveBugText: typeof merged.liveBugText === 'string' ? merged.liveBugText : base.liveBugText,
    liveBugPulse: false,
    showChannelBug: Boolean(merged.showChannelBug),
    channelBugText: typeof merged.channelBugText === 'string' ? merged.channelBugText : base.channelBugText,
    bugCorner: merged.bugCorner ?? (rtl ? 'top-left' : 'top-right'),
    bugOpacity: Math.max(40, Math.min(100, Number(merged.bugOpacity) || 92)),
    showClock: Boolean(merged.showClock),
    clockFormat: merged.clockFormat === '12h' ? '12h' : '24h',
    clockCorner: merged.clockCorner ?? (rtl ? 'top-right' : 'top-left'),
    showTicker: Boolean(merged.showTicker),
    tickerLabel: typeof merged.tickerLabel === 'string' ? merged.tickerLabel : base.tickerLabel,
    tickerText: typeof merged.tickerText === 'string' ? merged.tickerText : base.tickerText,
    tickerSpeed:
      merged.tickerSpeed === 'slow' || merged.tickerSpeed === 'fast' ? merged.tickerSpeed : 'normal',
    tickerBgColor: sanitizeHex(merged.tickerBgColor, base.tickerBgColor),
  };
}

export function getNameplateAlign(anchor: NameplateAnchor): 'start' | 'center' | 'end' {
  if (anchor === 'bottom-center') return 'center';
  if (anchor === 'bottom-left' || anchor === 'top-left') return 'start';
  return 'end';
}

export function getAnchorPositionStyle(
  anchor: NameplateAnchor,
  theme: NameplateTheme,
  marginPx: number,
  extraBottomOffsetPx = 0,
): CSSProperties {
  if (theme === 'ribbon') {
    return {
      left: marginPx,
      right: marginPx,
      bottom: marginPx + extraBottomOffsetPx,
    };
  }
  const isTop = anchor.startsWith('top');
  const style: CSSProperties = {
    maxWidth: `calc(100% - ${marginPx * 2}px)`,
  };
  if (isTop) {
    style.top = marginPx;
  } else {
    style.bottom = marginPx + extraBottomOffsetPx;
  }
  if (anchor === 'bottom-center') {
    style.left = '50%';
    style.transform = 'translateX(-50%)';
  } else if (anchor.endsWith('left')) {
    style.left = marginPx;
  } else {
    style.right = marginPx;
  }
  return style;
}

export function getNameplateAnimClass(nameplate: NameplateSettings): string {
  const rtl = nameplate.rtl ?? true;
  const isTop = nameplate.theme !== 'ribbon' && nameplate.anchor.startsWith('top');
  switch (nameplate.animation) {
    case 'fade':
      return 'lt-anim-fade';
    case 'rise':
      return isTop ? 'lt-anim-slide-down' : 'lt-anim-slide-up';
    case 'wipe':
      return rtl ? 'lt-anim-wipe-rtl' : 'lt-anim-wipe-ltr';
    default:
      return rtl ? 'lt-anim-reveal-right' : 'lt-anim-reveal-left';
  }
}

export interface ThemePalette {
  nameBg: string;
  nameText: string;
  roleBg: string;
  roleText: string;
  shadow: string;
  border?: string;
  roleBorder?: string;
  backdropBlur?: string;
  radiusPx: number;
  accentWidthPx: number;
  accentIsBottom: boolean;
  isMinimal: boolean;
  isRibbon: boolean;
  inlineLayout: boolean;
}

export function getThemePalette(theme: NameplateTheme, accentColor: string, scale: number): ThemePalette {
  const s = Math.max(0.45, scale);
  const onAccent = getContrastText(accentColor);

  switch (theme) {
    case 'dark':
      return {
        nameBg: 'rgba(10, 14, 24, 0.94)',
        nameText: '#f8fafc',
        roleBg: hexToRgba(accentColor, 94),
        roleText: onAccent,
        shadow: `0 ${Math.round(12 * s)}px ${Math.round(28 * s)}px rgba(0,0,0,0.58)`,
        border: '1px solid rgba(255,255,255,0.12)',
        radiusPx: 0,
        accentWidthPx: Math.max(3, Math.round(7 * s)),
        accentIsBottom: false,
        isMinimal: false,
        isRibbon: false,
        inlineLayout: false,
      };
    case 'glass':
      return {
        nameBg: 'rgba(15, 23, 42, 0.56)',
        nameText: '#ffffff',
        roleBg: 'rgba(255, 255, 255, 0.14)',
        roleText: '#f1f5f9',
        shadow: `0 ${Math.round(10 * s)}px ${Math.round(26 * s)}px rgba(0,0,0,0.38)`,
        border: '1px solid rgba(255,255,255,0.28)',
        roleBorder: '1px solid rgba(255,255,255,0.18)',
        backdropBlur: 'blur(16px)',
        radiusPx: Math.round(8 * s),
        accentWidthPx: Math.max(2, Math.round(4 * s)),
        accentIsBottom: true,
        isMinimal: false,
        isRibbon: false,
        inlineLayout: false,
      };
    case 'ribbon':
      return {
        nameBg: 'rgba(9, 13, 21, 0.95)',
        nameText: '#ffffff',
        roleBg: accentColor,
        roleText: onAccent,
        shadow: `0 ${Math.round(10 * s)}px ${Math.round(26 * s)}px rgba(0,0,0,0.52)`,
        border: '1px solid rgba(255,255,255,0.12)',
        radiusPx: 0,
        accentWidthPx: Math.max(4, Math.round(8 * s)),
        accentIsBottom: false,
        isMinimal: false,
        isRibbon: true,
        inlineLayout: true,
      };
    case 'minimal':
      return {
        nameBg: 'transparent',
        nameText: '#ffffff',
        roleBg: 'transparent',
        roleText: 'rgba(241, 245, 249, 0.92)',
        shadow: 'none',
        radiusPx: 0,
        accentWidthPx: Math.max(3, Math.round(5 * s)),
        accentIsBottom: false,
        isMinimal: true,
        isRibbon: false,
        inlineLayout: false,
      };
    case 'news':
    default:
      return {
        nameBg: 'rgba(248, 250, 252, 0.98)',
        nameText: '#090d14',
        roleBg: '#101827',
        roleText: '#f8fafc',
        shadow: `0 ${Math.round(12 * s)}px ${Math.round(26 * s)}px rgba(0,0,0,0.48)`,
        radiusPx: 0,
        accentWidthPx: Math.max(4, Math.round(8 * s)),
        accentIsBottom: false,
        isMinimal: false,
        isRibbon: false,
        inlineLayout: false,
      };
  }
}
