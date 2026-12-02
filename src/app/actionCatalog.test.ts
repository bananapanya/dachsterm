// @vitest-environment jsdom
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import type { TerminalSession } from '../features/terminal/session';
import {
  actionEntries,
  actionFor,
  keyLabel,
  shortcutRows,
  type ActionContext,
  type KeyBinding,
} from './actionCatalog';
import { appShortcut, type AppShortcut } from './appShortcuts';
import { ShortcutList } from './ShortcutList';
import type { Side } from './workspaceLayout';

// `satisfies Record<…>` fails to build when a shortcut or a side is added without a line here.
const names = {
  fullscreen: true,
  moveFocus: true,
  zoom: true,
  local: true,
  newConnection: true,
  sidebar: true,
  terminalSearch: true,
  sessionSearch: true,
  files: true,
  inputScope: true,
  splitRight: true,
  server: true,
  review: true,
  commands: true,
  tunnels: true,
  help: true,
  nextAgent: true,
  chat: true,
  palette: true,
  settings: true,
} satisfies Record<AppShortcut['name'], true>;
const sides = { left: true, right: true, top: true, bottom: true } satisfies Record<Side, true>;
const everyShortcut: AppShortcut[] = (Object.keys(names) as AppShortcut['name'][]).flatMap(
  (name): AppShortcut[] =>
    name === 'moveFocus'
      ? (Object.keys(sides) as Side[]).map((side) => ({ name, side }))
      : [{ name } as AppShortcut],
);

const keyed = actionEntries.filter((entry) => entry.keys);
const press = (keys: KeyBinding, meta = false) => ({
  code: keys.code,
  ctrlKey: !keys.plain && !meta,
  metaKey: !keys.plain && meta,
  shiftKey: !!keys.shift,
  altKey: !!keys.alt,
});

describe('action catalog', () => {
  it('has one entry for every app shortcut', () => {
    for (const shortcut of everyShortcut) {
      const matching = actionEntries.filter(
        (entry) => entry.shortcut && JSON.stringify(entry.shortcut) === JSON.stringify(shortcut),
      );
      expect(matching, JSON.stringify(shortcut)).toHaveLength(1);
      expect(actionFor(shortcut)).toBe(matching[0]);
    }
    expect(actionEntries.filter((entry) => entry.shortcut)).toHaveLength(everyShortcut.length);
  });

  it('gives each entry its own id and each key one action', () => {
    expect(new Set(actionEntries.map((entry) => entry.id)).size).toBe(actionEntries.length);
    const keys = keyed.map(({ keys }) => keyLabel(keys!) + JSON.stringify(keys));
    expect(new Set(keys).size).toBe(keyed.length);
    // A key held with Ctrl or with Command reaches its own entry, never an earlier one.
    for (const entry of keyed)
      for (const meta of [false, true])
        expect(appShortcut(press(entry.keys!, meta)), entry.id).toBe(entry.shortcut);
  });

  it('leaves the keys the terminal and the window own alone', () => {
    for (const { keys } of keyed) {
      // Copy and paste with Shift, Command+W closing a tab, and the shell's own Ctrl keys.
      expect(keys!.shift && ['KeyC', 'KeyV'].includes(keys!.code)).toBeFalsy();
      expect(keys!.code).not.toBe('KeyW');
      expect(keys!.plain || keys!.shift || keys!.alt || keys!.code === 'Comma').toBeTruthy();
    }
  });

  it('builds the shortcut list from the catalog', () => {
    const rows = shortcutRows();
    for (const entry of keyed) {
      const covering = rows.filter((row) => (row.actions as readonly string[]).includes(entry.id));
      expect(covering, entry.id).toHaveLength(1);
      if (covering[0].actions.length === 1) {
        expect(covering[0].title).toBe(entry.title);
        expect(covering[0].keys).toBe(keyLabel(entry.keys!));
      }
    }
    const html = renderToStaticMarkup(createElement(ShortcutList));
    for (const row of rows) expect(html).toContain(`<dt>${row.title}</dt>`);
    expect(html.match(/<dt>/g)).toHaveLength(rows.length);
  });

  it('runs an action only when nothing blocks it', () => {
    const split = vi.fn();
    const context = {
      narrow: false,
      selected: undefined,
      workspace: { groupCount: 1, focusedGroup: { id: 'g' } },
      split,
    } as unknown as ActionContext;
    const entry = actionFor({ name: 'splitRight' })!;
    expect(entry.blocked?.(context)).toBeTruthy();
    expect(actionFor({ name: 'zoom' })!.blocked?.(context)).toBeTruthy();
    expect(actionFor({ name: 'terminalSearch' })!.blocked?.(context)).toBeTruthy();
    const session = { kind: 'ssh' } as TerminalSession;
    const ready = { ...context, selected: session };
    expect(entry.blocked?.(ready)).toBeNull();
    expect(entry.blocked?.({ ...ready, narrow: true })).toBeTruthy();
    entry.run(ready);
    expect(split).toHaveBeenCalledWith(session, { groupId: 'g', side: 'right' });
  });
});
