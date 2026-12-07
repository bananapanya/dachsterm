import { useTranslation } from '../../../lib/i18n';
import type { RequestData } from '../request/model';
import { RequestBindings } from './RequestBindings';
import { ResponseExtractions } from './ResponseExtractions';
import './variables.css';

export function RequestVariables(props: {
  doc: RequestData;
  original?: RequestData;
  patch(fields: Partial<RequestData>): void;
}) {
  const t = useTranslation();
  return (
    <div className="api-variable-rules">
      <section>
        <header>
          <h3>{t('api.vars.request')}</h3>
          <span>{t('api.vars.requestUse')}</span>
        </header>
        <RequestBindings {...props} />
      </section>
      <section>
        <header>
          <h3>{t('api.vars.extract')}</h3>
          <span>{t('api.vars.extractUse')}</span>
        </header>
        <ResponseExtractions {...props} />
      </section>
    </div>
  );
}
