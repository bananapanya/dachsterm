import { useTranslation, type UiText } from '../lib/i18n';
import { useRef, useState } from 'react';
import { errorText } from '../lib/ipc';

export type HostKeyRequest = {
  type: 'hostKey';
  challenge: string;
  host: string;
  port: number;
  algorithm: string;
  fingerprint: string;
};
export type AuthPrompt = {
  type: 'authPrompt';
  challenge: string;
  name: UiText;
  instructions: UiText;
  prompts: { prompt: UiText; echo: boolean }[];
};

/** Asks whether to trust a server seen for the first time. Terminals and network tools share it. */
export function HostKeyCard({
  request,
  answer,
}: {
  request: HostKeyRequest;
  answer: (accept: boolean) => void;
}) {
  const t = useTranslation();
  return (
    <div className="trust-card" role="alert" aria-label={t('ssh.verifyKey')}>
      <h2>{t('ssh.trustTitle')}</h2>
      <p>{t('ssh.trustHelp')}</p>
      <p>
        {request.host}:{request.port} · {request.algorithm}
      </p>
      <code>{request.fingerprint}</code>
      <div className="form-actions">
        <button onClick={() => answer(false)}>{t('ssh.reject')}</button>
        <button className="primary" onClick={() => answer(true)}>
          {t('ssh.trust')}
        </button>
      </div>
    </div>
  );
}

/** A server's own question during login. Give it a `key` of the challenge to start each one clean. */
export function AuthPromptCard({
  host,
  prompt,
  reply,
  cancel,
}: {
  host: string;
  prompt: AuthPrompt;
  reply: (responses: string[]) => Promise<unknown>;
  cancel: () => void;
}) {
  const t = useTranslation();
  const form = useRef<HTMLFormElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  return (
    <form
      ref={form}
      className="trust-card"
      aria-label={t('ssh.challenge')}
      onSubmit={(event) => {
        event.preventDefault();
        const inputs = Array.from(form.current!.querySelectorAll('input'));
        const responses = inputs.map((input) => input.value);
        inputs.forEach((input) => {
          input.value = '';
        });
        setBusy(true);
        void reply(responses)
          .catch((e) => {
            setError(errorText(e));
            setBusy(false);
          })
          .finally(() => responses.fill(''));
      }}
    >
      <h2>{t('ssh.challenge')}</h2>
      <p>
        {host} · {t.render(prompt.name)}
      </p>
      <p style={{ whiteSpace: 'pre-wrap' }}>{t.render(prompt.instructions)}</p>
      {prompt.prompts.map((item, index) => (
        <label key={index}>
          {t.render(item.prompt) || t('ssh.response', { number: index + 1 })}
          <input
            autoFocus={index === 0}
            type={item.echo ? 'text' : 'password'}
            autoComplete="off"
            maxLength={16384}
            disabled={busy}
          />
        </label>
      ))}
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" onClick={cancel}>
          {t('ssh.abort')}
        </button>
        <button className="primary" disabled={busy}>
          {busy ? t('ssh.verifying') : t('ssh.reply')}
        </button>
      </div>
    </form>
  );
}
