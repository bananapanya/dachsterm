import { useTranslation, type MessageKey } from '../../../lib/i18n';
type Issue = { kind: string; location: string };
export type Preview = {
  revision: string;
  changes: { kind: 'add' | 'update' | 'missing'; path: string }[];
  issues: Issue[];
};
export type Report = {
  root: string;
  folders: number;
  requests: number;
  environments: number;
  renamed: { from: string; to: string }[];
  issues: Issue[];
};
const issueKeys: Record<string, MessageKey> = {
  auth: 'api.exchange.issueAuth',
  script: 'api.exchange.issueScript',
  secret: 'api.exchange.issueSecret',
  reference: 'api.exchange.issueRef',
  body: 'api.request.body',
  parameter: 'api.request.params',
  security: 'api.request.auth',
  server: 'api.exchange.server',
  item: 'api.request.request',
  example: 'api.request.example',
  tag: 'api.exchange.tag',
  variable: 'api.exchange.variable',
};

export function ImportIssues({ issues }: { issues: Issue[] }) {
  const t = useTranslation();
  return issues.length ? (
    <details>
      <summary>
        {t('api.exchange.issues')} ({issues.length})
      </summary>
      <ul>
        {issues.map((v, i) => (
          <li key={i}>
            {t(issueKeys[v.kind] ?? 'api.exchange.unsupported')} · {v.location}
          </li>
        ))}
      </ul>
    </details>
  ) : null;
}

export function ImportReport({
  report,
  collection,
  close,
}: {
  report: Report;
  collection: string;
  close: () => void;
}) {
  const t = useTranslation();
  return (
    <>
      <p>
        {t('api.exchange.counts', {
          requests: report.requests,
          folders: report.folders,
          environments: report.environments,
        })}
      </p>
      <p>{collection}</p>
      {!!report.renamed.length && (
        <>
          <h3>{t('api.exchange.renamed')}</h3>
          <ul>
            {report.renamed.map((r, i) => (
              <li key={i}>
                {r.from} → {r.to}
              </li>
            ))}
          </ul>
        </>
      )}
      {!!report.issues.length && (
        <>
          <h3>{t('api.exchange.issues')}</h3>
          <ul>
            {report.issues.map((r, i) => (
              <li key={i}>
                {t(issueKeys[r.kind] ?? 'api.exchange.unsupported')} · {r.location}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="form-actions">
        <button onClick={close}>{t('common.close')}</button>
      </div>
    </>
  );
}
export function MergePreview({
  preview,
  busy,
  back,
  apply,
}: {
  preview: Preview;
  busy: boolean;
  back(): void;
  apply(): void;
}) {
  const t = useTranslation();
  return (
    <>
      {preview.changes.length ? (
        <ul className="api-merge-changes">
          {preview.changes.map(({ kind, path }) => (
            <li key={path}>
              <strong>{t(`api.exchange.${kind}`)}</strong>
              {' · '}
              <span>{path}</span>
            </li>
          ))}
        </ul>
      ) : (
        <p role="status">{t('api.exchange.noChanges')}</p>
      )}
      <ImportIssues issues={preview.issues} />
      <div className="form-actions">
        <button disabled={busy} onClick={back}>
          {t('api.exchange.editSource')}
        </button>
        <button className="primary" disabled={busy || !preview.changes.length} onClick={apply}>
          {t('api.exchange.mergeApply')}
        </button>
      </div>
    </>
  );
}
