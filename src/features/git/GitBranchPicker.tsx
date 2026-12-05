import { tr } from '../../lib/i18n';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
} from 'react';
import { isMenuKey, type MenuPoint } from '../../components/ContextMenu';
import { Dialog } from '../../components/Dialog';
import { Icon, type IconName } from '../../components/Icon';
import { call, errorText } from '../../lib/ipc';
import type { GitRefs } from './gitDiff';
import type { RefMenu, RefTarget, TagList } from './gitManage';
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
  get tag() {
    return tr('git.gitManage.tags');
  },
};
const icons: Record<BranchPick['kind'], IconName> = {
  create: 'plus',
  local: 'branch',
  remote: 'cloud',
  tag: 'tag',
};
const hint = (pick: BranchPick) =>
  pick.kind === 'remote' ? tr('git.gitBranchPicker.createBranchInTerminal') : '';

/** What a row's menu acts on. Creating a branch has none. */
const targetOf = (pick: BranchPick): RefTarget | null =>
  pick.kind === 'local'
    ? { kind: 'branch', name: pick.name, current: false }
    : pick.kind === 'create'
      ? null
      : { kind: pick.kind, name: pick.name };

/**
 * Switching branches as a quick pick: type to narrow, arrows to move, Enter to go. A branch's or
 * tag's own actions are on its right-click menu (GV.5); a tag has nothing else to do here.
 */
export function GitBranchPicker({
  repo,
  close,
  write,
  ask,
  refMenu,
}: {
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
  ask: (request: GitDialogRequest) => void;
  refMenu: RefMenu;
}) {
  const [refs, setRefs] = useState<GitRefs | null>(null);
  const [tags, setTags] = useState<string[]>([]);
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
    // Tags are extra: the picker works without them.
    void call<TagList>('git_tag_list', { source, root: repo.root })
      .then((value) => {
        if (live) setTags(value.tags);
      })
      .catch(() => {});
    return () => {
      live = false;
    };
    // Asked once for the picker: `source` is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [repo.root]);
  const choices = useMemo(() => branchChoices(refs?.refs ?? [], repo.branch), [refs, repo.branch]);
  const picks = useMemo(() => branchPicks(choices, filter, tags), [choices, filter, tags]);
  const at = Math.min(active, picks.length - 1);
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at, picks]);

  const optionId = (index: number) => `${id}-${index}`;
  const menuOf = (pick: BranchPick, at: MenuPoint | HTMLElement) => {
    const target = targetOf(pick);
    if (target) refMenu(target, at, close);
  };
  const choose = (pick: BranchPick, index: number) => {
    if (pick.kind === 'tag') {
      const option = document.getElementById(optionId(index));
      if (option) menuOf(pick, option);
      return;
    }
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
  const onKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (isMenuKey(event)) {
      const pick = picks[at];
      const option = document.getElementById(optionId(at));
      if (pick && option) {
        event.preventDefault();
        menuOf(pick, option);
      }
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (picks.length)
        setActive((at + (event.key === 'ArrowDown' ? 1 : -1) + picks.length) % picks.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const pick = picks[at];
      if (pick) choose(pick, at);
    }
  };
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
                onClick={() => choose(pick, index)}
                onContextMenu={(event: MouseEvent) => {
                  event.preventDefault();
                  setActive(index);
                  menuOf(pick, { x: event.clientX, y: event.clientY });
                }}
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
