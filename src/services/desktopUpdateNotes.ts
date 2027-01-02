import type { StudioLocale } from '../domain/welcomeScreenModel.ts';

export interface CuratedReleaseNoteEntry {
  version: string;
  ar: string[];
  en: string[];
}

export const APP_RELEASE_NOTES: CuratedReleaseNoteEntry[] = [
  {
    version: '1.2.0',
    ar: [
      'تضمين node.exe مستقل داخل مثبّت ويندوز SPLITER.exe للتشغيل المباشر بدون أي متطلبات مسبقة',
      'معالج إعداد CasparCG لأول تشغيل مع اختبار اتصال مباشر وتحميل ملف casparcg.config بنقرة واحدة',
      'تفعيل استقبال OSC تلقائياً عند تشغيل الجسر المدمج وعرض نوع بيئة التشغيل داخل الإعدادات',
      'دليل تشغيل فوري عربي لويندوز يوضح المنافذ وخطوات الإعداد الأولى',
    ],
    en: [
      'Bundled standalone node.exe inside the Windows installer for zero-prerequisite startup',
      'First-Run CasparCG Setup Wizard with live /health test and one-click casparcg.config download',
      'Automatic OSC telemetry defaults in the managed bridge plus runtime status indicator',
      'Concise Windows quickstart guide covering firewall ports and multi-NDI setup',
    ],
  },
  {
    version: '1.1.0',
    ar: [
      'إزالة متطلبات توقيع ويندوز لإطلاق نسخة سطح مكتب شخصية (.exe) مباشرة من GitHub Releases',
      'مركز بث Proxy مرئي معزول (MJPEG + /proxy WebSocket) مع اكتشاف تجمّد الإطار',
      'مراقب Watchdog تلقائي للجسر داخل Tauri v2 مع إعادة تشغيل متدرجة (Backoff)',
      'محوّل أخبار MOS TCP آمن ومراجعة بشرية داخل قائمة الفقرات مع عامل NDI Tally مرافق',
      'اختبار أداء واستعادة حي: زمن استجابة TAKE (p99=25ms) واستعادة CasparCG خلال ~1 ثانية',
    ],
    en: [
      'Direct unsigned Windows desktop (.exe) release pipeline via GitHub Actions',
      'Isolated Proxy Video Hub (MJPEG + /proxy WebSocket) with stale-frame detection',
      'Tauri v2 managed bridge crash Watchdog with bounded exponential backoff',
      'Zero-dependency XXE-safe MOS TCP newsroom adapter with in-deck review and NDI Tally worker',
      'Verified live soak benchmark: p99 TAKE latency 25ms and ~1s CasparCG state reconciliation',
    ],
  },
  {
    version: '1.0.0',
    ar: [
      'واجهة ترحيبية متحركة مع ملخص الجلسة والانتقال المباشر لأدوات الاستوديو',
      'نظام تحديثات ذاتية آمن من GitHub Releases مع التحقق من SHA-256 وتوقيع الملف',
      'توافق كامل مع CasparCG ومخارج NDI المتعددة مع تخطيط الطبقات والصوت المستقل',
      'قوالب التصريح الصوتي السريعة ومؤقت الإخفاء التلقائي لكل مصدر على الهواء',
    ],
    en: [
      'Animated welcome experience with session summary and direct studio launchers',
      'Verified in-app self-update via GitHub Releases with SHA-256 and PE integrity checks',
      'Full CasparCG and multi-port NDI bridge parity including audio-only source layers',
      'Voice statement presets and per-slot on-air auto-out timers',
    ],
  },
];

const BOILERPLATE_PATTERNS = [
  /windows installer/i,
  /\bnsis\b/i,
  /x64-setup\.exe/i,
  /direct self-update/i,
  /currentUser/i,
  /sha-?256sums/i,
  /checksums?\.txt/i,
  /download and run/i,
  /no admin(istrator)? (prompt|required)/i,
  /مثبت ويندوز/i,
  /تحميل الملف وتشغيله/i,
  /بدون صلاحيات مسؤول/i,
  /أداة التحديث المباشر/i,
];

const ARABIC_CHAR_RE = /[\u0600-\u06FF]/;
const LATIN_CHAR_RE = /[A-Za-z]/;

function stripMarkdown(line: string): string {
  return line
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^#+\s*/, '')
    .replace(/^[-*•]\s+/, '')
    .replace(/^\d+\.\s+/, '')
    .trim();
}

function isVersionHeading(line: string, version?: string): boolean {
  const normalized = line.trim().toLowerCase();
  if (/^v?\d+\.\d+\.\d+(?:-[0-9a-z.-]+)?$/.test(normalized)) return true;
  if (/^(what'?s new|release notes|highlights|ما الجديد|ملاحظات الإصدار|التغييرات):?$/i.test(normalized)) {
    return true;
  }
  if (version) {
    const cleanVer = version.replace(/^v/i, '').toLowerCase();
    if (normalized === `spliter v${cleanVer}` || normalized === `release v${cleanVer}`) {
      return true;
    }
  }
  return false;
}

function isBoilerplateLine(line: string): boolean {
  return BOILERPLATE_PATTERNS.some((pattern) => pattern.test(line));
}

function matchesLocale(line: string, locale: StudioLocale): boolean {
  const hasArabic = ARABIC_CHAR_RE.test(line);
  const hasLatin = LATIN_CHAR_RE.test(line);
  if (locale === 'ar') return hasArabic;
  return hasLatin && !hasArabic;
}

export function extractUpdateHighlights(options: {
  notes?: string | null;
  version?: string;
  locale: StudioLocale;
  maxItems?: number;
}): string[] {
  const { notes, version, locale, maxItems = 5 } = options;
  const cleanedVersion = version?.replace(/^v/i, '');

  const rawLines = (notes ?? '')
    .split(/\r?\n/)
    .map(stripMarkdown)
    .filter((line) => line.length >= 6)
    .filter((line) => !isVersionHeading(line, cleanedVersion))
    .filter((line) => !isBoilerplateLine(line));

  const localeMatched = rawLines.filter((line) => matchesLocale(line, locale));
  const selected = localeMatched.length > 0 ? localeMatched : rawLines;

  if (selected.length > 0) {
    return selected.slice(0, maxItems);
  }

  if (cleanedVersion) {
    const curated = APP_RELEASE_NOTES.find((entry) => entry.version === cleanedVersion);
    if (curated) {
      return (locale === 'ar' ? curated.ar : curated.en).slice(0, maxItems);
    }
  }

  return [
    locale === 'ar'
      ? 'تحسينات في الأداء والاستقرار العام للاستوديو.'
      : 'General stability and broadcast performance improvements.',
  ];
}

export function formatUpdatePubDate(
  pubDate: string | null | undefined,
  locale: StudioLocale,
): string | null {
  if (!pubDate) return null;
  const parsed = new Date(pubDate);
  if (Number.isNaN(parsed.getTime())) return null;
  try {
    return new Intl.DateTimeFormat(locale === 'ar' ? 'ar-u-nu-latn' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    }).format(parsed);
  } catch {
    return parsed.toISOString().slice(0, 10);
  }
}

export function formatDownloadSize(bytes: number | null | undefined): string | null {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) return null;
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  }
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}
