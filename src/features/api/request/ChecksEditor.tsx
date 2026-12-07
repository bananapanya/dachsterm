import { useId, useLayoutEffect, useRef, useState } from 'react';
import { Icon } from '../../../components/Icon';
import { useTranslation, type MessageKey } from '../../../lib/i18n';
import { type CheckRule, type RequestData } from './model';
import {
  availableTargets,
  configured,
  expectedExample,
  needsExpected,
  needsSelector,
  newCheck,
  operators,
  type Operator,
  type Target,
} from './checkEditorModel';
import { checkLimit, sameCheck } from './checkRules';
import { useEditableRows } from './useEditableRows';
import './checksEditor.css';

const empty = newCheck('status');
const selectorExamples = {
  header: 'Content-Type',
  jsonPath: '$.order.id',
  xPath: '/order/id',
  field: 'code',
  hex: '0:4',
};
type SelectorTarget = keyof typeof selectorExamples;
const targetNames: Partial<Record<Target, MessageKey>> = {
  size: 'checkEditor.size',
  time: 'checkEditor.time',
  hex: 'checkEditor.hex',
};
function targetName(target: Target): MessageKey {
  return targetNames[target] ?? `api.check.${target}`;
}

function unitFor(rule: CheckRule, t: ReturnType<typeof useTranslation>) {
  if (rule.op === 'lengthGt') return '';
  if (rule.target === 'size') return t('checkEditor.bytes');
  return rule.target === 'time' ? 'ms' : '';
}

function description(rule: CheckRule, t: ReturnType<typeof useTranslation>) {
  const target = t(targetName(rule.target));
  if (rule.target === 'schema') return target;
  const op = rule.op === 'eq' ? '=' : rule.op === 'ne' ? '≠' : t(`api.check.${rule.op}`);
  const selector = needsSelector(rule.target) ? rule.selector || '…' : '';
  const expected = needsExpected(rule) ? rule.expected || (configured(rule) ? '""' : '…') : '';
  return [target, selector, op, expected, expected && unitFor(rule, t)].filter(Boolean).join(' ');
}

function TargetOptions({ targets }: { targets: Target[] }) {
  const t = useTranslation();
  return targets.map((value) => (
    <option key={value} value={value}>
      {t(targetName(value))}
    </option>
  ));
}

function CheckFields({
  rule,
  targets,
  suggestionId,
  edit,
}: {
  rule: CheckRule;
  targets: Target[];
  suggestionId?: string;
  edit(patch: Partial<CheckRule>): void;
}) {
  const t = useTranslation();
  const [nameOpen, setNameOpen] = useState(false);
  const nameInput = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (nameOpen) nameInput.current?.focus();
  }, [nameOpen]);
  const choices = operators(rule);
  const unit = unitFor(rule, t);
  return (
    <>
      <div className="api-check-condition">
        <label className="api-check-target">
          <span>{t('api.check.target')}</span>
          <select
            value={rule.target}
            onChange={(event) =>
              edit({ ...newCheck(event.target.value as Target), label: rule.label })
            }
          >
            <TargetOptions
              targets={targets.includes(rule.target) ? targets : [...targets, rule.target]}
            />
          </select>
        </label>
        {needsSelector(rule.target) && (
          <label className="api-check-operand">
            <span>{t(`checkEditor.selector.${rule.target as SelectorTarget}`)}</span>
            <input
              aria-label={t('api.check.selector')}
              data-check-input
              list={rule.target === 'header' || rule.target === 'field' ? suggestionId : undefined}
              placeholder={selectorExamples[rule.target as SelectorTarget]}
              value={rule.selector}
              onChange={(event) => edit({ selector: event.target.value })}
              spellCheck={false}
            />
          </label>
        )}
        {rule.target !== 'schema' && (
          <label className="api-check-op">
            <span>{t('api.check.op')}</span>
            <select
              value={rule.op}
              onChange={(event) => edit({ op: event.target.value as Operator })}
            >
              {choices.preferred.map((op) => (
                <option key={op} value={op}>
                  {t(`api.check.${op}`)}
                </option>
              ))}
              <optgroup label={t('checkEditor.otherOps')}>
                {choices.other.map((op) => (
                  <option key={op} value={op}>
                    {t(`api.check.${op}`)}
                  </option>
                ))}
              </optgroup>
            </select>
          </label>
        )}
        {needsExpected(rule) && (
          <label className="api-check-operand">
            <span>
              {t('api.check.expected')}
              {unit && ' · ' + unit}
            </span>
            <input
              aria-label={t('api.check.expected')}
              data-check-input
              placeholder={expectedExample(rule)}
              value={rule.expected}
              onChange={(event) => edit({ expected: event.target.value })}
              spellCheck={false}
            />
          </label>
        )}
        <div className="api-check-actions">
          <button
            type="button"
            aria-label={t('checkEditor.name')}
            title={t('checkEditor.name')}
            onClick={() => {
              if (nameInput.current) nameInput.current.focus();
              else setNameOpen(true);
            }}
          >
            <Icon name="rename" size={16} />
          </button>
        </div>
      </div>
      {(nameOpen || !!rule.label) && (
        <label className="api-check-name">
          <span>{t('checkEditor.optionalName')}</span>
          <input
            ref={nameInput}
            aria-label={t('common.name')}
            value={rule.label}
            onChange={(event) => edit({ label: event.target.value })}
            onBlur={() => setNameOpen(false)}
          />
        </label>
      )}
    </>
  );
}

export function ChecksEditor({
  doc,
  change,
  selectors = [],
  lastStatus,
  lastSize,
  reveal,
  onRevealed,
}: {
  doc: RequestData;
  change(v: CheckRule[]): void;
  selectors?: readonly string[];
  lastStatus?: number;
  lastSize?: number;
  reveal?: CheckRule;
  onRevealed?(): void;
}) {
  const t = useTranslation();
  const { rows, edit, remove, isBlank } = useEditableRows(
    doc.checks ?? [],
    empty,
    configured,
    change,
    'checks',
  );
  const rules = rows.filter((_, i) => !isBlank(i));
  const [opened, setOpened] = useState(() => rules.findIndex((rule) => !configured(rule)));
  const targets = availableTargets(doc);
  const list = useRef<HTMLDivElement>(null);
  const addSelect = useRef<HTMLSelectElement>(null);
  const [rowFocus, setRowFocus] = useState<{ index: number; selector: string }>();
  const suggestionId = useId();
  const tcp = doc.method === 'TCP';
  const limit = checkLimit(doc.method);
  const atLimit = rules.length >= limit;
  const consumed = useRef<CheckRule | undefined>(undefined);
  const revealIndex = reveal ? rules.findIndex((r) => sameCheck(r, reveal)) : -1;
  const [previousReveal, setPreviousReveal] = useState<CheckRule>();
  if (previousReveal !== reveal) {
    setPreviousReveal(reveal);
    if (revealIndex >= 0) {
      setOpened(revealIndex);
      setRowFocus({ index: revealIndex, selector: '[data-check-summary]' });
    }
  }
  useLayoutEffect(() => {
    if (consumed.current === reveal) return;
    consumed.current = reveal;
    if (reveal) onRevealed?.();
  }, [onRevealed, reveal]);
  useLayoutEffect(() => {
    if (!rowFocus) return;
    const target = list.current?.children[rowFocus.index]?.querySelector<HTMLElement>(
      rowFocus.selector,
    );
    const element = target ?? addSelect.current;
    element?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    element?.focus({ preventScroll: true });
  }, [rowFocus]);
  function selectOrAdd(rule: CheckRule, reuse = -1) {
    const index = reuse < 0 ? rules.length : reuse;
    if (reuse < 0) {
      if (atLimit) return;
      edit(index, rule);
    }
    setOpened(index);
    setRowFocus({ index, selector: rule.target === 'schema' ? 'select' : '[data-check-input]' });
  }
  const status = lastStatus ?? 200;
  const sizeLabel =
    lastSize === undefined
      ? t('checkEditor.size')
      : t('checkEditor.receivedSize', { bytes: lastSize });
  const shortcuts: { label: string; rule: CheckRule }[] = tcp
    ? [
        { label: t('checkEditor.bodyContains'), rule: newCheck('body') },
        {
          label: sizeLabel,
          rule:
            lastSize === undefined
              ? newCheck('size')
              : { ...newCheck('size'), op: 'eq', expected: String(lastSize) },
        },
      ]
    : [
        {
          label: status === 200 ? '200 OK' : 'HTTP ' + status,
          rule: { ...newCheck('status'), expected: String(status) },
        },
        {
          label: t('checkEditor.success'),
          rule: { ...newCheck('status'), op: 'range', expected: '200..299' },
        },
      ];
  return (
    <div className="api-check-rules">
      <div className="api-check-toolbar">
        <select
          ref={addSelect}
          aria-label={t('checkEditor.add')}
          value=""
          disabled={atLimit}
          onChange={(event) => selectOrAdd(newCheck(event.target.value as Target))}
        >
          <option value="" disabled>
            {t('checkEditor.choose')}
          </option>
          <TargetOptions targets={targets} />
        </select>
        {shortcuts.map(({ label, rule }) => {
          const existing = rules.findIndex((r) => sameCheck(r, rule));
          return (
            <button
              key={rule.target + rule.op}
              type="button"
              disabled={atLimit && existing < 0}
              onClick={() => selectOrAdd(rule, existing)}
            >
              <Icon name="plus" size={14} />
              {label}
            </button>
          );
        })}
      </div>
      {atLimit && <p role="status">{t('checkEditor.limit', { limit })}</p>}
      {selectors.length > 0 && (
        <datalist id={suggestionId}>
          {[...new Set(selectors)].map((name) => (
            <option key={name} value={name} />
          ))}
        </datalist>
      )}
      <div ref={list} className="api-check-list">
        {rules.map((rule, i) => (
          <div
            key={i}
            role="group"
            aria-label={rule.label || t(targetName(rule.target))}
            className="api-check-rule"
          >
            <div className="api-check-heading">
              <button
                type="button"
                data-check-summary
                className="api-check-summary"
                aria-expanded={opened === i}
                onClick={() => setOpened(opened === i ? -1 : i)}
              >
                <Icon name="chevron" size={14} />
                <span>
                  {rule.label && <strong>{rule.label} · </strong>}
                  {description(rule, t)}
                </span>
              </button>
              <button
                type="button"
                className="api-check-delete"
                aria-label={t('common.delete')}
                title={t('common.delete')}
                onClick={() => {
                  setOpened(opened === i ? -1 : opened > i ? opened - 1 : opened);
                  remove(i);
                  setRowFocus({
                    index: Math.min(i, rules.length - 2),
                    selector: '[data-check-summary]',
                  });
                }}
              >
                <Icon name="trash" size={16} />
              </button>
            </div>
            {opened === i && (
              <CheckFields
                rule={rule}
                targets={targets}
                suggestionId={selectors.length ? suggestionId : undefined}
                edit={(patch) => edit(i, patch)}
              />
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
