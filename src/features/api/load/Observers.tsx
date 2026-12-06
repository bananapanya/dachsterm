import { useState, type ReactNode } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { number, type Point, type Observation } from './model';
type Series = { label: string; values: (number | null)[] };
export function Observers({
  points,
  cursor,
  chart,
}: {
  points: Point[];
  cursor: number;
  chart: (series: Series[]) => ReactNode;
}) {
  const t = useTranslation();
  const [profile, setProfile] = useState(''),
    [pod, setPod] = useState('');
  const targets = points.at(-1)?.observers;
  const selected = targets?.find((s) => s.profileId === profile) ?? targets?.[0];
  if (!selected) return null;
  const rows = points.map((p) => p.observers?.find((s) => s.profileId === selected.profileId));
  const reading = rows[cursor];
  const podName = reading?.pods.some((s) => s.name === pod) ? pod : reading?.pods[0]?.name;
  const series = (label: string, fn: (r: Observation) => number | null | undefined) => ({
    label,
    values: rows.map((r) => (r ? (fn(r) ?? null) : null)),
  });
  const pods = podName ? rows.map((r) => r?.pods.find((p) => p.name === podName)) : null;
  return (
    <section>
      <label>
        {t('api.load.observers')}
        <select
          value={selected.profileId}
          onChange={(e) => {
            setProfile(e.target.value);
            setPod('');
          }}
        >
          {targets?.map((target) => (
            <option value={target.profileId} key={target.profileId}>
              {target.name || target.profileId}
            </option>
          ))}
        </select>
      </label>
      {reading?.error && <p role="status">{reading.error}</p>}
      {chart([
        series('CPU %', (r) => r.cpu),
        series(t('api.monitor.memoryPct'), (r) =>
          r.memoryTotal ? (100 * (r.memoryUsed ?? 0)) / r.memoryTotal : null,
        ),
      ])}
      {chart([
        series('RX KiB/s', (r) => (r.rx == null ? null : r.rx / 1024)),
        series('TX KiB/s', (r) => (r.tx == null ? null : r.tx / 1024)),
      ])}
      {reading?.load && <p>Load · {reading.load}</p>}
      {reading?.disks?.map((d) => (
        <p key={d.mount}>
          {d.mount} · {number(d.total ? (d.used / d.total) * 100 : null)} %
        </p>
      ))}
      {reading?.podError && <p role="status">{reading.podError}</p>}
      {reading && (reading.podCount ?? 0) > reading.pods.length && (
        <p>
          {t('api.monitor.truncated', { shown: reading.pods.length, total: reading.podCount ?? 0 })}
        </p>
      )}
      {pods && reading && (
        <>
          <label>
            {reading.namespace} / Pod
            <select value={podName} onChange={(e) => setPod(e.target.value)}>
              {reading.pods.map((p) => (
                <option key={p.name}>{p.name}</option>
              ))}
            </select>
          </label>
          {chart([{ label: 'CPU m', values: pods.map((p) => p?.cpuMillis ?? null) }])}
          {chart([
            {
              label: 'MiB',
              values: pods.map((p) => (p?.memoryBytes == null ? null : p.memoryBytes / 1048576)),
            },
          ])}
          {chart([
            { label: t('api.monitor.restarts'), values: pods.map((p) => p?.restarts ?? null) },
          ])}
        </>
      )}
    </section>
  );
}
