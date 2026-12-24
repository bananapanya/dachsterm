import { tr } from '../../lib/i18n';
import { TerminalDecoder } from '../../lib/encoding';
import { DirectoryHookInstaller, ReplayHookScrubber } from './directoryHook';
import { terminalPreferences } from './preferences';
import { shellHook } from './shellHook';
import { KittyKeyboard, modifiedEnter } from './kittyKeyboard';
import { ProgramStatus } from './programStatus';
import { LocalAgentLink } from './localTabAgents';
import { PaneView } from './paneView';
import { AgentSignQueue } from './agentSign';
import { InputQueue } from './inputQueue';
import { InbandTransfer } from './inbandTransfer';
import { capabilities } from './sessionKind';
import { createScreen, type TerminalScreen } from './terminalScreen';
import type { SessionState } from './sessionTypes';
import { sessionEvent, type SessionMessage } from './terminalFrame';
export type { LocalCatalog, LocalTarget, SessionState } from './sessionTypes';
import { podTransport, remoteTransport, type TerminalTransport } from './transport';
import { Channel } from '@tauri-apps/api/core';
import {
  call,
  errorText,
  type PodTerminalLaunch,
  type Profile,
  type TerminalLaunch,
} from '../../lib/ipc';
import { applyTerminalFont, terminalTheme } from '../../themes/adapters/xterm';
import type { ThemeDefinition } from '../../themes/contract';
export class TerminalSession {
  followDirectory?: boolean;
  /** Where the local file panel was, since switching tabs remounts it. */
  private lastFileLocation?: string;
  fileLocation() {
    return this.lastFileLocation;
  }
  rememberFileLocation(path: string) {
    this.lastFileLocation = path;
  }
  private autoDirectoryHook = false;
  readonly directoryHookInstaller = new DirectoryHookInstaller({
    terminal: () => this.terminal,
    connected: () => this.current.status === 'connected',
    directory: () => this.current.directory,
    mode: () => {
      // tmux may reattach to a pane where a program runs, so nothing may ever be typed there.
      // A Kubernetes session's shell is hidden, and nothing is typed into a shell nobody sees.
      const { tmuxSession, workspace } = this.profile;
      if (tmuxSession || workspace === 'kubernetes') return 'none';
      return this.transport.directory;
    },
    supportsHook: () =>
      call<boolean>('terminal_supports_directory_hook', { id: this.connectionId }),
    hook: () => shellHook({ guide: terminalPreferences().programGuide, git: this.gitHook }),
    type: (data) => this.sendOwn(data),
    write: (data) => this.terminal.write(data),
    report: (status) => this.update({ ...this.current, directoryHook: status }),
  });
  wantsDirectoryFollow() {
    return this.followDirectory ?? terminalPreferences().followDirectory;
  }
  /** The connection's HTTPS Git helper line (DX.12), typed with the hook. */
  private gitHook?: string;
  /** One hook carries folder reports (also used by Git status), program notices and the Git helper. */
  private wantsShellHook() {
    const { programGuide, gitStatus, promptBranch } = terminalPreferences();
    const branch = promptBranch !== 'off';
    return !!this.gitHook || this.wantsDirectoryFollow() || programGuide || gitStatus || branch;
  }
  /** tmux gets the helper from its start command instead, since nothing is typed there. */
  private async loadGitHook(id: string) {
    const { forwardGitCredentials, tmuxSession } = this.profile;
    const asks = forwardGitCredentials && !tmuxSession && this.transport.gitCredentials;
    const hook =
      asks && (await call<string | null>('git_credential_shell', { id }).catch(() => null));
    if (id === this.connectionId) this.gitHook = hook || undefined;
  }
  setFollowDirectory(value: boolean) {
    this.followDirectory = value;
    if (value && this.autoDirectoryHook && this.current.status === 'connected')
      void this.directoryHookInstaller.install();
  }
  /** The typed hook is Bash and Zsh text, and tmux owns the prompt. */
  get canTypeDirectoryHook() {
    return this.transport.typedHook && !this.profile.tmuxSession;
  }
  typeDirectoryHook() {
    this.directoryHookInstaller.cancel();
    this.sendOwn(
      shellHook({ guide: terminalPreferences().programGuide, git: this.gitHook }) + '\r',
    );
    this.terminal.focus();
  }
  readonly tabId = crypto.randomUUID();
  connectionId: string = crypto.randomUUID();
  /** No connection of this tab has opened yet, so its terminal has nothing to read. */
  neverConnected = true;
  private screen?: TerminalScreen;
  private readonly keyboard = new KittyKeyboard();
  readonly programStatus = new ProgramStatus();
  readonly localAgent = new LocalAgentLink(this.programStatus);
  readonly agentSign = new AgentSignQueue(this);
  readonly view = new PaneView();
  readonly inband = new InbandTransfer(this);
  /**
   * The xterm and what reads it, made on first use. A tab of a kind without a terminal (FTP) is
   * never asked for it, so it never makes one.
   */
  private drawn() {
    this.screen ??= createScreen(this.theme, {
      transport: () => this.transport,
      keyboard: this.keyboard,
      programStatus: this.programStatus,
      tabId: this.tabId,
      sessionName: () => this.profile.name,
      connectionId: () => this.connectionId,
      replaying: () => this.replaying,
      target: () => ({ profileId: this.profile.id || null, tags: this.profile.tags ?? [] }),
      notice: (message) => this.notice(message),
      copy: (text) => this.copyText(text),
      send: (data) => this.send(data),
      sendOwn: (data) => this.sendOwn(data),
      directory: (path) => this.setDirectory(path),
      program: (guideProgram) => {
        const guideRun = (this.current.guideRun ?? 0) + 1;
        if (this.transport.programGuide) this.update({ ...this.current, guideProgram, guideRun });
      },
      show: (patch) => this.update({ ...this.current, ...patch }),
      resized: (cols, rows) => {
        if (this.current.status === 'connected') this.resizeRemote(this.connectionId, cols, rows);
      },
    });
    return this.screen;
  }
  /** Draws now when the transport's kind has a terminal, so output has somewhere to go. */
  private drawIfTerminal() {
    if (capabilities(this.transport).terminal) this.drawn();
  }
  get terminal() {
    return this.drawn().terminal;
  }
  get fit() {
    return this.drawn().fit;
  }
  get search() {
    return this.drawn().search;
  }
  get highlighter() {
    return this.drawn().highlighter;
  }
  enterSequence(event: KeyboardEvent) {
    const flags = this.keyboard.flags(this.terminal.buffer.active.type);
    return modifiedEnter(event, flags, this.keyboard.otherKeys);
  }
  useOptionAsMeta(value: boolean) {
    this.terminal.options.macOptionIsMeta = value;
  }
  copyText(text: string) {
    void call('clipboard_write_text', { text }).catch((e) => this.notice(errorText(e)));
  }
  private listeners = new Set<() => void>();
  private current: SessionState = {
    status: 'connecting',
    message: { key: 'ssh.preparing' },
    hostKey: null,
  };
  disposed = false;
  private pending = false;
  private readonly input = new InputQueue({
    send: (data, group) => this.transport.input(this.connectionId, data, group),
    notice: (message) => this.notice(message),
    disposed: () => this.disposed,
  });
  private replaying = false;
  private readonly replayScrubber = new ReplayHookScrubber();
  private channel?: Channel<SessionMessage>;
  private transport: TerminalTransport;
  constructor(
    public profile: Profile,
    private theme: ThemeDefinition,
    readonly onConnected: () => void,
    /** How the tab reaches its shell. A saved connection's when absent. */
    transport?: TerminalTransport,
  ) {
    this.transport = transport ?? remoteTransport(profile);
    this.drawIfTerminal();
  }
  get kind() {
    return this.transport.kind;
  }
  get localTarget() {
    return this.transport.localTarget;
  }
  get podTerminal() {
    return this.transport.podLaunch;
  }
  /** Points a cut pod shell at the workload's new pod before `reconnect`. */
  retargetPod(launch: PodTerminalLaunch) {
    if (this.transport.kind === 'pod') this.transport = podTransport(launch);
  }
  private resizeRemote(id: string, cols: number, rows: number) {
    void this.transport.resize?.(id, cols, rows).catch((e) => this.notice(errorText(e)));
  }
  private setDirectory(path: string) {
    if (this.current.directory !== path)
      this.update({ ...this.current, directory: path, directoryHook: undefined });
  }
  /** tmux owns the prompt, so its folder is asked for at moments the user acts, not polled. */
  async syncTmuxDirectory() {
    const id = this.connectionId;
    if (!this.profile.tmuxSession || this.current.status !== 'connected') return;
    if (!this.wantsDirectoryFollow()) return;
    const path = await call<string | null>('tmux_current_path', { id }).catch(() => null);
    if (path && id === this.connectionId) this.setDirectory(path);
  }
  closeServerLink() {
    this.update({ ...this.current, serverLink: undefined });
  }
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.current;
  private update(state: SessionState) {
    this.current = state;
    this.listeners.forEach((fn) => fn());
  }
  /** The same again tells nothing new: a binary file on screen gives one for each frame. */
  notice(message: string) {
    if (this.current.message !== message) this.update({ ...this.current, message });
  }
  applyTheme(theme: ThemeDefinition, transparent?: boolean) {
    this.theme = theme;
    this.terminal.options.theme = terminalTheme(theme, transparent);
    applyTerminalFont(this.terminal, theme);
    this.highlighter.setTheme(theme);
  }
  configure(fontSize: number, scrollback: number) {
    if (this.terminal.options.fontSize !== fontSize) this.terminal.options.fontSize = fontSize;
    if (this.terminal.options.scrollback !== scrollback)
      this.terminal.options.scrollback = scrollback;
  }
  async connect(secret: string | null, remember = false, launch?: TerminalLaunch) {
    if (this.pending || this.disposed) return;
    this.pending = true;
    this.autoDirectoryHook = true;
    const id = this.connectionId;
    this.channel = new Channel<SessionMessage>();
    this.bindEvents(this.channel, id);
    // A tab without a terminal sends xterm's default size, which its transport does not use.
    const { cols, rows } = this.screen?.terminal ?? { cols: 80, rows: 24 };
    try {
      await this.transport.open({
        id,
        profile: this.profile,
        secret,
        remember,
        launch,
        cols,
        rows,
        onEvent: this.channel,
      });
    } catch (e) {
      this.update({ status: 'error', message: errorText(e), hostKey: null });
    } finally {
      this.pending = false;
      if (this.disposed) await this.transport.close(id).catch(() => {});
    }
  }
  private bindEvents(channel: Channel<SessionMessage>, id: string) {
    const decoder = new TerminalDecoder(this.profile.encoding ?? 'utf-8');
    channel.onmessage = (message) => {
      if (this.disposed || this.connectionId !== id) return;
      const event = sessionEvent(message);
      if (event.type === 'replay') {
        if (event.active) {
          this.replaying = true;
          this.update({ ...this.current, replaying: true });
        } else {
          // xterm parses asynchronously. Resume input only after the last replay
          // byte, so historical DSR/DA queries cannot write responses to the shell.
          this.terminal.write(this.replayScrubber.flush(), () => {
            if (this.disposed || this.connectionId !== id) return;
            this.highlighter.finishReplay();
            this.replaying = false;
            this.update({ ...this.current, replaying: false });
          });
        }
      } else if (event.type === 'data') {
        this.highlighter.output(event.bytes.length);
        const text = decoder.push(event.bytes);
        if (text.includes('\uFFFD'))
          this.notice(tr('terminal.session.someCharactersHaveBeenReplaced'));
        const shown = this.replaying ? this.replayScrubber.push(text) : text;
        this.terminal.write(this.directoryHookInstaller.filter.push(shown), () => {
          this.directoryHookInstaller.noteOutput();
          void this.transport.ack(id, event.seq).catch(() => {});
        });
      } else if (event.type === 'authPrompt')
        this.update({
          ...this.current,
          authPrompt: event,
          message: { key: 'ssh.needReply' },
        });
      else if (event.type === 'agentSign' || event.type === 'gitCredential')
        this.agentSign.add(event, id);
      else if (event.type === 'agentNotice') this.notice(event.message);
      else if (event.type === 'inband') this.inband.update(event);
      else if (event.type === 'hostKey')
        this.update({
          status: 'trust',
          message: { key: 'ssh.needTrust' },
          hostKey: event,
        });
      else {
        this.update({
          ...this.current,
          status: event.status,
          message: event.message,
          hostKey: null,
          authPrompt: null,
          guideProgram: null,
        });
        if (event.status === 'closed' || event.status === 'error') {
          this.programStatus.programEnded();
          this.localAgent.follow(null);
        }
        if (event.status === 'connected') {
          this.neverConnected = false;
          this.localAgent.follow(this.transport.agentEstimate ? id : null);
          const screen = this.screen?.terminal;
          if (screen) this.resizeRemote(id, screen.cols, screen.rows);
          this.onConnected();
          void this.loadGitHook(id).then(() => {
            if (this.autoDirectoryHook && this.wantsShellHook())
              void this.directoryHookInstaller.install();
          });
        }
      }
    };
  }
  async attach(id: string, cols: number, rows: number) {
    this.connectionId = id;
    this.neverConnected = false;
    this.terminal.resize(cols, rows);
    this.channel = new Channel<SessionMessage>();
    this.bindEvents(this.channel, id);
    await call('attach_terminal', { id, onEvent: this.channel });
    await this.loadGitHook(id);
  }
  release() {
    this.disposed = true;
    this.localAgent.follow(null);
    this.directoryHookInstaller.cancel();
    this.input.clear();
    this.screen?.highlighter.dispose();
    this.screen?.terminal.dispose();
    this.listeners.clear();
  }
  async trust(accept: boolean) {
    try {
      const challenge = this.current.hostKey?.challenge;
      if (!challenge) return;
      await call('trust_host', { id: this.connectionId, accept, challenge });
      if (this.current.hostKey?.challenge === challenge)
        this.update({
          ...this.current,
          hostKey: null,
          message: { key: accept ? 'ssh.savingKey' : 'ssh.cancelling' },
        });
    } catch (e) {
      this.notice(errorText(e));
    }
  }
  /** What the user typed or pasted. It also reaches the other terminals of the input group. */
  send(data: string) {
    this.enqueue(data, true);
  }
  /**
   * What the app or the terminal itself puts in for this shell: answers to the program, hooks
   * and lines the app types. Never shared with the input group, where it would land on other
   * command lines as text.
   */
  sendOwn(data: string) {
    this.enqueue(data, false);
  }
  private enqueue(data: string, group: boolean) {
    if (this.current.status !== 'connected' || this.replaying) return;
    this.directoryHookInstaller.noteInput();
    this.input.push(data, group);
  }
  async disconnect() {
    await this.transport.close(this.connectionId).catch((e) => this.notice(errorText(e)));
  }
  async reconnect(secret: string | null, profile: Profile, remember = false) {
    if (!['closed', 'error'].includes(this.current.status)) return;
    this.connectionId = crypto.randomUUID();
    this.profile = profile;
    this.transport = this.transport.reopen(profile);
    // An edited saved connection may now be SSH where it was FTP.
    this.drawIfTerminal();
    this.input.clear();
    this.directoryHookInstaller.cancel();
    this.screen?.terminal.reset();
    this.screen?.highlighter.refreshRules();
    this.keyboard.reset();
    this.programStatus.reset();
    this.screen?.terminal.writeln(tr('terminal.session.newConnectionPreviousCommandsWill'));
    this.update({ status: 'connecting', message: { key: 'ssh.reconnecting' }, hostKey: null });
    await this.connect(secret, remember);
  }
  dispose() {
    this.release();
    void this.disconnect();
  }
}
