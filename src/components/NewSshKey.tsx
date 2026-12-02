import { tr } from '../lib/i18n';
import { lazy, Suspense, useState, type ComponentProps } from 'react';
import type { GeneratedKey } from './SshKeyDialog';

const SshKeyDialog = lazy(() => import('./SshKeyDialog'));

/** The key dialog, loaded the first time it opens. */
export function LazySshKeyDialog(props: ComponentProps<typeof SshKeyDialog>) {
  return (
    <Suspense fallback={null}>
      <SshKeyDialog {...props} />
    </Suspense>
  );
}

/** Beside a key path or key list in a form: makes a key and hands its path to that field. */
export function NewSshKeyButton({
  disabled,
  created,
}: {
  disabled?: boolean;
  created: (key: GeneratedKey) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        title={tr('components.newSshKey.generateNewSshKey')}
        disabled={disabled}
        onClick={() => setOpen(true)}
      >
        {tr('components.newSshKey.newKey')}
      </button>
      {open && <LazySshKeyDialog close={() => setOpen(false)} created={created} />}
    </>
  );
}
