import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import {
  deleteBranch,
  ignoreChoices,
  stashLabel,
  stashName,
  type GitManageRequest,
} from './gitManage';
import type { GitViewRepo } from './gitViewModel';
import type { GitDialogRequest } from './gitWrite';
import { Confirm, FormDialog, text } from './GitDialogParts';
import type { GitWrite } from './useGitWrite';
import './gitManage.css';

const ignoreLabel = {
  get file() {
    return tr('git.gitManage.ignoreThisFile');
  },
  get name() {
    return tr('git.gitManage.ignoreThisName');
  },
  get extension() {
    return tr('git.gitManage.ignoreThisExtension');
  },
};

function IgnoreDialog({
  path,
  close,
  write,
}: {
  path: string;
  close: () => void;
  write: GitWrite;
}) {
  const choices = ignoreChoices(path);
  const [chosen, setChosen] = useState(choices[0]!.pattern);
  return (
    <FormDialog
      title={tr('git.gitManage.addToGitignoreTitle')}
      action={tr('common.add')}
      close={close}
      submit={() => void write.apply({ kind: 'ignoreAdd', pattern: chosen })}
    >
      <p>{richText('git.gitManage.ignoreWhich', { path: <code>{path}</code> })}</p>
      <fieldset className="git-ignore-choices">
        <legend>{tr('git.gitManage.ignoreLine')}</legend>
        {choices.map((choice) => (
          <label className="checkbox" key={choice.kind}>
            <input
              type="radio"
              name="pattern"
              checked={chosen === choice.pattern}
              onChange={() => setChosen(choice.pattern)}
            />
            <span>{ignoreLabel[choice.kind]}</span>
            <code>{choice.pattern}</code>
          </label>
        ))}
      </fieldset>
    </FormDialog>
  );
}

/** The dialogs of the GV.5 actions. Each one that loses something starts on Cancel. */
export function GitManageDialog({
  request,
  repo,
  close,
  write,
  ask,
}: {
  request: GitManageRequest;
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
  ask: (request: GitDialogRequest) => void;
}) {
  const name = (value: string) => <code>{value}</code>;
  switch (request.kind) {
    case 'branchRename':
      return (
        <FormDialog
          title={tr('git.gitManage.renameBranchTitle')}
          action={tr('git.gitManage.rename')}
          close={close}
          submit={(form) =>
            void write.apply({ kind: 'branchRename', from: request.name, to: text(form, 'name') })
          }
        >
          <label>
            {tr('git.gitManage.newName')}
            <input
              name="name"
              required
              maxLength={255}
              spellCheck={false}
              defaultValue={request.name}
            />
          </label>
        </FormDialog>
      );
    case 'branchDelete':
      return (
        <Confirm
          title={
            request.force
              ? tr('git.gitManage.forceDeleteBranchTitle')
              : tr('git.gitManage.deleteBranchTitle')
          }
          action={request.force ? tr('git.gitManage.forceDelete') : tr('common.delete')}
          danger
          close={close}
          confirm={() => void deleteBranch(write.run, ask, request.name, request.force)}
        >
          <p>
            {request.force
              ? richText('git.gitManage.branchIsNotMerged', { name: name(request.name) })
              : richText('git.gitManage.willDeleteBranch', { name: name(request.name) })}
          </p>
        </Confirm>
      );
    case 'remoteBranchDelete':
      return (
        <Confirm
          title={tr('git.gitManage.deleteOnRemoteTitle')}
          action={tr('git.gitManage.deleteOnRemoteAction')}
          danger
          close={close}
          confirm={() => void write.runInTerminal(request.command)}
        >
          <p>{richText('git.gitManage.willDeleteRemoteBranch', { name: name(request.name) })}</p>
          <pre className="git-dialog-command">{request.command}</pre>
        </Confirm>
      );
    case 'undoCommit':
      return (
        <Confirm
          title={tr('git.gitManage.undoLastCommitTitle')}
          action={tr('git.gitManage.undoCommitAction')}
          danger
          close={close}
          confirm={() => void write.apply({ kind: 'undoCommit', head: request.head })}
        >
          <p>
            {richText('git.gitManage.willUndoCommit', { command: name('reset --soft HEAD~1') })}
          </p>
          {request.pushed && (
            <p className="git-manage-warning" role="note">
              {richText('git.gitManage.commitIsPushed', { upstream: name(repo.upstream ?? '') })}
            </p>
          )}
        </Confirm>
      );
    case 'stashDrop': {
      const { message } = stashLabel(request.stash.subject);
      return (
        <Confirm
          title={tr('git.gitManage.dropStashTitle')}
          action={tr('common.delete')}
          danger
          close={close}
          confirm={() =>
            void write.apply({
              kind: 'stashDrop',
              index: request.stash.index,
              hash: request.stash.hash,
            })
          }
        >
          <p>
            {richText('git.gitManage.willDropStash', {
              name: name(stashName(request.stash)),
              message,
            })}
          </p>
        </Confirm>
      );
    }
    case 'tagDelete':
      return (
        <Confirm
          title={tr('git.gitManage.deleteTagTitle')}
          action={tr('common.delete')}
          danger
          close={close}
          confirm={() => void write.apply({ kind: 'tagDelete', name: request.name })}
        >
          <p>{richText('git.gitManage.willDeleteTag', { name: name(request.name) })}</p>
        </Confirm>
      );
    case 'ignore':
      return <IgnoreDialog path={request.path} close={close} write={write} />;
  }
}
