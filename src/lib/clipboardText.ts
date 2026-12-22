import { call, desktop } from './ipc';

/**
 * The clipboard's text for a paste the user asked for. The app reads it itself: on macOS the web
 * view answers `readText` with a "Paste" bubble of its own, or refuses it. The web view is asked
 * only where the app could not read.
 */
export async function clipboardText(): Promise<string> {
  if (desktop) {
    try {
      return await call<string>('clipboard_read_text');
    } catch {
      // The web view may still have it, and its own error is the one to show.
    }
  }
  return navigator.clipboard.readText();
}
