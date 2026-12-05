import { useLocalizedMemo, tr } from '../../lib/i18n';
import { useEffect, useRef, useState } from 'react';
import { useHoverTips } from '../../components/HoverTips';
import { ResizeHandle } from '../../components/ResizeHandle';
import { editExternally } from '../../lib/externalEdit';
import { subscribeGitChanges } from '../../lib/gitChanges';
import { call, errorText } from '../../lib/ipc';
import { requestSettings } from '../../lib/settingsRequest';
import { sameSource } from '../../lib/source';
import type { TerminalSession } from '../terminal/session';
import { sessionSource } from '../terminal/sessionKind';
import { CommitGraph } from './CommitGraph';
import type { CommitFileOrigin } from './commitGraphModel';
import type { DiffBase, DiffFile } from './gitDiff';
import { GitCommitBox } from './GitCommitBox';
import { GitOutput } from './GitOutput';
import { GitProgressLine } from './GitProgressLine';
import { GitStartRepo } from './GitStartRepo';
import { GitStashList } from './GitStashList';
import { GitViewHeader } from './GitViewHeader';
import { GitViewList } from './GitViewList';
import { useGitViewMenu } from './GitViewMenu';
import { GitWorktreeList } from './GitWorktreeList';
import type { WorktreeLinks } from './gitWorktree';
import { GitWriteDialog } from './GitWriteDialogs';
import { networkCommands } from './gitWrite';
import {
  groupEntries,
  repoFilePath,
  stoppedReason,
  type GitRow,
  type GitViewRepo,
  type GitViewResult,
} from './gitViewModel';
import type { GitDialogRequest } from './gitWrite';
import { useGitPanes } from './useGitPanes';
import { useGitRemote } from './useGitRemote';
import { useGitView } from './useGitView';
import { useGitWrite } from './useGitWrite';
import './gitView.css';
import { readSetting, saveSetting } from '../../lib/saveSetting';

const treeKey = 'dachsterm.gitView.tree';
function readTree() {
  return readSetting(treeKey) === 'true';
}
function saveTree(tree: boolean) {
  saveSetting(treeKey, String(tree));
}

function Empty({
  title,
  text,
  action,
  settings,
}: {
  title: string;
  text?: string;
  action?: () => void;
  settings?: boolean;
}) {
  return (
    <div className="file-empty">
      <h3>{title}</h3>
      {text && <p>{text}</p>}
      {settings && (
        <button
          type="button"
          className="link-button"
          onClick={() => requestSettings({ section: 'git' })}
        >
          {tr('git.gitView.settingsGit')}
        </button>
      )}
      {action && (
        <button type="button" onClick={action}>
          {tr('git.gitView.reload')}
        </button>
      )}
    </div>
  );
}

function ResultBody({
  result,
  remote,
  retry,
  notRepo,
  children,
}: {
  result: GitViewResult;
  remote: boolean;
  retry: () => void;
  /** What a folder that is not a repository offers instead (GV.7). */
  notRepo?: React.ReactNode;
  children: React.ReactNode;
}) {
  if (result.kind === 'repo') return children;
  if (result.kind === 'notRepo' && notRepo) return notRepo;
  if (result.kind === 'notRepo')
    return <Empty title={tr('git.gitView.notAGitRepository')} text={result.detail || undefined} />;
  if (result.kind === 'stopped')
    return <Empty title={stoppedReason[result.reason]} action={retry} />;
  return (
    <Empty
      title={result.detail}
      text={
        remote ? tr('git.gitView.installGitOnTheServer') : tr('git.gitView.installGitAndTryAgain')
      }
      settings
      action={retry}
    />
  );
}

/** The sidebar's Git view (GE.7): the selected tab's repository, and what changed in it. */
export function GitView({
  session,
  review,
  openFile,
  openDiff,
  openCommitFile,
  worktrees,
}: {
  session: TerminalSession | undefined;
  /** Opens the change review for this tab, where it can have one: the working tree, or a base. */
  review?: (base?: DiffBase) => void;
  openFile: (path: string, pinned: boolean) => void;
  openDiff: (row: GitRow, root: string, pinned: boolean) => void;
  openCommitFile: (file: DiffFile, origin: CommitFileOrigin, root: string, pinned: boolean) => void;
  /** What a worktree row reaches in the rest of the window (AW.6). */
  worktrees?: WorktreeLinks;
}) {
  const model = useGitView(session);
  const { measure, ...panes } = useGitPanes();
  const tips = useHoverTips();
  const [tree, setTree] = useState(readTree);
  const [notice, setNotice] = useState('');
  const [graphRefresh, setGraphRefresh] = useState(0);
  const ready = model.state === 'ready' ? model : null;
  const repo: GitViewRepo | null = ready?.result?.kind === 'repo' ? ready.result : null;
  const groups = useLocalizedMemo(() => (repo ? groupEntries(repo.entries) : []), [repo]);
  const source = session && sessionSource(session);
  const refresh = () => {
    ready?.refresh();
    setGraphRefresh((n) => n + 1);
  };
  // A file saved from a tab shows up here without waiting for the next prompt.
  const refreshSaved = useRef({ source, refresh });
  useEffect(() => {
    refreshSaved.current = { source, refresh };
  });
  useEffect(
    () =>
      subscribeGitChanges((change) => {
        const { source: mine, refresh: again } = refreshSaved.current;
        if (change.kind === 'saved' && mine && sameSource(change.source, mine)) again();
      }),
    [],
  );
  const [dialog, setDialog] = useState<GitDialogRequest | null>(null);
  const write = useGitWrite({
    session,
    repo,
    refresh,
    notice: setNotice,
    ask: setDialog,
  });
  const remote = useGitRemote({ session, repo, write, ask: setDialog });
  const menu = useGitViewMenu({
    repo,
    groups,
    tree,
    setTree: (next) => {
      setTree(next);
      saveTree(next);
    },
    refresh,
    review,
    configure:
      repo && source
        ? () => requestSettings({ section: 'git', repo: { source, folder: repo.root } })
        : undefined,
    notice: setNotice,
    write,
    remote,
    ask: setDialog,
    source,
    openers: {
      file: (path) => openFile(path, true),
      diff: (row) => repo && openDiff(row, repo.root, true),
      external: (path) => {
        if (source && session)
          editExternally(source, session.profile.id, path).catch((e) => setNotice(errorText(e)));
      },
    },
  });
  const openRow = (row: GitRow, pinned: boolean) => {
    if (!repo || !row.readable) return;
    if (row.group === 'conflict') openFile(repoFilePath(repo.root, row.path), pinned);
    else openDiff(row, repo.root, pinned);
  };
  if (model.state === 'noTab')
    return (
      <div className="git-view">
        <Empty
          title={tr('git.gitView.noTabAvailable')}
          text={tr('git.gitView.showGitStatusOfThis')}
        />
      </div>
    );
  if (model.state === 'unsupported')
    return (
      <div className="git-view">
        <Empty
          title={
            model.ftp
              ? tr('git.gitView.gitCannotBeUsedIn')
              : tr('git.gitView.gitCannotBeUsedInThis')
          }
          text={tr('git.gitView.sshLocalOrWslTabs')}
        />
      </div>
    );
  if (model.state === 'disconnected')
    return (
      <div className="git-view">
        <Empty title={tr('git.gitView.displaysGitStatusAfterConnection')} />
      </div>
    );
  if (model.state === 'noFolder')
    return (
      <div className="git-view">
        <Empty
          title={tr('git.gitView.folderIsNotKnownYet')}
          text={tr('git.gitView.displaysWhenTheTerminalRecognizes')}
        />
      </div>
    );
  // The scheduler also reports "not a repository", which the body already says.
  const error = notice || (!model.result || repo ? model.error : '');
  const stagedCount = groups.find((group) => group.id === 'staged')?.rows.length ?? 0;
  const commit = async () => {
    if (await write.apply({ kind: 'commit', message: write.draft, amend: false }))
      write.setDraft('');
  };
  return (
    <div className="git-view" {...tips.handlers}>
      <GitViewHeader
        repo={repo}
        refresh={refresh}
        more={menu.more}
        switchBranch={() => setDialog({ kind: 'checkout' })}
        branchMenu={(name, at) => menu.ref({ kind: 'branch', name, current: true }, at)}
        busy={write.busy}
      />
      {repo && <GitProgressLine repo={repo} source={source} write={write} ask={setDialog} />}
      {repo && (
        <GitCommitBox
          draft={write.draft}
          setDraft={write.setDraft}
          stagedCount={stagedCount}
          busy={write.busy}
          commit={() => void commit()}
          more={menu.commitMore}
        />
      )}
      {error && (
        <p className="git-view-note git-view-error" role="status">
          {error}
          {write.identityMissing && (
            <button
              type="button"
              className="link-button"
              onClick={() => requestSettings({ section: 'git' })}
            >
              {tr('git.gitView.settingsGit')}
            </button>
          )}
        </p>
      )}
      <div className="git-view-panes" ref={measure}>
        <div className="git-view-body" style={repo ? panes.bodyStyle : undefined}>
          {model.result ? (
            <ResultBody
              result={model.result}
              remote={model.remote}
              retry={model.refresh}
              notRepo={session && <GitStartRepo session={session} view={model} write={write} />}
            >
              {groups.length ? (
                <GitViewList
                  groups={groups}
                  tree={tree}
                  open={openRow}
                  menu={menu.row}
                  groupMenu={menu.group}
                  rowButtons={menu.rowButtons}
                  groupButtons={menu.groupButtons}
                />
              ) : (
                <Empty title={tr('git.gitView.noChanges')} />
              )}
              {repo && source && (
                <GitStashList
                  source={source}
                  root={repo.root}
                  version={`${repo.oid}
${repo.entries.length}
${graphRefresh}`}
                  actions={{ busy: write.busy, ask: setDialog, apply: (a) => void write.apply(a) }}
                  openMenu={menu.show}
                  openFile={(file, origin, pinned) =>
                    openCommitFile(file, origin, repo.root, pinned)
                  }
                />
              )}
              {repo && source && (
                <GitWorktreeList
                  source={source}
                  root={repo.root}
                  version={`${repo.oid}
${repo.entries.length}
${graphRefresh}`}
                  links={worktrees}
                  actions={{
                    busy: write.busy,
                    ask: setDialog,
                    copy: (text) =>
                      void call('clipboard_write_text', { text }).catch((e) =>
                        setNotice(errorText(e)),
                      ),
                  }}
                  openMenu={menu.show}
                />
              )}
              {repo?.truncated && (
                <p className="git-view-note">{tr('git.gitView.manyChangesOnlyTheFirst')}</p>
              )}
            </ResultBody>
          ) : (
            !error && <Empty title={tr('git.gitView.loading')} />
          )}
        </div>
        {repo && session && panes.open && (
          <ResizeHandle
            horizontal
            className="git-view-split"
            label={tr('git.gitView.changeListAndGraphSize')}
            value={panes.height}
            min={panes.min}
            max={panes.max}
            onChange={panes.setHeight}
            onReset={panes.reset}
          />
        )}
        {repo && session && (
          <CommitGraph
            key={`${session.connectionId}\n${repo.root}`}
            session={session}
            folder={repo.root}
            version={`${repo.oid}\n${repo.upstream}\n${repo.ahead}\n${repo.behind}\n${graphRefresh}`}
            notice={setNotice}
            open={panes.open}
            setOpen={panes.setOpen}
            actions={{
              fetch: () => void write.runInTerminal(networkCommands.fetch),
              pull: () => void write.runInTerminal(networkCommands.pull),
              push: remote.push,
              refresh,
              commit: { busy: write.busy, ask: setDialog, repo },
            }}
            openFile={(file, origin, pinned) => openCommitFile(file, origin, repo.root, pinned)}
            refMenu={menu.ref}
          />
        )}
      </div>
      <GitOutput log={write.log} />
      {menu.menu}
      {tips.element}
      {dialog && repo && (
        <GitWriteDialog
          request={dialog}
          repo={repo}
          close={() => setDialog(null)}
          write={write}
          ask={setDialog}
          refMenu={menu.ref}
          worktrees={worktrees}
        />
      )}
    </div>
  );
}
