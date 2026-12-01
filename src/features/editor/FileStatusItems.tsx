import { onLocaleChange, tr } from '../../lib/i18n';
import { useState } from 'react';
import { anchorBelow, ContextMenu, type MenuPoint } from '../../components/ContextMenu';
import type { Indent, LineBreak } from './editorTypes';
import { useFileStatus } from './fileStatus';

const encodings = [
  ['utf-8', 'UTF-8'],
  ['euc-kr', 'CP949 / EUC-KR'],
  ['shift_jis', 'Shift_JIS'],
  ['gbk', 'GBK'],
  ['big5', 'Big5'],
  ['windows-1252', 'Windows-1252'],
] as const;

const encodingNames: Record<string, string> = {
  ...Object.fromEntries(encodings),
  'utf-8-bom': 'UTF-8 BOM',
  'utf-16le': 'UTF-16 LE',
  'utf-16be': 'UTF-16 BE',
};

const lineBreaks: readonly LineBreak[] = ['LF', 'CRLF'];
function buildIndents(): readonly (readonly [Indent, string])[] {
  return [
    [{ tabs: true, size: 4 }, tr('editor.fileStatusItems.tab')],
    [{ tabs: false, size: 2 }, tr('editor.fileStatusItems.2Spaces')],
    [{ tabs: false, size: 4 }, tr('editor.fileStatusItems.4Spaces')],
  ];
}
let indents = buildIndents();
onLocaleChange(() => {
  indents = buildIndents();
});

type OpenMenu = { kind: 'encoding' | 'lineBreak' | 'indent'; at: MenuPoint };

/** The focused file tab's encoding, line ending, indentation and language. */
export function FileStatusItems({ id }: { id: string }) {
  const status = useFileStatus(id);
  const [menu, setMenu] = useState<OpenMenu | null>(null);
  if (!status) return null;
  const encoding = encodingNames[status.encoding] ?? status.encoding;
  const { setLineBreak, setIndent } = status;
  const close = () => setMenu(null);
  return (
    <span className="status-file" aria-label={tr('editor.fileStatusItems.fileInfo')}>
      <button
        className="status-tag"
        title={tr('editor.fileStatusItems.reopenWithDifferentEncoding')}
        aria-haspopup="menu"
        onClick={(e) => setMenu({ kind: 'encoding', at: anchorBelow(e.currentTarget) })}
      >
        {encoding}
      </button>
      {setLineBreak ? (
        <button
          className="status-tag"
          title={tr('editor.fileStatusItems.lineEndingChange')}
          aria-haspopup="menu"
          onClick={(e) => setMenu({ kind: 'lineBreak', at: anchorBelow(e.currentTarget) })}
        >
          {status.eol === '혼합'
            ? tr('editor.fileText.mixedLineEndings')
            : status.eol === '없음'
              ? tr('common.none')
              : status.eol}
        </button>
      ) : (
        <span className="status-tag" title={tr('editor.fileStatusItems.lineEndings')}>
          {status.eol === '혼합'
            ? tr('editor.fileText.mixedLineEndings')
            : status.eol === '없음'
              ? tr('common.none')
              : status.eol}
        </span>
      )}
      {setIndent ? (
        <button
          className="status-tag"
          title={tr('editor.fileStatusItems.indentationChanged')}
          aria-haspopup="menu"
          onClick={(e) => setMenu({ kind: 'indent', at: anchorBelow(e.currentTarget) })}
        >
          {status.indent}
        </button>
      ) : (
        <span className="status-tag" title={tr('editor.fileStatusItems.indentation')}>
          {status.indent}
        </span>
      )}
      <span className="status-tag" title={tr('settings.language')}>
        {status.language === 'plaintext'
          ? tr('editor.fileStatusItems.normalText')
          : status.language}
      </span>
      {menu?.kind === 'encoding' && (
        <ContextMenu
          label={tr('editor.fileStatusItems.encodingSelection')}
          at={menu.at}
          close={close}
          items={encodings.map(([value, label]) => ({
            label,
            disabled: value === status.encoding,
            run: () => status.chooseEncoding(value),
          }))}
        />
      )}
      {menu?.kind === 'lineBreak' && setLineBreak && (
        <ContextMenu
          label={tr('editor.fileStatusItems.lineEndingSelection')}
          at={menu.at}
          close={close}
          items={lineBreaks.map((value) => ({
            label: value,
            disabled: value === status.eol,
            run: () => setLineBreak(value),
          }))}
        />
      )}
      {menu?.kind === 'indent' && setIndent && (
        <ContextMenu
          label={tr('editor.fileStatusItems.indentationSelection')}
          at={menu.at}
          close={close}
          items={indents.map(([value, label]) => ({
            label,
            disabled: label === status.indent,
            run: () => setIndent(value),
          }))}
        />
      )}
    </span>
  );
}
