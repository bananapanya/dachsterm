import { tr } from '../../lib/i18n';
import { useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { Icon } from '../../components/Icon';
import { call, errorText } from '../../lib/ipc';
import { folderProblem } from '../../lib/shell';
import { recentFoldersAt, rememberFolder } from './chatFolders';
import {
  branchChoices,
  choiceKey,
  chosenIndex,
  fixedChoice,
  folderLabel,
  samePath,
  steppedIndex,
  type BranchChoice,
  type ChatGit,
} from './chatGit';
import { Popover } from './ChatPanels';
import { detailOptions, useChatPrefs } from './chatPrefs';
import { localFolder } from './chatPlaces';
import type { ChatSession } from './chatSession';
import type { ChatState } from './chatState';

/** Where a chat works, under its prompt box (AC.13): the folder and its Git branch. */

type Props = { session: ChatSession; chat: ChatState; close: () => void };

const idle = (chat: ChatState) => chat.phase === 'ready' || chat.phase === 'ended';

/** The folders the chat can move to without typing: this repository's worktrees and recent ones. */
function folderRows(session: ChatSession, here: string, worktrees: { path: string }[]) {
  const { place } = session;
  const recent = recentFoldersAt(place.kind === 'ssh' ? place.profile.id : null);
  const trees = worktrees.map((w) => w.path);
  const listed = (path: string) => samePath(path, here) || trees.some((t) => samePath(t, path));
  return {
    trees: trees.filter((path) => !samePath(path, here)),
    recent: recent.filter((path) => !listed(path)),
  };
}

export function FolderPanel({ session, chat, close }: Props) {
  const { git } = useSyncExternalStore(session.work.subscribe, session.work.snapshot);
  const [typed, setTyped] = useState('');
  const [problem, setProblem] = useState('');
  const box = useRef<HTMLInputElement>(null);
  const here = chat.cwd || session.folder;
  const remote = session.place.kind === 'ssh';
  const can = idle(chat);
  const rows = folderRows(session, here, git?.worktrees ?? []);
  const go = (folder: string) => {
    const bad = remote
      ? folderProblem(folder)
      : localFolder(folder)
        ? null
        : tr('chat.chatWork.checkFolder');
    if (bad) return setProblem(bad);
    const { place } = session;
    close();
    // Only a folder the agent started in is offered again.
    void session.moveTo(folder).then((moved) => {
      if (moved && place.kind === 'ssh') rememberFolder(place.profile.id, folder);
    });
  };
  const row = (folder: string, detail: string) => (
    <button key={folder} type="button" disabled={!can} title={folder} onClick={() => go(folder)}>
      <b>{folderLabel(folder)}</b>
      <span className="chat-detail">{detail}</span>
    </button>
  );
  return (
    <Popover label={tr('chat.chatWork.workingFolder')} close={close} focus={box}>
      <p className="chat-popover-title chat-work-here" title={here}>
        {here || tr('chat.chatWork.homeFolder')}
      </p>
      {rows.trees.map((path) =>
        row(
          path,
          git?.worktrees.find((w) => w.path === path)?.branch ?? tr('chat.chatWork.worktree'),
        ),
      )}
      {rows.recent.map((path) => row(path, tr('chat.chatWork.recent')))}
      {/* Not a form: the prompt box around it is one, and Enter here must not send the draft. */}
      <div className="chat-work-form" role="group" aria-label={tr('chat.chatWork.anotherFolder')}>
        <input
          ref={box}
          aria-label={tr('chat.chatWork.anotherFolder')}
          placeholder={tr('chat.chatWork.anotherFolder')}
          spellCheck={false}
          disabled={!can}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
            setProblem('');
          }}
          onKeyDown={(e) => {
            // The Enter that ends a composition belongs to the input method (keyCode 229).
            if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
            e.preventDefault();
            if (typed.trim()) go(typed.trim());
          }}
        />
        {!remote && (
          <button
            type="button"
            disabled={!can}
            onClick={() =>
              void call<string | null>('chat_pick_folder').then(
                (folder) => folder && go(folder),
                (e) => setProblem(errorText(e)),
              )
            }
          >
            {tr('chat.chatWork.browse')}
          </button>
        )}
        <button
          type="button"
          className="primary"
          disabled={!can || !typed.trim()}
          onClick={() => go(typed.trim())}
        >
          {tr('chat.chatWork.move')}
        </button>
      </div>
      {problem && (
        <p className="chat-popover-note chat-work-problem" role="alert">
          {problem}
        </p>
      )}
      <p className="chat-popover-note">
        {!can
          ? tr('chat.chatWork.notDuringATurn')
          : session.program === 'claude'
            ? tr('chat.chatWork.continuesThere')
            : tr('chat.chatWork.startsAnewThere')}
      </p>
    </Popover>
  );
}

const branchDetail = (choice: BranchChoice) =>
  choice.kind === 'create'
    ? tr('chat.chatWork.newBranch')
    : choice.kind === 'remote'
      ? tr('chat.chatWork.fromRemote')
      : choice.current
        ? tr('chat.chatWork.current')
        : choice.elsewhere
          ? tr('chat.chatWork.inAnotherWorktree')
          : '';

export function BranchPanel({ session, chat, close }: Props) {
  const { git, switching } = useSyncExternalStore(session.work.subscribe, session.work.snapshot);
  const [typed, setTyped] = useState('');
  /** The row the arrow keys chose, by its key: the list may be read again under it. */
  const [picked, setPicked] = useState<string | null>(null);
  const [problem, setProblem] = useState('');
  const id = useId();
  const box = useRef<HTMLInputElement>(null);
  const list = useRef<HTMLDivElement>(null);
  /** Whether the list is still open when a switch it began is over. */
  const open = useRef(true);
  useEffect(() => {
    open.current = true;
    return () => void (open.current = false);
  }, []);
  // Branches made in a terminal since the chip was drawn are in the list it opens.
  useEffect(() => void session.work.refresh(), [session]);
  const choices = git ? branchChoices(git, typed) : [];
  const at = chosenIndex(choices, picked, typed);
  const can = idle(chat) && !switching;
  useEffect(() => {
    list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [at, choices.length]);
  const choose = async (choice: BranchChoice | undefined) => {
    if (!choice || !can || fixedChoice(choice)) return;
    const remote = choice.kind === 'remote';
    const branch = remote ? choice.branch : choice.name;
    const create = choice.kind === 'create';
    const result = await session.work.checkout(branch, create, remote ? choice.name : undefined);
    if (result.kind === 'skipped') return;
    // A list closed meanwhile has nowhere to say why not, so the conversation says it.
    if (!open.current) return void (result.kind === 'failed' && session.notice(result.why));
    if (result.kind === 'failed') setProblem(result.why);
    else close();
  };
  return (
    <Popover label={tr('chat.chatWork.branch')} close={close} focus={box}>
      <input
        ref={box}
        className="chat-work-find"
        role="combobox"
        aria-label={tr('chat.chatWork.findOrNameABranch')}
        aria-expanded
        aria-autocomplete="list"
        aria-controls={`${id}-list`}
        aria-activedescendant={choices[at] ? `${id}-${at}` : undefined}
        placeholder={tr('chat.chatWork.findOrNameABranch')}
        spellCheck={false}
        value={typed}
        onChange={(e) => {
          setTyped(e.target.value);
          setPicked(null);
          setProblem('');
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || e.keyCode === 229) return;
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            const next = choices[steppedIndex(choices, at, e.key === 'ArrowDown')];
            if (next) setPicked(choiceKey(next));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            void choose(choices[at]);
          }
        }}
      />
      <div
        id={`${id}-list`}
        className="chat-branches"
        ref={list}
        role="listbox"
        aria-label={tr('chat.chatWork.branch')}
      >
        {choices.map((choice, index) => (
          <button
            key={choiceKey(choice)}
            id={`${id}-${index}`}
            type="button"
            role="option"
            // The arrow keys in the box above walk the list; Tab goes past it.
            tabIndex={-1}
            aria-selected={index === at}
            className={choice.kind === 'local' && choice.current ? 'on' : undefined}
            disabled={!can || fixedChoice(choice)}
            // The box keeps the focus. A pressed row would take it and lose it at once, disabled
            // while the switch runs, and Escape would no longer reach the list.
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => void choose(choice)}
          >
            <Icon
              name={
                choice.kind === 'create' ? 'plus' : choice.kind === 'remote' ? 'cloud' : 'branch'
              }
              size={14}
            />
            <b>{choice.name}</b>
            <span className="chat-detail">{branchDetail(choice)}</span>
          </button>
        ))}
      </div>
      {problem && (
        <p className="chat-popover-note chat-work-problem" role="alert">
          {problem}
        </p>
      )}
      {!idle(chat) && <p className="chat-popover-note">{tr('chat.chatWork.notDuringATurn')}</p>}
    </Popover>
  );
}

/** The chips under the prompt: the folder, the branch in a repository, and how the chat looks. */
export function WorkChips({
  session,
  chat,
  git,
  open,
  toggle,
}: {
  session: ChatSession;
  chat: ChatState;
  git: ChatGit | null;
  open: 'folder' | 'branch' | 'view' | null;
  toggle: (panel: 'folder' | 'branch' | 'view') => void;
}) {
  const { detail } = useChatPrefs();
  const here = chat.cwd || session.folder;
  const folder = here ? folderLabel(here) : tr('chat.chatWork.homeFolder');
  const off =
    chat.phase === 'connecting' || chat.phase === 'starting' || chat.phase === 'disconnected';
  return (
    <div className="chat-work-row">
      <button
        type="button"
        className="chat-chip chat-work-chip"
        aria-label={tr('chat.chatWork.workingFolderIs', { folder: here || folder })}
        aria-expanded={open === 'folder'}
        title={here}
        disabled={off}
        onClick={() => toggle('folder')}
      >
        <Icon name="folder" size={12} />
        <span>{folder}</span>
      </button>
      {git && (
        <button
          type="button"
          className="chat-chip chat-work-chip"
          aria-label={tr('chat.chatWork.branchIs', {
            branch: git.branch ?? tr('chat.chatWork.detached'),
          })}
          aria-expanded={open === 'branch'}
          disabled={off}
          onClick={() => toggle('branch')}
        >
          <Icon name="branch" size={12} />
          <span>{git.branch ?? tr('chat.chatWork.detached')}</span>
        </button>
      )}
      <button
        type="button"
        className="chat-chip chat-view-chip"
        aria-label={tr('chat.chatPrefs.title')}
        aria-expanded={open === 'view'}
        title={tr('chat.chatPrefs.title')}
        onClick={() => toggle('view')}
      >
        <Icon name="settings" size={12} />
        {tr('chat.chatPrefs.chip', {
          detail: detailOptions().find((o) => o.value === detail)?.label ?? '',
        })}
        {chat.style && chat.style !== 'default' && ` · ${chat.style}`}
      </button>
    </div>
  );
}
