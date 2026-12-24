// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../terminal/session';
import { useGitDraft, useGitWrite, type GitWrite } from './useGitWrite';

let root: Root;
let host: HTMLElement;
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

const session = (id: string) =>
  ({ kind: 'ssh', connectionId: id, profile: { id } }) as unknown as TerminalSession;

const drawn = vi.fn();
const Box = ({ write }: { write: GitWrite }) => <p>{useGitDraft(write)}</p>;
function View({ session }: { session: TerminalSession }) {
  const nothing = () => {};
  const write = useGitWrite({
    session,
    repo: null,
    refresh: nothing,
    notice: nothing,
    ask: nothing,
  });
  useEffect(() => void drawn(write));
  return <Box write={write} />;
}
const write = () => drawn.mock.lastCall![0] as GitWrite;

it('draws only the message box while the message is typed, and keeps it per tab', () => {
  const [a, b] = [session('a'), session('b')];
  act(() => root.render(<View session={a} />));
  const before = drawn.mock.calls.length;
  for (const text of ['f', 'fi', 'fix']) act(() => write().setDraft(text));
  expect(host.textContent).toBe('fix');
  expect(drawn).toHaveBeenCalledTimes(before);
  // An action started by the view drawn before the typing sends what is in the box now.
  expect(write().draft).toBe('fix');
  act(() => root.render(<View session={b} />));
  expect(host.textContent).toBe('');
  act(() => root.render(<View session={a} />));
  expect(host.textContent).toBe('fix');
});
