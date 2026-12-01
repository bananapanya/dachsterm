import {
  createElement,
  Fragment,
  useSyncExternalStore,
  useMemo,
  type DependencyList,
  type ReactNode,
} from 'react';
import { ko, en } from './catalogs';

export type MessageKey = keyof typeof ko;
export type UiText = string | { key: MessageKey; args?: Record<string, UiText | number> };

function translator(catalog: Record<MessageKey, string>) {
  function render(message: UiText): string {
    if (typeof message === 'string') return message;
    return t(message.key, message.args);
  }
  function t(key: MessageKey, args: Record<string, UiText | number> = {}): string {
    return catalog[key].replace(/\{\{[^{}]+\}\}|\{(\w+)\}/g, (placeholder, name?: string) => {
      if (name === undefined || !Object.hasOwn(args, name)) return placeholder;
      const value = args[name];
      if (typeof value === 'number') return String(value);
      return value === undefined ? placeholder : render(value);
    });
  }
  function parts(key: MessageKey, args: Record<string, ReactNode>) {
    return catalog[key].split(/(\{\{[^{}]+\}\}|\{\w+\})/g).map((piece, index) => {
      const name = piece.slice(1, -1);
      return piece.startsWith('{') && Object.hasOwn(args, name)
        ? createElement(Fragment, { key: index }, args[name])
        : piece;
    });
  }
  return Object.assign(t, { render, parts });
}

export const languages = {
  ko: { name: '한국어', t: translator(ko) },
  en: { name: 'English', t: translator(en) },
};
export type Locale = keyof typeof languages;
export const locales = Object.keys(languages) as Locale[];
export function isLocale(value: string | null): value is Locale {
  return value !== null && Object.prototype.hasOwnProperty.call(languages, value);
}
const storageKey = 'dachsterm.locale';
function readLocale(): Locale {
  try {
    const saved = localStorage.getItem(storageKey);
    return isLocale(saved) ? saved : 'ko';
  } catch {
    return 'ko';
  }
}
let locale = readLocale();
export const getLocale = () => locale;
const bindings = new Set<() => void>();
/** Rebuild module-level lists before React reads the new locale. */
export function onLocaleChange(update: () => void) {
  bindings.add(update);
  return () => {
    bindings.delete(update);
  };
}
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
function apply(next: Locale) {
  if (typeof document !== 'undefined') document.documentElement.lang = next;
  if (next === locale) return;
  locale = next;
  bindings.forEach((update) => update());
  listeners.forEach((listener) => listener());
}
if (typeof window !== 'undefined') {
  apply(locale);
  window.addEventListener('storage', (event) => {
    if (event.key === storageKey || event.key === null) apply(readLocale());
  });
}
export function setLocale(next: Locale) {
  try {
    localStorage.setItem(storageKey, next);
  } catch {
    // The current window can still change language when storage is unavailable.
  }
  apply(next);
}
export function useLocale() {
  return useSyncExternalStore(subscribe, () => locale);
}
/** Cache models that contain formatted UI text until their data or display language changes. */
export function useLocalizedMemo<T>(build: () => T, inputs: DependencyList): T {
  const language = useLocale();
  // Callers supply the data dependencies just as they do for useMemo.
  // eslint-disable-next-line react-hooks/exhaustive-deps, react-hooks/use-memo
  return useMemo(build, [language, ...inputs]);
}
export function useTranslation() {
  return languages[useLocale()].t;
}
export function currentTranslation() {
  return languages[locale].t;
}

/** Resolve app-owned copy at the point of use, including non-React models and canvas drawings. */
export const tr = (key: MessageKey, args?: Record<string, UiText | number>) =>
  languages[locale].t(key, args);
export const richText = (key: MessageKey, args: Record<string, ReactNode>) =>
  languages[locale].t.parts(key, args);
