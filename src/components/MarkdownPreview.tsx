import { tr } from '../lib/i18n';
import { useLayoutEffect, useRef, useState, type KeyboardEvent, type MouseEvent } from 'react';
import { call, errorText } from '../lib/ipc';
import { renderMarkdown } from '../lib/markdown';
import { Dialog } from './Dialog';
import './markdown.css';

const externalOf = (target: EventTarget) =>
  (target as Element).closest?.('[data-external]')?.getAttribute('data-external') ?? null;

/** How long a copy button says it copied. */
const copiedMs = 1500;

/** A button on each code block that copies it. It is made here, never read from the document. */
function addCopyButtons(root: HTMLElement) {
  for (const block of Array.from(root.querySelectorAll('pre'))) {
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'markdown-copy';
    button.textContent = tr('common.copy');
    block.append(button);
  }
}

async function copyBlock(button: HTMLElement) {
  const block = button.closest('pre');
  // The button is inside the block, and its own word is not part of the code.
  const text = block?.querySelector('code')?.textContent ?? '';
  try {
    await call('clipboard_write_text', { text });
  } catch {
    // Nothing was copied, and the button going on saying "copy" says so.
    return;
  }
  button.textContent = tr('components.markdownPreview.copied');
  setTimeout(() => {
    // Drawn again since, the button is gone and a new one says "copy".
    if (button.isConnected) button.textContent = tr('common.copy');
  }, copiedMs);
}

/**
 * Rendered Markdown: a Markdown file's preview, and an agent's replies in a chat. Links open in the
 * browser only after the user agrees. `className` places it: the file tab's fills its tab.
 */
export default function MarkdownPreview({
  text,
  className = 'markdown-preview',
  copyCode = false,
}: {
  text: string;
  className?: string;
  /** Puts a copy button on each code block, as a chat's replies have. */
  copyCode?: boolean;
}) {
  const host = useRef<HTMLDivElement>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const [error, setError] = useState('');
  useLayoutEffect(() => {
    const element = host.current;
    if (!element) return;
    element.replaceChildren(renderMarkdown(text));
    if (copyCode) addCopyButtons(element);
  }, [text, copyCode]);
  const ask = (event: MouseEvent | KeyboardEvent) => {
    const copy = (event.target as Element).closest?.<HTMLElement>('.markdown-copy');
    // Its own Enter and Space arrive as a click as well.
    if (copy) return event.type === 'click' ? void copyBlock(copy) : undefined;
    const url = externalOf(event.target);
    if (!url) return;
    event.preventDefault();
    setError('');
    setAsking(url);
  };
  async function open(url: string) {
    try {
      await call('url_open', { url });
      setAsking(null);
    } catch (e) {
      setError(errorText(e));
    }
  }
  return (
    <>
      <div
        ref={host}
        className={`markdown ${className}`}
        onClick={ask}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') ask(e);
        }}
      />
      {asking !== null && (
        <Dialog
          title={tr('components.markdownPreview.openInBrowser')}
          size="small"
          close={() => setAsking(null)}
        >
          <p className="markdown-open-url">{asking}</p>
          {error && <p role="alert">{error}</p>}
          <div className="form-actions">
            <button autoFocus onClick={() => setAsking(null)}>
              {tr('common.cancel')}
            </button>
            <button className="primary" onClick={() => void open(asking)}>
              {tr('common.open')}
            </button>
          </div>
        </Dialog>
      )}
    </>
  );
}
