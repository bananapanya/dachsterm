import { richText, tr } from '../../lib/i18n';
import type { Profile } from '../../lib/ipc';
import type { CommandPlan } from './proxyApproval';

/** The commands imported sessions would run on this PC, each off until ticked (CG.2). */
export function ProxyCommandApproval({
  plan,
  selected,
  toggle,
  missing,
}: {
  plan: CommandPlan;
  selected: string[];
  toggle: (id: string, on: boolean) => void;
  missing: Profile[];
}) {
  return (
    <fieldset className="proxy-command-approval">
      <legend>{tr('sessions.proxyCommandApproval.commandApprovalOnConnection')}</legend>
      <p>{tr('sessions.proxyCommandApproval.theFollowingSessionsExecuteA')}</p>
      {plan.sessions.map((s) => (
        <label className="checkbox" key={s.id}>
          <input
            type="checkbox"
            aria-label={tr('sessions.proxyCommandApproval.commandApproval', { name: s.name })}
            checked={selected.includes(s.id)}
            onChange={(e) => toggle(s.id, e.target.checked)}
          />
          <span>
            {s.name}
            <code>{s.command}</code>
          </span>
        </label>
      ))}
      {missing.length > 0 && (
        <p role="alert">
          {richText('sessions.proxyCommandApproval.theJumpHostOfThe', {
            value1: missing.map((p) => p.name).join(', '),
          })}
        </p>
      )}
    </fieldset>
  );
}
