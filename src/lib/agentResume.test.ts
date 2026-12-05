import { describe, expect, it } from 'vitest';
import { resumeLine } from './agentResume';

const session = '0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a';

describe('resumeLine', () => {
  it('continues a session by its UUID with either program', () => {
    expect(resumeLine('claude', session)).toBe(`claude --resume ${session}`);
    expect(resumeLine('codex', session)).toBe(`codex resume ${session}`);
    expect(resumeLine('claude', session.toUpperCase())).toBe(
      `claude --resume ${session.toUpperCase()}`,
    );
  });

  it('types nothing but a UUID into a shell', () => {
    for (const bad of [
      '',
      's1',
      `${session}; rm -rf ~`,
      '$(reboot)',
      `${session}\n`,
      ` ${session}`,
    ])
      expect(resumeLine('claude', bad)).toBeNull();
  });
});
