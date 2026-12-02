import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import { anchorBelow, ContextMenu, type MenuRequest } from '../../components/ContextMenu';
import { problemDraft } from './agentDraft';
import { ItemRow } from './DashboardRows';
import { staleNote } from './dashboard';
import { Mark, Panel, Rows } from './KubeDashboard';
import { problemKinds, type SnapshotStore } from './polling';
import type { Problem, ProblemSection } from './problems';
import type { TreeTarget } from './treeReveal';
import { draftEvents, useAgentAsk, type AskScope } from './useAgentAsk';
import './kubeIssues.css';

/** Everything wrong right now, one section for each kind of problem. */
export function KubeProblems({
  sections,
  store,
  reveal,
  alerts,
  setAlerts,
  alertError,
  scope,
}: {
  sections: ProblemSection[];
  store: SnapshotStore;
  reveal: (target: TreeTarget) => void;
  alerts: boolean;
  setAlerts: (on: boolean) => void;
  alertError: string;
  /** The cluster, for asking an agent about a problem. */
  scope: AskScope;
}) {
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const ask = useAgentAsk(scope.session);
  const stale = staleNote(store, problemKinds);
  /** A pod's containers come from the snapshot and its events are read now; others have neither. */
  const askAbout = (problem: Problem, title: string) => {
    const pod =
      problem.kind === 'pod' || problem.kind === 'restart'
        ? (store.pods.data?.find((p) => `${p.namespace}/${p.name}` === problem.object) ?? null)
        : null;
    const events = pod ? draftEvents(scope, pod) : Promise.resolve(null);
    void events.then((read) =>
      ask?.(
        problemDraft({
          context: scope.kube.context,
          kind: title,
          object: problem.object,
          detail: problem.detail,
          pod,
          events: read,
        }),
      ),
    );
  };
  return (
    <div className="kube-dash">
      <div className="kube-issues-bar">
        <label>
          <input
            type="checkbox"
            checked={alerts}
            onChange={(event) => setAlerts(event.target.checked)}
          />
          {tr('kube.kubeProblems.receiveNewIssuesForThis')}
        </label>
        <span>{tr('kube.kubeProblems.runsOnlyWhenTheApp')}</span>
        {alertError && <em role="alert">{alertError}</em>}
      </div>
      {stale && (
        <p className="kube-dash-stale">
          {richText('kube.kubeProblems.lastReceivedData', { stale })}
        </p>
      )}
      <div className="kube-dash-grid">
        {sections.map((section) => (
          <Panel key={section.kind} title={section.title} part={section.part}>
            {(list) => (
              <Rows list={list} empty={tr('kube.kubeProblems.normal')}>
                {(problem) => (
                  <li
                    key={problem.key}
                    onContextMenu={(event) => {
                      if (!ask) return;
                      event.preventDefault();
                      // The menu key gives no pointer position.
                      const keyed = !event.clientX && !event.clientY;
                      setMenu({
                        at: keyed
                          ? anchorBelow(event.currentTarget)
                          : { x: event.clientX, y: event.clientY },
                        items: [
                          {
                            label: tr('kube.useAgentAsk.askTheAgent'),
                            run: () => askAbout(problem, section.title),
                          },
                        ],
                      });
                    }}
                  >
                    <ItemRow target={problem.target} reveal={reveal} className="problem">
                      <Mark health={problem.health} />
                      <span title={problem.object}>{problem.object}</span>
                      <span className="kube-dash-reason" title={problem.detail}>
                        {problem.detail}
                      </span>
                    </ItemRow>
                  </li>
                )}
              </Rows>
            )}
          </Panel>
        ))}
      </div>
      {menu && (
        <ContextMenu
          label={tr('kube.kubeProblems.problemMenu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </div>
  );
}
