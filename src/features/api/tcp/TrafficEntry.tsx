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
export function TrafficEntry({ entry: e, view }: { entry: Entry; view: Mode }) {
  const t = useTranslation();
  const time = new Date(e.timeMs);
  return (
    <li>
      <time>
        {time.toLocaleTimeString() + '.' + String(time.getMilliseconds()).padStart(3, '0')}
      </time>{' '}
      <b>{e.outgoing ? '→' : '←'}</b>{' '}
      <small>
        {e.size} B · {e.seq}
        {e.replyTo ? ' ↩ ' + e.replyTo : ''}
      </small>{' '}
      {view === 'layout' && e.fields && !e.masked ? (
        <Fields fields={e.fields} />
      ) : (
        <code>{shown(e, view)}</code>
      )}
      {e.checks?.map((r, i) => (
        <small key={i} title={t(r.passed ? 'api.check.pass' : 'api.check.fail')}>
          {' '}
          {r.passed ? '✓' : '×'} {r.label}
        </small>
      ))}
    </li>
  );
}
