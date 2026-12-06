import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import type { RequestData, Snapshot } from '../../../src/features/api/request/model';
import type { HttpResponse } from '../../../src/features/api/response/types';
import '../../../src/app/styles.css';
const root = '/workspace/Orders',
  path = 'draft.req.json';
let snap: Snapshot = {
  document: { name: 'Orders', method: 'GET', url: 'https://example.test/orders?q=one' },
  revision: '1',
  inheritedHeaders: [],
  inheritedAuth: null,
};
let rev = 1;
const calls: { command: string; args: Record<string, unknown> }[] = [];
function responseBody() {
  const sample = new URLSearchParams(location.search).get('response');
  if (sample === 'large') {
    const detail = 'x'.repeat(384);
    const orders = Array.from({ length: 6000 }, (_, number) => ({ number, detail }));
    return { bytes: JSON.stringify(orders), mime: 'application/json' };
  }
  if (sample === 'xml') {
    const count = calls.filter((c) => c.command === 'api_send').length;
    // EUC-KR bytes for 주문. A resend changes the revision marker for the diff viewer.
    const label = String.fromCharCode(0xc1, 0xd6, 0xb9, 0xae);
    return {
      bytes: '<order><label>' + label + '</label>\n<revision>v' + count + '</revision></order>',
      mime: 'application/xml; charset=euc-kr',
    };
  }
  return { bytes: '{}', mime: 'application/json' };
}
Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    async invoke(command: string, args: Record<string, unknown>) {
      calls.push({ command, args });
      if (command === 'api_request_read') return structuredClone(snap);
      if (command === 'api_request_save') {
        if (args.revision !== snap.revision) return { status: 'conflict', snapshot: snap };
        snap = {
          ...snap,
          revision: String(++rev),
          document: structuredClone(args.document as RequestData),
        };
        return { status: 'saved', snapshot: snap };
      }
      if (command === 'api_send') {
        const request = args.request as RequestData;
        const { bytes, mime } = responseBody();
        const response: HttpResponse = {
          status: 200,
          reason: 'OK',
          elapsedMs: 5,
          size: bytes.length,
          truncated: false,
          tlsUnverified: false,
          bodyBase64: btoa(bytes),
          headers: [{ name: 'Content-Type', value: mime }],
          timeline: [],
          sent: { method: request.method, url: request.url, headers: [], body: '' },
        };
        return response;
      }
      throw new Error(command);
    },
  },
});
Object.defineProperty(window, 'requestFixture', {
  value: {
    calls,
    external(method: string) {
      snap = { ...snap, revision: String(++rev), document: { ...snap.document, method } };
      window.dispatchEvent(new Event('focus'));
    },
  },
});
const { default: ApiWorkspacePane } = await import('../../../src/app/ApiWorkspacePane');
applyTheme(getCurrentTheme());
function Fixture() {
  const [dirty, setDirty] = useState(false);
  return (
    <div style={{ height: '85vh', width: '100%' }} data-dirty={dirty}>
      <ApiWorkspacePane root={root} path={path} active onDirtyChange={setDirty} />
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
