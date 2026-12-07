import type { MockSnapshot, Spec } from '../../../src/features/api/mock/model';

type Entry = { snapshot: MockSnapshot; live: { port: number; count: number } | null };
const entries = new Map<string, Map<string, Entry>>();

export function mockRegistry(
  command: string,
  args: { root: string; name: string; document?: unknown },
) {
  let services = entries.get(args.root);
  if (!services) {
    services = new Map();
    entries.set(args.root, services);
  }
  if (command === 'api_mock_list')
    return [...services].map(([name, { snapshot, live }]) => ({
      name,
      live,
      protocol: snapshot.document.protocol,
      bind: snapshot.document.bind,
      port: snapshot.document.port,
      routeCount: snapshot.document.routes.length,
    }));
  if (command === 'api_mock_save') {
    const document = args.document as Spec;
    const snapshot: MockSnapshot = { document, revision: '1' };
    services.set(args.name, { snapshot, live: null });
    return { ...snapshot, name: args.name };
  }
  const entry = services.get(args.name);
  if (!entry) throw 'Mock not found';
  if (command === 'api_mock_read') return entry.snapshot;
  if (command === 'api_mock_start') {
    if (entry.snapshot.document.port === 9081) throw '포트 9081을 사용할 수 없습니다.';
    entry.live = { port: entry.snapshot.document.port || 31001, count: 0 };
    return;
  }
  if (command === 'api_mock_stop') entry.live = null;
  return (
    entry.live && {
      ...entry.live,
      origin: 'http://127.0.0.1:' + entry.live.port,
      remotePort: null,
      log: [],
    }
  );
}
