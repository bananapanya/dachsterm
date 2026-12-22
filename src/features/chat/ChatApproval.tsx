import { tr } from '../../lib/i18n';
import { useState } from 'react';
import type { ChatSession } from './chatSession';
import { EditLines } from './ChatEditLines';
import { Reply } from './ChatMarkdown';
import type { ChatItem, ChatQuestion } from './chatState';
import { approvalScope, scopeText } from './chatText';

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
  get ExitPlanMode() {
    return tr('chat.chatApproval.carryOutThisPlan');
  },
};

/** What an approval asks, in words: "run this command?" for Bash, and so on. */
export const approvalTitle = (tool: string) =>
  titles[tool] ?? tr('chat.chatApproval.use', { tool });

/**
 * What is answered to one question: the options picked and what was typed instead. One answer
 * unless the question takes several, so typing replaces a single pick and a pick clears the box.
 */
type Picked = { labels: string[]; typed: string };
const nothing: Picked = { labels: [], typed: '' };
const answerOf = ({ labels, typed }: Picked) =>
  [...labels, ...(typed.trim() ? [typed.trim()] : [])].join(', ');

/** The agent's question tool: one choice per question, more where it allows several, or words. */
function Questions({
  item,
  session,
  offline,
}: {
  item: Approval;
  session: ChatSession;
  offline: boolean;
}) {
  const [picked, setPicked] = useState<Record<string, Picked>>({});
  const of = (question: ChatQuestion) => picked[question.question] ?? nothing;
  const change = (question: ChatQuestion, next: (was: Picked) => Picked) =>
    setPicked((now) => ({ ...now, [question.question]: next(now[question.question] ?? nothing) }));
  const toggle = (question: ChatQuestion, label: string) =>
    change(question, (was) =>
      question.multi
        ? {
            ...was,
            labels: was.labels.includes(label)
              ? was.labels.filter((l) => l !== label)
              : [...was.labels, label],
          }
        : { labels: [label], typed: '' },
    );
  const type = (question: ChatQuestion, typed: string) =>
    change(question, (was) => ({ labels: question.multi ? was.labels : [], typed }));
  const complete = item.questions.every((q) => answerOf(of(q)));
  const answer = () =>
    void session.answer(item.request, 'allow', {
      answers: Object.fromEntries(item.questions.map((q) => [q.question, answerOf(of(q))])),
    });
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
              aria-pressed={of(question).labels.includes(option.label)}
              onClick={() => toggle(question, option.label)}
            >
              <b>{option.label}</b>
              {option.detail && <span className="chat-detail">{option.detail}</span>}
            </button>
          ))}
          <input
            className="chat-question-other"
            aria-label={tr('chat.chatApproval.answerInYourOwnWords', {
              question: question.question,
            })}
            placeholder={tr('chat.chatApproval.somethingElse')}
            value={of(question).typed}
            onChange={(e) => type(question, e.target.value)}
            onKeyDown={(e) => {
              // The Enter that ends a composition belongs to the input method (keyCode 229).
              if (e.key !== 'Enter' || e.nativeEvent.isComposing || e.keyCode === 229) return;
              e.preventDefault();
              if (complete && !offline) answer();
            }}
          />
        </fieldset>
      ))}
      <div className="chat-approval-actions">
        <button type="button" className="primary" disabled={!complete || offline} onClick={answer}>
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

/**
 * Allow or refuse. Claude reads what is typed with a refusal: why not, or what to do instead.
 * Codex takes only the refusal, so it has no box.
 */
function Decide({
  item,
  session,
  offline,
}: {
  item: Approval;
  session: ChatSession;
  offline: boolean;
}) {
  const [note, setNote] = useState('');
  const plan = !!item.plan;
  const deny = () => void session.answer(item.request, 'deny', { note });
  const asksFor = plan
    ? tr('chat.chatApproval.whatToChangeInThePlan')
    : tr('chat.chatApproval.whatToDoInstead');
  return (
    <>
      {session.program === 'claude' && (
        <input
          className="chat-approval-note"
          aria-label={asksFor}
          placeholder={asksFor}
          value={note}
          disabled={offline}
          onChange={(e) => setNote(e.target.value)}
          onKeyDown={(e) => {
            // Words typed here go with a refusal, so Enter refuses with them.
            const composing = e.nativeEvent.isComposing || e.keyCode === 229;
            if (e.key !== 'Enter' || composing || !note.trim()) return;
            e.preventDefault();
            deny();
          }}
        />
      )}
      <div className="chat-approval-actions">
        <button
          type="button"
          className="primary"
          disabled={offline}
          onClick={() => void session.answer(item.request, 'allow')}
        >
          {plan ? tr('chat.chatApproval.approvePlan') : tr('chat.chatApproval.approveThisOnce')}
        </button>
        {/* Each plan is read: none is approved for the plans to come. */}
        {!plan && approvalScope(item.tool, item.summary) && (
          <button
            type="button"
            disabled={offline}
            onClick={() => void session.answer(item.request, 'chat')}
          >
            {scopeText(item.tool)}
          </button>
        )}
        <button type="button" disabled={offline} onClick={deny}>
          {note.trim()
            ? tr('chat.chatApproval.rejectAndSay')
            : plan
              ? tr('chat.chatApproval.keepPlanning')
              : tr('ssh.reject')}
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
        {!question && item.answer && <span className="chat-approval-said"> — {item.answer}</span>}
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
      {!question && !item.plan && item.summary && (
        <code className="chat-approval-what">{item.summary}</code>
      )}
      {item.detail && <p className="chat-approval-detail">{item.detail}</p>}
      {item.plan && (
        <div className="chat-plan">
          <Reply text={item.plan} />
        </div>
      )}
      {item.edit && <EditLines edit={item.edit} />}
      {offline && (
        <p className="chat-approval-detail">
          {tr('chat.chatApproval.connectionLostCannotRespondNow')}
        </p>
      )}
      {question ? (
        <Questions item={item} session={session} offline={offline} />
      ) : (
        <Decide item={item} session={session} offline={offline} />
      )}
    </li>
  );
}
