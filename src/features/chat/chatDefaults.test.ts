// @vitest-environment jsdom
import { beforeEach, describe, expect, it } from 'vitest';
import {
  chatDefaultsKey,
  chatModelsKey,
  defaultChatDefaults,
  opensAsChat,
  readChatDefaults,
  chatStylesKey,
  readKnownModels,
  readKnownStyles,
  rememberModels,
} from './chatDefaults';

const save = (value: unknown) => localStorage.setItem(chatDefaultsKey, JSON.stringify(value));

describe('chat defaults', () => {
  beforeEach(() => localStorage.clear());

  it('keeps an output style for claude only, and reads the list of styles with care', () => {
    save({
      start: { claude: { style: 'Explanatory' }, codex: { style: 'Explanatory' } },
    });
    expect(readChatDefaults().start.claude.style).toBe('Explanatory');
    expect(readChatDefaults().start.codex.style).toBeUndefined();
    localStorage.setItem(chatStylesKey, JSON.stringify(['default', 3, 'Concise']));
    expect(readKnownStyles()).toEqual(['default', 'Concise']);
    localStorage.setItem(chatStylesKey, '{');
    expect(readKnownStyles()).toEqual([]);
  });

  it('starts with terminals and the agents as they are', () => {
    expect(readChatDefaults()).toEqual(defaultChatDefaults);
    localStorage.setItem(chatDefaultsKey, '{not json');
    expect(readChatDefaults()).toEqual(defaultChatDefaults);
  });

  it('keeps what checks out for each agent and drops the rest', () => {
    save({
      openAs: 'chat',
      start: {
        claude: { mode: 'plan', model: 'sonnet[1m]', effort: 'high' },
        // Codex has no edit-only mode, and its model names have no brackets.
        codex: { mode: 'acceptEdits', model: 'gpt-x[1m]', effort: 'Low' },
        vim: { mode: 'default' },
      },
    });
    expect(readChatDefaults()).toEqual({
      openAs: 'chat',
      start: {
        claude: { mode: 'plan', model: 'sonnet[1m]', effort: 'high' },
        codex: { mode: '', model: '', effort: '' },
      },
    });
    save({ openAs: 'window', start: { codex: { mode: 'readOnly', model: 'a b' } } });
    expect(readChatDefaults()).toEqual({
      openAs: 'terminal',
      start: {
        claude: { mode: '', model: '', effort: '' },
        codex: { mode: 'readOnly', model: '', effort: '' },
      },
    });
  });

  it('opens an SSH session as a chat by its own choice, else by the setting', () => {
    const chat = { ...defaultChatDefaults, openAs: 'chat' as const };
    expect(opensAsChat({ protocol: 'ssh' }, defaultChatDefaults)).toBe(false);
    expect(opensAsChat({ protocol: 'ssh' }, chat)).toBe(true);
    expect(opensAsChat({ protocol: 'ssh', openAs: 'terminal' }, chat)).toBe(false);
    expect(opensAsChat({ protocol: 'ssh', openAs: 'chat' }, defaultChatDefaults)).toBe(true);
    expect(opensAsChat({ protocol: 'telnet', openAs: 'chat' }, chat)).toBe(false);
  });

  it('remembers the models codex offered, checked', () => {
    expect(readKnownModels()).toEqual([]);
    rememberModels([
      { value: 'gpt-x', label: 'GPT-X', detail: '', hint: 'gpt-x', levels: ['low', 'ultra'] },
      { value: '$(x)', label: 'bad', detail: '', hint: '', levels: [] },
    ]);
    expect(readKnownModels()).toEqual([
      { value: 'gpt-x', label: 'GPT-X', levels: ['low', 'ultra'] },
    ]);
    localStorage.setItem(
      chatModelsKey,
      JSON.stringify([{ value: 'gpt-y', levels: ['HIGH', 'low'] }]),
    );
    expect(readKnownModels()).toEqual([{ value: 'gpt-y', label: 'gpt-y', levels: ['low'] }]);
  });
});
