import { describe, expect, it } from 'vitest';
import {
  agentLine,
  channelLine,
  MAX_AGENT_LINE,
  startsClaude,
  statusHookOptions,
  type ChannelJoin,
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

describe('agent channel start line', () => {
  const pc: ChannelJoin = {
    member: '0123456789ab',
    url: 'http://127.0.0.1:51234/mcp',
    claudeConfig:
      'C:\\Users\\Kim Lee\\AppData\\Roaming\\dachsterm\\agent-channel\\mcp-0123456789ab.json',
    relay: null,
    tokenFile: null,
  };
  const remote: ChannelJoin = {
    member: '0123456789ab',
    url: 'http://127.0.0.1:40111/mcp',
    claudeConfig: null,
    relay: null,
    tokenFile: '~/.dachsterm/mcp-0123456789ab',
  };
  const linux: ChannelJoin = {
    member: '0123456789ab',
    url: 'http://127.0.0.1:51234/mcp',
    claudeConfig: null,
    relay: { exe: 'C:\\Program Files\\DachsTerm\\dachsterm.exe', port: 51234 },
    tokenFile: null,
  };
  /** The word after the first `flag`, as the shell hands it to the program. */
  const valueAfter = (text: string, flag: string) => {
    const from = text.indexOf(`${flag} `) + flag.length + 1;
    let at = from;
    for (let quoted = false; at < text.length && (quoted || text[at] !== ' '); at++) {
      if (text[at] === "'") quoted = !quoted;
      else if (!quoted && text[at] === '\\') at++;
    }
    return readWord(text.slice(from, at));
  };

  it('names the config file on this PC, and the token stays in the shell environment', () => {
    expect(channelLine('claude --continue', powershell, pc)).toBe(
      `claude --mcp-config 'C:\\Users\\Kim Lee\\AppData\\Roaming\\dachsterm\\agent-channel\\mcp-0123456789ab.json' --continue`,
    );
    expect(channelLine('codex resume --last', cmd, pc)).toBe(
      'codex -c "mcp_servers.dachsterm.url=http://127.0.0.1:51234/mcp" -c "mcp_servers.dachsterm.bearer_token_env_var=DACHSTERM_MCP_TOKEN" resume --last',
    );
  });

  it('reads a server token from its file, so the line shows only the path', () => {
    const typed = channelLine('claude', server, remote);
    expect(
      typed.startsWith(
        'DACHSTERM_MCP_TOKEN=$(cat ~/.dachsterm/mcp-0123456789ab) claude --mcp-config ',
      ),
    ).toBe(true);
    expect(JSON.parse(valueAfter(typed, '--mcp-config'))).toEqual({
      mcpServers: {
        dachsterm: {
          type: 'http',
          url: 'http://127.0.0.1:40111/mcp',
          headers: { Authorization: 'Bearer ${DACHSTERM_MCP_TOKEN}' },
        },
      },
    });
    expect(channelLine('codex', server, remote)).toBe(
      'DACHSTERM_MCP_TOKEN=$(cat ~/.dachsterm/mcp-0123456789ab) codex -c mcp_servers.dachsterm.url=http://127.0.0.1:40111/mcp -c mcp_servers.dachsterm.bearer_token_env_var=DACHSTERM_MCP_TOKEN',
    );
  });

  it('runs the relay in WSL, which reaches this PC through interop', () => {
    const claude = channelLine('claude', wsl, linux);
    expect(claude).not.toContain('DACHSTERM_MCP_TOKEN=');
    expect(JSON.parse(valueAfter(claude, '--mcp-config')).mcpServers.dachsterm).toEqual({
      type: 'stdio',
      command: 'sh',
      args: [
        '-c',
        'exec "$(wslpath -u "$0")" mcp-relay 51234',
        'C:\\Program Files\\DachsTerm\\dachsterm.exe',
      ],
    });
    const codex = channelLine('codex', wsl, linux);
    expect(valueAfter(codex, '-c')).toBe('mcp_servers.dachsterm.command=sh');
    expect(valueAfter(codex.slice(codex.lastIndexOf(' -c ')), '-c')).toBe(
      'mcp_servers.dachsterm.args=["-c","exec \\"$(wslpath -u \\"$0\\")\\" mcp-relay 51234","C:\\\\Program Files\\\\DachsTerm\\\\dachsterm.exe"]',
    );
  });

  it('keeps a user -c, leaves other programs alone and refuses a strange token file', () => {
    expect(channelLine('codex -c model=o3', server, remote)).toContain(
      '-c mcp_servers.dachsterm.url=http://127.0.0.1:40111/mcp',
    );
    expect(channelLine('aider', server, remote)).toBe('aider');
    expect(channelLine('claude', server, { ...remote, tokenFile: '~/x; rm -rf ~' })).toBe('claude');
  });
});
