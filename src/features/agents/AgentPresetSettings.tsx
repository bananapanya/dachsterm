import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import {
  agentPrograms,
  buildAgentCommand,
  dangerWarning,
  isDangerousCommand,
  parseAgentCommand,
  programOf,
  type AgentChoice,
  type AgentOption,
} from './agentOptions';
import {
  defaultAgentPresets,
  maxPresets,
  presetProblem,
  readAgentPresets,
  writeAgentPresets,
  type AgentPreset,
} from './presets';
import './agents.css';

/** `typed` holds a row on free text even if its command reads as a choice. It is never saved. */
type PresetRow = AgentPreset & { typed?: boolean };

const typedProgram = '';

function OptionSelect({
  label,
  rowLabel,
  value,
  options,
  choose,
}: {
  label: string;
  rowLabel: string;
  value: string;
  options: readonly AgentOption[];
  choose: (id: string) => void;
}) {
  return (
    <label>
      {label}
      <select
        value={value}
        aria-label={`${rowLabel} ${label}`}
        onChange={(e) => choose(e.target.value)}
      >
        {options.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function PresetRowEditor({
  preset,
  index,
  edit,
  remove,
  removable,
}: {
  preset: PresetRow;
  index: number;
  edit: (part: Partial<PresetRow>) => void;
  remove: () => void;
  removable: boolean;
}) {
  const rowLabel = tr('agents.agentPresetSettings.presets', { value1: index + 1 });
  const invalid = !!presetProblem(preset);
  const choice = preset.typed ? null : parseAgentCommand(preset.command);
  const program = choice && programOf(choice.program);
  const update = (part: Partial<AgentChoice>) => {
    if (choice) edit({ command: buildAgentCommand({ ...choice, ...part }) });
  };
  return (
    <div className="agent-preset-row">
      <label>
        {tr('common.name')}
        <input
          value={preset.name}
          maxLength={40}
          aria-label={tr('agents.agentPresetSettings.name2', { rowLabel })}
          aria-invalid={invalid}
          onChange={(e) => edit({ name: e.target.value })}
        />
      </label>
      <label>
        {tr('agents.agentPresetSettings.application')}
        <select
          value={choice?.program ?? typedProgram}
          aria-label={tr('agents.agentPresetSettings.program', { rowLabel })}
          onChange={(e) =>
            edit(
              e.target.value === typedProgram
                ? { typed: true }
                : {
                    typed: false,
                    // A new program starts plain: a dangerous mode is never carried over.
                    command: buildAgentCommand({
                      program: e.target.value,
                      mode: 'default',
                      start: 'new',
                    }),
                  },
            )
          }
        >
          {agentPrograms.map((p) => (
            <option key={p.command} value={p.command}>
              {p.command}
            </option>
          ))}
          <option value={typedProgram}>{tr('agents.agentPresetSettings.enterManually')}</option>
        </select>
      </label>
      {choice && program && (
        <>
          <OptionSelect
            label={tr('agents.agentPresetSettings.mode')}
            rowLabel={rowLabel}
            value={choice.mode}
            options={program.modes}
            choose={(mode) => update({ mode })}
          />
          <OptionSelect
            label={tr('agents.agentPresetSettings.startMethod')}
            rowLabel={rowLabel}
            value={choice.start}
            options={program.starts}
            choose={(start) => update({ start })}
          />
        </>
      )}
      <label className="agent-preset-command">
        {tr('agents.agentPresetSettings.command')}
        <input
          className="command"
          value={preset.command}
          maxLength={1000}
          spellCheck={false}
          aria-label={tr('agents.agentPresetSettings.command2', { rowLabel })}
          aria-invalid={invalid}
          onChange={(e) => edit({ command: e.target.value })}
        />
      </label>
      {isDangerousCommand(preset.command) && (
        <p className="field-help agent-launch-error agent-preset-danger">{dangerWarning}</p>
      )}
      <button
        type="button"
        aria-label={tr('agents.agentPresetSettings.delete', { rowLabel })}
        title={tr('common.delete')}
        disabled={!removable}
        onClick={remove}
      >
        {tr('common.delete')}
      </button>
    </div>
  );
}

/**
 * The start commands offered when starting an agent. The list saves as it changes, but only while
 * every row is valid, so a half-typed row never replaces a working list.
 */
export function AgentPresetSettings() {
  const [presets, setPresets] = useState<PresetRow[]>(readAgentPresets);
  const [status, setStatus] = useState('');
  const problem = presets.map(presetProblem).find(Boolean);
  const change = (next: PresetRow[]) => {
    setPresets(next);
    const invalid = next.map(presetProblem).find(Boolean);
    if (invalid) setStatus('');
    else
      setStatus(writeAgentPresets(next) ? '' : tr('agents.agentPresetSettings.failedToSavePreset'));
  };
  return (
    <section className="dialog-section" aria-label={tr('agents.agentPresetSettings.startPreset')}>
      <h3>{tr('agents.agentPresetSettings.startPreset')}</h3>
      <p>
        {richText('agents.agentPresetSettings.thisCommandIsSelectedWhen', {
          value1: <code>{'{name}'}</code>,
        })}
      </p>
      <div className="agent-presets">
        {presets.map((preset, index) => (
          <PresetRowEditor
            key={index}
            preset={preset}
            index={index}
            edit={(part) => change(presets.map((p, i) => (i === index ? { ...p, ...part } : p)))}
            remove={() => change(presets.filter((_, i) => i !== index))}
            removable={presets.length > 1}
          />
        ))}
      </div>
      {problem && (
        <p role="alert">{richText('agents.agentPresetSettings.doNotSaveUntilIs', { problem })}</p>
      )}
      {status && <p role="alert">{status}</p>}
      <div className="agent-preset-actions">
        <button
          type="button"
          disabled={presets.length >= maxPresets}
          onClick={() => setPresets([...presets, { name: '', command: agentPrograms[0].command }])}
        >
          {tr('agents.agentPresetSettings.addPreset')}
        </button>
        <button type="button" onClick={() => change([...defaultAgentPresets])}>
          {tr('agents.agentPresetSettings.resetToDefault')}
        </button>
      </div>
    </section>
  );
}
