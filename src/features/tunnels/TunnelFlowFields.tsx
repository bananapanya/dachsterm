import { richText, tr } from '../../lib/i18n';
import { Icon } from '../../components/Icon';
import { userAtHost, type Profile } from '../../lib/ipc';
import type { TunnelConfig } from './tunnelConfig';

export function TunnelFlowFields({
  draft,
  setDraft,
  sshProfiles,
}: {
  draft: TunnelConfig;
  setDraft: (config: TunnelConfig) => void;
  sshProfiles: Profile[];
}) {
  const selectedProfile = sshProfiles.find((p) => p.id === draft.profileId);
  const remote = draft.kind === 'remote',
    dynamic = draft.kind === 'dynamic';
  return (
    <section
      className="tunnel-flow-section"
      aria-label={tr('tunnels.tunnelPanel.tunnelConnectionFlow')}
    >
      <h4>{tr('tunnels.tunnelPanel.2EnterBasedOnThe')}</h4>
      <p className="muted">
        {remote
          ? tr('tunnels.tunnelPanel.theSshServerOpensA')
          : dynamic
            ? tr('tunnels.tunnelPanel.specifyASocks5ProxyIn')
            : tr('tunnels.tunnelPanel.connectToAPortOn')}
      </p>
      <div className="tunnel-flow">
        <div className="tunnel-node">
          <div className="tunnel-node-heading">
            <Icon name={remote ? 'server' : 'terminal'} />
            <strong>
              {remote
                ? tr('tunnels.tunnelPanel.connectFromSshServer')
                : tr('tunnels.tunnelPanel.connectFromYourPc')}
            </strong>
          </div>
          <small>
            {richText('tunnels.tunnelPanel.connectionAddress12700', {
              value1: draft.port || tr('tunnels.tunnelPanel.autoAssign'),
            })}
          </small>
          <label>
            {remote
              ? tr('tunnels.tunnelPanel.openPortsOnSshServer')
              : tr('tunnels.tunnelPanel.openPortsOnYourPc')}
            <input
              aria-label={tr('tunnels.tunnelPanel.listeningPort')}
              type="number"
              min="0"
              max="65535"
              required
              value={draft.port}
              onChange={(e) => setDraft({ ...draft, port: Number(e.target.value) })}
            />
          </label>
          <small>{tr('tunnels.tunnelPanel.enter0ToAutomaticallyAssign')}</small>
        </div>
        <div className="tunnel-flow-arrow" aria-hidden="true">
          <Icon name="arrow" />
        </div>
        <div className="tunnel-node tunnel-node-ssh">
          <div className="tunnel-node-heading">
            <Icon name="tunnel" />
            <strong>{tr('tunnels.tunnelPanel.sshSecureConnection')}</strong>
          </div>
          <label>
            {tr('tunnels.tunnelPanel.serverSession')}
            <select
              required
              value={draft.profileId}
              onChange={(e) => setDraft({ ...draft, profileId: e.target.value })}
            >
              <option value="" disabled>
                {tr('tunnels.tunnelPanel.selectSshSession')}
              </option>
              {sshProfiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <small>
            {selectedProfile
              ? `${userAtHost(selectedProfile)}:${selectedProfile.port}`
              : tr('tunnels.tunnelPanel.aSavedSshSessionIs')}
          </small>
          <small>
            {remote
              ? tr('tunnels.tunnelPanel.sshServerMyPc')
              : tr('tunnels.tunnelPanel.myPcSshServer')}
          </small>
        </div>
        <div className="tunnel-flow-arrow" aria-hidden="true">
          <Icon name="arrow" />
        </div>
        <div className="tunnel-node">
          <div className="tunnel-node-heading">
            <Icon name={remote ? 'terminal' : 'server'} />
            <strong>
              {dynamic
                ? tr('tunnels.tunnelPanel.destinationAsDefinedInThe')
                : remote
                  ? tr('tunnels.tunnelPanel.serviceOnMyPc')
                  : tr('tunnels.tunnelPanel.serviceOnTheServer')}
            </strong>
          </div>
          {dynamic ? (
            <>
              <p className="muted">{tr('tunnels.tunnelPanel.enterSocks5AndTheLeft')}</p>
              <small>{tr('tunnels.tunnelPanel.tcpConnectSupportedWhenApps')}</small>
            </>
          ) : (
            <>
              <label>
                {tr('tunnels.tunnelPanel.destinationHost')}
                <input
                  required
                  maxLength={253}
                  value={draft.host}
                  onChange={(e) => setDraft({ ...draft, host: e.target.value })}
                />
              </label>
              <label>
                {tr('tunnels.tunnelPanel.destinationPort')}
                <input
                  type="number"
                  min="1"
                  max="65535"
                  required
                  value={draft.targetPort}
                  onChange={(e) => setDraft({ ...draft, targetPort: Number(e.target.value) })}
                />
              </label>
            </>
          )}
        </div>
      </div>
      <p className="tunnel-hint">
        {remote
          ? tr('tunnels.tunnelPanel.destination127001')
          : dynamic
            ? tr('tunnels.tunnelPanel.proxiesCanOnlyBeAccessed')
            : tr('tunnels.tunnelPanel.destination127001Refers')}
      </p>
    </section>
  );
}
