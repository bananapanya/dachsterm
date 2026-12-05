import { quotePath, type LocalShell } from './shell';

/**
 * An option the app adds to an agent's start line, such as the status hooks' `--settings` (AW.1).
 * Restoring a tab and the agents' channel add theirs through the same function.
 */
export type AgentLineOption = {
  flag: string;
  value: string;
  /** Given more than once, as Codex's `-c`: kept even when the line already has the flag. */
  repeatable?: true;
};

/** What `agent_hooks_launch` returns: the status hooks as a file of this PC and as `sh` JSON. */
export type LaunchHooks = { file: string | null; sh: string; powershell: string };

/** Where a start line is typed: a shell of this PC (a WSL one included) or a server's. */
export type LineShell = { shell: LocalShell; remote: boolean };

/**
 * The start line is typed at a prompt or sent through tmux, whose start command takes at most
 * 4096 bytes (`terminal_start.rs`); the folder goes beside it there.
 */
export const MAX_AGENT_LINE = 4000;

const programOf = (command: string) => /^\S+/.exec(command)?.[0] ?? '';
/** Whether a start line runs Claude Code, the agent the status hooks are for. */
export const startsClaude = (command: string) => programOf(command) === 'claude';
const utf8Length = (text: string) => new TextEncoder().encode(text).length;

/**
 * The start line with the app's options after the program, each value quoted for the shell that
 * reads the line. A flag the line already has stays the user's, and a line that would grow past
 * `MAX_AGENT_LINE` stays as it was: the agent still starts, without the options.
 */
export function agentLine(
  command: string,
  where: LineShell,
  options: readonly AgentLineOption[],
): string {
  const program = programOf(command);
  const words = command.split(/\s+/);
  const added = options
    .filter((option) => option.repeatable || !words.includes(option.flag))
    .map((option) => `${option.flag} ${quotePath(where.shell, option.value)}`);
  if (!program || !added.length) return command;
  const line = `${program} ${added.join(' ')}${command.slice(program.length)}`;
  return utf8Length(line) > MAX_AGENT_LINE ? command : line;
}

/**
 * The status hooks for a `claude` start line, or none for another program. This PC's shells read the
 * hooks from the app's file, since Windows PowerShell 5.1 drops the quotes inside an argument it
 * passes on; a WSL distribution and a server get the JSON itself, so nothing is left on them.
 */
export function statusHookOptions(
  command: string,
  where: LineShell,
  hooks: LaunchHooks | null,
): AgentLineOption[] {
  if (!startsClaude(command) || !hooks) return [];
  const value = where.remote || where.shell === 'wsl' ? hooks.sh : hooks.file;
  return value ? [{ flag: '--settings', value }] : [];
}

/**
 * What joining the agent channel (AW.10) gives the start line, as `agent_channel_join` returns it.
 * No token: a shell of this PC has it in its environment, a server reads it from `tokenFile`, and
 * the WSL relay inherits it from `wsl.exe`.
 */
export type ChannelJoin = {
  member: string;
  url: string;
  /** This PC: Claude Code's config file, which names the variable instead of the token. */
  claudeConfig: string | null;
  /** WSL: the app's executable (a Windows path), run through WSL interop as the relay. */
  relay: { exe: string; port: number } | null;
  /** A server: the token file from the home folder, `~/.dachsterm/mcp-<member>`. */
  tokenFile: string | null;
};

export const channelTokenVariable = 'DACHSTERM_MCP_TOKEN';
const channelServer = 'dachsterm';

/** The relay as a stdio server: `wslpath` finds where this distribution mounts the drive. */
const relayServer = (relay: { exe: string; port: number }) => ({
  command: 'sh',
  args: ['-c', `exec "$(wslpath -u "$0")" mcp-relay ${relay.port}`, relay.exe],
});

/** The options that join a `claude` or `codex` start line to the channel; none for another. */
export function channelOptions(command: string, join: ChannelJoin): AgentLineOption[] {
  const program = programOf(command);
  if (program === 'claude') {
    const server = join.relay
      ? { type: 'stdio', ...relayServer(join.relay) }
      : {
          type: 'http',
          url: join.url,
          headers: { Authorization: `Bearer \${${channelTokenVariable}}` },
        };
    const value = join.claudeConfig ?? JSON.stringify({ mcpServers: { [channelServer]: server } });
    return [{ flag: '--mcp-config', value }];
  }
  if (program !== 'codex') return [];
  const key = `mcp_servers.${channelServer}`;
  // Codex reads a `-c` value as TOML and, when that fails, as a plain string: a URL or a variable
  // name needs no quotes of its own. A JSON array of strings is also a TOML array.
  const values = join.relay
    ? [`${key}.command=sh`, `${key}.args=${JSON.stringify(relayServer(join.relay).args)}`]
    : [`${key}.url=${join.url}`, `${key}.bearer_token_env_var=${channelTokenVariable}`];
  return values.map((value) => ({ flag: '-c', value, repeatable: true }));
}

/**
 * The start line of an agent in the channel. A server's shell reads the token from its file into
 * the agent's environment, so the line and the shell's history show only the file's path.
 */
export function channelLine(command: string, where: LineShell, join: ChannelJoin): string {
  const options = channelOptions(command, join);
  // Typed unquoted after `cat`, so only the app's own file name is used.
  const fileOk = !join.tokenFile || /^~\/\.dachsterm\/mcp-[0-9a-f]{12}$/.test(join.tokenFile);
  if (!options.length || !fileOk) return command;
  const line = agentLine(command, where, options);
  if (line === command || !join.tokenFile) return line;
  return `${channelTokenVariable}=$(cat ${join.tokenFile}) ${line}`;
}
