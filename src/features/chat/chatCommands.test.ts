import { describe, expect, it } from 'vitest';
import { commandRows, type CommandSource } from './chatCommands';
import { initialChat, type ChatState } from './chatState';

const command = (value: string, detail = '') => ({
  value,
  label: value,
  detail,
  hint: '',
  levels: [],
});
const chat: ChatState = {
  ...initialChat,
  phase: 'ready',
  offers: {
    ...initialChat.offers,
    commands: [
      command('compact', 'Shrink the context'),
      command('clear', 'Start over'),
      command('config'),
      command('output-style'),
      command('review'),
    ],
  },
};
const source: CommandSource = { chat, program: 'claude', git: true, tab: true };
const names = (from: CommandSource, draft: string) =>
  commandRows(from, draft).map((row) =>
    row.by === 'app' ? `app:${row.id}` : `agent:${row.command.value}`,
  );

describe('the commands of a chat', () => {
  it("puts the app's own in place of the agent's that have no screen in a chat", () => {
    const all = names(source, '/');
    expect(all).toEqual(
      expect.arrayContaining(['app:clear', 'app:view', 'app:settings', 'agent:compact']),
    );
    expect(all).not.toContain('agent:clear');
    expect(all).not.toContain('agent:config');
    expect(all).not.toContain('agent:output-style');
    // Typing the agent's name still finds what replaces it.
    expect(names(source, '/output')).toEqual(['app:view']);
  });

  it('offers only what can be done now', () => {
    const bare = names({ ...source, git: false, tab: false }, '/');
    for (const gone of ['app:branch', 'app:new', 'app:clear', 'app:settings'])
      expect(bare).not.toContain(gone);
    // Without the tab the agent's own command is all there is.
    expect(bare).toContain('agent:clear');
    expect(names(source, '/model')).toEqual([]);
    const busy = { ...source, chat: { ...chat, phase: 'working' as const } };
    expect(names(busy, '/')).not.toContain('app:clear');
  });

  it('leads with whichever answers the typed word better', () => {
    expect(names(source, '/com')[0]).toBe('agent:compact');
    expect(names(source, '/fol')[0]).toBe('app:folder');
    expect(names(source, 'not a command')).toEqual([]);
    expect(names(source, '/review this')).toEqual([]);
  });
});
