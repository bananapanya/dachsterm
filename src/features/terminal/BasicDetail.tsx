import { exampleCommand } from './commandPlaceholders';
import { richText, tr } from '../../lib/i18n';
import { useState } from 'react';
import { placeholders } from './commandItems';
import type { CommandExample } from './guideData';

/** A built-in command: shown with the parts to replace, copied as is, never typed in for the user. */
export function BasicDetail({
  command,
  toSnippet,
}: {
  command: CommandExample;
  toSnippet: () => void;
}) {
  const [message, setMessage] = useState('');
  async function copy() {
    try {
      await navigator.clipboard.writeText(command.command);
      setMessage(tr('terminal.basicDetail.copiedPasteItIntoThe'));
    } catch {
      setMessage(tr('terminal.basicDetail.failedToCopyToClipboard'));
    }
  }
  return (
    <div className="cmd-detail">
      <header className="cmd-detail-head">
        <div>
          <h3>{command.title}</h3>
          <div className="cmd-chips">
            <span className="cmd-chip">{command.group}</span>
            <span className="cmd-chip">GNU/Linux</span>
          </div>
        </div>
      </header>
      <section className="cmd-block" aria-label={tr('terminal.basicDetail.command')}>
        <h4>{tr('terminal.basicDetail.command')}</h4>
        <pre className="cmd-code">
          {command.command
            .split(placeholders)
            .map((part, i) => (i % 2 ? <mark key={i}>{part}</mark> : part))}
        </pre>
        <p className="cmd-hint">{tr('terminal.basicDetail.replaceTheHighlightedPartTo')}</p>
        {command.note && <p className="cmd-note">{command.note}</p>}
      </section>
      <details className="cmd-help">
        <summary>{tr('terminal.basicDetail.quotesFilterResultsAndEnvironment')}</summary>
        <p>
          {richText('terminal.basicDetail.contentInsideSingleQuotesIs', {
            value1: <code>{exampleCommand("grep -F -- 'it'\\''s' '{filename}'")}</code>,
          })}
        </p>
        <p>{tr('terminal.basicDetail.noOutputMeansNoMatch')}</p>
      </details>
      <footer className="cmd-actions">
        <p role="status" className="cmd-message">
          {message}
        </p>
        <button onClick={toSnippet}>{tr('terminal.basicDetail.saveToMySnippets')}</button>
        <button
          className="primary"
          aria-label={tr('terminal.basicDetail.copy', { title: command.title })}
          onClick={() => void copy()}
        >
          {tr('common.copy')}
        </button>
      </footer>
    </div>
  );
}
