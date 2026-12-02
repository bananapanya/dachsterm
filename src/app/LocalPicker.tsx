import { Dialog } from '../components/Dialog';
import { Icon } from '../components/Icon';
import type { LocalCatalog, LocalTarget } from '../features/terminal/session';
import { desktop } from '../lib/ipc';

/** Opens a shell of this computer without a saved connection: PowerShell, WSL or the login shell. */
export function LocalPicker({
  catalog,
  loading,
  open,
  refresh,
  close,
}: {
  catalog: LocalCatalog;
  loading: boolean;
  open: (target: LocalTarget) => void;
  refresh: () => void;
  close: () => void;
}) {
  return (
    <Dialog
      title="로컬 터미널 열기"
      description="서버 등록 없이 이 컴퓨터에서 셸을 엽니다. WSL은 배포판의 기본 사용자로 열립니다."
      size="small"
      close={close}
    >
      {loading && <p role="status">이 컴퓨터의 셸을 찾는 중…</p>}
      {!desktop && (
        <p className="dialog-empty">
          데스크톱 앱에서 PowerShell·WSL 또는 macOS 기본 셸을 자동으로 찾습니다.
        </p>
      )}
      <div className="local-picker">
        {catalog.targets.map((target) => (
          <button key={target.id} onClick={() => open(target)}>
            <Icon name="terminal" size={16} />
            <strong>{target.name}</strong>
            <span>{target.kind === 'wsl' ? 'WSL 배포판' : '로컬 셸'}</span>
          </button>
        ))}
      </div>
      {catalog.warning && <p role="alert">{catalog.warning}</p>}
      {!loading && desktop && !catalog.targets.length && (
        <p className="dialog-empty">찾은 셸이 없습니다. 설치 상태를 확인하고 새로고침하세요.</p>
      )}
      <div className="form-actions">
        <button className="start" disabled={!desktop || loading} onClick={refresh}>
          <Icon name="refresh" size={14} />
          목록 새로고침
        </button>
        <button onClick={close}>닫기</button>
      </div>
    </Dialog>
  );
}
