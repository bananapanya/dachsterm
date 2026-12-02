import { tr } from '../lib/i18n';
import { lazy, Suspense, type ComponentProps } from 'react';
import { PlainTab } from './GroupTabBar';

const TerminalPreview = lazy(() =>
  import('../features/terminal/TerminalPreview').then((m) => ({ default: m.TerminalPreview })),
);

/** The terminal colour preview tab: no connection behind it. */
export function TerminalPreviewCell({ theme }: ComponentProps<typeof TerminalPreview>) {
  return (
    <div className="preview-wrap">
      <div className="preview-notice">
        {tr('app.terminalPreviewCell.colorAndKoreanRenderingPreview')}
      </div>
      <Suspense fallback={<p>{tr('app.terminalPreviewCell.preparingTerminal')}</p>}>
        <TerminalPreview theme={theme} />
      </Suspense>
    </div>
  );
}

/** Its tab: nothing to connect or save, so closing only takes it away. */
export function PreviewTab({
  tabKey,
  active,
  select,
  close,
}: {
  tabKey: string;
  active: boolean;
  select: () => void;
  close: (key: string) => void;
}) {
  return (
    <PlainTab
      tabKey={tabKey}
      title={tr('app.terminalPreviewCell.terminalPreview')}
      active={active}
      select={select}
      close={() => close(tabKey)}
    />
  );
}
