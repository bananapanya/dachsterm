// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { Snapshot } from '../lib/ipc';

const call = vi.hoisted(() => vi.fn());
vi.mock('../lib/ipc', async (original) => ({
  ...(await original<typeof import('../lib/ipc')>()),
  call,
  desktop: true,
}));
import { useSessionList } from './useSessionList';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const answer = (name: string): Snapshot => ({
  profiles: [],
  groups: [{ id: name, name, parentId: null } as unknown as Snapshot['groups'][number]],
});

it('keeps the newest answer when an older one arrives after it', async () => {
  const answers: ((value: Snapshot) => void)[] = [];
  call.mockImplementation(() => new Promise((resolve) => answers.push(resolve)));
  const setError = vi.fn();
  let current!: ReturnType<typeof useSessionList>;
  const Probe = () => {
    current = useSessionList(setError);
    return null;
  };
  const root = createRoot(document.createElement('div'));
  await act(async () => root.render(createElement(Probe)));
  act(() => void current.refresh());
  expect(answers).toHaveLength(2);
  await act(async () => answers[1](answer('new')));
  await act(async () => answers[0]({ ...answer('old'), credentialWarning: 'old warning' }));
  expect(current.snapshot.groups[0].id).toBe('new');
  expect(setError).not.toHaveBeenCalled();
  act(() => root.unmount());
});
