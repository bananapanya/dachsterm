import { useSyncExternalStore } from 'react';
import ko from './ko.json';
import en from './en.json';

export type MessageKey = keyof typeof ko;
export type UiText = string | { key: MessageKey; args?: Record<string, UiText | number> };

function translator(catalog: Record<MessageKey, string>) {
  function render(message: UiText): string {
    if (typeof message === 'string') return message;
    return t(message.key, message.args);
  }
  function t(key: MessageKey, args: Record<string, UiText | number> = {}): string {
    return catalog[key].replace(/\{(\w+)\}/g, (placeholder, name: string) => {
      const value = args[name];
      if (typeof value === 'number') return String(value);
      return value === undefined ? placeholder : render(value);
    });
  }
  return Object.assign(t, { render });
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
export function useTranslation() {
  return languages[useLocale()].t;
}
export function currentTranslation() {
  return languages[locale].t;
}
