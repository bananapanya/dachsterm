import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import {
  tr,
  useTranslation,
  useLocale,
  setLocale,
  languages,
  locales,
  isLocale,
  type MessageKey,
} from '../lib/i18n';
import resting from '../assets/brand/dachs-resting.webp';
import { Dialog } from '../components/Dialog';
import { Icon, type IconName } from '../components/Icon';
import { AgentHookMachines } from '../features/agentMonitor/AgentHookMachines';
import { AgentPresetSettings } from '../features/agents/AgentPresetSettings';
import { LocalAgentSettings } from '../features/agents/LocalAgentSettings';
import { claudeChatModels } from '../features/agents/agentOptions';
import { ChatDefaultsSettings } from '../features/chat/ChatDefaultsSettings';
import { MaintenancePanel } from '../features/settings/MaintenancePanel';
import { SessionManager } from '../features/sessions/SessionManager';
import { SessionTransfer } from '../features/sessions/SessionTransfer';
import { VaultPanel, vaultSummary } from '../features/sessions/VaultDialog';
import type { TerminalSession } from '../features/terminal/session';
import { TerminalSettingsPanel } from '../features/terminal/TerminalSettings';
import { SponsorSettings } from '../features/updates/SponsorSettings';
import { UpdateSettings } from '../features/updates/UpdateSettings';
import type { Snapshot } from '../lib/ipc';
import {
  onSettingsRequest,
  type SettingsRequest,
  type SettingsSection,
} from '../lib/settingsRequest';
import { ThemePicker } from '../themes/ThemePicker';
import { AboutSettings } from './AboutSettings';
import { GitSettingsSection } from './GitSettingsSection';
import { LastWorkStartSettings } from './LastWorkStartSettings';
import { useNarrowViewport } from './useNarrowViewport';
import './settingsDialog.css';
import { saveSetting } from '../lib/saveSetting';

type Entry = { id: SettingsSection; label: MessageKey | 'Git'; icon: IconName; summary: string };
const entries: Entry[] = [
  {
    id: 'appearance',
    label: 'settings.appearance',
    icon: 'palette',
    get summary() {
      return tr('app.settingsDialog.appliesToTheCurrentWindow');
    },
  },
  {
    id: 'terminal',
    label: 'settings.terminal',
    icon: 'terminal',
    get summary() {
      return tr('app.settingsDialog.appliesInstantlyToAllTerminals');
    },
  },
  {
    id: 'general',
    label: 'settings.general',
    icon: 'settings',
    get summary() {
      return tr('app.lastWork.generalSummary');
    },
  },
  { id: 'language', label: 'settings.language', icon: 'settings', summary: '' },
  {
    id: 'git',
    label: 'Git',
    icon: 'branch',
    get summary() {
      return tr('app.settingsDialog.setsGitLocationsOnThis');
    },
  },
  {
    id: 'agents',
    label: 'settings.agents',
    icon: 'snippet',
    get summary() {
      return tr('app.settingsDialog.configuresTheStartCommandFor');
    },
  },
  { id: 'vault', label: 'settings.vault', icon: 'lock', summary: vaultSummary },
  {
    id: 'sessions',
    label: 'settings.sessions',
    icon: 'server',
    get summary() {
      return tr('app.settingsDialog.changeTheSameItemAcross');
    },
  },
  {
    id: 'transfer',
    label: 'settings.transfer',
    icon: 'download',
    get summary() {
      return tr('app.settingsDialog.exportSessionToAFile');
    },
  },
  {
    id: 'recovery',
    label: 'settings.recovery',
    icon: 'archive',
    get summary() {
      return tr('app.settingsDialog.restoreDeletedSessionsFromA');
    },
  },
  {
    id: 'update',
    label: 'settings.update',
    icon: 'download',
    get summary() {
      return tr('app.settingsDialog.checkForAndInstallUpdates');
    },
  },
  {
    id: 'about',
    label: 'settings.about',
    icon: 'info',
    get summary() {
      return tr('app.settingsDialog.productInformationAndContact');
    },
  },
];

/** The categories in the order the window lists them, for the palette, labelled in the current language. */
export const settingsSections: readonly { id: SettingsSection; readonly label: string }[] =
  entries.map(({ id, label }) => ({
    id,
    get label() {
      return label === 'Git' ? label : tr(label);
    },
  }));

const storageKey = 'dachsterm.settings.section';
function readSection(): SettingsSection {
  try {
    const saved = localStorage.getItem(storageKey);
    return entries.find((e) => e.id === saved)?.id ?? 'appearance';
  } catch {
    // Storage can be blocked; settings then open on the first section.
    return 'appearance';
  }
}
function writeSection(section: SettingsSection) {
  saveSetting(storageKey, section);
}

/**
 * App settings in one window: categories at the left, the chosen one at the right. Nothing in
 * here opens another dialog; each category edits in place and saves as it changes.
 */
function SettingsWindow({
  snapshot,
  session,
  request,
  changed,
  close,
}: {
  snapshot: Snapshot;
  session: TerminalSession | undefined;
  request: SettingsRequest | null;
  /** Saved sessions changed (batch edit, import or restore). */
  changed: () => void;
  close: () => void;
}) {
  const t = useTranslation();
  const locale = useLocale();
  const label = (entry: Entry) => (entry.label === 'Git' ? entry.label : t(entry.label));
  const [section, setSection] = useState<SettingsSection>(() => request?.section ?? readSection());
  const narrow = useNarrowViewport();
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (panel.current) panel.current.scrollTop = 0;
  }, [section]);
  const choose = (next: SettingsSection) => {
    setSection(next);
    writeSection(next);
  };
  const entry = entries.find((e) => e.id === section)!;
  const content: Record<SettingsSection, ReactNode> = {
    appearance: <ThemePicker />,
    general: <LastWorkStartSettings />,
    language: (
      <label>
        {t('settings.language')}
        <select
          value={locale}
          onChange={(event) => {
            const next = event.target.value;
            if (isLocale(next)) setLocale(next);
          }}
        >
          {locales.map((id) => (
            <option key={id} value={id} lang={id}>
              {languages[id].name}
            </option>
          ))}
        </select>
      </label>
    ),
    terminal: (
      <TerminalSettingsPanel openGit={() => choose('git')} agentHooks={<AgentHookMachines />} />
    ),
    git: <GitSettingsSection session={session} repo={request?.repo} />,
    agents: (
      <>
        <ChatDefaultsSettings claudeModels={claudeChatModels} />
        <AgentPresetSettings />
        <LocalAgentSettings />
        <p className="field-help">
          {tr('app.settingsDialog.httpsGitCredentialsAreManaged')}{' '}
          <button type="button" className="link-button" onClick={() => choose('git')}>
            {tr('app.settingsDialog.settingsGit')}
          </button>
          {tr('app.settingsDialog.managedHere')}
        </p>
      </>
    ),
    vault: <VaultPanel />,
    sessions: <SessionManager snapshot={snapshot} changed={changed} />,
    transfer: (
      <SessionTransfer
        changed={changed}
        profiles={snapshot.profiles}
        importFrom={request?.importFrom}
      />
    ),
    recovery: <MaintenancePanel restored={changed} />,
    update: (
      <>
        <UpdateSettings />
        <SponsorSettings />
      </>
    ),
    about: <AboutSettings />,
  };
  return (
    <Dialog title={t('settings.title')} size="large" className="settings-window" close={close}>
      <nav
        className="settings-nav"
        role="tablist"
        aria-label={t('settings.categories')}
        aria-orientation={narrow ? 'horizontal' : 'vertical'}
        onKeyDown={(e) => {
          const step = narrow
            ? { ArrowRight: 1, ArrowLeft: -1 }[e.key]
            : { ArrowDown: 1, ArrowUp: -1 }[e.key];
          const at = entries.findIndex((x) => x.id === section);
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? entries.length - 1
                : step
                  ? (at + step + entries.length) % entries.length
                  : -1;
          if (next < 0) return;
          e.preventDefault();
          choose(entries[next].id);
          document.getElementById(`settings-tab-${entries[next].id}`)?.focus();
        }}
      >
        {entries.map((e) => (
          <button
            key={e.id}
            id={`settings-tab-${e.id}`}
            role="tab"
            aria-selected={section === e.id}
            aria-controls="settings-panel"
            tabIndex={section === e.id ? 0 : -1}
            onClick={() => choose(e.id)}
          >
            <Icon name={e.icon} size={15} />
            {label(e)}
          </button>
        ))}
      </nav>
      <section
        ref={panel}
        id="settings-panel"
        className="settings-panel"
        role="tabpanel"
        aria-labelledby={`settings-tab-${section}`}
      >
        <header className="settings-panel-heading">
          <h3>
            {label(entry)}
            {section === 'update' && (
              <img className="settings-resting-dachs" src={resting} alt="" draggable={false} />
            )}
          </h3>
          <p>{section === 'language' ? t('settings.languageHelp') : entry.summary}</p>
        </header>
        <div key={section}>{content[section]}</div>
      </section>
    </Dialog>
  );
}

/** Always mounted in the main window, so a link anywhere in the app can open a category. */
export function SettingsDialog({
  open,
  setOpen,
  snapshot,
  session,
  changed,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  snapshot: Snapshot;
  /** The selected tab, whose SSH server can be a Git settings target. */
  session: TerminalSession | undefined;
  changed: () => void;
}) {
  const [request, setRequest] = useState<SettingsRequest | null>(null);
  useEffect(
    () =>
      onSettingsRequest((next) => {
        setRequest(next);
        setOpen(true);
      }),
    [setOpen],
  );
  if (!open) return null;
  return (
    <SettingsWindow
      snapshot={snapshot}
      session={session}
      request={request}
      changed={changed}
      close={() => {
        setOpen(false);
        setRequest(null);
      }}
    />
  );
}
