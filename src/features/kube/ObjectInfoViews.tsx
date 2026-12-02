import { tr } from '../../lib/i18n';
import type { Condition, NodeOverview, WorkloadOverview } from './objectTypes';
import { amountText, conditionHealth, rolloutState } from './objectPanel';
import { formatTime } from './podPanel';
import { nodeState } from './tree';
import { formatCpu, formatMemory, statusMark } from './treeFormat';
import type { Health } from './treePods';

const joined = (parts: (string | false | null | undefined)[]) =>
  parts.filter((part): part is string => !!part).join(' · ');

function HealthText({ health, text }: { health: Health; text: string }) {
  return (
    <span className={`kube-health ${health}`}>
      <span aria-hidden="true">{statusMark[health]} </span>
      {text}
    </span>
  );
}

function ConditionTable({ conditions }: { conditions: Condition[] }) {
  return (
    <>
      <h3>{tr('kube.objectInfoViews.conditions')}</h3>
      {conditions.length === 0 && (
        <p className="kube-panel-note">{tr('kube.objectInfoViews.noConditions')}</p>
      )}
      {conditions.length > 0 && (
        <table className="kube-table">
          <thead>
            <tr>
              <th>{tr('kube.podInfoViews.type')}</th>
              <th>{tr('kube.podInfoViews.status')}</th>
              <th>{tr('kube.podInfoViews.reason')}</th>
              <th>{tr('kube.podInfoViews.message')}</th>
              <th>{tr('kube.objectInfoViews.changedAt')}</th>
            </tr>
          </thead>
          <tbody>
            {conditions.map((condition) => (
              <tr
                key={condition.conditionType}
                className={conditionHealth(condition) === 'ok' ? '' : 'warn'}
              >
                <td>{condition.conditionType}</td>
                <td>{condition.status}</td>
                <td>{condition.reason}</td>
                <td className="kube-wrap">{condition.message}</td>
                <td>{condition.changed && formatTime(condition.changed)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </>
  );
}

const pair = (first: number | null, second: number | null, format: (n: number) => string) =>
  first === null && second === null
    ? ''
    : `${first === null ? '-' : format(first)} / ${second === null ? '-' : format(second)}`;

function replicaText({ replicas, job }: WorkloadOverview) {
  if (job)
    return tr('kube.objectInfoViews.jobProgress', {
      succeeded: job.succeeded,
      completions: job.completions ?? '-',
      active: job.active,
      failed: job.failed,
    });
  const count = (key: Parameters<typeof tr>[0], value: number | null) =>
    value !== null && tr(key, { value });
  return joined([
    tr('kube.objectInfoViews.ready', {
      ready: replicas.ready ?? 0,
      desired: replicas.desired ?? 0,
    }),
    count('kube.objectInfoViews.updated', replicas.updated),
    count('kube.objectInfoViews.available', replicas.available),
    !!replicas.unavailable && count('kube.objectInfoViews.unavailable', replicas.unavailable),
    !!replicas.misscheduled && count('kube.objectInfoViews.misscheduled', replicas.misscheduled),
  ]);
}

function strategyText({ rollout }: WorkloadOverview) {
  return joined([
    rollout.strategy,
    rollout.maxSurge && `maxSurge ${rollout.maxSurge}`,
    rollout.maxUnavailable && `maxUnavailable ${rollout.maxUnavailable}`,
    rollout.partition !== null && `partition ${rollout.partition}`,
  ]);
}

function revisionText({ rollout }: WorkloadOverview) {
  if (rollout.revision) return rollout.revision;
  if (rollout.updateRevision && rollout.currentRevision !== rollout.updateRevision)
    return `${rollout.currentRevision} → ${rollout.updateRevision}`;
  return rollout.currentRevision;
}

export function WorkloadOverviewView({ overview }: { overview: WorkloadOverview }) {
  const state = rolloutState(overview);
  const { job } = overview;
  const strategy = strategyText(overview);
  const revision = revisionText(overview);
  return (
    <div className="kube-info">
      <dl className="kube-facts">
        <dt>{tr('kube.podInfoViews.status')}</dt>
        <dd>
          <HealthText health={state.health} text={state.text} />
        </dd>
        <dt>{job ? tr('kube.objectInfoViews.progress') : tr('kube.objectInfoViews.replicas')}</dt>
        <dd>{replicaText(overview)}</dd>
        {strategy && <dt>{tr('kube.objectInfoViews.strategy')}</dt>}
        {strategy && <dd>{strategy}</dd>}
        {revision && <dt>{tr('kube.objectInfoViews.revision')}</dt>}
        {revision && <dd>{revision}</dd>}
        {job?.backoffLimit != null && <dt>{tr('kube.objectInfoViews.backoffLimit')}</dt>}
        {job?.backoffLimit != null && <dd>{job.backoffLimit}</dd>}
        {job?.started && <dt>{tr('kube.objectInfoViews.startedAt')}</dt>}
        {job?.started && <dd>{formatTime(job.started)}</dd>}
        {job?.finished && <dt>{tr('kube.objectInfoViews.finishedAt')}</dt>}
        {job?.finished && <dd>{formatTime(job.finished)}</dd>}
        {overview.ownerKind && <dt>{tr('kube.objectInfoViews.owner')}</dt>}
        {overview.ownerKind && <dd>{`${overview.ownerKind}/${overview.ownerName}`}</dd>}
        <dt>Selector</dt>
        <dd className="kube-wrap">
          {overview.selector
            ? overview.selector.join(', ') || tr('common.none')
            : tr('kube.objectInfoViews.selectorUnreadable')}
        </dd>
        <dt>{tr('kube.podInfoViews.createdAt')}</dt>
        <dd>{formatTime(overview.created)}</dd>
      </dl>
      <ConditionTable conditions={overview.conditions} />
      <h3>{tr('kube.podInfoViews.container')}</h3>
      <table className="kube-table">
        <thead>
          <tr>
            <th>{tr('kube.podInfoViews.container')}</th>
            <th>{tr('kube.podInfoViews.image')}</th>
            <th>{tr('kube.objectInfoViews.cpuRequestLimit')}</th>
            <th>{tr('kube.objectInfoViews.memoryRequestLimit')}</th>
          </tr>
        </thead>
        <tbody>
          {overview.containers.map((c) => (
            <tr key={`${c.init}/${c.name}`}>
              <td>
                {c.init ? tr('kube.objectInfoViews.initContainer', { name: c.name }) : c.name}
              </td>
              <td className="kube-wrap">{c.image}</td>
              <td>{pair(c.cpuRequest, c.cpuLimit, formatCpu)}</td>
              <td>{pair(c.memoryRequest, c.memoryLimit, formatMemory)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function NodeOverviewView({ overview }: { overview: NodeOverview }) {
  const ready = overview.conditions.some(
    (item) => item.conditionType === 'Ready' && item.status === 'True',
  );
  const state = nodeState({
    name: overview.name,
    ready,
    unschedulable: overview.unschedulable,
    cpuAllocatable: null,
    memoryAllocatable: null,
  });
  const { info } = overview;
  return (
    <div className="kube-info">
      <dl className="kube-facts">
        <dt>{tr('kube.podInfoViews.status')}</dt>
        <dd>
          <HealthText health={state.health} text={state.text} />
        </dd>
        <dt>{tr('kube.objectInfoViews.scheduling')}</dt>
        <dd>
          {overview.unschedulable
            ? tr('kube.objectInfoViews.cordoned')
            : tr('kube.objectInfoViews.schedulable')}
        </dd>
        {overview.roles.length > 0 && <dt>{tr('kube.objectInfoViews.roles')}</dt>}
        {overview.roles.length > 0 && <dd>{overview.roles.join(', ')}</dd>}
        <dt>{tr('kube.objectInfoViews.addresses')}</dt>
        <dd className="kube-wrap">
          {overview.addresses.map((item) => `${item.addressType} ${item.address}`).join(' · ') ||
            tr('common.none')}
        </dd>
        <dt>{tr('kube.objectInfoViews.system')}</dt>
        <dd className="kube-wrap">
          {joined([info.kubelet, info.osImage, info.kernel, info.runtime, info.architecture])}
        </dd>
        <dt>{tr('kube.podInfoViews.createdAt')}</dt>
        <dd>{formatTime(overview.created)}</dd>
      </dl>
      <ConditionTable conditions={overview.conditions} />
      <h3>{tr('kube.objectInfoViews.resources')}</h3>
      <table className="kube-table">
        <thead>
          <tr>
            <th>{tr('kube.objectInfoViews.resource')}</th>
            <th>{tr('kube.objectInfoViews.capacity')}</th>
            <th>{tr('kube.objectInfoViews.allocatable')}</th>
          </tr>
        </thead>
        <tbody>
          {overview.resources.map((item) => (
            <tr key={item.name}>
              <td>{item.name}</td>
              <td>{amountText(item.measure, item.capacity)}</td>
              <td>{amountText(item.measure, item.allocatable)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <h3>Taint</h3>
      {overview.taints.length === 0 && (
        <p className="kube-panel-note">{tr('kube.objectInfoViews.noTaints')}</p>
      )}
      <ul className="kube-object-taints">
        {overview.taints.map((taint) => {
          const text = `${taint.key}${taint.value ? `=${taint.value}` : ''}:${taint.effect}`;
          return <li key={text}>{text}</li>;
        })}
      </ul>
    </div>
  );
}
