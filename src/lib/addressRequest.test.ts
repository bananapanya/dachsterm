import { afterEach, describe, expect, it, vi } from 'vitest';
import { onAddressRequest, requestAddressEdit, requestAddressGo } from './addressRequest';

const ssh = { kind: 'ssh', connectionId: 'c1' } as const;
const local = { kind: 'local', targetId: 'zsh' } as const;

describe('address bar requests', () => {
  afterEach(() => vi.useRealTimers());

  it('reaches only the address bar of the same place', () => {
    const remote = vi.fn();
    const here = vi.fn();
    const stops = [onAddressRequest(ssh, remote), onAddressRequest(local, here)];
    requestAddressEdit(local);
    expect(here).toHaveBeenCalledOnce();
    expect(remote).not.toHaveBeenCalled();
    stops.forEach((stop) => stop());
  });

  it('waits briefly for a file view that appears after the request', () => {
    vi.useFakeTimers();
    requestAddressEdit(ssh);
    const edit = vi.fn();
    const stop = onAddressRequest(ssh, edit);
    expect(edit).toHaveBeenCalledOnce();
    stop();
    // Taken once: the next view to mount does not edit again.
    const again = vi.fn();
    onAddressRequest(ssh, again)();
    expect(again).not.toHaveBeenCalled();
  });

  it('forgets a request nobody took in time', () => {
    vi.useFakeTimers();
    requestAddressEdit(ssh);
    vi.advanceTimersByTime(2500);
    const late = vi.fn();
    onAddressRequest(ssh, late)();
    expect(late).not.toHaveBeenCalled();
  });

  it('takes a file view to a folder with an entry chosen there', () => {
    // A view mounting takes what an earlier test left waiting.
    onAddressRequest(ssh, () => {})();
    const handle = vi.fn();
    const stop = onAddressRequest(ssh, handle);
    requestAddressGo(ssh, '/srv/app', 'main.rs');
    requestAddressEdit(ssh);
    expect(handle.mock.calls).toEqual([
      [{ kind: 'go', folder: '/srv/app', select: 'main.rs' }],
      [{ kind: 'edit' }],
    ]);
    stop();
  });
});
