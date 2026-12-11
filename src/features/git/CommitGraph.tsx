import { richText, tr } from '../../lib/i18n';
import { useRef, useState } from 'react';
import { Icon, type IconName } from '../../components/Icon';
import type { Source } from '../../lib/source';
import { sessionSource } from '../terminal/sessionKind';
import type { TerminalSession } from '../terminal/session';
import { CommitList } from './CommitGraphList';
import { graphMax, graphStopped, type CommitFileOrigin, type GraphScope } from './commitGraphModel';
import type { DiffFile } from './gitDiff';
import type { SyncSide } from './gitSync';
import type { CommitActions } from './gitIntegrate';
import type { RefMenu } from './gitManage';
import { moveFocus } from './GitViewList';
import { useCommitGraph } from './useCommitGraph';
import './commitGraph.css';
import { readSetting, saveSetting } from '../../lib/saveSetting';

const scopeKey = 'dachsterm.gitView.graphScope';
function readScope(): GraphScope {
  return readSetting(scopeKey) === 'all' ? 'all' : 'auto';
}
function saveScope(scope: GraphScope) {
  saveSetting(scopeKey, scope);
}

const scopeText: Record<GraphScope, { label: string; title: string }> = {
  auto: {
    get label() {
      return tr('git.commitGraph.auto');
    },
    get title() {
      return tr('git.commitGraph.showingOnlyCurrentBranchAnd');
    },
  },
  all: {
    get label() {
      return tr('git.commitGraph.all');
    },
    get title() {
      return tr('git.commitGraph.showingAllBranchesAndTags');
    },
  },
};

export type GitGraphActions = {
  fetch: () => void;
  pull: () => void;
  push: () => void;
  refresh: () => void;
  /** What a commit's menu can do to the repository (GV.6). */
  commit?: CommitActions;
};

type OpenCommitFile = (file: DiffFile, origin: CommitFileOrigin, pinned: boolean) => void;

function Body({
  source,
  folder,
  upstream,
  version,
  scope,
  notice,
  openFile,
  refMenu,
  commitActions,
}: {
  source: Source;
  folder: string;
  upstream?: SyncSide;
  version: string;
  scope: GraphScope;
  notice: (text: string) => void;
  openFile: OpenCommitFile;
  refMenu?: RefMenu;
  commitActions?: CommitActions;
}) {
  const graph = useCommitGraph({ source, folder, version, scope });
  const { result, error } = graph;
  if (error && !result) return <p className="git-view-note git-view-error">{error}</p>;
  if (!result) return <p className="git-view-note">{tr('git.commitGraph.loading')}</p>;
  if (result.kind === 'empty')
    return <p className="git-view-note">{tr('git.commitGraph.noCommitsFound')}</p>;
  if (result.kind === 'notRepo' || result.kind === 'noGit')
    return (
      <p className="git-view-note">
        {result.detail || tr('git.commitGraph.unableToReadGitHistory')}
      </p>
    );
  if (result.kind === 'stopped')
    return (
      <p className="git-view-note">
        {graphStopped[result.reason]}{' '}
        <button type="button" className="git-graph-more" onClick={graph.retry}>
          {tr('git.commitGraph.reload')}
        </button>
      </p>
    );
  return (
    <>
      <CommitList
        commits={result.commits}
        source={source}
        folder={folder}
        upstream={upstream}
        notice={notice}
        openFile={openFile}
        refMenu={refMenu}
        commitActions={commitActions}
      />
      {result.hasMore &&
        (graph.canLoadMore ? (
          <button type="button" className="git-graph-more" onClick={graph.loadMore}>
            {tr('git.commitGraph.loadMore')}
          </button>
        ) : (
          <p className="git-view-note">
            {richText('git.commitGraph.onlyShowsTheLastItems', {
              value1: graphMax.toLocaleString(),
            })}
          </p>
        ))}
      {error && <p className="git-view-note git-view-error">{error}</p>}
    </>
  );
}

function Tool({
  icon,
  label,
  tip,
  run,
}: {
  icon: IconName;
  label: string;
  /** What it does, for someone who does not know the icon. */
  tip: string;
  run: () => void;
}) {
  return (
    <button type="button" className="git-view-tool" aria-label={label} data-tip={tip} onClick={run}>
      <Icon name={icon} size={14} />
    </button>
  );
}

/**
 * The Git view's history (GE.14), only asked for while it is open. A commit's menu can act on the
 * repository (GV.6).
 */
export function CommitGraph({
  session,
  folder,
  upstream,
  version,
  notice,
  open,
  setOpen,
  actions,
  openFile,
  refMenu,
}: {
  /** The parent remounts this per connection, so the source read here stays the right one. */
  session: TerminalSession;
  folder: string;
  /** The branch's upstream and how far apart they are, to mark incoming and outgoing commits. */
  upstream?: SyncSide;
  version: string;
  notice: (text: string) => void;
  open: boolean;
  setOpen: (open: boolean) => void;
  actions: GitGraphActions;
  openFile: OpenCommitFile;
  /** A branch's or tag's menu, from its pill (GV.5). */
  refMenu?: RefMenu;
}) {
  const [source] = useState(() => sessionSource(session));
  const [scope, setScope] = useState(readScope);
  const body = useRef<HTMLDivElement>(null);
  if (!source) return null;
  const text = scopeText[scope];
  const toHead = () => {
    const head = body.current?.querySelector<HTMLElement>('[data-git-head]');
    head?.scrollIntoView({ block: 'center' });
    head?.focus({ preventScroll: true });
  };
  return (
    <section
      className="git-graph"
      data-open={open || undefined}
      aria-label={tr('git.commitGraph.graph')}
    >
      <div className="git-graph-head">
        <button
          type="button"
          className="git-group-head"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <span className="git-row-chevron" data-folded={!open || undefined}>
            <Icon name="chevron" size={12} />
          </span>
          <span className="git-graph-title">{tr('git.commitGraph.graph')}</span>
        </button>
        {open && (
          <div
            className="git-graph-tools"
            role="toolbar"
            aria-label={tr('git.commitGraph.commitHistory')}
          >
            <button
              type="button"
              className="git-graph-scope"
              aria-label={tr('git.commitGraph.range', { label: text.label })}
              aria-pressed={scope === 'all'}
              data-tip={text.title}
              onClick={() => {
                const next = scope === 'all' ? 'auto' : 'all';
                setScope(next);
                saveScope(next);
              }}
            >
              <Icon name="branch" size={13} />
              {text.label}
            </button>
            <Tool
              icon="target"
              label={tr('git.commitGraph.goToCurrentCommit')}
              tip={tr('git.commitGraph.goToCurrentCommitHead')}
              run={toHead}
            />
            <Tool
              icon="gitFetch"
              label="fetch"
              tip={tr('git.commitGraph.fetchFetchesNewCommitsFrom')}
              run={actions.fetch}
            />
            <Tool
              icon="gitPull"
              label="pull"
              tip={tr('git.commitGraph.pullPullsRemoteChangesInto')}
              run={actions.pull}
            />
            <Tool
              icon="gitPush"
              label="push"
              tip={tr('git.commitGraph.pushPushesCommitsFromThis')}
              run={actions.push}
            />
            <Tool
              icon="refresh"
              label={tr('git.commitGraph.refreshCommitHistory')}
              tip={tr('git.commitGraph.refreshCommitHistory')}
              run={actions.refresh}
            />
          </div>
        )}
      </div>
      {open && (
        <div ref={body} className="git-graph-body" onKeyDown={moveFocus}>
          <Body
            source={source}
            folder={folder}
            upstream={upstream}
            version={version}
            scope={scope}
            notice={notice}
            openFile={openFile}
            refMenu={refMenu}
            commitActions={actions.commit}
          />
        </div>
      )}
    </section>
  );
}
