import {
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from 'react';
import { anchorBelow, ContextMenu, type MenuRequest } from '../../components/ContextMenu';
import { useFileDecorations } from '../../components/fileDecorations';
import { useFileOpener } from '../../components/fileOpen';
import { Icon } from '../../components/Icon';
import { onAddressRequest, type AddressRequest } from '../../lib/addressRequest';
import { tr, useTranslation } from '../../lib/i18n';
import { errorText } from '../../lib/ipc';
import { modKey } from '../../lib/platform';
import { quotePath, type LocalShell } from '../../lib/shell';
import type { Source } from '../../lib/source';
import { AddressCandidates } from './AddressCandidates';
import { DriveButton } from './DriveButton';
import { completionSeparator, findEntry, splitLast, tabCompletion } from './pathCompletion';
import { foldCount, isWindowsPath, joinPath, pathSegments } from './pathSegments';
import { rememberFolder } from './recentFolders';
import { useAddressCompletion, type Candidate } from './useAddressCompletion';
import './addressBar.css';

/** Ctrl+L, or Command+L on a Mac, while the file panel has focus. */
const editKey = (e: globalThis.KeyboardEvent) =>
  (e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.code === 'KeyL';

/**
 * The file panels' address bar. It shows the folder as buttons, one per folder on the way, and
 * becomes an input with candidates on a click in its empty part, `Ctrl/Cmd+L` or the palette.
 */
export function AddressBar({
  label,
  source,
  place,
  shell = 'posix',
  path,
  go,
  requests = true,
}: {
  label: string;
  source: Source;
  /** Whose recent folders these are: a saved session's ID, or a local shell's. */
  place: string;
  /** The shell of a local tab, which decides how a copied path is quoted. A server is `posix`. */
  shell?: LocalShell;
  /** The folder on screen. */
  path: string;
  /** Lists a folder, and selects one of its entries when `select` names it. */
  go: (folder: string, select?: string) => unknown;
  /** Whether the palette and the search tab can reach this bar; false for a copy elsewhere. */
  requests?: boolean;
}) {
  const local = source.kind === 'local' && isWindowsPath(path);
  const flavor = shell === 'wsl' ? 'wsl' : local ? 'windows' : 'posix';
  const decorations = useFileDecorations();
  const absolute = path.startsWith('/') || isWindowsPath(path);
  const open = useFileOpener();
  const completion = useAddressCompletion({ source, flavor, current: path, place });
  const { items } = completion.suggestion;
  const t = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [active, setActive] = useState(-1);
  const [problem, setProblem] = useState('');
  const [copied, setCopied] = useState(false);
  const [menu, setMenu] = useState<MenuRequest | null>(null);
  const [folded, setFolded] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const crumbs = useRef<HTMLElement>(null);
  const ruler = useRef<HTMLDivElement>(null);
  const fill = useRef<HTMLButtonElement>(null);
  /** How the next edit gets focus: now, or after the palette and the sidebar handed theirs. */
  const focusLater = useRef(false);
  const refocus = useRef(false);
  const listId = useId();
  const segments = useMemo(() => pathSegments(path), [path]);

  useEffect(() => {
    if (absolute) rememberFolder(place, path);
  }, [absolute, path, place]);

  function startEdit(later = false) {
    focusLater.current = later;
    completion.reset();
    setDraft(path);
    setActive(-1);
    setProblem('');
    setMenu(null);
    setEditing(true);
  }
  function stopEdit(keepFocus: boolean) {
    refocus.current = keepFocus;
    completion.reset();
    setEditing(false);
  }
  const requestEdit = useEffectEvent((later: boolean) => startEdit(later));
  const request = useEffectEvent((asked: AddressRequest) => {
    if (asked.kind === 'edit') return requestEdit(true);
    // A panel that has just appeared lists its first folder from an effect after this one.
    requestAnimationFrame(() => void go(asked.folder, asked.select));
  });
  const sourceKey = source.kind === 'local' ? source.targetId : source.connectionId;
  useEffect(
    () => (requests ? onAddressRequest(source, request) : undefined),
    // The source is a new object on every render of the panel; its identity is the key.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [source.kind, sourceKey, requests],
  );
  useEffect(() => {
    const panel = root.current?.closest('.files');
    if (!panel) return;
    const key = (event: globalThis.KeyboardEvent) => {
      if (!editKey(event)) return;
      event.preventDefault();
      requestEdit(false);
    };
    panel.addEventListener('keydown', key as EventListener);
    return () => panel.removeEventListener('keydown', key as EventListener);
  }, []);

  useLayoutEffect(() => {
    if (!editing) {
      if (refocus.current) fill.current?.focus();
      refocus.current = false;
      return;
    }
    const select = () => {
      input.current?.focus();
      input.current?.select();
    };
    if (!focusLater.current) return select();
    // The palette gives focus back as it closes, and the sidebar then focuses its tab.
    const frame = requestAnimationFrame(() => requestAnimationFrame(select));
    return () => cancelAnimationFrame(frame);
  }, [editing]);

  // Leading folders fold into `…` when the bar is too narrow. The ruler holds every button at
  // its own width, and resizes, as the bar does, whenever the fit may change.
  useLayoutEffect(() => {
    const bar = crumbs.current;
    const measure = ruler.current;
    if (!bar || !measure) return;
    const fit = () => {
      const style = getComputedStyle(bar);
      const gap = parseFloat(style.columnGap) || 0;
      const padding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      const room = parseFloat(getComputedStyle(fill.current!).minWidth) || 0;
      const [fold, ...widths] = [...measure.children].map((c) => c.getBoundingClientRect().width);
      setFolded(
        foldCount(
          widths.map((w) => w + gap),
          bar.clientWidth - padding - room,
          fold + gap,
        ),
      );
    };
    const observer = new ResizeObserver(fit);
    observer.observe(bar);
    observer.observe(measure);
    return () => observer.disconnect();
  }, [editing, segments]);

  function change(text: string) {
    setDraft(text);
    setActive(-1);
    setProblem('');
    completion.suggest(text);
  }
  async function submit(text: string) {
    try {
      const target = await completion.resolve(text);
      const last = splitLast(target);
      if (last) {
        const find = async (fresh: boolean) => {
          const entries = await completion.entriesFor(last.folder, fresh);
          return entries && { entry: findEntry(entries, last.name) };
        };
        // What was listed while typing may be stale, so a name it lacks is looked up again.
        let found = await find(false);
        if (found && !found.entry) found = await find(true);
        if (found && !found.entry) return setProblem(tr('sftp.addressBar.notFound'));
        const entry = found?.entry;
        // A link may lead to a folder, so only a plain file opens as a file.
        if (entry && !entry.directory && !entry.symlink) {
          stopEdit(true);
          await go(last.folder, entry.name);
          return open?.(joinPath(last.folder, entry.name), false);
        }
      }
      stopEdit(true);
      await go(target);
    } catch (e) {
      setProblem(errorText(e));
    }
  }
  function choose(candidate: Candidate) {
    setDraft(candidate.text);
    setActive(-1);
    completion.suggest(candidate.text);
  }
  function key(event: KeyboardEvent<HTMLInputElement>) {
    // The key that ends a Hangul syllable belongs to the input method (keyCode 229 in WebKit).
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      stopEdit(true);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      void submit(active >= 0 ? items[active].text : draft);
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!items.length) return;
      event.preventDefault();
      // Past either end is the typed text itself, as in a browser's address bar.
      const next = active + (event.key === 'ArrowDown' ? 1 : -1);
      setActive(next >= items.length ? -1 : next < -1 ? items.length - 1 : next);
    } else if (event.key === 'Tab' && !event.shiftKey && items.length) {
      event.preventDefault();
      if (active >= 0) return choose(items[active]);
      const { head, partial } = completion.suggestion;
      const entries = items.flatMap((item) => (item.entry ? [item.entry] : []));
      const found = tabCompletion(entries, partial);
      if (!found) return;
      const folder = found.entry?.directory ? completionSeparator(head, flavor) : '';
      choose({ label: found.name, text: `${head}${found.name}${folder}` });
    }
  }

  async function copy(text: string) {
    setMenu(null);
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch {
      setProblem(tr('sftp.addressBar.copyFailed'));
    }
  }
  const shown = segments.slice(folded);
  return (
    <div
      ref={root}
      className="address-bar"
      onContextMenu={(event) => {
        if (editing) return;
        event.preventDefault();
        setMenu({
          at: { x: event.clientX, y: event.clientY },
          items: [
            {
              label: t('sftp.addressBar.copyPath'),
              disabled: !absolute,
              run: () => void copy(path),
            },
            {
              label: t('sftp.addressBar.copyForTerminal'),
              disabled: !absolute,
              run: () => void copy(quotePath(shell, path)),
            },
            // What the app adds for a folder, here for the one on screen.
            ...((absolute && decorations?.folderActions?.(path)) || []),
            {
              label: t('sftp.addressBar.editPath'),
              shortcut: modKey('L'),
              separated: true,
              run: () => startEdit(),
            },
          ],
        });
      }}
    >
      <div className="address-row">
        {source.kind === 'local' && <DriveButton targetId={source.targetId} go={go} />}
        {editing ? (
          <div className="address-edit">
            <input
              ref={input}
              role="combobox"
              aria-label={label}
              aria-expanded={items.length > 0}
              aria-controls={listId}
              aria-autocomplete="list"
              aria-activedescendant={active >= 0 ? `${listId}-${active}` : undefined}
              aria-invalid={!!problem}
              spellCheck={false}
              autoCapitalize="off"
              autoCorrect="off"
              value={draft}
              onChange={(e) => change(e.target.value)}
              onKeyDown={key}
              onBlur={() => stopEdit(false)}
            />
            <AddressCandidates
              id={listId}
              items={items}
              active={active}
              pick={(text) => void submit(text)}
            />
          </div>
        ) : (
          <nav
            ref={crumbs}
            className="address-crumbs"
            aria-label={label}
            data-path={path}
            title={path}
          >
            {folded > 0 && (
              <button
                type="button"
                className="address-fold"
                aria-label={t('sftp.addressBar.folded')}
                aria-haspopup="menu"
                onClick={(event) =>
                  setMenu({
                    at: anchorBelow(event.currentTarget),
                    items: segments.slice(0, folded).map((s) => ({
                      label: s.label,
                      run: () => void go(s.path),
                    })),
                  })
                }
              >
                …
              </button>
            )}
            {shown.map((segment, i) => (
              <button
                key={segment.path}
                type="button"
                className="address-segment"
                aria-label={segment.label}
                title={segment.path}
                aria-current={i === shown.length - 1 ? 'location' : undefined}
                onClick={() => void go(segment.path)}
              >
                {segment.label}
              </button>
            ))}
            <button
              ref={fill}
              type="button"
              className="address-fill"
              aria-label={t('sftp.addressBar.editLabel', { label })}
              title={`${t('sftp.addressBar.editPath')} (${modKey('L')})`}
              onClick={() => startEdit()}
            >
              <Icon name="edit" size={13} />
            </button>
          </nav>
        )}
        <button
          type="button"
          className="address-copy"
          aria-label={t('sftp.addressBar.copyPath')}
          title={t('sftp.addressBar.copyPath')}
          disabled={!absolute}
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => void copy(path)}
        >
          <Icon name={copied ? 'check' : 'copy'} size={15} />
        </button>
      </div>
      {!editing && (
        <div className="address-ruler-clip" aria-hidden="true">
          <div ref={ruler} className="address-ruler">
            <span className="address-fold">…</span>
            {segments.map((segment) => (
              <span key={segment.path} className="address-segment">
                {segment.label}
              </span>
            ))}
          </div>
        </div>
      )}
      {problem && (
        <div role="alert" className="inline-error address-problem">
          {problem}
        </div>
      )}
      {menu && (
        <ContextMenu
          label={t('sftp.addressBar.menu')}
          at={menu.at}
          items={menu.items}
          close={() => setMenu(null)}
        />
      )}
    </div>
  );
}
