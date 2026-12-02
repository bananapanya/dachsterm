import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import {
  passphraseReason,
  signPurpose,
  signSource,
  signText,
  type PendingSign,
  type SignAnswer,
  type SignDecision,
  type SignReply,
} from './agentSign';
import './agentSign.css';

type Unlocking = { decision: SignDecision; reason: keyof typeof passphraseReason };

/**
 * Shown in the pane like the host key card, not as a dialog: the terminal stays visible, so the
 * user can tell whether they started the command that asks. Nothing takes focus by itself, so
 * keys typed into the terminal cannot answer it. Only after the user allows a locked key does the
 * Passphrase field appear and take focus.
 */
export function AgentSignCard({
  request,
  answer,
}: {
  request: PendingSign;
  answer: (answer: SignAnswer) => Promise<SignReply | null> | void;
}) {
  const [left, setLeft] = useState(request.seconds);
  const [unlocking, setUnlocking] = useState<Unlocking | null>(null);
  const [passphrase, setPassphrase] = useState('');
  const [remember, setRemember] = useState(false);
  const [busy, setBusy] = useState(false);
  const text = signText(request);
  useEffect(() => {
    const started = Date.now();
    const timer = setInterval(
      () => setLeft(Math.max(0, request.seconds - Math.floor((Date.now() - started) / 1000))),
      1000,
    );
    return () => clearInterval(timer);
  }, [request.seconds]);
  async function send(value: SignAnswer) {
    setBusy(true);
    const reply = await answer(value);
    setBusy(false);
    // The typed value is not kept once it has been sent.
    setPassphrase('');
    if (reply?.kind === 'passphrase')
      setUnlocking({ decision: value.decision, reason: reply.reason });
  }
  return (
    <div
      className="trust-card agent-sign-card"
      role="alertdialog"
      aria-label={tr('terminal.agentSignCard.keySignatureRequest')}
    >
      <h2>{text.title}</h2>
      <p>{tr('terminal.agentSignCard.verifyWhetherThisRequestWas')}</p>
      <dl>
        <dt>{text.where}</dt>
        <dd>{request.session}</dd>
        <dt>{tr('terminal.agentSignCard.purpose')}</dt>
        <dd>{signPurpose(request)}</dd>
        {request.hostKey && (
          <>
            <dt>{tr('terminal.agentSignCard.hostKeyOfTheServer')}</dt>
            <dd>
              <code>{request.hostKey}</code>
            </dd>
          </>
        )}
        <dt>{tr('terminal.agentSignCard.key')}</dt>
        <dd>{request.key || tr('terminal.agentSignCard.keyWithoutAName')}</dd>
        <dt>{tr('terminal.agentSignCard.keySource')}</dt>
        <dd>{signSource(request)}</dd>
        <dt>{tr('terminal.agentSignCard.fingerprint')}</dt>
        <dd>
          <code>{request.fingerprint}</code>
        </dd>
      </dl>
      <p role="timer">{richText('terminal.agentSignCard.rejectsIfNoResponseWithin', { left })}</p>
      {unlocking ? (
        <form
          className="agent-sign-unlock"
          onSubmit={(e) => {
            e.preventDefault();
            void send({ decision: unlocking.decision, passphrase, remember });
          }}
        >
          <p role="status">{passphraseReason[unlocking.reason]}</p>
          <label>
            Passphrase
            <input
              type="password"
              autoComplete="off"
              autoFocus
              maxLength={16384}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
            />
          </label>
          <label className="checkbox">
            <input
              type="checkbox"
              checked={remember}
              onChange={(e) => setRemember(e.target.checked)}
            />
            {tr('terminal.agentSignCard.saveToThisPc')}
          </label>
          <div className="form-actions">
            <button type="button" disabled={busy} onClick={() => void send({ decision: 'deny' })}>
              {tr('ssh.reject')}
            </button>
            <button type="submit" className="primary" disabled={busy || !passphrase}>
              {tr('terminal.agentSignCard.ok')}
            </button>
          </div>
        </form>
      ) : (
        <div className="form-actions">
          <button disabled={busy} onClick={() => void send({ decision: 'deny' })}>
            {tr('ssh.reject')}
          </button>
          <button disabled={busy} onClick={() => void send({ decision: 'connection' })}>
            {text.allow}
          </button>
          <button
            className="primary"
            disabled={busy}
            onClick={() => void send({ decision: 'once' })}
          >
            {tr('terminal.agentSignCard.approveThisOnce')}
          </button>
        </div>
      )}
    </div>
  );
}
