import { tr } from '../lib/i18n';
import type { Profile } from '../lib/ipc';

const seenKey = 'dachsterm.tmuxCloseNoticeSeen';

/** Closing a tab leaves the server's tmux session running, which is worth saying exactly once. */
export function tmuxCloseNotice(profile: Profile, storage: Storage = localStorage) {
  if (!profile.tmuxSession) return null;
  try {
    if (storage.getItem(seenKey) === '1') return null;
    storage.setItem(seenKey, '1');
  } catch {
    // Without storage the note may repeat, which is better than never saying it.
  }
  return tr('app.tmuxNotice.theTmuxSessionOnThe', { tmuxSession: profile.tmuxSession });
}
