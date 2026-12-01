import { draftText, plainLine, type AgentDraft, type DraftPart } from '../../lib/agentDraft';
import type { PodEvent, PodOverview } from './detailTypes';
import { causeRows } from './podPanel';
import type { ContainerState, KubePod } from './snapshotTypes';

/** How many events and log lines a draft carries: the newest, where the trouble shows. */
const DRAFT_EVENTS = 20;
const DRAFT_LOG_LINES = 50;

/** Events read for a draft, or why they could not be. */
export type DraftEvents = { items: PodEvent[]; note: string };

const where = (context: string) => `컨텍스트: ${plainLine(context) || '(기본)'}`;

function stateLine(c: ContainerState) {
  const now = c.waiting
    ? `대기 ${c.waiting}`
    : c.terminated
      ? `종료 ${c.terminated}`
      : c.ready
        ? '실행 중'
        : '실행 중 · 준비 안 됨';
  const last = c.lastReason
    ? `마지막 종료 ${c.lastReason}${c.lastExitCode === null ? '' : ` (종료 코드 ${c.lastExitCode})`}${c.lastFinished ? ` ${c.lastFinished}` : ''}`
    : '';
  return [`${c.name}: ${now}`, `재시작 ${c.restarts}`, last].filter(Boolean).join(' · ');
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
  if (events.note) return [`최근 이벤트: ${plainLine(events.note)}`];
  if (!events.items.length) return ['최근 이벤트: 없음(이벤트는 보통 1시간만 보관됩니다)'];
  return [{ label: '최근 이벤트', output: eventLines(events.items) }];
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
      '쿠버네티스에서 문제가 생긴 대상입니다. 원인과 확인할 방법을 알려 주세요.',
      [where(context), `대상: ${target}`, `문제: ${kind} · ${plainLine(detail)}`].join('\n'),
      ...(pod ? [{ label: '컨테이너 상태', output: snapshotStates(pod) }] : []),
      ...eventParts(events),
    ]),
  };
}

function causeStates(overview: PodOverview) {
  return causeRows(overview)
    .map((row) =>
      [
        `${row.container}: ${row.current || '상태 없음'}`,
        row.reason && `마지막 종료 ${row.reason}`,
        row.exitCode !== null && `종료 코드 ${row.exitCode}`,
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
    title: `파드 원인 · ${target}`,
    text: draftText([
      '쿠버네티스 파드에 문제가 있습니다. 원인과 확인할 방법을 알려 주세요.',
      [where(context), `대상: 파드 ${target}`].join('\n'),
      ...(reason ? [{ label: '파드 상태', output: reason }] : []),
      ...(states ? [{ label: '컨테이너 상태', output: states }] : []),
      ...eventParts(events),
      ...(log && tail.trim()
        ? [
            {
              label: `${log.previous ? '직전 인스턴스' : '현재'} 로그 끝부분 · ${plainLine(log.container)}`,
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
    title: `로그 ${lines.length}줄 · ${target}`,
    text: draftText([
      '쿠버네티스 파드 로그에서 고른 줄입니다. 무슨 뜻인지, 원인과 확인할 방법을 알려 주세요.',
      [where(context), `대상: ${target}`].join('\n'),
      { label: '로그', output: lines.join('\n') },
    ]),
  };
}
