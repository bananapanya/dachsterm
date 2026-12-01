import { richText, tr } from '../../lib/i18n';
import { ItemRow } from './DashboardRows';
import { staleNote } from './dashboard';
import { Mark, Panel, Rows } from './KubeDashboard';
import { problemKinds, type SnapshotStore } from './polling';
import type { ProblemSection } from './problems';
import type { TreeTarget } from './treeReveal';
import './kubeIssues.css';

/** Everything wrong right now, one section for each kind of problem. */
export function KubeProblems({
  sections,
  store,
  reveal,
  alerts,
  setAlerts,
  alertError,
}: {
  sections: ProblemSection[];
  store: SnapshotStore;
  reveal: (target: TreeTarget) => void;
  alerts: boolean;
  setAlerts: (on: boolean) => void;
  alertError: string;
}) {
  const stale = staleNote(store, problemKinds);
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
                  <li key={problem.key}>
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
    </div>
  );
}
