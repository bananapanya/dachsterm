import { richText, tr } from '../../lib/i18n';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { ContextMenu, type MenuItem, type MenuRequest } from '../../components/ContextMenu';
import { Dialog, defaultChoice } from '../../components/Dialog';
import type { HandoffOf } from '../../lib/handoff';
import { errorText } from '../../lib/ipc';
import { CheckRows } from './CheckRows';
import { checkSummary, rowText, type CheckRow, type CheckStart } from './portCheck';
import { RowTrace } from './RouteTraceSection';
import { forwardBlockHint, rowOffers } from './rowOffers';
import { hostPort } from './serviceCheck';
import type { Source } from '../../lib/sourceLink';
import { usePortCheck } from './usePortCheck';

type Confirmation = Extract<CheckStart, { state: 'needsConfirmation' }>;

/** A long list opens on the open ports, which is what such a check is for. */
const MANY_RESULTS = 16;

export function PortOpenTool({
  source,
  sourceName,
  viewService,
  forward,
  received,
}: {
  source: Source | null;
  sourceName: string;
  viewService?: (target: string) => void;
  /** Opens a port on this PC over a terminal tab of the source session, where that can be done. */
  forward?: { terminal: () => boolean; open: (host: string, port: number) => void };
  /** A host sent here to be checked. It fills the form and nothing runs. */
  received: HandoffOf<'portOpenCheck'> | null;
}) {
  const [targets, setTargets] = useState('');
  const [ports, setPorts] = useState('');
  const [seconds, setSeconds] = useState('3');
  const [error, setError] = useState('');
  const [confirmation, setConfirmation] = useState<Confirmation | null>(null);
  const [showAll, setShowAll] = useState(false);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  /** Where the list on screen was checked from, and under what name. */
  const [checked, setChecked] = useState<{ source: Source; name: string } | null>(null);
  const [trace, setTrace] = useState<{ host: string; port: number } | null>(null);
  const portsInput = useRef<HTMLInputElement>(null);
  const check = usePortCheck();
  const { state } = check;

  const consumed = useRef<HandoffOf<'portOpenCheck'> | null>(null);
  const receive = useEffectEvent((next: HandoffOf<'portOpenCheck'>) => {
    consumed.current = next;
    setTargets(next.host);
    // The ports are what is still missing, and Enter there starts the check.
    portsInput.current?.focus();
  });
  useEffect(() => {
    if (received && consumed.current !== received) receive(received);
  }, [received]);

  async function run(confirmed: boolean) {
    if (!source) return;
    const timeoutSeconds = Number(seconds);
    if (!Number.isInteger(timeoutSeconds) || timeoutSeconds < 1 || timeoutSeconds > 30) {
      setError(tr('tools.portOpenTool.timeoutIsBetween1And'));
      return;
    }
    setError('');
    setConfirmation(null);
    try {
      const answer = await check.start({ source, targets, ports, timeoutSeconds, confirmed });
      if (answer.state === 'needsConfirmation') {
        setConfirmation(answer);
        return;
      }
      setShowAll(false);
      setChecked({ source, name: sourceName });
      setTrace(null);
    } catch (e) {
      setError(errorText(e));
    }
  }

  async function recheck(row: CheckRow) {
    if (!source) return;
    setError('');
    try {
      await check.start({
        source,
        targets: row.host,
        ports: String(row.port),
        timeoutSeconds: Number(seconds) || 3,
        confirmed: true,
        keep: true,
      });
    } catch (e) {
      setError(errorText(e));
    }
  }

  const openMenu = (row: CheckRow, at: MenuRequest['at']) => {
    const offers = rowOffers(row, checked?.source ?? null, source, forward?.terminal() ?? false);
    const items: MenuItem[] = [
      {
        label: tr('common.copy'),
        // Refused only without clipboard permission, and there is nothing to do about that here.
        run: () => void navigator.clipboard.writeText(rowText(row, sourceName)).catch(() => {}),
      },
      {
        label: tr('tools.portOpenTool.retryCheck'),
        run: () => void recheck(row),
        disabled: state.running || !source,
      },
    ];
    if (viewService)
      items.push({
        label: tr('tools.portOpenTool.viewViaServiceConnection'),
        run: () => viewService(hostPort(row.host, row.port)),
      });
    if (offers.trace)
      items.push({
        label: tr('tools.portOpenTool.viewTrace'),
        run: () => setTrace({ host: row.host, port: row.port }),
      });
    if (forward && offers.forward)
      items.push({
        label: tr('tools.portOpenTool.forwardToPc'),
        disabled: offers.forward !== 'ready',
        hint: offers.forward === 'ready' ? undefined : tr(forwardBlockHint[offers.forward]),
        run: () => forward.open(row.host, row.port),
      });
    setMenu({ at, items });
  };

  const many = state.rows.length > MANY_RESULTS || state.total > MANY_RESULTS;
  const shown = many && !showAll ? state.rows.filter((row) => row.outcome === 'open') : state.rows;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (state.running) check.stop();
    else void run(false);
  };
  const summary = checkSummary(state);
  return (
    <>
      <form className="tool-form" noValidate onSubmit={submit}>
        <label>
          {tr('tools.portOpenTool.target')}
          <input
            value={targets}
            placeholder="10.0.0.5, db.example, 10.0.0.0/24"
            spellCheck={false}
            onChange={(event) => setTargets(event.target.value)}
          />
        </label>
        <label>
          {tr('common.port')}
          <input
            ref={portsInput}
            value={ports}
            placeholder="22,80,8000-8100"
            spellCheck={false}
            onChange={(event) => setPorts(event.target.value)}
          />
        </label>
        <label className="tool-seconds">
          {tr('tools.portOpenTool.timeoutSeconds')}
          <input
            type="number"
            min={1}
            max={30}
            value={seconds}
            onChange={(event) => setSeconds(event.target.value)}
          />
        </label>
        <button
          className={state.running ? undefined : 'primary'}
          type="submit"
          disabled={!state.running && !source}
        >
          {state.running ? tr('common.cancel') : tr('tools.portOpenTool.check')}
        </button>
      </form>
      {!source && (
        <p className="tool-pending">{tr('tools.portOpenTool.selectASourceSessionAnd')}</p>
      )}
      {error && (
        <p className="tool-error" role="alert">
          {error}
        </p>
      )}
      {state.notice && <p className="tool-notice">{state.notice}</p>}
      {(summary || state.ended || state.cancelled) && (
        <div className="tool-summary" aria-live="polite">
          <span>
            {[summary, state.cancelled && tr('tools.portOpenTool.cancelled'), state.ended]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {many && !state.running && (
            <label>
              <input
                type="checkbox"
                checked={showAll}
                onChange={(event) => setShowAll(event.target.checked)}
              />
              {tr('tools.portOpenTool.viewAllResults')}
            </label>
          )}
        </div>
      )}
      {trace && checked && (
        <RowTrace
          key={hostPort(trace.host, trace.port)}
          about={`${checked.name} → ${hostPort(trace.host, trace.port)}`}
          checkedFrom={checked.source}
          source={source}
          host={trace.host}
          port={trace.port}
          close={() => setTrace(null)}
        />
      )}
      {shown.length > 0 && <CheckRows rows={shown} menu={openMenu} />}
      {menu && (
        <ContextMenu
          at={menu.at}
          items={menu.items}
          label={tr('tools.portOpenTool.result')}
          close={() => setMenu(null)}
        />
      )}
      {confirmation && (
        <Dialog
          title={tr('tools.portOpenTool.checkMultipleTargets')}
          size="small"
          close={() => setConfirmation(null)}
        >
          <p>
            {richText('tools.portOpenTool.hostsPortsAttemptingConnectionsIn', {
              hosts: confirmation.hosts,
              ports: confirmation.ports,
              value3: (
                <strong>
                  {richText('tools.portOpenTool.times', { attempts: confirmation.attempts })}
                </strong>
              ),
            })}
          </p>
          <p>{tr('tools.portOpenTool.useOnlyOnAuthorizedNetworks')}</p>
          <div className="form-actions">
            <button type="button" onClick={() => setConfirmation(null)}>
              {tr('common.cancel')}
            </button>
            <button
              type="button"
              className="primary"
              ref={defaultChoice}
              onClick={() => void run(true)}
            >
              {richText('tools.portOpenTool.checks', { attempts: confirmation.attempts })}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
