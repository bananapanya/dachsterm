import { richText, tr } from '../../lib/i18n';
import type { FormEvent, ReactNode } from 'react';
import { defaultChoice, Dialog } from '../../components/Dialog';
import { GitBranchPicker } from './GitBranchPicker';
import type { GitViewRepo } from './gitViewModel';
import { networkCommands, type DiscardTarget, type GitDialogRequest } from './gitWrite';
import type { GitWrite } from './useGitWrite';

const maxListed = 200;

/** A yes-or-no question. The answer that loses nothing is the one already chosen. */
function Confirm({
  title,
  action,
  danger,
  children,
  close,
  confirm,
}: {
  title: string;
  action: string;
  danger?: boolean;
  children: ReactNode;
  close: () => void;
  confirm: () => void;
}) {
  return (
    <Dialog title={title} size="small" close={close}>
      {children}
      <div className="form-actions">
        <button type="button" ref={defaultChoice} onClick={close}>
          {tr('common.cancel')}
        </button>
        <button
          type="button"
          className={danger ? 'danger' : 'primary'}
          onClick={() => {
            close();
            confirm();
          }}
        >
          {action}
        </button>
      </div>
    </Dialog>
  );
}

function DiscardDialog({
  target,
  truncated,
  close,
  write,
}: {
  target: DiscardTarget;
  truncated: boolean;
  close: () => void;
  write: GitWrite;
}) {
  const deleting = target.untracked.length > 0;
  const files = deleting ? target.untracked : target.paths;
  const hidden = files.length - maxListed;
  return (
    <Confirm
      title={
        deleting
          ? tr('git.gitWriteDialogs.untrackedFileDeletion')
          : tr('git.gitWriteDialogs.discardChanges')
      }
      action={deleting ? tr('common.delete') : tr('git.gitWriteDialogs.discardChanges')}
      danger
      close={close}
      confirm={() =>
        void write.apply({ kind: 'discard', paths: target.paths, untracked: target.untracked })
      }
    >
      <p>
        {deleting
          ? tr('git.gitWriteDialogs.willDeleteFilesCannotRevert', {
              value1: files.length.toLocaleString(),
            })
          : tr('git.gitWriteDialogs.willDiscardUnstagedFileChanges', {
              value1: files.length.toLocaleString(),
            })}
      </p>
      <ul
        className="git-dialog-files"
        aria-label={tr('git.gitWriteDialogs.targetFile')}
        tabIndex={0}
      >
        {files.slice(0, maxListed).map((file) => (
          <li key={file}>{file}</li>
        ))}
      </ul>
      {hidden > 0 && (
        <p>{richText('git.gitWriteDialogs.external', { value1: hidden.toLocaleString() })}</p>
      )}
      {!!target.omitted && (
        <p>{richText('git.gitWriteDialogs.doesNotModifyFilesWith', { omitted: target.omitted })}</p>
      )}
      {truncated && <p>{tr('git.gitWriteDialogs.listIsSplitOnlyFiles')}</p>}
    </Confirm>
  );
}

/** A form that closes itself and reports through the view, where the next action starts clean. */
function FormDialog({
  title,
  action,
  close,
  submit,
  children,
}: {
  title: string;
  action: string;
  close: () => void;
  submit: (form: FormData) => void;
  children: ReactNode;
}) {
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    close();
    submit(form);
  };
  return (
    <Dialog title={title} size="small" close={close}>
      <form onSubmit={onSubmit}>
        {children}
        <div className="form-actions">
          <button type="button" onClick={close}>
            {tr('common.cancel')}
          </button>
          <button type="submit" className="primary">
            {action}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

const text = (form: FormData, name: string) => String(form.get(name) ?? '');

/** The dialog one Git action asked for. */
export function GitWriteDialog({
  request,
  repo,
  close,
  write,
  ask,
}: {
  request: GitDialogRequest;
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
  ask: (request: GitDialogRequest) => void;
}) {
  switch (request.kind) {
    case 'discard':
      return (
        <DiscardDialog
          target={request.target}
          truncated={repo.truncated}
          close={close}
          write={write}
        />
      );
    case 'forcePush':
      return (
        <Confirm
          title={tr('git.gitWriteDialogs.forcePush')}
          action={tr('git.gitWriteDialogs.forcePush')}
          danger
          close={close}
          confirm={() => void write.runInTerminal(networkCommands.forcePush)}
        >
          <p>
            {richText('git.gitWriteDialogs.overwriteRemoteLogWithLocal', {
              value1: <code>{repo.branch}</code>,
              value2: <code>--force-with-lease</code>,
            })}
          </p>
        </Confirm>
      );
    case 'terminal':
      return (
        <Confirm
          title={tr('git.gitWriteDialogs.enterInTerminal')}
          action={tr('git.gitWriteDialogs.input')}
          close={close}
          confirm={() => write.typeCommand(request.command)}
        >
          <p>{tr('git.gitWriteDialogs.thisTerminalDoesNotProvide')}</p>
          <pre className="git-dialog-command">{request.command}</pre>
        </Confirm>
      );
    case 'checkout':
      return <GitBranchPicker repo={repo} close={close} write={write} ask={ask} />;
    case 'branchCreate':
      return (
        <FormDialog
          title={tr('git.gitWriteDialogs.createNewBranch')}
          action={tr('git.gitWriteDialogs.createAndSwitchTo')}
          close={close}
          submit={(form) => void write.apply({ kind: 'branchCreate', name: text(form, 'name') })}
        >
          <label>
            {tr('common.name')}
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
    case 'tag':
      return (
        <FormDialog
          title={tr('git.gitWriteDialogs.tag')}
          action={tr('git.gitWriteDialogs.createTag')}
          close={close}
          submit={(form) =>
            void write.apply({
              kind: 'tag',
              name: text(form, 'name'),
              message: text(form, 'message'),
            })
          }
        >
          <label>
            {tr('common.name')}
            <input name="name" required maxLength={255} spellCheck={false} />
          </label>
          <label>
            {tr('git.gitWriteDialogs.descriptionOptional')}
            <input name="message" spellCheck={false} />
          </label>
        </FormDialog>
      );
    case 'stash':
      return (
        <FormDialog
          title={tr('git.gitWriteDialogs.stashPush')}
          action={tr('git.gitWriteDialogs.push')}
          close={close}
          submit={(form) =>
            void write.apply({
              kind: 'stashPush',
              message: text(form, 'message'),
              includeUntracked: form.get('untracked') === 'on',
            })
          }
        >
          <label>
            {tr('git.gitWriteDialogs.descriptionOptional')}
            <input name="message" spellCheck={false} />
          </label>
          <label className="checkbox">
            <input name="untracked" type="checkbox" />
            {tr('git.gitWriteDialogs.excludeFileFromTracking')}
          </label>
        </FormDialog>
      );
  }
}
