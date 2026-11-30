import type { Profile } from '../../lib/ipc';

/** What `ssh_key_install` returns. A refusal comes as an error instead. */
export type KeyInstallReport = {
  outcome: 'added' | 'present' | 'presentWithOptions';
  warnings: ('homeWritable' | 'sshDirWritable' | 'chmodFailed')[];
  test:
    | { kind: 'passed' }
    | { kind: 'failed'; message: string }
    | { kind: 'noPassphrase' }
    | { kind: 'notTried' };
};

/** Only an SSH session has an `authorized_keys` to add to. */
export const sshSessions = (profiles: Profile[]) => profiles.filter((p) => p.protocol === 'ssh');

const outcomes: Record<KeyInstallReport['outcome'], string> = {
  added: '서버의 ~/.ssh/authorized_keys에 공개키를 추가했습니다.',
  present: '이미 등록된 키입니다. 서버의 파일은 바꾸지 않았습니다.',
  presentWithOptions:
    '이 키는 제한 옵션과 함께 이미 등록돼 있어 이 키로 로그인되지 않을 수 있습니다. 서버의 파일은 바꾸지 않았습니다.',
};
export const outcomeText = (report: KeyInstallReport) => outcomes[report.outcome];

/** One line for both loose folders: the fix is the same command. */
export function warningTexts(report: KeyInstallReport) {
  const texts: string[] = [];
  if (report.warnings.some((w) => w === 'homeWritable' || w === 'sshDirWritable'))
    texts.push(
      '홈 디렉터리나 ~/.ssh에 그룹·기타 사용자의 쓰기 권한이 있어 서버 정책(StrictModes)에 따라 이 키가 거부될 수 있습니다. 서버에서 chmod go-w ~ ~/.ssh로 고칠 수 있습니다.',
    );
  if (report.warnings.includes('chmodFailed'))
    texts.push('서버의 ~/.ssh/authorized_keys 권한을 600으로 바꾸지 못했습니다.');
  return texts;
}

/** Null when no trial login was made because the outcome already says why. */
export function testText(report: KeyInstallReport): string | null {
  switch (report.test.kind) {
    case 'passed':
      return '새 키만으로 시험 접속에 성공했습니다.';
    case 'failed':
      return `새 키로 시험 접속하지 못했습니다. ${report.test.message}`;
    case 'noPassphrase':
      return 'Passphrase를 입력하지 않아 시험 접속을 건너뛰었습니다.';
    case 'notTried':
      return null;
  }
}

/**
 * Switching the session's login is offered only once the key was seen to log in, and not when the
 * session already logs in with this very key.
 */
export const canSwitch = (profile: Profile, keyPath: string, report: KeyInstallReport) =>
  report.test.kind === 'passed' && !(profile.auth === 'key' && profile.keyPath === keyPath);

/**
 * The `save_session` arguments that make the session log in with the key. A saved password no
 * longer applies and goes; the Passphrase is saved only when the user asked for it. A certificate
 * set for the old key would not match the new one.
 */
export function switchArgs(profile: Profile, keyPath: string, passphrase: string | null) {
  return {
    profile: { ...profile, auth: 'key', keyPath, certPath: '' } satisfies Profile,
    secretAction: passphrase ? 'replace' : 'forget',
    secret: passphrase || null,
  };
}
