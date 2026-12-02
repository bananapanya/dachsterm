import type { AgentDraft } from '../../lib/agentDraft';
import { useHandoff } from '../../lib/handoff';
import { tr } from '../../lib/i18n';
import { errorText, type KubeSettings } from '../../lib/ipc';
import type { DraftEvents } from './agentDraft';
import type { PodRef } from './detailTypes';
import { useLocalCluster } from './localCluster';
import { detailNote, readDetail } from './useKubeRead';

/** What a screen knows about the cluster a draft is about. */
export type AskScope = { session: string; connectionId: string; kube: KubeSettings };

/**
 * Sends a draft to an agent chat on the session's server (IX.5), or null where none can open: a
 * cluster from this PC's kubeconfig has no server, and a page without a router cannot hand on.
 */
export function useAgentAsk(session: string) {
  const handoff = useHandoff();
  const local = useLocalCluster();
  if (local || !handoff.can('askAgent')) return null;
  return (draft: AgentDraft) =>
    handoff.send({ kind: 'askAgent', place: { kind: 'ssh', profileId: session }, draft });
}

/** A pod's recent events for a draft. A read that fails is said in the draft, not dropped. */
export async function draftEvents(scope: AskScope, pod: PodRef): Promise<DraftEvents> {
  try {
    const detail = await readDetail(scope.connectionId, scope.kube, pod, 'events');
    const note = detailNote(detail, '');
    if (note) return { items: [], note };
    return { items: detail.data?.kind === 'events' ? detail.data.items : [], note: '' };
  } catch (e) {
    return { items: [], note: tr('kube.useAgentAsk.couldNotRead', { error: errorText(e) }) };
  }
}

/**
 * The log lines a right click is about: every line the selection touches inside `root`, or else
 * the line under the pointer. On macOS a right click selects the word under it, which still picks
 * that one line.
 */
export function pickedLines(root: HTMLElement, line: string, target: EventTarget | null) {
  const selection = window.getSelection();
  const range = selection?.rangeCount && !selection.isCollapsed ? selection.getRangeAt(0) : null;
  const all = Array.from(root.querySelectorAll<HTMLElement>(line));
  const touched = range ? all.filter((element) => range.intersectsNode(element)) : [];
  const under = target instanceof Element ? target.closest<HTMLElement>(line) : null;
  const picked = touched.length ? touched : under && root.contains(under) ? [under] : [];
  return picked.map((element) => (element.textContent ?? '').replace(/\n$/, ''));
}
