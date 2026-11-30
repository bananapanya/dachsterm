import { describe, expect, it } from 'vitest';
import { chatEvent } from './chatActivity';
import type { ChatSummary } from './chatStatus';

const working: ChatSummary = { state: 'working', detail: '' };
const asking = (detail: string): ChatSummary => ({ state: 'blocked', kind: 'question', detail });

describe('chat activity', () => {
  it('records when the agent begins to wait, not again while it waits', () => {
    expect(chatEvent(working, asking('계속할까요?'), 'working')).toEqual({
      kind: 'blocked',
      detail: '계속할까요?',
    });
    expect(chatEvent(asking('a'), asking('a (연결 끊김)'), 'disconnected')).toBeNull();
  });

  it('records a finished turn only when the chat is ready again', () => {
    expect(chatEvent(working, null, 'ready')).toEqual({ kind: 'done' });
    expect(chatEvent(working, null, 'ended')).toBeNull();
    expect(chatEvent(working, null, 'disconnected')).toBeNull();
    expect(chatEvent(null, null, 'ready')).toBeNull();
    expect(chatEvent(null, working, 'working')).toBeNull();
  });
});
