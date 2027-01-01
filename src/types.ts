export type LayoutMode =
  | 'auto-grid'
  | 'hero-side'
  | 'hero-bottom'
  | 'single-row'
  | 'two-tier'
  | 'pip-corner'
  | 'custom';

export type ZoneRole = 'any' | SourceTag;

export interface ZonePipConfig {
  enabled: boolean;
  role: ZoneRole;
  corner: PipCorner;
  scale: number; // 0.18..0.38
}

export type ZoneEmptyPolicy = 'fallback' | 'collapse' | 'blank';

export type LayoutZoneNode =
  | {
      type: 'leaf';
      id: string;
      role: ZoneRole;
      fitMode?: FitMode;
      borderless?: boolean;
      pip?: ZonePipConfig;
      emptyPolicy?: ZoneEmptyPolicy;
      fallbackRole?: ZoneRole;
      pinnedSlotId?: number | null;
    }
  | {
      type: 'split';
      id: string;
      direction: 'row' | 'col';
      ratio: number; // 0.2..0.8 (share allocated to branch `a`)
      a: LayoutZoneNode;
      b: LayoutZoneNode;
    };

export interface CustomLayoutTemplate {
  id: string;
  name: string;
  tree: LayoutZoneNode;
  createdAt: number;
}

export type SafeZoneProfile = 'full' | 'broadcast-90' | 'news-ticker';
export type OfflineBehavior = 'hold' | 'hide' | 'expand';
export type AudioMode = 'afv' | 'on' | 'mute';
export type AudioRoutingMode = 'stereo' | 'mono-left' | 'mono-right';
export type SignalStatus = 'online' | 'reconnecting' | 'offline';
export type TransitionStyle = 'cut' | 'smooth' | 'snappy';
export type HeroSide = 'left' | 'right';
export type PipCorner = 'top-left' | 'top-right' | 'bottom-left' | 'bottom-right';
export type FitMode = 'cover' | 'contain';
export type NameplateTheme = 'news' | 'dark' | 'glass' | 'ribbon' | 'minimal';
export type NameplateAnchor =
  | 'bottom-right'
  | 'bottom-center'
  | 'bottom-left'
  | 'top-right'
  | 'top-left';
export type NameplateAnimation = 'slide' | 'rise' | 'wipe' | 'fade';
export type NameplatePlacement = 'per-slot';
export type NameplateInfoLayout = 'stacked' | 'inline';
export type NameplateDisplayMode = 'both' | 'badge-only' | 'identity-only' | 'voice-statement';
export type ClockFormat = '24h' | '12h';
export type TickerSpeed = 'slow' | 'normal' | 'fast';
export type AccentSide = 'right' | 'left';
export type ViewMode = 'dual' | 'program' | 'preview';
export type NavTab = 'studio' | 'layouts' | 'names' | 'output' | 'settings';
export type SourceTag = 'host' | 'guest' | 'graphics' | 'video';

export interface SlotConfig {
  id: number;
  name: string;
  role: string;
  ndiSource: string;
  sourceType: 'camera' | 'ndi' | 'screen';
  imageUrl?: string;
  enabled: boolean;
  showLowerThird: boolean;
  displayMode?: NameplateDisplayMode; // Optional per-slot Lower-Third type override (falls back to nameplate.displayMode)
  showLive?: boolean; // Option 01: default true ('مباشر')
  liveText?: string; // Option 01: default 'مباشر'
  showLocation?: boolean; // Option 01: individual toggle for location box
  locationText?: string; // Option 01: manual location text
  audioOnlySource?: string; // Optional audio-only source linked on top of this video slot (voice statement)
  autoOutSeconds?: number; // Optional per-slot Lower-Third Auto-Out override (0 = stay visible, undefined = inherit global)
  audioMode: AudioMode;
  gain: number; // 0 to 150 (%)
  signalStatus: SignalStatus;
  fitMode?: FitMode;
  panX?: number; // 0..100 (50 = centered horizontally)
  panY?: number; // 0..100 (50 = centered vertically)
  zoom?: number; // 1.0..2.5 (1.0 = unzoomed)
  cropTop?: number; // 0..40 (%)
  cropRight?: number; // 0..40 (%)
  cropBottom?: number; // 0..40 (%)
  cropLeft?: number; // 0..40 (%)
  flipH?: boolean;
  brightness?: number; // 50..150 (%) default 100
  contrast?: number; // 50..150 (%) default 100
  saturation?: number; // 0..200 (%) default 100
  warmth?: number; // -50..50 default 0
  audioDelayMs?: number; // 0..500 ms lip-sync delay
  audioRouting?: AudioRoutingMode; // optional channel routing (default stereo)
  audioSafetyCeiling?: number; // 0.5..1.0 linear safety limiter ceiling
  frozenTest?: boolean; // manual freeze-frame simulation
  sourceLocked?: boolean;
  sourceTag?: SourceTag;
}

export interface GeometrySettings {
  stageWidth?: number; // 640..7680 px (default 1920)
  stageHeight?: number; // 360..4320 px (default 1080)
  safeZone: SafeZoneProfile;
  safeMarginX?: number; // px left/right safe inset (default 96)
  safeMarginY?: number; // px top/bottom safe inset (default 54)
  tickerHeight?: number; // px height of protected ticker zone (default 200)
  tickerBottomOffset?: number; // px offset from bottom edge (default 54)
  outerMargin: number; // px inside safe zone
  windowGap: number; // px between windows
  borderRadius: number; // px
  borderWidth: number; // px
  borderColor: string;
  backgroundColor: string;
  transparentBg: boolean;
  fitMode: FitMode;
  heroSide: HeroSide;
  heroRatio: number; // 0.50 to 0.78
  pipCorner: PipCorner;
  pipScale: number; // 0.18 to 0.38
}

export interface NameplateSettings {
  showAll: boolean;
  theme: NameplateTheme;
  accentColor: string;
  accentSide: AccentSide;
  anchor: NameplateAnchor;
  placement: NameplatePlacement;
  rtl: boolean;
  showName: boolean;
  showRole: boolean;
  showRoleTagBadge: boolean;
  // Option 01 (Live + Location) & Option 02 (Source Name + Secondary Info) unified global style
  displayMode: NameplateDisplayMode; // 'both' | 'badge-only' | 'identity-only' | 'voice-statement'
  infoLayout: NameplateInfoLayout; // 'inline' (same row) | 'stacked' (next row), always flush attached
  cornerRadius: number; // 0..16 px
  livePulse: boolean;
  liveBgColor: string; // default '#dc2626'
  liveTextColor: string; // default '#ffffff'
  locationBgColor: string; // default '#ffffff'
  locationTextColor: string; // default '#090d14'
  nameBgColor: string; // default '#ffffff'
  nameTextColor: string; // default '#090d14'
  infoBgColor: string; // default '#090d14'
  infoTextColor: string; // default '#ffffff'
  scalePct: number; // 75..135 (%) base size multiplier at 1920x1080
  autoScale: boolean;
  margin: number; // px inset from safe edge (0..64)
  animation: NameplateAnimation;
  animDurationMs: number; // 200..900ms
  autoOutSeconds: number; // 0 = stay visible, 3..30 = auto-hide on PGM after N seconds
  // Channel graphics & bugs (separate logical group)
  showTitle: boolean;
  programTitle: string;
  titleCorner: PipCorner;
  showLiveBug: boolean;
  liveBugText: string;
  liveBugPulse: boolean;
  showChannelBug: boolean;
  channelBugText: string;
  bugCorner: PipCorner;
  bugOpacity: number; // 40..100 (%)
  showClock: boolean;
  clockFormat: ClockFormat;
  clockCorner: PipCorner;
  showTicker: boolean;
  tickerLabel: string;
  tickerText: string;
  tickerSpeed: TickerSpeed;
  tickerBgColor: string;
}

export interface NameplateStyleOnly {
  theme: NameplateTheme;
  accentColor: string;
  anchor: NameplateAnchor;
  placement: NameplatePlacement;
  showRoleTagBadge: boolean;
  displayMode: NameplateDisplayMode;
  infoLayout: NameplateInfoLayout;
  cornerRadius: number;
  livePulse: boolean;
  liveBgColor: string;
  liveTextColor: string;
  locationBgColor: string;
  locationTextColor: string;
  nameBgColor: string;
  nameTextColor: string;
  infoBgColor: string;
  infoTextColor: string;
  scalePct: number;
  autoScale: boolean;
  animation: NameplateAnimation;
  animDurationMs: number;
}

export interface NameplatePreset {
  id: string;
  name: string;
  settings: Partial<NameplateStyleOnly>;
  builtIn?: boolean;
}

export interface SceneSnapshot {
  layout: LayoutMode;
  offlineBehavior: OfflineBehavior;
  heroSlotId: number | null;
  hostModeEnabled?: boolean;
  hostSlotId?: number | null;
  hostSlotIds?: number[];
  maxHosts?: number;
  voiceOver?: boolean;
  voiceOverDuckLevel?: number; // 0..80 (%) volume multiplier for video when host is speaking
  customLayoutId?: string | null;
  activeCustomLayout?: CustomLayoutTemplate | null;
  manualOrder?: boolean; // true = exact slot array order on stage; false = smart role grouping
  slots: SlotConfig[];
  geometry: GeometrySettings;
  nameplate: NameplateSettings;
}

export interface ScenePreset {
  id: string;
  name: string;
  description: string;
  snapshot: SceneSnapshot;
  locked?: boolean;
  hostAware?: boolean;
}

export interface VoiceStatementPreset {
  id: string;
  name: string;
  role: string;
  audioOnlySource: string;
  displayMode?: NameplateDisplayMode;
  autoOutSeconds?: number;
  builtIn?: boolean;
}

export interface RundownItem {
  id: string;
  title: string;
  presetId?: string | null;
  snapshot: SceneSnapshot;
  note?: string;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface ComputedSlotLayout {
  slotId: number;
  px: Rect;
  norm: Rect; // 0..1 normalized for CasparCG MIXER FILL
  visible: boolean;
  state: 'live' | 'hold' | 'hidden';
  isHero: boolean;
  isPip: boolean;
  zIndex: number;
  audioVolume: number; // 0..1.5 linear gain applied to CasparCG MIXER VOLUME
  zoneFitMode?: FitMode;
  zoneBorderless?: boolean;
}

export type CompositionRule =
  | 'standard'
  | 'graphics-protected'
  | 'host-overlay'
  | 'video-overlay'
  | 'guest-split';

export interface ComputedStageLayout {
  stageWidth: number;
  stageHeight: number;
  safeArea: Rect;
  workArea: Rect;
  slots: Record<number, ComputedSlotLayout>;
  orderedActiveIds: number[];
  compositionRule?: CompositionRule;
  overlapBlocked?: boolean;
  overflowSlotIds?: number[];
  collapsedZoneCount?: number;
  graphicsFallbackProtected?: boolean;
}

export interface OutputSettings {
  casparChannel: number;
  baseLayer: number;
  overlayLayer: number;
  fps: 50 | 60 | 25 | 30;
  transitionFrames: number;
  audioFadeFrames: number;
  easing: 'EASEOUTCUBIC' | 'EASEINOUTQUAD' | 'EASEOUTQUAD' | 'LINEAR';
  outputNdiName: string;
  ndiAlphaMode?: 'off' | 'straight' | 'fill-key';
  embedAudio?: boolean;
  voiceDuckEnabled?: boolean;
  voiceDuckLevel?: number; // 0.1..0.9 multiplier for background audio during voice-statement
  backupCasparHost?: string;
  bridgeUrl: string;
  bridgeToken?: string;
}

export interface AutoHeroSettings {
  enabled: boolean;
  locked: boolean; // Director manual override lock (pauses automatic switching)
  threshold: number; // 15..90 (%) audio level to qualify as speaking
  holdSeconds: number; // 1..8s sustained speaking before promoting to Hero
  cooldownSeconds: number; // 1..10s minimum delay between automatic switches
  autoTake: boolean; // false = stage in PVW only, true = push live on PGM
}

