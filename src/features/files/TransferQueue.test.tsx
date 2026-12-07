// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { call } from '../../lib/ipc';
import { Results } from './TransferQueue';

vi.mock('../../lib/ipc', () => ({
  desktop: false,
  call: vi.fn(),
  errorText: (e: unknown) => String(e),
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.useRealTimers();
  vi.mocked(call).mockReset();
});

describe('file-by-file results', () => {
  it('removes a transient error after results are available', async () => {
    vi.useFakeTimers();
    vi.mocked(call).mockRejectedValueOnce('offline').mockResolvedValueOnce([]);
    const node = document.createElement('div');
    const root = createRoot(node);
    await act(async () => root.render(<Results id="t1" count={1} />));
    expect(node.querySelector('[role=alert]')?.textContent).toBe('offline');
    await act(async () => void vi.advanceTimersByTime(2000));
    expect(node.querySelector('[role=alert]')).toBeNull();
    act(() => root.unmount());
  });
  it('asks again only after the last answer came back', async () => {
    vi.useFakeTimers();
    let answer: (items: unknown[]) => void = () => {};
    vi.mocked(call).mockImplementation(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    );
    const root = createRoot(document.createElement('div'));
    await act(async () => root.render(<Results id="t1" count={1} />));
    // A slow queue: five polling periods pass and the first request is still on its way.
    await act(async () => void vi.advanceTimersByTime(10_000));
    expect(call).toHaveBeenCalledTimes(1);
    await act(async () => answer([]));
    await act(async () => void vi.advanceTimersByTime(2_000));
    expect(call).toHaveBeenCalledTimes(2);
    act(() => root.unmount());
    await act(async () => answer([]));
    await act(async () => void vi.advanceTimersByTime(10_000));
    expect(call).toHaveBeenCalledTimes(2);
  });
});
