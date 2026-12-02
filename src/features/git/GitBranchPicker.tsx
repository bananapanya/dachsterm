import { tr } from '../../lib/i18n';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Dialog } from '../../components/Dialog';
import { Icon, type IconName } from '../../components/Icon';
import { call, errorText } from '../../lib/ipc';
import type { GitRefs } from './gitDiff';
import type { GitViewRepo } from './gitViewModel';
import {
  branchChoices,
  branchPicks,
  trackCommand,
  type BranchPick,
  type GitDialogRequest,
} from './gitWrite';
import type { GitWrite } from './useGitWrite';

const headings = {
  get local() {
    return tr('tree.local');
  },
  get remote() {
    return tr('git.gitBranchPicker.remote');
  },
};
const icons: Record<BranchPick['kind'], IconName> = {
  create: 'plus',
  local: 'branch',
  remote: 'cloud',
};
const hint = (pick: BranchPick) =>
  pick.kind === 'remote' ? tr('git.gitBranchPicker.createBranchInTerminal') : '';

/** Switching branches as a quick pick: type to narrow, arrows to move, Enter to go. */
export function GitBranchPicker({
  repo,
  close,
  write,
  ask,
}: {
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
  ask: (request: GitDialogRequest) => void;
}) {
  const [refs, setRefs] = useState<GitRefs | null>(null);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState('');
  const [active, setActive] = useState(0);
  const list = useRef<HTMLUListElement>(null);
  const id = useId();
  const { source } = write;
  useEffect(() => {
    let live = true;
    void call<GitRefs>('git_refs', { source, folder: repo.root })
      .then((value) => {
        if (live) setRefs(value);
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
    // Asked once for the picker: `source` is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo.root]);
  const choices = useMemo(() => branchChoices(refs?.refs ?? [], repo.branch), [refs, repo.branch]);
  const picks = useMemo(() => branchPicks(choices, filter), [choices, filter]);
  const at = Math.min(active, picks.length - 1);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at, picks]);

  const choose = (pick: BranchPick) => {
    if (pick.kind === 'create') {
      ask({ kind: 'branchCreate', name: filter.trim() });
      return;
    }
    close();
    if (pick.kind === 'local') {
      void write.apply({ kind: 'checkout', branch: pick.name });
      return;
    }
    const command = trackCommand(pick.name);
    if (command) void write.runInTerminal(command);
    else write.note(tr('git.gitBranchPicker.theBranchNameCannotBe'));
  };
  const onKey = (event: KeyboardEvent) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (picks.length)
        setActive((at + (event.key === 'ArrowDown' ? 1 : -1) + picks.length) % picks.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const pick = picks[at];
      if (pick) choose(pick);
    }
  };
  const optionId = (index: number) => `${id}-${index}`;
  return (
    <Dialog
      title={tr('git.gitBranchPicker.switchBranch')}
      description={
        repo.branch ? tr('git.gitBranchPicker.currentBranch', { branch: repo.branch }) : undefined
      }
      size="small"
      className="git-branch-picker"
      close={close}
    >
      {error && <p role="alert">{error}</p>}
      <input
        role="combobox"
        aria-label={tr('git.gitBranchPicker.findBranch')}
        aria-expanded
        aria-controls={`${id}-list`}
        aria-activedescendant={picks[at] ? optionId(at) : undefined}
        placeholder={tr('git.gitBranchPicker.findBranchOrEnterNew')}
        spellCheck={false}
        value={filter}
        onChange={(event) => {
          const typed = event.target.value;
          setFilter(typed);
          // Enter goes to the branch that was being looked for, once there is one to go to.
          setActive(typed.trim() && branchPicks(choices, typed).length > 1 ? 1 : 0);
        }}
        onKeyDown={onKey}
      />
      {!refs && !error && (
        <p className="git-branch-picker-note">{tr('git.gitBranchPicker.loading')}</p>
      )}
      <ul
        id={`${id}-list`}
        ref={list}
        role="listbox"
        aria-label={tr('git.gitBranchPicker.branch')}
        className="git-branch-picker-list"
      >
        {picks.map((pick, index) => {
          const previous = picks[index - 1];
          const heading =
            pick.kind !== 'create' && previous?.kind !== pick.kind ? headings[pick.kind] : null;
          return (
            <li key={`${pick.kind}:${pick.name}`} role="presentation">
              {heading && (
                <div className="git-branch-picker-heading" role="presentation">
                  {heading}
                </div>
              )}
              <div
                id={optionId(index)}
                role="option"
                aria-selected={index === at}
                className="git-branch-picker-option"
                onPointerMove={() => setActive(index)}
                onClick={() => choose(pick)}
              >
                <Icon name={icons[pick.kind]} size={14} />
                <span className="git-branch-picker-name">
                  {pick.kind === 'create'
                    ? filter.trim()
                      ? tr('git.gitBranchPicker.createNewBranch', { value1: filter.trim() })
                      : tr('git.gitBranchPicker.createNewBranch2')
                    : pick.name}
                </span>
                {hint(pick) && <small>{hint(pick)}</small>}
              </div>
            </li>
          );
        })}
      </ul>
      {refs && picks.length === 1 && filter.trim() === '' && (
        <p className="git-branch-picker-note">{tr('git.gitBranchPicker.noBranchToSwitchTo')}</p>
      )}
    </Dialog>
  );
}
