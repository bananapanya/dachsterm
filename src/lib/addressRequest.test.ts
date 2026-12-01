import { afterEach, describe, expect, it, vi } from 'vitest';
import { onAddressEdit, requestAddressEdit } from './addressRequest';

const ssh = { kind: 'ssh', connectionId: 'c1' } as const;
const local = { kind: 'local', targetId: 'zsh' } as const;

describe('address edit requests', () => {
  afterEach(() => vi.useRealTimers());

  it('reaches only the address bar of the same place', () => {
    const remote = vi.fn();
    const here = vi.fn();
    const stops = [onAddressEdit(ssh, remote), onAddressEdit(local, here)];
    requestAddressEdit(local);
    expect(here).toHaveBeenCalledOnce();
    expect(remote).not.toHaveBeenCalled();
    stops.forEach((stop) => stop());
  });

  it('waits briefly for a file view that appears after the request', () => {
    vi.useFakeTimers();
    requestAddressEdit(ssh);
    const edit = vi.fn();
    const stop = onAddressEdit(ssh, edit);
    expect(edit).toHaveBeenCalledOnce();
    stop();
    // Taken once: the next view to mount does not edit again.
    const again = vi.fn();
    onAddressEdit(ssh, again)();
    expect(again).not.toHaveBeenCalled();
  });

  it('forgets a request nobody took in time', () => {
    vi.useFakeTimers();
    requestAddressEdit(ssh);
    vi.advanceTimersByTime(2500);
    const late = vi.fn();
    onAddressEdit(ssh, late)();
    expect(late).not.toHaveBeenCalled();
  });
});
