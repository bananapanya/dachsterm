/**
 * The tmux settings an agent's reports need inside tmux, for the user to copy to a server. The
 * status hooks themselves come from the backend (`agent_hooks_launch`), which also writes them.
 */
export const tmuxSettingsExample = [
  'set -g allow-passthrough on',
  'set -g focus-events on',
  'set -g mouse on',
  'set -s extended-keys on',
  "set -as terminal-features 'xterm*:extkeys'",
].join('\n');
