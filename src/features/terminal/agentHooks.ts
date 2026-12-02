/** Examples the user copies to a server. Fixed JSON, so the hook needs no tool such as `jq`. */
const events: { event: string; state: string; matcher?: string }[] = [
  { event: 'UserPromptSubmit', state: 'working' },
  // Moves the tab off "waiting" once a request the user answered has run.
  { event: 'PostToolUse', state: 'working' },
  { event: 'PermissionRequest', state: 'blocked' },
  // A question needs an answer, and no other event is documented to report it.
  { event: 'PreToolUse', state: 'blocked', matcher: 'AskUserQuestion' },
  // Not every notification: `idle_prompt` fires 60 seconds after any finished answer.
  {
    event: 'Notification',
    state: 'blocked',
    matcher: 'permission_prompt|elicitation_dialog|elicitation_url_dialog',
  },
  { event: 'Stop', state: 'done' },
  { event: 'StopFailure', state: 'error' },
];

const hookCommand = (state: string) => {
  const output = JSON.stringify({ terminalSequence: `\x1b]777;DachsTerm;status;${state}\x07` });
  return `printf '%s' '${output}'`;
};

/** A string field of the hook's input JSON, keeping only characters a report may carry. */
const field = (key: string, characters: string) =>
  String.raw`$(printf '%s' "$i" | sed -n 's/.*"${key}" *: *"\([${characters}]*\)".*/\1/p')`;

/**
 * Subagent start and end (AC.8). These read the subagent's ID and type from the hook's input, so
 * they are longer than the fixed status lines, and still need no `jq`. A plugin agent's type has a
 * `:`, which a report may not carry; it becomes `/`.
 */
const subagentCommand = (action: 'start' | 'stop') =>
  [
    'i=$(cat)',
    `a=${field('agent_id', 'A-Za-z0-9_.+-')}`,
    `t=${field('agent_type', 'A-Za-z0-9_.:+-')}`,
    `t=$(printf '%s' "$t" | tr : /)`,
    String.raw`printf '{"terminalSequence":"\\u001b]777;DachsTerm;agent;${action};%s;%s\\u0007"}' "$a" "$t"`,
  ].join('; ');

const hook = (command: string, matcher?: string) => [
  { ...(matcher && { matcher }), hooks: [{ type: 'command', command }] },
];

export const agentHookExample = JSON.stringify(
  {
    hooks: {
      ...Object.fromEntries(
        events.map(({ event, state, matcher }) => [event, hook(hookCommand(state), matcher)]),
      ),
      SubagentStart: hook(subagentCommand('start')),
      SubagentStop: hook(subagentCommand('stop')),
    },
  },
  null,
  2,
);

export const tmuxSettingsExample = [
  'set -g allow-passthrough on',
  'set -g focus-events on',
  'set -g mouse on',
  'set -s extended-keys on',
  "set -as terminal-features 'xterm*:extkeys'",
].join('\n');
