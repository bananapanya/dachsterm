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
  environments: [
    {
      name: 'dev',
      production: false,
      variables: [
        { name: 'host', value: 'localhost' },
        { name: 'access', secret: true, hasSecret: true },
      ],
    },
    { name: 'prod', production: true, variables: [{ name: 'host', value: 'example.test' }] },
  ],
  globals: [],
  collection: [],
  folder: [],
  revision: '1',
};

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
      if (command === 'api_variable_state') return structuredClone(variables);
      if (command === 'api_variable_reveal') return 'fixture value';
      if (command === 'api_variable_save') {
        if (args.revision !== variables.revision) throw new Error('conflict');
        variables = {
          ...variables,
          revision: String(Number(variables.revision) + 1),
          environments: variables.environments.map((e) =>
            e.name === args.environment
              ? {
                  ...e,
                  variables: structuredClone(args.variables as EnvRow[]),
                  production: !!args.production,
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
          timeline: [],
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
const { default: VariablePane } = await import('../../../src/features/api/variables/VariablePane');
const { default: ApiWorkspacePane } = await import('../../../src/app/ApiWorkspacePane');
applyTheme(getCurrentTheme());
function Fixture() {
  const [dirty, setDirty] = useState(false);
  const [env, setEnv] = useState(false);
  return (
    <div style={{ height: '85vh', width: '100%' }} data-dirty={dirty}>
      {env ? (
        <VariablePane root={root} path="" active onDirtyChange={setDirty} />
      ) : (
        <ApiWorkspacePane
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
