import { tr } from '../../lib/i18n';
import { modKey } from '../../lib/platform';
import { SettingGroup, SettingRow } from '../../components/SettingRows';
import {
  saveChatDefaults,
  useChatDefaults,
  useKnownModels,
  useKnownStyles,
  type ChatOpenAs,
  type ChatStart,
} from './chatDefaults';
import { chatPrograms, saveLaunch, useLaunch, type ChatProgram } from './chatPlaces';
import {
  detailOptions,
  saveChatPrefs,
  styleLabel,
  useChatPrefs,
  wayOptions,
  widthOptions,
  type PrefOption,
} from './chatPrefs';
import { effortLabel, modesOf } from './chatText';
import './chat.css';

/** A model the settings offer: its name for the agent, a label, and the efforts it takes. */
export type OfferedModel = { value: string; label: string; levels: readonly string[] };

/** A setting of the conversation as a row with its choices. */
function PrefRow<T extends string>({
  label,
  options,
  value,
  set,
}: {
  label: string;
  options: PrefOption<T>[];
  value: T;
  set: (value: T) => void;
}) {
  return (
    <SettingRow label={label}>
      <select value={value} onChange={(e) => set(e.target.value as T)}>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </SettingRow>
  );
}

/**
 * Settings → Agents → Chat (AC.6, design §3): what a double-click on a session opens, the agent a
 * new chat runs, and each agent's permission mode, model and effort for new chats. Open chats
 * change theirs in the prompt box.
 */
export function ChatDefaultsSettings({
  claudeModels,
}: {
  /** `claude`'s model choices, from the agent options; `codex` lists its own in a chat. */
  claudeModels: readonly OfferedModel[];
}) {
  const saved = useChatDefaults();
  const launch = useLaunch();
  const codexModels = useKnownModels();
  const styles = useKnownStyles();
  const prefs = useChatPrefs();
  const offered: Record<ChatProgram, readonly OfferedModel[]> = {
    claude: claudeModels,
    codex: codexModels,
  };
  const change = (program: ChatProgram, patch: Partial<ChatStart>) =>
    saveChatDefaults({
      ...saved,
      start: { ...saved.start, [program]: { ...saved.start[program], ...patch } },
    });
  return (
    <>
      <SettingGroup
        title={tr('chat.chatDefaults.chat')}
        note={`${tr('chat.chatDefaults.appliesToNewChats')} ${tr('chat.chatDefaults.eachSessionCanOverride')}`}
      >
        <SettingRow label={tr('chat.chatDefaults.doubleClickASession')}>
          <select
            value={saved.openAs}
            onChange={(e) => saveChatDefaults({ ...saved, openAs: e.target.value as ChatOpenAs })}
          >
            <option value="terminal">{tr('settings.terminal')}</option>
            <option value="chat">{tr('chat.chatDefaults.chatStartScreen')}</option>
          </select>
        </SettingRow>
        <SettingRow label={tr('chat.chatDefaults.defaultAgent')}>
          <select
            value={launch.program}
            onChange={(e) => saveLaunch({ ...launch, program: e.target.value as ChatProgram })}
          >
            {chatPrograms.map((p) => (
              <option key={p} value={p}>
                {p}
              </option>
            ))}
          </select>
        </SettingRow>
      </SettingGroup>
      <SettingGroup
        title={tr('chat.chatDefaults.conversation')}
        note={tr('chat.chatDefaults.appliesToOpenChats')}
      >
        <PrefRow
          label={tr('chat.chatPrefs.detail')}
          options={detailOptions()}
          value={prefs.detail}
          set={(detail) => saveChatPrefs({ detail })}
        />
        <PrefRow
          label={tr('chat.chatPrefs.width')}
          options={widthOptions()}
          value={prefs.width}
          set={(width) => saveChatPrefs({ width })}
        />
        <PrefRow
          label={tr('chat.chatPrefs.whileWorking')}
          options={wayOptions()}
          value={prefs.whileWorking}
          set={(whileWorking) => saveChatPrefs({ whileWorking })}
        />
        <PrefRow
          label={tr('chat.chatPrefs.sendKey')}
          options={[
            { value: 'enter', label: 'Enter', detail: '' },
            { value: 'mod', label: modKey('Enter'), detail: '' },
          ]}
          value={prefs.sendKey}
          set={(sendKey) => saveChatPrefs({ sendKey })}
        />
      </SettingGroup>
      {chatPrograms.map((program) => {
        const start = saved.start[program];
        const models = offered[program];
        const mode = modesOf(program).find((m) => m.value === (start.mode || 'default'));
        const model = models.find((m) => m.value === start.model);
        // Without a chosen model, every effort a listed model takes.
        const levels = model ? model.levels : [...new Set(models.flatMap((m) => m.levels))];
        return (
          <SettingGroup key={program} title={program}>
            <SettingRow label={tr('chat.chatDefaults.permission')}>
              <select
                value={mode?.value ?? 'default'}
                onChange={(e) => change(program, { mode: e.target.value })}
              >
                {modesOf(program).map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.risky ? tr('chat.chatPanels.dangerous', { label: m.label }) : m.label}
                  </option>
                ))}
              </select>
            </SettingRow>
            <SettingRow label={tr('chat.chatDefaults.model')}>
              <select
                value={start.model}
                onChange={(e) => change(program, { model: e.target.value })}
              >
                <option value="">{tr('chat.chatDefaults.agentDefault')}</option>
                {/* A saved name the list no longer has stays choosable. */}
                {start.model && !model && <option value={start.model}>{start.model}</option>}
                {models.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </SettingRow>
            <SettingRow label={tr('chat.chatDefaults.effort')}>
              <select
                value={start.effort}
                onChange={(e) => change(program, { effort: e.target.value })}
              >
                <option value="">{tr('chat.chatDefaults.agentDefault')}</option>
                {start.effort && !levels.includes(start.effort) && (
                  <option value={start.effort}>{effortLabel(start.effort)}</option>
                )}
                {levels.map((level) => (
                  <option key={level} value={level}>
                    {effortLabel(level)}
                  </option>
                ))}
              </select>
            </SettingRow>
            {program === 'claude' && (
              <SettingRow label={tr('chat.chatPrefs.style')}>
                <select
                  value={start.style ?? ''}
                  onChange={(e) => change(program, { style: e.target.value || undefined })}
                >
                  <option value="">{tr('chat.chatDefaults.agentDefault')}</option>
                  {start.style && !styles.includes(start.style) && (
                    <option value={start.style}>{styleLabel(start.style)}</option>
                  )}
                  {styles.map((style) => (
                    <option key={style} value={style}>
                      {styleLabel(style)}
                    </option>
                  ))}
                </select>
              </SettingRow>
            )}
            {mode?.risky && (
              <p className="field-help chat-setting-note chat-risky-note" role="note">
                {tr('chat.chatDefaults.riskyDefault')}
              </p>
            )}
            {program === 'claude' && !styles.length && (
              <p className="field-help chat-setting-note">
                {tr('chat.chatDefaults.stylesAfterAChat')}
              </p>
            )}
            {program === 'codex' && !models.length && (
              <p className="field-help chat-setting-note">
                {tr('chat.chatDefaults.codexModelsAfterAChat')}
              </p>
            )}
          </SettingGroup>
        );
      })}
    </>
  );
}
