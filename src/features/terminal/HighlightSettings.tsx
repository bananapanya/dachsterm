import { tr } from '../../lib/i18n';
import { useState, useSyncExternalStore } from 'react';
import { errorText } from '../../lib/ipc';
import { blankRule, highlightColors, maxRules, type HighlightRule } from './highlightRules';
import {
  highlightLoadError,
  highlightRuleStopped,
  saveHighlightRules,
  subscribeHighlightRules,
  useHighlightLibrary,
} from './highlightStore';
import { HighlightRuleForm } from './HighlightRuleForm';
import './highlight.css';

const colorLabel = (rule: HighlightRule) =>
  highlightColors.find((c) => c.value === rule.color)?.label.split(' ')[0];

function summary(rule: HighlightRule) {
  const parts = [
    colorLabel(rule),
    rule.notify && tr('terminal.highlightSettings.alert'),
    rule.send && tr('terminal.highlightSettings.sendInput'),
  ];
  if (rule.scope.kind === 'tags')
    parts.push(tr('terminal.highlightSettings.tag', { value1: rule.scope.tags.join(', ') }));
  if (rule.scope.kind === 'sessions')
    parts.push(tr('terminal.highlightSettings.session', { value1: rule.scope.ids.length }));
  return parts.filter(Boolean).join(' · ');
}

/**
 * Settings → Terminal → Highlights (CG.7). Rules color what matches, can notify, and can type an
 * answer once the user accepted the warning. One tab can turn them off from its header menu.
 */
export function HighlightSettings() {
  const library = useHighlightLibrary();
  const loadError = useSyncExternalStore(subscribeHighlightRules, highlightLoadError);
  const [editing, setEditing] = useState<HighlightRule | null>(null);
  const [message, setMessage] = useState('');
  const store = async (items: HighlightRule[]) => {
    try {
      await saveHighlightRules(items);
      setMessage('');
      return true;
    } catch (e) {
      setMessage(errorText(e));
      return false;
    }
  };
  const put = async (rule: HighlightRule) => {
    const exists = library.items.some((r) => r.id === rule.id);
    const items = exists
      ? library.items.map((r) => (r.id === rule.id ? rule : r))
      : [...library.items, rule];
    await saveHighlightRules(items);
    setEditing(null);
  };
  if (editing)
    return (
      <section
        className="dialog-section"
        aria-label={tr('terminal.highlightSettings.editHighlightRules')}
      >
        <h3>
          {library.items.some((r) => r.id === editing.id)
            ? tr('terminal.highlightSettings.modifyRule')
            : tr('terminal.highlightSettings.newRule')}
        </h3>
        <HighlightRuleForm rule={editing} save={put} cancel={() => setEditing(null)} />
      </section>
    );
  return (
    <section className="dialog-section" aria-label={tr('terminal.highlightSettings.highlight')}>
      <h3>{tr('terminal.highlightSettings.highlight')}</h3>
      <p>{tr('terminal.highlightSettings.highlightMatchingPartsOfThe')}</p>
      {loadError && <p role="alert">{loadError}</p>}
      {library.items.length > 0 && (
        <ul className="highlight-rules">
          {library.items.map((rule) => (
            <li key={rule.id}>
              <input
                type="checkbox"
                className="switch"
                aria-label={tr('terminal.highlightSettings.isInUse', { name: rule.name })}
                checked={rule.enabled}
                onChange={(e) =>
                  void store(
                    library.items.map((r) =>
                      r.id === rule.id ? { ...r, enabled: e.target.checked } : r,
                    ),
                  )
                }
              />
              <span className="highlight-rule-text">
                <strong>{rule.name}</strong>
                <code>{rule.pattern}</code>
                <small>
                  {summary(rule)}
                  {highlightRuleStopped(rule) &&
                    tr('terminal.highlightSettings.theCheckTakesTooLong')}
                </small>
              </span>
              <button type="button" onClick={() => setEditing(rule)}>
                {tr('terminal.highlightSettings.edit')}
              </button>
              <button
                type="button"
                aria-label={tr('terminal.highlightSettings.delete', { name: rule.name })}
                onClick={() => void store(library.items.filter((r) => r.id !== rule.id))}
              >
                {tr('common.delete')}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        disabled={library.items.length >= maxRules}
        onClick={() => setEditing(blankRule())}
      >
        {tr('terminal.highlightSettings.addRule')}
      </button>
      {message && <p role="alert">{message}</p>}
    </section>
  );
}
