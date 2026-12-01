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
  services: '서비스',
  disk: '디스크 용량',
  containers: 'Docker',
};

export default function ServerAdminPane({ id, name, folder, startDisk, visible }: Props) {
  const [section, setSection] = useState<Section>(startDisk ? 'disk' : 'services');
  return (
    <section className="tool-pane server-admin" aria-label="서버 관리">
      <h2>서버 관리 · {name}</h2>
      <nav aria-label="서버 관리 도구">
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
        if (!active) return;
        setResult({ query, revision, report });
        if (follow && logs) timer = setTimeout(() => void load(), 3000);
      } catch (e) {
        if (active) setResult({ query, revision, error: errorText(e) });
      }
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
            분석할 폴더
            <input value={path} onChange={(e) => setPath(e.target.value)} required pattern="/.*" />
          </label>
          <button type="submit" disabled={!current && path === query.path}>
            분석
          </button>
          <button
            type="button"
            disabled={query.path === '/'}
            onClick={() =>
              scan(query.path.replace(/\/+$/, '').split('/').slice(0, -1).join('/') || '/')
            }
          >
            상위 폴더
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
            목록으로
          </button>
          <strong>{subject}</strong>
          <label>
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
            로그 자동 갱신 (3초)
          </label>
        </div>
      ) : (
        <div className="server-actions">
          <label>
            이름 검색
            <input type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
          </label>
          {section === 'services' && (
            <label>
              <input
                type="checkbox"
                checked={failedOnly}
                onChange={(e) => setFailedOnly(e.target.checked)}
              />
              실패만
            </label>
          )}
        </div>
      )}
      <div className="server-actions">
        <button disabled={!current} onClick={() => refresh((n) => n + 1)}>
          새로 고침
        </button>
        {query.kind === 'disk' && report?.total != null && (
          <span>
            {query.path} · 합계 {formatBytes(report.total * 1024)}
          </span>
        )}
      </div>
      {!current && <p role="status">조회 중…</p>}
      {current?.error && <p role="alert">{current.error}</p>}
      {report?.warning && <p role="status">{report.warning}</p>}
      {report &&
        (logs ? (
          <pre tabIndex={0} aria-label="최근 로그">
            {report.log || '표시할 로그가 없습니다.'}
          </pre>
        ) : selected ? (
          <>
            <select
              size={Math.max(2, Math.min(14, rows.length))}
              aria-label={titles[section] + ' 목록'}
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
              {section === 'disk' ? '선택 폴더 분석' : '최근 로그 열기'}
            </button>
          </>
        ) : (
          <p role="status">
            {section === 'disk' ? '표시할 하위 폴더가 없습니다.' : '표시할 항목이 없습니다.'}
          </p>
        ))}
    </>
  );
}
