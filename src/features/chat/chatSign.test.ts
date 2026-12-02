import { beforeEach, describe, expect, it, vi } from 'vitest';
import { blankProfile } from '../../lib/ipc';
import type { AgentSignRequest, GitCredentialRequest } from '../../lib/signRequests';
import { ChatSession } from './chatSession';
import { chatSummary } from './chatStatus';

const calls = vi.hoisted(() => [] as { command: string; args: Record<string, unknown> }[]);
vi.mock('../../lib/ipc', async (original) => ({
  ...(await original<typeof import('../../lib/ipc')>()),
  call: (command: string, args: Record<string, unknown>) => {
    calls.push({ command, args });
    return Promise.resolve(undefined);
  },
}));
vi.mock('@tauri-apps/api/core', async (original) => ({
  ...(await original<typeof import('@tauri-apps/api/core')>()),
  Channel: class {
    onmessage: ((event: unknown) => void) | undefined;
  },
}));

const sign = (id: string): AgentSignRequest => ({
  type: 'agentSign',
  request: id,
  session: 'web',
  key: 'me@pc',
  fingerprint: 'SHA256:x',
  loginUser: 'git',
  namespace: null,
  hostKey: null,
  source: 'system',
  local: false,
  passphrase: false,
  seconds: 60,
});
const credential: GitCredentialRequest = {
  type: 'gitCredential',
  request: 'g',
  session: 'web',
  host: 'git.example:443',
  path: null,
  username: null,
  serverHelpers: [],
  local: false,
  seconds: 60,
};

/** A server chat on a login of its own, logged in and started. */
async function opened() {
  const profile = { ...blankProfile(), id: 'p', name: 'web', host: 'h', username: 'u' };
  const chat = new ChatSession({ kind: 'ssh', profile }, '/work');
  chat.open();
  const open = calls.find((c) => c.command === 'chat_open')!;
  const link = open.args.onEvent as { onmessage: (event: unknown) => void };
  link.onmessage({ type: 'state', status: 'connected', message: '연결됨' });
  await vi.waitFor(() => expect(chat.snapshot().phase).toBe('ready'));
  return { chat, send: link.onmessage, id: open.args.id as string };
}

beforeEach(() => {
  calls.length = 0;
});

describe("a chat's own login forwards the agent and Git credentials (AC.11)", () => {
  it('asks the user on the chat, as waiting for an answer, and answers on its connection', async () => {
    const { chat, send, id } = await opened();
    send(sign('a'));
    expect(chat.link.snapshot().status).toBe('connected');
    expect(chatSummary(chat.snapshot())).toEqual({
      state: 'blocked',
      kind: 'permission',
      detail: '키 서명 승인 요청',
    });
    const [item] = chat.link.signs.snapshot();
    expect(item.owner).toBe(id);
    if (item.type !== 'agentSign') throw new Error('a sign request');
    await chat.link.signs.answer(item, { decision: 'once' });
    expect(calls.at(-1)).toEqual({
      command: 'agent_sign_reply',
      args: { id, request: 'a', decision: 'once' },
    });
    expect(chatSummary(chat.snapshot())).toBeNull();
    send(credential);
    expect(chatSummary(chat.snapshot())?.detail).toBe('Git 자격 증명 승인 요청');
  });

  it("says the backend's notices in the conversation without changing the link", async () => {
    const { chat, send } = await opened();
    send({ type: 'agentNotice', message: '서버가 agent 전달을 거부했습니다.' });
    expect(chat.link.snapshot().status).toBe('connected');
    expect(chat.snapshot().items.at(-1)).toMatchObject({
      kind: 'notice',
      tone: 'info',
      text: '서버가 agent 전달을 거부했습니다.',
    });
  });

  it('forgets a request of an earlier login once the chat logs in again', async () => {
    const { chat, send } = await opened();
    send(sign('old'));
    send({ type: 'state', status: 'closed', message: '끊김' });
    expect(chat.snapshot().phase).toBe('disconnected');
    // A lost connection says so instead of an answer that can no longer reach it.
    expect(chatSummary(chat.snapshot())).toBeNull();
    chat.reconnect();
    const again = calls.filter((c) => c.command === 'chat_open').at(-1)!;
    const link = again.args.onEvent as { onmessage: (event: unknown) => void };
    link.onmessage({ type: 'state', status: 'connected', message: '연결됨' });
    expect(chat.snapshot().signing).toBeNull();
  });
});
