import { tr } from '../../lib/i18n';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { ChatAttached, ContextRing } from './ChatAttached';
import { appendDraft } from './chatDraft';
import { mentionAt, mentionMatches, withMention, type FileList } from './chatMention';
import type { ChatSession } from './chatSession';
import {
  AgentsPanel,
  ContextPanel,
  EffortPanel,
  ModelPanel,
  ModePanel,
  UsagePanel,
} from './ChatPanels';
import { canSend, type ChatState } from './chatState';
import { ChatSuggest, type Suggestion } from './ChatSuggest';
import { ChatTodos } from './ChatTodos';
import { BranchPanel, FolderPanel, WorkChips } from './ChatWork';
import { recallStep, sentTexts, type Recall } from './promptHistory';
import {
  commandMatches,
  effortLabel,
  effortLevels,
  limitLabel,
  modeLabel,
  modeOf,
  modelLabel,
} from './chatText';
import { useAttachments } from './useAttachments';
import './chatWork.css';

type Panel = 'model' | 'effort' | 'context' | 'agents' | 'mode' | 'usage' | 'folder' | 'branch';
/** The rows drawn of a long list of commands or files; typing narrows it. */
const maxRows = 50;

/**
 * The prompt box with its controls, as an editor's chat has them: commands and files to name,
 * subagents, permission mode, usage, context, model and effort, send or stop, and under them
 * where the agent works.
 */
export function ChatComposer({ session, chat }: { session: ChatSession; chat: ChatState }) {
  const [draft, setDraft] = useState(session.view.draft);
  /** Where the caret is, which says whether a file is being named. */
  const [caret, setCaret] = useState(draft.length);
  /** Going back through what was sent, with the arrow keys. Typing ends it. */
  const [recall, setRecall] = useState<Recall | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [pick, setPick] = useState(0);
  const [dismissed, setDismissed] = useState('');
  const [files, setFiles] = useState<FileList | null>(null);
  const [given, setGiven] = useState(0);
  const box = useRef<HTMLTextAreaElement>(null);
  const form = useRef<HTMLFormElement>(null);
  const listId = useId();
  // A list that closes by Escape or a choice takes the focus away with it: back to the prompt.
  const hadPanel = useRef(false);
  useEffect(() => {
    if (hadPanel.current && !panel && document.activeElement === document.body)
      box.current?.focus();
    hadPanel.current = !!panel;
  }, [panel]);
  /** Where the caret goes once a changed draft is drawn. */
  const caretNext = useRef<number | null>(null);
  const working = chat.phase === 'working';
  const ended = chat.phase === 'ended';
  /** Settings would go nowhere until the chat is attached again; a draft can wait. */
  const offline = chat.phase === 'disconnected';
  const attach = useAttachments(form, session.place.kind === 'ssh', !ended);
  const { attachments } = attach;
  // Text from elsewhere in the app goes after what is typed. The user reads it and sends it.
  useEffect(
    () =>
      session.drafts.take((text) => {
        setDraft((typed) => appendDraft(typed, text));
        setGiven((n) => n + 1);
      }),
    [session],
  );
  // Kept with the chat, so the words survive the pane being drawn again or moved to a window.
  useEffect(() => {
    session.view.keepDraft(draft);
  }, [session, draft]);
  useEffect(() => {
    const element = box.current;
    if (!given || !element) return;
    element.focus();
    element.setSelectionRange(element.value.length, element.value.length);
    element.scrollTop = element.scrollHeight;
  }, [given]);
  useLayoutEffect(() => {
    if (caretNext.current === null) return;
    box.current?.setSelectionRange(caretNext.current, caretNext.current);
    setCaret(caretNext.current);
    caretNext.current = null;
  }, [draft]);

  const empty = !draft.trim() && !attachments.length;
  const known = !!chat.account;
  const hidden = dismissed === draft;
  const commands = hidden ? [] : commandMatches(chat, draft).slice(0, maxRows);
  const mention = hidden || commands.length ? null : mentionAt(draft, caret);
  const naming = mention !== null;
  // The files are asked for when a name is begun, and again once a turn may have changed them.
  useEffect(() => {
    if (!naming) return;
    let live = true;
    void session.work.files().then((list) => live && setFiles(list));
    return () => {
      live = false;
    };
  }, [naming, session, chat.phase]);
  // Up to 20,000 paths are ranked: not again for every piece of a reply drawn meanwhile.
  const word = mention?.word;
  const paths = useMemo(
    () => (word !== undefined && files ? mentionMatches(files.files, word, maxRows) : []),
    [files, word],
  );
  const rows: Suggestion[] = commands.length
    ? commands.map((c) => ({ key: c.value, title: `/${c.value}`, hint: c.hint, detail: c.detail }))
    : paths.map((path) => {
        const cut = path.lastIndexOf('/') + 1;
        return { key: path, title: path.slice(cut), detail: path.slice(0, cut) };
      });
  const at = Math.min(pick, rows.length - 1);

  const running = chat.agents.filter((a) => a.status === 'running').length;
  const agentsText = running
    ? tr('chat.chatComposer.agentRunning', { running })
    : tr('chat.chatComposer.agent', { value1: chat.agents.length });
  const risky = modeOf(chat.permissionMode)?.risky;
  const shortLimit = chat.limits.find((l) => l.name === 'five_hour') ?? chat.limits[0];
  // The effort has a chip of its own when the model in use takes one, or Claude's Ultracode is on.
  const efforts = effortLevels(chat).length > 0 || (session.program === 'claude' && known);
  const level = [effortLabel(chat.effort), chat.ultracode && 'Ultracode']
    .filter(Boolean)
    .join(' · ');
  const effort = level || tr('chat.chatPanels.effort');
  const toggle = (next: Panel) => setPanel((open) => (open === next ? null : next));
  const close = () => setPanel(null);
  const submit = async () => {
    const text = draft;
    const sending = attachments;
    if (empty || !canSend(chat)) return;
    setRecall(null);
    setDraft('');
    attach.set([]);
    if (!(await session.send(text, sending))) {
      // What was typed or attached while it was being sent stays, after what comes back.
      setDraft((typed) => (typed ? `${text}\n\n${typed}` : text));
      attach.set((added) => [...sending, ...added]);
    }
  };
  const choose = (index: number) => {
    setPick(0);
    box.current?.focus();
    if (commands.length) return setDraft(`/${commands[index].value} `);
    if (!mention || !paths[index]) return;
    const next = withMention(draft, mention.from, caret, paths[index]);
    caretNext.current = next.caret;
    setDraft(next.text);
  };
  /** Begins a command or a file's name from its button, where the caret is. */
  const begin = (sign: '/' | '@') => {
    setDismissed('');
    box.current?.focus();
    if (sign === '/') return setDraft('/');
    const before = draft.slice(0, caret);
    const put = before && !/\s$/.test(before) ? ' @' : '@';
    caretNext.current = caret + put.length;
    setDraft(before + put + draft.slice(caret));
  };
  const chip = (name: Panel, label: string, children: React.ReactNode) => (
    <button
      type="button"
      className="chat-chip"
      aria-label={label}
      aria-expanded={panel === name}
      disabled={ended || offline}
      onClick={() => toggle(name)}
    >
      {children}
    </button>
  );
  const panelProps = { session, chat, close };
  return (
    <form
      ref={form}
      className={`chat-composer${attach.dropping ? ' dropping' : ''}`}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {rows.length > 0 && (
        <ChatSuggest
          id={listId}
          label={commands.length ? tr('chat.chatComposer.command') : tr('chat.chatComposer.files')}
          rows={rows}
          pick={at}
          choose={choose}
          note={
            !commands.length && files?.truncated ? tr('chat.chatComposer.moreFiles') : undefined
          }
        />
      )}
      {panel === 'model' && <ModelPanel {...panelProps} />}
      {panel === 'effort' && <EffortPanel {...panelProps} />}
      {panel === 'mode' && <ModePanel {...panelProps} />}
      {panel === 'usage' && <UsagePanel chat={chat} close={close} />}
      {panel === 'context' && <ContextPanel chat={chat} close={close} />}
      {panel === 'agents' && <AgentsPanel chat={chat} close={close} />}
      {panel === 'folder' && <FolderPanel {...panelProps} />}
      {panel === 'branch' && <BranchPanel {...panelProps} />}
      <ChatTodos todos={chat.todos} working={working} />
      <ChatAttached attachments={attachments} error={attach.error} remove={attach.remove} />
      <textarea
        ref={box}
        aria-label={tr('chat.chatComposer.prompt')}
        rows={2}
        value={draft}
        disabled={ended}
        placeholder={
          ended
            ? tr('chat.chatComposer.thisChatHasEnded')
            : offline
              ? tr('chat.chatComposer.connectionLostReconnectToSend')
              : working
                ? tr('chat.chatComposer.continueInstructionCanBeSent')
                : tr('chat.chatComposer.tellTheDachsWhatTo')
        }
        aria-expanded={rows.length > 0}
        aria-controls={rows.length ? listId : undefined}
        aria-activedescendant={rows.length ? `${listId}-${at}` : undefined}
        onChange={(e) => {
          setDraft(e.target.value);
          setCaret(e.target.selectionStart);
          setRecall(null);
          setPick(0);
        }}
        onSelect={(e) => setCaret(e.currentTarget.selectionStart)}
        onPaste={(e) => {
          const image = Array.from(e.clipboardData.files).some((f) => f.type.startsWith('image/'));
          if (!image) return;
          e.preventDefault();
          void attach.pasteImage();
        }}
        onKeyDown={(e) => {
          // Keys never act while an input method is composing.
          if (e.nativeEvent.isComposing) return;
          if (rows.length) {
            if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              setPick((at + (e.key === 'ArrowDown' ? 1 : rows.length - 1)) % rows.length);
              return;
            }
            if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
              e.preventDefault();
              choose(at);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              setDismissed(draft);
              return;
            }
          }
          const arrow = e.key === 'ArrowUp' || e.key === 'ArrowDown';
          if (arrow && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
            const { value, selectionStart: from, selectionEnd: to } = e.currentTarget;
            const sent = sentTexts(chat.items);
            const next = recallStep(sent, recall, { text: value, from, to }, e.key === 'ArrowUp');
            if (next) {
              e.preventDefault();
              setDraft(next.text);
              setRecall(next.recall);
              // A recalled command is words to send again, not a search of the command list.
              setDismissed(next.text);
              return;
            }
          }
          // Enter sends; Shift+Enter is a new line.
          if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            void submit();
          }
        }}
      />
      <div className="chat-composer-row">
        <button
          type="button"
          className="chat-icon"
          aria-label={tr('chat.chatComposer.fileAttachment')}
          title={tr('chat.chatComposer.fileAttachmentDragAndDrop')}
          disabled={ended}
          onClick={() => void attach.pick()}
        >
          +
        </button>
        <button
          type="button"
          className="chat-icon"
          aria-label={tr('chat.chatComposer.command')}
          title={tr('chat.chatComposer.command2')}
          // A command is the whole message: one begun over words already typed would lose them.
          disabled={ended || !chat.offers.commands.length || !!draft.trim()}
          onClick={() => begin('/')}
        >
          /
        </button>
        <button
          type="button"
          className="chat-icon"
          aria-label={tr('chat.chatComposer.nameAFile')}
          title={tr('chat.chatComposer.nameAFile2')}
          disabled={ended || offline}
          onClick={() => begin('@')}
        >
          @
        </button>
        {known && chip('agents', agentsText, agentsText)}
        <span className="chat-spacer" />
        {chat.permissionMode &&
          chip(
            'mode',
            tr('chat.chatComposer.permissionMode', { value1: modeLabel(chat.permissionMode) }),
            <span className={risky ? 'chat-risky' : undefined}>
              {modeLabel(chat.permissionMode)}
            </span>,
          )}
        {shortLimit &&
          chip(
            'usage',
            tr('chat.chatComposer.usage', {
              value1: limitLabel(shortLimit.name),
              value2: Math.round(shortLimit.percent),
            }),
            `${limitLabel(shortLimit.name)} ${Math.round(shortLimit.percent)}%`,
          )}
        {chat.context &&
          chip(
            'context',
            tr('chat.chatComposer.contextUsed', { percentage: chat.context.percentage }),
            <>
              <ContextRing percentage={chat.context.percentage} />
              {chat.context.percentage}%
            </>,
          )}
        {(chat.model || chat.chosen) &&
          chip(
            'model',
            tr('chat.chatComposer.model', { value1: modelLabel(chat) }),
            modelLabel(chat),
          )}
        {efforts &&
          chip('effort', level ? tr('chat.chatComposer.effort', { level }) : effort, effort)}
        {working && empty ? (
          <button
            type="button"
            className="primary chat-send"
            aria-label={tr('chat.chatComposer.stopTask')}
            title={tr('chat.chatComposer.stopTask')}
            disabled={chat.stopping}
            onClick={() => void session.interrupt()}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <rect x="4" y="4" width="8" height="8" rx="1" />
            </svg>
          </button>
        ) : (
          <button
            type="submit"
            className="primary chat-send"
            aria-label={tr('chat.chatComposer.send')}
            title={tr('chat.chatComposer.sendEnter')}
            disabled={!canSend(chat) || empty}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              <path d="M8 13V3M3.5 7.5 8 3l4.5 4.5" />
            </svg>
          </button>
        )}
      </div>
      <WorkChips
        session={session}
        chat={chat}
        open={panel === 'folder' || panel === 'branch' ? panel : null}
        toggle={toggle}
      />
    </form>
  );
}
