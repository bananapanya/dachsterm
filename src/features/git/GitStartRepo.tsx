import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { shellFacts, shellReadiness } from '../terminal/shellReadiness';
import type { TerminalSession } from '../terminal/session';
import { listedAgain, watchClone } from './gitClone';
import { Confirm } from './GitDialogParts';
import {
  childFolder,
  cloneFolderName,
  cloneLine,
  folderNameProblem,
  urlProblem,
} from './gitRemote';
import { CheckedForm } from './GitRemoteDialogs';
import { lineShellOf } from './useGitRemote';
import type { GitViewModel } from './useGitView';
import type { GitWrite } from './useGitWrite';

type Ask =
  | { kind: 'init' }
  | { kind: 'clone' }
  /** Nothing reports what the terminal is doing, so the user decides. */
  | { kind: 'type'; command: string; target: string };

function CloneDialog({
  folder,
  session,
  close,
  start,
}: {
  folder: string;
  session: TerminalSession;
  close: () => void;
  start: (command: string, target: string) => void;
}) {
  const shell = lineShellOf(session);
  const [url, setUrl] = useState('');
  const [typedName, setTypedName] = useState<string | null>(null);
  const name = typedName ?? cloneFolderName(url.trim());
  const target = childFolder(folder, name);
  const command = url.trim() && name ? cloneLine(shell, url.trim(), target) : null;
  return (
    <CheckedForm
      title={tr('git.gitRemote.cloneTitle')}
      action={tr('git.gitRemote.cloneAction')}
      close={close}
      check={() =>
        urlProblem(url.trim()) ??
        folderNameProblem(name) ??
        (command ? null : tr('git.gitManage.cannotBeTypedSafely'))
      }
      submit={() => command && start(command, target)}
    >
      <label>
        {tr('git.gitRemote.url')}
        <input
          name="url"
          required
          spellCheck={false}
          placeholder="https://host/owner/repo.git"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
      </label>
      <label>
        {tr('git.gitRemote.folderName')}
        <input
          name="folder"
          required
          maxLength={255}
          spellCheck={false}
          value={name}
          onChange={(event) => setTypedName(event.target.value)}
        />
      </label>
      <p className="git-remote-help">{tr('git.gitRemote.cloneHelp')}</p>
      {command && <pre className="git-dialog-command">{command}</pre>}
    </CheckedForm>
  );
}

/**
 * What the Git view shows in a folder that is not a repository (GV.7): making one there with
 * `git init`, or cloning one into a new folder inside it from the tab's terminal.
 */
export function GitStartRepo({
  session,
  view,
  write,
}: {
  session: TerminalSession;
  /**
   * The view's folder and its latest listing. Where nothing reports the prompt, a newer listing
   * is when a clone typed here is looked at.
   */
  view: Extract<GitViewModel, { state: 'ready' }>;
  write: GitWrite;
}) {
  const { folder, result: listing } = view;
  const detail = listing?.kind === 'notRepo' ? listing.detail : '';
  const [ask, setAsk] = useState<Ask | null>(null);
  useEffect(() => listedAgain(session, listing), [session, listing]);
  const typed = (command: string, target: string) => {
    write.typeCommand(command);
    if (write.source) watchClone(session, write.source, target, listing);
  };
  const clone = (command: string, target: string) => {
    const readiness = shellReadiness(shellFacts(session));
    if (readiness.state === 'blocked') write.note(readiness.text);
    else if (readiness.state === 'ask') setAsk({ kind: 'type', command, target });
    else typed(command, target);
  };
  const close = () => setAsk(null);
  return (
    <div className="file-empty">
      <h3>{tr('git.gitView.notAGitRepository')}</h3>
      {detail && <p>{detail}</p>}
      <div className="git-start-actions">
        <button type="button" disabled={write.busy} onClick={() => setAsk({ kind: 'init' })}>
          {tr('git.gitRemote.init')}
        </button>
        <button type="button" onClick={() => setAsk({ kind: 'clone' })}>
          {tr('git.gitRemote.clone')}
        </button>
      </div>
      {ask?.kind === 'init' && (
        <Confirm
          title={tr('git.gitRemote.initTitle')}
          action={tr('git.gitRemote.initAction')}
          close={close}
          confirm={() => void write.run({ kind: 'init' }, folder)}
        >
          <p>{richText('git.gitRemote.willInit', { folder: <code>{folder}</code> })}</p>
        </Confirm>
      )}
      {ask?.kind === 'clone' && (
        <CloneDialog folder={folder} session={session} close={close} start={clone} />
      )}
      {ask?.kind === 'type' && (
        <Confirm
          title={tr('git.gitWriteDialogs.enterInTerminal')}
          action={tr('git.gitWriteDialogs.input')}
          close={close}
          confirm={() => typed(ask.command, ask.target)}
        >
          <p>{tr('git.gitWriteDialogs.thisTerminalDoesNotProvide')}</p>
          <pre className="git-dialog-command">{ask.command}</pre>
        </Confirm>
      )}
    </div>
  );
}
