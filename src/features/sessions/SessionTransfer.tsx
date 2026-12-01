import { richText, tr } from '../../lib/i18n';
import { useEffect, useState } from 'react';
import { call, desktop, errorText, type Profile, type Group } from '../../lib/ipc';
import type { ImportSource } from '../../lib/settingsRequest';
import './transfer.css';
import { FoundList } from './FoundSources';
import { addBlocker, alreadySaved, placeUnder } from './localImport';
import { importSelection, routeNames } from './model';
import type { SessionTemplate } from './SessionManager';
import { ProxyCommandApproval } from './ProxyCommandApproval';
import { approval, initialSelection, unapproved, type CommandPlan } from './proxyApproval';

type Bundle = {
  format?: string;
  version: number;
  profiles: Profile[];
  groups: Group[];
  tunnels: { profileId: string; [key: string]: unknown }[];
  templates?: SessionTemplate[];
};
type Preview = {
  bundle: Bundle;
  warnings: string[];
  skipped: number;
  includePlan?: { token: string; files: string[] } | null;
  commandPlan?: CommandPlan | null;
  /** The program the sessions came from, offered as their group. */
  source?: string | null;
};

export function SessionTransfer({
  changed,
  profiles: existing = [],
  importFrom,
}: {
  changed: () => void;
  profiles?: Profile[];
  /** Opens on the preview of a source found on this PC. */
  importFrom?: ImportSource;
}) {
  const [grouped, setGrouped] = useState(true);
  const [merges, setMerges] = useState<Record<string, string>>({});
  const [includeFiles, setIncludeFiles] = useState<string[]>([]);
  const [format, setFormat] = useState('auto');
  const [encoding, setEncoding] = useState('utf-8');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [busy, setBusy] = useState(!!importFrom);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const effective = preview
    ? importSelection(preview.bundle, [
        ...selected,
        ...(preview.bundle.templates ?? []).flatMap((t) => t.options.jumpIds ?? []),
      ])
    : null;
  const chosen = effective?.profiles ?? [];
  const blocker = preview
    ? addBlocker(chosen, preview.bundle.templates?.length ?? 0, unapproved(chosen, selected))
    : '';
  // Sessions already saved start unticked, so taking the same sessions again adds nothing.
  const fresh = (profiles: Profile[]) =>
    initialSelection(profiles.filter((p) => !alreadySaved(p, existing)));
  const shown = (result: Preview | null) => {
    if (result) {
      setPreview(result);
      setMerges({});
      setIncludeFiles([]);
      setSelected(fresh(result.bundle.profiles));
    }
    setBusy(false);
  };
  const failed = (e: unknown) => {
    setError(errorText(e));
    setPreview(null);
    setBusy(false);
  };
  const found = (source: ImportSource) => call<Preview>('config_preview_found', { source });
  function load(read: () => Promise<Preview | null>) {
    setBusy(true);
    setError('');
    setMessage('');
    void read().then(shown, failed);
  }
  const pick = (like?: ImportSource) =>
    load(() => call('config_preview', { format, encoding, like }));
  // Opened once on the source asked for (busy from the start); later picks come from the list.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => void (importFrom && found(importFrom).then(shown, failed)), [importFrom]);
  async function apply() {
    if (!preview || !effective) return;
    setBusy(true);
    setError('');
    // Template references are included alongside selected route dependencies.
    const bundle = grouped && preview.source ? placeUnder(effective, preview.source) : effective;
    try {
      const count = await call<number>('config_apply', {
        data: JSON.stringify(bundle),
        merges: Object.entries(merges)
          .filter(([id, target]) => target && bundle.profiles.some((p) => p.id === id))
          .map(([sourceId, target]) => ({
            sourceId,
            expected: existing.find((p) => p.id === target),
          })),
        approved: approval(preview.commandPlan, bundle.profiles, selected),
      });
      setPreview(null);
      setSelected([]);
      setMessage(tr('sessions.sessionTransfer.sessionsHaveBeenAdded', { count }));
      changed();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="settings-data session-transfer"
      aria-label={tr('sessions.sessionTransfer.importAndExportSessions')}
    >
      <p className="muted">
        {tr('sessions.sessionTransfer.dachstermJsonStoresSessionsHierarchies')}
      </p>
      <FoundList busy={busy} preview={(source) => load(() => found(source))} pick={pick} />
      <div className="transfer-options">
        <label>
          {tr('sessions.sessionTransfer.importFormat')}
          <select value={format} disabled={busy} onChange={(e) => setFormat(e.target.value)}>
            <option value="auto">{tr('sessions.sessionTransfer.autoDetect')}</option>
            <option value="dachsterm">DachsTerm JSON (v1 ~ v4)</option>
            <option value="putty">PuTTY (.reg)</option>
            <option value="mobaxterm">
              {tr('sessions.sessionTransfer.sessionBookmarkFileMxtsessionsIni')}
            </option>
            <option value="openssh">OpenSSH (config)</option>
          </select>
        </label>
        <label>
          {tr('sessions.sessionTransfer.fileCharacterEncoding')}
          <select value={encoding} disabled={busy} onChange={(e) => setEncoding(e.target.value)}>
            <option value="utf-8">{tr('sessions.sessionTransfer.utf8Utf16Bom')}</option>
            <option value="cp949">{tr('sessions.sessionTransfer.koreanCp949')}</option>
            <option value="windows-1252">
              {tr('sessions.sessionTransfer.westernEuropeanWindows1252')}
            </option>
          </select>
        </label>
      </div>
      <div className="form-actions">
        <button disabled={busy || !desktop} onClick={() => pick()}>
          {tr('sessions.sessionTransfer.fileSelectionPreview')}
        </button>
        <button
          disabled={busy || !desktop}
          onClick={async () => {
            setBusy(true);
            setError('');
            setMessage('');
            try {
              if (await call<boolean>('config_export'))
                setMessage(tr('sessions.sessionTransfer.dachstermSessionJsonFileHas'));
            } catch (e) {
              setError(errorText(e));
            } finally {
              setBusy(false);
            }
          }}
        >
          {tr('sessions.sessionTransfer.exportAsDachstermJson')}
        </button>
      </div>
      {!desktop && (
        <p className="muted">{tr('sessions.sessionTransfer.fileRetrievalAndSavingAre')}</p>
      )}
      {preview && (
        <div className="transfer-preview">
          {preview.includePlan && (
            <fieldset>
              <legend>{tr('sessions.sessionTransfer.includeFileReadPermission')}</legend>
              <p>{tr('sessions.sessionTransfer.listOfFilesUnderThe')}</p>
              {preview.includePlan.files.map((f) => (
                <label className="checkbox" key={f}>
                  <input
                    type="checkbox"
                    checked={includeFiles.includes(f)}
                    onChange={(e) =>
                      setIncludeFiles(
                        e.target.checked
                          ? [...includeFiles, f]
                          : includeFiles.filter((v) => v !== f),
                      )
                    }
                  />
                  {f}
                </label>
              ))}
              <button
                disabled={busy || !includeFiles.length}
                onClick={async () => {
                  setBusy(true);
                  setError('');
                  try {
                    const next = await call<Preview>('config_include_preview', {
                      token: preview.includePlan!.token,
                      files: includeFiles,
                    });
                    setPreview(next);
                    setSelected(fresh(next.bundle.profiles));
                  } catch (e) {
                    setError(errorText(e));
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                {tr('sessions.sessionTransfer.previewOfSelectedIncludeRead')}
              </button>
            </fieldset>
          )}
          {preview.commandPlan && (
            <ProxyCommandApproval
              plan={preview.commandPlan}
              selected={selected}
              toggle={(id, on) =>
                setSelected(on ? [...selected, id] : selected.filter((v) => v !== id))
              }
              missing={unapproved(effective?.profiles ?? [], selected)}
            />
          )}
          <h4>
            {richText('sessions.sessionTransfer.transferResultItemsExcludedItems', {
              value1: preview.bundle.profiles.length,
              skipped: preview.skipped,
            })}
          </h4>
          {preview.warnings.length > 0 && (
            <ul>
              {preview.warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          )}
          <p className="muted">{tr('sessions.sessionTransfer.byDefaultANewId')}</p>
          {preview.source && (
            <label className="checkbox">
              <input
                type="checkbox"
                checked={grouped}
                disabled={busy}
                onChange={(e) => setGrouped(e.target.checked)}
              />
              {richText('sessions.sessionTransfer.moveImportedSessionsIntoA', {
                source: preview.source,
              })}
            </label>
          )}
          <div className="form-actions">
            <button
              disabled={busy}
              onClick={() => setSelected(initialSelection(preview.bundle.profiles))}
            >
              {tr('sessions.sessionTransfer.selectAll')}
            </button>
            <button disabled={busy} onClick={() => setSelected([])}>
              {tr('sessions.sessionTransfer.deselect')}
            </button>
          </div>
          <div className="transfer-rows">
            {preview.bundle.profiles.map((p) => (
              <div className="transfer-row" key={p.id}>
                <label className="transfer-select">
                  <input
                    type="checkbox"
                    checked={effective?.profiles.some((v) => v.id === p.id) ?? false}
                    disabled={busy}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, p.id]
                          : selected.filter((id) => id !== p.id),
                      )
                    }
                  />
                  <span>
                    {p.name}
                    {!selected.includes(p.id) && effective?.profiles.some((v) => v.id === p.id) && (
                      <small>{tr('sessions.sessionTransfer.jumpHostRequiredForSelected')}</small>
                    )}
                    {alreadySaved(p, existing) && (
                      <small>{tr('sessions.sessionTransfer.sameTargetAsPreviouslySaved')}</small>
                    )}
                    <small>
                      {p.protocol} · {p.host}:{p.port}
                      {p.groupId
                        ? ` · ${preview.bundle.groups.find((g) => g.id === p.groupId)?.name ?? ''}`
                        : ''}
                    </small>
                  </span>
                </label>
                <p className="muted">{routeNames(p, preview.bundle.profiles).join(' → ')}</p>
                <label>
                  {tr('sessions.sessionTransfer.conflictResolution')}
                  <select
                    value={merges[p.id] ?? ''}
                    onChange={(e) => setMerges({ ...merges, [p.id]: e.target.value })}
                  >
                    <option value="">{tr('sessions.sessionTransfer.addWithNewId')}</option>
                    {existing
                      .filter(
                        (v) =>
                          v.protocol === p.protocol &&
                          v.host === p.host &&
                          v.port === p.port &&
                          v.username === p.username &&
                          v.auth === p.auth &&
                          v.keyPath === p.keyPath &&
                          v.tlsCaPath === p.tlsCaPath,
                      )
                      .map((v) => (
                        <option key={v.id} value={v.id}>
                          {richText('sessions.sessionTransfer.mergeIntoReplaceNameGroup', {
                            name: v.name,
                          })}
                        </option>
                      ))}
                  </select>
                  <small>{tr('sessions.sessionTransfer.unselectToSkipRequiredJump')}</small>
                </label>
                {merges[p.id] && (
                  <ul
                    className="muted"
                    aria-label={tr('sessions.sessionTransfer.mergeChangeFields', { name: p.name })}
                  >
                    {(
                      [
                        ['name', tr('common.name')],
                        ['groupId', tr('sessions.sessionTransfer.group')],
                        ['tags', tr('sessions.sessionTransfer.tag')],
                        ['jumpIds', tr('sessions.sessionTransfer.jumpHostReference')],
                        ['encoding', tr('sessions.sessionTransfer.encoding')],
                        ['timeout', tr('sessions.sessionTransfer.timeout')],
                        ['keepalive', 'KeepAlive'],
                        ['favorite', tr('tree.favorites')],
                        ['sortOrder', tr('sessions.sessionTransfer.sortOrder')],
                      ] as const
                    ).map(([key, label]) => (
                      <li key={key}>
                        {label}:{' '}
                        {JSON.stringify(existing.find((v) => v.id === merges[p.id])?.[key] ?? null)}{' '}
                        → {JSON.stringify(p[key] ?? null)}
                      </li>
                    ))}
                  </ul>
                )}
                <label>
                  {tr('ssh.username')}
                  <input
                    aria-label={tr('sessions.sessionTransfer.userName', { name: p.name })}
                    value={p.username}
                    maxLength={256}
                    disabled={busy}
                    onChange={(e) =>
                      setPreview({
                        ...preview,
                        bundle: {
                          ...preview.bundle,
                          profiles: preview.bundle.profiles.map((item) =>
                            item.id === p.id ? { ...item, username: e.target.value } : item,
                          ),
                        },
                      })
                    }
                  />
                </label>
              </div>
            ))}
          </div>
          {blocker && <p className="muted">{blocker}</p>}
          <div className="form-actions">
            <button
              disabled={busy}
              onClick={() => {
                setPreview(null);
                setSelected([]);
              }}
            >
              {tr('sessions.sessionTransfer.cancelImport')}
            </button>
            <button className="primary" disabled={busy || !!blocker} onClick={() => void apply()}>
              {richText('sessions.sessionTransfer.addSessions', {
                value1: effective?.profiles.length ?? 0,
              })}
            </button>
          </div>
        </div>
      )}
      {busy && <p role="status">{tr('sessions.sessionTransfer.processing')}</p>}
      {message && <p role="status">{message}</p>}
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
