import { tr } from '../../lib/i18n';
import type { GitLogEntry } from './gitWrite';

const resultLabel = {
  get done() {
    return tr('git.gitOutput.completed');
  },
  get failed() {
    return tr('git.gitOutput.failed');
  },
  get paused() {
    return tr('git.gitOutput.paused');
  },
  get typed() {
    return tr('git.gitOutput.enterInTerminal');
  },
};

/** The last Git commands of this tab, newest first. Shown only once there is one. */
export function GitOutput({ log }: { log: GitLogEntry[] }) {
  if (!log.length) return null;
  return (
    <details className="git-output">
      <summary>
        {tr('git.gitOutput.output')}
        <small>{log.length}</small>
      </summary>
      <ol aria-label={tr('git.gitOutput.gitCommandExecuted')}>
        {log.map((entry) => (
          <li key={entry.id} data-result={entry.result}>
            <code>{entry.command}</code>
            <small>{resultLabel[entry.result]}</small>
            {entry.detail && <p>{entry.detail}</p>}
          </li>
        ))}
      </ol>
    </details>
  );
}
