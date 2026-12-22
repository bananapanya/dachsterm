import { describe, expect, it } from 'vitest';
import {
  applyChatEvent,
  initialChat,
  withAnswered,
  type ChatEdit,
  type ChatState,
} from '../features/chat/chatState';
import {
  canAllow,
  canDeny,
  parseChatApprovals,
  pendingApprovals,
  windowReport,
} from './pendingApprovals';

const edit: ChatEdit = { path: 'src/app.ts', before: 'a', after: 'b' };

function asked(
  state: ChatState,
  request: string,
  tool: string,
  more: { edit?: ChatEdit; question?: boolean; plan?: string } = {},
) {
  return applyChatEvent(state, {
    kind: 'approvalAsked',
    request,
    call: '',
    tool,
    summary: `${tool} summary`,
    detail: '',
    edit: more.edit ?? null,
    plan: more.plan ?? '',
    questions: more.question
      ? [{ question: 'Which?', header: '', multi: false, options: [{ label: 'A', detail: '' }] }]
      : [],
  });
}

describe('approvals gathered from chats', () => {
  it('lists the pending approvals in order, and drops answered ones', () => {
    let state: ChatState = { ...initialChat, phase: 'working' };
    state = asked(state, 'r1', 'Bash');
    state = asked(state, 'r2', 'Edit', { edit });
    state = asked(state, 'r3', 'AskUserQuestion', { question: true });
    expect(pendingApprovals(state).map((row) => row.request)).toEqual(['r1', 'r2', 'r3']);
    state = withAnswered(state, 'r1', 'allowed');
    const rows = pendingApprovals(state);
    expect(rows.map((row) => row.request)).toEqual(['r2', 'r3']);
    expect(rows[0]).toMatchObject({ tool: 'Edit', edit, needsPreview: true, question: false });
    expect(rows[1]).toMatchObject({ question: true, needsPreview: false });
    expect(pendingApprovals(initialChat)).toEqual([]);
  });

  it('leaves a plan to the chat, where it can be read before it is approved', () => {
    const [row] = pendingApprovals(asked(initialChat, 'r1', 'ExitPlanMode', { plan: '# Plan' }));
    expect(row.question).toBe(true);
    expect(canAllow(row, { previewed: true, offline: false })).toBe(false);
    expect(canDeny(row, false)).toBe(false);
  });

  it('allows a command at once, a file edit only after its change was opened', () => {
    let state = asked(initialChat, 'r1', 'Bash');
    state = asked(state, 'r2', 'Write', { edit });
    const [command, write] = pendingApprovals(state);
    const closed = { previewed: false, offline: false };
    const opened = { previewed: true, offline: false };
    expect(canAllow(command, closed)).toBe(true);
    expect(canAllow(write, closed)).toBe(false);
    expect(canAllow(write, opened)).toBe(true);
    expect(canDeny(write, false)).toBe(true);
  });

  it('never allows an edit whose change was not sent, nor anything offline or a question', () => {
    let state = asked(initialChat, 'r1', 'MultiEdit');
    state = asked(state, 'r2', 'AskUserQuestion', { question: true });
    state = asked(state, 'r3', 'Bash');
    const [unseen, question, command] = pendingApprovals(state);
    expect(unseen.needsPreview).toBe(true);
    expect(canAllow(unseen, { previewed: true, offline: false })).toBe(false);
    expect(canAllow(question, { previewed: true, offline: false })).toBe(false);
    expect(canDeny(question, false)).toBe(false);
    expect(canAllow(command, { previewed: false, offline: true })).toBe(false);
    expect(canDeny(command, true)).toBe(false);
  });
});

describe('approvals of chats in windows of their own', () => {
  const report = windowReport(
    '채팅 · web01',
    pendingApprovals(asked(asked(initialChat, 'r1', 'Bash'), 'r2', 'Edit', { edit })),
  );

  it('sends display text only, never the change itself', () => {
    expect(report).toEqual({
      name: '채팅 · web01',
      approvals: [
        { request: 'r1', tool: 'Bash', summary: 'Bash summary', question: false },
        { request: 'r2', tool: 'Edit', summary: 'Edit summary', question: false },
      ],
    });
  });

  it('takes a report only from a chat window, and only when well formed', () => {
    expect(parseChatApprovals({ window: 'chat-abc', report })).toEqual({
      window: 'chat-abc',
      report,
    });
    expect(parseChatApprovals({ window: 'chat-abc', report: null })).toEqual({
      window: 'chat-abc',
      report: null,
    });
    expect(parseChatApprovals({ window: 'terminal-abc', report })).toBeNull();
    expect(parseChatApprovals({ window: 'main', report })).toBeNull();
    expect(parseChatApprovals({ window: 'chat-a b', report })).toBeNull();
    expect(
      parseChatApprovals({ window: 'chat-abc', report: { name: 1, approvals: [] } }),
    ).toBeNull();
    const bad = { ...report, approvals: [{ request: 'r1', tool: 'Bash', summary: 'x' }] };
    expect(parseChatApprovals({ window: 'chat-abc', report: bad })).toBeNull();
    expect(parseChatApprovals(null)).toBeNull();
  });

  it('cuts long text and long lists', () => {
    const many = Array.from({ length: 30 }, (_, i) => ({
      request: `r${i}`,
      tool: 'Bash',
      summary: 'x'.repeat(1000),
      question: false,
    }));
    const parsed = parseChatApprovals({
      window: 'chat-abc',
      report: { name: 'n'.repeat(500), approvals: many },
    });
    expect(parsed?.report?.approvals).toHaveLength(20);
    expect(parsed?.report?.approvals[0].summary).toHaveLength(400);
    expect(parsed?.report?.name).toHaveLength(200);
  });
});
