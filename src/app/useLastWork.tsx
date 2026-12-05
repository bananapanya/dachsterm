import { useEffect } from 'react';
import type { TerminalSession } from '../features/terminal/session';
import type { LocalCatalog } from '../features/terminal/sessionTypes';
import type { TunnelConfig } from '../features/tunnels/tunnelConfig';
import { call, desktop, errorText, type Snapshot } from '../lib/ipc';
import { captureLastWork, workCount, type DetachedReport } from './lastWorkCapture';
import { offerLastWork } from './lastWorkOffer';
import { LastWorkSaver } from './lastWorkSaver';
import { readLastWorkSettings } from './lastWorkSettings';
import { runningTunnels } from './runningTunnels';
import type { RestoreRequest } from './useNamedWorkspaces';
import type { Workspace } from './useWorkspaceLayout';
import { beforeWindowClose } from './useWindowClose';
import { allTabs, type Layout } from './workspaceLayout';
import { restorePlan, type RestorePlan } from './workspaceRestore';
import type { ChatOf, SavedWorkspace } from './workspaceSnapshot';

/** The last work as `last_work_get` gives it. */
type LastWork = { data: SavedWorkspace; tries: number };

/** Starts that may begin opening the last work without finishing before the start screen asks. */
const MAX_TRIES = 2;
/** How often the last work is looked at again for what tells no one it changed: windows moving. */
const recheckMs = 5000;

/** The main window's tabs as last rendered; the saver reads them when it writes. */
let shown: { layout: Layout; sessions: readonly TerminalSession[]; chat: ChatOf } | null = null;
/** The start screen offers the last work, and nothing is written until that is decided. */
let offered = false;
/** Once per page: a second mount (development's strict mode) must not restore twice. */
let started = false;

/** One per main window, which alone keeps the last work: other windows reach it through it. */
const saver = new LastWorkSaver({
  capture: async () => {
    // Before the window rendered there is nothing to say yet, and nothing kept may be replaced.
    if (!shown) throw new Error('not shown');
    const running = runningTunnels.snapshot();
    const [windows, configs] = await Promise.all([
      call<DetachedReport[]>('detached_windows'),
      running.length ? call<TunnelConfig[]>('tunnel_configs') : Promise.resolve([]),
    ]);
    return captureLastWork({ ...shown, windows, tunnels: running, configs });
  },
  write: (data) => call('last_work_save', { data }),
});

/** What opening the last work restores now, resolved against the saved sessions and shells. */
async function planOf(data: SavedWorkspace): Promise<RestorePlan | null> {
  const [snapshot, catalog, configs] = await Promise.all([
    call<Snapshot>('sessions'),
    call<LocalCatalog>('local_targets'),
    call<TunnelConfig[]>('tunnel_configs').catch(() => []),
  ]);
  const plan = restorePlan(data, {
    profiles: snapshot.profiles,
    locals: catalog.targets,
    open: new Set(),
    configs,
  });
  // A shell missing only because the list could not be read must not be dropped for good.
  return catalog.warning && plan.skipped.shells.length ? null : plan;
}

function withdraw() {
  offered = false;
  offerLastWork(null);
}

/** Offers the work on the start screen; a problem is told there and not offered further. */
function offer(
  data: SavedWorkspace | null,
  stalled: boolean,
  restore: LastWorkSources['restore'],
  problem?: string,
) {
  offered = true;
  offerLastWork({
    ...(data ? workCount(data) : { tabs: 0, agents: 0 }),
    stalled,
    ...(problem ? { problem } : {}),
    ...(data && !problem
      ? { open: () => void open(data, readLastWorkSettings().agents, restore) }
      : {}),
    dismiss: () => {
      withdraw();
      saver.release();
    },
  });
}

/**
 * Opens the last work: a try is marked first, and writing goes on only once its tabs opened. One
 * that cannot be planned or opened goes back to the start screen with the reason.
 */
async function open(data: SavedWorkspace, agents: boolean, restore: LastWorkSources['restore']) {
  withdraw();
  try {
    await call('last_work_mark');
    const plan = await planOf(data);
    if (!plan) return offer(data, false, restore);
    const tunnels = plan.tunnels.map((t) => t.id);
    await restore({ named: null, data, plan, choice: { chats: true, tunnels, agents } });
    saver.release();
  } catch (e) {
    offer(data, false, restore, errorText(e));
  }
}

/** The start's decision: open, offer, or only keep writing from now on. */
async function begin(restore: LastWorkSources['restore']) {
  let work: LastWork | null;
  try {
    work = await call<LastWork | null>('last_work_get');
  } catch (e) {
    // A damaged row is told, and kept until the user dismisses it or opens a tab.
    return offer(null, false, restore, errorText(e));
  }
  const settings = readLastWorkSettings();
  if (!work || settings.start === 'off') return saver.release();
  const stalled = work.tries >= MAX_TRIES;
  if (settings.start === 'restore' && !stalled) return open(work.data, settings.agents, restore);
  offer(work.data, stalled, restore);
}

export type LastWorkSources = {
  workspace: Workspace;
  sessions: readonly TerminalSession[];
  chat: ChatOf;
  restore: (request: RestoreRequest) => Promise<void>;
};

/**
 * The last work (AW.12): kept as the main window's tabs change, written once more on a normal
 * close, and opened at the next start as the settings say. Opening it marks a try first, and only
 * once its tabs have opened does writing go on, so a window still filling never replaces the work
 * kept, and a restore that keeps failing is offered instead of run again.
 */
export function useLastWork({ workspace, sessions, chat, restore }: LastWorkSources) {
  const { layout } = workspace;
  useEffect(() => {
    shown = { layout, sessions, chat };
  });
  useEffect(() => saver.changed(), [layout, sessions]);

  useEffect(() => {
    if (!desktop || started) return;
    started = true;
    void begin(restore);
    // Only the first render's restore runs it: the start happens once.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const tabCount = allTabs(layout.root).length;
  useEffect(() => {
    // Opening a tab instead of answering the offer declines it: its work is no longer the last.
    if (!offered || !tabCount) return;
    withdraw();
    saver.release();
  }, [tabCount]);

  useEffect(() => {
    const stops = sessions.flatMap((s) => [
      s.subscribe(() => saver.changed()),
      s.programStatus.subscribe(() => saver.changed()),
    ]);
    return () => stops.forEach((stop) => stop());
  }, [sessions]);
  useEffect(() => {
    if (!desktop) return;
    const timer = setInterval(() => saver.changed(), recheckMs);
    const stop = beforeWindowClose(() => saver.finish());
    return () => {
      clearInterval(timer);
      stop();
    };
  }, []);
}
