import { tr } from '../lib/i18n';

/** The line under the title bar that says what went wrong, until it is closed. */
export function AppError({ message, clear }: { message: string; clear: () => void }) {
  if (!message) return null;
  return (
    <div className="app-error" role="alert">
      {message}
      <button onClick={clear} aria-label={tr('app.app.closeError')}>
        ×
      </button>
    </div>
  );
}
