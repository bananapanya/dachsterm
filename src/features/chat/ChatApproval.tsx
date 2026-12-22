import { tr } from '../../lib/i18n';
import { useState } from 'react';
import type { ChatSession } from './chatSession';
import type { ChatEdit, ChatItem, ChatQuestion } from './chatState';
import { approvalScope, scopeText } from './chatText';

/** A file edit as removed and added lines. */
export function EditLines({ edit }: { edit: ChatEdit }) {
  const lines = (text: string) => (text ? text.split('\n') : []);
  return (
    <pre className="chat-diff" aria-label={tr('chat.chatApproval.changed', { path: edit.path })}>
      {lines(edit.before).map((line, i) => (
        <span key={`b${i}`} className="del">
          {`- ${line}`}
        </span>
      ))}
      {lines(edit.after).map((line, i) => (
        <span key={`a${i}`} className="add">
          {`+ ${line}`}
        </span>
      ))}
    </pre>
  );
}

type Approval = Extract<ChatItem, { kind: 'approval' }>;

const titles: Record<string, string> = {
  get Bash() {
    return tr('chat.chatApproval.executeCommand');
  },
  get Edit() {
    return tr('chat.chatApproval.modifyFile');
  },
  get MultiEdit() {
    return tr('chat.chatApproval.modifyFile');
  },
  get Write() {
    return tr('chat.chatApproval.writeFile');
  },
  get NotebookEdit() {
    return tr('chat.chatApproval.changeNotebook');
  },
  get WebFetch() {
    return tr('chat.chatApproval.readThisUrl');
  },
};

/** What an approval asks, in words: "run this command?" for Bash, and so on. */
export const approvalTitle = (tool: string) =>
  titles[tool] ?? tr('chat.chatApproval.use', { tool });

/** The agent's question tool: one choice per question, more where it allows several. */
function Questions({
  item,
  session,
  offline,
}: {
  item: Approval;
  session: ChatSession;
  offline: boolean;
}) {
  const [picked, setPicked] = useState<Record<string, string[]>>({});
  const toggle = (question: ChatQuestion, label: string) =>
    setPicked((now) => {
      const was = now[question.question] ?? [];
      const next = question.multi
        ? was.includes(label)
          ? was.filter((l) => l !== label)
          : [...was, label]
        : [label];
      return { ...now, [question.question]: next };
    });
  const complete = item.questions.every((q) => picked[q.question]?.length);
  return (
    <>
      {item.questions.map((question) => (
        <fieldset key={question.question} className="chat-question">
          <legend>
            {question.header && <span className="chat-chip">{question.header}</span>}{' '}
            {question.question}
          </legend>
          {question.options.map((option) => (
            <button
              key={option.label}
              type="button"
              aria-pressed={picked[question.question]?.includes(option.label) ?? false}
              onClick={() => toggle(question, option.label)}
            >
              <b>{option.label}</b>
              {option.detail && <span className="chat-detail">{option.detail}</span>}
            </button>
          ))}
        </fieldset>
      ))}
      <div className="chat-approval-actions">
        <button
          type="button"
          className="primary"
          disabled={!complete || offline}
          onClick={() =>
            void session.answer(item.request, 'allow', {
              answers: Object.fromEntries(
                Object.entries(picked).map(([question, labels]) => [question, labels.join(', ')]),
              ),
            })
          }
        >
          {tr('chat.chatApproval.answer')}
        </button>
        <button
          type="button"
          disabled={offline}
          onClick={() => void session.answer(item.request, 'deny')}
        >
          {tr('chat.chatApproval.decline')}
        </button>
      </div>
    </>
  );
}

const settled = {
  get allowed() {
    return tr('chat.chatApproval.approve');
  },
  get denied() {
    return tr('chat.chatApproval.reject');
  },
  get expired() {
    return tr('chat.chatApproval.endBeforeAnswering');
  },
  get settled() {
    return tr('chat.chatApproval.settled');
  },
} as const;

/** An approval the agent waits for, or, once answered, one line saying how. */
export function ApprovalCard({
  item,
  session,
  offline,
}: {
  item: Approval;
  session: ChatSession;
  /** The connection is lost; the agent still waits, and the card can be answered once back. */
  offline: boolean;
}) {
  const question = item.questions.length > 0;
  if (item.status !== 'pending')
    return (
      <li className={`chat-step quiet approval ${item.status}`}>
        {question
          ? item.status === 'allowed'
            ? tr('chat.chatApproval.answer2', { answer: item.answer })
            : settled[item.status]
          : `${item.auto ? tr('chat.chatApproval.autoApprove') : settled[item.status]} · ${item.tool} ${item.summary}`}
      </li>
    );
  return (
    <li
      className="chat-approval"
      role="group"
      aria-label={tr('chat.chatApproval.approvalRequestFor', { tool: item.tool })}
    >
      <p className="chat-approval-title">
        {question ? tr('chat.chatApproval.agentIsAsking') : approvalTitle(item.tool)}
      </p>
      {!question && item.summary && <code className="chat-approval-what">{item.summary}</code>}
      {item.detail && <p className="chat-approval-detail">{item.detail}</p>}
      {item.edit && <EditLines edit={item.edit} />}
      {offline && (
        <p className="chat-approval-detail">
          {tr('chat.chatApproval.connectionLostCannotRespondNow')}
        </p>
      )}
      {question ? (
        <Questions item={item} session={session} offline={offline} />
      ) : (
        <div className="chat-approval-actions">
          <button
            type="button"
            className="primary"
            disabled={offline}
            onClick={() => void session.answer(item.request, 'allow')}
          >
            {tr('chat.chatApproval.approveThisOnce')}
          </button>
          {approvalScope(item.tool, item.summary) && (
            <button
              type="button"
              disabled={offline}
              onClick={() => void session.answer(item.request, 'chat')}
            >
              {scopeText(item.tool)}
            </button>
          )}
          <button
            type="button"
            disabled={offline}
            onClick={() => void session.answer(item.request, 'deny')}
          >
            {tr('ssh.reject')}
          </button>
        </div>
      )}
    </li>
  );
}
