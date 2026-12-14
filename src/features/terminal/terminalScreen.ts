import { tr } from '../../lib/i18n';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import { SearchAddon } from '@xterm/addon-search';
import { terminalColorOptions, terminalFontFamily } from '../../themes/adapters/xterm';
import type { ThemeDefinition } from '../../themes/contract';
import type { GuideProgram } from './guideData';
import { Highlighter } from './highlighter';
import type { HighlightTarget } from './highlightRules';
import { attachTerminalIntegrations } from './integrations';
import type { KittyKeyboard } from './kittyKeyboard';
import { terminalDisplay } from './preferences';
import type { ProgramStatus } from './programStatus';
import type { SessionState } from './sessionTypes';
import { attachTerminalLinks } from './terminalLinks';
import { programNotifier } from './terminalNotify';
import { onTerminalInput } from './inputOrigin';
import type { TerminalTransport } from './transport';

/**
 * The xterm a tab draws in, and what reads it. Only a tab whose kind has a terminal makes one: an
 * FTP tab shows its files instead and never has a screen (U4).
 */
export type TerminalScreen = {
  terminal: Terminal;
  fit: FitAddon;
  search: SearchAddon;
  highlighter: Highlighter;
};

/** What a screen needs from the session that owns it. */
export type ScreenHost = {
  /** The session's transport now. Its abilities are read when the screen is made. */
  transport(): TerminalTransport;
  keyboard: KittyKeyboard;
  programStatus: ProgramStatus;
  tabId: string;
  sessionName(): string;
  connectionId(): string;
  replaying(): boolean;
  target(): HighlightTarget;
  notice(message: string): void;
  copy(text: string): void;
  /** Typed by the user. The session drops it while not connected or replaying. */
  send(data: string): void;
  /** Put in by the terminal or the app for this shell only, never for the input group. */
  sendOwn(data: string): void;
  directory(path: string): void;
  program(program: GuideProgram | null): void;
  /** A server address to offer, or highlighting paused by the output rate. */
  show(patch: Pick<SessionState, 'serverLink' | 'highlightPaused'>): void;
  resized(cols: number, rows: number): void;
};

export function createScreen(theme: ThemeDefinition, host: ScreenHost): TerminalScreen {
  const transport = host.transport();
  const terminal = new Terminal({
    ...terminalColorOptions(theme),
    fontFamily: terminalFontFamily(theme),
    ...terminalDisplay(),
    cursorBlink: true,
    screenReaderMode: true,
    // Decorations, which highlight rules color matches with, are a proposed API in xterm 6.
    allowProposedApi: true,
    reflowCursorLine: transport.consoleHost,
  });
  const fit = new FitAddon();
  const search = new SearchAddon();
  terminal.loadAddon(fit);
  terminal.loadAddon(search);
  // What the program notices and the highlight rules need to report an event to the user.
  const reporter = {
    terminal,
    sessionName: host.sessionName,
    tabId: host.tabId,
    connectionId: host.connectionId,
    replaying: host.replaying,
    notice: (message: string) => host.notice(message),
  };
  attachTerminalIntegrations(terminal, {
    windowsPaths: transport.windowsPaths,
    directory: (path) => host.directory(path),
    // Kept while the guide is off too, so turning it on shows a program already running.
    program: (program) => host.program(program),
    agent: !transport.agent
      ? undefined
      : {
          keyboard: host.keyboard,
          status: host.programStatus,
          replaying: host.replaying,
          copy: (text) => host.copy(text),
          notice: (message) => host.notice(message),
          tmuxMissing: () => host.notice(tr('terminal.session.tmuxIsNotAvailableOn')),
          attention: programNotifier(reporter),
        },
    respond: (data) => host.sendOwn(data),
  });
  if (transport.links)
    attachTerminalLinks(terminal, {
      remote: () => host.transport().links === 'remote',
      server: (serverLink) => host.show({ serverLink }),
      notice: (message) => host.notice(message),
    });
  const highlighter = new Highlighter(
    {
      ...reporter,
      target: host.target,
      send: (data) => host.sendOwn(data),
      paused: (highlightPaused) => host.show({ highlightPaused }),
    },
    theme,
  );
  onTerminalInput(terminal, (data, typed) => (typed ? host.send(data) : host.sendOwn(data)));
  terminal.onResize(({ cols, rows }) => host.resized(cols, rows));
  return { terminal, fit, search, highlighter };
}
