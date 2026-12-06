import type { VariableState, EnvRow } from '../../../src/features/api/variables/state';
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
if (new URLSearchParams(location.search).has('schema')) {
  snap.document.body = {
    type: 'json',
    text: '{"qty":"many"}',
    schema: { type: 'object', properties: { qty: { type: 'integer' } } },
  };
}
let rev = 1;
let variables: VariableState = {
  collectionVerifyTls: !new URLSearchParams(location.search).has('skipTls'),
  environments: [
    {
      name: 'dev',
      production: false,
      variables: [
        { name: 'host', value: 'localhost' },
        { name: 'access', secret: true, hasSecret: true },
      ],
    },
    {
      name: 'prod',
      production: true,
      origin: 'local',
      variables: [{ name: 'host', value: 'example.test' }],
    },
  ],
  collectionOrigin: new URLSearchParams(location.search).get('origin') ?? '',
  globals: [],
  collection: [],
  folder: [],
  revision: '1',
};

const calls: { command: string; args: Record<string, unknown> }[] = [];
function responseBody() {
  const sample = new URLSearchParams(location.search).get('response');
  if (sample === 'fault')
    return {
      bytes:
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>Missing SKU</faultstring><detail><sku>9</sku></detail></s:Fault></s:Body></s:Envelope>',
      mime: 'text/xml',
    };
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
const callbacks = new Map<number, (event: unknown) => void>();
Object.defineProperty(window, 'isTauri', { value: true });
Object.defineProperty(window, '__TAURI_INTERNALS__', {
  value: {
    transformCallback(callback: (event: unknown) => void) {
      const id = callbacks.size + 1;
      callbacks.set(id, callback);
      return id;
    },
    async invoke(command: string, args: Record<string, unknown>) {
      const { onEvent, ...plain } = args;
      calls.push({ command, args: plain });
      if (command === 'net_connect') {
        callbacks.get((onEvent as { id: number }).id)?.({
          index: 0,
          message: { type: 'state', status: 'connected', message: '연결됨' },
        });
        return;
      }
      if (command === 'net_disconnect') return;
      if (command === 'api_variable_state') return structuredClone(variables);
      if (command === 'api_variable_reveal') return 'fixture value';
      if (command === 'api_variable_save') {
        if (args.revision !== variables.revision) throw new Error('conflict');
        variables = {
          ...variables,
          collectionOrigin:
            args.scope === 'collection' ? String(args.origin) : variables.collectionOrigin,
          revision: String(Number(variables.revision) + 1),
          environments: variables.environments.map((e) =>
            e.name === args.environment
              ? {
                  ...e,
                  variables: structuredClone(args.variables as EnvRow[]),
                  production: !!args.production,
                  origin: String(args.origin),
                }
              : e,
          ),
        };
        return;
      }
      if (command === 'api_resolve_preview') {
        const text = String(args.text);
        return {
          names: ['host', 'access'],
          tokens: [...text.matchAll(/\{\{(host|access|unknown)\}\}/g)].map((m) => ({
            start: m.index,
            end: m.index + m[0].length,
            expression: m[1],
            value: m[1] === 'host' ? 'localhost' : '••••',
            source: 'environment',
            error: m[1] === 'unknown' ? '정의되지 않은 변수' : null,
          })),
        };
      }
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
          timeline: [
            {
              url: request.url,
              status: 200,
              dnsMs: (args.source as { kind: string }).kind === 'remote' ? null : 0.5,
              connectMs: 1,
              tlsMs: 0,
              sendMs: 1,
              waitMs: 2,
              downloadMs: 1,
              reused: false,
              tlsVersion: null,
              certificate: null,
            },
          ],
          sent: { method: request.method, url: request.url, headers: [], body: '' },
        };
        if (new URLSearchParams(location.search).has('extract')) {
          response.extractionErrors = ['$.missing'];
          response.sensitive = true;
        }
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
const { blankProfile } = await import('../../../src/lib/ipc');
const profiles = [{ ...blankProfile(), id: 'web', name: '스테이징', host: 'web.example' }];
const access = { profiles, live: () => true, vaultReady: async () => true };
const { default: VariablePane } = await import('../../../src/features/api/variables/VariablePane');
const { default: ApiWorkspacePane } = await import('../../../src/app/ApiWorkspacePane');
applyTheme(getCurrentTheme());
function Fixture() {
  const [dirty, setDirty] = useState(false);
  const [env, setEnv] = useState(false);
  return (
    <div style={{ height: '85vh', width: '100%' }} data-dirty={dirty}>
      {env ? (
        <VariablePane profiles={profiles} root={root} path="" active onDirtyChange={setDirty} />
      ) : (
        <ApiWorkspacePane
          {...access}
          root={root}
          path={path}
          active
          onDirtyChange={setDirty}
          onEditEnvironment={() => setEnv(true)}
        />
      )}
    </div>
  );
}
createRoot(document.getElementById('root')!).render(<Fixture />);
