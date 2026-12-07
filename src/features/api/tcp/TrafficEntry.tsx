import { Icon } from '../../../components/Icon';
import { useTranslation } from '../../../lib/i18n';
import { shown, type Entry, type Mode } from './model';
function Fields({ fields }: { fields: Record<string, unknown> }) {
  return (
    <table className="tcp-fields">
      <tbody>
        {Object.entries(fields).map(([name, value]) => (
          <tr key={name}>
            <th scope="row">{name}</th>
            <td>
              {Array.isArray(value)
                ? value.map((row, i) => <Fields key={i} fields={row} />)
                : String(value)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
export function TrafficEntry({
  entry: e,
  view,
  onError,
}: {
  entry: Entry;
  view: Mode;
  onError(message: string): void;
}) {
  const t = useTranslation();
  const time = new Date(e.timeMs);
  const checks = (e.checks ?? []).filter((r) => r.kind !== 'extraction');
  const passed = checks.filter((r) => r.passed).length;
  return (
    <li className="tcp-traffic-entry">
      <header>
        <strong
          className="tcp-direction"
          data-outgoing={e.outgoing}
          title={t(e.outgoing ? 'api.tcp.tx' : 'api.tcp.rx')}
        >
          {e.outgoing ? 'TX' : 'RX'}
        </strong>
        <time dateTime={time.toISOString()}>
          {time.toLocaleTimeString() + '.' + String(time.getMilliseconds()).padStart(3, '0')}
        </time>
        <small>
          {e.size} B · #{e.seq}
          {e.replyTo ? ' ↩ ' + e.replyTo : ''}
        </small>
        {!e.masked && (
          <button
            type="button"
            aria-label={t('api.tcp.copyFrame', { seq: e.seq })}
            title={t('common.copy')}
            onClick={() =>
              void navigator.clipboard
                .writeText(shown(e, view))
                .catch(() => onError(t('api.tcp.copyFailed')))
            }
          >
            <Icon name="copy" size={14} />
          </button>
        )}
      </header>
      {view === 'layout' && e.fields && !e.masked ? (
        <Fields fields={e.fields} />
      ) : (
        <code>{shown(e, view)}</code>
      )}
      {checks.length > 0 && (
        <small>{t('api.check.result.counts', { passed, failed: checks.length - passed })}</small>
      )}
      {e.checks
        ?.filter((r) => r.kind === 'extraction')
        .map((r, i) => (
          <small key={i} title={t(r.passed ? 'api.check.pass' : 'api.check.fail')}>
            {' '}
            {r.passed ? '✓' : '×'} {r.label}
          </small>
        ))}
    </li>
  );
}
