import { useState, type KeyboardEvent } from 'react';
import { Dialog } from '../components/Dialog';
import { errorText } from '../lib/ipc';
import {
  cleanName,
  MAX_NAME,
  tunnelRoute,
  unsavedText,
  type Capture,
  type NamedWorkspaceEntry,
  type SavedTab,
} from './workspaceSnapshot';
import './namedWorkspaces.css';

/** Enter while a Korean syllable is being composed finishes the syllable, not the form. */
export const composingEnter = (event: KeyboardEvent) => {
  if (event.key === 'Enter' && event.nativeEvent.isComposing) event.preventDefault();
};

export const tabLine = (tab: SavedTab) =>
  tab.kind === 'chat'
    ? `채팅 · ${tab.label}${tab.folder ? ` · ${tab.folder}` : ''}`
    : `${tab.label}${tab.folder ? ` · ${tab.folder}` : ''}`;

/**
 * "Save the layout as a workspace": the name, what is kept and what is not, and the running saved
 * tunnels to start with it. A name in use asks once more before it is replaced.
 */
export function WorkspaceSaveDialog({
  capture,
  entries,
  initialName,
  save,
  close,
}: {
  capture: Capture;
  entries: readonly NamedWorkspaceEntry[];
  initialName: string;
  /** Saves over `replace` when given. Rejects with the reason it could not. */
  save: (name: string, replace: NamedWorkspaceEntry | null, tunnels: string[]) => Promise<void>;
  close: () => void;
}) {
  const [name, setName] = useState(initialName);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [tunnels, setTunnels] = useState(() => new Set(capture.tunnels.map((t) => t.config.id)));
  const clean = cleanName(name);
  const same = entries.find((e) => e.name === clean) ?? null;
  const unsaved = unsavedText(capture);
  const tooLong = [...clean].length > MAX_NAME;
  const submit = async () => {
    if (!capture.data || !clean || tooLong || busy) return;
    if (same && !confirm) return setConfirm(true);
    setBusy(true);
    try {
      await save(clean, same, [...tunnels]);
      close();
    } catch (e) {
      setError(errorText(e));
      setBusy(false);
    }
  };
  return (
    <Dialog title="작업 공간으로 저장" size="medium" close={close} className="named-workspace">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        {error && <p role="alert">{error}</p>}
        <label>
          이름
          <input
            value={name}
            autoFocus
            maxLength={200}
            onKeyDown={composingEnter}
            onChange={(e) => {
              setName(e.target.value);
              setConfirm(false);
              setError('');
            }}
          />
        </label>
        {tooLong && <p className="field-help">이름은 60자까지 쓸 수 있습니다.</p>}
        {capture.data ? (
          <section aria-label="저장할 탭">
            <h3>저장할 탭 {capture.tabs.length}개</h3>
            <ul className="named-workspace-list">
              {capture.tabs.map((tab, i) => (
                <li key={i}>{tabLine(tab)}</li>
              ))}
            </ul>
          </section>
        ) : (
          <p role="alert">저장할 터미널·채팅 탭이 없습니다.</p>
        )}
        {unsaved && <p className="field-help">{unsaved} — 터미널·채팅 탭만 저장합니다.</p>}
        {capture.tunnels.length > 0 && (
          <fieldset>
            <legend>함께 켤 터널</legend>
            {capture.tunnels.map(({ config, label }) => (
              <label className="checkbox" key={config.id}>
                <input
                  type="checkbox"
                  checked={tunnels.has(config.id)}
                  onChange={(e) => {
                    const next = new Set(tunnels);
                    if (e.target.checked) next.add(config.id);
                    else next.delete(config.id);
                    setTunnels(next);
                  }}
                />
                {label} · {tunnelRoute(config)}
              </label>
            ))}
          </fieldset>
        )}
        {capture.autoStart.length > 0 && (
          <p className="field-help">
            연결 시 자동 시작: {capture.autoStart.map((t) => t.label).join(', ')}
          </p>
        )}
        <p className="field-help">
          비밀번호와 입력한 명령은 저장하지 않습니다. 열 때 평소처럼 인증을 묻습니다.
        </p>
        {same && confirm && (
          <p role="alert">
            같은 이름의 작업 공간이 있습니다. 덮어쓰면 탭과 배치가 바뀌고 이름 붙인 폴더는 남습니다.
          </p>
        )}
        <div className="form-actions">
          <button type="button" onClick={close}>
            취소
          </button>
          <button className="primary" disabled={!capture.data || !clean || tooLong || busy}>
            {same && confirm ? '덮어쓰기' : '저장'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
