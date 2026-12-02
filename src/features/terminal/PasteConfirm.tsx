import { richText, tr } from '../../lib/i18n';
import { useMemo } from 'react';
import { describePaste } from './pastePreview';
import './paste.css';

export function PasteConfirm({
  text,
  reach = 1,
  cancel,
  confirm,
}: {
  text: string;
  /** Panes the paste goes to; above one while input reaches several panes. */
  reach?: number;
  cancel: () => void;
  confirm: () => void;
}) {
  const preview = useMemo(() => describePaste(text), [text]);
  const counts = [
    preview.lineBreaks > 0 &&
      tr('terminal.pasteConfirm.lineBreaks', { value1: preview.lineBreaks.toLocaleString() }),
    preview.hiddenCharacters > 0 &&
      tr('terminal.pasteConfirm.controlAndHiddenCharacters', {
        value1: preview.hiddenCharacters.toLocaleString(),
      }),
  ].filter(Boolean);
  return (
    <div className="trust-card paste-confirm" role="alert">
      <p>{tr('terminal.pasteConfirm.multipleLinesOrControlCharacters')}</p>
      {reach > 1 && (
        <p className="paste-reach">
          {richText('terminal.pasteConfirm.theSameContentIsBeing', {
            value1: (
              <strong>
                {richText('terminal.pasteConfirm.multipleInputModeWindows', { reach })}
              </strong>
            ),
          })}
        </p>
      )}
      <p className="paste-counts">{counts.join(' · ')}</p>
      <pre aria-label={tr('terminal.pasteConfirm.pasteContent')} tabIndex={0}>
        {preview.segments.map((segment, index) => {
          if (segment.kind === 'text') return segment.text;
          if (segment.kind === 'hidden') return <mark key={index}>{segment.label}</mark>;
          return (
            <span key={index}>
              <mark title={tr('terminal.pasteConfirm.lineEndings')}>↵</mark>
              {'\n'}
            </span>
          );
        })}
      </pre>
      {preview.omitted > 0 && (
        <p className="paste-omitted">
          {richText('terminal.pasteConfirm.evenCharactersNotShownIn', {
            value1: preview.omitted.toLocaleString(),
          })}
        </p>
      )}
      <div className="form-actions">
        <button onClick={cancel}>{tr('common.cancel')}</button>
        <button onClick={confirm}>{tr('terminal.pasteConfirm.executePaste')}</button>
      </div>
    </div>
  );
}
