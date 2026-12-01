/** Text given to the prompt box goes after what the user was writing, never in its place. */
export function appendDraft(typed: string, given: string) {
  const kept = typed.replace(/\s+$/, '');
  return kept ? `${kept}\n\n${given}` : given;
}

/**
 * Text handed to a chat's prompt box from elsewhere in the app (IX.5). Each text is given once:
 * at once when the box is on screen, otherwise when it is drawn. Nothing here sends it.
 */
export class DraftBox {
  private waiting: string[] = [];
  private box: ((text: string) => void) | null = null;

  offer(text: string) {
    if (this.box) this.box(text);
    else this.waiting.push(text);
  }

  /** The prompt box takes what waits and what comes later, until the returned function is run. */
  take(put: (text: string) => void) {
    this.box = put;
    this.waiting.splice(0).forEach(put);
    return () => {
      if (this.box === put) this.box = null;
    };
  }
}
