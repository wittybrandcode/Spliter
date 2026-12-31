import hostCamImg from '../assets/images/studio_host_cam_1797756152573.jpg';
import guestAnalystImg from '../assets/images/studio_guest_analyst_1797756152077.jpg';
import guestExpertImg from '../assets/images/studio_guest_expert_1797756152591.jpg';
import guestCorrespondentImg from '../assets/images/studio_guest_correspondent_1797756154015.jpg';
import screenFeedImg from '../assets/images/studio_screen_feed_1797756155332.jpg';
import videoReportCityImg from '../assets/images/video_report_city_1797932637905.jpg';
import videoTechLabImg from '../assets/images/video_tech_lab_1797932639981.jpg';
import graphicsWorldMapImg from '../assets/images/graphics_world_map_1797932638217.jpg';
import graphicsChartsDarkImg from '../assets/images/graphics_charts_dark_1797932638768.jpg';
import hostCoAnchorImg from '../assets/images/host_co_anchor_1797932639271.jpg';

import {
  GeometrySettings,
  NameplatePreset,
  NameplateSettings,
  OutputSettings,
  ScenePreset,
  SceneSnapshot,
  SlotConfig,
} from '../types';

export const FEED_LIBRARY = [
  { label: 'مذيع الاستوديو', url: hostCamImg, type: 'camera' as const },
  { label: 'ضيفة محللة', url: guestAnalystImg, type: 'ndi' as const },
  { label: 'ضيف خبير', url: guestExpertImg, type: 'ndi' as const },
  { label: 'مراسل ميداني', url: guestCorrespondentImg, type: 'ndi' as const },
  { label: 'شاشة عرض', url: screenFeedImg, type: 'screen' as const },
  { label: 'مقدمة مشاركة', url: hostCoAnchorImg, type: 'camera' as const },
  { label: 'تقرير المدينة', url: videoReportCityImg, type: 'ndi' as const },
  { label: 'جولة التقنية', url: videoTechLabImg, type: 'ndi' as const },
  { label: 'خريطة المسارات', url: graphicsWorldMapImg, type: 'screen' as const },
  { label: 'مؤشرات الطاقة', url: graphicsChartsDarkImg, type: 'screen' as const },
];

export const DISCOVERED_NDI_MOCK = [
  'STUDIO-HOST.LOCAL (CAM-1)',
  'STUDIO-HOST-2.LOCAL (CAM-2)',
  'VMIX-CALLER-01.LOCAL (NDI-A)',
  'VMIX-CALLER-02.LOCAL (NDI-B)',
  'LIVEU-FIELD-01.LOCAL (SDI-1)',
  'MAC-KEYNOTE.LOCAL (SCREEN)',
  'VTR-CITY.LOCAL (VT-1)',
  'VTR-TECH.LOCAL (VT-2)',
  'GFX-MAP.LOCAL (VIZ-1)',
  'GFX-ENERGY.LOCAL (VIZ-2)',
  'ZOOM-BRIDGE-01.LOCAL (NDI-1)',
  'ZOOM-BRIDGE-02.LOCAL (NDI-2)',
  'STUDIO-CAM-2.LOCAL (WIDE)',
];

export const DEFAULT_SLOTS: SlotConfig[] = [
  {
    id: 1,
    name: 'طارق المنصور',
    role: 'مقدم البرنامج',
    ndiSource: 'STUDIO-HOST.LOCAL (CAM-1)',
    sourceType: 'camera',
    sourceTag: 'host',
    imageUrl: hostCamImg,
    enabled: true,
    showLowerThird: true,
    showLive: true,
    liveText: 'مباشر',
    showLocation: true,
    locationText: 'الاستوديو',
    audioMode: 'afv',
    gain: 100,
    signalStatus: 'online',
  },
  {
    id: 2,
    name: 'د. سلمى العلي',
    role: 'محللة اقتصادية',
    ndiSource: 'VMIX-CALLER-01.LOCAL (NDI-A)',
    sourceType: 'ndi',
    sourceTag: 'guest',
    imageUrl: guestAnalystImg,
    enabled: true,
    showLowerThird: true,
    showLive: true,
    liveText: 'مباشر',
    showLocation: true,
    locationText: 'الرياض',
    audioMode: 'afv',
    gain: 95,
    signalStatus: 'online',
  },
  {
    id: 3,
    name: 'أ. كريم حداد',
    role: 'خبير تقني',
    ndiSource: 'VMIX-CALLER-02.LOCAL (NDI-B)',
    sourceType: 'ndi',
    sourceTag: 'guest',
    imageUrl: guestExpertImg,
    enabled: true,
    showLowerThird: true,
    showLive: true,
    liveText: 'مباشر',
    showLocation: false,
    locationText: 'دبي',
    audioMode: 'afv',
    gain: 100,
    signalStatus: 'online',
  },
  {
    id: 4,
    name: 'ماجد النعيمي',
    role: 'مراسل ميداني',
    ndiSource: 'LIVEU-FIELD-01.LOCAL (SDI-1)',
    sourceType: 'ndi',
    sourceTag: 'guest',
    imageUrl: guestCorrespondentImg,
    enabled: false,
    showLowerThird: true,
    showLive: true,
    liveText: 'مباشر',
    showLocation: true,
    locationText: 'القاهرة',
    audioMode: 'afv',
    gain: 90,
    signalStatus: 'online',
  },
  {
    id: 5,
    name: 'بيانات الأسواق',
    role: 'عرض تقديمي',
    ndiSource: 'MAC-KEYNOTE.LOCAL (SCREEN)',
    sourceType: 'screen',
    sourceTag: 'graphics',
    imageUrl: screenFeedImg,
    enabled: false,
    showLowerThird: false,
    showLive: true,
    liveText: 'مباشر',
    showLocation: false,
    locationText: '',
    audioMode: 'mute',
    fitMode: 'contain',
    gain: 80,
    signalStatus: 'online',
  },
  {
    id: 6,
    name: 'ندى الشريف',
    role: 'مقدمة مشاركة',
    ndiSource: 'STUDIO-HOST-2.LOCAL (CAM-2)',
    sourceType: 'camera',
    sourceTag: 'guest',
    imageUrl: hostCoAnchorImg,
    enabled: false,
    showLowerThird: true,
    showLive: true,
    liveText: 'مباشر',
    showLocation: false,
    locationText: '',
    audioMode: 'afv',
    gain: 100,
    signalStatus: 'online',
  },
  {
    id: 7,
    name: 'تقرير المدينة',
    role: 'لقطات جوية VT',
    ndiSource: 'VTR-CITY.LOCAL (VT-1)',
    sourceType: 'ndi',
    sourceTag: 'video',
    imageUrl: videoReportCityImg,
    enabled: false,
    showLowerThird: false,
    showLive: true,
    liveText: 'مباشر',
    showLocation: false,
    locationText: '',
    audioMode: 'afv',
    gain: 75,
    signalStatus: 'online',
  },
  {
    id: 8,
    name: 'جولة التقنية',
    role: 'تقرير B-Roll',
    ndiSource: 'VTR-TECH.LOCAL (VT-2)',
    sourceType: 'ndi',
    sourceTag: 'video',
    imageUrl: videoTechLabImg,
    enabled: false,
    showLowerThird: false,
    showLive: true,
    liveText: 'مباشر',
    showLocation: false,
    locationText: '',
    audioMode: 'afv',
    gain: 75,
    signalStatus: 'online',
  },
  {
    id: 9,
    name: 'خريطة المسارات',
    role: 'جرافيكس توضيحي',
    ndiSource: 'GFX-MAP.LOCAL (VIZ-1)',
    sourceType: 'screen',
    sourceTag: 'graphics',
    imageUrl: graphicsWorldMapImg,
    enabled: false,
    showLowerThird: false,
    showLive: true,
    liveText: 'مباشر',
    showLocation: false,
    locationText: '',
    audioMode: 'mute',
    fitMode: 'contain',
    gain: 80,
    signalStatus: 'online',
  },
  {
    id: 10,
    name: 'مؤشرات الطاقة',
    role: 'رسوم بيانية',
    ndiSource: 'GFX-ENERGY.LOCAL (VIZ-2)',
    sourceType: 'screen',
    sourceTag: 'graphics',
    imageUrl: graphicsChartsDarkImg,
    enabled: false,
    showLowerThird: false,
    showLive: true,
    liveText: 'مباشر',
    showLocation: false,
    locationText: '',
    audioMode: 'mute',
    fitMode: 'contain',
    gain: 80,
    signalStatus: 'online',
  },
];

export const DEFAULT_GEOMETRY: GeometrySettings = {
  stageWidth: 1920,
  stageHeight: 1080,
  safeZone: 'broadcast-90',
  safeMarginX: 96,
  safeMarginY: 54,
  tickerHeight: 200,
  tickerBottomOffset: 54,
  outerMargin: 16,
  windowGap: 18,
  borderRadius: 14,
  borderWidth: 2,
  borderColor: '#2c3340',
  backgroundColor: '#090c11',
  transparentBg: false,
  fitMode: 'cover',
  heroSide: 'right',
  heroRatio: 0.64,
  pipCorner: 'bottom-left',
  pipScale: 0.28,
};

export const DEFAULT_NAMEPLATE: NameplateSettings = {
  showAll: true,
  theme: 'news',
  accentColor: '#dc2626',
  accentSide: 'right',
  anchor: 'bottom-right',
  placement: 'per-slot',
  rtl: true,
  showName: true,
  showRole: true,
  showRoleTagBadge: false,
  displayMode: 'both',
  infoLayout: 'stacked',
  cornerRadius: 0,
  livePulse: true,
  liveBgColor: '#dc2626',
  liveTextColor: '#ffffff',
  locationBgColor: '#ffffff',
  locationTextColor: '#090d14',
  nameBgColor: '#ffffff',
  nameTextColor: '#090d14',
  infoBgColor: '#090d14',
  infoTextColor: '#ffffff',
  scalePct: 100,
  autoScale: true,
  margin: 26,
  animation: 'slide',
  animDurationMs: 400,
  autoOutSeconds: 0,
  showTitle: false,
  programTitle: 'نشرة التحليل المسائية',
  titleCorner: 'top-right',
  showLiveBug: false,
  liveBugText: 'مباشر',
  liveBugPulse: false,
  showChannelBug: false,
  channelBugText: 'NDI BOX',
  bugCorner: 'top-left',
  bugOpacity: 92,
  showClock: false,
  clockFormat: '24h',
  clockCorner: 'top-right',
  showTicker: false,
  tickerLabel: 'عاجل',
  tickerText: 'متابعة مباشرة لأبرز التطورات الاقتصادية والتقنية في المنطقة مع نخبة من المحللين والخبراء',
  tickerSpeed: 'normal',
  tickerBgColor: '#0b0f18',
};

export const DEFAULT_NAMEPLATE_PRESETS: NameplatePreset[] = [
  {
    id: 'lt-news-red',
    name: 'إخباري كلاسيكي',
    builtIn: true,
    settings: {
      theme: 'news',
      accentColor: '#dc2626',
      anchor: 'bottom-right',
      placement: 'per-slot',
      infoLayout: 'stacked',
      cornerRadius: 0,
      liveBgColor: '#dc2626',
      liveTextColor: '#ffffff',
      locationBgColor: '#ffffff',
      locationTextColor: '#090d14',
      nameBgColor: '#ffffff',
      nameTextColor: '#090d14',
      infoBgColor: '#090d14',
      infoTextColor: '#ffffff',
      animation: 'wipe',
      animDurationMs: 420,
      scalePct: 100,
    },
  },
  {
    id: 'lt-news-inline',
    name: 'إخباري سطر واحد',
    builtIn: true,
    settings: {
      theme: 'news',
      accentColor: '#dc2626',
      anchor: 'bottom-right',
      placement: 'per-slot',
      infoLayout: 'inline',
      cornerRadius: 0,
      liveBgColor: '#dc2626',
      liveTextColor: '#ffffff',
      locationBgColor: '#ffffff',
      locationTextColor: '#090d14',
      nameBgColor: '#ffffff',
      nameTextColor: '#090d14',
      infoBgColor: '#090d14',
      infoTextColor: '#ffffff',
      animation: 'slide',
      animDurationMs: 380,
      scalePct: 100,
    },
  },
  {
    id: 'lt-dark-blue',
    name: 'تحليل داكن',
    builtIn: true,
    settings: {
      theme: 'dark',
      accentColor: '#2563eb',
      anchor: 'bottom-right',
      placement: 'per-slot',
      infoLayout: 'stacked',
      cornerRadius: 0,
      liveBgColor: '#dc2626',
      liveTextColor: '#ffffff',
      locationBgColor: '#f8fafc',
      locationTextColor: '#0f172a',
      nameBgColor: '#0f172a',
      nameTextColor: '#f8fafc',
      infoBgColor: '#2563eb',
      infoTextColor: '#ffffff',
      animation: 'slide',
      animDurationMs: 400,
      scalePct: 100,
    },
  },
  {
    id: 'lt-glass-cyan',
    name: 'زجاجي حديث',
    builtIn: true,
    settings: {
      theme: 'glass',
      accentColor: '#38bdf8',
      anchor: 'bottom-right',
      placement: 'per-slot',
      infoLayout: 'stacked',
      cornerRadius: 8,
      liveBgColor: '#dc2626',
      liveTextColor: '#ffffff',
      locationBgColor: '#f1f5f9',
      locationTextColor: '#0f172a',
      nameBgColor: '#0f172a',
      nameTextColor: '#ffffff',
      infoBgColor: '#0284c7',
      infoTextColor: '#ffffff',
      animation: 'fade',
      animDurationMs: 360,
      scalePct: 98,
    },
  },
  {
    id: 'lt-ribbon-breaking',
    name: 'شريط عريض',
    builtIn: true,
    settings: {
      theme: 'ribbon',
      accentColor: '#dc2626',
      placement: 'per-slot',
      infoLayout: 'inline',
      cornerRadius: 0,
      liveBgColor: '#dc2626',
      liveTextColor: '#ffffff',
      locationBgColor: '#ffffff',
      locationTextColor: '#090d14',
      nameBgColor: '#090d14',
      nameTextColor: '#ffffff',
      infoBgColor: '#dc2626',
      infoTextColor: '#ffffff',
      animation: 'rise',
      animDurationMs: 380,
      scalePct: 100,
    },
  },
];

export const DEFAULT_SCENE: SceneSnapshot = {
  layout: 'hero-side',
  offlineBehavior: 'hold',
  heroSlotId: 1,
  voiceOver: false,
  voiceOverDuckLevel: 20,
  manualOrder: false,
  slots: DEFAULT_SLOTS,
  geometry: DEFAULT_GEOMETRY,
  nameplate: DEFAULT_NAMEPLATE,
};

export const DEFAULT_OUTPUT_SETTINGS: OutputSettings = {
  casparChannel: 1,
  baseLayer: 10,
  overlayLayer: 30,
  fps: 50,
  transitionFrames: 18,
  audioFadeFrames: 6,
  easing: 'EASEOUTCUBIC',
  outputNdiName: 'NDI-BOX-PGM (MAIN)',
  ndiAlphaMode: 'off',
  embedAudio: true,
  bridgeUrl: 'ws://localhost:8080',
};

function cloneSnapshot(s: SceneSnapshot): SceneSnapshot {
  return typeof structuredClone === 'function'
    ? structuredClone(s)
    : (JSON.parse(JSON.stringify(s)) as SceneSnapshot);
}

export function buildDefaultPresets(base: SceneSnapshot): ScenePreset[] {
  const intro = cloneSnapshot(base);
  intro.layout = 'auto-grid';
  intro.heroSlotId = 1;
  intro.slots = intro.slots.map((s) => ({ ...s, enabled: s.id === 1 }));

  const duo = cloneSnapshot(base);
  duo.layout = 'auto-grid';
  duo.heroSlotId = null;
  duo.slots = duo.slots.map((s) => ({ ...s, enabled: s.id === 1 || s.id === 2 }));

  const heroPanel = cloneSnapshot(base);
  heroPanel.layout = 'hero-side';
  heroPanel.heroSlotId = 1;
  heroPanel.slots = heroPanel.slots.map((s) => ({ ...s, enabled: s.id <= 3 }));

  const fourUp = cloneSnapshot(base);
  fourUp.layout = 'auto-grid';
  fourUp.heroSlotId = null;
  fourUp.slots = fourUp.slots.map((s) => ({ ...s, enabled: s.id <= 4 }));

  const hostGraphics = cloneSnapshot(base);
  hostGraphics.layout = 'hero-side';
  hostGraphics.heroSlotId = 5;
  hostGraphics.slots = hostGraphics.slots.map((s) => ({
    ...s,
    enabled: s.id === 5 || s.id === 1,
  }));

  const guestsGraphics = cloneSnapshot(base);
  guestsGraphics.layout = 'hero-side';
  guestsGraphics.heroSlotId = 5;
  guestsGraphics.slots = guestsGraphics.slots.map((s) => ({
    ...s,
    enabled: s.id === 5 || s.id === 2 || s.id === 3,
  }));

  const hostVideoVo = cloneSnapshot(base);
  hostVideoVo.layout = 'pip-corner';
  hostVideoVo.heroSlotId = 7;
  hostVideoVo.voiceOver = true;
  hostVideoVo.voiceOverDuckLevel = 20;
  hostVideoVo.slots = hostVideoVo.slots.map((s) => ({
    ...s,
    enabled: s.id === 1 || s.id === 7,
  }));

  return [
    { id: 'preset-intro', name: 'افتتاحية · مذيع', description: 'كاميرا المذيع كاملة', hostAware: true, snapshot: intro },
    { id: 'preset-duo', name: 'حوار ثنائي', description: 'مقدم + ضيف متوازنان', hostAware: true, snapshot: duo },
    { id: 'preset-hero3', name: 'رئيسي + ضيفين', description: 'مقدم رئيسي + ضيفين', hostAware: true, snapshot: heroPanel },
    { id: 'preset-4up', name: 'طاولة رباعية', description: 'شبكة متوازنة 2×2', hostAware: true, snapshot: fourUp },
    { id: 'preset-screen', name: 'مقدم + جرافيكس', description: 'جرافيكس محمي + مقدم', hostAware: true, snapshot: hostGraphics },
    { id: 'preset-guests-gfx', name: 'ضيوف + بيانات', description: 'جرافيكس محمي + ضيفين', hostAware: true, snapshot: guestsGraphics },
    { id: 'preset-video-vo', name: 'مقدم + فيديو', description: 'تقرير فيديو + تعليق صوتي', hostAware: true, snapshot: hostVideoVo },
  ];
}
