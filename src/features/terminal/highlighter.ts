import { tr } from '../../lib/i18n';
import type { IDecoration, IDisposable, IMarker, Terminal } from '@xterm/xterm';
import { call } from '../../lib/ipc';
import { reportActivity } from '../../lib/activity';
import { sessionTab } from '../../lib/handoff';
import { notificationBody } from '../../lib/notifications';
import type { ThemeDefinition } from '../../themes/contract';
import { matchSpans, type CellSpan, type LogicalLine } from './highlightBuffer';
import { HighlightScan } from './highlightScan';
import type { Match } from './highlightMatch';
import {
  highlightHex,
  ruleApplies,
  triggerInput,
  triggerIntervalMs,
  type HighlightColor,
  type HighlightRule,
  type HighlightTarget,
} from './highlightRules';
import {
  activeHighlightRules,
  saveHighlightRules,
  highlightLibrary,
  stopHighlightRule,
  subscribeHighlightRules,
} from './highlightStore';
import { highlightWorker, type HighlightWorker } from './highlightWorker';
import type { BroadcastStatus } from './inputScopeModel';

/** Decorations one batch may add, and those a tab keeps. The oldest go first. */
export const batchDecorations = 200;
export const liveDecorations = 2000;
/** Output faster than this pauses highlighting; matching would fall behind the screen. */
export const pauseBytesPerSecond = 4 * 1024 * 1024;
const scanDelayMs = 16;

export type HighlighterHost = {
  terminal: Terminal;
  target: () => HighlightTarget;
  sessionName: () => string;
  tabId: string;
  connectionId: () => string;
  replaying: () => boolean;
  notice: (message: string) => void;
  /** Types into this tab only, as if the user typed it. */
  send: (data: string) => void;
  /** Highlighting paused or resumed because of the output rate. */
  paused: (value: boolean) => void;
};

type Painted = {
  marker: IMarker;
  decoration?: IDecoration;
  color: HighlightColor;
  x: number;
  width: number;
};

/**
 * Colors rule matches in one terminal and runs their notices and typed answers (CG.7). It reads
 * the rows output changed from xterm's buffer, so escape sequences are already gone and nothing is
 * added to the output itself: session logs and copies keep the server's bytes.
 */
export class Highlighter {
  private theme: ThemeDefinition;
  private on = true;
  private pausedNow = false;
  private rules: HighlightRule[] = [];
  /** Replacing the scan also cancels work waiting for the worker or the input check. */
  private current: HighlightScan | null = null;
  private painted: Painted[] = [];
  private timer = 0;
  private busy = false;
  private again = false;
  private rate = { start: 0, bytes: 0, last: 0 };
  private rateTimer = 0;
  private lastTrigger = -Infinity;
  private checking: HighlightScan | null = null;
  private unavailable = false;
  private disposed = false;
  private readonly subscriptions: IDisposable[] = [];
  private readonly unsubscribe: () => void;

  constructor(
    private readonly host: HighlighterHost,
    theme: ThemeDefinition,
    private readonly worker: HighlightWorker = highlightWorker(),
  ) {
    this.theme = theme;
    this.subscriptions.push(
      host.terminal.onWriteParsed(() => this.schedule()),
      host.terminal.buffer.onBufferChange(() => this.restart()),
    );
    this.unsubscribe = subscribeHighlightRules(() => this.refreshRules());
    this.refreshRules();
  }

  get enabled() {
    return this.on;
  }

  /** The tab menu's switch. Off removes this tab's colors and stops its notices and answers. */
  setEnabled(value: boolean) {
    if (this.on === value) return;
    this.on = value;
    this.refreshRules();
  }

  /** Reconnecting may have changed the profile or its tags. */
  refreshRules() {
    const target = this.host.target();
    this.rules = this.on ? activeHighlightRules().filter((rule) => ruleApplies(rule, target)) : [];
    if (!this.rules.length) {
      this.clear();
      this.rate = { start: 0, bytes: 0, last: 0 };
      if (this.pausedNow) this.setPaused(false);
    }
    this.restart();
  }

  /** Snapshot before xterm parses live bytes, even if both writes share one onWriteParsed. */
  finishReplay() {
    this.restart();
    if (this.rules.some((rule) => rule.color)) void this.scan(true);
  }

  private restart() {
    window.clearTimeout(this.timer);
    this.timer = 0;
    this.again = false;
    this.current?.dispose();
    this.current = null;
    const terminal = this.host.terminal;
    if (
      !this.rules.length ||
      this.pausedNow ||
      this.unavailable ||
      this.disposed ||
      terminal.buffer.active.type !== 'normal'
    )
      return;
    this.current = new HighlightScan(terminal);
  }

  /** Called for every output frame, before it is written. */
  output(bytes: number) {
    if (!this.rules.length || this.unavailable) return;
    const now = performance.now();
    if (now - this.rate.start >= 1000) {
      const rate = (this.rate.bytes * 1000) / (now - this.rate.start);
      if (this.pausedNow && (rate <= pauseBytesPerSecond || now - this.rate.last >= 1000))
        this.setPaused(false);
      this.rate = { start: now, bytes: 0, last: now };
    }
    if (bytes) this.rate.last = now;
    this.rate.bytes += bytes;
    if (!this.pausedNow && this.rate.bytes > pauseBytesPerSecond) this.setPaused(true);
    // A burst can span several measurement windows and stop without another frame.
    if (this.pausedNow && !this.rateTimer)
      this.rateTimer = window.setTimeout(() => {
        this.rateTimer = 0;
        this.output(0);
      }, 1100);
  }

  private setPaused(value: boolean) {
    this.pausedNow = value;
    window.clearTimeout(this.rateTimer);
    this.rateTimer = 0;
    this.restart();
    this.host.paused(value);
  }

  setTheme(theme: ThemeDefinition) {
    this.theme = theme;
    for (const item of this.painted) {
      item.decoration?.dispose();
      item.decoration = this.decorate(item.marker, item.x, item.width, item.color);
    }
  }

  dispose() {
    this.disposed = true;
    window.clearTimeout(this.timer);
    window.clearTimeout(this.rateTimer);
    this.subscriptions.forEach((s) => s.dispose());
    this.unsubscribe();
    this.clear();
    this.current?.dispose();
    this.current = null;
  }

  private clear() {
    for (const item of this.painted) item.marker.dispose();
    this.painted = [];
  }

  private schedule() {
    if (!this.current || this.host.replaying()) return;
    if (this.busy) {
      this.again = true;
      return;
    }
    if (!this.timer) this.timer = window.setTimeout(() => void this.scan(), scanDelayMs);
  }

  private cursorRow() {
    const buffer = this.host.terminal.buffer.active;
    return buffer.baseY + buffer.cursorY;
  }

  private async scan(history = false) {
    this.timer = 0;
    const { current, rules } = this;
    if (!current || (!history && this.host.replaying())) return;
    const batch = current.read(history);
    if (!batch) return;
    const { lines, anchor } = batch;
    this.busy = true;
    try {
      const result = await this.worker.match(
        rules.map(({ id, pattern, ignoreCase }) => ({ id, pattern, ignoreCase })),
        lines.map((line) => line.text),
      );
      if (current !== this.current) return;
      if (result.kind === 'timeout') this.stopped(result.rule);
      else if (result.kind === 'unavailable') {
        this.unavailable = true;
        this.restart();
        this.host.notice(tr('terminal.highlighter.couldNotStartHighlightInspection'));
      } else {
        if (!anchor.isDisposed) this.paint(rules, lines, result.matches, anchor.line);
        if (!history) this.act(rules, lines, current.fresh(rules, batch, result.matches));
      }
    } finally {
      anchor.dispose();
      this.busy = false;
      if (this.again && !this.disposed) {
        this.again = false;
        this.schedule();
      }
    }
  }

  /** A rule whose matching ran too long is turned off, here and in the saved rules. */
  private stopped(id: string | null) {
    const name = id ? stopHighlightRule(id) : '';
    this.host.notice(
      name
        ? tr('terminal.highlighter.highlightRuleTookTooLong', { name })
        : tr('terminal.highlighter.highlightInspectionTookTooLong'),
    );
    if (!id) return;
    const items = highlightLibrary().items.map((rule) =>
      rule.id === id ? { ...rule, enabled: false } : rule,
    );
    // The rule is already off for this run; only the next start would try it again.
    void saveHighlightRules(items).catch(() => {});
  }

  private paint(rules: HighlightRule[], lines: LogicalLine[], matches: Match[], top: number) {
    // The line still being written is drawn again, so its earlier colors go first.
    this.painted = this.painted.filter((item) => {
      const keep = !item.marker.isDisposed && item.marker.line < top;
      if (!keep) item.marker.dispose();
      return keep;
    });
    // Work backwards so a dense batch maps only the spans that will actually be painted.
    const spans: (CellSpan & { color: HighlightColor })[] = [];
    for (let i = matches.length - 1; i >= 0 && spans.length < batchDecorations; i--) {
      const match = matches[i];
      const color = rules[match.rule].color;
      if (!color) continue;
      const rows = matchSpans(lines[match.line].cells, match.start, match.end);
      for (let j = rows.length - 1; j >= 0 && spans.length < batchDecorations; j--)
        spans.push({ ...rows[j], color });
    }
    const cursor = this.cursorRow();
    for (const span of spans.reverse()) {
      const marker = this.host.terminal.registerMarker(top + span.row - cursor);
      const decoration = this.decorate(marker, span.x, span.width, span.color);
      this.painted.push({ marker, decoration, color: span.color, x: span.x, width: span.width });
    }
    const excess = this.painted.length - liveDecorations;
    if (excess > 0) this.painted.splice(0, excess).forEach((item) => item.marker.dispose());
  }

  private decorate(marker: IMarker, x: number, width: number, color: HighlightColor) {
    if (marker.isDisposed) return undefined;
    return this.host.terminal.registerDecoration({
      marker,
      x,
      width,
      foregroundColor: highlightHex(this.theme, color),
    });
  }

  /** Notices and typed answers, once per rule per batch. Nothing runs while output replays. */
  private act(rules: HighlightRule[], lines: LogicalLine[], matches: Match[]) {
    if (this.host.replaying()) return;
    const seen = new Set<number>();
    for (const match of matches) {
      if (seen.has(match.rule)) continue;
      seen.add(match.rule);
      const rule = rules[match.rule];
      const line = lines[match.line].text;
      if (rule.notify) this.notify(rule, line);
      if (rule.send) void this.trigger(rule, rule.send.text);
    }
  }

  private notify(rule: HighlightRule, line: string) {
    const body = notificationBody(line.trim());
    this.host.notice(tr('terminal.highlighter.highlight', { name: rule.name, body }));
    reportActivity(
      {
        source: 'highlight',
        level: 'attention',
        title: `${this.host.sessionName()} — ${notificationBody(rule.name)}`,
        body,
        open: sessionTab(this.host.tabId, this.host.connectionId()),
      },
      {
        owner: this.host,
        seen: document.hasFocus() && document.activeElement === this.host.terminal.textarea,
        os: true,
        fail: this.host.notice,
      },
    );
  }

  private async trigger(rule: HighlightRule, text: string) {
    const current = this.current;
    if (!current || current === this.checking || Date.now() - this.lastTrigger < triggerIntervalMs)
      return;
    this.checking = current;
    const id = this.host.connectionId();
    // Typing reaches every pane of a multi-input group, and a trigger answers one tab only.
    const status = await call<BroadcastStatus>('broadcast_status').catch(() => null);
    if (current === this.checking) this.checking = null;
    if (current !== this.current || id !== this.host.connectionId() || this.host.replaying())
      return;
    this.lastTrigger = Date.now();
    if (!status || (status.selected.length > 1 && status.selected.includes(id))) {
      this.host.notice(
        tr('terminal.highlighter.triggerIsCurrentlyInSimultaneous', { name: rule.name }),
      );
      return;
    }
    this.host.send(triggerInput(text));
    this.host.notice(tr('terminal.highlighter.triggerInput', { name: rule.name }));
  }
}
