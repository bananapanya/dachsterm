import { useLocalizedMemo, richText, tr } from '../../lib/i18n';
import { hostGroups, ingressProblems, type IngressData } from './ingressModel';
import { stateNote } from './polling';
import { statusMark } from './treeFormat';

/** The dashboard's ingress area: only what is wrong. A row opens the ingress screen on that host. */
export function IngressPanel({ data, open }: { data: IngressData; open: (host: string) => void }) {
  const problems = useLocalizedMemo(() => ingressProblems(hostGroups(data)), [data]);
  const waiting = data.ingresses === null;
  return (
    <section className="kube-dash-panel" aria-label={tr('kube.ingressPanel.ingress')}>
      <h3>{tr('kube.ingressPanel.ingress')}</h3>
      {waiting ? (
        <p className="kube-dash-empty">
          {data.state && data.state.kind !== 'ready'
            ? stateNote(data.state)
            : tr('kube.ingressPanel.loading')}
        </p>
      ) : problems.items.length === 0 ? (
        <p className="kube-dash-empty">{tr('kube.ingressPanel.normal')}</p>
      ) : (
        <>
          <ul className="kube-dash-list">
            {problems.items.map((group) => (
              <li key={group.label}>
                <button className="kube-dash-row under" onClick={() => open(group.host)}>
                  <span className="kube-dash-name" title={group.label}>
                    <span className={`kube-health ${group.health}`} aria-hidden="true">
                      {statusMark[group.health]}
                    </span>{' '}
                    {group.label}
                  </span>
                  <span className="kube-dash-reason" title={group.problems.join(', ')}>
                    {group.problems.join(', ')}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {problems.more > 0 && (
            <p className="kube-dash-more">
              {richText('kube.ingressPanel.external', { more: problems.more })}
            </p>
          )}
        </>
      )}
    </section>
  );
}
