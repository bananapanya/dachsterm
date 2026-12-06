import { tr } from '../../lib/i18n';
import { httpEndpoint } from '../../lib/httpEndpoint';
import type { TunnelStatus as Status } from './serverPorts';

/** A saved tunnel, as `tunnel_configs` returns it. */
export type TunnelConfig = {
  id: string;
  profileId: string;
  name: string;
  kind: string;
  port: number;
  host: string;
  targetPort: number;
  autoStart: boolean;
};

export const tunnelKinds = [
  {
    id: 'local',
    get name() {
      return tr('tunnels.tunnelConfig.localForwarding');
    },
    code: 'Local · -L',
    get description() {
      return tr('tunnels.tunnelConfig.connectToAServiceOn');
    },
  },
  {
    id: 'remote',
    get name() {
      return tr('tunnels.tunnelConfig.remoteForwarding');
    },
    code: 'Remote · -R',
    get description() {
      return tr('tunnels.tunnelConfig.connectToAServiceOnMy');
    },
  },
  {
    id: 'dynamic',
    get name() {
      return tr('tunnels.tunnelConfig.socks5Proxy');
    },
    code: 'Dynamic · -D',
    get description() {
      return tr('tunnels.tunnelConfig.routeYourAppsConnectionThrough');
    },
  },
];

export const isActive = (s: Status) => s.status === 'running' || s.status === 'starting';
/** A running tunnel belongs to a saved one when its id is `<connection>:<config>`. */
export const belongsTo = (s: Status, c: TunnelConfig) => s.id === `${s.connectionId}:${c.id}`;

/** Use the running listener, including its allocated port. Otherwise use the target directly. */
export function tunnelRequest(config: TunnelConfig, statuses: Status[]) {
  if (config.kind !== 'local' && config.kind !== 'remote') return null;
  const listener = statuses.find((s) => s.status === 'running' && s.port > 0);
  const isRemote = config.kind === 'remote';
  const url = httpEndpoint(
    listener ? '127.0.0.1' : config.host,
    listener?.port ?? config.targetPort,
    config.targetPort === 443 ? 'https' : 'http',
  );
  return { url, profileId: (listener ? isRemote : !isRemote) ? config.profileId : null };
}
