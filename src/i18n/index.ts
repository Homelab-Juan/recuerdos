import en from "./en";
import es from "./es";

type Locale = "en" | "es";
type DictionaryValue = string | Record<string, unknown>;

const dictionaries: Record<Locale, Record<string, unknown>> = {
  en,
  es,
};

let currentLocale: Locale = "es";

function getByPath(dict: Record<string, unknown>, path: string): DictionaryValue | undefined {
  const parts = path.split(".");
  let node: unknown = dict;

  for (const part of parts) {
    if (!node || typeof node !== "object" || !(part in node)) {
      return undefined;
    }
    node = (node as Record<string, unknown>)[part];
  }

  if (typeof node === "string") return node;
  if (node && typeof node === "object") return node as Record<string, unknown>;
  return undefined;
}

export function setLocale(newLocale: string) {
  if (newLocale === "es" || newLocale === "en") {
    currentLocale = newLocale;
  }
}

export function t(path: string): string {
  const active = dictionaries[currentLocale];
  const fallback = dictionaries.en;

  const activeValue = getByPath(active, path);
  if (typeof activeValue === "string") return activeValue;

  const fallbackValue = getByPath(fallback, path);
  if (typeof fallbackValue === "string") return fallbackValue;

  return path;
}

export function getLocale(): Locale {
  return currentLocale;
}
