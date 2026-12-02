import { describe, expect, it } from 'vitest';
import { ko, en } from './catalogs';
import { languages, type MessageKey } from './index';

describe('language catalogs', () => {
  it('defines the same tokens and interpolation parameters in each language', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(ko).sort());
    const slots = (value: string) =>
      [...value.replace(/\{\{[^{}]+\}\}/g, '').matchAll(/\{(\w+)\}/g)]
        .map((match) => match[1])
        .sort();
    for (const key of Object.keys(ko) as MessageKey[]) {
      expect(slots(en[key]), key).toEqual(slots(ko[key]));
      expect(en[key].trim(), key).not.toBe('');
    }
  });

  it('renders nested native message tokens and treats user and server fields as literal text', () => {
    const t = languages.en.t;
    expect(
      t('ssh.hopFailed', {
        hop: { key: 'ssh.hop', args: { index: 2, target: '{detail} ($&)' } },
        detail: { key: 'ssh.denied' },
      }),
    ).toBe(
      'Hop 2 {detail} ($&) failed · Authentication was rejected. Check your username and credentials.',
    );
    expect(t.render('비밀번호 {index}')).toBe('비밀번호 {index}');
    expect(t('terminal.snippetEditor.value', { path: 'user text' })).toBe('{{path}}');
  });
});
