import { describe, expect, it } from 'vitest';
import { blankProfile, type Profile } from '../../lib/ipc';
import {
  canSwitch,
  outcomeText,
  sshSessions,
  switchArgs,
  testText,
  warningTexts,
  type KeyInstallReport,
} from './keyInstall';

const web: Profile = { ...blankProfile(), id: 'web', auth: 'password', hasSecret: true };
const report = (patch: Partial<KeyInstallReport> = {}): KeyInstallReport => ({
  outcome: 'added',
  warnings: [],
  test: { kind: 'passed' },
  ...patch,
});

describe('key installation', () => {
  it('lists only SSH sessions', () => {
    const ftp: Profile = { ...web, id: 'ftp', protocol: 'ftp' };
    expect(sshSessions([web, ftp]).map((p) => p.id)).toEqual(['web']);
  });

  it('says what happened to the file and the trial login', () => {
    expect(outcomeText(report())).toContain('추가했습니다');
    expect(outcomeText(report({ outcome: 'present' }))).toContain('바꾸지 않았습니다');
    expect(outcomeText(report({ outcome: 'presentWithOptions' }))).toContain('제한 옵션');
    expect(testText(report())).toContain('성공');
    expect(testText(report({ test: { kind: 'failed', message: '인증이 거부되었습니다.' } }))).toBe(
      '새 키로 시험 접속하지 못했습니다. 인증이 거부되었습니다.',
    );
    expect(testText(report({ test: { kind: 'noPassphrase' } }))).toContain('건너뛰었습니다');
    expect(testText(report({ test: { kind: 'notTried' } }))).toBeNull();
  });

  it('gives loose folders one warning with the fix', () => {
    expect(warningTexts(report())).toEqual([]);
    const both = warningTexts(report({ warnings: ['homeWritable', 'sshDirWritable'] }));
    expect(both).toHaveLength(1);
    expect(both[0]).toContain('chmod go-w ~ ~/.ssh');
    expect(warningTexts(report({ warnings: ['chmodFailed'] }))[0]).toContain('600');
  });

  it('offers to switch only after the key logged in, and not to the same key', () => {
    expect(canSwitch(web, '/k/id', report())).toBe(true);
    for (const test of [{ kind: 'failed', message: 'x' }, { kind: 'noPassphrase' }] as const)
      expect(canSwitch(web, '/k/id', report({ test }))).toBe(false);
    const keyed: Profile = { ...web, auth: 'key', keyPath: '/k/id' };
    expect(canSwitch(keyed, '/k/id', report())).toBe(false);
    expect(canSwitch(keyed, '/k/other', report())).toBe(true);
  });

  it('switches to the key, dropping a password and a certificate for another key', () => {
    const certified: Profile = { ...web, certPath: '/k/old-cert.pub' };
    expect(switchArgs(certified, '/k/id', null)).toEqual({
      profile: { ...certified, auth: 'key', keyPath: '/k/id', certPath: '' },
      secretAction: 'forget',
      secret: null,
    });
    const saved = switchArgs(web, '/k/id', 'phrase');
    expect([saved.secretAction, saved.secret]).toEqual(['replace', 'phrase']);
  });
});
