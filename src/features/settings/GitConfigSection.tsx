import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import {
  currentValue,
  entryOf,
  trustsEverything,
  type GitConfigEntry,
  type GitConfigField,
  type GitConfigTarget,
} from './gitConfigModel';
import { useGitConfig } from './useGitConfig';

function FieldControl({
  field,
  entry,
  draft,
  edit,
  disabled,
}: {
  field: GitConfigField;
  entry: GitConfigEntry | undefined;
  draft: string | undefined;
  edit: (value: string) => void;
  disabled: boolean;
}) {
  const label = field.label;
  if (field.kind === 'choice') {
    const value = draft ?? currentValue(entry);
    // A value the app has no name for, such as `pull.rebase=interactive`, must still show.
    const unknown = value && !field.choices.some(([choice]) => choice === value);
    return (
      <select
        aria-label={label}
        value={value}
        disabled={disabled}
        onChange={(e) => edit(e.target.value)}
      >
        <option value="">{tr('settings.gitConfigSection.disabled')}</option>
        {unknown && <option value={value}>{value}</option>}
        {field.choices.map(([choice, text]) => (
          <option key={choice} value={choice}>
            {text}
          </option>
        ))}
      </select>
    );
  }
  if (field.kind === 'text')
    return (
      <input
        aria-label={label}
        value={draft ?? currentValue(entry)}
        placeholder={field.placeholder ?? tr('settings.gitConfigSection.disabled')}
        disabled={disabled}
        onChange={(e) => edit(e.target.value)}
      />
    );
  return (
    <input
      aria-label={label}
      value={draft ?? ''}
      placeholder={
        field.kind === 'list'
          ? tr('settings.gitConfigSection.additionalFolderPaths')
          : tr('settings.gitConfigSection.enterManuallyIfYouWant')
      }
      disabled={disabled}
      onChange={(e) => edit(e.target.value)}
    />
  );
}

/** What is set now, for the settings whose box stays empty. */
function CurrentValues({ field, entry }: { field: GitConfigField; entry?: GitConfigEntry }) {
  if (field.kind !== 'typed' && field.kind !== 'list') return null;
  if (entry?.hidden)
    return (
      <small className="git-config-now">
        {tr('settings.gitConfigSection.settingIsAppliedButMay')}
      </small>
    );
  const values = entry?.values.filter(Boolean) ?? [];
  return (
    <small className="git-config-now">
      {values.length ? values.join(', ') : tr('settings.gitConfigSection.noValueSet')}
    </small>
  );
}

/** The settings of one target, and the confirmation of what will run. */
function GitConfigForm({ target }: { target: GitConfigTarget }) {
  const config = useGitConfig(target);
  const locked = config.busy || config.loading;
  return (
    <>
      <div className="setting-rows">
        {config.fields.map((field) => {
          const entry = entryOf(config.entries, field.key);
          return (
            <div className="setting-row git-config-row" key={field.key}>
              <span>
                {field.label}
                <CurrentValues field={field} entry={entry} />
              </span>
              <FieldControl
                field={field}
                entry={entry}
                draft={config.draft[field.key]}
                disabled={locked}
                edit={(value) => config.edit(field.key, value)}
              />
            </div>
          );
        })}
      </div>
      {config.review ? (
        <div
          className="git-config-review"
          role="group"
          aria-label={tr('settings.gitConfigSection.verifyCommandExecution')}
        >
          <strong>{tr('settings.gitConfigSection.executeThisCommand')}</strong>
          <pre tabIndex={0}>{config.review.commands.join('\n')}</pre>
          {trustsEverything(config.review.changes) && (
            <p role="alert">
              {richText('settings.gitConfigSection.ownsAllRepositoriesOfThis', {
                value1: <code>*</code>,
              })}
            </p>
          )}
          <div className="git-config-actions">
            <button type="button" onClick={config.cancelReview} disabled={config.busy}>
              {tr('common.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              onClick={() => void config.apply()}
              disabled={config.busy}
            >
              {tr('settings.gitConfigSection.run')}
            </button>
          </div>
        </div>
      ) : (
        <div className="git-config-actions">
          <button
            type="button"
            className="primary"
            disabled={locked || !config.changes.length}
            onClick={() => void config.prepare()}
          >
            {config.changes.length
              ? tr('settings.gitConfigSection.reviewChanges', { value1: config.changes.length })
              : tr('settings.gitConfigSection.noChanges')}
          </button>
        </div>
      )}
      {config.message && (
        <p role={config.message.error ? 'alert' : 'status'}>{config.message.text}</p>
      )}
    </>
  );
}

/**
 * Edits one target's `git config`: what is shown is read from that target, only the settings the
 * user changed are written, and the exact commands are confirmed first.
 */
export function GitConfigSection({
  targets,
  initial,
}: {
  targets: GitConfigTarget[];
  initial?: string;
}) {
  const [chosen, setChosen] = useState(initial);
  const target = targets.find((t) => t.id === chosen) ?? targets[0];
  return (
    <section
      className="dialog-section git-config"
      aria-label={tr('settings.gitConfigSection.editGitConfiguration')}
    >
      <h3>{tr('settings.gitConfigSection.editGitConfiguration')}</h3>
      <p>
        {richText('settings.gitConfigSection.readValuesFromSelectedItems', {
          value1: <code>git config</code>,
        })}
      </p>
      <label className="git-config-target">
        <span>{tr('settings.gitConfigSection.target')}</span>
        <select
          aria-label={tr('settings.gitConfigSection.gitConfigurationTarget')}
          value={target?.id ?? ''}
          onChange={(e) => setChosen(e.target.value)}
        >
          {targets.map((t) => (
            <option key={t.id} value={t.id}>
              {t.label}
            </option>
          ))}
        </select>
      </label>
      {target && <GitConfigForm key={target.id} target={target} />}
    </section>
  );
}
