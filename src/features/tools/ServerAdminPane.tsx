import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { call, errorText } from '../../lib/ipc';
import { formatBytes } from '../../lib/formatBytes';
import './tools.css';
import './serverAdmin.css';

type Section = 'services' | 'disk' | 'containers';
type Query =
  | { kind: 'services' | 'containers' }
  | { kind: 'disk'; path: string }
  | { kind: 'journal'; unit: string }
  | { kind: 'containerLog'; id: string };
type Entry = { key: string; name: string; detail: string; failed: boolean; kib: number | null };
type Report = { rows: Entry[]; log: string | null; total: number | null; warning: string | null };
type Props = { id: string; name: string; folder: string; startDisk: boolean; visible: boolean };
const titles: Record<Section, string> = {
  get services() {
    return tr('tools.serverAdminPane.service');
  },
  get disk() {
    return tr('tools.serverAdminPane.diskCapacity');
  },
  containers: 'Docker',
};

export default function ServerAdminPane({ id, name, folder, startDisk, visible }: Props) {
  const [section, setSection] = useState<Section>(startDisk ? 'disk' : 'services');
  return (
    <section
      className="tool-pane server-admin"
      aria-label={tr('tools.serverAdminPane.serverManagement')}
    >
      <h2>{richText('tools.serverAdminPane.serverManagement2', { name })}</h2>
      <nav aria-label={tr('tools.serverAdminPane.serverManagementTool')}>
        {(Object.keys(titles) as Section[]).map((item) => (
          <button key={item} aria-pressed={section === item} onClick={() => setSection(item)}>
            {titles[item]}
          </button>
        ))}
      </nav>
      <Inspector key={section} {...{ id, section, folder, visible }} />
    </section>
  );
}

function Inspector({
  id,
  section,
  folder,
  visible,
}: {
  id: string;
  section: Section;
  folder: string;
  visible: boolean;
}) {
  const [query, setQuery] = useState<Query>(() =>
    section === 'disk' ? { kind: 'disk', path: folder } : { kind: section },
  );
  const [path, setPath] = useState(folder);
  const [subject, setSubject] = useState('');
  const [filter, setFilter] = useState('');
  const [failedOnly, setFailedOnly] = useState(false);
  const [follow, setFollow] = useState(false);
  const [revision, refresh] = useState(0);
  const [result, setResult] = useState<{
    query: Query;
    revision: number;
    report?: Report;
    error?: string;
  } | null>(null);
  const [choice, setChoice] = useState('');
  const logs = query.kind === 'journal' || query.kind === 'containerLog';
  useEffect(() => {
    if (!visible) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function load() {
      try {
        const report = await call<Report>('server_inspect', { id, query });
        if (active) setResult({ query, revision, report });
      } catch (e) {
        if (active) setResult({ query, revision, error: errorText(e) });
      }
      // A failed read is tried again too: one refused channel must not end following for good.
      if (active && follow && logs) timer = setTimeout(() => void load(), 3000);
    }
    void load();
    return () => {
      active = false;
      clearTimeout(timer);
    };
  }, [id, query, revision, follow, logs, visible]);
  const current = result?.query === query && result.revision === revision ? result : null;
  const report = current?.report;
  const rows =
    report?.rows.filter(
      (row) => (!failedOnly || row.failed) && row.name.toLowerCase().includes(filter.toLowerCase()),
    ) ?? [];
  const selected = rows.find((row) => row.key === choice) ?? rows[0];
  function scan(next: string) {
    setPath(next);
    setFilter('');
    setChoice('');
    setQuery({ kind: 'disk', path: next });
  }
  function inspect(row: Entry) {
    if (section === 'disk') return scan(row.key);
    setSubject(row.name);
    setQuery(
      section === 'services'
        ? { kind: 'journal', unit: row.key }
        : { kind: 'containerLog', id: row.key },
    );
  }
  return (
    <>
      {query.kind === 'disk' && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            scan(path);
          }}
        >
          <label>
            {tr('tools.serverAdminPane.folderToAnalyze')}
            <input value={path} onChange={(e) => setPath(e.target.value)} required pattern="/.*" />
          </label>
          <button type="submit" disabled={!current && path === query.path}>
            {tr('tools.serverAdminPane.analyze')}
          </button>
          <button
            type="button"
            disabled={query.path === '/'}
            onClick={() =>
              scan(query.path.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/')
            }
          >
            {tr('tools.serverAdminPane.parentFolder')}
          </button>
        </form>
      )}
      {logs ? (
        <div className="server-actions">
          <button
            onClick={() => {
              setFollow(false);
              setQuery({ kind: section === 'services' ? 'services' : 'containers' });
            }}
          >
            {tr('tools.serverAdminPane.list')}
          </button>
          <strong>{subject}</strong>
          <label>
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
            {tr('tools.serverAdminPane.logAutoRefresh3s')}
          </label>
        </div>
      ) : (
        <div className="server-actions">
          <label>
            {tr('tools.serverAdminPane.searchByName')}
            <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </label>
          {section === 'services' && (
            <label>
              <input
                type="checkbox"
                checked={failedOnly}
                onChange={(e) => setFailedOnly(e.target.checked)}
              />
              {tr('tools.serverAdminPane.failuresOnly')}
            </label>
          )}
        </div>
      )}
      <div className="server-actions">
        <button disabled={!current} onClick={() => refresh((n) => n + 1)}>
          {tr('tools.serverAdminPane.refresh')}
        </button>
        {query.kind === 'disk' && report?.total != null && (
          <span>
            {richText('tools.serverAdminPane.total', {
              path: query.path,
              value2: formatBytes(report.total * 1024),
            })}
          </span>
        )}
      </div>
      {!current && <p role="status">{tr('tools.serverAdminPane.loading')}</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {report?.warning && <p role="status">{report.warning}</p>}
      {report &&
        (logs ? (
          <pre tabIndex={0} aria-label={tr('tools.serverAdminPane.recentLogs')}>
            {report.log || tr('tools.serverAdminPane.noLogsToDisplay')}
          </pre>
        ) : selected ? (
          <>
            <select
              size={Math.max(2, Math.min(14, rows.length))}
              aria-label={titles[section] + tr('tools.serverAdminPane.list2')}
              value={selected.key}
              onChange={(e) => setChoice(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  inspect(selected);
                }
              }}
              onDoubleClick={() => inspect(selected)}
            >
              {rows.map((row) => (
                <option key={row.key} value={row.key}>
                  {row.name} · {row.kib === null ? row.detail : formatBytes(row.kib * 1024)}
                </option>
              ))}
            </select>
            <button className="server-open" onClick={() => inspect(selected)}>
              {section === 'disk'
                ? tr('tools.serverAdminPane.folderAnalysis')
                : tr('tools.serverAdminPane.openRecentLog')}
            </button>
          </>
        ) : (
          <p role="status">
            {section === 'disk'
              ? tr('tools.serverAdminPane.noSubfoldersToDisplay')
              : tr('tools.serverAdminPane.noItemsToDisplay')}
          </p>
        ))}
    </>
  );
}
