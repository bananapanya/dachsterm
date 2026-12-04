type Key = Pick<KeyboardEvent, 'ctrlKey' | 'shiftKey' | 'altKey' | 'metaKey' | 'code'>;

/**
 * Plain Ctrl+V on Windows. A program reads a clipboard image only on its own key (Claude Code on
 * Windows answers Alt+V and ignores ^V), and a program in WSL or behind SSH cannot read this PC's
 * clipboard at all. So the key is left to the browser's paste, which tells what the clipboard
 * holds: an image without text is attached as a file, and anything else still sends ^V, which
 * shells and editors keep their own meaning for. macOS pastes with Cmd+V and keeps Ctrl+V as ^V.
 *
 * The browser fires the paste within the keydown's own task, so a key that is still waiting on a
 * later timer got no paste and is sent as ^V then.
 */
export class CtrlVPaste {
  private waiting = false;

  constructor(private readonly sendKey: () => void) {}

  /** True when the key is held for the paste event and xterm must not send it. */
  keydown(event: Key, mac: boolean) {
    if (mac || !event.ctrlKey || event.shiftKey || event.altKey || event.metaKey) return false;
    if (event.code !== 'KeyV') return false;
    this.waiting = true;
    setTimeout(() => {
      if (this.take()) this.sendKey();
    }, 0);
    return true;
  }

  /**
   * For a paste event: `image` when it came from Ctrl+V with only an image to attach, `key` when it
   * came from Ctrl+V otherwise (^V has been sent), and null for any other paste.
   */
  paste(imageOnly: boolean): 'image' | 'key' | null {
    if (!this.take()) return null;
    if (imageOnly) return 'image';
    this.sendKey();
    return 'key';
  }

  private take() {
    const waiting = this.waiting;
    this.waiting = false;
    return waiting;
  }
}
