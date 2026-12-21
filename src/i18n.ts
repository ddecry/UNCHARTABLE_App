import { pt } from "./locales/pt";

export type Language = "en" | "pt";

const STORAGE_KEY = "unchartable:language";
const dictionaries: Record<Language, Record<string, string>> = { en: {}, pt };

export function detectLanguage(): Language {
  const stored = typeof localStorage === "undefined" ? null : localStorage.getItem(STORAGE_KEY);
  if (stored === "en" || stored === "pt") return stored;
  const browser = typeof navigator === "undefined" ? "" : navigator.language.toLowerCase();
  return browser.startsWith("pt") ? "pt" : "en";
}

let current: Language = detectLanguage();

export function getLanguage() {
  return current;
}

export function setLanguage(language: Language) {
  current = language;
  try {
    localStorage.setItem(STORAGE_KEY, language);
  } catch {
    // Storage can be unavailable; the choice then lasts for this session only.
  }
  document.documentElement.lang = language === "pt" ? "pt-BR" : "en";
}

/**
 * Translates an English interface string. The English text is the key, so a
 * missing translation simply shows the original. `{name}` placeholders are
 * replaced from `values`.
 */
export function t(text: string, values?: Record<string, string | number>) {
  const template = dictionaries[current][text] ?? text;
  if (!values) return template;
  return template.replace(/\{(\w+)\}/g, (match, key: string) => (key in values ? String(values[key]) : match));
}
