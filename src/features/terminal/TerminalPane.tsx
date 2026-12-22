import { tr } from '../../lib/i18n';
import { useTranslation } from '../../lib/i18n';
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import '@xterm/xterm/css/xterm.css';
import type { ThemeDefinition } from '../../themes/contract';
import { hasTransparentBackground, subscribeAppearance } from '../../themes/appearance';
import { useThemeFontLoads } from '../../themes/themeFonts';
import type { TerminalSession } from './session';
import { clipboardText } from '../../lib/clipboardText';
import { call, errorText } from '../../lib/ipc';
import { AuthPromptCard, HostKeyCard } from '../../components/ConnectionCards';
import { EndedCard } from '../../components/EndedCard';
import { SessionLogDialog } from './SessionLog';
import { TerminalSearch } from './TerminalSearch';
import { usePaneView } from './paneView';
import { capabilities } from './sessionKind';
import { attachFontSizeWheel } from './fontWheel';
import { attachHangulInput } from './hangulInput';
import { afterRendererResumes, throttleTrailing } from './fitThrottle';
import { PasteConfirm } from './PasteConfirm';
import { handlePromptJumpKey } from './commandMarks';
import { FailedCommandMarks } from './FailedCommandMarks';
import { PromptAttachConfirm } from './PromptAttachConfirm';
import { usePromptAttachments } from './usePromptAttachments';
import { useInputReach } from './broadcastStatus';
import {
  isMacPlatform,
  needsPasteConfirmation,
  useTerminalDisplay,
  useTerminalPreferences,
} from './preferences';
import { CtrlVPaste } from './ctrlVPaste';
import { AgentSignCard } from './AgentSignCard';
import { GitCredentialCard } from './GitCredentialCard';
import { currentSign } from './agentSign';
import { EditSaveCard } from './EditSaveCard';
import { InbandCard } from './InbandCard';
import { editSaves, useEditSavePrompt } from './editSave';
const FIT_INTERVAL_MS = 60;
const hasImage = (data: DataTransfer | null) =>
  Array.from(data?.items ?? []).some((item) => item.type.startsWith('image/'));
function fitTerminal(session: TerminalSession) {
  const buffer = session.terminal.buffer.active;
  const atBottom = buffer.viewportY >= buffer.baseY;
  session.fit.fit();
  // A split/zoom resize should follow output if the user was already at the end.
  // Preserve deliberate scrollback positions in all other cases.
  if (atBottom) session.terminal.scrollToBottom();
}
export function TerminalPane({
  session,
  active,
  focused = active,
  theme,
  reconnect,
  close,
  edit,
  children,
}: {
  session: TerminalSession;
  active: boolean;
  focused?: boolean;
  theme: ThemeDefinition;
  reconnect: () => void;
  /** Closes the tab, offered when the connection has ended. */
  close?: () => void;
  /** Edits the saved connection, offered when it could not be opened. */
  edit?: () => void;
  /** Overlays from other features, placed over the terminal. */
  children?: ReactNode;
}) {
  const host = useRef<HTMLDivElement>(null);
  const state = useSyncExternalStore(session.subscribe, session.snapshot);
  const t = useTranslation();
  const detail = t.render(state.message);
  const view = usePaneView(session.view);
  const signs = useSyncExternalStore(session.agentSign.subscribe, session.agentSign.snapshot);
  const editSave = useEditSavePrompt(session);
  const { fontSize, scrollback } = useTerminalDisplay();
  const [paste, setPaste] = useState<{ id: string; text: string } | null>(null);
  const preferences = useTerminalPreferences();
  const transparent = useSyncExternalStore(subscribeAppearance, hasTransparentBackground);
  const fontLoads = useThemeFontLoads();
  const reach = useInputReach(session.connectionId);
  const pane = useRef<HTMLElement>(null);
  const attachments = usePromptAttachments(session, active, pane);
  const { attachImage, attachable } = attachments;
  const ctrlV = useMemo(() => new CtrlVPaste(() => session.send('')), [session]);
  const pasteClipboard = useCallback(async () => {
    const id = session.connectionId;
    if (session.snapshot().status !== 'connected') return;
    try {
      const text = await clipboardText();
      if (id !== session.connectionId || session.snapshot().status !== 'connected') return;
      if (!text) await attachImage();
      else if (needsPasteConfirmation(text)) setPaste({ id, text });
      else {
        session.terminal.paste(text);
        session.terminal.focus();
      }
    } catch (e) {
      session.notice(errorText(e));
    }
  }, [attachImage, session]);
  useEffect(() => {
    const element = host.current!;
    if (!session.terminal.element) {
      session.terminal.open(element);
      // WebKit's inline predictions compose over the helper textarea's whole text, which xterm then
      // sends again as input and corrupts the command line.
      session.terminal.textarea?.setAttribute('writingsuggestions', 'false');
    } else element.appendChild(session.terminal.element);
    let cancelFit = () => {};
    const fit = throttleTrailing(() => {
      cancelFit();
      cancelFit = afterRendererResumes(() => {
        if (element.clientWidth && element.clientHeight) fitTerminal(session);
      });
    }, FIT_INTERVAL_MS);
    const observer = new ResizeObserver(() => fit.call());
    observer.observe(element);
    const intercept = (event: ClipboardEvent) => {
      const text = event.clipboardData?.getData('text/plain');
      const image = !text && hasImage(event.clipboardData);
      const fromKey = ctrlV.paste(image && attachable);
      if (fromKey) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (fromKey === 'image') void attachImage();
        return;
      }
      if (image || (text && needsPasteConfirmation(text))) {
        event.preventDefault();
        event.stopImmediatePropagation();
        if (image) void attachImage();
        else if (text) setPaste({ id: session.connectionId, text });
      }
    };
    element.addEventListener('paste', intercept, true);
    const seen = () => session.programStatus.acknowledge();
    element.addEventListener('focusin', seen);
    const detachHangul = attachHangulInput(session.terminal, element);
    const detachWheel = attachFontSizeWheel(element, () =>
      session.notice(tr('terminal.terminalPane.failedToSaveTerminalSettings')),
    );
    return () => {
      observer.disconnect();
      fit.cancel();
      cancelFit();
      element.removeEventListener('paste', intercept, true);
      element.removeEventListener('focusin', seen);
      detachWheel();
      detachHangul();
    };
  }, [attachImage, attachable, ctrlV, session]);
  useEffect(() => {
    const element = host.current!;
    const copy = () => {
      const selected = session.terminal.getSelection();
      if (selected) session.copyText(selected);
    };
    const mouseup = (event: MouseEvent) => {
      if (event.button === 0 && preferences.copyOnSelect) copy();
    };
    const context = (event: MouseEvent) => {
      // A TUI owns mouse reporting unless Shift explicitly overrides it.
      if (
        !preferences.rightClickPaste ||
        (session.terminal.modes.mouseTrackingMode !== 'none' && !event.shiftKey)
      )
        return;
      event.preventDefault();
      void pasteClipboard();
    };
    session.terminal.attachCustomKeyEventHandler((event) => {
      // WebKit follows an Escape pressed elsewhere, such as one that closed a search and gave the
      // terminal the focus, with a keypress here. Its own Escape the terminal sends on the keydown.
      if (event.type === 'keypress' && event.key === 'Escape') return false;
      if (event.type !== 'keydown' || event.isComposing) return true;
      const enter = session.enterSequence(event);
      if (enter) {
        event.preventDefault();
        session.send(enter);
        return false;
      }
      if (handlePromptJumpKey(session.terminal, event)) return false;
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyC') {
        event.preventDefault();
        copy();
        return false;
      }
      if (ctrlV.keydown(event, isMacPlatform)) return false;
      if (
        ((event.ctrlKey || event.metaKey) && event.shiftKey && event.code === 'KeyV') ||
        (event.shiftKey && event.code === 'Insert')
      ) {
        event.preventDefault();
        void pasteClipboard();
        return false;
      }
      if (
        preferences.backspace === 'bs' &&
        event.key === 'Backspace' &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.metaKey
      ) {
        event.preventDefault();
        session.send('\x08');
        return false;
      }
      return true;
    });
    element.addEventListener('mouseup', mouseup);
    element.addEventListener('contextmenu', context);
    return () => {
      session.terminal.attachCustomKeyEventHandler(() => true);
      element.removeEventListener('mouseup', mouseup);
      element.removeEventListener('contextmenu', context);
    };
  }, [session, preferences, pasteClipboard, ctrlV]);
  useEffect(() => {
    session.useOptionAsMeta(preferences.macOptionAsMeta);
  }, [session, preferences.macOptionAsMeta]);
  useEffect(() => {
    session.applyTheme(theme, transparent);
  }, [session, theme, transparent, fontLoads]);
  useEffect(() => {
    session.configure(fontSize, scrollback);
    // A theme's typeface changes the cell size too, again once a bundled face has arrived.
    if (active) return afterRendererResumes(() => fitTerminal(session));
  }, [session, active, fontSize, scrollback, theme, fontLoads]);
  useEffect(() => {
    // Visibility is shared by all split panes; keyboard ownership is not.
    // Keep focus in a pane's search/select controls when the user chooses them.
    // Separate from the effect above: changing the font size must not move focus.
    if (
      active &&
      focused &&
      !host.current?.closest('.terminal-pane')?.contains(document.activeElement)
    )
      session.terminal.focus();
  }, [session, active, focused]);
  const ended = ['closed', 'error'].includes(state.status);
  const sign = state.status === 'connected' ? currentSign(signs, session.connectionId) : null;
  // Answering a card removes the button that had the focus, and typing would then go nowhere.
  const asking = !!(state.hostKey || state.authPrompt || sign || ended);
  useEffect(() => {
    if (active && focused && !asking && document.activeElement === document.body)
      session.terminal.focus();
  }, [session, active, focused, asking]);
  return (
    <section
      ref={pane}
      className="terminal-pane"
      data-connection-id={session.connectionId}
      hidden={!active}
      aria-label={t('ssh.terminal', { name: session.profile.name })}
    >
      {/* The status bar shows the focused pane; this keeps every pane's state for screen readers. */}
      <div className="connection-message sr-only" role="status">
        {detail}{' '}
        <span className="encoding-badge">{session.profile.encoding?.toUpperCase() ?? 'UTF-8'}</span>
        {session.profile.tmuxSession && (
          <span className="encoding-badge">tmux {session.profile.tmuxSession}</span>
        )}
      </div>
      {view.search && <TerminalSearch session={session} />}
      {view.log && capabilities(session).log && (
        <SessionLogDialog
          session={session}
          connected={state.status === 'connected'}
          close={() => session.view.set({ log: false })}
        />
      )}
      {ended && !state.hostKey && (
        <EndedCard
          message={detail}
          reconnect={reconnect}
          close={close}
          edit={edit}
          failed={session.neverConnected}
        />
      )}
      {state.hostKey && (
        <HostKeyCard request={state.hostKey} answer={(accept) => void session.trust(accept)} />
      )}
      {sign?.type === 'gitCredential' ? (
        <GitCredentialCard
          key={sign.request}
          request={sign}
          answer={(answer) => session.agentSign.answerCredential(sign, answer)}
        />
      ) : (
        sign && (
          <AgentSignCard
            key={sign.request}
            request={sign}
            answer={(answer) => session.agentSign.answer(sign, answer)}
          />
        )
      )}
      {!ended && <InbandCard transfer={session.inband} />}
      {/* A signature times out and a saved edit does not, so the saved edit waits its turn. */}
      {editSave && state.status === 'connected' && !sign && (
        <EditSaveCard
          key={`${editSave.id}:${editSave.status}`}
          edit={editSave}
          answer={(answer) => editSaves.answer(editSave, answer, session)}
        />
      )}
      {state.authPrompt && (
        <AuthPromptCard
          key={state.authPrompt.challenge}
          host={session.profile.host}
          prompt={state.authPrompt}
          reply={(responses) =>
            call('auth_reply', {
              id: session.connectionId,
              challenge: state.authPrompt?.challenge,
              responses,
            })
          }
          cancel={() => void session.disconnect()}
        />
      )}
      {paste !== null && paste.id === session.connectionId && state.status === 'connected' && (
        <PasteConfirm
          text={paste.text}
          reach={reach}
          cancel={() => setPaste(null)}
          confirm={() => {
            session.terminal.paste(paste.text);
            session.terminal.focus();
            setPaste(null);
          }}
        />
      )}
      {attachments.pending && state.status === 'connected' && (
        <PromptAttachConfirm
          attachment={attachments.pending}
          server={`${session.profile.name} (${session.profile.host})`}
          cancel={attachments.cancel}
          confirm={attachments.confirm}
        />
      )}
      <div className="live-terminal" ref={host} />
      {active && <FailedCommandMarks key={session.tabId} session={session} />}
      {children}
    </section>
  );
}
