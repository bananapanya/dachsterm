import { Icon } from '../components/Icon';
import { tr } from '../lib/i18n';
import { shortcutOf, titleOf, type ActionId } from './actionCatalog';
import './commandCenter.css';

/** The title bar's search field: a button that opens the palette right where it sits. */
export function CommandCenter({ run }: { run: (id: ActionId) => void }) {
  const label = titleOf('app.palette');
  const keys = shortcutOf('app.palette');
  return (
    <button
      className="command-center"
      aria-label={label}
      aria-haspopup="dialog"
      title={`${label} · ${keys}`}
      // The keyboard stays where it was, so closing the palette gives it back to the terminal.
      onMouseDown={(event) => event.preventDefault()}
      onClick={() => run('app.palette')}
    >
      <Icon name="search" size={14} />
      <span>{tr('app.commandPalette.placeholder')}</span>
      <kbd>{keys}</kbd>
    </button>
  );
}
