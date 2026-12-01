import { Dialog } from '../components/Dialog';
import type { Profile } from '../lib/ipc';

/** Asks before a saved session and its stored secrets are deleted. Open connections stay. */
export function RemoveSessionDialog({
  profile,
  remove,
  close,
}: {
  profile: Profile;
  /** Deletes the session; true when it was deleted, so the dialog can close. */
  remove: () => Promise<boolean>;
  close: () => void;
}) {
  return (
    <Dialog title="세션 삭제" size="small" close={close}>
      <p>
        <strong>{profile.name}</strong> 세션과 보안 저장소의 인증정보를 지웁니다. 열린 연결은
        유지됩니다. 지우기 전에 복구본을 만들어 두며, 설정 › 복구·진단에서 다시 추가할 수 있습니다.
      </p>
      <div className="form-actions">
        <button onClick={close}>취소</button>
        <button
          className="danger"
          onClick={() =>
            void remove().then((ok) => {
              if (ok) close();
            })
          }
        >
          세션 삭제
        </button>
      </div>
    </Dialog>
  );
}
