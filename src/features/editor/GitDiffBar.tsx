import type { RefObject } from 'react';
import { Icon } from '../../components/Icon';
import { tr } from '../../lib/i18n';
import { ViewSwitch } from './TextDocument';
import type { GitDiffLayout } from './gitFileDiff';
import './gitDiffBar.css';

export function GitDiffBar({
  bar,
  path,
  name,
  mode,
  count,
  go,
  change,
}: {
  bar: RefObject<HTMLDivElement | null>;
  path: string;
  name: string;
  mode: GitDiffLayout;
  count: number;
  go: (direction: 'previous' | 'next') => void;
  change: (mode: GitDiffLayout) => void;
}) {
  const previous = tr('editor.gitChanges.previous');
  const next = tr('editor.gitChanges.next');
  const folder = path.slice(0, path.length - name.length);
  return (
    <div className="git-diff-bar" ref={bar}>
      <div className="git-diff-path" title={path}>
        <span>{folder}</span>
        <strong>{name}</strong>
      </div>
      <div className="git-diff-navigation">
        <span>{tr('editor.gitDiffPane.changeCount', { count })}</span>
        <button
          type="button"
          disabled={!count}
          aria-label={previous}
          title={previous}
          onClick={() => go('previous')}
        >
          <Icon name="chevron" size={14} />
        </button>
        <button
          type="button"
          disabled={!count}
          aria-label={next}
          title={next}
          onClick={() => go('next')}
        >
          <Icon name="chevron" size={14} />
        </button>
      </div>
      <ViewSwitch
        label={tr('editor.gitDiffPane.diffViewMode')}
        value={mode}
        options={[
          ['auto', tr('editor.gitDiffPane.autoLayout')],
          ['split', tr('editor.gitDiffPane.leftRight')],
          ['inline', tr('editor.gitDiffPane.oneLine')],
        ]}
        change={change}
      />
    </div>
  );
}
