import { describe, expect, it } from 'vitest';
import {
  agentLine,
  MAX_AGENT_LINE,
  startsClaude,
  statusHookOptions,
  type LaunchHooks,
  type LineShell,
} from './agentLine';

const hooks: LaunchHooks = {
  file: 'C:\\Users\\Kim Lee\\AppData\\Roaming\\dachsterm\\agent-hooks\\claude-status-hooks.json',
  sh: `{"hooks":{"Stop":[{"hooks":[{"type":"command","command":"printf '%s' '{\\"terminalSequence\\":\\"\\\\u001b]777;DachsTerm;status;done\\\\u0007\\"}' #dachsterm-status-hook"}]}]}}`,
  powershell: '{}',
};
const powershell: LineShell = { shell: 'powershell', remote: false };
const cmd: LineShell = { shell: 'cmd', remote: false };
const mac: LineShell = { shell: 'posix', remote: false };
const wsl: LineShell = { shell: 'wsl', remote: false };
const server: LineShell = { shell: 'posix', remote: true };

const line = (command: string, where: LineShell, from: LaunchHooks | null = hooks) =>
  agentLine(command, where, statusHookOptions(command, where, from));

/**
 * Reads one word the way Bash, Zsh and fish read the quoting `portableQuote` writes: text in single
 * quotes as it is, and `\\` or `\'` outside them as the character.
 */
function readWord(word: string) {
  let out = '';
  for (let at = 0; at < word.length;) {
    if (word[at] === "'") {
      const end = word.indexOf("'", at + 1);
      out += word.slice(at + 1, end);
      at = end + 1;
    } else if (word[at] === '\\') {
      out += word[at + 1];
      at += 2;
    } else out += word[at++];
  }
  return out;
}

describe('agent start line', () => {
  it('gives this PC the hooks file, quoted for its shell', () => {
    expect(line('claude --resume 0b5c5d55-2f86-4a39-9c39-3b1f6b2b7d11', powershell)).toBe(
      `claude --settings '${hooks.file}' --resume 0b5c5d55-2f86-4a39-9c39-3b1f6b2b7d11`,
    );
    expect(line('claude', cmd)).toBe(`claude --settings "${hooks.file}"`);
    const macFile = '/Users/kim/Library/Application Support/dachsterm/claude-status-hooks.json';
    expect(line('claude --permission-mode plan', mac, { ...hooks, file: macFile })).toBe(
      `claude --settings '${macFile}' --permission-mode plan`,
    );
  });

  it('gives a WSL distribution and a server the JSON, which every shell reads back whole', () => {
    for (const where of [wsl, server]) {
      const typed = line('claude --continue', where);
      expect(typed.startsWith('claude --settings ')).toBe(true);
      expect(typed.endsWith(' --continue')).toBe(true);
      const word = typed.slice('claude --settings '.length, -' --continue'.length);
      // No space outside quotes, so the shell reads one word.
      expect(word.replace(/'[^']*'/g, '')).not.toMatch(/\s/);
      expect(readWord(word)).toBe(hooks.sh);
      expect(JSON.parse(readWord(word))).toEqual(JSON.parse(hooks.sh));
    }
  });

  it('adds nothing to another program, a line that has its own settings, or without hooks', () => {
    expect(line('codex resume --last', powershell)).toBe('codex resume --last');
    expect(line('claudette', server)).toBe('claudette');
    expect(line('claude --settings mine.json', powershell)).toBe('claude --settings mine.json');
    expect(line('claude', powershell, null)).toBe('claude');
    expect(line('claude', powershell, { ...hooks, file: null })).toBe('claude');
    expect(startsClaude('claude')).toBe(true);
    expect(startsClaude(' claude')).toBe(false);
  });

  it('starts the agent without the options when the line would be too long to type', () => {
    const long = { ...hooks, sh: `{"x":"${'a'.repeat(MAX_AGENT_LINE)}"}` };
    expect(line('claude', server, long)).toBe('claude');
  });

  it('takes any option the same way, for the options later work adds', () => {
    expect(
      agentLine('claude --continue', server, [
        { flag: '--settings', value: '{"a":1}' },
        { flag: '--mcp-config', value: "/tmp/it's.json" },
      ]),
    ).toBe(`claude --settings '{"a":1}' --mcp-config '/tmp/it'\\''s.json' --continue`);
  });
});
