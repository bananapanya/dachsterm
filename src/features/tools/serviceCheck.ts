import { onLocaleChange, tr } from '../../lib/i18n';
import { httpEndpoint } from '../../lib/httpEndpoint';
import { outcomeLabel, type Outcome } from './portCheck';

/** One service check's answer. The backend decides what it means; this only words it. */
export type ServiceFormat = 'auto' | 'http' | 'https' | 'tls' | 'banner';
export type Service = 'http' | 'https' | 'tls' | 'banner' | 'none';
export type Resolve =
  | { kind: 'literal' }
  | { kind: 'measured'; addresses: string[]; ms: number }
  | { kind: 'onServer'; addresses: string[] }
  | { kind: 'unresolved' };
export type Trust =
  | 'trusted'
  | 'selfSigned'
  | 'unknownIssuer'
  | 'expired'
  | 'notYetValid'
  | 'nameMismatch'
  | 'invalid'
  | 'noRoots';
export type TlsFailure = 'notTls' | 'unsupported' | 'refused' | 'closed' | 'timedOut' | 'failed';
export type CertificateInfo = {
  subject: string | null;
  issuer: string | null;
  notBefore: string;
  notAfter: string;
  names: string[];
  moreNames: number;
  selfSigned: boolean;
};
export type TlsStep = {
  version: string | null;
  trust: Trust | null;
  certificate: CertificateInfo | null;
  failure: TlsFailure | null;
};
export type HttpReply = {
  version: string;
  status: number;
  reason: string;
  server: string | null;
  location: string | null;
};
export type ServiceReport = {
  host: string;
  port: number;
  path: string;
  outcome: Outcome;
  detail: string | null;
  service: Service;
  elapsedMs: number | null;
  resolve: Resolve;
  connectMs: number | null;
  tls: TlsStep | null;
  http: HttpReply | null;
  banner: string[];
  attempts: number;
};

export const formatChoices: { id: ServiceFormat; label: string }[] = [
  {
    id: 'auto',
    get label() {
      return tr('tools.serviceCheck.auto');
    },
  },
  { id: 'http', label: 'HTTP' },
  { id: 'https', label: 'HTTPS' },
  { id: 'tls', label: 'TLS' },
  {
    id: 'banner',
    get label() {
      return tr('tools.serviceCheck.tcpBanner');
    },
  },
];

const trustLabel: Record<Trust, string> = {
  get trusted() {
    return tr('tools.serviceCheck.trustOk');
  },
  get selfSigned() {
    return tr('tools.serviceCheck.selfSignedNotTrusted');
  },
  get unknownIssuer() {
    return tr('tools.serviceCheck.cannotTrustTheIssuer');
  },
  get expired() {
    return tr('tools.serviceCheck.expired');
  },
  get notYetValid() {
    return tr('tools.serviceCheck.validBeforeExpiration');
  },
  get nameMismatch() {
    return tr('tools.serviceCheck.nameDoesNotMatchCertificate');
  },
  get invalid() {
    return tr('tools.serviceCheck.verificationFailed');
  },
  get noRoots() {
    return tr('tools.serviceCheck.unableToReadTheCertificate');
  },
};

const tlsFailureLabel: Record<TlsFailure, string> = {
  get notTls() {
    return tr('tools.serviceCheck.serverDidNotRespondWith');
  },
  get unsupported() {
    return tr('tools.serviceCheck.theServerDoesNotSupport');
  },
  get refused() {
    return tr('tools.serviceCheck.theServerRejectedTheTls');
  },
  get closed() {
    return tr('tools.serviceCheck.theServerClosedTheConnection');
  },
  get timedOut() {
    return tr('tools.serviceCheck.tlsResponseTimeout');
  },
  get failed() {
    return tr('tools.serviceCheck.failedToEstablishTlsConnection');
  },
};

function buildNotIdentified() {
  return tr('tools.serviceCheck.connectionEstablishedButCouldNot');
}
let NOT_IDENTIFIED = buildNotIdentified();
onLocaleChange(() => {
  NOT_IDENTIFIED = buildNotIdentified();
});

const serviceName = (report: ServiceReport): string => {
  const status = report.http ? ` ${report.http.status}` : '';
  switch (report.service) {
    case 'http':
      return `HTTP${status}`;
    case 'https':
      return `HTTPS${status}`;
    case 'tls':
      return 'TLS';
    case 'banner':
      return tr('tools.serviceCheck.banner');
    case 'none':
      return tr('tools.serviceCheck.serviceCheckFailed');
  }
};

/** One line, such as `연결됨 · HTTPS 200 · 42ms`. */
export function serviceSummary(report: ServiceReport): string {
  if (report.outcome !== 'open')
    return [outcomeLabel[report.outcome], report.detail].filter(Boolean).join(' · ');
  const elapsed = report.elapsedMs === null ? '' : `${report.elapsedMs}ms`;
  return [tr('tools.serviceCheck.connected'), serviceName(report), elapsed]
    .filter(Boolean)
    .join(' · ');
}

const resolveText = (resolve: Resolve): string | null => {
  switch (resolve.kind) {
    case 'measured':
      return `${resolve.addresses.join(', ')} · ${resolve.ms}ms`;
    case 'onServer':
      return resolve.addresses.length
        ? tr('tools.serviceCheck.serverInterpretationTimingUnavailable', {
            value1: resolve.addresses.join(', '),
          })
        : tr('tools.serviceCheck.serverInterpretationTimingUnavailable2');
    default:
      return null;
  }
};

const certificateNames = (info: CertificateInfo) =>
  [
    info.names.join(', '),
    info.moreNames ? tr('tools.serviceCheck.external', { moreNames: info.moreNames }) : '',
  ]
    .filter(Boolean)
    .join(' ');

function tlsText(tls: TlsStep): string {
  const parts = [
    tls.version,
    tls.certificate &&
      tr('tools.serviceCheck.certificateExpired', { notAfter: tls.certificate.notAfter }),
    tls.trust && trustLabel[tls.trust],
    tls.failure && tlsFailureLabel[tls.failure],
  ];
  return parts.filter(Boolean).join(' · ');
}

function replyText(reply: HttpReply): string {
  return [
    `HTTP/${reply.version} ${reply.status}${reply.reason ? ` ${reply.reason}` : ''}`,
    reply.server && `Server: ${reply.server}`,
    reply.location && `Location: ${reply.location}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The expanded rows, in the order the check went through them. */
export function serviceSteps(report: ServiceReport): [string, string][] {
  const rows: [string, string][] = [];
  const resolved = resolveText(report.resolve);
  if (resolved) rows.push([tr('tools.serviceCheck.nameInterpretation'), resolved]);
  rows.push([
    tr('tools.serviceCheck.tcpConnections'),
    report.outcome === 'open'
      ? tr('tools.serviceCheck.success', {
          value1: report.connectMs === null ? '' : ` · ${report.connectMs}ms`,
        })
      : outcomeLabel[report.outcome],
  ]);
  if (report.tls) {
    rows.push(['TLS', tlsText(report.tls)]);
    const info = report.tls.certificate;
    if (info) {
      if (info.subject) rows.push([tr('tools.serviceCheck.certificateSubject'), info.subject]);
      if (info.issuer) rows.push([tr('tools.serviceCheck.issuer'), info.issuer]);
      const names = certificateNames(info);
      if (names) rows.push([tr('tools.serviceCheck.certificateName'), names]);
    }
  }
  if (report.http) rows.push([tr('tools.serviceCheck.response'), replyText(report.http)]);
  if (report.banner.length)
    rows.push([tr('tools.serviceCheck.contentSentByTheServer'), report.banner.join('\n')]);
  if (report.outcome === 'open' && report.service === 'none')
    rows.push([tr('tools.serviceCheck.determine'), NOT_IDENTIFIED]);
  return rows;
}

/** What a port check's row becomes as a target, with an IPv6 address in brackets. */
export const hostPort = (host: string, port: number) =>
  `${host.includes(':') ? `[${host}]` : host}:${port}`;

/** A result's observed scheme, destination and actual checked path, including its query. */
export function serviceRequestUrl(report: ServiceReport): string | null {
  if (report.service !== 'http' && report.service !== 'https') return null;
  const root = httpEndpoint(report.host, report.port, report.service);
  return root && root.slice(0, -1) + report.path;
}
