// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { blankProfile, call, type Profile } from '../lib/ipc';
import { useAuthQueue, type AuthRequest } from './useAuthQueue';
import { useVaultGate } from './useVaultGate';

// The real windows need the whole dialog stack; these stand in with the same props.
vi.mock('./AuthDialog', () => ({
  AuthDialog: (props: {
    profile: Profile;
    connect(v: string, r: boolean): void;
    close(): void;
  }) => (
    <div className="auth">
      {props.profile.name}
      <button
        className="connect"
        onClick={() => {
          props.connect(`secret-${props.profile.id}`, false);
          props.close();
        }}
      />
      <button className="cancel" onClick={props.close} />
    </div>
  ),
}));
vi.mock('../features/sessions/VaultDialog', () => ({
  VaultDialog: (props: { close(): void; unlocked?: () => void }) => (
    <div className="vault">
      <button
        className="unlock"
        onClick={() => {
          props.unlocked?.();
          props.close();
        }}
      />
      <button className="cancel" onClick={props.close} />
    </div>
  ),
}));
vi.mock('../lib/ipc', async (original) => ({
  ...(await original<typeof import('../lib/ipc')>()),
  call: vi.fn(),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const profile = (id: string): Profile => ({ ...blankProfile(), id, name: `name-${id}` });

let root: Root;
let host: HTMLDivElement;
const render = (node: ReactNode) => act(() => root.render(node));
const click = (selector: string) =>
  act(() => (host.querySelector(selector) as HTMLButtonElement).click());

beforeEach(() => {
  host = document.createElement('div');
  root = createRoot(host);
});
afterEach(() => act(() => root.unmount()));

describe('password prompts in turn', () => {
  let queue: ReturnType<typeof useAuthQueue>;
  const connect = vi.fn<(request: AuthRequest, value: string, remember: boolean) => void>();
  function Probe() {
    queue = useAuthQueue(connect);
    return <>{queue.dialog}</>;
  }
  beforeEach(() => connect.mockClear());

  it('shows overlapping requests one after another; none replaces another', async () => {
    await render(<Probe />);
    expect(host.querySelector('.auth')).toBeNull();
    await act(() => {
      queue.ask({ profile: profile('a') });
      queue.ask({ profile: profile('b') });
      queue.ask({ profile: profile('c') });
    });
    expect(host.querySelector('.auth')?.textContent).toBe('name-a');
    await click('.connect');
    expect(host.querySelector('.auth')?.textContent).toBe('name-b');
    // Cancelling one moves on to the next without connecting it.
    await click('.cancel');
    expect(host.querySelector('.auth')?.textContent).toBe('name-c');
    await click('.connect');
    expect(host.querySelector('.auth')).toBeNull();
    expect(connect.mock.calls.map(([request, value]) => [request.profile.id, value])).toEqual([
      ['a', 'secret-a'],
      ['c', 'secret-c'],
    ]);
  });
});

describe('connections waiting for the vault', () => {
  let gate: ReturnType<typeof useVaultGate>;
  const fail = vi.fn();
  function Probe() {
    gate = useVaultGate(fail);
    return <>{gate.dialog}</>;
  }
  beforeEach(() => {
    fail.mockClear();
    vi.mocked(call).mockReset();
    vi.mocked(call).mockResolvedValue({ enabled: true, unlocked: false, seconds: 0 });
  });

  it('runs every waiting connection once the vault unlocks, in the order they asked', async () => {
    await render(<Probe />);
    const ran: string[] = [];
    let ready: boolean[] = [];
    await act(async () => {
      ready = await Promise.all([gate.ready(() => ran.push('a')), gate.ready(() => ran.push('b'))]);
    });
    expect(ready).toEqual([false, false]);
    expect(host.querySelectorAll('.vault')).toHaveLength(1);
    await click('.unlock');
    expect(ran).toEqual(['a', 'b']);
    expect(host.querySelector('.vault')).toBeNull();
    // Nothing runs twice once the next one waits.
    await act(async () => void (await gate.ready(() => ran.push('c'))));
    await click('.unlock');
    expect(ran).toEqual(['a', 'b', 'c']);
  });

  it('drops what waited when the vault window is cancelled', async () => {
    await render(<Probe />);
    const ran: string[] = [];
    await act(async () => void (await gate.ready(() => ran.push('a'))));
    await click('.cancel');
    await act(async () => void (await gate.ready(() => ran.push('b'))));
    await click('.unlock');
    expect(ran).toEqual(['b']);
  });

  it('lets a connection through when the vault is off or open, and reports a failed check', async () => {
    await render(<Probe />);
    vi.mocked(call).mockResolvedValueOnce({ enabled: false, unlocked: false, seconds: 0 });
    expect(await gate.ready(() => {})).toBe(true);
    vi.mocked(call).mockRejectedValueOnce('잠금 상태를 읽지 못했습니다.');
    expect(await gate.ready(() => {})).toBe(false);
    expect(fail).toHaveBeenCalledWith('잠금 상태를 읽지 못했습니다.');
    expect(host.querySelector('.vault')).toBeNull();
  });
});
