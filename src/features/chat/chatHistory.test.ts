import { describe, expect, it } from 'vitest';
import { originOf, type ChatRecord } from './chatHistory';

const session = '0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a';
const record: ChatRecord = {
  id: 'c1',
  profileId: 'p1',
  program: 'claude',
  folder: '/srv/app',
  session,
  runner: '0123456789abcdef0123456789abcdef',
  usedAt: 0,
};

describe('chat history', () => {
  it('reads a server runner again and otherwise continues the session', () => {
    expect(originOf(record)).toEqual({ id: 'c1', reopen: true, session });
    expect(originOf({ ...record, runner: null })).toEqual({ id: 'c1', reopen: false, session });
    // On this PC the agent ended with the app; only its session is left.
    expect(originOf({ ...record, profileId: null }).reopen).toBe(false);
    expect(originOf({ ...record, session: null }).session).toBe('');
  });
});
