import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import {
  credentialProblem,
  type CredentialAnswer,
  type CredentialReply,
  type PendingCredential,
  type SignDecision,
} from './agentSign';
import './agentSign.css';

type Stage =
  | { kind: 'choose' }
  | { kind: 'fetching' }
  | { kind: 'input'; decision: SignDecision | 'input'; reason: 'chosen' | 'notFound' };

const inputReason = {
  get chosen() {
    return tr('terminal.gitCredentialCard.enterYourUsernameAndToken');
  },
  get notFound() {
    return tr('terminal.gitCredentialCard.noUsernameAndPasswordAre');
  },
} as const;

/**
 * In the pane like the signature card, and like it never takes focus by itself. Unlike a
 * signature, the value itself goes to the server, which the card says plainly. Allowing looks
 * for the value only then: the app's saved token, then this PC's Git credential helpers, which
 * may open their own sign-in window. A WSL tab's request (DX.14) names the tab instead, and the
 * value goes to git in that tab.
 */
export function GitCredentialCard({
  request,
  answer,
}: {
  request: PendingCredential;
  answer: (answer: CredentialAnswer) => Promise<CredentialReply | null> | void;
}) {
  const [deadline, setDeadline] = useState(() => Date.now() + request.seconds * 1000);
  const [left, setLeft] = useState(request.seconds);
  const [stage, setStage] = useState<Stage>({ kind: 'choose' });
  const [username, setUsername] = useState(request.username ?? '');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    const timer = setInterval(tick, 1000);
    return () => clearInterval(timer);
  }, [deadline]);
  async function send(value: CredentialAnswer) {
    setBusy(true);
    const allowing = value.decision !== 'deny' && value.password === undefined;
    if (allowing && value.decision !== 'input') setStage({ kind: 'fetching' });
    const reply = await answer(value);
    setBusy(false);
    // The typed value is not kept once it has been sent.
    setPassword('');
    if (reply?.kind === 'input') {
      setDeadline(Date.now() + reply.seconds * 1000);
      setStage({ kind: 'input', decision: value.decision, reason: reply.reason });
    }
  }
  const problem = stage.kind === 'input' ? credentialProblem(username, password) : null;
  const local = request.local;
  return (
    <div
      className="trust-card agent-sign-card"
      role="alertdialog"
      aria-label={tr('terminal.gitCredentialCard.gitCredentialRequest')}
    >
      <h2>
        {richText('terminal.gitCredentialCard.requiresHttpsCredentialsForGit', {
          value1: local ? 'WSL' : tr('terminal.gitCredentialCard.server'),
        })}
      </h2>
      <p>
        {richText('terminal.gitCredentialCard.allowingThisWillStoreThe', {
          value1: (
            <strong>
              {local
                ? tr('terminal.gitCredentialCard.passedToGitInThis')
                : tr('terminal.gitCredentialCard.passedToTheServer')}
            </strong>
          ),
        })}
      </p>
      {/* In a short pane this part scrolls, so the answers stay on screen. */}
      <div className="git-credential-details">
        <p>
          {local
            ? tr('terminal.gitCredentialCard.checkIfThisWasA')
            : tr('terminal.gitCredentialCard.theServerAdministratorCanSee')}
        </p>
        <dl>
          <dt>
            {local
              ? tr('terminal.gitCredentialCard.tab')
              : tr('terminal.gitCredentialCard.session')}
          </dt>
          <dd>{request.session}</dd>
          <dt>{tr('terminal.gitCredentialCard.repositoryServer')}</dt>
          <dd>
            <code>https://{request.host}</code>
          </dd>
          {request.path !== null && (
            <>
              <dt>{tr('terminal.gitCredentialCard.repository')}</dt>
              <dd>{request.path}</dd>
            </>
          )}
          {request.username !== null && (
            <>
              <dt>{tr('terminal.gitCredentialCard.user')}</dt>
              <dd>{request.username}</dd>
            </>
          )}
        </dl>
        {request.serverHelpers.length > 0 && (
          <p role="note">
            {richText('terminal.gitCredentialCard.theServersGitHelperCan', {
              value1: request.serverHelpers.join(', '),
            })}
          </p>
        )}
      </div>
      <p role="timer">
        {richText('terminal.gitCredentialCard.rejectsIfNoResponseWithin', { left })}
      </p>
      {stage.kind === 'input' ? (
        <form
          className="agent-sign-unlock"
          onSubmit={(e) => {
            e.preventDefault();
            if (!problem) void send({ decision: stage.decision, username, password, remember });
          }}
        >
          <p role="status">{inputReason[stage.reason]}</p>
          <label>
            {tr('terminal.gitCredentialCard.username')}
            <input
              autoComplete="off"
              autoFocus={!username}
              maxLength={256}
              value={username}
              onChange={(e) => setUsername(e.target.value)}
            />
          </label>
          <label>
            {tr('terminal.gitCredentialCard.tokenOrPassword')}
            <input
              type="password"
              autoComplete="off"
              autoFocus={!!username}
              maxLength={16384}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            {tr('terminal.gitCredentialCard.saveToThisPc')}
          </label>
          <div className="form-actions">
            <button type="button" disabled={busy} onClick={() => void send({ decision: 'deny' })}>
              {tr('ssh.reject')}
            </button>
            <button type="submit" className="primary" disabled={busy || !!problem}>
              {tr('terminal.gitCredentialCard.ok')}
            </button>
          </div>
        </form>
      ) : (
        <>
          {stage.kind === 'fetching' && (
            <p role="status">
              {tr('terminal.gitCredentialCard.fetchingCredentialsPleaseContinueBy')}
            </p>
          )}
          <div className="form-actions">
            <button onClick={() => void send({ decision: 'deny' })}>{tr('ssh.reject')}</button>
            <button disabled={busy} onClick={() => void send({ decision: 'input' })}>
              {tr('terminal.gitCredentialCard.enterManually')}
            </button>
            <button disabled={busy} onClick={() => void send({ decision: 'connection' })}>
              {local
                ? tr('terminal.gitCredentialCard.allowFor10MinutesIn')
                : tr('terminal.gitCredentialCard.allowFor10MinutesInThis')}
            </button>
            <button
              className="primary"
              disabled={busy}
              onClick={() => void send({ decision: 'once' })}
            >
              {tr('terminal.gitCredentialCard.approveThisOnce')}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
