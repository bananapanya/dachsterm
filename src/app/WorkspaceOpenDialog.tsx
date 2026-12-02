import { useState } from 'react';
import { defaultChoice, Dialog } from '../components/Dialog';
import { useTranslation } from '../lib/i18n';
import { composingEnter } from './WorkspaceSaveDialog';
import { skippedLines, type PlannedTab, type RestorePlan } from './workspaceRestore';
import { tunnelRoute } from './workspaceSnapshot';
import './namedWorkspaces.css';

/** What the user chose to start along with the tabs. */
export type OpenChoice = { chats: boolean; tunnels: string[] };

const line = (tab: PlannedTab) => `${tab.label}${tab.folder ? ` · ${tab.folder}` : ''}`;

/**
 * Asks before a workspace opens: the tabs it opens, what it leaves out and why, the open tabs it
 * keeps, and the chats and tunnels to start. Chats start unchecked, since a chat runs its agent
 * program; saved tunnels start checked, and only once their tab connects.
 */
export function WorkspaceOpenDialog({
  name,
  plan,
  problem,
  existing,
  open,
  close,
}: {
  name: string;
  plan: RestorePlan | null;
  /** Why the workspace cannot be read, shown instead of a plan. */
  problem?: string;
  /** Tabs open now, which stay. */
  existing: number;
  open: (choice: OpenChoice) => void;
  close: () => void;
}) {
  const t = useTranslation();
  const [chats, setChats] = useState(false);
  const [tunnels, setTunnels] = useState(() => new Set(plan?.tunnels.map((t) => t.id)));
  if (!plan)
    return (
      <Dialog title={t('app.workspaceOpenDialog.title', { name })} size="small" close={close}>
        <p role="alert">{problem}</p>
        <div className="form-actions">
          <button ref={defaultChoice} onClick={close}>
            {t('common.close')}
          </button>
        </div>
      </Dialog>
    );
  const terminals = plan.tabs.filter((t) => t.kind !== 'chat');
  const chatTabs = plan.tabs.filter((t) => t.kind === 'chat');
  const nothing = !terminals.length && !(chats && chatTabs.length);
  return (
    <Dialog
      title={t('app.workspaceOpenDialog.title', { name })}
      size="medium"
      close={close}
      className="named-workspace"
    >
      <form
        onKeyDown={composingEnter}
        onSubmit={(e) => {
          e.preventDefault();
          if (nothing) return;
          close();
          open({ chats, tunnels: [...tunnels] });
        }}
      >
        <section aria-label={t('app.workspaceOpenDialog.tabsToOpen')}>
          <h3>{t('app.workspaceOpenDialog.tabsToOpenCount', { count: terminals.length })}</h3>
          <ul className="named-workspace-list">
            {terminals.map((tab, i) => (
              <li key={i}>{line(tab)}</li>
            ))}
          </ul>
        </section>
        {skippedLines(plan.skipped).map((text) => (
          <p className="field-help" key={text}>
            {text}
          </p>
        ))}
        {existing > 0 && (
          <p className="field-help">{t('app.workspaceOpenDialog.existing', { count: existing })}</p>
        )}
        {chatTabs.length > 0 && (
          <label className="checkbox">
            <input type="checkbox" checked={chats} onChange={(e) => setChats(e.target.checked)} />
            {t('app.workspaceOpenDialog.chats', { count: chatTabs.length })}
          </label>
        )}
        {plan.tunnels.length > 0 && (
          <fieldset>
            <legend>{t('app.workspaceOpenDialog.tunnels')}</legend>
            {plan.tunnels.map((config) => (
              <label className="checkbox" key={config.id}>
                <input
                  type="checkbox"
                  checked={tunnels.has(config.id)}
                  onChange={(e) => {
                    const next = new Set(tunnels);
                    if (e.target.checked) next.add(config.id);
                    else next.delete(config.id);
                    setTunnels(next);
                  }}
                />
                {config.name} · {tunnelRoute(config)}
              </label>
            ))}
          </fieldset>
        )}
        <p className="field-help">
          {t.parts('app.workspaceOpenDialog.note', { cd: <code>cd</code> })}
        </p>
        {nothing && <p role="alert">{t('app.workspaceOpenDialog.nothing')}</p>}
        <div className="form-actions">
          <button type="button" onClick={close}>
            {t('common.cancel')}
          </button>
          <button className="primary" ref={defaultChoice} disabled={nothing}>
            {t('common.open')}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
