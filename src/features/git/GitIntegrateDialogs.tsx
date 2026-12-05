import { richText, tr } from '../../lib/i18n';
import { Confirm, FormDialog, text } from './GitDialogParts';
import {
  commitLabel,
  operationName,
  revertMessage,
  type CommitRef,
  type GitIntegrateRequest,
} from './gitIntegrate';
import type { GitWrite } from './useGitWrite';
import './gitIntegrate.css';

const code = (value: string) => <code>{value}</code>;

/**
 * Reverts with the message the user left. Git's own is sent as empty, so Git writes it exactly.
 * When the revert stops for conflicts, the message waits in the commit box, which a continue uses.
 */
async function revert(write: GitWrite, commit: CommitRef, head: string, typed: string) {
  const message = typed.trim() && typed !== revertMessage(commit) ? typed : '';
  const result = await write.run({ kind: 'revert', commit: commit.hash, head, message });
  if (result?.kind === 'paused' && message) write.setDraft(message);
}

/** The dialogs of GV.6 and GV.8. Each starts on Cancel; nothing here runs without a yes. */
export function GitIntegrateDialog({
  request,
  close,
  write,
}: {
  request: GitIntegrateRequest;
  close: () => void;
  write: GitWrite;
}) {
  switch (request.kind) {
    case 'merge':
      return (
        <Confirm
          title={tr('git.gitIntegrate.mergeTitle')}
          action={tr('git.gitIntegrate.mergeAction')}
          close={close}
          confirm={() => void write.run({ kind: 'merge', name: request.ref, head: request.head })}
        >
          <p>
            {richText('git.gitIntegrate.mergeBody', {
              name: code(request.name),
              current: code(request.current),
            })}
          </p>
          <p>{tr('git.gitIntegrate.conflictsStop')}</p>
        </Confirm>
      );
    case 'rebase':
      return (
        <Confirm
          title={tr('git.gitIntegrate.rebaseTitle')}
          action={tr('git.gitIntegrate.rebaseAction')}
          close={close}
          confirm={() => void write.run({ kind: 'rebase', onto: request.ref, head: request.head })}
        >
          <p>
            {richText('git.gitIntegrate.rebaseBody', {
              name: code(request.name),
              current: code(request.current),
            })}
          </p>
          <p className="git-manage-warning" role="note">
            {tr('git.gitIntegrate.rebaseRewrites')}
          </p>
          <p>{tr('git.gitIntegrate.conflictsStop')}</p>
        </Confirm>
      );
    case 'cherryPick':
      return (
        <Confirm
          title={tr('git.gitIntegrate.cherryPickTitle')}
          action={tr('git.gitIntegrate.cherryPickAction')}
          close={close}
          confirm={() =>
            void write.run({ kind: 'cherryPick', commit: request.commit.hash, head: request.head })
          }
        >
          <p>
            {richText('git.gitIntegrate.cherryPickBody', {
              commit: code(commitLabel(request.commit)),
              current: code(request.current),
            })}
          </p>
          <p>{tr('git.gitIntegrate.conflictsStop')}</p>
        </Confirm>
      );
    case 'revert':
      return (
        <FormDialog
          title={tr('git.gitIntegrate.revertTitle')}
          action={tr('git.gitIntegrate.revertAction')}
          close={close}
          submit={(form) => void revert(write, request.commit, request.head, text(form, 'message'))}
        >
          <p>
            {richText('git.gitIntegrate.revertBody', {
              commit: code(commitLabel(request.commit)),
              current: code(request.current),
            })}
          </p>
          <label>
            {tr('git.gitIntegrate.commitMessage')}
            <textarea
              name="message"
              className="git-integrate-message"
              rows={4}
              spellCheck={false}
              defaultValue={revertMessage(request.commit)}
            />
          </label>
        </FormDialog>
      );
    case 'checkoutCommit':
      return (
        <Confirm
          title={tr('git.gitIntegrate.checkoutTitle')}
          action={tr('git.gitIntegrate.checkoutAction')}
          close={close}
          confirm={() => void write.run({ kind: 'checkoutCommit', commit: request.commit.hash })}
        >
          <p>
            {richText('git.gitIntegrate.checkoutBody', {
              commit: code(commitLabel(request.commit)),
            })}
          </p>
          <p className="git-manage-warning" role="note">
            {tr('git.gitIntegrate.detachedWarning')}
          </p>
        </Confirm>
      );
    case 'branchAt':
      return (
        <FormDialog
          title={tr('git.gitIntegrate.branchHereTitle')}
          action={tr('git.gitIntegrate.create')}
          close={close}
          submit={(form) =>
            void write.run({
              kind: 'branchAt',
              name: text(form, 'name'),
              commit: request.commit.hash,
              checkout: form.get('checkout') === 'on',
            })
          }
        >
          <p>
            {richText('git.gitIntegrate.branchHereBody', {
              commit: code(commitLabel(request.commit)),
            })}
          </p>
          <label>
            {tr('common.name')}
            <input name="name" required maxLength={255} spellCheck={false} />
          </label>
          <label className="checkbox">
            <input name="checkout" type="checkbox" defaultChecked />
            {tr('git.gitIntegrate.switchToIt')}
          </label>
        </FormDialog>
      );
    case 'sequence': {
      const skip = request.step === 'skip';
      return (
        <Confirm
          title={skip ? tr('git.gitIntegrate.skipTitle') : tr('git.gitIntegrate.abortTitle')}
          action={skip ? tr('git.gitIntegrate.skip') : tr('git.gitIntegrate.abort')}
          danger
          close={close}
          confirm={() =>
            void write.run({
              kind: 'sequence',
              operation: request.operation,
              step: request.step,
              message: '',
            })
          }
        >
          <p>
            {skip
              ? richText('git.gitIntegrate.skipBody', { commit: code(request.theirs) })
              : tr('git.gitIntegrate.abortBody', { operation: operationName(request.operation) })}
          </p>
        </Confirm>
      );
    }
    case 'resolveSide':
      return (
        <Confirm
          title={tr('git.gitIntegrate.resolveSideTitle')}
          action={tr('git.gitIntegrate.resolveSideAction')}
          danger
          close={close}
          confirm={() =>
            void write.run({
              kind: 'resolve',
              path: request.path,
              side: request.side,
              check: false,
            })
          }
        >
          <p>
            {richText('git.gitIntegrate.resolveSideBody', {
              path: code(request.path),
              side: request.label,
            })}
          </p>
        </Confirm>
      );
    case 'markers':
      return (
        <Confirm
          title={tr('git.gitIntegrate.markersTitle')}
          action={tr('git.gitIntegrate.markAnyway')}
          danger
          close={close}
          confirm={() =>
            void write.run({ kind: 'resolve', path: request.path, side: 'resolved', check: false })
          }
        >
          <p>{richText('git.gitIntegrate.markersBody', { path: code(request.path) })}</p>
        </Confirm>
      );
  }
}
