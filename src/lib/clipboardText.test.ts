import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const ipc = vi.hoisted(() => ({ desktop: true, call: vi.fn() }));
vi.mock('./ipc', () => ({
  call: ipc.call,
  get desktop() {
    return ipc.desktop;
  },
}));
import { clipboardText } from './clipboardText';

describe('clipboardText', () => {
  const readText = vi.fn();
  beforeEach(() => vi.stubGlobal('navigator', { clipboard: { readText } }));
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.resetAllMocks();
    ipc.desktop = true;
  });

  it('never asks the web view when the app could read', async () => {
    ipc.call.mockResolvedValue('');
    expect(await clipboardText()).toBe('');
    expect(ipc.call).toHaveBeenCalledWith('clipboard_read_text');
    expect(readText).not.toHaveBeenCalled();
  });

  it('asks the web view after the app failed, and passes on its refusal', async () => {
    ipc.call.mockRejectedValue('failed');
    readText.mockResolvedValueOnce('copied').mockRejectedValueOnce(new Error('denied'));
    expect(await clipboardText()).toBe('copied');
    await expect(clipboardText()).rejects.toThrow('denied');
  });

  it('uses the web view alone in a browser', async () => {
    ipc.desktop = false;
    readText.mockResolvedValue('copied');
    expect(await clipboardText()).toBe('copied');
    expect(ipc.call).not.toHaveBeenCalled();
  });
});
