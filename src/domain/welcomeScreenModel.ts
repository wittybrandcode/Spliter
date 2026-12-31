export type StudioLocale = 'ar' | 'en';

export interface WelcomeSessionSummary {
  layoutName: string;
  activeSources: number;
  totalSources: number;
  rundownCues: number;
  outputResolution: string;
  fps: number;
  casparChannel: number;
  ndiBridgeConfigured: boolean;
}

const WELCOME_PREF_KEY = 'spliter.welcome.showOnStartup';
const WELCOME_LOCALE_KEY = 'spliter.ui.locale';

export function readShowWelcomeOnStartup(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    const raw = window.localStorage.getItem(WELCOME_PREF_KEY);
    if (raw === null) return true;
    return raw !== 'false';
  } catch {
    return true;
  }
}

export function writeShowWelcomeOnStartup(show: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WELCOME_PREF_KEY, show ? 'true' : 'false');
  } catch {
    // Ignore storage quota errors
  }
}

export function readPreferredLocale(): StudioLocale {
  if (typeof window === 'undefined') return 'ar';
  try {
    const raw = window.localStorage.getItem(WELCOME_LOCALE_KEY);
    return raw === 'en' ? 'en' : 'ar';
  } catch {
    return 'ar';
  }
}

export function writePreferredLocale(locale: StudioLocale): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(WELCOME_LOCALE_KEY, locale);
  } catch {
    // Ignore storage quota errors
  }
}

export function shouldAutoBypassWelcome(search: string): boolean {
  const params = new URLSearchParams(search);
  return params.get('autostart') === '1' || params.get('skipWelcome') === '1';
}
