import { afterAll, afterEach, describe, expect, it, vi } from 'vitest';
import { onSettingsRequest, type SettingsSection } from '../lib/settingsRequest';
import { appLinks } from './appLinks';
import { runAppMenuItem } from './appMenu';

describe('macOS menu bar items', () => {
  const asked: SettingsSection[] = [];
  const stop = onSettingsRequest((request) => asked.push(request.section));
  afterEach(() => {
    asked.length = 0;
  });
  afterAll(stop);

  it('opens the settings that Windows users reach for About and updates', () => {
    const open = vi.fn(() => Promise.resolve());
    runAppMenuItem('about', vi.fn(), open);
    runAppMenuItem('checkUpdates', vi.fn(), open);
    expect(asked).toEqual(['about', 'update']);
    expect(open).not.toHaveBeenCalled();
  });

  it('opens the help pages in the browser and reports a failure', async () => {
    const open = vi.fn<(url: string) => Promise<void>>(() => Promise.resolve());
    for (const id of ['guide', 'website', 'github', 'issues', 'sponsor'])
      runAppMenuItem(id, vi.fn(), open);
    expect(open.mock.calls.map(([url]) => url)).toEqual([
      appLinks.guide,
      appLinks.website('ko'),
      appLinks.github,
      appLinks.issues,
      appLinks.sponsor,
    ]);
    const fail = vi.fn();
    runAppMenuItem('github', fail, () => Promise.reject('브라우저를 열 수 없습니다.'));
    await vi.waitFor(() => expect(fail).toHaveBeenCalledWith('브라우저를 열 수 없습니다.'));
    expect(asked).toEqual([]);
  });

  it('ignores anything else sent on the event', () => {
    const open = vi.fn(() => Promise.resolve());
    for (const id of ['quit', 42, null, { id: 'about' }]) runAppMenuItem(id, vi.fn(), open);
    expect(asked).toEqual([]);
    expect(open).not.toHaveBeenCalled();
  });
});
