import { useEffect } from 'react';
import {
  limitEvents,
  limitKey,
  type LimitEvent,
  type LimitMemory,
  type LimitSource,
} from '../features/agentMonitor/limitAlerts';
import type { LimitWindow, UsageView } from '../features/agentMonitor/types';
import { lastMonitorUsage, watchUsage } from '../features/agentMonitor/usageFeed';
import { terminalPreferences } from '../features/terminal/preferences';
import { reportActivity, type ActivityLevel, type NewActivity } from '../lib/activity';
import type { AgentProgram } from '../lib/agentResume';
import { getLocale, tr } from '../lib/i18n';
import { call, desktop } from '../lib/ipc';

/** How often the numbers are read while the monitor does not read them itself. */
const READ_MS = 60_000;

/** Claude Code's numbers as the monitor shows them: per account, the newest of every machine. */
const claude: LimitSource = { program: 'claude', machine: '' };

/**
 * The five-hour windows a reading holds, each with whose it is. Codex keeps its own numbers in its
 * session records; once the monitor reads them (AW.7) they join here as one more source.
 */
const windowsOf = (usage: UsageView): { source: LimitSource; window: LimitWindow | null }[] => [
  { source: claude, window: usage.fiveHour },
];

/** The products whose limits these are: the names the monitor itself shows them under. */
const programNames: Record<AgentProgram, string> = { claude: 'Claude Code', codex: 'Codex' };

const levels: Record<LimitEvent['kind'], ActivityLevel> = {
  high: 'attention',
  reached: 'error',
  reset: 'info',
};

const clock = (at: number) =>
  new Date(at).toLocaleTimeString(getLocale(), { hour: '2-digit', minute: '2-digit' });

/** A limit event as the activity list shows it. Choosing it opens the monitor. */
export function limitActivity(event: LimitEvent): NewActivity {
  const { program, machine } = event.source;
  const who = machine ? `${programNames[program]} · ${machine}` : programNames[program];
  const resets =
    event.kind !== 'reset' && event.resetsAt !== null
      ? [tr('app.useLimitActivity.resetsAt', { time: clock(event.resetsAt) })]
      : [];
  const body =
    event.kind === 'high'
      ? [tr('app.useLimitActivity.used', { percent: Math.floor(event.percent) }), ...resets]
      : event.kind === 'reached'
        ? resets
        : [tr('app.useLimitActivity.again')];
  return {
    source: 'agent',
    level: levels[event.kind],
    title: tr(`app.useLimitActivity.${event.kind}`, { who }),
    body: body.join(' · '),
    open: { kind: 'agentMonitor' },
  };
}

/** One rate-limit owner per source, so one program's alerts never hold back another's. */
const owners = new Map<string, object>();
const ownerOf = (source: LimitSource) => {
  const key = limitKey(source);
  let owner = owners.get(key);
  if (!owner) owners.set(key, (owner = {}));
  return owner;
};

function reportLimit(event: LimitEvent) {
  reportActivity(limitActivity(event), {
    owner: ownerOf(event.source),
    // Nothing on screen says the limit was crossed, so it stays unread until seen in the list.
    seen: false,
    os: terminalPreferences().osNotifications && !document.hasFocus(),
  });
}

/**
 * Usage limit alerts (AW.8): crossing 90% of the five-hour limit, reaching it, and its reset after.
 * The monitor's readings count as they come, servers included. When it has not read for a minute,
 * closed or with the window hidden, this PC's and WSL's status line copies are read instead, one
 * request after another; servers are not asked then. Like the transfer and tunnel alerts, reading
 * goes on while the window is hidden, since that is when an OS notification is worth most.
 */
export function useLimitActivity() {
  useEffect(() => {
    if (!desktop) return;
    let alive = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let memory: LimitMemory = new Map();
    const judge = (usage: UsageView, now: number) => {
      for (const { source, window } of windowsOf(usage)) {
        const next = limitEvents(memory, source, window, now);
        memory = next.memory;
        next.events.forEach(reportLimit);
      }
    };
    const stop = watchUsage(({ usage, at }) => judge(usage, at));
    const read = async () => {
      const shown = lastMonitorUsage();
      if (!shown || Date.now() - shown.at >= READ_MS) {
        try {
          const usage = await call<UsageView>('agent_monitor_usage');
          if (alive) judge(usage, Date.now());
        } catch {
          // The next reading tries again; the alert comes a minute late at worst.
        }
      }
      if (alive) timer = setTimeout(() => void read(), READ_MS);
    };
    void read();
    return () => {
      alive = false;
      clearTimeout(timer);
      stop();
    };
  }, []);
}
