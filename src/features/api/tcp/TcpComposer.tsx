import { useMemo } from 'react';
import { useTranslation } from '../../../lib/i18n';
import { TcpWirePreview, useTcpWirePreview } from './TcpWirePreview';
import type { Config, Field, Layout, Mode } from './model';
import './tcpComposer.css';

type Props = {
  config: Config;
  layout?: Layout;
  mode: Mode;
  setMode(value: Mode): void;
  content: string;
  setContent(value: string): void;
  form: Record<string, string>;
  setForm(value: Record<string, string>): void;
  template: string;
  pickTemplate(name: string): void;
  templateName: string;
  setTemplateName(name: string): void;
  canSend: boolean;
  send(value: unknown): void;
  saveTemplate(name: string, value: unknown): void;
  active?: boolean;
};

// Match the native codec's upper bound for HEX source text before copying it across IPC.
const maxSource = 4 * 1024 * 1024;
function fieldInput(form: Record<string, string>, field: Field) {
  return Object.hasOwn(form, field.name)
    ? form[field.name]
    : field.kind === 'group'
      ? '[]'
      : field.default;
}
export function TcpComposer({
  config,
  layout,
  mode,
  setMode,
  content,
  setContent,
  form,
  setForm,
  template,
  pickTemplate,
  templateName,
  setTemplateName,
  canSend,
  send,
  saveTemplate,
  active = true,
}: Props) {
  const t = useTranslation();
  const message = useMemo(() => {
    if (mode !== 'layout') return { value: content };
    if (!layout) return { error: 'api.tcp.layoutMissing' as const };
    try {
      const inputs = layout.fields.map((field) => [field, fieldInput(form, field)] as const);
      if (inputs.reduce((length, [, value]) => length + value.length, 0) > maxSource)
        return { error: 'api.tcp.previewInputLimit' as const };
      const values = Object.fromEntries(
        inputs.map(([field, value]) => [
          field.name,
          field.kind === 'group' ? JSON.parse(value) : value,
        ]),
      );
      return { value: values };
    } catch {
      return { error: 'api.tcp.invalidFields' as const };
    }
  }, [mode, content, form, layout]);
  const tooLarge = mode !== 'layout' && content.length > maxSource;
  const templated =
    mode === 'layout'
      ? (layout?.fields.some((field) => fieldInput(form, field).includes('{{')) ?? false)
      : content.includes('{{');
  const previewError = message.error
    ? t(message.error)
    : tooLarge
      ? t('api.tcp.previewInputLimit')
      : undefined;
  const wire = useTcpWirePreview({
    encoding: config.encoding,
    framing: config.framing,
    layout,
    mode,
    value: message.value,
    active,
    inputError: previewError,
    empty: mode !== 'layout' && content === '' && config.framing.kind === 'raw',
  });
  // The sender resolves variable references. A literal preview can reject a valid template.
  const invalid = !!message.error || (!templated && !wire.empty && !wire.preview);
  return (
    <section className="tcp-composer" aria-label={t('api.tcp.compose')}>
      <div className="tcp-compose-grid">
        <div className="tcp-compose-editor">
          <header>
            <h3>{t('api.tcp.compose')}</h3>
          </header>
          <div className="tcp-compose-options">
            <label>
              {t('api.tcp.sendMode')}
              <select value={mode} onChange={(e) => setMode(e.target.value as Mode)}>
                {(['text', 'hex', 'layout'] as const).map((kind) => (
                  <option value={kind} key={kind} disabled={kind === 'layout' && !layout}>
                    {t(`api.tcp.${kind}`)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {t('api.tcp.templates')}
              <select value={template} onChange={(e) => pickTemplate(e.target.value)}>
                <option value="">{t('api.tcp.none')}</option>
                {config.templates.map((item) => (
                  <option key={item.name} value={item.name}>
                    {item.name}
                  </option>
                ))}
              </select>
            </label>
          </div>
          {mode === 'layout' ? (
            <div className="tcp-compose-fields">
              {layout?.fields
                .filter((field) => field.kind !== 'total')
                .map((field) => (
                  <label key={field.name}>
                    <span>
                      {field.name}{' '}
                      <small>({field.kind === 'group' ? 'JSON' : field.width + 'B'})</small>
                    </span>
                    {field.kind === 'group' ? (
                      <textarea
                        value={fieldInput(form, field)}
                        spellCheck={false}
                        title={field.description}
                        onChange={(e) => setForm({ ...form, [field.name]: e.target.value })}
                      />
                    ) : (
                      <input
                        value={fieldInput(form, field)}
                        spellCheck={false}
                        title={field.description}
                        onChange={(e) => setForm({ ...form, [field.name]: e.target.value })}
                      />
                    )}
                  </label>
                ))}
            </div>
          ) : (
            <label className="tcp-compose-content">
              {t('api.tcp.message')}
              <textarea
                value={content}
                spellCheck={false}
                placeholder={mode === 'hex' ? t('api.tcp.hexExample') : undefined}
                onChange={(e) => setContent(e.target.value)}
              />
            </label>
          )}
          <div className="tcp-compose-actions">
            <button
              type="button"
              className="primary"
              disabled={!canSend || invalid}
              onClick={() => send(message.value)}
            >
              {t('api.tcp.send')}
            </button>
            <details>
              <summary>{t('api.tcp.saveTemplate')}</summary>
              <div className="tcp-compose-template">
                <input
                  aria-label={t('common.name')}
                  placeholder={t('common.name')}
                  value={templateName}
                  onChange={(e) => setTemplateName(e.target.value)}
                />
                <button
                  type="button"
                  disabled={!templateName.trim() || invalid}
                  onClick={() => saveTemplate(templateName.trim(), message.value)}
                >
                  {t('common.save')}
                </button>
              </div>
            </details>
          </div>
        </div>
        <TcpWirePreview state={wire} templated={templated} />
      </div>
    </section>
  );
}
