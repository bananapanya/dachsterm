import type { IconName } from '../../components/Icon';

/** What a tool call is, for its line in the conversation (AC.13): an icon and a word for it. */
export type ToolKind =
  | 'command'
  | 'read'
  | 'edit'
  | 'search'
  | 'web'
  | 'agent'
  | 'todo'
  | 'plan'
  | 'question'
  | 'skill'
  | 'extension'
  | 'other';

const kinds: Record<string, ToolKind> = {
  Bash: 'command',
  BashOutput: 'command',
  KillShell: 'command',
  Read: 'read',
  Edit: 'edit',
  MultiEdit: 'edit',
  Write: 'edit',
  NotebookEdit: 'edit',
  Grep: 'search',
  Glob: 'search',
  ToolSearch: 'search',
  WebFetch: 'web',
  WebSearch: 'web',
  Agent: 'agent',
  Task: 'agent',
  TodoWrite: 'todo',
  TaskCreate: 'todo',
  TaskUpdate: 'todo',
  TaskList: 'todo',
  TaskGet: 'todo',
  ExitPlanMode: 'plan',
  EnterPlanMode: 'plan',
  AskUserQuestion: 'question',
  Skill: 'skill',
  MCP: 'extension',
};

export const toolKind = (name: string): ToolKind =>
  kinds[name] ?? (name.startsWith('mcp__') ? 'extension' : 'other');

const icons: Record<ToolKind, IconName> = {
  command: 'terminal',
  read: 'file',
  edit: 'edit',
  search: 'search',
  web: 'cloud',
  agent: 'chat',
  todo: 'check',
  plan: 'snippet',
  question: 'info',
  skill: 'star',
  extension: 'tools',
  other: 'gear',
};
export const toolIcon = (name: string) => icons[toolKind(name)];

/**
 * The name a step shows for its tool: the agent's own, which those who use it know. A tool of an
 * extension server is named `mcp__server__tool`, shown as `server · tool`.
 */
export function toolLabel(name: string) {
  if (!name.startsWith('mcp__')) return name;
  const [server, ...tool] = name.slice(5).split('__');
  return tool.length ? `${server} · ${tool.join('__')}` : server;
}

/** A step whose unfolded body is prose to be drawn as Markdown: a plan, or a subagent's task. */
export const bodyIsProse = (name: string) => ['plan', 'agent'].includes(toolKind(name));
