/** Keeps incomplete characters across SSH frames; ANSI escape bytes remain unchanged. */
export class TerminalDecoder {
  private decoder: TextDecoder;
  constructor(label = 'utf-8') {
    this.decoder = new TextDecoder(label);
  }
  push(bytes: number[] | Uint8Array) {
    const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    return this.decoder.decode(data, { stream: true });
  }
  finish() {
    return this.decoder.decode();
  }
}
