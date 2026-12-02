import { tr } from '../../lib/i18n';
import { useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from '../../components/Icon';
import { call, errorText, userAtHost, UserError } from '../../lib/ipc';
import { checkedBody, previewParts } from './commandItems';
import { needsPasteConfirmation } from './preferences';
import type { TerminalSession } from './session';
import { localTargetOf } from './sessionKind';
import { expand, variables, type Snippet } from './snippets';

const ready = (s: TerminalSession) => {
  const state = s.snapshot();
  return state.status === 'connected' && !state.authPrompt && !state.replaying;
};
const address = (s: TerminalSession) =>
  localTargetOf(s)?.name ?? `${userAtHost(s.profile)}:${s.profile.port}`;

/** One terminal the snippet can go to: a check box that follows the connection's state. */
function Target({
  session,
  selected,
  toggle,
}: {
  session: TerminalSession;
  selected: boolean;
  toggle: () => void;
}) {
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const usable = state.status === 'connected' && !state.authPrompt && !state.replaying;
  return (
    <label className="cmd-target" title={address(session)}>
      <input type="checkbox" checked={selected} disabled={!usable} onChange={toggle} />
      <span className={`cmd-target-dot ${usable ? 'live' : ''}`} aria-hidden="true" />
      <span className="cmd-target-name">{session.profile.name}</span>
      {!usable && (
        <small>
          {state.authPrompt
            ? tr('terminal.snippetRun.waitingForAuthentication')
            : tr('terminal.snippetRun.connectionFailed')}
        </small>
      )}
    </label>
  );
}

/**
 * A saved snippet ready to send: values for its variables, the exact text that will be sent, and
 * the terminals it goes to are all on screen before either send button is pressed. Values are never
 * saved. Sending goes to the chosen terminals once each, outside any broadcast group.
 */
export function SnippetRun({
  snippet,
  sessions,
  active,
  edit,
  duplicate,
  remove,
}: {
  snippet: Snippet;
  sessions: TerminalSession[];
  active?: string;
  edit: () => void;
  duplicate: () => void;
  remove: () => void;
}) {
  // Terminals whose input the snippet command accepts: SSH, Telnet, serial and local, not pods.
  const candidates = sessions.filter((s) => ['ssh', 'telnet', 'serial', 'local'].includes(s.kind));
  const [values, setValues] = useState<Record<string, string>>({});
  const [selected, setSelected] = useState<string[]>(() =>
    candidates.some((s) => s.tabId === active) ? [active!] : [],
  );
  const [confirmed, setConfirmed] = useState(false);
  const [message, setMessage] = useState<{ text: string; error: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const sending = useRef(false);
  const names = variables(snippet.body);
  const parts = previewParts(snippet.body, values);
  const complete = names.every((name) => values[name]);
  const multiline = complete && needsPasteConfirmation(expand(snippet.body, values));
  const targets = candidates.filter((s) => selected.includes(s.tabId));

  function body() {
    const text = checkedBody(expand(snippet.body, values));
    if (needsPasteConfirmation(text) && !confirmed)
      throw new UserError(tr('terminal.snippetRun.containsMultipleLinesOrControl'));
    return text;
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(checkedBody(expand(snippet.body, values)));
      setMessage({ text: tr('terminal.snippetRun.copiedToClipboard'), error: false });
    } catch (e) {
      setMessage({
        text:
          e instanceof UserError ? e.message : tr('terminal.snippetRun.failedToCopyToClipboard'),
        error: true,
      });
    }
  }
  async function send(execute: boolean) {
    if (sending.current) return;
    let text: string;
    try {
      text = body();
      if (!targets.length || targets.length > 32)
        throw new UserError(tr('terminal.snippetRun.select1To32Terminals'));
      if (!targets.every(ready))
        throw new UserError(tr('terminal.snippetRun.connectionOrAuthenticationStatusHas'));
    } catch (e) {
      setMessage({ text: errorText(e), error: true });
      return;
    }
    const sent = targets.map((s) => ({
      id: s.connectionId,
      name: s.profile.name,
      bracketed: s.terminal.modes.bracketedPasteMode,
    }));
    sending.current = true;
    setBusy(true);
    setMessage(null);
    try {
      const results = await call<{ id: string; error: string | null }[]>('snippet_send', {
        targets: sent.map(({ id, bracketed }) => ({ id, bracketed })),
        body: text,
        execute,
      });
      const failed = results.filter((r) => r.error);
      setMessage({
        error: failed.length > 0,
        text: failed.length
          ? failed.map((r) => `${sent.find((t) => t.id === r.id)?.name}: ${r.error}`).join('\n')
          : tr('terminal.snippetRun.terminalsSentCheckTheResults', {
              value1: results.length,
              value2: execute
                ? tr('terminal.snippetRun.executed')
                : tr('terminal.snippetRun.inserted'),
            }),
      });
      setValues({});
      setConfirmed(false);
    } catch {
      setMessage({
        error: true,
        text: tr('terminal.snippetRun.couldNotVerifyTheTransmission'),
      });
    } finally {
      sending.current = false;
      setBusy(false);
    }
  }

  return (
    <div className="cmd-detail">
      <header className="cmd-detail-head">
        <div>
          <h3>{snippet.name}</h3>
          {snippet.description && <p>{snippet.description}</p>}
          {(snippet.group || snippet.tags) && (
            <div className="cmd-chips">
              {snippet.group && <span className="cmd-chip">{snippet.group}</span>}
              {snippet.tags
                .split(/\s+/)
                .filter(Boolean)
                .map((tag) => (
                  <span key={tag} className="cmd-chip tag">
                    #{tag}
                  </span>
                ))}
            </div>
          )}
        </div>
        <div className="cmd-detail-tools">
          <button
            aria-label={tr('terminal.snippetRun.editSnippet')}
            title={tr('terminal.snippetRun.edit')}
            onClick={edit}
          >
            <Icon name="edit" size={15} />
          </button>
          <button
            aria-label={tr('terminal.snippetRun.snippetCopy')}
            title={tr('tree.duplicate')}
            onClick={duplicate}
          >
            <Icon name="copy" size={15} />
          </button>
          <button
            aria-label={tr('terminal.snippetRun.deleteSnippet')}
            title={tr('common.delete')}
            onClick={remove}
          >
            <Icon name="trash" size={15} />
          </button>
        </div>
      </header>

      {names.length > 0 && (
        <section className="cmd-block" aria-label={tr('terminal.snippetRun.valueInput')}>
          <h4>
            {tr('terminal.snippetRun.valueInput2')}
            <small>{tr('terminal.snippetRun.notSaved')}</small>
          </h4>
          <div className="cmd-vars">
            {names.map((name) => (
              <label key={name}>
                <span>{name}</span>
                <input
                  autoComplete="off"
                  spellCheck={false}
                  value={values[name] ?? ''}
                  onChange={(e) => setValues({ ...values, [name]: e.target.value })}
                />
              </label>
            ))}
          </div>
        </section>
      )}

      <section className="cmd-block" aria-label={tr('terminal.snippetRun.sendCommand')}>
        <h4>{tr('terminal.snippetRun.sendCommand')}</h4>
        <pre className="cmd-code" data-testid="snippet-preview">
          {parts.map((part, i) =>
            part.variable ? (
              <mark key={i} className={part.filled ? 'filled' : ''}>
                {part.text}
              </mark>
            ) : (
              part.text
            ),
          )}
        </pre>
        {names.length > 0 && (
          <p className="cmd-hint">{tr('terminal.snippetRun.theValueWillBeInserted')}</p>
        )}
      </section>

      <section className="cmd-block" aria-label={tr('terminal.snippetRun.sendTerminal')}>
        <h4>{tr('terminal.snippetRun.sendTerminal')}</h4>
        {candidates.length ? (
          <div className="cmd-targets">
            {candidates.map((s) => (
              <Target
                key={s.tabId}
                session={s}
                selected={selected.includes(s.tabId)}
                toggle={() =>
                  setSelected((old) =>
                    old.includes(s.tabId) ? old.filter((id) => id !== s.tabId) : [...old, s.tabId],
                  )
                }
              />
            ))}
          </div>
        ) : (
          <p className="cmd-hint">{tr('terminal.snippetRun.openSshLocalOrWsl')}</p>
        )}
      </section>

      {multiline && (
        <label className="checkbox cmd-confirm">
          <input
            type="checkbox"
            checked={confirmed}
            onChange={(e) => setConfirmed(e.target.checked)}
          />
          {tr('terminal.snippetRun.confirmedThatCommandsSpanningMultiple')}
        </label>
      )}

      <footer className="cmd-actions">
        <p
          role="status"
          className={`cmd-message ${message?.error ? 'error' : ''}`}
          aria-live="polite"
        >
          {message?.text}
        </p>
        <button disabled={busy} onClick={() => void copy()}>
          {tr('common.copy')}
        </button>
        <button
          disabled={busy || !targets.length}
          title={tr('terminal.snippetRun.insertAtCursorPositionDo')}
          onClick={() => void send(false)}
        >
          {tr('terminal.snippetRun.enterOnly')}
        </button>
        <button
          className="primary"
          disabled={busy || !targets.length}
          title={tr('terminal.snippetRun.enterTheValueAndPress')}
          onClick={() => void send(true)}
        >
          {tr('terminal.snippetRun.run')}
        </button>
      </footer>
    </div>
  );
}
