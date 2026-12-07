import { firstCondition } from './condition';
import { jsonReply, type Reply, type Rule } from './model';

export const takesEverything = (rule: Rule) => !rule.conditions?.length;

/** The first matching rule responds, so one after a rule without conditions never does. */
export const isUnreachable = (rules: readonly Rule[], index: number) =>
  rules.slice(0, index).some(takesEverything);

/** Where a new conditional rule goes so that it can match: before the one that takes the rest. */
export function addCase(rules: readonly Rule[], path: string): { rules: Rule[]; index: number } {
  const rest = rules.findIndex(takesEverything);
  const index = rest < 0 ? rules.length : rest;
  const added: Rule = { conditions: [firstCondition(path)], responses: [jsonReply()] };
  return { rules: [...rules.slice(0, index), added, ...rules.slice(index)], index };
}

export function moveItem<T>(list: readonly T[], from: number, to: number): T[] {
  const next = list.slice();
  next.splice(to, 0, ...next.splice(from, 1));
  return next;
}

export function duplicateItem<T>(list: readonly T[], index: number): T[] {
  return [...list.slice(0, index + 1), structuredClone(list[index]), ...list.slice(index + 1)];
}

/** Every status a set of rules can send, in the order they are written. */
export const statusesOf = (rules: readonly Rule[]) => [
  ...new Set(rules.flatMap((rule) => rule.responses.map((reply) => reply.status))),
];

const isContentType = (name: string) => name.toLowerCase() === 'content-type';
export const contentTypeOf = (reply: Reply) =>
  Object.entries(reply.headers ?? {}).find(([name]) => isContentType(name))?.[1] ?? '';
/** The headers besides the content type, which has a field of its own. */
export const otherHeaders = (reply: Reply) =>
  Object.entries(reply.headers ?? {}).filter(([name]) => !isContentType(name));
export const withHeaders = (
  contentType: string,
  others: readonly (readonly [string, string])[],
): Record<string, string> => ({
  ...(contentType ? { 'content-type': contentType } : {}),
  ...Object.fromEntries(others.filter(([name]) => name && !isContentType(name))),
});
