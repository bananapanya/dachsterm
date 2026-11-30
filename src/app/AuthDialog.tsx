import { useRef } from 'react';
import { Dialog } from '../components/Dialog';
import type { Profile } from '../lib/ipc';

/** Asks for the password or passphrase of a connection that has none saved. */
export function AuthDialog({
  profile,
  connect,
  close,
}: {
  profile: Profile;
  connect(value: string, remember: boolean): void;
  close(): void;
}) {
  const secret = useRef<HTMLInputElement>(null);
  return (
    <Dialog
      title={`${profile.name} 인증`}
      description={`${profile.username && `${profile.username}@`}${profile.host}:${profile.port}`}
      size="small"
      close={close}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const value = secret.current?.value ?? '';
          if (secret.current) secret.current.value = '';
          const remember = new FormData(e.currentTarget).get('rememberSecret') === 'on';
          connect(value, remember);
          close();
        }}
      >
        <label>
          {profile.auth === 'key' ? 'Passphrase (없으면 비워 두세요)' : '비밀번호'}
          <input ref={secret} type="password" autoComplete="off" autoFocus maxLength={16384} />
        </label>
        <label className="checkbox">
          <input type="checkbox" name="rememberSecret" />
          로그인 성공 후 이 세션의 암호 저장
        </label>
        <p className="field-help">
          저장하면 보안 저장소에 두고 다음 접속에 씁니다. OTP와 추가 인증 응답은 저장하지 않습니다.
        </p>
        <div className="form-actions">
          <button type="button" onClick={close}>
            취소
          </button>
          <button className="primary">연결</button>
        </div>
      </form>
    </Dialog>
  );
}
