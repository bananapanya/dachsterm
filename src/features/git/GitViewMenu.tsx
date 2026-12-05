import { tr } from '../../lib/i18n';
import { useState } from 'react';
import {
  ContextMenu,
  anchorBelow,
  type MenuItem,
  type MenuPoint,
} from '../../components/ContextMenu';
import { call, errorText } from '../../lib/ipc';
import { revealItem } from '../../lib/revealItem';
import type { Source } from '../../lib/source';
import { repoFilePath, type GitGroup, type GitRow, type GitViewRepo } from './gitViewModel';
import { rowExists, rowOpenItems, type RowOpeners } from './gitRowMenu';
import { groupItems, rowItems, type FileActions, type GitActionItem } from './gitWriteMenu';
import { networkCommands, type GitDialogRequest } from './gitWrite';
import { pushRemote, refItems, rowManageItems, undoCommitItem, type RefMenu } from './gitManage';
import { requestFileHistory } from '../../lib/fileHistoryRequest';
import { fileHistoryItem } from './fileHistory';
import { conflictRowItems, integrateRefItems, markResolved } from './gitIntegrate';
import type { DiffBase } from './gitDiff';
import type { GitWrite } from './useGitWrite';
import { remotesItem, syncItem } from './gitRemote';
import type { GitRemote } from './useGitRemote';

type Open = { at: MenuPoint; label: string; items: MenuItem[] };

const point = (at: MenuPoint | HTMLElement): MenuPoint =>
  at instanceof HTMLElement ? anchorBelow(at) : at;

/** The `⋯` menu, the commit button's menu and the right-click menus of files and groups. */
export function useGitViewMenu({
  repo,
  groups,
  tree,
  setTree,
  refresh,
  review,
  configure,
  notice,
  write,
  remote,
  ask,
  source,
  openers,
}: {
  repo: GitViewRepo | null;
  groups: GitGroup[];
  tree: boolean;
  setTree: (tree: boolean) => void;
  refresh: () => void;
  /** Absent where the tab cannot open a change review. Without a base it reviews the working tree. */
  review?: (base?: DiffBase) => void;
  /** Opens this repository's own `git config`. Absent outside a repository. */
  configure?: () => void;
  notice: (text: string) => void;
  write: GitWrite;
  /** Push that publishes a branch without an upstream, and sync (GV.7). */
  remote: GitRemote;
  ask: (request: GitDialogRequest) => void;
  source: Source | null | undefined;
  openers: RowOpeners;
}) {
  const [open, setOpen] = useState<Open | null>(null);
  const files: FileActions = {
    busy: write.busy,
    stage: (paths) => void write.apply({ kind: 'stage', paths }),
    unstage: (paths) => void write.apply({ kind: 'unstage', paths }),
    discard: (target) => ask({ kind: 'discard', target }),
    markResolved: (path) => void markResolved(write.run, ask, path),
  };
  const repoItems = (current: GitViewRepo): MenuItem[] => {
    const type = (command: string) => () => void write.runInTerminal(command);
    const disabled = write.busy;
    const staged = groups.some((group) => group.id === 'staged');
    return [
      { label: 'fetch', separated: true, run: type(networkCommands.fetch) },
      { label: 'pull', run: type(networkCommands.pull) },
      { label: 'push', run: remote.push },
      syncItem(current, remote.sync),
      {
        label: tr('git.gitViewMenu.forcePushSafe'),
        danger: true,
        disabled: !current.branch,
        run: () => ask({ kind: 'forcePush' }),
      },
      remotesItem(ask),
      {
        label: tr('git.gitViewMenu.switchBranch'),
        separated: true,
        disabled,
        run: () => ask({ kind: 'checkout' }),
      },
      {
        label: tr('git.gitViewMenu.newBranch'),
        disabled,
        run: () => ask({ kind: 'branchCreate' }),
      },
      {
        label: tr('git.gitViewMenu.tag'),
        disabled: disabled || !current.oid,
        run: () => ask({ kind: 'tag' }),
      },
      {
        label: tr('git.gitViewMenu.stashPush'),
        separated: true,
        disabled: disabled || !current.oid,
        run: () => ask({ kind: 'stash' }),
      },
      {
        label: tr('git.gitViewMenu.stashPop'),
        disabled,
        run: () => void write.apply({ kind: 'stashPop' }),
      },
      {
        label: tr('git.gitViewMenu.stageAll'),
        separated: true,
        disabled: disabled || !current.entries.length,
        run: () => files.stage(null),
      },
      {
        label: tr('git.gitViewMenu.unstageAll'),
        disabled: disabled || !staged,
        run: () => files.unstage(null),
      },
    ];
  };
  const more = (anchor: HTMLElement) =>
    setOpen({
      at: anchorBelow(anchor),
      label: tr('git.gitViewMenu.viewMoreGitDetails'),
      items: [
        { label: tr('git.gitViewMenu.refresh'), run: refresh },
        ...(repo ? repoItems(repo) : []),
        ...(review
          ? [{ label: tr('git.gitViewMenu.reviewChanges'), run: () => review(), separated: true }]
          : []),
        {
          label: tree ? tr('git.gitViewMenu.viewList') : tr('git.gitViewMenu.groupByFolder'),
          run: () => setTree(!tree),
          separated: true,
        },
        ...(configure
          ? [{ label: tr('git.gitViewMenu.gitSettingsForThisRepository'), run: configure }]
          : []),
      ],
    });
  const commitMore = (anchor: HTMLElement) =>
    setOpen({
      at: anchorBelow(anchor),
      label: tr('git.gitViewMenu.viewCommit'),
      items: [
        {
          label: tr('git.gitViewMenu.editPreviousCommitAmend'),
          disabled: !repo?.oid,
          run: () => {
            const message = write.draft;
            void write.apply({ kind: 'commit', message, amend: true }).then((done) => {
              if (done) write.setDraft('');
            });
          },
        },
        undoCommitItem(repo, write.busy, ask),
      ],
    });
  const row = (file: GitRow, at: MenuPoint | HTMLElement) => {
    if (!repo) return;
    const path = repoFilePath(repo.root, file.path);
    const exists = rowExists(file);
    setOpen({
      at: point(at),
      label: tr('git.gitViewMenu.workspace', { path: file.path }),
      items: [
        ...rowOpenItems(file, path, openers),
        // An untracked file has no history yet.
        fileHistoryItem(
          () => source && requestFileHistory({ source, folder: repo.root, path: file.path }),
          !source || !file.readable || file.group === 'untracked',
        ),
        ...rowItems(file, files).map((item, index) =>
          index ? item : { ...item, separated: true },
        ),
        ...conflictRowItems(file, { busy: write.busy, ask, progress: repo.progress }),
        ...rowManageItems(file, {
          busy: write.busy,
          hasCommit: !!repo.oid,
          ask,
          apply: (action) => void write.apply(action),
        }),
        {
          label: tr('git.gitViewMenu.copyPath'),
          separated: true,
          disabled: !file.readable,
          run: () =>
            void call('clipboard_write_text', { text: path }).catch((e) => notice(errorText(e))),
        },
        {
          label: tr('git.gitViewMenu.openInExternalEditor'),
          disabled: !exists,
          run: () => openers.external(path),
        },
        ...(source?.kind === 'local'
          ? [revealItem(source, exists ? path : undefined, notice)]
          : []),
      ],
    });
  };
  const group = (target: GitGroup, at: MenuPoint | HTMLElement) => {
    const items = groupItems(target, files);
    if (items.length)
      setOpen({
        at: point(at),
        label: tr('git.gitViewMenu.workspace2', { label: target.label }),
        items,
      });
  };
  /** The buttons a row shows on hover, the last one nearest its letter: open, undo, stage. */
  const rowButtons = (file: GitRow): GitActionItem[] => {
    const open: GitActionItem[] =
      repo && rowExists(file)
        ? [
            {
              label: tr('git.gitViewMenu.openFile'),
              icon: 'file',
              run: () => openers.file(repoFilePath(repo.root, file.path)),
            },
          ]
        : [];
    return [...open, ...rowItems(file, files).reverse()];
  };
  const groupButtons = (target: GitGroup) => groupItems(target, files).reverse();
  const show = (at: MenuPoint | HTMLElement, label: string, items: MenuItem[]) =>
    setOpen({ at: point(at), label, items });
  const ref: RefMenu = (target, at, before) => {
    const items = refItems(target, {
      busy: write.busy,
      ask,
      type: (command) => void write.runInTerminal(command),
      remote: repo ? pushRemote(repo) : 'origin',
      compare: review && ((ref) => review({ kind: 'refs', left: 'HEAD', right: ref })),
      integrate: (target) => integrateRefItems(target, { busy: write.busy, ask, repo }),
    });
    show(
      at,
      tr('git.gitManage.refMenu', { name: target.name }),
      items.map((item) => ({
        ...item,
        run: () => {
          before?.();
          item.run();
        },
      })),
    );
  };
  const menu = open && (
    <ContextMenu at={open.at} items={open.items} label={open.label} close={() => setOpen(null)} />
  );
  return { more, commitMore, row, group, rowButtons, groupButtons, ref, show, menu };
}
