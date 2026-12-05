import { richText, tr } from '../../lib/i18n';
import { useEffect, useState, type FormEvent, type MouseEvent, type ReactNode } from 'react';
import {
  ContextMenu,
  anchorBelow,
  isMenuKey,
  type MenuItem,
  type MenuPoint,
} from '../../components/ContextMenu';
import { Dialog } from '../../components/Dialog';
import { call, errorText } from '../../lib/ipc';
import { Confirm } from './GitDialogParts';
import { urlProblem, type GitRemoteRequest, type RemoteEntry, type RemoteList } from './gitRemote';
import type { GitViewRepo } from './gitViewModel';
import { failureText, type GitAction } from './gitWrite';
import type { GitWrite } from './useGitWrite';
import './gitRemote.css';

/**
 * A form that stays open while what was typed has a problem, and says what it is. `check` gives
 * that problem, or null to close and `submit`.
 */
export function CheckedForm({
  title,
  action,
  close,
  check,
  submit,
  children,
}: {
  title: string;
  action: string;
  close: () => void;
  check: (form: FormData) => string | null;
  submit: (form: FormData) => void;
  children: ReactNode;
}) {
  const [problem, setProblem] = useState('');
  const onSubmit = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const found = check(form);
    if (found) return setProblem(found);
    close();
    submit(form);
  };
  return (
    <Dialog title={title} size="small" close={close}>
      <form onSubmit={onSubmit} onChange={() => setProblem('')}>
        {children}
        {problem && <p role="alert">{problem}</p>}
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

const value = (form: FormData, name: string) => String(form.get(name) ?? '').trim();

type Mode =
  | { kind: 'list' }
  | { kind: 'add' }
  | { kind: 'rename'; remote: RemoteEntry }
  | { kind: 'url'; remote: RemoteEntry }
  | { kind: 'remove'; remote: RemoteEntry };

function useRemotes(write: GitWrite, root: string) {
  const [list, setList] = useState<RemoteList | null>(null);
  const [error, setError] = useState('');
  const [version, setVersion] = useState(0);
  useEffect(() => {
    if (!write.source) return;
    let live = true;
    call<RemoteList>('git_remote_list', { source: write.source, root })
      .then((next) => {
        if (!live) return;
        setList(next);
        setError('');
      })
      .catch((e) => {
        if (live) setError(errorText(e));
      });
    return () => {
      live = false;
    };
    // The source is a new object on every render; the root and version decide a new reading.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [root, version]);
  return { list, error, reload: () => setVersion((n) => n + 1) };
}

function RemoteRow({
  remote,
  menu,
}: {
  remote: RemoteEntry;
  menu: (at: MenuPoint | HTMLElement) => void;
}) {
  const push = remote.pushUrls.filter((url) => url !== remote.fetchUrl);
  return (
    <li
      className="git-remote-row"
      role="button"
      aria-haspopup="menu"
      aria-label={tr('git.gitRemote.rowMenu', { name: remote.name })}
      tabIndex={0}
      onClick={(event: MouseEvent) => menu({ x: event.clientX, y: event.clientY })}
      onContextMenu={(event: MouseEvent) => {
        event.preventDefault();
        menu({ x: event.clientX, y: event.clientY });
      }}
      onKeyDown={(event) => {
        if (isMenuKey(event) || event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          menu(event.currentTarget);
        }
      }}
    >
      <strong>{remote.name}</strong>
      <code>{remote.fetchUrl || '—'}</code>
      {push.map((url) => (
        <small key={url}>{tr('git.gitRemote.pushUrl', { url })}</small>
      ))}
      {remote.hidden && <small className="git-remote-hidden">{tr('git.gitRemote.hidden')}</small>}
    </li>
  );
}

/** Lists the remotes, and adds, renames, re-points and removes them. Each change reads it again. */
function RemoteManageDialog({
  publish,
  repo,
  close,
  write,
}: {
  publish?: string;
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
}) {
  const { list, error, reload } = useRemotes(write, repo.root);
  const [mode, setMode] = useState<Mode>({ kind: 'list' });
  const [menu, setMenu] = useState<{ at: MenuPoint; remote: RemoteEntry } | null>(null);
  const [failed, setFailed] = useState('');
  const back = () => setMode({ kind: 'list' });
  const run = async (action: GitAction) => {
    const result = await write.run(action);
    setFailed(result?.kind === 'failed' ? failureText(result) : '');
    reload();
  };
  const at = (target: MenuPoint | HTMLElement) =>
    target instanceof HTMLElement ? anchorBelow(target) : target;
  const items = (remote: RemoteEntry): MenuItem[] => [
    { label: tr('git.gitRemote.rename'), run: () => setMode({ kind: 'rename', remote }) },
    { label: tr('git.gitRemote.changeUrl'), run: () => setMode({ kind: 'url', remote }) },
    {
      label: tr('git.gitRemote.remove'),
      danger: true,
      separated: true,
      run: () => setMode({ kind: 'remove', remote }),
    },
  ];
  const code = (text: string) => <code>{text}</code>;
  switch (mode.kind) {
    case 'add':
      return (
        <CheckedForm
          title={tr('git.gitRemote.addTitle')}
          action={tr('common.add')}
          close={back}
          check={(form) => urlProblem(value(form, 'url'))}
          submit={(form) =>
            void run({ kind: 'remoteAdd', name: value(form, 'name'), url: value(form, 'url') })
          }
        >
          <label>
            {tr('common.name')}
            <input
              name="name"
              required
              maxLength={255}
              spellCheck={false}
              defaultValue={list?.remotes.length ? '' : 'origin'}
            />
          </label>
          <label>
            {tr('git.gitRemote.url')}
            <input name="url" required spellCheck={false} placeholder="git@host:owner/repo.git" />
          </label>
          <p className="git-remote-help">{tr('git.gitRemote.noSecrets')}</p>
        </CheckedForm>
      );
    case 'rename':
      return (
        <CheckedForm
          title={tr('git.gitRemote.renameTitle')}
          action={tr('git.gitRemote.renameAction')}
          close={back}
          check={() => null}
          submit={(form) =>
            void run({ kind: 'remoteRename', from: mode.remote.name, to: value(form, 'name') })
          }
        >
          <label>
            {tr('git.gitRemote.newName')}
            <input
              name="name"
              required
              maxLength={255}
              spellCheck={false}
              defaultValue={mode.remote.name}
            />
          </label>
        </CheckedForm>
      );
    case 'url':
      return (
        <CheckedForm
          title={tr('git.gitRemote.urlTitle', { name: mode.remote.name })}
          action={tr('git.gitRemote.changeAction')}
          close={back}
          check={(form) => urlProblem(value(form, 'url'))}
          submit={(form) =>
            void run({ kind: 'remoteSetUrl', name: mode.remote.name, url: value(form, 'url') })
          }
        >
          <label>
            {tr('git.gitRemote.url')}
            <input
              name="url"
              required
              spellCheck={false}
              defaultValue={mode.remote.hidden ? '' : mode.remote.fetchUrl}
            />
          </label>
          {mode.remote.hidden && <p className="git-remote-help">{tr('git.gitRemote.retype')}</p>}
          <p className="git-remote-help">{tr('git.gitRemote.noSecrets')}</p>
        </CheckedForm>
      );
    case 'remove':
      return (
        <Confirm
          title={tr('git.gitRemote.removeTitle')}
          action={tr('common.delete')}
          danger
          close={back}
          confirm={() => void run({ kind: 'remoteRemove', name: mode.remote.name })}
        >
          <p>{richText('git.gitRemote.willRemove', { name: code(mode.remote.name) })}</p>
        </Confirm>
      );
  }
  const remotes = list?.remotes ?? [];
  return (
    <Dialog title={tr('git.gitRemote.manageTitle')} size="medium" close={close}>
      {publish && !remotes.length && (
        <p role="note">{richText('git.gitRemote.publishNeedsRemote', { branch: code(publish) })}</p>
      )}
      {(error || failed) && <p role="alert">{error || failed}</p>}
      {list && !remotes.length && <p>{tr('git.gitRemote.none')}</p>}
      {remotes.length > 0 && (
        <ul className="git-remote-list" aria-label={tr('git.gitRemote.listLabel')}>
          {remotes.map((remote) => (
            <RemoteRow
              key={remote.name}
              remote={remote}
              menu={(target) => setMenu({ at: at(target), remote })}
            />
          ))}
        </ul>
      )}
      {list?.truncated && <p>{tr('git.gitRemote.truncated')}</p>}
      {menu && (
        <ContextMenu
          at={menu.at}
          items={items(menu.remote)}
          label={tr('git.gitRemote.rowMenu', { name: menu.remote.name })}
          close={() => setMenu(null)}
        />
      )}
      <div className="form-actions">
        <button type="button" onClick={close}>
          {tr('common.close')}
        </button>
        <button
          type="button"
          className="primary"
          disabled={!list || write.busy}
          onClick={() => setMode({ kind: 'add' })}
        >
          {tr('git.gitRemote.add')}
        </button>
      </div>
    </Dialog>
  );
}

/** Which remote a branch without an upstream is published to. `origin` comes first. */
function PublishDialog({
  request,
  close,
  write,
}: {
  request: Extract<GitRemoteRequest, { kind: 'publish' }>;
  close: () => void;
  write: GitWrite;
}) {
  const first = request.choices.find((choice) => choice.command) ?? request.choices[0]!;
  const [chosen, setChosen] = useState(first.remote);
  const command = request.choices.find((choice) => choice.remote === chosen)?.command ?? null;
  return (
    <CheckedForm
      title={tr('git.gitRemote.publishTitle')}
      action={tr('git.gitRemote.publishAction')}
      close={close}
      check={() => (command ? null : tr('git.gitManage.cannotBeTypedSafely'))}
      submit={() => command && void write.runInTerminal(command)}
    >
      <p>{richText('git.gitRemote.publishWhere', { branch: <code>{request.branch}</code> })}</p>
      <fieldset className="git-remote-choices">
        <legend>{tr('git.gitRemote.remoteLabel')}</legend>
        {request.choices.map((choice) => (
          <label className="checkbox" key={choice.remote}>
            <input
              type="radio"
              name="remote"
              checked={chosen === choice.remote}
              onChange={() => setChosen(choice.remote)}
            />
            {choice.remote}
          </label>
        ))}
      </fieldset>
      {command && <pre className="git-dialog-command">{command}</pre>}
    </CheckedForm>
  );
}

/** The dialogs of GV.7 that belong to a repository. */
export function GitRemoteDialog({
  request,
  repo,
  close,
  write,
}: {
  request: GitRemoteRequest;
  repo: GitViewRepo;
  close: () => void;
  write: GitWrite;
}) {
  if (request.kind === 'publish')
    return <PublishDialog request={request} close={close} write={write} />;
  return <RemoteManageDialog publish={request.publish} repo={repo} close={close} write={write} />;
}
