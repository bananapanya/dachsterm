import { tr } from '../../lib/i18n';
import { syncState, type SyncSide, type SyncState } from './gitSync';

function text(state: SyncState) {
  if (state.kind === 'pull')
    return {
      label: tr('git.gitSync.pull'),
      tip: tr('git.gitSync.pullTip', { upstream: state.upstream, behind: state.behind }),
    };
  if (state.kind === 'push')
    return {
      label: tr('git.gitSync.push'),
      tip: tr('git.gitSync.pushTip', { upstream: state.upstream, ahead: state.ahead }),
    };
  return {
    label: tr('git.gitSync.sync'),
    tip: tr('git.gitSync.syncTip', {
      upstream: state.upstream,
      ahead: state.ahead,
      behind: state.behind,
    }),
  };
}

/**
 * The branch's place against its upstream, said as what to do about it: `↓10 Pull`, `↑2 Push`, or
 * `↑2 ↓3 Sync`. Shown only when the two differ.
 */
export function GitSyncButton({
  repo,
  run,
  busy,
}: {
  repo: SyncSide;
  run: (state: SyncState) => void;
  busy: boolean;
}) {
  const state = syncState(repo);
  if (!state) return null;
  const { label, tip } = text(state);
  return (
    <button
      type="button"
      className="git-view-sync"
      data-sync={state.kind}
      aria-label={tip}
      data-tip={tip}
      disabled={busy}
      onClick={() => run(state)}
    >
      <span className="git-view-sync-count">
        {state.kind !== 'pull' && `↑${state.ahead}`}
        {state.kind === 'sync' && ' '}
        {state.kind !== 'push' && `↓${state.behind}`}
      </span>
      {label}
    </button>
  );
}
