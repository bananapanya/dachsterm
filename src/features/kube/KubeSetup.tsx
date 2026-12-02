import { tr } from '../../lib/i18n';
import { useState } from 'react';
import { setupGuide, setupStep, type DetectRequest, type Detection } from './kubeModel';
import { useLocalCluster } from './localCluster';

/** The first connection's detection, permission guidance and context choice, inside the tab. */
export function KubeSetup({
  detection,
  busy,
  error,
  note,
  recheck,
  chooseContext,
  start,
  copy,
}: {
  detection: Detection;
  busy: boolean;
  error: string;
  /** Why the copy could not be typed, or what to do next in the terminal. */
  note: string;
  recheck: (request: DetectRequest) => void;
  chooseContext: (context: string) => void;
  start: (context: string, namespace: string) => void;
  copy: (command: string) => void;
}) {
  const local = useLocalCluster();
  const step = setupStep(detection, local);
  const guide = setupGuide(detection.state, local);
  return (
    <div className="kube-setup">
      <div className="kube-setup-card">
        <h2>{guide?.title ?? tr('kube.kubeSetup.kubernetesConnectionSettings')}</h2>
        {guide && <p>{guide.body}</p>}
        <dl className="kube-setup-found">
          <dt>kubectl</dt>
          <dd>{detection.kubectl || tr('kube.kubeSetup.notFound')}</dd>
          <dt>kubeconfig</dt>
          <dd>{detection.kubeconfig || tr('kube.kubeSetup.notFound')}</dd>
        </dl>
        {step === 'choose' && (
          <ContextForm detection={detection} busy={busy} choose={chooseContext} start={start} />
        )}
        {step === 'copy' && (
          <div className="form-actions">
            <button
              className="primary"
              disabled={busy || !detection.copyCommand}
              onClick={() => detection.copyCommand && copy(detection.copyCommand)}
            >
              {tr('kube.kubeSetup.copySettingFromTerminal')}
            </button>
            <button disabled={busy} onClick={() => recheck({ mode: 'scan' })}>
              {tr('kube.kubeSetup.checkAgain')}
            </button>
          </div>
        )}
        {step === 'copy' && !detection.copyCommand && (
          <p className="muted">{tr('kube.kubeSetup.couldNotFindSourceTo')}</p>
        )}
        {step === 'manual' && (
          <ManualForm key={detection.kubectl} detection={detection} busy={busy} recheck={recheck} />
        )}
        {step === 'retry' && (
          <div className="form-actions">
            <button disabled={busy} onClick={() => recheck({ mode: 'scan' })}>
              {tr('kube.kubeSetup.checkAgain')}
            </button>
          </div>
        )}
        {note && <p className="kube-setup-note">{note}</p>}
        {error && <p role="alert">{error}</p>}
      </div>
    </div>
  );
}

function ContextForm({
  detection,
  busy,
  choose,
  start,
}: {
  detection: Detection;
  busy: boolean;
  choose: (context: string) => void;
  start: (context: string, namespace: string) => void;
}) {
  const [namespace, setNamespace] = useState('');
  return (
    <form
      className="kube-setup-form"
      onSubmit={(event) => {
        event.preventDefault();
        start(detection.context, namespace);
      }}
    >
      <label>
        context
        <select
          aria-label="context"
          value={detection.context}
          disabled={busy}
          onChange={(event) => {
            setNamespace('');
            choose(event.target.value);
          }}
        >
          {detection.contexts.map((context) => (
            <option key={context} value={context}>
              {context}
            </option>
          ))}
        </select>
      </label>
      {detection.namespacesForbidden ? (
        <label>
          namespace
          <input
            aria-label="namespace"
            value={namespace}
            maxLength={63}
            pattern="[a-z0-9]([\-a-z0-9]*[a-z0-9])?"
            placeholder={tr('kube.kubeSetup.leaveBlankForAll')}
            onChange={(event) => setNamespace(event.target.value)}
          />
          <small>{tr('kube.kubeSetup.thisAccountDoesNotHave')}</small>
        </label>
      ) : (
        <label>
          namespace
          <select
            aria-label="namespace"
            value={namespace}
            disabled={busy}
            onChange={(event) => setNamespace(event.target.value)}
          >
            <option value="">{tr('kube.kubeSetup.all')}</option>
            {detection.namespaces.map((name) => (
              <option key={name} value={name}>
                {name}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="form-actions">
        <button className="primary" disabled={busy} type="submit">
          {tr('common.start')}
        </button>
      </div>
    </form>
  );
}

function ManualForm({
  detection,
  busy,
  recheck,
}: {
  detection: Detection;
  busy: boolean;
  recheck: (request: DetectRequest) => void;
}) {
  const local = useLocalCluster();
  const [kubectl, setKubectl] = useState(detection.kubectl);
  const [kubeconfig, setKubeconfig] = useState(detection.kubeconfig);
  return (
    <form
      className="kube-setup-form"
      onSubmit={(event) => {
        event.preventDefault();
        recheck({ mode: 'manual', kubectl: kubectl.trim(), kubeconfig: kubeconfig.trim() });
      }}
    >
      <label>
        {tr('kube.kubeSetup.kubectlCommand')}
        <input
          aria-label={tr('kube.kubeSetup.kubectlCommand')}
          required
          value={kubectl}
          maxLength={4096}
          placeholder={
            local
              ? tr('kube.kubeSetup.usrLocalBinKubectlOr')
              : tr('kube.kubeSetup.usrLocalBinKubectlOrMicrok8s')
          }
          onChange={(event) => setKubectl(event.target.value)}
        />
      </label>
      <label>
        {tr('kube.kubeSetup.kubeconfigPath')}
        <input
          aria-label={tr('kube.kubeSetup.kubeconfigPath')}
          value={kubeconfig}
          maxLength={4096}
          placeholder={tr('kube.kubeSetup.leaveBlankIfTheCommand')}
          onChange={(event) => setKubeconfig(event.target.value)}
        />
      </label>
      <div className="form-actions">
        <button type="button" disabled={busy} onClick={() => recheck({ mode: 'scan' })}>
          {tr('kube.kubeSetup.findAgain')}
        </button>
        <button className="primary" disabled={busy} type="submit">
          {tr('kube.kubeSetup.ok')}
        </button>
      </div>
    </form>
  );
}
