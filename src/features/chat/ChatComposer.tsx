import { tr } from '../../lib/i18n';
import { useEffect, useId, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react';
import { call } from '../../lib/ipc';
import { requestSettings } from '../../lib/settingsRequest';
import { ChatAttached } from './ChatAttached';
import { ChatChips, ChatPanel, type Panel } from './ChatChips';
import { appendDraft } from './chatDraft';
import type { AppCommandId } from './chatCommands';
import { otherWay, useChatPrefs, type SendWay } from './chatPrefs';
import type { ChatSession } from './chatSession';
import { canSend, type ChatState } from './chatState';
import { ChatQueued } from './ChatQueued';
import { SendButtons } from './ChatSendButtons';
import { ChatSuggest } from './ChatSuggest';
import { ChatTodos } from './ChatTodos';
import { WorkChips } from './ChatWork';
import { recallStep, sentTexts, type Recall } from './promptHistory';
import { chatTranscript } from './chatText';
import { useAttachments } from './useAttachments';
import { usePromptList } from './usePromptList';
import './chatWork.css';

/** What the chat's tab does for it. A chat in a window of its own has none of it. */
export type ChatTabActions = {
  /** Opens another chat in the same place and folder. */
  again: () => void;
  /** Starts a new conversation in the tab's place; the one it had stays among the past chats. */
  anew: () => void;
};

/**
 * The prompt box with its controls, as an editor's chat has them: commands and files to name,
 * subagents, permission mode, usage, context, model and effort, send or stop, and under them
 * where the agent works.
 */
export function ChatComposer({
  session,
  chat,
  tab,
}: {
  session: ChatSession;
  chat: ChatState;
  tab?: ChatTabActions;
}) {
  const prefs = useChatPrefs();
  const { git } = useSyncExternalStore(session.work.subscribe, session.work.snapshot);
  const [draft, setDraft] = useState(session.view.draft);
  /** Where the caret is, which says whether a file is being named. */
  const [caret, setCaret] = useState(draft.length);
  /** Going back through what was sent, with the arrow keys. Typing ends it. */
  const [recall, setRecall] = useState<Recall | null>(null);
  const [panel, setPanel] = useState<Panel | null>(null);
  const [pick, setPick] = useState(0);
  const [dismissed, setDismissed] = useState('');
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
  const source = { chat, program: session.program, git: !!git, tab: !!tab };
  const list = usePromptList(session, source, { draft, caret, hidden: dismissed === draft });
  const { rows } = list;
  const at = Math.min(pick, rows.length - 1);

  const toggle = (next: Panel) => setPanel((open) => (open === next ? null : next));
  const close = () => setPanel(null);
  const submit = async (way: SendWay = prefs.whileWorking) => {
    const text = draft;
    const sending = attachments;
    if (empty || !canSend(chat)) return;
    setRecall(null);
    setDraft('');
    attach.set([]);
    if (!(await session.queue.submit(text, sending, way))) {
      // What was typed or attached while it was being sent stays, after what comes back.
      setDraft((typed) => (typed ? `${text}\n\n${typed}` : text));
      attach.set((added) => [...sending, ...added]);
    }
  };
  /** What the chat does itself for a command, instead of sending it to the agent. */
  const command = (id: AppCommandId) => {
    setDraft('');
    switch (id) {
      case 'new':
        return tab?.again();
      case 'clear':
        return tab?.anew();
      case 'permissions':
        return setPanel('mode');
      case 'find':
        return session.view.set({ find: true });
      case 'settings':
        return requestSettings({ section: 'agents' });
      case 'copy':
        return void call('clipboard_write_text', { text: chatTranscript(chat) }).then(() =>
          session.notice(tr('chat.chatCommands.copied'), 'info'),
        );
      default:
        return setPanel(id);
    }
  };
  const choose = (index: number) => {
    setPick(0);
    box.current?.focus();
    const chosen = list.choice(index);
    if (!chosen) return;
    if (chosen.kind === 'command') return command(chosen.id);
    if (chosen.caret !== undefined) caretNext.current = chosen.caret;
    setDraft(chosen.text);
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
          label={list.label}
          rows={rows}
          pick={at}
          choose={choose}
          note={list.note}
        />
      )}
      <ChatPanel
        panel={panel}
        session={session}
        chat={chat}
        settings={!!tab}
        send={(way) => void submit(way)}
        close={close}
      />
      <ChatTodos todos={chat.todos} working={working} />
      <ChatQueued
        queue={session.queue}
        phase={chat.phase}
        edit={(message) => {
          setDraft((typed) => appendDraft(typed, message.text));
          attach.set((added) => [...message.attachments, ...added]);
          setGiven((n) => n + 1);
        }}
      />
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
          // Shift+Enter is a new line. Enter sends, unless the user keeps it for new lines too.
          if (e.key !== 'Enter' || e.shiftKey) return;
          const mod = e.ctrlKey || e.metaKey;
          const plain = prefs.sendKey === 'enter';
          if (!plain && !mod) return;
          e.preventDefault();
          const way = prefs.whileWorking;
          void submit(plain && mod ? otherWay(way) : way);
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
          disabled={ended || !!draft.trim()}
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
        <ChatChips session={session} chat={chat} open={panel} toggle={toggle} />
        <SendButtons
          working={working}
          stopping={chat.stopping}
          empty={empty}
          can={canSend(chat)}
          choosing={panel === 'send'}
          choose={() => toggle('send')}
          stop={() => void session.interrupt()}
        />
      </div>
      <WorkChips
        session={session}
        chat={chat}
        git={git}
        open={panel === 'folder' || panel === 'branch' || panel === 'view' ? panel : null}
        toggle={toggle}
      />
    </form>
  );
}
