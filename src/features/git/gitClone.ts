import { requestAddressGo } from '../../lib/addressRequest';
import { call } from '../../lib/ipc';
import type { Source } from '../../lib/source';
import { commandMarksOf } from '../terminal/commandMarks';
import type { TerminalSession } from '../terminal/session';
import { gitPath } from './gitStatus';
import type { GitViewResult } from './gitViewModel';

/**
 * A `git clone` typed in a tab, waiting to end so the file view can go to the new folder (GV.7).
 *
 * When it ended: a shell that reports its prompts (OSC 133) draws the next prompt when the command
 * is done, so that is the moment. Otherwise nothing says so, and the Git view's next listing of
 * its folder (a refresh, or the tab shown again) is when it looks, once.
 * Whether it worked: the target is a repository of its own then. A failed or stopped clone
 * removes the folder it made, so the file view stays where it is.
 */
type Pending = {
  target: string;
  source: Source;
  connection: string;
  /** The Git view's listing when the line was typed, for the fallback to wait for a newer one. */
  seen: unknown;
  /** The shell reports its prompts, so the next one is the end. */
  prompts: boolean;
  stop: () => void;
};

const pending = new WeakMap<TerminalSession, Pending>();

/** Whether `target` is now the top of a repository. Anything else leaves the file view alone. */
async function cloned(source: Source, target: string) {
  try {
    const result = await call<GitViewResult>('git_view', { source, folder: target });
    return result.kind === 'repo' && gitPath(result.root) === gitPath(target);
  } catch {
    // The folder is not there or cannot be read: the clone did not make it.
    return false;
  }
}

async function finish(session: TerminalSession) {
  const watch = pending.get(session);
  if (!watch) return;
  pending.delete(session);
  watch.stop();
  if (session.connectionId !== watch.connection) return;
  if (await cloned(watch.source, watch.target)) requestAddressGo(watch.source, watch.target);
}

/** Starts waiting for the clone just typed in `session`. A newer clone replaces an older one. */
export function watchClone(
  session: TerminalSession,
  source: Source,
  target: string,
  seen: unknown,
) {
  pending.get(session)?.stop();
  const marks = commandMarksOf(session.terminal);
  const prompts = !!marks?.reportsPrompts;
  const stop =
    prompts && marks
      ? marks.onPrompt((replaying) => {
          if (!replaying) void finish(session);
        })
      : () => {};
  pending.set(session, {
    target,
    source,
    connection: session.connectionId,
    seen,
    prompts,
    stop,
  });
}

/** The fallback: the Git view listed its folder again since the clone was typed. */
export function listedAgain(session: TerminalSession, listing: unknown) {
  const watch = pending.get(session);
  if (watch && !watch.prompts && listing !== watch.seen) void finish(session);
}
