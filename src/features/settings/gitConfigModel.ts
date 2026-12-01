import { onLocaleChange, tr } from '../../lib/i18n';
import type { Source } from '../../lib/source';

/** Where a `git config` command runs and which file it changes (`git_config.rs`). */
export type GitConfigScope = { kind: 'global' } | { kind: 'local'; folder: string };
export type GitConfigTarget = {
  id: string;
  label: string;
  source: Source;
  scope: GitConfigScope;
};

export type GitConfigEntry = { key: string; values: string[]; hidden: boolean };
export type GitConfigChange =
  | { op: 'set'; key: string; value: string; all: boolean }
  | { op: 'unset'; key: string; all: boolean }
  | { op: 'add'; key: string; value: string };

export type GitConfigField =
  | { key: string; label: string; kind: 'text'; placeholder?: string }
  | { key: string; label: string; kind: 'choice'; choices: readonly (readonly [string, string])[] }
  /** Shown as it is and replaced only by a value the user types. */
  | { key: string; label: string; kind: 'typed' }
  /** A list that only grows here. */
  | { key: string; label: string; kind: 'list' };

function buildOnOff() {
  return [
    ['true', tr('settings.gitConfigModel.onTrue')],
    ['false', tr('settings.gitConfigModel.offFalse')],
  ] as const;
}
let onOff = buildOnOff();
onLocaleChange(() => {
  onOff = buildOnOff();
});

/** The same keys as `FIELDS` in `git_config.rs`, which refuses anything else. */
function buildFields(): readonly GitConfigField[] {
  return [
    { key: 'user.name', label: tr('settings.gitConfigModel.nameUserName'), kind: 'text' },
    { key: 'user.email', label: tr('settings.gitConfigModel.emailUserEmail'), kind: 'text' },
    {
      key: 'init.defaultBranch',
      label: tr('settings.gitConfigModel.defaultBranchForNewRepositories'),
      kind: 'text',
      placeholder: tr('settings.gitConfigModel.exampleMain'),
    },
    {
      key: 'pull.rebase',
      label: tr('settings.gitConfigModel.pullStrategyPullRebase'),
      kind: 'choice',
      choices: [
        ['false', tr('settings.gitConfigModel.mergeFalse')],
        ['true', tr('settings.gitConfigModel.rebaseTrue')],
        ['merges', tr('settings.gitConfigModel.preserveMergeCommitsDuringRebase')],
      ],
    },
    {
      key: 'pull.ff',
      label: tr('settings.gitConfigModel.fastForwardPullPullFf'),
      kind: 'choice',
      choices: [
        ['true', tr('settings.gitConfigModel.ifPossibleTrue')],
        ['false', tr('settings.gitConfigModel.alwaysMergeCommitsFalse')],
        ['only', tr('settings.gitConfigModel.fastForwardOnlyOnly')],
      ],
    },
    {
      key: 'fetch.prune',
      label: tr('settings.gitConfigModel.pruneRemoteBranchesOnFetch'),
      kind: 'choice',
      choices: onOff,
    },
    {
      key: 'push.autoSetupRemote',
      label: tr('settings.gitConfigModel.autoConfigureUpstreamOnFirst'),
      kind: 'choice',
      choices: onOff,
    },
    {
      key: 'push.default',
      label: tr('settings.gitConfigModel.pushDestinationPushDefault'),
      kind: 'choice',
      choices: [
        ['simple', 'simple'],
        ['current', 'current'],
        ['upstream', 'upstream'],
        ['matching', 'matching'],
        ['nothing', 'nothing'],
      ],
    },
    {
      key: 'core.autocrlf',
      label: tr('settings.gitConfigModel.lineEndingConversionCoreAutocrlf'),
      kind: 'choice',
      choices: [
        ['true', tr('settings.gitConfigModel.receiveAsCrlfTrue')],
        ['input', tr('settings.gitConfigModel.convertToLfOnlyOn')],
        ['false', tr('settings.gitConfigModel.doNotChangeFalse')],
      ],
    },
    {
      key: 'core.eol',
      label: tr('settings.gitConfigModel.workTreeLineEndingsCore'),
      kind: 'choice',
      choices: [
        ['lf', 'LF'],
        ['crlf', 'CRLF'],
        ['native', tr('settings.gitConfigModel.osDefaultNative')],
      ],
    },
    {
      key: 'core.editor',
      label: tr('settings.gitConfigModel.commitMessageEditorCoreEditor'),
      kind: 'text',
      placeholder: tr('settings.gitConfigModel.exampleVim'),
    },
    {
      key: 'merge.conflictStyle',
      label: tr('settings.gitConfigModel.conflictDisplayStyleMergeConflictstyle'),
      kind: 'choice',
      choices: [
        ['merge', 'merge'],
        ['diff3', 'diff3'],
        ['zdiff3', 'zdiff3'],
      ],
    },
    {
      key: 'rebase.autoStash',
      label: tr('settings.gitConfigModel.autoStashBeforeRebaseRebase'),
      kind: 'choice',
      choices: onOff,
    },
    {
      key: 'rerere.enabled',
      label: tr('settings.gitConfigModel.rememberConflictResolutionsRerereEnabled'),
      kind: 'choice',
      choices: onOff,
    },
    {
      key: 'credential.helper',
      label: tr('settings.gitConfigModel.credentialHelperCredentialHelper'),
      kind: 'typed',
    },
    {
      key: 'safe.directory',
      label: tr('settings.gitConfigModel.trustedDirectorySafeDirectory'),
      kind: 'list',
    },
  ];
}
let fields = buildFields();
onLocaleChange(() => {
  fields = buildFields();
});

/** Git reads `safe.directory` only from system, global and command line settings. */
export const fieldsFor = (scope: GitConfigScope) =>
  scope.kind === 'local' ? fields.filter((field) => field.kind !== 'list') : fields;

export const entryOf = (entries: GitConfigEntry[], key: string) =>
  entries.find((entry) => entry.key === key);

/** The last value of a setting is the one Git uses. */
export const currentValue = (entry: GitConfigEntry | undefined) => entry?.values.at(-1) ?? '';

/** Only what the user changed: an edit back to the same value is no change. */
export function changesOf(
  fieldList: readonly GitConfigField[],
  entries: GitConfigEntry[],
  draft: Record<string, string>,
): GitConfigChange[] {
  const changes: GitConfigChange[] = [];
  for (const field of fieldList) {
    if (!(field.key in draft)) continue;
    const { key } = field;
    const next = draft[key].trim();
    const entry = entryOf(entries, key);
    const all = (entry?.values.length ?? 0) > 1;
    if (field.kind === 'list') {
      if (next && !entry?.values.includes(next)) changes.push({ op: 'add', key, value: next });
    } else if (field.kind === 'typed') {
      if (next && next !== currentValue(entry)) changes.push({ op: 'set', key, value: next, all });
    } else if (next !== currentValue(entry)) {
      if (next) changes.push({ op: 'set', key, value: next, all });
      else if (entry) changes.push({ op: 'unset', key, all });
    }
  }
  return changes;
}

/** `*` makes Git trust every repository on the target, whoever owns it. */
export const trustsEverything = (changes: GitConfigChange[]) =>
  changes.some((c) => c.op === 'add' && c.key === 'safe.directory' && c.value.trim() === '*');
