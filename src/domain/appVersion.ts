import packageJson from '../../package.json';

export const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

export function normalizeVersion(raw: string): string {
  const cleaned = raw.trim().replace(/^v/i, '');
  if (!SEMVER_PATTERN.test(cleaned)) {
    throw new Error(`Invalid SemVer version string: "${raw}"`);
  }
  return cleaned;
}

export function formatVersionTag(version: string): string {
  return `v${normalizeVersion(version)}`;
}

export const APP_VERSION = normalizeVersion(packageJson.version);
export const APP_VERSION_TAG = formatVersionTag(APP_VERSION);

export const APP_GITHUB_OWNER = 'wittybrandcode';
export const APP_GITHUB_REPO = 'SPLITER';
export const APP_GITHUB_URL = `https://github.com/${APP_GITHUB_OWNER}/${APP_GITHUB_REPO}`;
export const APP_RELEASES_URL = `${APP_GITHUB_URL}/releases`;

export interface AppReleaseInfo {
  readonly brandEn: string;
  readonly brandAr: string;
  readonly identifier: string;
  readonly exeBinaryName: string;
  readonly version: string;
  readonly releaseTag: string;
  readonly githubSlug: string;
  readonly sloganAr: string;
  readonly sloganEn: string;
}

export const APP_RELEASE_INFO: AppReleaseInfo = {
  brandEn: 'SPLITER',
  brandAr: 'سبليتر',
  identifier: 'app.spliter.broadcast',
  exeBinaryName: 'spliter-studio',
  version: APP_VERSION,
  releaseTag: APP_VERSION_TAG,
  githubSlug: `${APP_GITHUB_OWNER}/${APP_GITHUB_REPO}`,
  sloganAr: 'استوديو إخراج البث وتوزيع الشاشات وبطاقات الأسماء مع CasparCG ومخارج NDI المتعددة',
  sloganEn: 'Broadcast stage layout, lower-thirds, CasparCG control & multi-port NDI studio',
};
