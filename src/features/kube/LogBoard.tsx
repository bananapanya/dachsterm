import { richText, tr } from '../../lib/i18n';
import { useMemo, useState, type ReactNode } from 'react';
import { Icon } from '../../components/Icon';
import { ResizeHandle } from '../../components/ResizeHandle';
import type { IngressController } from './ingressTypes';
import { LogBoardPicker } from './LogBoardPicker';
import { LogLines, type LineTag } from './LogLines';
import {
  FONT_SIZES,
  MAX_BOARD_SOURCES,
  shortPodName,
  toneColor,
  visibleLines,
  type BoardLine,
  type BoardSource,
} from './logBoardModel';
import { includedWords } from './logSearchModel';
import type { SnapshotStore } from './polling';
import type { LogBoardHandle } from './useLogBoard';
import './logBoard.css';

const NO_ITEMS: never[] = [];
type Layout = 'split' | 'merged';

function Pane({
  title,
  detail,
  tone,
  errors,
  note,
  zoomed,
  toggleZoom,
  actions,
  children,
}: {
  title: string;
  detail?: string;
  tone: number | null;
  errors: number;
  note?: string;
  zoomed: boolean;
  toggleZoom: () => void;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="kube-board-pane" aria-label={title}>
      <header onDoubleClick={toggleZoom}>
        {tone !== null && (
          <i className="kube-board-tone" style={{ background: toneColor(tone) }} aria-hidden />
        )}
        <strong title={title}>{title}</strong>
        {detail && <span title={detail}>{detail}</span>}
        {errors > 0 && (
          <em title={tr('kube.logBoard.lineAppearingAsAnError')}>
            {richText('kube.logBoard.error', { value1: errors.toLocaleString('en-US') })}
          </em>
        )}
        <div className="kube-board-pane-actions">
          {actions}
          <button
            aria-label={
              zoomed
                ? tr('kube.logBoard.originalSize', { title })
                : tr('kube.logBoard.zoomIn', { title })
            }
            title={zoomed ? tr('kube.logBoard.originalSize2') : tr('kube.logBoard.zoomView')}
            onClick={toggleZoom}
          >
            <Icon name={zoomed ? 'collapse' : 'expand'} size={13} />
          </button>
        </div>
      </header>
      {note && <p className="kube-board-pane-note">{note}</p>}
      {children}
    </section>
  );
}

/** Follows many pods at once, side by side or as one timeline. */
export function LogBoard({
  board,
  store,
  controllers,
}: {
  board: LogBoardHandle;
  store: SnapshotStore;
  controllers: IngressController[];
}) {
  const { sources, entries, prefs, version, ended } = board;
  const [layout, setLayout] = useState<Layout>('split');
  const [query, setQuery] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [pausedAt, setPausedAt] = useState<number | null>(null);
  const [zoom, setZoom] = useState<string | null>(null);
  const [picking, setPicking] = useState(false);
  const pods = store.pods.data ?? NO_ITEMS;
  const services = store.services.data ?? NO_ITEMS;

  const view = useMemo(
    () => ({ query, errorsOnly, upTo: pausedAt }),
    [query, errorsOnly, pausedAt],
  );
  const words = useMemo(() => includedWords(query), [query]);
  const tones = useMemo(() => new Map(sources.map((s) => [s.key, s])), [sources]);
  const tagOf = (line: BoardLine): LineTag | null => {
    const source = tones.get(line.key);
    return source ? { text: shortPodName(source.pod), color: toneColor(source.tone) } : null;
  };

  const lane = (name: BoardSource['lane']) => sources.filter((source) => source.lane === name);
  const ingress = lane('ingress');
  const backends = lane('pods');
  const ingressKeys = new Set(ingress.map((source) => source.key));
  const ingressEntry = entries.find((entry) => entry.scope.kind === 'controller');
  const mergedAll = useMemo(
    () => visibleLines(board.store.all(), view),
    // `version` stands for the store's contents, which change in place.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [version, view, board.store],
  );
  const lines = (key: string) => visibleLines(board.store.lines(key), view);
  const ingressLines = mergedAll.filter((line) => ingressKeys.has(line.key));

  const toggleZoom = (id: string) => setZoom((now) => (now === id ? null : id));
  const logs = (id: string, label: string, shown: BoardLine[], tagged: boolean) => (
    <LogLines
      key={id}
      lines={shown}
      version={version}
      tagOf={tagged ? tagOf : null}
      words={words}
      fontSize={prefs.fontSize}
      wrap={prefs.wrap}
      label={label}
    />
  );

  const ingressPane = () => (
    <Pane
      title={tr('kube.logBoard.ingressController')}
      detail={
        ingressEntry?.filter
          ? tr('kube.logBoard.requestOnly', { filter: ingressEntry.filter })
          : tr('kube.logBoard.allRequests')
      }
      tone={null}
      errors={ingress.reduce((sum, source) => sum + board.store.errorCount(source.key), 0)}
      zoomed={zoom === 'ingress'}
      toggleZoom={() => toggleZoom('ingress')}
      actions={
        ingressEntry?.filter ? (
          <button
            className="text"
            title={tr('kube.logBoard.viewAllRequestsFromThe')}
            onClick={() => board.clearFilter(ingressEntry.id)}
          >
            {tr('kube.logBoard.allRequests2')}
          </button>
        ) : undefined
      }
    >
      {logs('ingress', tr('kube.logBoard.ingressControllerLogs'), ingressLines, ingress.length > 1)}
    </Pane>
  );
  const sourcePane = (source: BoardSource) => {
    const end = ended[source.key];
    return (
      <Pane
        key={source.key}
        title={source.pod}
        detail={source.node || source.container}
        tone={source.tone}
        errors={board.store.errorCount(source.key)}
        note={end?.note}
        zoomed={zoom === source.key}
        toggleZoom={() => toggleZoom(source.key)}
        actions={
          <button
            aria-label={tr('kube.logBoard.minimize', { pod: source.pod })}
            title={tr('kube.logBoard.removeFromBoard')}
            onClick={() => board.excludeSource(source.key)}
          >
            <Icon name="close" size={13} />
          </button>
        }
      >
        {logs(source.key, tr('kube.logBoard.logs', { pod: source.pod }), lines(source.key), false)}
      </Pane>
    );
  };
  const mergedPane = () => (
    <Pane
      title={tr('kube.logBoard.combinedLogs')}
      detail={tr('kube.logBoard.entriesByTime', { value1: sources.length })}
      tone={null}
      errors={sources.reduce((sum, source) => sum + board.store.errorCount(source.key), 0)}
      zoomed={false}
      toggleZoom={() => setLayout('split')}
    >
      {logs('merged', tr('kube.logBoard.combinedLogs'), mergedAll, true)}
    </Pane>
  );

  const zoomedSource = sources.find((source) => source.key === zoom);
  const content = () => {
    if (layout === 'merged') return mergedPane();
    if (zoom === 'ingress' && ingress.length) return ingressPane();
    if (zoomedSource) return sourcePane(zoomedSource);
    return (
      <>
        {ingress.length > 0 && (
          <>
            <div
              style={{ height: backends.length ? prefs.ingressHeight : undefined }}
              className="kube-board-lane"
            >
              {ingressPane()}
            </div>
            {backends.length > 0 && (
              <ResizeHandle
                horizontal
                value={prefs.ingressHeight}
                min={80}
                max={900}
                onChange={(ingressHeight) => board.setPrefs({ ingressHeight })}
                label={tr('kube.logBoard.ingressLogsHeight')}
              />
            )}
          </>
        )}
        {backends.length > 0 && <div className="kube-board-grid">{backends.map(sourcePane)}</div>}
      </>
    );
  };

  const statusText =
    board.phase === 'live'
      ? pausedAt !== null
        ? tr('kube.logBoard.pause')
        : tr('kube.logBoard.realTimeEntries', { value1: sources.length })
      : board.phase === 'ended'
        ? tr('kube.logBoard.stopped')
        : '';
  const picker = (
    <LogBoardPicker
      pods={pods}
      services={services}
      controllers={controllers}
      chosen={entries}
      add={(entry) => board.watch([entry])}
    />
  );

  if (!entries.length)
    return (
      <div className="kube-board" role="tabpanel" aria-label={tr('kube.logBoard.realTimeLogs')}>
        <div className="kube-board-start">
          <h2>{tr('kube.logBoard.selectTheItemsYoudLike')}</h2>
          <p>{tr('kube.logBoard.logsForEachPodAre')}</p>
          {picker}
        </div>
      </div>
    );

  return (
    <div className="kube-board" role="tabpanel" aria-label={tr('kube.logBoard.realTimeLogs')}>
      <div className="kube-board-tools">
        <div className="kube-board-chips">
          {entries.map((entry) => (
            <span key={entry.id} className="kube-board-chip">
              {entry.label}
              <button
                aria-label={tr('kube.logBoard.minimize2', { label: entry.label })}
                onClick={() => board.removeEntry(entry.id)}
              >
                <Icon name="close" size={11} />
              </button>
            </span>
          ))}
          <button
            className="kube-board-add"
            aria-expanded={picking}
            onClick={() => setPicking((now) => !now)}
          >
            <Icon name="plus" size={12} />
            {tr('kube.logBoard.add')}
          </button>
          {picking && (
            <div
              className="kube-board-popover"
              onKeyDown={(event) => {
                if (event.key === 'Escape') setPicking(false);
              }}
            >
              {picker}
            </div>
          )}
        </div>
        <input
          type="search"
          aria-label={tr('kube.logBoard.logFilter')}
          placeholder={tr('kube.logBoard.filterBlankIsAndWord')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
        <label className="kube-board-check">
          <input
            type="checkbox"
            checked={errorsOnly}
            onChange={(event) => setErrorsOnly(event.target.checked)}
          />
          {tr('kube.logBoard.onlyWarningsAndErrors')}
        </label>
        <div className="kube-board-segment" role="group" aria-label={tr('kube.logBoard.viewMode')}>
          <button aria-pressed={layout === 'split'} onClick={() => setLayout('split')}>
            {tr('kube.logBoard.splitView')}
          </button>
          <button aria-pressed={layout === 'merged'} onClick={() => setLayout('merged')}>
            {tr('kube.logBoard.combineView')}
          </button>
        </div>
        <div className="kube-board-buttons">
          <button
            aria-label={tr('kube.logBoard.smallerFont')}
            title={tr('kube.logBoard.smallerFont')}
            disabled={prefs.fontSize <= FONT_SIZES.min}
            onClick={() => board.setPrefs({ fontSize: prefs.fontSize - 1 })}
          >
            {tr('kube.logBoard.g')}
          </button>
          <button
            aria-label={tr('kube.logBoard.largerFont')}
            title={tr('kube.logBoard.largerFont')}
            disabled={prefs.fontSize >= FONT_SIZES.max}
            onClick={() => board.setPrefs({ fontSize: prefs.fontSize + 1 })}
          >
            {tr('kube.logBoard.g2')}
          </button>
          <button
            aria-label={tr('kube.logBoard.lineEndings')}
            title={tr('kube.logBoard.lineEndings')}
            aria-pressed={prefs.wrap}
            onClick={() => board.setPrefs({ wrap: !prefs.wrap })}
          >
            <Icon name="wrapLines" size={14} />
          </button>
          <button
            aria-label={
              pausedAt === null ? tr('kube.logBoard.pause') : tr('kube.logBoard.continueViewing')
            }
            title={
              pausedAt === null
                ? tr('kube.logBoard.pauseViewLogsContinueTo')
                : tr('kube.logBoard.continueViewing')
            }
            aria-pressed={pausedAt !== null}
            onClick={() => setPausedAt((now) => (now === null ? board.store.lastSeq : null))}
          >
            <Icon name={pausedAt === null ? 'pause' : 'play'} size={14} />
          </button>
          <button
            aria-label={tr('kube.logBoard.clear')}
            title={tr('kube.logBoard.clearView')}
            onClick={board.clearLines}
          >
            <Icon name="trash" size={14} />
          </button>
        </div>
        <span className={`kube-board-status ${board.phase}`} role="status">
          {statusText}
          {board.phase === 'ended' && (
            <button className="text" onClick={board.restart}>
              {tr('kube.logBoard.reconnect')}
            </button>
          )}
        </span>
      </div>
      {(board.error || board.omitted > 0 || board.dropped > 0) && (
        <div className="kube-board-notes" role="alert">
          {board.error && <span>{board.error}</span>}
          {board.omitted > 0 && (
            <span>
              {richText('kube.logBoard.followsUpToItemsExcluded', {
                MAX_BOARD_SOURCES,
                omitted: board.omitted,
              })}
            </span>
          )}
          {board.dropped > 0 && (
            <span>
              {richText('kube.logBoard.logsWereTooFastSkipped', {
                value1: board.dropped.toLocaleString('en-US'),
              })}
            </span>
          )}
        </div>
      )}
      <div className="kube-board-body">
        {sources.length === 0 ? (
          <p className="kube-board-hint">{tr('kube.logBoard.couldNotFindARunning')}</p>
        ) : (
          content()
        )}
      </div>
    </div>
  );
}
