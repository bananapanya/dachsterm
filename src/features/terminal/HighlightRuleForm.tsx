import { tr } from '../../lib/i18n';
import { useEffect, useState, type FormEvent } from 'react';
import { call, desktop, errorText, type Snapshot } from '../../lib/ipc';
import { useTheme } from '../../themes/useTheme';
import {
  highlightColors,
  highlightHex,
  matchesSecretPrompt,
  maxPattern,
  patternError,
  ruleError,
  type HighlightColor,
  type HighlightRule,
} from './highlightRules';
import { trySample } from './highlightSample';

type Choice = { id: string; name: string };

/** The saved sessions a rule can be limited to. Read once, when that scope is chosen. */
function useSessionChoices(wanted: boolean) {
  const [choices, setChoices] = useState<Choice[] | null>(null);
  useEffect(() => {
    if (!wanted || choices || !desktop) return;
    void call<Snapshot>('sessions')
      .then((s) => setChoices(s.profiles.map(({ id, name }) => ({ id, name }))))
      .catch(() => setChoices([]));
  }, [wanted, choices]);
  return choices ?? [];
}

const splitTags = (text: string) =>
  text
    .split(/[,\s]+/)
    .map((tag) => tag.trim())
    .filter(Boolean);

/** One rule's editor. Saving tries the pattern on sample output first, in the matching worker. */
export function HighlightRuleForm({
  rule,
  save,
  cancel,
}: {
  rule: HighlightRule;
  save: (rule: HighlightRule) => Promise<void>;
  cancel: () => void;
}) {
  const theme = useTheme();
  const [draft, setDraft] = useState(rule);
  const [tags, setTags] = useState(rule.scope.kind === 'tags' ? rule.scope.tags.join(', ') : '');
  const [sendText, setSendText] = useState(rule.send?.text ?? '');
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const sessions = useSessionChoices(draft.scope.kind === 'sessions');
  const change = (patch: Partial<HighlightRule>) => setDraft((d) => ({ ...d, ...patch }));
  const secret = matchesSecretPrompt(draft.pattern, draft.ignoreCase);
  const syntax = draft.pattern ? patternError(draft.pattern, draft.ignoreCase) : null;
  const finalRule = (): HighlightRule => ({
    ...draft,
    name: draft.name.trim(),
    scope: draft.scope.kind === 'tags' ? { kind: 'tags', tags: splitTags(tags) } : draft.scope,
    send: draft.send && { ...draft.send, text: sendText },
  });
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const next = finalRule();
    const problem = ruleError(next);
    if (problem) return setMessage(problem);
    setBusy(true);
    try {
      const tried = await trySample(next);
      if (tried === 'slow')
        return setMessage(tr('terminal.highlightRuleForm.thisPatternTakesTooLong'));
      await save(next);
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  };
  const toggleSession = (id: string, on: boolean) => {
    const ids = draft.scope.kind === 'sessions' ? draft.scope.ids : [];
    change({ scope: { kind: 'sessions', ids: on ? [...ids, id] : ids.filter((i) => i !== id) } });
  };
  return (
    <form
      className="highlight-form"
      onSubmit={(e) => void submit(e)}
      aria-label={tr('terminal.highlightRuleForm.highlightRule')}
    >
      <label>
        {tr('common.name')}
        <input
          autoFocus
          maxLength={100}
          value={draft.name}
          onChange={(e) => change({ name: e.target.value })}
        />
      </label>
      <label>
        {tr('terminal.highlightRuleForm.patternRegex')}
        <input
          className="mono"
          spellCheck={false}
          maxLength={maxPattern}
          value={draft.pattern}
          onChange={(e) => change({ pattern: e.target.value })}
        />
        {syntax && <small role="alert">{syntax}</small>}
      </label>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={draft.ignoreCase}
          onChange={(e) => change({ ignoreCase: e.target.checked })}
        />
        {tr('terminal.highlightRuleForm.caseInsensitive')}
      </label>
      <div className="highlight-form-row">
        <label>
          {tr('terminal.highlightRuleForm.color')}
          <select
            value={draft.color ?? ''}
            onChange={(e) => change({ color: (e.target.value || null) as HighlightColor | null })}
          >
            <option value="">{tr('terminal.highlightRuleForm.noHighlight')}</option>
            {highlightColors.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        {draft.color && (
          <span
            className="highlight-swatch"
            aria-hidden="true"
            style={{
              color: highlightHex(theme, draft.color),
              background: theme.terminal.background,
            }}
          >
            {tr('terminal.highlightRuleForm.errorExample')}
          </span>
        )}
      </div>
      <label>
        {tr('terminal.highlightRuleForm.applyToTab')}
        <select
          value={draft.scope.kind}
          onChange={(e) => {
            const kind = e.target.value as HighlightRule['scope']['kind'];
            change({
              scope:
                kind === 'all'
                  ? { kind }
                  : kind === 'tags'
                    ? { kind, tags: splitTags(tags) }
                    : { kind, ids: [] },
            });
          }}
        >
          <option value="all">{tr('terminal.highlightRuleForm.allTerminals')}</option>
          <option value="tags">{tr('terminal.highlightRuleForm.sessionsWithTags')}</option>
          <option value="sessions">{tr('terminal.highlightRuleForm.selectedSessions')}</option>
        </select>
      </label>
      {draft.scope.kind === 'tags' && (
        <label>
          {tr('terminal.highlightRuleForm.tag')}
          <input
            placeholder={tr('terminal.highlightRuleForm.separatedByCommasOrSpaces')}
            value={tags}
            onChange={(e) => setTags(e.target.value)}
          />
        </label>
      )}
      {draft.scope.kind === 'sessions' && (
        <fieldset className="highlight-sessions">
          <legend>{tr('terminal.highlightRuleForm.session')}</legend>
          {sessions.length === 0 && (
            <small>{tr('terminal.highlightRuleForm.noSavedSessionsFound')}</small>
          )}
          {sessions.map((s) => (
            <label key={s.id} className="checkbox">
              <input
                type="checkbox"
                checked={draft.scope.kind === 'sessions' && draft.scope.ids.includes(s.id)}
                onChange={(e) => toggleSession(s.id, e.target.checked)}
              />
              {s.name}
            </label>
          ))}
        </fieldset>
      )}
      <label className="checkbox">
        <input
          type="checkbox"
          checked={draft.notify}
          onChange={(e) => change({ notify: e.target.checked })}
        />
        {tr('terminal.highlightRuleForm.showNotificationOnMatchIf')}
      </label>
      <label className="checkbox">
        <input
          type="checkbox"
          checked={!!draft.send || confirming}
          disabled={secret && !draft.send}
          onChange={(e) => {
            if (!e.target.checked) {
              setConfirming(false);
              change({ send: null });
            } else setConfirming(true);
          }}
        />
        {tr('terminal.highlightRuleForm.sendInputOnMatch')}
      </label>
      {secret && (
        <small className="highlight-note">
          {tr('terminal.highlightRuleForm.inputSendingIsNotAllowed')}
        </small>
      )}
      {confirming && !draft.send && (
        <div className="highlight-warning" role="alert">
          <p>{tr('terminal.highlightRuleForm.ifTheServerOutputMatches')}</p>
          <div className="highlight-actions">
            <button type="button" onClick={() => setConfirming(false)}>
              {tr('common.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => {
                setConfirming(false);
                change({ send: { text: sendText, confirmedAt: Date.now() } });
              }}
            >
              {tr('terminal.highlightRuleForm.understoodAndEnabled')}
            </button>
          </div>
        </div>
      )}
      {draft.send && (
        <label>
          {tr('terminal.highlightRuleForm.inputToSendPressEnter')}
          <textarea
            className="mono"
            rows={2}
            spellCheck={false}
            value={sendText}
            onChange={(e) => setSendText(e.target.value)}
          />
        </label>
      )}
      <footer className="highlight-actions">
        <span className="highlight-message" role="status">
          {message}
        </span>
        <button type="button" disabled={busy} onClick={cancel}>
          {tr('common.cancel')}
        </button>
        <button className="primary" disabled={busy || (confirming && !draft.send)}>
          {tr('common.save')}
        </button>
      </footer>
    </form>
  );
}
