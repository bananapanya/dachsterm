import { useEffect, useState } from 'react';
import { Dialog } from '../components/Dialog';
import { errorText } from '../lib/ipc';
import type { NamedFolder } from '../lib/workspaceFolders';
import { composingEnter } from './WorkspaceSaveDialog';
import {
  cleanName,
  MAX_NAME,
  type NamedWorkspace,
  type NamedWorkspaceEntry,
  type SavedNode,
} from './workspaceSnapshot';
import './namedWorkspaces.css';

const countTabs = (node: SavedNode): number =>
  node.type === 'group' ? node.tabs.length : node.children.reduce((n, c) => n + countTabs(c), 0);
const when = (seconds: number) =>
  new Date(seconds * 1000).toLocaleString('ko-KR', { dateStyle: 'medium', timeStyle: 'short' });

type Mode = 'view' | 'rename' | 'remove';

/** The saved workspaces: open one, rename it, delete it, or drop one of its named folders. */
export function WorkspaceListDialog({
  entries,
  load,
  open,
  rename,
  remove,
  removeFolder,
  close,
}: {
  entries: readonly NamedWorkspaceEntry[];
  load: (id: string) => Promise<NamedWorkspace>;
  open: (id: string) => void;
  rename: (id: string, name: string) => Promise<void>;
  remove: (id: string) => Promise<void>;
  /** Absent where named folders are not kept. */
  removeFolder?: (id: string, folder: NamedFolder) => Promise<void>;
  close: () => void;
}) {
  const [picked, setChosen] = useState(entries[0]?.id ?? '');
  // A deleted workspace leaves the list; the first one is chosen then.
  const chosen = entries.some((e) => e.id === picked) ? picked : (entries[0]?.id ?? '');
  const [detail, setDetail] = useState<NamedWorkspace | string | null>(null);
  const [mode, setMode] = useState<Mode>('view');
  const [name, setName] = useState('');
  const [error, setError] = useState('');
  const entry = entries.find((e) => e.id === chosen);
  useEffect(() => {
    if (!chosen) return;
    let alive = true;
    load(chosen).then(
      (workspace) => alive && setDetail(workspace),
      (e: unknown) => alive && setDetail(errorText(e)),
    );
    return () => {
      alive = false;
    };
  }, [chosen, load, entries]);
  const act = (work: Promise<void>) =>
    work.then(
      () => setMode('view'),
      (e: unknown) => setError(errorText(e)),
    );
  const loaded = typeof detail === 'object' && detail?.id === chosen ? detail : null;
  if (!entries.length)
    return (
      <Dialog title="작업 공간" size="small" close={close}>
        <p>
          저장한 작업 공간이 없습니다. 탭 메뉴나 팔레트의 <q>지금 배치를 작업 공간으로 저장…</q>
          으로 저장하세요.
        </p>
        <div className="form-actions">
          <button onClick={close}>닫기</button>
        </div>
      </Dialog>
    );
  return (
    <Dialog title="작업 공간" size="medium" close={close} className="named-workspace">
      {error && <p role="alert">{error}</p>}
      <fieldset>
        <legend>저장한 작업 공간</legend>
        {entries.map((e) => (
          <label className="checkbox named-workspace-entry" key={e.id}>
            <input
              type="radio"
              name="named-workspace"
              checked={e.id === chosen}
              onChange={() => {
                setChosen(e.id);
                setMode('view');
                setError('');
              }}
            />
            <span>{e.name}</span>
            <small>{when(e.updated)}</small>
          </label>
        ))}
      </fieldset>
      {typeof detail === 'string' && <p role="alert">{detail}</p>}
      {loaded && (
        <section aria-label="작업 공간 내용">
          <p className="field-help">
            탭 {countTabs(loaded.data.root)}개 · 이름 붙인 폴더 {loaded.data.folders.length}개
          </p>
          {removeFolder && loaded.data.folders.length > 0 && (
            <ul className="named-workspace-list">
              {loaded.data.folders.map((folder) => (
                <li key={`${folder.place.kind}:${folder.path}`}>
                  <span>
                    {folder.name} · {folder.path}
                  </span>
                  <button
                    type="button"
                    onClick={() => void act(removeFolder(loaded.id, folder))}
                    aria-label={`${folder.name} 폴더 빼기`}
                  >
                    빼기
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
      {mode === 'rename' && entry && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const clean = cleanName(name);
            if (!clean || [...clean].length > MAX_NAME)
              return setError('이름은 1~60자로 입력하세요.');
            void act(rename(entry.id, clean));
          }}
        >
          <label>
            새 이름
            <input
              value={name}
              autoFocus
              onKeyDown={composingEnter}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <div className="form-actions">
            <button type="button" onClick={() => setMode('view')}>
              취소
            </button>
            <button className="primary">이름 바꾸기</button>
          </div>
        </form>
      )}
      {mode === 'remove' && entry && (
        <>
          <p role="alert">
            &apos;{entry.name}&apos; 작업 공간을 삭제할까요? 열린 탭은 닫히지 않습니다.
          </p>
          <div className="form-actions">
            <button onClick={() => setMode('view')}>취소</button>
            <button className="danger" onClick={() => void act(remove(entry.id))}>
              삭제
            </button>
          </div>
        </>
      )}
      {mode === 'view' && (
        <div className="form-actions">
          <button
            onClick={() => {
              setName(entry?.name ?? '');
              setError('');
              setMode('rename');
            }}
            disabled={!loaded}
          >
            이름 바꾸기…
          </button>
          <button onClick={() => setMode('remove')} disabled={!entry}>
            삭제…
          </button>
          <button className="primary" onClick={() => open(chosen)} disabled={!loaded}>
            열기
          </button>
        </div>
      )}
    </Dialog>
  );
}
