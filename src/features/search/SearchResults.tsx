import type { MouseEvent } from 'react';
import { FileTypeIcon } from '../../components/FileTypeIcon';
import { tr, type MessageKey } from '../../lib/i18n';
import { shownFiles, shownParts, type FileMatches, type NameHit } from './searchState';

/** Opens a found file: a preview on a click, pinned on a double click, at a line when given. */
type Open = (path: string, pinned: boolean, line?: number) => void;
/** The menu of a found file, at the pointer. */
type Menu = (path: string, at: { x: number; y: number }) => void;

const menuAt = (menu: Menu, path: string) => (event: MouseEvent) => {
  event.preventDefault();
  menu(path, { x: event.clientX, y: event.clientY });
};

function More({ hidden, text, more }: { hidden: number; text: MessageKey; more: () => void }) {
  if (hidden <= 0) return null;
  return (
    <button type="button" className="search-more" onClick={more}>
      {tr(text, { count: hidden.toLocaleString('ko-KR') })}
    </button>
  );
}

/** The files a name search found, `shown` of them at a time. */
export function NameResults({
  root,
  names,
  shown,
  more,
  open,
  menu,
}: {
  root: string;
  names: NameHit[];
  shown: number;
  more: () => void;
  open: Open;
  menu: Menu;
}) {
  if (!names.length) return null;
  return (
    <>
      <ul className="search-results" aria-label={tr('search.foundFiles')}>
        {names.slice(0, shown).map((hit) => {
          const { folder, name } = shownParts(root, hit.path);
          return (
            <li key={hit.path}>
              <button
                type="button"
                className="search-hit"
                title={hit.path}
                data-path={hit.path}
                onClick={() => open(hit.path, false)}
                onDoubleClick={() => open(hit.path, true)}
                onContextMenu={menuAt(menu, hit.path)}
              >
                <FileTypeIcon name={name} />
                <span className="search-hit-name">{name}</span>
                <span className="search-hit-folder">{folder}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <More hidden={names.length - shown} text="search.moreItems" more={more} />
    </>
  );
}

/** The lines a content search found, under their files, `shown` lines at a time. */
export function ContentResults({
  root,
  files,
  shown,
  more,
  open,
  menu,
}: {
  root: string;
  files: FileMatches[];
  shown: number;
  more: () => void;
  open: Open;
  menu: Menu;
}) {
  if (!files.length) return null;
  const { shown: drawn, hidden } = shownFiles(files, shown);
  return (
    <>
      <ul className="search-results" aria-label={tr('search.foundContent')}>
        {drawn.map((file) => {
          const { folder, name } = shownParts(root, file.path);
          const all = files.find((one) => one.path === file.path)?.lines.length ?? 0;
          return (
            <li key={file.path} className="search-file">
              <button
                type="button"
                className="search-hit"
                title={file.path}
                data-path={file.path}
                onClick={() => open(file.path, false)}
                onDoubleClick={() => open(file.path, true)}
                onContextMenu={menuAt(menu, file.path)}
              >
                <FileTypeIcon name={name} />
                <span className="search-hit-name">{name}</span>
                <span className="search-hit-folder">{folder}</span>
                <span className="search-line-count">{all.toLocaleString('ko-KR')}</span>
              </button>
              <ul className="search-lines" aria-label={tr('search.linesIn', { name })}>
                {file.lines.map((hit, index) => (
                  <li key={`${hit.line}:${index}`}>
                    <button
                      type="button"
                      className="search-line"
                      data-line={hit.line}
                      title={`${file.path}:${hit.line}`}
                      onClick={() => open(file.path, false, hit.line)}
                      onDoubleClick={() => open(file.path, true, hit.line)}
                      onContextMenu={menuAt(menu, file.path)}
                    >
                      <span className="search-line-number">{hit.line}</span>
                      <span className="search-line-text">{hit.text.trimStart()}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </li>
          );
        })}
      </ul>
      <More hidden={hidden} text="search.moreLines" more={more} />
    </>
  );
}
