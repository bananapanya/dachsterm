import type { AgentProgram, AgentRun } from '../../lib/agentResume';
import { tr } from '../../lib/i18n';
import { validId } from './programIds';
import { TerminalSubagents } from './subagents';
/**
 * OSC 7501 Program Status Protocol, revision 0.4. A program reports what it is doing and the tab
 * shows it. Report contents come from the server, so they are checked in full before any record
 * changes and shown only as plain text. Nothing from a record is ever written back.
 */
export type ProgramState = 'idle' | 'working' | 'done' | 'blocked' | 'error';
export type ProgramKind = 'permission' | 'question' | 'auth';
export type ProgramRecord = {
  state: ProgramState;
  id: string;
  kind?: ProgramKind;
  app?: string;
  title?: string;
  msg?: string;
};
type Report = ProgramRecord | { state: 'clear'; id: string };
export type ProgramSummary = {
  state: Exclude<ProgramState, 'idle'>;
  kind?: ProgramKind;
  /** Plain text for a tooltip. Hidden and direction-control characters are already removed. */
  detail: string;
  /** Guessed from the agent's own files, since the program reports nothing to the terminal. */
  estimated?: boolean;
};
/** A state guessed for a program that reports nothing itself (AW.2, `localTabAgents.ts`). */
export type ProgramEstimate = { state: 'working' | 'blocked' | 'done'; detail: string };
/** Which agent conversation the tab runs, so it can be resumed later. */
export type AgentSessionRef = { program: AgentProgram; sessionId: string };

export const programStatusQueryReply = '\x1b]7501;?\x1b\\';
const states = new Set(['idle', 'working', 'done', 'blocked', 'error', 'clear']);
const kinds = new Set(['permission', 'question', 'auth']);
const maxSequence = 4096;
const maxKey = 16;
const maxRecords = 64;
const maxDetail = 200;
const textLimits = { msg: { encoded: 2732, decoded: 2048 }, title: { encoded: 256, decoded: 192 } };
const priority: Exclude<ProgramState, 'idle'>[] = ['blocked', 'error', 'working', 'done'];
const hiddenCharacters = /[\u00ad\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff]/g;

/** Null means the report is invalid. The protocol discards an invalid report as a whole. */
function decodeText(encoded: string, limit: { encoded: number; decoded: number }) {
  if (encoded.length > limit.encoded) return null;
  try {
    const padded = encoded.replace(/=+$/, '');
    const binary = atob(padded + '='.repeat((4 - (padded.length % 4)) % 4));
    if (binary.length > limit.decoded) return null;
    const bytes = Uint8Array.from(binary, (c) => c.charCodeAt(0));
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    // eslint-disable-next-line no-control-regex -- control characters are what this rejects.
    return /[\u0000-\u001f\u007f-\u009f]/.test(text) ? null : text;
  } catch {
    return null;
  }
}

/**
 * Inside tmux a program cannot send OSC 7501, so its hooks send this instead. Only these four words
 * are accepted, and the fixed record ID keeps them apart from what a program reports itself.
 */
export function hookStatus(value: string) {
  const match = /^DachsTerm;status;(working|blocked|done|error)$/.exec(value);
  return match ? match[1] : null;
}

const sessionReport = 'DachsTerm;agent;session;';
/** Whether an OSC 777 text is the agent session report of the status hooks, well formed or not. */
export const isAgentSessionReport = (value: string) => value.startsWith(sessionReport);

/**
 * `DachsTerm;agent;session;claude;<session id>`, which the status hooks' `SessionStart` sends
 * (AW.1). Null when malformed: only a UUID is kept, as it is later typed at a prompt to resume.
 */
export function agentSessionSignal(value: string): AgentSessionRef | null {
  const match =
    /^DachsTerm;agent;session;claude;([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})$/i.exec(value);
  return match ? { program: 'claude', sessionId: match[1] } : null;
}

/** Returns the report, or null to ignore it. The caller handles the `?` query. */
export function parseProgramReport(body: string): Report | null {
  if (body.length > maxSequence) return null;
  const pairs = new Map<string, string>();
  for (const raw of body.split(':')) {
    const at = raw.indexOf('=');
    if (at <= 0) continue;
    const key = raw.slice(0, at).trim();
    const value = raw.slice(at + 1).trim();
    if (!/^[a-z]+$/.test(key) || !/^[A-Za-z0-9_.,+/=-]*$/.test(value)) continue;
    if (key.length > maxKey) return null;
    pairs.set(key, value);
  }
  const state = pairs.get('state');
  if (!state || !states.has(state)) return null;
  const id = pairs.get('id') ?? '';
  if (pairs.has('id') && !validId(id)) return null;
  if (state === 'clear') return { state: 'clear', id };
  const record: ProgramRecord = { state: state as ProgramState, id };
  const kind = pairs.get('kind');
  if (state === 'blocked' && kind && kinds.has(kind)) record.kind = kind as ProgramKind;
  const app = pairs.get('app');
  if (app && /^[A-Za-z0-9_.+-]{1,32}$/.test(app)) record.app = app;
  for (const key of ['msg', 'title'] as const) {
    const encoded = pairs.get(key);
    if (encoded === undefined) continue;
    const text = decodeText(encoded, textLimits[key]);
    if (text === null) return null;
    record[key] = text;
  }
  return record;
}

/** The agent a report's `app` names, such as Claude Code's `claude-code`. */
const programOfApp = (app: string | undefined): AgentProgram | null =>
  app
    ? ((/^(claude|codex)/i.exec(app)?.[1].toLowerCase() as AgentProgram | undefined) ?? null)
    : null;

const plainDetail = (text: string) => text.replace(hiddenCharacters, '').slice(0, maxDetail);
const detailOf = (record: ProgramRecord) =>
  plainDetail([record.title, record.msg].filter(Boolean).join(' · '));

export class ProgramStatus {
  private records = new Map<string, ProgramRecord>();
  /** A finished state stays stored, but the user has seen it and the tab stops showing it. */
  private seen = new Set<string>();
  private summary: ProgramSummary | null = null;
  /** Used only while the program has reported nothing itself, and hidden once seen like a record. */
  private guess: { estimate: ProgramEstimate; seen: boolean } | null = null;
  private agent: AgentSessionRef | null = null;
  /** The session the agent's hooks reported, which outranks the one found running. */
  private reported: AgentSessionRef | null = null;
  /**
   * The agent the app typed a start line for, or that named itself in a report, until the program
   * ends (AW.12). It is how a tab that never told its session still knows its agent.
   */
  private started: AgentRun | null = null;
  /** A message the agent channel holds for this tab's agent (AW.10), until the user is back. */
  private letter: { detail: string; seen: boolean } | null = null;
  private listeners = new Set<() => void>();
  /** The program's subagents as its hooks report them (AC.8). They end with the program. */
  readonly subagents = new TerminalSubagents();
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };
  snapshot = () => this.summary;
  /**
   * The agent session this tab runs: the one its hooks reported (AW.1), else the one last found
   * running in it (AW.2), or null.
   */
  agentSession = () => this.reported ?? this.agent;
  /** The session the agent's `SessionStart` hook reported. It is forgotten when the program ends. */
  reportSession(session: AgentSessionRef) {
    this.reported = session;
  }
  /** The app typed a start line for this agent; it is forgotten when the program ends. */
  noteStart(run: AgentRun) {
    this.started = { ...run };
  }
  /**
   * The agent running in this tab as far as the app knows: its session when known, the mode the
   * app started it in, or only its program. Null once the program ends, so an agent the user quit
   * is not continued after a restart; an app that dies keeps what was saved just before.
   */
  agentRun(): AgentRun | null {
    const known = this.agentSession();
    const started = this.started;
    if (!known) return started && { ...started };
    const same = started?.program === known.program;
    const mode = same ? started.mode : undefined;
    return {
      program: known.program,
      session: known.sessionId,
      ...(mode ? { mode } : {}),
      ...(same && started.channel ? { channel: true as const } : {}),
    };
  }
  private changed() {
    const shown = [...this.records.values()].filter((r) => !this.seen.has(r.id));
    const state = priority.find((s) => shown.some((r) => r.state === s));
    const top = state && shown.filter((r) => r.state === state).at(-1);
    let next: ProgramSummary | null =
      top && state ? { state, kind: top.kind, detail: detailOf(top) } : null;
    // Any report, even an idle one, means the program speaks for itself.
    if (!this.records.size && this.guess && !this.guess.seen)
      next = { ...this.guess.estimate, estimated: true };
    // Shown as a result to look at, under anything the program itself reports.
    if (!next && this.letter && !this.letter.seen)
      next = { state: 'done', detail: this.letter.detail };
    const same =
      next?.state === this.summary?.state &&
      next?.kind === this.summary?.kind &&
      next?.detail === this.summary?.detail &&
      next?.estimated === this.summary?.estimated;
    if (same) return;
    this.summary = next;
    this.listeners.forEach((listener) => listener());
  }
  report(body: string) {
    const report = parseProgramReport(body);
    if (!report) return;
    if (report.state === 'clear') {
      for (const id of [...this.records.keys()])
        if (!report.id || id === report.id || id.startsWith(`${report.id}/`)) {
          this.records.delete(id);
          this.seen.delete(id);
        }
    } else {
      // Reinserting keeps the map in update order, so its first key is the oldest record.
      this.records.delete(report.id);
      this.seen.delete(report.id);
      this.records.set(report.id, report);
      const program = programOfApp(report.app);
      if (program && this.started?.program !== program) this.started = { program };
      if (this.records.size > maxRecords) {
        const oldest = this.records.keys().next().value;
        if (oldest !== undefined) this.records.delete(oldest);
      }
    }
    this.changed();
  }
  /** The guessed state, or null when there is none. Repeating the same state changes nothing. */
  estimate(next: ProgramEstimate | null, agent: AgentSessionRef | null) {
    // The agent seen running is gone, though no prompt said so (a shell without the app's hook).
    if (this.agent && !agent) this.started = null;
    this.agent = agent;
    const estimate = next && { ...next, detail: plainDetail(next.detail) };
    const before = this.guess?.estimate;
    if (estimate?.state === before?.state && estimate?.detail === before?.detail) return;
    this.guess = estimate && { estimate, seen: false };
    this.changed();
  }
  /** A message from another agent waits in the channel for this tab's agent. */
  channelMessage(detail: string) {
    this.letter = { detail: plainDetail(detail), seen: false };
    this.changed();
  }
  /** Shell prompt or connection end: the running program is gone, and its result remains. */
  programEnded() {
    for (const [id, record] of this.records)
      if (record.state === 'working' || record.state === 'blocked') this.records.delete(id);
    if (this.guess?.estimate.state !== 'done') this.guess = null;
    this.reported = null;
    this.started = null;
    this.subagents.clear();
    this.changed();
  }
  /** The user is back. A program waiting for them keeps showing until it reports otherwise. */
  acknowledge() {
    for (const [id, record] of this.records)
      if (record.state === 'done' || record.state === 'error') this.seen.add(id);
    if (this.guess?.estimate.state === 'done') this.guess.seen = true;
    if (this.letter) this.letter.seen = true;
    this.changed();
  }
  reset() {
    this.records.clear();
    this.seen.clear();
    this.guess = null;
    this.letter = null;
    this.agent = null;
    this.reported = null;
    this.started = null;
    this.subagents.clear();
    this.changed();
  }
}

export const programStateLabels: Record<ProgramSummary['state'], string> = {
  get working() {
    return tr('terminal.programStatus.processing');
  },
  get blocked() {
    return tr('terminal.programStatus.inputWaiting');
  },
  get done() {
    return tr('terminal.programStatus.completed');
  },
  get error() {
    return tr('terminal.programStatus.error');
  },
};
