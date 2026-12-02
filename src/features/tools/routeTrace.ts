import { onLocaleChange, tr } from '../../lib/i18n';
/** A route trace as it arrives. Only says where replies stop, never who blocked anything. */
export type TraceMethod = 'icmp' | 'tcpPort' | 'udp' | 'tracepath';
export type TraceHop = {
  hop: number;
  address: string | null;
  rttMs: number | null;
  reached: boolean;
  unreachable: boolean;
};
export type TraceConclusion =
  | { kind: 'reached' }
  | { kind: 'lastResponder'; address: string }
  | { kind: 'noReply' }
  | { kind: 'unavailable' }
  | { kind: 'failed'; message: string };
export type TraceEvent =
  | { type: 'method'; method: TraceMethod }
  | { type: 'hop'; hop: TraceHop }
  | {
      type: 'finished';
      cancelled: boolean;
      conclusion: TraceConclusion | null;
      note: string | null;
    };

export type TraceState = {
  running: boolean;
  method: TraceMethod | null;
  hops: TraceHop[];
  conclusion: TraceConclusion | null;
  note: string | null;
  cancelled: boolean;
};

export const idleTrace: TraceState = {
  running: false,
  method: null,
  hops: [],
  conclusion: null,
  note: null,
  cancelled: false,
};

export const beginTrace = (): TraceState => ({ ...idleTrace, running: true });

export function applyTraceEvent(state: TraceState, event: TraceEvent): TraceState {
  if (event.type === 'method') return { ...state, method: event.method };
  if (event.type === 'hop') {
    const others = state.hops.filter((hop) => hop.hop !== event.hop.hop);
    return { ...state, hops: [...others, event.hop].sort((a, b) => a.hop - b.hop) };
  }
  return {
    ...state,
    running: false,
    cancelled: event.cancelled,
    conclusion: event.conclusion,
    note: event.note,
  };
}

export function conclusionText(conclusion: TraceConclusion): string {
  switch (conclusion.kind) {
    case 'reached':
      return tr('tools.routeTrace.reachedTheTarget');
    case 'lastResponder':
      return tr('tools.routeTrace.lastRespondingDeviceWasConnection', {
        address: conclusion.address,
      });
    case 'noReply':
      return tr('tools.routeTrace.noRespondingDevicesFound');
    case 'unavailable':
      return tr('tools.routeTrace.pathTracingIsNotAvailable');
    case 'failed':
      return conclusion.message;
  }
}

function buildReferenceOnly() {
  return tr('tools.routeTrace.irrelevantToFirewallPoliciesFor');
}
let REFERENCE_ONLY = buildReferenceOnly();
onLocaleChange(() => {
  REFERENCE_ONLY = buildReferenceOnly();
});
export const methodNote: Record<TraceMethod, string> = {
  get icmp() {
    return tr('tools.routeTrace.noteIcmpForReference', { REFERENCE_ONLY });
  },
  get tcpPort() {
    return tr('tools.routeTrace.tcpSentToCheckedPort');
  },
  get udp() {
    return tr('tools.routeTrace.referenceUdp', { REFERENCE_ONLY });
  },
  get tracepath() {
    return tr('tools.routeTrace.referenceTracepath', { REFERENCE_ONLY });
  },
};

export const hopDevice = (hop: TraceHop) => hop.address ?? tr('tools.routeTrace.noResponse');
export const hopTime = (hop: TraceHop) => (hop.rttMs === null ? '' : `${hop.rttMs}ms`);
export const hopNote = (hop: TraceHop) =>
  hop.reached
    ? tr('tools.routeTrace.target')
    : hop.unreachable
      ? tr('tools.routeTrace.noFurtherPathsAvailable')
      : '';
