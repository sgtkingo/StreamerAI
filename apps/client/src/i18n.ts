import cs from "./locales/cs.json";
import de from "./locales/de.json";

const messages: Record<"cs" | "de", Record<string, string>> = { cs, de };
type Language = "en" | keyof typeof messages;
let locale: Language = "en";

export function setLanguage(preferences: string[]) {
  locale =
    preferences
      .map((value) => value.toLowerCase().split(/[-_]/)[0])
      .find(
        (tag): tag is Language => tag === "cs" || tag === "de" || tag === "en",
      ) ?? "en";
}

export function language() {
  return locale;
}

export function t(source: string, ...args: unknown[]): string {
  const catalog = locale === "en" ? undefined : messages[locale];
  const text =
    catalog && Object.hasOwn(catalog, source) ? catalog[source]! : source;
  return text.replace(/\{(\d+)\}/g, (token, n) =>
    Number(n) < args.length ? String(args[Number(n)]) : token,
  );
}
