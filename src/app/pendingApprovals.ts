import type { ChatEdit, ChatState } from '../features/chat/chatState';
import { detachedWindowLabel } from '../lib/windowLabel';

/**
 * The approvals chats wait on, gathered in the title bar's chat popover (AW.8). Answering there is
 * the chat's own answer, so the card in the chat goes as well; "for this chat" stays in the chat.
 */
export type ApprovalRow = {
  request: string;
  tool: string;
  summary: string;
  /** A question with choices, or a plan to read (AC.13): only the chat itself can answer it. */
  question: boolean;
  /** The change a file edit makes, when the agent sent it. */
  edit: ChatEdit | null;
  /** A file edit: allowed from the list only once its change was looked at there. */
  needsPreview: boolean;
};

/** Tools that change a file. Their approvals are never allowed unseen. */
const editTools = new Set(['Edit', 'MultiEdit', 'Write', 'NotebookEdit']);

/** The approvals a chat waits on, in the order asked. */
export function pendingApprovals(state: ChatState): ApprovalRow[] {
  return state.items.flatMap((item) =>
    item.kind === 'approval' && item.status === 'pending'
      ? [
          {
            request: item.request,
            tool: item.tool,
            summary: item.summary,
            question: item.questions.length > 0 || item.plan !== '',
            edit: item.edit,
            needsPreview: item.edit !== null || editTools.has(item.tool),
          },
        ]
      : [],
  );
}

/**
 * Whether the list may allow a row now. A file edit needs its change opened in the list first, and
 * one whose change was not sent can be allowed only in the chat. Nothing is sent while offline.
 */
export function canAllow(row: ApprovalRow, now: { previewed: boolean; offline: boolean }) {
  if (now.offline || row.question) return false;
  return !row.needsPreview || (row.edit !== null && now.previewed);
}

export const canDeny = (row: ApprovalRow, offline: boolean) => !offline && !row.question;

/** What a chat in a window of its own tells the main window: display text only, no file content. */
export type WindowApproval = Pick<ApprovalRow, 'request' | 'tool' | 'summary' | 'question'>;
export type ChatApprovalsReport = { name: string; approvals: WindowApproval[] };
export type ChatApprovalsMessage = { window: string; report: ChatApprovalsReport | null };

/** The independent chat windows' approvals reach the main window as this Tauri event. */
export const chatApprovalsEvent = 'chat-approvals';

const limits = { approvals: 20, name: 200, tool: 100, summary: 400, request: 200 };

export function windowReport(name: string, rows: readonly ApprovalRow[]): ChatApprovalsReport {
  return {
    name: name.slice(0, limits.name),
    approvals: rows.slice(0, limits.approvals).map((row) => ({
      request: row.request.slice(0, limits.request),
      tool: row.tool.slice(0, limits.tool),
      summary: row.summary.slice(0, limits.summary),
      question: row.question,
    })),
  };
}

const text = (value: unknown, limit: number) =>
  typeof value === 'string' ? value.slice(0, limit) : null;

/** Checks an event payload before it is shown. Any page in the app could emit the event name. */
export function parseChatApprovals(payload: unknown): ChatApprovalsMessage | null {
  if (typeof payload !== 'object' || payload === null) return null;
  const { window, report } = payload as Record<string, unknown>;
  if (typeof window !== 'string' || !window.startsWith('chat-')) return null;
  if (!detachedWindowLabel.test(window)) return null;
  if (report === null) return { window, report: null };
  if (typeof report !== 'object') return null;
  const { name, approvals } = report as Record<string, unknown>;
  const shownName = text(name, limits.name);
  if (shownName === null || !Array.isArray(approvals)) return null;
  const rows: WindowApproval[] = [];
  for (const row of approvals.slice(0, limits.approvals)) {
    const { request, tool, summary, question } = (row ?? {}) as Record<string, unknown>;
    const asked = text(request, limits.request);
    const named = text(tool, limits.tool);
    const said = text(summary, limits.summary);
    if (asked === null || named === null || said === null || typeof question !== 'boolean')
      return null;
    rows.push({ request: asked, tool: named, summary: said, question });
  }
  return { window, report: { name: shownName, approvals: rows } };
}
