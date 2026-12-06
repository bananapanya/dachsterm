import { useRef, useState } from 'react';
import MarkdownPreview from '../../../components/MarkdownPreview';
import { useTranslation } from '../../../lib/i18n';
import { CollectionFile, RequestRows } from './RequestRows';
import {
  defaultSettings,
  effectiveAuth,
  inheritedRows,
  pathNames,
  privateField,
  queryRows,
  withQuery,
  type Auth,
  type BodyKind,
  type RequestData,
  type Row,
  type Snapshot,
} from './model';
import { RequestVariables } from '../variables/RequestVariables';
import { TemplateEditor } from '../variables/TemplateEditor';
import { formatBody } from './formatBody';
export const sections = [
  'params',
  'headers',
  'body',
  'auth',
  'variables',
  'settings',
  'docs',
] as const;
export type Section = (typeof sections)[number];
type Props = {
  root: string;
  path: string;
  environment: string | null;
  doc: RequestData;
  base: Snapshot;
  section: Section;
  secret: string;
  setSecret: (v: string) => void;
  patch: (d: Partial<RequestData>) => void;
  save: () => void;
};

function BodyFields({ root, path, environment, base, doc, patch, save }: Props) {
  const handle = useRef<{ getValue(): string } | null>(null);
  const [problem, setProblem] = useState('');
  const t = useTranslation(),
    body = doc.body ?? { type: 'none' };
  const bodyType = body.type,
    text = body.text ?? '';
  function format() {
    try {
      patch({ body: { ...body, text: formatBody(bodyType, text) } });
      setProblem('');
    } catch {
      setProblem(t('api.request.formatInvalid'));
    }
  }
  return (
    <>
      <div className="api-field-bar">
        <label>
          {t('api.request.bodyType')}
          <select
            value={bodyType}
            onChange={(e) => {
              setProblem('');
              patch({ body: { type: e.target.value as BodyKind } });
            }}
          >
            {(['none', 'json', 'xml', 'text', 'form', 'multipart', 'binary'] as const).map((v) => (
              <option key={v} value={v}>
                {t(`api.request.${v}`)}
              </option>
            ))}
          </select>
        </label>
        {(bodyType === 'json' || bodyType === 'xml') && (
          <button onClick={format}>{t('api.request.format')}</button>
        )}
      </div>
      {problem && <p role="alert">{problem}</p>}
      {['json', 'xml', 'text'].includes(bodyType) && (
        <div className="api-body-editor">
          <TemplateEditor
            root={root}
            path={path}
            environment={environment}
            doc={doc}
            base={base}
            jsonSchema={bodyType === 'json' ? (body.schema ?? doc.schema) : undefined}
            value={text}
            language={bodyType === 'text' ? 'plaintext' : bodyType}
            ariaLabel={t('api.request.body')}
            onReady={(h) => {
              handle.current = h;
            }}
            onChange={() => {
              if (handle.current) patch({ body: { ...body, text: handle.current.getValue() } });
            }}
            onSave={save}
          />
        </div>
      )}
      {bodyType === 'binary' && (
        <CollectionFile
          root={root}
          value={body.source ?? ''}
          onChange={(source) => patch({ body: { ...body, source } })}
        />
      )}
      {(bodyType === 'form' || bodyType === 'multipart') && (
        <RequestRows
          root={root}
          kind={bodyType}
          rows={body.rows ?? []}
          change={(rows) => patch({ body: { ...body, rows } })}
        />
      )}
    </>
  );
}
function AuthFields({ doc, base, secret, setSecret, patch }: Props) {
  const t = useTranslation();
  const [show, setShow] = useState(false);
  const auth = doc.auth ?? { type: 'inherit' };
  const effective = effectiveAuth(doc, base.inheritedAuth);
  return (
    <div className="api-fields">
      <label>
        {t('api.request.authType')}
        <select
          value={auth.type}
          onChange={(e) => {
            setShow(false);
            setSecret('');
            patch({ auth: { type: e.target.value as Auth['type'] } });
          }}
        >
          {(['inherit', 'none', 'basic', 'bearer', 'apiKey'] as const).map((v) => (
            <option value={v} key={v}>
              {t(`api.request.${v}`)}
            </option>
          ))}
        </select>
      </label>
      {auth.type === 'inherit' && (
        <p className="api-muted">
          {t('api.request.inheritedAuth', { name: t(`api.request.${effective.type}`) })}
        </p>
      )}
      {auth.type === 'basic' && (
        <label>
          {t('api.request.username')}
          <input
            value={auth.username ?? ''}
            onChange={(e) => patch({ auth: { ...auth, username: e.target.value } })}
          />
        </label>
      )}
      {auth.type === 'apiKey' && (
        <>
          <label>
            {t('api.request.keyName')}
            <input
              value={auth.name ?? ''}
              onChange={(e) => patch({ auth: { ...auth, name: e.target.value } })}
            />
          </label>
          <label>
            {t('api.request.keyLocation')}
            <select
              value={auth.location ?? 'header'}
              onChange={(e) =>
                patch({ auth: { ...auth, location: e.target.value as 'header' | 'query' } })
              }
            >
              <option value="header">{t('api.request.headers')}</option>
              <option value="query">{t('api.request.params')}</option>
            </select>
          </label>
        </>
      )}
      {['bearer', 'basic', 'apiKey'].includes(effective.type) && (
        <>
          {auth.type !== 'inherit' && (
            <label>
              {t('api.vars.authTemplate')}
              <input
                value={auth.secret ?? auth.token ?? auth.password ?? auth.value ?? ''}
                placeholder="{{token}}"
                onChange={(e) => {
                  const next = { ...auth, secret: e.target.value };
                  delete next.token;
                  delete next.password;
                  delete next.value;
                  patch({ auth: next });
                }}
              />
            </label>
          )}
          <label>
            {t(
              effective.type === 'basic'
                ? 'api.request.password'
                : effective.type === 'bearer'
                  ? 'api.request.token'
                  : 'api.request.keyValue',
            )}
            <input
              type={show ? 'text' : 'password'}
              autoComplete="off"
              value={secret}
              onChange={(e) => setSecret(e.target.value)}
            />
          </label>
          <label className="api-check">
            <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
            {t('api.request.showSecret')}
          </label>
          <p className="api-muted">{t('api.request.temporarySecret')}</p>
        </>
      )}
    </div>
  );
}
function RequestSettings({ doc, patch, root }: Props) {
  const t = useTranslation();
  const s = { ...defaultSettings, ...doc.settings };
  function set(key: keyof typeof s, value: number | boolean | string) {
    patch({ settings: { ...doc.settings, [key]: value } });
  }
  return (
    <div className="api-fields">
      {(['timeoutMs', 'connectTimeoutMs', 'maxRedirects', 'maxResponseBytes'] as const).map((k) => (
        <label key={k}>
          {t(`api.request.${k}`)}
          <input
            type="number"
            min={k === 'maxRedirects' ? 0 : 1}
            max={k === 'maxRedirects' ? 30 : k === 'maxResponseBytes' ? 52428800 : 600000}
            value={s[k]}
            onChange={(e) => {
              if (e.currentTarget.validity.valid && e.target.value !== '')
                set(k, e.currentTarget.valueAsNumber);
            }}
          />
        </label>
      ))}
      {(['followRedirects', 'cookies', 'verifyTls'] as const).map((k) => (
        <label key={k} className="api-check">
          <input type="checkbox" checked={s[k]} onChange={(e) => set(k, e.target.checked)} />
          {t(`api.request.${k}`)}
        </label>
      ))}
      {s.verifyTls && (
        <label>
          {t('api.request.caFile')}
          <CollectionFile root={root} value={s.caFile ?? ''} onChange={(v) => set('caFile', v)} />
        </label>
      )}
    </div>
  );
}
export default function RequestFields(props: Props) {
  const t = useTranslation(),
    { doc, patch, root, base, section } = props;
  const [editDocs, setEditDocs] = useState(false);
  if (section === 'variables') return <RequestVariables doc={doc} patch={patch} />;
  if (section === 'body') return <BodyFields {...props} />;
  if (section === 'auth') return <AuthFields {...props} />;
  if (section === 'settings') return <RequestSettings {...props} />;
  if (section === 'docs')
    return (
      <>
        <button onClick={() => setEditDocs((v) => !v)}>
          {t(editDocs ? 'api.request.preview' : 'api.request.editDocs')}
        </button>
        {editDocs ? (
          <textarea
            aria-label={t('api.request.docs')}
            value={doc.description ?? ''}
            onChange={(e) => patch({ description: e.target.value })}
          />
        ) : (
          <MarkdownPreview text={doc.description ?? ''} />
        )}
      </>
    );
  if (section === 'params')
    return (
      <>
        <RequestRows
          kind="params"
          root={root}
          rows={queryRows(doc.url, doc.params)}
          change={(params) => patch({ params, url: withQuery(doc.url, params) })}
        />
        {pathNames(doc.url).map((name) => (
          <label className="api-path-field" key={name}>
            {':' + name}
            <input
              aria-label={t('api.request.pathValue', { name })}
              value={doc.pathParams?.[name] ?? ''}
              onChange={(e) => patch({ pathParams: { ...doc.pathParams, [name]: e.target.value } })}
            />
          </label>
        ))}
      </>
    );
  const inherited = inheritedRows(doc.headers, base.inheritedHeaders);
  const existing = new Set(
    [...(doc.headers ?? []), ...inherited]
      .filter((h) => h.enabled !== false)
      .map((h) => h.name.toLowerCase()),
  );
  let host = '';
  try {
    host = new URL(doc.url).host;
  } catch {
    /* Partial URLs are editable. */
  }
  const defaults: Row[] = [
    { name: 'Host', value: host },
    { name: 'User-Agent', value: t('api.request.atSend') },
    { name: 'Accept-Encoding', value: 'identity' },
  ];
  if ((doc.body && doc.body.type !== 'none') || ['POST', 'PUT', 'PATCH'].includes(doc.method)) {
    defaults.push({ name: 'Content-Length', value: t('api.request.atSend') });
  }
  if (doc.body && doc.body.type !== 'none')
    defaults.push({ name: 'Content-Type', value: t('api.request.atSend') });
  return (
    <>
      <RequestRows
        kind="headers"
        root={root}
        rows={doc.headers ?? []}
        change={(headers) => patch({ headers })}
      />
      {[...inherited, ...defaults.filter((h) => !existing.has(h.name.toLowerCase()))].map(
        (h, i) => (
          <div key={i} className="api-derived-header">
            <span>{h.name}</span>
            <span>{privateField(h.name) ? '••••' : h.value}</span>
            <small>
              {t(i < inherited.length ? 'api.request.inherited' : 'api.request.automatic')}
            </small>
          </div>
        ),
      )}
    </>
  );
}
