import type { Locale } from '../lib/i18n';

/**
 * The app's own pages on the web, shared by Settings → 정보 and the macOS menu bar's app and help
 * menus, so both open the same addresses.
 */
export const repository = 'bananapanya/dachsterm';
const repositoryUrl = `https://github.com/${repository}`;

export const appLinks = {
  website: (locale: Locale) =>
    locale === 'en'
      ? 'https://bananapanya.com/en/apps/dachsterm/'
      : 'https://bananapanya.com/apps/dachsterm/',
  guide: `${repositoryUrl}/blob/main/docs/user-guide.md`,
  github: repositoryUrl,
  issues: `${repositoryUrl}/issues`,
  sponsor: 'https://github.com/sponsors/splatoon-git',
  license: `${repositoryUrl}/blob/main/LICENSE`,
  notices: `${repositoryUrl}/blob/main/licenses/THIRD_PARTY_NOTICES.txt`,
};
