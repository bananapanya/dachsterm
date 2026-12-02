/**
 * The labels the backend gives independent windows: a terminal's (`windows.rs`) or a chat's
 * (`chat/window.rs`, AC.4). Events from those windows carry one, and any page in the app could emit
 * the same event names, so a label is checked before use.
 */
export const detachedWindowLabel = /^(terminal|chat)-[A-Za-z0-9_-]{1,96}$/;

export const mainWindowLabel = 'main';

/** The independent window `windows.rs` opens for a terminal connection. */
export const terminalWindowLabel = (connectionId: string) => `terminal-${connectionId}`;
