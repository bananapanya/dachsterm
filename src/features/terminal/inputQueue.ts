import { tr } from '../../lib/i18n';
import { errorText } from '../../lib/ipc';

const maxQueued = 65536;
const maxMessage = 4096;

type Host = {
  /** One IPC message to the terminal's backend. `group` lets it reach the input group. */
  send: (data: string, group: boolean) => Promise<unknown>;
  notice: (message: string) => void;
  disposed: () => boolean;
};

/**
 * Typed and pasted text on its way to the backend, sent in order. Both the queue and each IPC
 * message are bounded, and a message never splits a surrogate pair.
 */
type Part = { data: string; group: boolean };

export class InputQueue {
  private queue: Part[] = [];
  private sending = false;
  constructor(private readonly host: Host) {}
  clear() {
    this.queue = [];
  }
  /** `group` is true only for what the user typed or pasted. */
  push(data: string, group: boolean) {
    if (this.queue.reduce((n, part) => n + part.data.length, 0) + data.length > maxQueued) {
      this.host.notice(tr('terminal.inputQueue.pasteShouldBeSplitInto'));
      return;
    }
    let chunk = '';
    for (const character of data) {
      chunk += character;
      if (chunk.length >= maxMessage) {
        this.queue.push({ data: chunk, group });
        chunk = '';
      }
    }
    if (chunk) this.queue.push({ data: chunk, group });
    void this.flush();
  }
  private async flush() {
    if (this.sending) return;
    this.sending = true;
    try {
      while (this.queue.length && !this.host.disposed()) {
        const { data, group } = this.queue.shift()!;
        await this.host.send(data, group);
      }
    } catch (e) {
      this.queue = [];
      this.host.notice(errorText(e));
    } finally {
      this.sending = false;
    }
  }
}
