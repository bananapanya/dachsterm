import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import type { AgentProgram } from '../../lib/agentResume';
import { useRunningAgents } from '../../lib/agentSessions';
import { call, errorText } from '../../lib/ipc';
import type { GitRefs } from './gitDiff';
import { FormDialog } from './GitDialogParts';
import { deleteBranch } from './gitManage';
import type { GitViewRepo } from './gitViewModel';
import {
  agentPrograms,
  agentProgramNames,
  agentsWithin,
  branchMerged,
  defaultWorktreePath,
  freeBranches,
  removeBlocks,
  removeBlockText,
  type GitWorktreeRequest,
  type WorktreeCheck,
  type WorktreeLinks,
  type WorktreeRow,
} from './gitWorktree';
import type { GitDialogRequest } from './gitWrite';
import type { GitWrite } from './useGitWrite';
import './gitWorktree.css';

/** Local branches that no worktree has checked out, read once when the form opens. */
function useFreeBranches(write: GitWrite, root: string) {
  const [free, setFree] = useState<string[] | null>(null);
  const [error, setError] = useState('');
  const { source } = write;
  useEffect(() => {
    let live = true;
    void call<GitRefs>('git_refs', { source, folder: root })
      .then((refs) => {
        if (live)
          setFree(
            freeBranches(
              refs.refs,
              refs.worktrees.map((w) => w.branch),
            ),
          );
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
    // Asked once for the form: `source` is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root]);
  return { free, error };
}

/**
 * A new worktree beside the repository: a new branch from the current commit, or a branch no
 * worktree has. The path follows the branch until it is typed over. What to do with it afterwards
 * is chosen here, and only runs once Git made it.
 */
function AddDialog({
  request,
  repo,
  close,
  write,
  links,
}: {
  request: Extract<GitWorktreeRequest, { kind: 'worktreeAdd' }>;
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
  links: WorktreeLinks | undefined;
}) {
  const offered = request.branch && !request.current ? request.branch : '';
  const [create, setCreate] = useState(!offered);
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState(offered);
  const [typedPath, setTypedPath] = useState<string | null>(null);
  const [terminal, setTerminal] = useState(false);
  const [agent, setAgent] = useState<AgentProgram | null>(null);
  const { free, error } = useFreeBranches(write, repo.root);
  const existing = chosen || free?.[0] || '';
  const branch = create ? name.trim() : existing;
  const path = typedPath ?? defaultWorktreePath(repo.root, branch);
  const submit = async () => {
    const made = await write.apply({ kind: 'worktreeAdd', path, branch, create });
    if (!made) return;
    if (terminal) links?.terminal?.(path);
    if (agent) links?.agent?.(path, agent);
  };
  return (
    <FormDialog
      title={tr('git.gitWorktree.addTitle')}
      action={tr('git.gitWorktree.create')}
      close={close}
      submit={() => void submit()}
    >
      <fieldset className="git-worktree-mode">
        <legend>{tr('git.gitWorktree.branch')}</legend>
        <label className="checkbox">
          <input type="radio" name="mode" checked={create} onChange={() => setCreate(true)} />
          {tr('git.gitWorktree.newBranch')}
        </label>
        <label className="checkbox">
          <input
            type="radio"
            name="mode"
            checked={!create}
            disabled={!free?.length && !offered}
            onChange={() => setCreate(false)}
          />
          {tr('git.gitWorktree.existingBranch')}
        </label>
      </fieldset>
      {create ? (
        <label>
          {tr('git.gitWorktree.branchName')}
          <input
            name="branch"
            required
            maxLength={255}
            spellCheck={false}
            value={name}
            onChange={(event) => setName(event.target.value)}
          />
        </label>
      ) : (
        <label>
          {tr('git.gitWorktree.branch')}
          <select
            name="branch"
            required
            value={existing}
            onChange={(event) => setChosen(event.target.value)}
          >
            {[...new Set([offered, ...(free ?? [])])].filter(Boolean).map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </label>
      )}
      {error && <p role="alert">{error}</p>}
      {!create && free?.length === 0 && !offered && <p>{tr('git.gitWorktree.noFreeBranch')}</p>}
      <label>
        {tr('git.gitWorktree.path')}
        <input
          name="path"
          required
          spellCheck={false}
          value={path}
          onChange={(event) => setTypedPath(event.target.value)}
        />
      </label>
      {links?.terminal && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={terminal}
            onChange={(event) => setTerminal(event.target.checked)}
          />
          {tr('git.gitWorktree.openTerminalAfter')}
        </label>
      )}
      {links?.agent && (
        <div className="git-worktree-after">
          <label className="checkbox">
            <input
              type="checkbox"
              checked={!!agent}
              onChange={(event) => setAgent(event.target.checked ? 'claude' : null)}
            />
            {tr('git.gitWorktree.startAgentAfter')}
          </label>
          {agent && (
            <select
              aria-label={tr('git.gitWorktree.startAgentAfter')}
              value={agent}
              onChange={(event) => setAgent(event.target.value as AgentProgram)}
            >
              {agentPrograms.map((program) => (
                <option key={program} value={program}>
                  {agentProgramNames[program]}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
    </FormDialog>
  );
}

/**
 * Deleting a worktree. Opening it reads the worktree again, so the reasons it lists are current:
 * changes, agent sessions and tabs in it stop the delete, and folder links that would be removed
 * first are listed. Git is never forced.
 */
function RemoveDialog({
  row,
  repo,
  close,
  write,
  ask,
  links,
}: {
  row: WorktreeRow;
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
  ask: (request: GitDialogRequest) => void;
  links: WorktreeLinks | undefined;
}) {
  const [check, setCheck] = useState<WorktreeCheck | null>(null);
  const [failure, setFailure] = useState('');
  const [alsoBranch, setAlsoBranch] = useState(false);
  const running = useRunningAgents();
  const { source } = write;
  useEffect(() => {
    let live = true;
    void call<WorktreeCheck>('git_worktree_check', { source, root: repo.root, path: row.path })
      .then((value) => {
        if (live) setCheck(value);
      })
      .catch((e) => {
        if (live) setFailure(errorText(e));
      });
    return () => {
      live = false;
    };
    // Asked once for the dialog: `source` is a new object on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.path]);
  const style = links?.style ?? 'posix';
  const agents = running
    ? agentsWithin(running, links?.machine ?? null, row.path, style)
    : row.agents;
  const blocks = removeBlocks({ ...row, agents }, check, links?.tabsWithin(row.path) ?? []);
  const ready = !!check && !failure && blocks.length === 0;
  const branch = row.branch;
  const remove = async () => {
    const result = await write.run({ kind: 'worktreeRemove', path: row.path });
    if (result?.kind === 'done' && alsoBranch && branch)
      await deleteBranch(write.run, ask, branch, false);
  };
  const hidden = check ? check.linkCount - check.links.length : 0;
  return (
    <Dialog title={tr('git.gitWorktree.removeTitle')} size="small" close={close}>
      <p>{richText('git.gitWorktree.willRemove', { path: <code>{row.path}</code> })}</p>
      {!check && !failure && <p role="status">{tr('git.gitWorktree.checking')}</p>}
      {(failure || blocks.length > 0) && (
        <div role="alert">
          <p>{tr('git.gitWorktree.cannotRemove')}</p>
          <ul className="git-worktree-blocks">
            {failure && <li>{failure}</li>}
            {blocks.map((block) => (
              <li key={block.kind}>{removeBlockText(block)}</li>
            ))}
          </ul>
        </div>
      )}
      {ready && check.linkCount > 0 && (
        <>
          <p className="git-manage-warning" role="note">
            {tr('git.gitWorktree.linksNote', { count: check.linkCount })}
          </p>
          <ul className="git-worktree-links">
            {check.links.map((link) => (
              <li key={link}>{link}</li>
            ))}
            {hidden > 0 && <li>{tr('git.gitWorktree.moreLinks', { count: hidden })}</li>}
          </ul>
        </>
      )}
      {ready && branch && branchMerged(row) && (
        <label className="checkbox">
          <input
            type="checkbox"
            checked={alsoBranch}
            onChange={(event) => setAlsoBranch(event.target.checked)}
          />
          {richText('git.gitWorktree.alsoDeleteBranch', { branch: <code>{branch}</code> })}
        </label>
      )}
      <div className="form-actions">
        <button type="button" ref={defaultChoice} onClick={close}>
          {tr('common.cancel')}
        </button>
        <button
          type="button"
          className="danger"
          disabled={!ready || write.busy}
          onClick={() => {
            close();
            void remove();
          }}
        >
          {tr('common.delete')}
        </button>
      </div>
    </Dialog>
  );
}

/** The dialogs of the worktree actions (AW.6). */
export function GitWorktreeDialog({
  request,
  repo,
  close,
  write,
  ask,
  links,
}: {
  request: GitWorktreeRequest;
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
  ask: (request: GitDialogRequest) => void;
  links: WorktreeLinks | undefined;
}) {
  if (request.kind === 'worktreeAdd')
    return <AddDialog request={request} repo={repo} close={close} write={write} links={links} />;
  return (
    <RemoveDialog
      row={request.worktree}
      repo={repo}
      close={close}
      write={write}
      ask={ask}
      links={links}
    />
  );
}
