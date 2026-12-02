import { richText, tr } from '../../lib/i18n';
import { KeyFileList } from '../../components/KeyFileList';
import { MAX_FORWARD_KEYS } from '../../components/keyFiles';
import { isMac } from '../../lib/platform';
import { useLocalAgent } from './useLocalAgent';

/** Whether local and WSL tabs get the app's agent, and its key files. */
export function LocalAgentSettings() {
  const { value, status, save } = useLocalAgent();
  return (
    <>
      <section
        className="dialog-section"
        aria-label={tr('agents.localAgentSettings.localTabSshKeys')}
      >
        <h3>{tr('agents.localAgentSettings.localTabSshKeys')}</h3>
        <p>
          {richText('agents.localAgentSettings.localTabUsesThisApps', {
            value1: isMac ? '' : '· WSL ',
          })}
        </p>
        {value && (
          <>
            <label className="checkbox">
              <input
                type="checkbox"
                checked={value.enabled}
                onChange={(e) => save({ ...value, enabled: e.target.checked }, tr('tree.local'))}
              />
              {tr('agents.localAgentSettings.provideLocalSshKeyFor')}
            </label>
            <KeyFileList
              keys={value.keys}
              change={(keys) => save({ ...value, keys }, tr('tree.local'))}
              placeholder={
                isMac
                  ? tr('agents.localAgentSettings.exampleSshIdEd25519')
                  : tr('agents.localAgentSettings.exampleSshIdEd255192')
              }
            />
            <small>
              {richText('agents.localAgentSettings.maximumKeysThePassphraseFor', {
                MAX_FORWARD_KEYS,
                value2: !isMac && tr('agents.localAgentSettings.inWslGitUsesWindows'),
              })}
            </small>
          </>
        )}
        {status && <p role="status">{status}</p>}
      </section>
    </>
  );
}
