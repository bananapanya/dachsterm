import { mockChanged } from './model';
import { call, desktop, errorText } from '../../../lib/ipc';
import { readSetting, saveSetting } from '../../../lib/saveSetting';
export type ResumeMock = {
  root: string;
  name: string;
  revision: string;
  environment: string;
  allowLan: boolean;
  allowUpstream: boolean;
};
const key = 'dachsterm.api.mock.resume';
function read(): ResumeMock[] {
  try {
    const data: unknown = JSON.parse(readSetting(key) ?? '[]');
    if (!Array.isArray(data)) return [];
    return data
      .filter(
        (v): v is ResumeMock =>
          !!v &&
          typeof v.root === 'string' &&
          typeof v.name === 'string' &&
          typeof v.revision === 'string' &&
          typeof v.environment === 'string' &&
          typeof v.allowLan === 'boolean' &&
          typeof v.allowUpstream === 'boolean',
      )
      .slice(0, 32);
  } catch {
    return [];
  }
}
export const remembered = (root: string, name: string) =>
  read().some((m) => m.root === root && m.name === name);
export function remember(root: string, name: string, config?: ResumeMock) {
  const next = read().filter((v) => v.root !== root || v.name !== name);
  if (config) next.push(config);
  saveSetting(key, JSON.stringify(next));
}
let restored = false;
export async function restoreMocks(report: (detail: string) => void) {
  if (!desktop || restored) return;
  restored = true;
  for (const entry of read()) {
    try {
      await call('api_mock_start', { root: entry.root, name: entry.name, options: entry });
      window.dispatchEvent(new Event(mockChanged));
    } catch (e) {
      report(entry.name + ' · ' + errorText(e));
    }
  }
}
