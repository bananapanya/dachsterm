import { richText, tr } from '../../lib/i18n';
import type { Dispatch, RefObject, SetStateAction } from 'react';
import { MAX_PODS, scopeKinds, type ScopeKind } from './logSearchModel';
import type { SearchForm } from './useLogSearch';

const SINCE_CHOICES = [
  {
    id: '15m',
    get label() {
      return tr('kube.logSearchForm.last15Minutes');
    },
  },
  {
    id: '1h',
    get label() {
      return tr('kube.logSearchForm.last1Hour');
    },
  },
  {
    id: '6h',
    get label() {
      return tr('kube.logSearchForm.last6Hours');
    },
  },
  {
    id: '24h',
    get label() {
      return tr('kube.logSearchForm.last24Hours');
    },
  },
  {
    id: 'custom',
    get label() {
      return tr('kube.logSearchForm.enterManually');
    },
  },
];
const AROUND_CHOICES = [5, 10, 20, 50];

/** What to search and how the results are shown. */
export function LogSearchForm({
  form,
  setForm,
  session,
  options,
  targetCount,
  running,
  ready,
  run,
  cancel,
  keywordBox,
}: {
  form: SearchForm;
  setForm: Dispatch<SetStateAction<SearchForm>>;
  session: string;
  options: string[];
  targetCount: number;
  running: boolean;
  ready: boolean;
  run: () => void;
  cancel: () => void;
  keywordBox: RefObject<HTMLInputElement | null>;
}) {
  const setKind = (kind: ScopeKind) => setForm((now) => ({ ...now, scope: { kind, value: '' } }));
  return (
    <>
      <div className="kube-search-tools">
        <select
          aria-label={tr('kube.logSearchForm.rangeType')}
          value={form.scope.kind}
          onChange={(event) => setKind(event.target.value as ScopeKind)}
        >
          {scopeKinds.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        {form.scope.kind !== 'all' && form.scope.kind !== 'controller' && (
          <>
            <input
              type="search"
              aria-label={tr('kube.logSearchForm.range')}
              list={`kube-search-scope-${session}`}
              value={form.scope.value}
              placeholder={tr('kube.logSearchForm.enterOrSelectAName')}
              onChange={(event) => {
                const value = event.target.value;
                setForm((now) => ({ ...now, scope: { ...now.scope, value } }));
              }}
            />
            <datalist id={`kube-search-scope-${session}`}>
              {options.map((option) => (
                <option key={option} value={option} />
              ))}
            </datalist>
          </>
        )}
        <select
          aria-label={tr('kube.logSearchForm.time')}
          value={form.since}
          onChange={(event) => {
            const value = event.target.value;
            setForm((now) => ({ ...now, since: value }));
          }}
        >
          {SINCE_CHOICES.map(({ id, label }) => (
            <option key={id} value={id}>
              {label}
            </option>
          ))}
        </select>
        {form.since === 'custom' && (
          <input
            type="text"
            aria-label={tr('kube.logSearchForm.enterTimeDirectly')}
            placeholder={tr('kube.logSearchForm.example2h30m')}
            value={form.customSince}
            onChange={(event) => {
              const value = event.target.value;
              setForm((now) => ({ ...now, customSince: value }));
            }}
          />
        )}
        <input
          ref={keywordBox}
          type="search"
          className="kube-search-keywords"
          aria-label={tr('kube.logSearchForm.keyword')}
          placeholder={tr('kube.logSearchForm.keywordSpaceIsAndWord')}
          value={form.query}
          onChange={(event) => {
            const value = event.target.value;
            setForm((now) => ({ ...now, query: value }));
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter' && !event.nativeEvent.isComposing) run();
          }}
        />
        {running ? (
          <button onClick={cancel}>{tr('common.cancel')}</button>
        ) : (
          <button className="primary" disabled={!ready} onClick={run}>
            {tr('kube.logSearchForm.search')}
          </button>
        )}
      </div>
      <div className="kube-search-tools secondary">
        <label className="kube-tree-problems">
          <input
            type="checkbox"
            checked={form.allContainers}
            onChange={(event) => {
              const checked = event.target.checked;
              setForm((now) => ({ ...now, allContainers: checked }));
            }}
          />
          {tr('kube.logSearchForm.containerEntire')}
        </label>
        <label className="kube-tree-problems">
          <input
            type="checkbox"
            checked={form.previous}
            onChange={(event) => {
              const checked = event.target.checked;
              setForm((now) => ({ ...now, previous: checked }));
            }}
          />
          {tr('kube.logSearchForm.includePreviousInstance')}
        </label>
        <label className="kube-tree-problems">
          {tr('kube.logSearchForm.adjacentLines')}
          <select
            aria-label={tr('kube.logSearchForm.adjacentLines')}
            value={form.around}
            onChange={(event) => {
              const value = Number(event.target.value);
              setForm((now) => ({ ...now, around: value }));
            }}
          >
            {AROUND_CHOICES.map((value) => (
              <option key={value} value={value}>
                {richText('kube.logSearchForm.previousAndNextLines', { value })}
              </option>
            ))}
          </select>
        </label>
        <label className="kube-tree-problems">
          <input
            type="checkbox"
            checked={form.byPod}
            onChange={(event) => {
              const checked = event.target.checked;
              setForm((now) => ({ ...now, byPod: checked }));
            }}
          />
          {tr('kube.logSearchForm.groupByPod')}
        </label>
        <span className="kube-tree-summary">
          {richText('kube.logSearchForm.targetPods', {
            value1: targetCount.toLocaleString('en-US'),
            value2:
              targetCount > MAX_PODS &&
              tr('kube.logSearchForm.searchOnlyThePreviousEntries', { MAX_PODS }),
          })}
        </span>
      </div>
    </>
  );
}
