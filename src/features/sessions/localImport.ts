import { tr } from '../../lib/i18n';
import { currentTranslation } from '../../lib/i18n';
import type { Group, Profile } from '../../lib/ipc';
import type { ImportSource } from '../../lib/settingsRequest';
import { needsUsername } from './protocol';

/** A session source `config_detect` found on this PC (I.2). */
export type Found = {
  source: ImportSource;
  /** A file path or the registry key, to recognise it by. */
  place: string;
  count: number;
  /** Entries left out: other session kinds or settings the import does not take. */
  skipped: number;
  /** The SSH config has `Include` lines, picked on the preview. */
  include: boolean;
  problem: string | null;
};

/** Something to bring in: sessions, or Include files that may hold some. */
export const importable = (f: Found) => !f.problem && (f.count > 0 || f.include);

/**
 * Worth opening. A source whose entries were all left out still opens: its preview is the only
 * place that says why, and a list that only shows "0개" reads as a file that could not be read.
 */
export const previewable = (f: Found) => importable(f) || (!f.problem && f.skipped > 0);

/** Kept in a file, so a copy somewhere else can be picked in its place. PuTTY's is the registry. */
export const inFile = (source: ImportSource) => source !== 'putty';

/** "PuTTY 세션 12개". With Include files, the count is the main file's only. */
export function foundText(f: Found, t = currentTranslation()): string {
  const names = { putty: 'PuTTY', openssh: 'OpenSSH config', bookmarks: t('tree.bookmarks') };
  if (f.problem) return t('tree.unreadable', { name: names[f.source] });
  const keys = {
    putty: 'tree.puttyCount',
    openssh: 'tree.opensshCount',
    bookmarks: 'tree.bookmarksCount',
  } as const;
  let source = t(keys[f.source], { count: f.count });
  if (f.include) source = t('tree.include', { source });
  return f.skipped ? t('tree.skipped', { source, count: f.skipped }) : source;
}

/** Already saved: the same place and account, whatever the session is called. */
export function alreadySaved(p: Profile, saved: Profile[]): boolean {
  return saved.some(
    (s) =>
      (s.protocol ?? 'ssh') === (p.protocol ?? 'ssh') &&
      s.host.toLowerCase() === p.host.toLowerCase() &&
      s.port === p.port &&
      s.username === p.username,
  );
}

/**
 * Puts a whole import under one new top-level group named after the program it came from. The
 * program's own folders stay below it as they were.
 */
export function placeUnder<T extends { profiles: Profile[]; groups: Group[] }>(
  bundle: T,
  name: string,
  id: string = crypto.randomUUID(),
): T {
  if (!bundle.profiles.length) return bundle;
  return {
    ...bundle,
    groups: [
      { id, name, parentId: null, sortOrder: 0 },
      ...bundle.groups.map((g) => (g.parentId ? g : { ...g, parentId: id })),
    ],
    profiles: bundle.profiles.map((p) => (p.groupId ? p : { ...p, groupId: id })),
  };
}

const listed = (profiles: Profile[]) =>
  profiles
    .slice(0, 3)
    .map((p) => p.name)
    .join(', ') +
  (profiles.length > 3 ? tr('sessions.localImport.external', { value1: profiles.length - 3 }) : '');

/**
 * Why the ticked sessions cannot be added yet, shown above the button; empty when they can. A
 * disabled button alone does not say which rows are in the way.
 */
export function addBlocker(profiles: Profile[], templates: number, commands: Profile[]): string {
  if (!profiles.length && !templates) return tr('sessions.localImport.selectTheSessionToAdd');
  const nameless = profiles.filter((p) => needsUsername(p) && !p.username.trim());
  if (nameless.length)
    return tr('sessions.localImport.thereAreSessionsWithEmpty', {
      value1: nameless.length,
      value2: listed(nameless),
    });
  if (commands.length)
    return tr('sessions.localImport.sessionsRunningCommandsRequireApproval', {
      value1: listed(commands),
    });
  return '';
}

const dismissedKey = 'dachsterm.importOffer.dismissed';

/** The connection list stops offering found sessions once the user said so. */
export function offerDismissed(): boolean {
  try {
    return localStorage.getItem(dismissedKey) === '1';
  } catch {
    // Without storage the offer shows again next time, which is harmless.
    return false;
  }
}
export function dismissOffer() {
  try {
    localStorage.setItem(dismissedKey, '1');
  } catch {
    // Without storage the offer is hidden only until the app restarts.
  }
}
