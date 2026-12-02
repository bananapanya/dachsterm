import { useEffect, useState } from 'react';
import { tr } from '../../../lib/i18n';
import { FileTabBar } from '../TextDocument';
import { columnName, readWorkbook, sheetLimits, type Sheet } from './sheetModel';
import type { ViewerProps } from './viewer';
import './preview.css';

function Grid({ sheet }: { sheet: Sheet }) {
  if (!sheet.rows.length)
    return (
      <p className="preview-note">
        {tr(sheet.clipped ? 'editor.sheetView.sheetTooLarge' : 'editor.sheetView.emptySheet')}
      </p>
    );
  const columns = Array.from({ length: sheet.columns }, (_, index) => index);
  return (
    <table className="preview-sheet">
      <thead>
        <tr>
          <th aria-hidden="true" />
          {columns.map((column) => (
            <th key={column} scope="col">
              {columnName(column)}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {sheet.rows.map((row, at) => (
          <tr key={at}>
            <th scope="row">{at + 1}</th>
            {columns.map((column) => (
              <td key={column}>{row[column]}</td>
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** A spreadsheet's stored values, one sheet at a time. Nothing in it is worked out or run. */
export default function SheetView({ bytes, path, actions, fail }: ViewerProps) {
  const [sheets, setSheets] = useState<Sheet[] | null>(null);
  const [active, setActive] = useState(0);
  useEffect(() => {
    let alive = true;
    readWorkbook(bytes).then(
      (read) => {
        if (alive) setSheets(read);
      },
      () => {
        if (alive) fail(tr('editor.sheetView.couldNotReadWorkbook'));
      },
    );
    return () => {
      alive = false;
    };
  }, [bytes, fail]);
  if (!sheets)
    return (
      <div className="editor-loading" role="status">
        {tr('editor.sheetView.openingWorkbook')}
      </div>
    );
  const sheet = sheets[Math.min(active, sheets.length - 1)];
  return (
    <>
      <FileTabBar path={path}>
        <span className="preview-count">{tr('editor.sheetView.valuesOnly')}</span>
        {actions}
      </FileTabBar>
      {sheet.clipped && sheet.rows.length > 0 && (
        <p className="file-tab-banner" role="status">
          {tr('editor.sheetView.showingOnlyTheFirst', {
            rows: sheetLimits.rows.toLocaleString(),
            columns: sheetLimits.columns,
          })}
        </p>
      )}
      <div className="preview-flow">
        <Grid sheet={sheet} />
      </div>
      <div className="preview-sheets" role="tablist" aria-label={tr('editor.sheetView.sheets')}>
        {sheets.map((item, index) => (
          <button
            key={index}
            type="button"
            role="tab"
            aria-selected={item === sheet}
            onClick={() => setActive(index)}
          >
            {item.name}
          </button>
        ))}
      </div>
    </>
  );
}
