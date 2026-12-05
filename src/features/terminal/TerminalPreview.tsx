import { tr } from '../../lib/i18n';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { hasTransparentBackground, subscribeAppearance } from '../../themes/appearance';
import { Terminal } from '@xterm/xterm';
import { FitAddon } from '@xterm/addon-fit';
import '@xterm/xterm/css/xterm.css';
import {
  terminalColorOptions,
  terminalFontFamily,
  terminalTheme,
} from '../../themes/adapters/xterm';
import type { ThemeDefinition } from '../../themes/contract';
export function TerminalPreview({ theme }: { theme: ThemeDefinition }) {
  const transparent = useSyncExternalStore(subscribeAppearance, hasTransparentBackground);
  const host = useRef<HTMLDivElement>(null);
  const instance = useRef<Terminal | null>(null);
  useEffect(() => {
    const terminal = new Terminal({
      ...terminalColorOptions(theme),
      fontFamily: terminalFontFamily(theme),
      fontSize: 13,
      cursorBlink: false,
      disableStdin: true,
      scrollback: 500,
    });
    const fit = new FitAddon();
    terminal.loadAddon(fit);
    terminal.open(host.current!);
    instance.current = terminal;
    terminal.writeln(tr('terminal.terminalPreview.dachstermTerminalPreview'));
    terminal.writeln(tr('terminal.terminalPreview.koreanUtf8NotConnected'));
    for (const [code, label] of [
      [32, 'SUCCESS'],
      [34, 'INFO'],
      [33, 'WARNING'],
      [31, 'ERROR'],
    ] as const)
      terminal.writeln(tr('terminal.terminalPreview.m0mAnsiColorPreview', { code, label }));
    terminal.writeln('\r\n  16 ANSI colors');
    terminal.writeln(
      Array.from({ length: 16 }, (_, i) => `\x1b[${i < 8 ? 30 + i : 90 + i - 8}m Aa \x1b[0m`).join(
        '',
      ),
    );
    const observer = new ResizeObserver(() => {
      if (host.current?.clientWidth) fit.fit();
    });
    observer.observe(host.current!);
    return () => {
      observer.disconnect();
      terminal.dispose();
      instance.current = null;
    };
    // Instance lifetime is separate from theme updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (instance.current) {
      instance.current.options.theme = terminalTheme(theme, transparent);
      instance.current.options.fontFamily = terminalFontFamily(theme);
    }
  }, [theme, transparent]);
  return (
    <div
      className="terminal-preview"
      ref={host}
      aria-label={tr('terminal.terminalPreview.colorPreviewForDisconnectedTerminal')}
    />
  );
}
