import { tr } from '../lib/i18n';
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { useHandoff } from '../lib/handoff';
import { call, errorText } from '../lib/ipc';
import { Dialog } from './Dialog';
import './sshKeyDialog.css';

/** What `ssh_key_generate` returns. The private key stays in its file. */
export interface GeneratedKey {
  path: string;
  publicKey: string;
  fingerprint: string;
}
interface KeyDefaults {
  folder: string;
  comment: string;
}

function Finished({
  made,
  close,
  install,
}: {
  made: GeneratedKey;
  close: () => void;
  /** Hands the key to session registration, where something receives it. */
  install?: () => void;
}) {
  const [copied, setCopied] = useState(false);
  const [error, setError] = useState('');
  function copy() {
    setError('');
    void call('clipboard_write_text', { text: made.publicKey }).then(
      () => setCopied(true),
      (e: unknown) => setError(errorText(e)),
    );
  }
  return (
    <>
      <p>
        {tr('components.sshKeyDialog.addThePublicKeyBelow')}
        {install && ` ${tr('components.sshKeyDialog.installHint')}`}
      </p>
      <dl className="ssh-key-result">
        <dt>{tr('components.sshKeyDialog.saveLocation')}</dt>
        <dd>{made.path}</dd>
        <dt>{tr('components.sshKeyDialog.fingerprint')}</dt>
        <dd>{made.fingerprint}</dd>
      </dl>
      <label>
        {tr('components.sshKeyDialog.publicKey')}
        <textarea
          className="ssh-key-public"
          readOnly
          rows={3}
          spellCheck={false}
          value={made.publicKey}
        />
      </label>
      {error && <p role="alert">{error}</p>}
      <div className="form-actions">
        <button type="button" onClick={close}>
          {tr('common.close')}
        </button>
        {install && (
          <button type="button" onClick={install}>
            {tr('components.sshKeyDialog.addToSession')}
          </button>
        )}
        <button type="button" className="primary" onClick={copy}>
          {copied
            ? tr('components.sshKeyDialog.copied')
            : tr('components.sshKeyDialog.copyPublicKey')}
        </button>
      </div>
    </>
  );
}

/**
 * Makes an Ed25519 key pair. Rendered on `body` because it also opens from inside the session
 * form, and a form cannot hold another; React still bubbles through the portal, so the submit
 * stops here. Passphrases stay in uncontrolled inputs and are not kept in state.
 */
export default function SshKeyDialog({
  close,
  created,
}: {
  close: () => void;
  /** Runs once the files exist, before the result is shown. */
  created?: (key: GeneratedKey) => void;
}) {
  const [name, setName] = useState('id_ed25519');
  const [comment, setComment] = useState('');
  const [folder, setFolder] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [made, setMade] = useState<GeneratedKey | null>(null);
  const passphrase = useRef<HTMLInputElement>(null);
  const repeated = useRef<HTMLInputElement>(null);
  const handoff = useHandoff();
  useEffect(() => {
    let current = true;
    call<KeyDefaults>('ssh_key_defaults').then(
      (defaults) => {
        if (!current) return;
        setFolder((value) => value || defaults.folder);
        setComment((value) => value || defaults.comment);
      },
      (e: unknown) => {
        if (current) setError(errorText(e));
      },
    );
    return () => {
      current = false;
    };
  }, []);
  function pickFolder() {
    setError('');
    call<string | null>('ssh_key_pick_folder').then(
      (picked) => {
        if (picked) setFolder(picked);
      },
      (e: unknown) => setError(errorText(e)),
    );
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    event.stopPropagation();
    const secret = passphrase.current?.value ?? '';
    if (secret !== (repeated.current?.value ?? ''))
      return setError(tr('components.sshKeyDialog.theTwoPassphrasesDoNot'));
    setBusy(true);
    setError('');
    try {
      const key = await call<GeneratedKey>('ssh_key_generate', {
        name: name.trim(),
        comment: comment.trim(),
        passphrase: secret,
        folder: folder.trim(),
      });
      created?.(key);
      setMade(key);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  const leave = () => {
    if (!busy) close();
  };
  return createPortal(
    <Dialog
      title={tr('components.sshKeyDialog.generateSshKey')}
      description={tr('components.sshKeyDialog.generateAnEd25519KeyPair')}
      close={leave}
    >
      {made ? (
        <Finished
          made={made}
          close={leave}
          // A key made from the session form goes into that form instead.
          install={
            !created && handoff.can('installKey')
              ? () => handoff.send({ kind: 'installKey', keyPath: made.path })
              : undefined
          }
        />
      ) : (
        <form onSubmit={(event) => void submit(event)}>
          <div className="form-grid">
            <label>
              {tr('components.sshKeyDialog.fileName')}
              <input
                required
                maxLength={128}
                spellCheck={false}
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </label>
            <label>
              {tr('components.sshKeyDialog.comment')}
              <input
                maxLength={256}
                spellCheck={false}
                value={comment}
                onChange={(e) => setComment(e.target.value)}
              />
            </label>
            <label>
              {tr('components.sshKeyDialog.passphraseOptional')}
              <input ref={passphrase} type="password" autoComplete="off" maxLength={16384} />
            </label>
            <label>
              {tr('components.sshKeyDialog.confirmPassphrase')}
              <input ref={repeated} type="password" autoComplete="off" maxLength={16384} />
            </label>
            <div className="wide ssh-key-folder">
              <label>
                {tr('components.sshKeyDialog.saveFolder')}
                <input
                  required
                  spellCheck={false}
                  value={folder}
                  onChange={(e) => setFolder(e.target.value)}
                />
              </label>
              <button type="button" disabled={busy} onClick={pickFolder}>
                {tr('components.sshKeyDialog.browse')}
              </button>
            </div>
          </div>
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button type="button" disabled={busy} onClick={close}>
              {tr('common.cancel')}
            </button>
            <button type="submit" className="primary" disabled={busy}>
              {busy ? tr('components.sshKeyDialog.creating') : tr('components.sshKeyDialog.create')}
            </button>
          </div>
        </form>
      )}
    </Dialog>,
    document.body,
  );
}
