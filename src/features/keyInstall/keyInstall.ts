import { tr, type MessageKey } from '../../lib/i18n';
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

const outcomes: Record<KeyInstallReport['outcome'], MessageKey> = {
  added: 'keyInstall.added',
  present: 'keyInstall.present',
  presentWithOptions: 'keyInstall.presentWithOptions',
};
export const outcomeText = (report: KeyInstallReport) => tr(outcomes[report.outcome]);

/** One line for both loose folders: the fix is the same command. */
export function warningTexts(report: KeyInstallReport) {
  const texts: string[] = [];
  if (report.warnings.some((w) => w === 'homeWritable' || w === 'sshDirWritable'))
    texts.push(tr('keyInstall.writableFolders'));
  if (report.warnings.includes('chmodFailed')) texts.push(tr('keyInstall.chmodFailed'));
  return texts;
}

/** Null when no trial login was made because the outcome already says why. */
export function testText(report: KeyInstallReport): string | null {
  switch (report.test.kind) {
    case 'passed':
      return tr('keyInstall.testPassed');
    case 'failed':
      return tr('keyInstall.testFailed', { reason: report.test.message });
    case 'noPassphrase':
      return tr('keyInstall.testSkipped');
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
