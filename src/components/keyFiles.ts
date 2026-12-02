import { tr } from '../lib/i18n';
import type { ForwardKey } from '../lib/ipc';

/** What `ssh_key_info` returns: the public part of a key file only. */
export type KeyInfo = {
  path: string;
  name: string;
  algorithm: string;
  fingerprint: string | null;
  comment: string;
  encrypted: boolean;
};

/** The same limit `Profile::validate` enforces. */
export const MAX_FORWARD_KEYS = 8;

/** Why a path cannot be added, or null. The backend checks again on save. */
export function addProblem(keys: readonly ForwardKey[], path: string): string | null {
  if (!path) return tr('components.keyFiles.pleaseEnterAKeyFile');
  if (keys.length >= MAX_FORWARD_KEYS)
    return tr('components.keyFiles.upToKeysCanBe', { MAX_FORWARD_KEYS });
  if (keys.some((key) => key.path === path))
    return tr('components.keyFiles.keyFileAlreadyExistsIn');
  return null;
}

/** The file name a row shows before its details are read. */
export const fileName = (path: string) => path.split(/[\\/]/).filter(Boolean).pop() ?? path;

/** One row's details: an error from reading the file, or the algorithm and fingerprint. */
export function keyDetail(info: KeyInfo | string | undefined): string {
  if (info === undefined) return tr('components.keyFiles.verifying');
  if (typeof info === 'string') return info;
  if (!info.fingerprint) return tr('components.keyFiles.cannotReadPublicKeyPlease');
  return [
    info.algorithm,
    info.fingerprint,
    info.encrypted ? tr('components.keyFiles.passphraseRequired') : '',
  ]
    .filter(Boolean)
    .join(' · ');
}
