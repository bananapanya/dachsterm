import { draftText, plainLine, type AgentDraft, type DraftPart } from '../../lib/agentDraft';
import { tr } from '../../lib/i18n';
import type { PodEvent, PodOverview } from './detailTypes';
import { causeRows } from './podPanel';
import type { ContainerState, KubePod } from './snapshotTypes';

/** How many events and log lines a draft carries: the newest, where the trouble shows. */
const DRAFT_EVENTS = 20;
const DRAFT_LOG_LINES = 50;

/** Events read for a draft, or why they could not be. */
export type DraftEvents = { items: PodEvent[]; note: string };

const where = (context: string) =>
  tr('kube.agentDraft.context', {
    context: plainLine(context) || tr('kube.agentDraft.defaultContext'),
  });

function stateLine(c: ContainerState) {
  const now = c.waiting
    ? tr('kube.agentDraft.waiting', { reason: c.waiting })
    : c.terminated
      ? tr('kube.agentDraft.terminated', { reason: c.terminated })
      : tr(c.ready ? 'kube.agentDraft.running' : 'kube.agentDraft.runningNotReady');
  const last = c.lastReason
    ? [
        tr('kube.agentDraft.lastTerminated', { reason: c.lastReason }),
        c.lastExitCode !== null && `(${tr('kube.agentDraft.exitCode', { code: c.lastExitCode })})`,
        c.lastFinished,
      ]
        .filter(Boolean)
        .join(' ')
    : '';
  const restarts = tr('kube.agentDraft.restarts', { count: c.restarts });
  return [`${c.name}: ${now}`, restarts, last].filter(Boolean).join(' · ');
}

/** Containers as the snapshot has them, init containers first as they fail a pod the same. */
const snapshotStates = (pod: KubePod) =>
  [...pod.initContainers.map((c) => ({ ...c, name: `${c.name} (init)` })), ...pod.containers]
    .map(stateLine)
    .join('\n');

/** The newest events, warnings first, one line each. */
function eventLines(events: PodEvent[]) {
  const rank = (event: PodEvent) => (event.eventType === 'Warning' ? 0 : 1);
  return [...events]
    .sort((a, b) => b.time.localeCompare(a.time))
    .slice(0, DRAFT_EVENTS)
    .sort((a, b) => rank(a) - rank(b))
    .map(
      (e) =>
        `${e.time} ${e.eventType} ${e.reason}${e.count > 1 ? ` (x${e.count})` : ''}: ${e.message}`,
    )
    .join('\n');
}

function eventParts(events: DraftEvents | null): DraftPart[] {
  if (!events) return [];
  if (events.note)
    return [tr('kube.agentDraft.recentEventsNote', { note: plainLine(events.note) })];
  if (!events.items.length) return [tr('kube.agentDraft.noRecentEvents')];
  return [{ label: tr('kube.agentDraft.recentEvents'), output: eventLines(events.items) }];
}

/**
 * A problem from the problems screen or a problem pod in the tree: what it is, and for a pod its
 * containers from the snapshot and the events read for the draft.
 */
export function problemDraft({
  context,
  kind,
  object,
  detail,
  pod,
  events,
}: {
  context: string;
  /** The kind of problem, as the problems screen names it. */
  kind: string;
  /** `namespace/name`, or what the problem is about. */
  object: string;
  detail: string;
  pod: KubePod | null;
  events: DraftEvents | null;
}): AgentDraft {
  const target = plainLine(object);
  return {
    title: `${kind} · ${target}`,
    text: draftText([
      tr('kube.agentDraft.problemIntro'),
      [
        where(context),
        tr('kube.agentDraft.target', { target }),
        tr('kube.agentDraft.problem', { kind, detail: plainLine(detail) }),
      ].join('\n'),
      ...(pod
        ? [{ label: tr('kube.agentDraft.containerStates'), output: snapshotStates(pod) }]
        : []),
      ...eventParts(events),
    ]),
  };
}

function causeStates(overview: PodOverview) {
  return causeRows(overview)
    .map((row) =>
      [
        `${row.container}: ${row.current || tr('kube.agentDraft.noState')}`,
        row.reason && tr('kube.agentDraft.lastTerminated', { reason: row.reason }),
        row.exitCode !== null && tr('kube.agentDraft.exitCode', { code: row.exitCode }),
        row.time,
        row.message,
      ]
        .filter(Boolean)
        .join(' · '),
    )
    .join('\n');
}

/** The pod's cause view: its reason, containers, events and the end of the log it shows. */
export function causeDraft({
  context,
  overview,
  events,
  log,
}: {
  context: string;
  overview: PodOverview;
  events: DraftEvents | null;
  log: { container: string; previous: boolean; text: string } | null;
}): AgentDraft {
  const target = plainLine(`${overview.namespace}/${overview.name}`);
  const states = causeStates(overview);
  const reason = [overview.phase, overview.reason, overview.message].filter(Boolean).join(' · ');
  const tail =
    log?.text
      .split('\n')
      .slice(-DRAFT_LOG_LINES - 1)
      .join('\n') ?? '';
  return {
    title: tr('kube.agentDraft.podCause', { target }),
    text: draftText([
      tr('kube.agentDraft.podIntro'),
      [where(context), tr('kube.agentDraft.podTarget', { target })].join('\n'),
      ...(reason ? [{ label: tr('kube.agentDraft.podState'), output: reason }] : []),
      ...(states ? [{ label: tr('kube.agentDraft.containerStates'), output: states }] : []),
      ...eventParts(events),
      ...(log && tail.trim()
        ? [
            {
              label: tr(
                log.previous ? 'kube.agentDraft.previousLogTail' : 'kube.agentDraft.currentLogTail',
                { container: plainLine(log.container) },
              ),
              output: tail,
            },
          ]
        : []),
    ]),
  };
}

/** Lines picked in a pod's log or among log search results. */
export function logDraft({
  context,
  source,
  lines,
}: {
  context: string;
  /** `namespace/pod`, with the container after a space when known. */
  source: string;
  lines: string[];
}): AgentDraft {
  const target = plainLine(source);
  return {
    title: tr('kube.agentDraft.logLines', { count: lines.length, target }),
    text: draftText([
      tr('kube.agentDraft.logIntro'),
      [where(context), tr('kube.agentDraft.target', { target })].join('\n'),
      { label: tr('kube.agentDraft.log'), output: lines.join('\n') },
    ]),
  };
}
