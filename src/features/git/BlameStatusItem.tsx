import { tr } from '../../lib/i18n';
import { useBlameStatus } from './gitBlameStore';
import './gitBlame.css';

/** The focused file tab's line author in the status bar, while line authors are on (GV.3). */
export function BlameStatusItem({ id }: { id: string }) {
  const status = useBlameStatus(id);
  if (!status) return null;
  const { open } = status;
  return open ? (
    <button
      type="button"
      className="status-tag status-blame"
      title={status.title}
      aria-label={tr('git.blame.statusLabel', { text: status.text })}
      onClick={(event) => open(event.currentTarget.getBoundingClientRect())}
    >
      {status.text}
    </button>
  ) : (
    <span
      className="status-tag status-blame"
      title={status.title}
      aria-label={tr('git.blame.statusLabel', { text: status.text })}
    >
      {status.text}
    </span>
  );
}
