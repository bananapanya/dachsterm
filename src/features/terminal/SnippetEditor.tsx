import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import { variables, type Snippet } from './snippets';

/**
 * Adds or changes one snippet. Saving asks the user to confirm the text holds no credentials,
 * since snippets are stored in plain text and can be exported.
 */
export function SnippetEditor({
  initial,
  isNew,
  groups,
  busy,
  save,
  cancel,
}: {
  initial: Snippet;
  isNew: boolean;
  /** Groups already in use, offered while typing. */
  groups: string[];
  busy: boolean;
  save: (snippet: Snippet) => void;
  cancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [noSecrets, setNoSecrets] = useState(false);
  const change = (key: keyof Snippet, value: string) => {
    setDraft({ ...draft, [key]: value });
    setNoSecrets(false);
  };
  const names = variables(draft.body);
  return (
    <form
      className="cmd-detail cmd-editor"
      aria-label={
        isNew ? tr('terminal.snippetEditor.newSnippet') : tr('terminal.snippetEditor.editSnippet')
      }
      onSubmit={(e) => {
        e.preventDefault();
        save({ ...draft, name: draft.name.trim(), group: draft.group.trim() });
      }}
    >
      <header className="cmd-detail-head">
        <h3>
          {isNew
            ? tr('terminal.snippetEditor.newSnippet')
            : tr('terminal.snippetEditor.editSnippet')}
        </h3>
      </header>
      <div className="cmd-editor-row">
        <label>
          {tr('common.name')}
          <input
            required
            autoFocus
            maxLength={200}
            value={draft.name}
            onChange={(e) => change('name', e.target.value)}
          />
        </label>
        <label>
          {tr('terminal.snippetEditor.group')}
          <input
            list="snippet-groups"
            maxLength={200}
            value={draft.group}
            onChange={(e) => change('group', e.target.value)}
          />
          <datalist id="snippet-groups">
            {groups.map((g) => (
              <option key={g} value={g} />
            ))}
          </datalist>
        </label>
      </div>
      <label>
        {tr('terminal.snippetEditor.command')}
        <textarea
          aria-label={tr('terminal.snippetEditor.commandBody')}
          required
          rows={4}
          maxLength={16384}
          spellCheck={false}
          value={draft.body}
          onChange={(e) => change('body', e.target.value)}
        />
        <small className="cmd-hint">
          {richText('terminal.snippetEditor.whenExecutingSpecifyPartsTo', {
            value1: tr('terminal.snippetEditor.value'),
            value2:
              names.length > 0 && tr('terminal.snippetEditor.now', { value1: names.join(', ') }),
          })}
        </small>
      </label>
      <div className="cmd-editor-row">
        <label>
          {tr('terminal.snippetEditor.tag')}
          <input
            placeholder={tr('terminal.snippetEditor.separatedBySpaces')}
            maxLength={200}
            value={draft.tags}
            onChange={(e) => change('tags', e.target.value)}
          />
        </label>
        <label>
          {tr('terminal.snippetEditor.description')}
          <input
            maxLength={1000}
            value={draft.description}
            onChange={(e) => change('description', e.target.value)}
          />
        </label>
      </div>
      <label className="checkbox cmd-confirm">
        <input
          type="checkbox"
          required
          checked={noSecrets}
          onChange={(e) => setNoSecrets(e.target.checked)}
        />
        {tr('terminal.snippetEditor.doesNotContainAuthenticationInformation')}
      </label>
      <footer className="cmd-actions">
        <span className="cmd-message" />
        <button type="button" disabled={busy} onClick={cancel}>
          {tr('common.cancel')}
        </button>
        <button className="primary" disabled={busy || !noSecrets}>
          {tr('common.save')}
        </button>
      </footer>
    </form>
  );
}
