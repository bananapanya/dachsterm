import { checkSample, historicalChecks } from './api-check-sample';
import type { Cell, Message, Result } from '../../../src/features/api/runner/model';
import type { VariableState, EnvRow } from '../../../src/features/api/variables/state';
import { createRoot } from 'react-dom/client';
import { useState } from 'react';
import { applyTheme } from '../../../src/themes/adapters/css';
import { getCurrentTheme } from '../../../src/themes/store';
import type { RequestData, Snapshot } from '../../../src/features/api/request/model';
import type { HttpResponse } from '../../../src/features/api/response/types';
import { defaults as tcpDefaults } from '../../../src/features/api/tcp/model';
import { tcpCommands, workbenchConfig } from './api-tcp';
import '../../../src/app/workspaceGrid.css';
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
const tcpFixture = new URLSearchParams(location.search).has('tcp');
const tcpWorkbench = new URLSearchParams(location.search).has('tcpWorkbench');
const checkReview = new URLSearchParams(location.search).has('checkReview');
const invokeTcp = tcpCommands(
  new URLSearchParams(location.search).has('tcpConfigured'),
  tcpWorkbench,
  checkReview,
);
if (new URLSearchParams(location.search).has('checkSchemas')) {
  snap.document.responseSchemas = { '200': { type: 'object' } };
}
if (tcpFixture) {
  snap.document.name = 'Inventory TCP';
  snap.document.method = 'TCP';
  if (tcpWorkbench) snap.document.tcp = structuredClone(workbenchConfig);
  if (new URLSearchParams(location.search).has('tcpConfigured')) {
    snap.document.tcp = {
      ...tcpDefaults,
      port: 7000,
      tls: true,
      timeoutMs: 3500,
      encoding: 'cp949',
      framing: { kind: 'length', format: 'ascii', width: 5, includesHeader: true },
      sendLayout: 'OrderOut',
      receiveLayout: 'LegacyReceipt',
      correlation: 'orderId',
    };
  }
}
if (new URLSearchParams(location.search).has('variableRows')) {
  snap.document.variables = [{ name: 'token', value: 'v1', description: 'request' }];
  snap.document.preRequest = [{ name: 'nonce', value: 'v2', enabled: false }];
}
const headerTableSample = new URLSearchParams(location.search).has('headerTable');
if (headerTableSample) {
  snap.document.url = 'https://example.test/orders?limit=25&sort=created_at';
  snap.document.headers = [
    { name: 'Accept', value: 'application/json', description: 'JSON 응답' },
    { name: 'X-Client', value: 'desktop', description: '호출 앱' },
  ];
  snap.inheritedHeaders = [
    { name: 'Authorization', value: 'sample-masked-content' },
    { name: 'Accept-Language', value: 'ko-KR' },
  ];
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
  if (sample === 'orders')
    return {
      bytes:
        '[{"id":"ORD-17","amount":12.50,"item":{"sku":"A-3","units":2}}, {"id":"ORD-23","amount":9.00,"item":{"sku":"B-8","units":1}}]',
      mime: 'application/json',
    };
  if (sample === 'invalid') return { bytes: '{"incomplete":', mime: 'application/json' };
  if (sample === 'html')
    return {
      bytes:
        '<!doctype html><html><body><article><p>hello</p><pre>A  B</pre></article></body></html>',
      mime: 'text/html; charset=utf-8',
    };
  if (sample === 'fault' || sample === 'longFault')
    return {
      bytes:
        '<s:Envelope xmlns:s="http://schemas.xmlsoap.org/soap/envelope/"><s:Body><s:Fault><faultcode>s:Client</faultcode><faultstring>Missing SKU</faultstring><detail>' +
        '<sku>9</sku>'.repeat(sample === 'longFault' ? 200 : 1) +
        '</detail></s:Fault></s:Body></s:Envelope>',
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
const runState = new URLSearchParams(location.search).get('runState');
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
      if (command === 'api_collection_list') return [root];
      if (command === 'api_history') return [];
      if (command === 'api_tree') {
        const entries = [
          ['orders', '주문 조회', 'GET'],
          ['create', '주문 생성', 'POST'],
          ['detail', '상세 조회', 'GET'],
          ['change', '수량 변경', 'PATCH'],
        ];
        return {
          id: 'orders',
          name: 'Orders',
          items: entries.map(([path, name, method], seq) => ({
            path: path + '.req.json',
            name,
            method,
            seq,
            kind: 'request',
            children: [],
            error: null,
          })),
        };
      }
      if (command === 'api_runner_results') return [];
      if (command.startsWith('api_tcp_')) return invokeTcp(command, args);
      if (command === 'api_runner_start') {
        const steps = args.steps as { path: string }[];
        const { repeats } = args.options as { repeats: number };
        const report: Result = {
          id: String(args.id),
          timestamp: Date.now(),
          environment: '',
          requests: steps.map((step) => step.path),
          iterations: repeats,
          cancelled: false,
          cells: [],
        };
        const emit = callbacks.get((args.events as { id: number }).id);
        for (let iteration = 0; iteration < repeats; iteration++) {
          steps.forEach((step, n) => {
            const passed = runState !== 'mixed' || n !== 1;
            const cell: Cell = {
              iteration,
              step: n,
              passed,
              status: passed ? 200 : 503,
              elapsedMs: 32 + n * 9 + iteration,
              size: passed ? 186 : 42,
              checks: [{ label: 'HTTP 200', passed }],
              extractionErrors: 0,
            };
            const msg: Message = {
              cell,
              error: null,
              detail: {
                method: n === 1 ? 'POST' : 'GET',
                url: 'https://orders.test/' + step.path.split('.')[0],
                sent: 'Accept: application/json',
                received: passed ? '{"orders":12}' : '{"error":"temporarily unavailable"}',
              },
            };
            emit?.({ index: report.cells.length, message: msg });
            report.cells.push(cell);
          });
        }
        return report;
      }
      if (command === 'api_request_read' && runState === 'invalid')
        return {
          ...snap,
          document: {
            ...snap.document,
            checks: [{ target: 'status', op: 'eq', expected: '200', selector: 42 }],
          },
        };
      if (command === 'api_cookies') return [];
      if (command === 'api_runner_data')
        return { name: 'orders.csv', rows: [{ item: 'a' }, { item: 'b' }] };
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
        const created = new URLSearchParams(location.search).has('created');
        const status = created ? 201 : 200;
        const response: HttpResponse = {
          status,
          reason: created ? 'Created' : 'OK',
          elapsedMs: 5,
          size: bytes.length,
          truncated: false,
          tlsUnverified: false,
          bodyBase64: btoa(bytes),
          headers: [
            { name: 'Content-Type', value: mime },
            ...(headerTableSample
              ? [
                  { name: 'Cache-Control', value: 'private, max-age=60' },
                  { name: 'Vary', value: 'Accept-Encoding' },
                  { name: 'Vary', value: 'Accept-Language' },
                  { name: 'X-Request-Id', value: '6ec87219'.repeat(13) },
                ]
              : []),
          ],
          timeline: [
            {
              url: request.url,
              status,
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
        if (checkReview) {
          response.checks = checkSample(request.checks ?? [], {
            status: String(status),
            time: '5',
          });
        }
        if (new URLSearchParams(location.search).has('checkHistory'))
          response.checks = historicalChecks;
        if (new URLSearchParams(location.search).has('extract')) {
          response.extractionErrors = ['$.missing'];
          response.sensitive = true;
        }
        return response;
      }
      if (command === 'api_response_save') return true;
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
const TcpPane = tcpFixture ? (await import('../../../src/features/api/tcp/TcpPane')).default : null;
const RunnerPane = new URLSearchParams(location.search).has('runner')
  ? (await import('../../../src/features/api/runner/RunnerPane')).default
  : null;
applyTheme(getCurrentTheme());
function Fixture() {
  const [dirty, setDirty] = useState(false);
  const [env, setEnv] = useState(false);
  return (
    <div
      className={tcpWorkbench ? 'pane-cell' : undefined}
      style={{ height: '85vh', width: '100%' }}
      data-dirty={dirty}
    >
      {TcpPane ? (
        <TcpPane {...access} root={root} path={path} active onDirtyChange={setDirty} />
      ) : RunnerPane ? (
        <RunnerPane sources={access} root={root} path="" active />
      ) : env ? (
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
