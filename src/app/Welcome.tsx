import { Icon, type IconName } from '../components/Icon';
import { KeyCaps } from '../components/KeyCaps';
import { destinationParts } from '../features/sessions/model';
import { useTranslation, type MessageKey } from '../lib/i18n';
import { desktop, type Profile } from '../lib/ipc';
import greeting from '../assets/brand/dachs-greeting.webp';
import { shortcutOf, titleOf, type ActionId } from './actionCatalog';
import { recentProfiles } from './connectionSections';
import { LastWorkCard } from './LastWorkCard';
import './welcome.css';

/** The ways in to work, in the order of the shortcut list's first heading. */
const starts = [
  ['app.palette', 'search'],
  ['connection.new', 'plus'],
  ['terminal.local', 'terminal'],
  ['connection.search', 'server'],
  ['chat.open', 'chat'],
  ['api.new', 'api'],
] as const satisfies readonly (readonly [ActionId, IconName])[];

const tools = [
  ['tool.commands', 'snippet', 'welcome.tool.commands'],
  ['tool.tunnels', 'tunnel', 'welcome.tool.tunnels'],
  ['tool.agentMonitor', 'activity', 'welcome.tool.agentMonitor'],
  ['tool.editor', 'file', 'welcome.tool.editor'],
  ['tool.portOpen', 'target', 'welcome.tool.portOpen'],
  ['tool.portUse', 'grid', 'welcome.tool.portUse'],
  ['tool.service', 'cloud', 'welcome.tool.service'],
  ['tool.sshKey', 'key', 'welcome.tool.sshKey'],
] as const satisfies readonly (readonly [ActionId, IconName, MessageKey])[];

/** Keys for work that has begun, shown until there are connections to list in their place. */
const keys = [
  'view.sidebar',
  'view.files',
  'terminal.search',
  'tab.splitRight',
  'view.zoom',
  'view.fullscreen',
] as const satisfies readonly ActionId[];

const more = ['app.help', 'app.settings'] as const satisfies readonly ActionId[];

/**
 * The start screen: the ways in with their keys, the connections used last or the keys to know
 * before there are any, and the tools.
 */
export function Welcome({
  run,
  profiles,
  connect,
}: {
  /** Runs an action as its key and the palette do. */
  run: (id: ActionId) => void;
  profiles: Profile[];
  connect: (profile: Profile) => void;
}) {
  const t = useTranslation();
  const recent = recentProfiles(profiles);
  return (
    <section className="welcome">
      <div className="welcome-page">
        <header className="welcome-hero">
          <img className="welcome-dachs" src={greeting} alt="" draggable={false} />
          <div>
            <h1>{t('welcome.title')}</h1>
            <p>{t('welcome.intro')}</p>
          </div>
        </header>
        <LastWorkCard />
        <div className="welcome-columns">
          <nav className="welcome-list" aria-label={t('welcome.start')}>
            <h2>{t('welcome.start')}</h2>
            {starts.map(([id, icon]) => (
              <button key={id} onClick={() => run(id)}>
                <Icon name={icon} size={16} />
                <strong>{titleOf(id)}</strong>
                <KeyCaps keys={shortcutOf(id)} />
              </button>
            ))}
          </nav>
          {recent.length > 0 ? (
            <nav className="welcome-list welcome-recent" aria-label={t('welcome.recent')}>
              <h2>{t('welcome.recent')}</h2>
              {recent.map((p) => {
                const { address, port } = destinationParts(p);
                return (
                  <button key={p.id} onClick={() => connect(p)}>
                    <Icon name={p.workspace === 'kubernetes' ? 'kube' : 'server'} size={16} />
                    <strong>{p.name}</strong>
                    <span className="welcome-address">{address + port}</span>
                  </button>
                );
              })}
            </nav>
          ) : (
            <section className="welcome-keys">
              <h2>{t('welcome.keys')}</h2>
              <dl>
                {keys.map((id) => (
                  <div key={id}>
                    <dt>{titleOf(id)}</dt>
                    <dd>
                      <KeyCaps keys={shortcutOf(id)} />
                    </dd>
                  </div>
                ))}
              </dl>
            </section>
          )}
        </div>
        <nav className="welcome-tools" aria-label={t('app.headerTools.tools')}>
          <h2>{t('app.headerTools.tools')}</h2>
          <div>
            {tools.map(([id, icon, about]) => (
              <button key={id} onClick={() => run(id)}>
                <Icon name={icon} size={16} />
                <strong>{titleOf(id)}</strong>
                <small>{t(about)}</small>
              </button>
            ))}
          </div>
        </nav>
        <footer className="welcome-more">
          {more.map((id) => (
            <button key={id} onClick={() => run(id)}>
              {titleOf(id)}
              <KeyCaps keys={shortcutOf(id)} />
            </button>
          ))}
          {!desktop && <small>{t('welcome.desktop')}</small>}
        </footer>
      </div>
    </section>
  );
}
