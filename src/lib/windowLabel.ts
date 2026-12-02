/**
 * The labels `windows.rs` gives independent terminal windows. Events from those windows carry one,
 * and any page in the app could emit the same event names, so a label is checked before use.
 */
export const detachedWindowLabel = /^terminal-[A-Za-z0-9_-]{1,96}$/;

export const mainWindowLabel = 'main';

/** The independent window `windows.rs` opens for a terminal connection. */
export const terminalWindowLabel = (connectionId: string) => `terminal-${connectionId}`;
