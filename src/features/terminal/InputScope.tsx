import { richText, tr } from '../../lib/i18n';
import { MIN_TARGETS, sameIds, type InputScope } from './inputScopeModel';
import type { InputScopeController } from './useInputScope';
import './inputScope.css';

const modes: { mode: InputScope['mode']; label: string; title: string }[] = [
  {
    mode: 'off',
    get label() {
      return tr('terminal.inputScope.individual');
    },
    get title() {
      return tr('terminal.inputScope.inputIsOnlyAcceptedIn');
    },
  },
  {
    mode: 'all',
    get label() {
      return tr('terminal.inputScope.all');
    },
    get title() {
      return tr('terminal.inputScope.sendTheSameInputTo');
    },
  },
  {
    mode: 'pick',
    get label() {
      return tr('terminal.inputScope.select');
    },
    get title() {
      return tr('terminal.inputScope.chooseTheWindowToReceive');
    },
  },
];

/** The input scope in the status bar. It appears once two or more terminals are on screen. */
export function InputScopeControl({ input }: { input: InputScopeController }) {
  const { scope, status, candidates, sending, pending, notice } = input;
  const shown = candidates.length >= MIN_TARGETS || sending || scope.mode !== 'off';
  // A group set before this window's state existed (a reload) still shows as one.
  const current =
    scope.mode !== 'off' || !sending
      ? scope.mode
      : sameIds(candidates, status.selected)
        ? 'all'
        : 'pick';
  const picked = scope.mode === 'pick' ? scope.ids.filter((id) => candidates.includes(id)) : [];
  return (
    <div className={`input-scope ${sending ? 'sending' : ''}`}>
      {shown && (
        <div
          className="input-scope-modes"
          role="radiogroup"
          aria-label={tr('terminal.inputScope.inputScope')}
          title={tr('terminal.inputScope.inputScopeCtrlCmdShift')}
        >
          {modes.map(({ mode, label, title }) => (
            <label key={mode} title={title} className={current === mode ? 'checked' : ''}>
              <input
                type="radio"
                name="input-scope"
                value={mode}
                checked={current === mode}
                disabled={pending || (mode !== 'off' && candidates.length < MIN_TARGETS)}
                onChange={() => input.choose(mode)}
              />
              {label}
            </label>
          ))}
        </div>
      )}
      {sending ? (
        <>
          <strong className="input-scope-state" role="status">
            {richText('terminal.inputScope.multipleInputModeWindows', {
              value1: status.selected.length,
            })}
          </strong>
          {current === 'all' && (
            <button disabled={pending} onClick={() => input.choose('pick')}>
              {tr('terminal.inputScope.targetChanged')}
            </button>
          )}
          <button
            disabled={pending}
            onClick={() => input.choose('off')}
            aria-label={tr('terminal.inputScope.stopMultipleInput')}
          >
            {tr('common.stop')}
          </button>
        </>
      ) : (
        scope.mode === 'pick' && (
          <span className="input-scope-state" role="status">
            {richText('terminal.inputScope.itemsSelectedSelectingOrMore', {
              value1: picked.length,
              MIN_TARGETS,
            })}
          </span>
        )
      )}
      {notice && (
        <span className="input-scope-notice" role="status">
          {notice}
        </span>
      )}
    </div>
  );
}

/** A pane's part in the group, at the start of its tab bar. */
export function InputScopeMark({
  input,
  connectionId,
  name,
}: {
  input: InputScopeController;
  /** The pane's connection, or nothing for a pane without a terminal. */
  connectionId?: string;
  name: string;
}) {
  const role = input.roleOf(connectionId);
  if (role === 'pick' && connectionId) {
    const checked = input.scope.mode === 'pick' && input.scope.ids.includes(connectionId);
    return (
      <label className="input-mark pick" data-connection-id={connectionId}>
        <input
          type="checkbox"
          checked={checked}
          disabled={input.pending}
          aria-label={tr('terminal.inputScope.receiveInputFrom', { name })}
          onChange={(e) => input.toggle(connectionId, e.target.checked)}
        />
        {tr('terminal.inputScope.receiveInput')}
      </label>
    );
  }
  if (role === 'outside')
    return (
      <span className="input-mark outside">{tr('terminal.inputScope.notPassedAsInputTarget')}</span>
    );
  return null;
}
