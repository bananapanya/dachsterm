import { useState } from 'react';
import { Dialog } from '../../../components/Dialog';
import { useTranslation } from '../../../lib/i18n';
import { call, errorText } from '../../../lib/ipc';
import { variablesChanged, type VariableState, type CertificateBinding } from './state';

export function CertificateEditor({
  root,
  path,
  initial,
  close,
}: {
  root: string;
  path: string;
  initial: VariableState;
  close: () => void;
}) {
  const t = useTranslation();
  const [revision] = useState(initial.revision);
  const [verifyTls, setVerifyTls] = useState(initial.collectionVerifyTls ?? true);
  const [bindings, setBindings] = useState<CertificateBinding[]>(initial.clientCertificates ?? []);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  function update(index: number, values: Partial<CertificateBinding>) {
    setBindings((old) => old.map((b, i) => (i === index ? { ...b, ...values } : b)));
  }
  const file = (i: number, k: 'certificate' | 'key') => (
    <label>
      {t(`api.cert.${k}`)}
      <span className="api-file-field">
        <input
          required
          value={bindings[i][k]}
          onChange={(e) => update(i, { [k]: e.target.value })}
        />
        <button
          type="button"
          aria-label={t('api.cert.browse')}
          onClick={async () => {
            try {
              const file = await call<string | null>('local_file_pick');
              if (file) update(i, { [k]: file });
            } catch (e) {
              setError(errorText(e));
            }
          }}
        >
          …
        </button>
      </span>
    </label>
  );
  async function save() {
    if (busy) return;
    setBusy(true);
    try {
      await call('api_certificates_save', { root, path, revision, bindings, verifyTls });
      window.dispatchEvent(new Event(variablesChanged));
      close();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <Dialog
      portal
      className="api-cert-dialog"
      title={t('api.cert.title')}
      close={() => !busy && close()}
    >
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <fieldset className="api-fields" disabled={busy}>
          <label className="api-cert-verify">
            <input
              type="checkbox"
              checked={verifyTls}
              onChange={(e) => setVerifyTls(e.target.checked)}
            />
            {t('api.cert.verifyDefault')}
          </label>
          {bindings.map((binding, i) => (
            <fieldset key={i} className="api-fields">
              <label>
                {t('api.cert.host')}
                <input
                  required
                  placeholder="*.example.com"
                  value={binding.host}
                  onChange={(e) => update(i, { host: e.target.value })}
                />
              </label>
              <label>
                {t('api.cert.format')}
                <select
                  value={binding.format}
                  onChange={(e) =>
                    update(i, { format: e.target.value as CertificateBinding['format'] })
                  }
                >
                  <option value="pem">PEM</option>
                  <option value="pfx">PFX / PKCS#12</option>
                </select>
              </label>
              {file(i, 'certificate')}
              {binding.format === 'pem' && file(i, 'key')}
              <label>
                {t('api.cert.passwordVariable')}
                <input
                  value={binding.passwordVariable}
                  onChange={(e) => update(i, { passwordVariable: e.target.value })}
                />
              </label>
              <button
                type="button"
                onClick={() => setBindings((old) => old.filter((_, n) => i !== n))}
              >
                {t('tree.delete')}
              </button>
            </fieldset>
          ))}
          <button
            type="button"
            onClick={() =>
              setBindings([
                ...bindings,
                { host: '', certificate: '', key: '', format: 'pem', passwordVariable: '' },
              ])
            }
          >
            {t('common.add')}
          </button>
        </fieldset>
        {error && <p role="alert">{error}</p>}
        <div className="form-actions">
          <button type="button" disabled={busy} onClick={close}>
            {t('common.cancel')}
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {t('common.save')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
