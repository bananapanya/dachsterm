import { useState } from 'react';
import { Icon } from '../../../components/Icon';
import { SuggestInput } from '../../../components/SuggestInput';
import { useTranslation } from '../../../lib/i18n';
import { mimeTypes } from '../request/headerNames';
import { pathVariables } from './condition';
import { MockReplyBody } from './MockReplyBody';
import { jsonReply, type Reply, type Rule } from './model';
import { ReplyHeaders } from './ReplyHeaders';
import { contentTypeOf, otherHeaders, withHeaders } from './ruleOrder';

const statuses = [
  ['200', 'OK'],
  ['201', 'Created'],
  ['202', 'Accepted'],
  ['204', 'No Content'],
  ['301', 'Moved Permanently'],
  ['302', 'Found'],
  ['304', 'Not Modified'],
  ['400', 'Bad Request'],
  ['401', 'Unauthorized'],
  ['403', 'Forbidden'],
  ['404', 'Not Found'],
  ['409', 'Conflict'],
  ['422', 'Unprocessable Content'],
  ['429', 'Too Many Requests'],
  ['500', 'Internal Server Error'],
  ['502', 'Bad Gateway'],
  ['503', 'Service Unavailable'],
  ['504', 'Gateway Timeout'],
].map(([value, hint]) => ({ value, hint }));
const errorModes = ['status', 'timeout', 'disconnect'] as const;

export function ReplyFields({
  rule,
  path,
  readOnly,
  change,
}: {
  rule: Rule;
  path: string;
  readOnly: boolean;
  change: (fields: Partial<Rule>) => void;
}) {
  const t = useTranslation();
  const [selected, select] = useState(0);
  const [view, setView] = useState<'body' | 'headers' | 'behavior'>('body');
  const { responses } = rule;
  const index = Math.min(selected, responses.length - 1);
  const reply = responses[index];
  const edit = (fields: Partial<Reply>) =>
    change({ responses: responses.map((r, i) => (i === index ? { ...r, ...fields } : r)) });
  const headers = otherHeaders(reply);
  const variable = pathVariables(path)[0];
  const tabs = (
    <div className="api-mock-tabs" role="group" aria-label={t('api.mock.response')}>
      {(['body', 'headers', 'behavior'] as const).map((id) => (
        <button key={id} type="button" aria-pressed={view === id} onClick={() => setView(id)}>
          {t(`api.mock.view.${id}`)}
          {id === 'headers' && headers.length > 0 && ` ${headers.length}`}
        </button>
      ))}
    </div>
  );
  return (
    <div className="api-mock-reply">
      {responses.length > 1 && (
        <div className="api-mock-line" role="group" aria-label={t('api.mock.sequence')}>
          {responses.map((r, i) => (
            <button
              key={i}
              type="button"
              className="api-mock-step"
              aria-pressed={i === index}
              onClick={() => select(i)}
            >
              {t('api.mock.nth', { n: i + 1 })} · {r.status}
            </button>
          ))}
          <button
            type="button"
            className="api-mock-icon"
            title={t('api.mock.removeResponse')}
            aria-label={t('api.mock.removeResponse')}
            onClick={() => change({ responses: responses.filter((_, i) => i !== index) })}
          >
            <Icon name="trash" size={14} />
          </button>
          <select
            aria-label={t('api.mock.repeatMode')}
            value={rule.repeatLast ? 'last' : 'all'}
            onChange={(event) => change({ repeatLast: event.target.value === 'last' })}
          >
            <option value="all">{t('api.mock.repeatAll')}</option>
            <option value="last">{t('api.mock.repeatLast')}</option>
          </select>
        </div>
      )}
      <div className="api-mock-line">
        <label className="api-mock-status-code">
          <span>{t('api.mock.status')}</span>
          <SuggestInput
            type="number"
            min={200}
            max={599}
            options={statuses}
            value={reply.status}
            onValue={(status) => edit({ status: Number(status) })}
          />
        </label>
        <label className="api-mock-content-type">
          <span>Content-Type</span>
          <SuggestInput
            spellCheck={false}
            options={mimeTypes}
            value={contentTypeOf(reply)}
            onValue={(type) => edit({ headers: withHeaders(type, headers) })}
          />
        </label>
        <button
          type="button"
          className="api-mock-add"
          onClick={() => {
            change({ responses: [...responses, jsonReply()] });
            select(responses.length);
          }}
        >
          <Icon name="plus" size={14} />
          {t('api.mock.addResponse')}
        </button>
      </div>
      {view === 'body' && (
        <>
          <MockReplyBody
            key={index}
            tabs={tabs}
            value={reply.body ?? ''}
            readOnly={readOnly}
            change={(body) => edit({ body })}
          />
          <p className="api-mock-help">
            {reply.file ? (
              t('api.mock.fileInstead')
            ) : (
              <>
                {t('api.mock.templateHint')}{' '}
                <code>{`{{request.${variable ? 'path.' + variable : 'query.page'}}}`}</code>{' '}
                <code>{'{{request.body $.id}}'}</code>
              </>
            )}
          </p>
        </>
      )}
      {view !== 'body' && <div className="api-mock-body-tools">{tabs}</div>}
      {view === 'headers' && (
        <ReplyHeaders
          key={index}
          initial={headers}
          change={(rows) => edit({ headers: withHeaders(contentTypeOf(reply), rows) })}
        />
      )}
      {view === 'behavior' && (
        <div className="api-mock-behavior">
          {(['delayMs', 'maxDelayMs', 'errorPercent'] as const).map((key) => (
            <label key={key}>
              <span>{t(`api.mock.${key}`)}</span>
              <input
                type="number"
                value={reply[key] ?? 0}
                min={0}
                max={key === 'errorPercent' ? 100 : 60000}
                onChange={(event) => edit({ [key]: Number(event.target.value) })}
              />
            </label>
          ))}
          <label>
            <span>{t('api.mock.errorMode')}</span>
            <select
              value={reply.errorMode ?? 'status'}
              disabled={!reply.errorPercent}
              onChange={(event) => edit({ errorMode: event.target.value })}
            >
              {errorModes.map((mode) => (
                <option key={mode} value={mode}>
                  {t(`api.mock.error.${mode}`)}
                </option>
              ))}
            </select>
          </label>
          <label>
            <span>{t('api.mock.responseFile')}</span>
            <input
              placeholder="data/response.json"
              spellCheck={false}
              value={reply.file ?? ''}
              onChange={(event) => edit({ file: event.target.value })}
            />
          </label>
        </div>
      )}
    </div>
  );
}
