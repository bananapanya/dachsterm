import { useTranslation } from '../../../lib/i18n';
import type { Rule } from './model';

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object';
const isRules = (value: unknown): value is Rule[] =>
  Array.isArray(value) &&
  value.every(
    (rule) =>
      isObject(rule) &&
      Array.isArray(rule.responses) &&
      // The form edits the chosen response, so a rule needs one.
      rule.responses.length > 0 &&
      rule.responses.every(isObject) &&
      (!rule.conditions ||
        (Array.isArray(rule.conditions) &&
          rule.conditions.every((c) => isObject(c) && typeof c.field === 'string'))),
  );

/** The rules as they are saved, for what the form has no field for, such as stored values. */
export function RulesJson({
  rules,
  draft,
  change,
}: {
  rules: Rule[];
  /** Text that is being edited, or null to show the rules. */
  draft: string | null;
  change: (draft: string, rules: Rule[] | null) => void;
}) {
  const t = useTranslation();
  return (
    <details>
      <summary>{t('api.mock.reply')}</summary>
      <textarea
        aria-label={t('api.mock.reply')}
        spellCheck={false}
        rows={14}
        value={draft ?? JSON.stringify(rules, null, 2)}
        onChange={(event) => {
          const text = event.target.value;
          let parsed: unknown;
          try {
            parsed = JSON.parse(text);
          } catch {
            // Half-typed JSON. The form stays locked until it can be read.
          }
          change(text, isRules(parsed) ? parsed : null);
        }}
      />
    </details>
  );
}
