import { Icon } from '../../components/Icon';
import { useTranslation } from '../../lib/i18n';
import type { Candidate } from './useAddressCompletion';

/** The address bar's suggestions under its input. Option ids are `${id}-${index}`. */
export function AddressCandidates({
  id,
  items,
  active,
  pick,
}: {
  id: string;
  items: readonly Candidate[];
  active: number;
  pick: (text: string) => void;
}) {
  const t = useTranslation();
  if (!items.length) return null;
  return (
    <ul
      id={id}
      role="listbox"
      aria-label={t('sftp.addressBar.candidates')}
      className="address-candidates"
    >
      {items.map((item, i) => (
        <li
          key={item.text}
          id={`${id}-${i}`}
          role="option"
          aria-selected={i === active}
          // The input keeps focus, or leaving it would end the edit.
          onMouseDown={(e) => e.preventDefault()}
          onClick={() => pick(item.text)}
        >
          <Icon name={item.entry && !item.entry.directory ? 'file' : 'folder'} size={13} />
          <span>{item.label}</span>
        </li>
      ))}
    </ul>
  );
}
