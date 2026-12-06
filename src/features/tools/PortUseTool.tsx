import { richText, tr } from '../../lib/i18n';
import { useRef, useState, type FormEvent } from 'react';
import { call, errorText } from '../../lib/ipc';
import { CheckRows } from './CheckRows';
import {
  answerPorts,
  methodText,
  parsePortFilter,
  processText,
  unusedText,
  type Listener,
  type ListenerReport,
} from './portUse';
import { usePortCheck } from './usePortCheck';
import type { SourceControl } from '../../lib/useSource';

const OUTSIDE_SECONDS = 3;

function ListenerRows({ listeners }: { listeners: Listener[] }) {
  return (
    <table className="tool-results">
      <thead>
        <tr>
          <th>{tr('common.port')}</th>
          <th>{tr('tools.portUseTool.protocol')}</th>
          <th>{tr('tools.portUseTool.address')}</th>
          <th>{tr('tools.portUseTool.processes')}</th>
        </tr>
      </thead>
      <tbody>
        {listeners.map((listener) => (
          <tr key={`${listener.protocol}:${listener.address}:${listener.port}`}>
            <td>{listener.port}</td>
            <td>{listener.protocol.toUpperCase()}</td>
            <td>{listener.address}</td>
            <td className={listener.process.kind === 'known' ? undefined : 'tool-note'}>
              {processText(listener.process)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function PortUseTool({ control }: { control: SourceControl }) {
  const { source, link, mode } = control;
  const [text, setText] = useState('');
  const [report, setReport] = useState<ListenerReport | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [outside, setOutside] = useState<string | null>(null);
  const run = useRef(0);
  const check = usePortCheck();
  const filter = parsePortFilter(text);
  const asking = filter.ports.length > 0;
  const linkEnded = link.status === 'closed' || link.status === 'error';
  const canAskOutside = mode === 'remote' && !!link.profile && asking;
  const ready = !!source || (linkEnded && canAskOutside);

  /** SSH could not list the ports. The ports asked about can still be tried from this PC. */
  async function fromOutside(reason: string) {
    if (!canAskOutside || !link.profile) {
      setError(mode === 'remote' ? tr('tools.portUseTool.theFullListForIs', { reason }) : reason);
      return;
    }
    setOutside(link.profile.host);
    setError('');
    await check.start({
      source: { kind: 'local' },
      targets: link.profile.host,
      ports: text,
      timeoutSeconds: OUTSIDE_SECONDS,
      confirmed: true,
    });
  }

  async function read() {
    const current = ++run.current;
    setBusy(true);
    setError('');
    setReport(null);
    setOutside(null);
    check.reset();
    try {
      if (source) {
        const answer = await call<ListenerReport>('net_listeners', { source });
        if (run.current === current) setReport(answer);
      } else {
        await fromOutside(tr('tools.portUseTool.failedToConnectViaSsh'));
      }
    } catch (e) {
      if (run.current !== current) return;
      if (source) await fromOutside(errorText(e)).catch((nested) => setError(errorText(nested)));
      else setError(errorText(e));
    } finally {
      if (run.current === current) setBusy(false);
    }
  }

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (filter.error) setError(filter.error);
    else void read();
  };
  const denied = report?.listeners.some((listener) => listener.process.kind === 'denied');
  const answer = report && asking ? answerPorts(report.listeners, filter.ports) : null;
  return (
    <>
      <form className="tool-form" onSubmit={submit}>
        <label>
          {tr('tools.portUseTool.portLeaveBlankForAll')}
          <input
            value={text}
            placeholder="22,80,8000-8100"
            spellCheck={false}
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        <button className="primary" type="submit" disabled={!ready || busy || check.state.running}>
          {busy ? tr('tools.portUseTool.reading') : tr('tools.portUseTool.ok')}
        </button>
      </form>
      {!ready && <p className="tool-pending">{tr('tools.portUseTool.selectASourceSessionAnd')}</p>}
      {error && (
        <p className="tool-error" role="alert">
          {error}
        </p>
      )}
      {report && !filter.error && (
        <div className="tool-summary">
          <span>
            {richText('tools.portUseTool.howToUse', {
              value1: answer
                ? tr('tools.portUseTool.inUseNotInUse', {
                    size: new Set(answer.used.map((l) => l.port)).size,
                    value2: answer.unused.length,
                  })
                : tr('tools.portUseTool.value', { value1: report.listeners.length }),
              value2: ' · ',
              value3: methodText[report.method],
            })}
          </span>
        </div>
      )}
      {report && denied && (
        <p className="tool-notice">{tr('tools.portUseTool.permissionDeniedCannotReadProcess')}</p>
      )}
      {report && !filter.error && (
        <>
          {(!answer || answer.used.length > 0) && (
            <ListenerRows listeners={answer ? answer.used : report.listeners} />
          )}
          {answer && answer.unused.length > 0 && (
            <p className="tool-unused">
              {richText('tools.portUseTool.notInUse', { value1: unusedText(answer.unused) })}
            </p>
          )}
        </>
      )}
      {outside && (
        <section className="tool-outside" aria-label={tr('tools.portUseTool.confirmedExternally')}>
          <h3>{tr('tools.portUseTool.confirmedExternally')}</h3>
          <p className="tool-note">
            {richText('tools.portUseTool.couldNotReadTheList', { outside })}
          </p>
          {check.state.rows.length > 0 && <CheckRows rows={check.state.rows} />}
        </section>
      )}
    </>
  );
}
