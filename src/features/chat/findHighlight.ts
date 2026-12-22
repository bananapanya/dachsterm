/**
 * Marks the found words in the conversation as it is drawn, with the CSS highlight of the name
 * below (`chatThread.css`). Nothing in the page is changed for it, so a reply's Markdown stays as
 * it was rendered. A WebView without the highlight API marks only the entry (`chat-found`).
 */
const name = 'chat-find';
/** More marks than anyone looks at, and each costs on every drawing. */
const most = 2000;

// One highlight is shared by every chat pane in the window, so each pane keeps its own ranges.
const panes = new Map<object, Range[]>();

const supported = () => typeof CSS !== 'undefined' && 'highlights' in CSS;

function publish() {
  const ranges = [...panes.values()].flat();
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
  else CSS.highlights.delete(name);
}

/** Marks `query` in the text under `root` for `pane`, in place of what it marked before. */
export function markFound(pane: object, root: Element, query: string) {
  if (!supported()) return;
  const wanted = query.trim().toLowerCase();
  const ranges: Range[] = [];
  if (wanted) {
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
    for (let node = walker.nextNode(); node && ranges.length < most; node = walker.nextNode()) {
      const text = node.nodeValue ?? '';
      const lowered = text.toLowerCase();
      // A letter whose lower case is longer would put every mark after it in the wrong place.
      if (lowered.length !== text.length) continue;
      for (
        let at = lowered.indexOf(wanted);
        at >= 0 && ranges.length < most;
        at = lowered.indexOf(wanted, at + wanted.length)
      ) {
        const range = document.createRange();
        range.setStart(node, at);
        range.setEnd(node, at + wanted.length);
        ranges.push(range);
      }
    }
  }
  if (ranges.length) panes.set(pane, ranges);
  else panes.delete(pane);
  publish();
}

export function clearFound(pane: object) {
  if (!supported() || !panes.delete(pane)) return;
  publish();
}
