import { describe, expect, it, vi } from 'vitest';
import type { LocalTarget } from '../features/terminal/sessionTypes';
import { deliverReview, type DeliveryTab, type ReviewTarget } from './reviewDelivery';

const sessionId = '0f8e5f8c-3a6b-4c1e-9d2a-5b7c8d9e0f1a';
const pwsh: LocalTarget = { id: 'pwsh', name: 'PowerShell 7', kind: 'shell', follow: 'launch' };

function tab(over: {
  tabId: string;
  kind?: 'ssh' | 'local';
  connectionId?: string;
  status?: string;
  agent?: string | null;
}): DeliveryTab {
  return {
    tabId: over.tabId,
    kind: over.kind ?? 'ssh',
    connectionId: over.connectionId ?? `c-${over.tabId}`,
    localTarget: over.kind === 'local' ? pwsh : undefined,
    snapshot: () => ({ status: over.status ?? 'connected' }),
    programStatus: {
      agentSession: () => (over.agent ? { program: 'claude', sessionId: over.agent } : null),
    },
  } as unknown as DeliveryTab;
}

function send(target: ReviewTarget, tabs: DeliveryTab[], chat = false) {
  const pasted: string[] = [];
  const ask = vi.fn(() => chat);
  const result = deliverReview(target, { tabs, paste: (t) => void pasted.push(t.tabId), ask });
  return { result, pasted, ask };
}

type Place = Extract<ReviewTarget, { kind: 'agent' }>['chat'];
const agent = (machine: string, chat: Place = null): ReviewTarget => ({
  kind: 'agent',
  machine,
  sessionId,
  chat,
});

describe('where the comments of a review go', () => {
  it("goes to the review's own terminal, only on the connection it had", () => {
    const own: ReviewTarget = { kind: 'tab', tabId: 't1', connectionId: 'c-t1' };
    expect(send(own, [tab({ tabId: 't1' })]).pasted).toEqual(['t1']);
    expect(send(own, []).result).toBe('closed');
    expect(send(own, [tab({ tabId: 't1', connectionId: 'c2' })]).result).toBe('changed');
    expect(send(own, [tab({ tabId: 't1', status: 'closed' })]).result).toBe('disconnected');
  });

  it("goes to the tab running the agent session on the session's machine", () => {
    const tabs = [
      tab({ tabId: 'other', connectionId: 'c9', agent: sessionId }),
      tab({ tabId: 'plain', connectionId: 'c1' }),
      tab({ tabId: 'runs', connectionId: 'c1', agent: sessionId }),
    ];
    const sent = send(agent('ssh:c1'), tabs, true);
    expect(sent).toMatchObject({ result: 'sent', pasted: ['runs'] });
    expect(sent.ask).not.toHaveBeenCalled();
    const local = send(agent('local'), [tab({ tabId: 'l', kind: 'local', agent: sessionId })]);
    expect(local.pasted).toEqual(['l']);
  });

  it('fills the chat running the session when no tab does', () => {
    const place = { kind: 'local' } as const;
    const sent = send(agent('local', place), [tab({ tabId: 'plain', kind: 'local' })], true);
    expect(sent.result).toBe('chat');
    expect(sent.ask).toHaveBeenCalledWith(place, sessionId);
    expect(sent.pasted).toEqual([]);
  });

  it('leaves the comments to the clipboard when neither a tab nor a chat runs it', () => {
    expect(send(agent('local', { kind: 'local' }), [], false).result).toBe('unknown');
    // No chat runs in a WSL distribution: nothing is asked.
    const wsl = send(agent('wsl:Ubuntu'), [], true);
    expect(wsl.result).toBe('unknown');
    expect(wsl.ask).not.toHaveBeenCalled();
  });

  it('does not type into a running tab that has lost its connection', () => {
    const tabs = [tab({ tabId: 'runs', connectionId: 'c1', status: 'closed', agent: sessionId })];
    expect(send(agent('ssh:c1'), tabs).result).toBe('disconnected');
  });
});
