import { useContext, useRef, useState } from 'react';
import { RequestDescription } from './RequestDescription';
import '../../../components/settingRows.css';
import { useTranslation } from '../../../lib/i18n';
import { CollectionFile, RequestRows } from './RequestRows';
import {
  defaultSettings,
  inheritedRows,
  pathNames,
  queryRows,
  withQuery,
  type CheckRule,
  type RequestData,
  type Row,
  type Snapshot,
} from './model';
import { TransportSettings } from './TransportSettings';
import { RequestVariables } from '../variables/RequestVariables';
import { TemplateEditor } from '../variables/TemplateEditor';
import { formatBody } from './formatBody';
import { SoapFields, soapTemplate } from './SoapFields';
import { BodyTypePicker } from './BodyTypePicker';
import { AuthFields } from './RequestAuth';
import { ChecksEditor } from './ChecksEditor';
import { RowDrafts } from './RowDrafts';
import { RowDraftsContext } from './useEditableRows';
import { rememberBody, switchBody } from './bodySwitch';
import { EditorFontSize } from '../EditorFontSize';
export const sections = [
  'params',
  'headers',
  'body',
  'auth',
  'variables',
  'checks',
  'settings',
  'docs',
] as const;
export type Section = (typeof sections)[number];
export type RequestFieldsProps = {
  refreshToken: (saveAs: string) => void;
  tokenExpiry?: number | null;
  canRefresh: boolean;
  collectionVerifyTls: boolean;
  responseHeaderNames?: readonly string[];
  responseStatus?: number;
  revealCheck?: CheckRule;
  onCheckRevealed?: () => void;
  root: string;
  path: string;
  environment: string | null;
  remote: boolean;
  doc: RequestData;
  base: Snapshot;
  section: Section;
  secret: string;
  setSecret: (v: string) => void;
  patch: (d: Partial<RequestData>) => void;
  save: () => void;
};

type Props = RequestFieldsProps;
function BodyFields({ root, path, environment, base, doc, patch, save }: Props) {
  const handle = useRef<{ getValue(): string } | null>(null);
  const [problem, setProblem] = useState('');
  const memory = useContext(RowDraftsContext);
  const t = useTranslation(),
    body = doc.body ?? { type: 'none' };
  const bodyType = body.type,
    text = body.text ?? '';
  const [soapTab, setSoapTab] = useState<'envelope' | 'headers' | 'security'>('envelope');
  function format() {
    try {
      patch({ body: { ...body, text: formatBody(bodyType, text) } });
      setProblem('');
    } catch {
      setProblem(t('api.request.formatInvalid'));
    }
  }
  return (
    <div className="api-body-fields">
      <div className="api-field-bar">
        <BodyTypePicker
          type={doc.soap ? 'soap' : bodyType}
          change={(type) => {
            setProblem('');
            if (type === 'soap') {
              rememberBody(memory, body);
              patch({
                method: 'POST',
                soap: { version: '1.1', action: '' },
                body: { type: 'xml', text: bodyType === 'xml' && text ? text : soapTemplate() },
              });
              setSoapTab('envelope');
            } else patch({ soap: null, body: switchBody(memory, body, type) });
          }}
        />
        {(bodyType === 'json' || bodyType === 'xml') && (!doc.soap || soapTab === 'envelope') && (
          <button onClick={format}>{t('api.request.format')}</button>
        )}
        {['json', 'xml', 'text'].includes(bodyType) && (!doc.soap || soapTab !== 'security') && (
          <EditorFontSize />
        )}
      </div>
      {problem && <p role="alert">{problem}</p>}
      {doc.soap && (
        <SoapFields soap={doc.soap} tab={soapTab} setTab={setSoapTab} patch={patch} text={text} />
      )}
      {['json', 'xml', 'text'].includes(bodyType) && (!doc.soap || soapTab !== 'security') && (
        <div className="api-body-editor">
          <TemplateEditor
            root={root}
            path={path}
            environment={environment}
            doc={doc}
            base={base}
            jsonSchema={bodyType === 'json' ? (body.schema ?? doc.schema) : undefined}
            key={doc.soap ? soapTab : bodyType}
            value={doc.soap && soapTab === 'headers' ? (doc.soap.headers ?? '') : text}
            language={bodyType === 'text' ? 'plaintext' : bodyType}
            ariaLabel={
              doc.soap
                ? t(soapTab === 'headers' ? 'api.soap.headers' : 'api.soap.envelope')
                : t('api.request.body')
            }
            onReady={(h) => {
              handle.current = h;
            }}
            onChange={() => {
              if (!handle.current) return;
              const edited = handle.current.getValue();
              if (doc.soap && soapTab === 'headers')
                patch({ soap: { ...doc.soap, headers: edited } });
              else patch({ body: { ...body, text: edited } });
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
          key={bodyType}
          kind={bodyType}
          rowKey={bodyType}
          rows={body.rows ?? []}
          change={(rows) =>
            patch({
              body: {
                ...body,
                rows:
                  rows.length || (base.document.body?.type === bodyType && base.document.body.rows)
                    ? rows
                    : undefined,
              },
            })
          }
        />
      )}
    </div>
  );
}
function RequestSettings({ doc, patch, root, remote, collectionVerifyTls }: Props) {
  const t = useTranslation();
  const s = { ...defaultSettings, ...doc.settings };
  function set(key: keyof typeof s, value: number | boolean | string) {
    patch({ settings: { ...doc.settings, [key]: value } });
  }
  return (
    <div className="api-fields api-request-settings">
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
      {(['followRedirects', 'cookies'] as const).map((k) => (
        <label key={k} className="api-check">
          <span>{t(`api.request.${k}`)}</span>
          <input
            className="switch"
            type="checkbox"
            checked={s[k]}
            onChange={(e) => set(k, e.target.checked)}
          />
        </label>
      ))}
      <TransportSettings
        settings={doc.settings ?? {}}
        remote={remote}
        update={(settings) => patch({ settings })}
      />
      <label>
        {t('api.request.verifyTls')}
        <select
          value={doc.settings?.verifyTls === undefined ? 'inherit' : String(doc.settings.verifyTls)}
          onChange={(e) => {
            const next = { ...doc.settings };
            if (e.target.value === 'inherit') delete next.verifyTls;
            else next.verifyTls = e.target.value === 'true';
            patch({ settings: next });
          }}
        >
          <option value="inherit">
            {t('api.cert.inherit', {
              value: t(collectionVerifyTls ? 'api.cert.on' : 'api.cert.off'),
            })}
          </option>
          <option value="true">{t('api.cert.on')}</option>
          <option value="false">{t('api.cert.off')}</option>
        </select>
      </label>
      {(doc.settings?.verifyTls ?? collectionVerifyTls) && (
        <label>
          {t('api.request.caFile')}
          <CollectionFile root={root} value={s.caFile ?? ''} onChange={(v) => set('caFile', v)} />
        </label>
      )}
    </div>
  );
}
export default function RequestFields(props: Props) {
  return (
    <RowDrafts key={JSON.stringify([props.root, props.path])}>
      <SectionFields {...props} />
    </RowDrafts>
  );
}
function SectionFields(props: Props) {
  const t = useTranslation(),
    { doc, patch, root, base, section } = props;
  if (section === 'checks')
    return (
      <ChecksEditor
        doc={doc}
        selectors={props.responseHeaderNames}
        lastStatus={props.responseStatus}
        reveal={props.revealCheck}
        onRevealed={props.onCheckRevealed}
        change={(checks) =>
          patch({ checks: checks.length || base.document.checks ? checks : undefined })
        }
      />
    );
  if (section === 'variables')
    return <RequestVariables doc={doc} original={base.document} patch={patch} />;
  if (section === 'body') return <BodyFields {...props} />;
  if (section === 'auth') return <AuthFields {...props} />;
  if (section === 'settings') return <RequestSettings {...props} />;
  if (section === 'docs')
    return (
      <RequestDescription
        examples={doc.examples}
        value={doc.description ?? ''}
        change={(description) => patch({ description })}
      />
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
    {
      name: 'Accept-Encoding',
      value: doc.settings?.compression === false ? 'identity' : 'gzip, deflate, br',
    },
  ];
  if ((doc.body && doc.body.type !== 'none') || ['POST', 'PUT', 'PATCH'].includes(doc.method)) {
    defaults.push({ name: 'Content-Length', value: t('api.request.atSend') });
  }
  if (doc.body && doc.body.type !== 'none')
    defaults.push({ name: 'Content-Type', value: t('api.request.atSend') });
  return (
    <RequestRows
      kind="headers"
      root={root}
      rows={doc.headers ?? []}
      change={(headers) => patch({ headers })}
      inherited={inherited}
      automatic={defaults.filter((h) => !existing.has(h.name.toLowerCase()))}
    />
  );
}
