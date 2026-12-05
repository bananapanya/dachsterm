import { onLocaleChange, tr } from '../../lib/i18n';
import { nameToken } from './presets';

/**
 * The start options offered for each agent command, checked against the `--help` of
 * claude 2.1.114 and codex-cli 0.155.1 (DX.16.0). Options change between versions of those tools,
 * so this table is the only place that names them. A label ends in "(위험)" exactly when
 * `isDangerousCommand` flags the option, which the unit test holds.
 */
export type AgentOption = { id: string; label: string; args: readonly string[] };
export type AgentProgram = {
  command: string;
  modes: readonly AgentOption[];
  starts: readonly AgentOption[];
};
export type AgentChoice = {
  program: string;
  mode: string;
  start: string;
  /** Joins the agent channel (AW.10). Absent means not. */
  channel?: true;
};

const plainMode: AgentOption = {
  id: 'default',
  get label() {
    return tr('agents.agentOptions.default');
  },
  args: [],
};
const newStart: AgentOption = {
  id: 'new',
  get label() {
    return tr('agents.agentOptions.new');
  },
  args: [],
};

export const agentPrograms: readonly AgentProgram[] = [
  {
    command: 'claude',
    modes: [
      plainMode,
      {
        id: 'accept-edits',
        get label() {
          return tr('agents.agentOptions.editAutoApprove');
        },
        args: ['--permission-mode', 'acceptEdits'],
      },
      {
        id: 'plan',
        get label() {
          return tr('agents.agentOptions.plan');
        },
        args: ['--permission-mode', 'plan'],
      },
      {
        id: 'skip',
        get label() {
          return tr('agents.agentOptions.skipPermissionCheckRisk');
        },
        args: ['--dangerously-skip-permissions'],
      },
    ],
    starts: [
      newStart,
      {
        id: 'continue',
        get label() {
          return tr('agents.agentOptions.continue');
        },
        args: ['--continue'],
      },
      {
        id: 'pick',
        get label() {
          return tr('agents.agentOptions.sessionSelection');
        },
        args: ['--resume'],
      },
      {
        id: 'worktree',
        get label() {
          return tr('agents.agentOptions.newWorktree');
        },
        args: ['--worktree', nameToken],
      },
    ],
  },
  {
    command: 'codex',
    modes: [
      plainMode,
      {
        id: 'auto',
        get label() {
          return tr('agents.agentOptions.auto');
        },
        args: ['--approve-for-me'],
      },
      {
        id: 'bypass',
        get label() {
          return tr('agents.agentOptions.skipApprovalAndSandboxRisk');
        },
        args: ['--dangerously-bypass-approvals-and-sandbox'],
      },
    ],
    // `resume` is a subcommand, so it comes first; it takes the mode options after it.
    starts: [
      newStart,
      {
        id: 'continue',
        get label() {
          return tr('agents.agentOptions.continue');
        },
        args: ['resume', '--last'],
      },
      {
        id: 'pick',
        get label() {
          return tr('agents.agentOptions.sessionSelection');
        },
        args: ['resume'],
      },
    ],
  },
];

/**
 * `claude`'s model aliases from its `--help`, with the effort levels its chat takes
 * (`chat/claude.rs` `EFFORTS`), for the chat settings' defaults (AC.6). A chat itself lists the
 * models the agent reports; `codex` names its own only there.
 */
const claudeEfforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export const claudeChatModels = ['opus', 'sonnet', 'haiku', 'fable'].map((alias) => ({
  value: alias,
  label: alias,
  levels: claudeEfforts,
}));

export const programOf = (command: string) => agentPrograms.find((p) => p.command === command);

const lineOf = (program: AgentProgram, start: AgentOption, mode: AgentOption) =>
  [program.command, ...start.args, ...mode.args].join(' ');

/** The command for a choice. An id the program does not have reads as its plain first option. */
export function buildAgentCommand(choice: AgentChoice): string {
  const program = programOf(choice.program) ?? agentPrograms[0];
  const pick = (options: readonly AgentOption[], id: string) =>
    options.find((o) => o.id === id) ?? options[0];
  return lineOf(program, pick(program.starts, choice.start), pick(program.modes, choice.mode));
}

/** The choice a saved command stands for, or null when only free text can show it. */
export function parseAgentCommand(command: string): AgentChoice | null {
  const words = command.trim().split(/\s+/);
  const program = programOf(words[0]);
  if (!program) return null;
  const text = words.join(' ');
  for (const start of program.starts)
    for (const mode of program.modes)
      if (lineOf(program, start, mode) === text)
        return { program: program.command, mode: mode.id, start: start.id };
  return null;
}

/**
 * Whole-word match, so a typed command is caught too. `--yolo` is a hidden codex alias, and any
 * future `--dangerously-*` option counts. This only drives a warning; it guards nothing.
 */
const dangerWord = /^(--(allow-)?dangerously-.+|--yolo|bypassPermissions|danger-full-access)$/;

/** Whether the command turns off the agent's own approvals or sandbox. */
export function isDangerousCommand(command: string): boolean {
  return command
    .replace(/['"]/g, '')
    .split(/[\s;&|()=]+/)
    .some((word) => dangerWord.test(word));
}

function buildDangerWarning() {
  return tr('agents.agentOptions.skipPermissionCheckSoThe');
}
export let dangerWarning = buildDangerWarning();
onLocaleChange(() => {
  dangerWarning = buildDangerWarning();
});
