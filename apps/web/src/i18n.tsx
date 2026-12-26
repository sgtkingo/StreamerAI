import {
  createContext,
  useContext,
  useLayoutEffect,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from "react";
import {
  SUPPORTED_LOCALES,
  type SupportedLocale,
} from "@streamer-ai/contracts";
import cs from "./locales/cs.json";
import de from "./locales/de.json";

const storageKey = "streamerai.uiLanguage";
const languageChange = "streamer:language-change";
const translations: Record<"cs" | "de", Record<string, string>> = { cs, de };

export function matchLocale(languages: readonly string[]): SupportedLocale {
  for (const language of languages) {
    const tag = language.toLowerCase().split(/[-_]/)[0];
    const match = SUPPORTED_LOCALES.find((locale) => locale === tag);
    if (match) return match;
  }
  return "en";
}

function deviceLocale() {
  try {
    const saved = localStorage.getItem(storageKey);
    const match = SUPPORTED_LOCALES.find((locale) => locale === saved);
    if (match) return match;
  } catch {
    // Private browsing can disable storage.
  }
  return matchLocale(
    navigator.languages?.length
      ? navigator.languages
      : [navigator.language || "en"],
  );
}

export function currentLocale(): SupportedLocale {
  return typeof document === "undefined"
    ? "en"
    : matchLocale([document.documentElement.lang]);
}

// English singular is the key. Czech also distinguishes counts two to four.
const nouns = {
  file: {
    en: "files",
    cs: ["soubor", "soubory", "souborů"],
    de: ["Datei", "Dateien"],
  },
  episode: {
    en: "episodes",
    cs: ["epizoda", "epizody", "epizod"],
    de: ["Folge", "Folgen"],
  },
  title: {
    en: "titles",
    cs: ["titul", "tituly", "titulů"],
    de: ["Titel", "Titel"],
  },
  movie: {
    en: "movies",
    cs: ["film", "filmy", "filmů"],
    de: ["Film", "Filme"],
  },
  model: {
    en: "models",
    cs: ["model", "modely", "modelů"],
    de: ["Modell", "Modelle"],
  },
  answer: {
    en: "answers",
    cs: ["odpověď", "odpovědi", "odpovědí"],
    de: ["Antwort", "Antworten"],
  },
  term: {
    en: "terms",
    cs: ["termín", "termíny", "termínů"],
    de: ["Begriff", "Begriffe"],
  },
  vote: {
    en: "votes",
    cs: ["hlas", "hlasy", "hlasů"],
    de: ["Stimme", "Stimmen"],
  },
  source: {
    en: "sources",
    cs: ["zdroj", "zdroje", "zdrojů"],
    de: ["Quelle", "Quellen"],
  },
  download: {
    en: "downloads",
    cs: ["stažení", "stažení", "stažení"],
    de: ["Download", "Downloads"],
  },
} as const;

function makeTranslator(locale: SupportedLocale) {
  const plurals = new Intl.PluralRules(locale);
  const unit = (count: number, noun: keyof typeof nouns) => {
    const forms = nouns[noun];
    const category = plurals.select(count);
    if (locale === "en") return category === "one" ? noun : forms.en;
    if (locale === "de") return forms.de[category === "one" ? 0 : 1];
    return forms.cs[category === "one" ? 0 : category === "few" ? 1 : 2];
  };
  const lookup = (source: string, ...values: unknown[]): string => {
    const messages = locale === "en" ? undefined : translations[locale];
    const text =
      messages && Object.hasOwn(messages, source) ? messages[source]! : source;
    return values.length
      ? text.replace(/\{(\d+)\}/g, (token, index) =>
          Number(index) < values.length ? String(values[Number(index)]) : token,
        )
      : text;
  };
  return Object.assign(lookup, { unit, locale });
}

const translators = {
  cs: makeTranslator("cs"),
  en: makeTranslator("en"),
  de: makeTranslator("de"),
};

export type Translate = (source: string, ...values: unknown[]) => string;

/** For non-React code such as API errors and formatting helpers. */
export function translate(source: string, ...values: unknown[]) {
  return translators[currentLocale()](source, ...values);
}

const LanguageContext = createContext<SupportedLocale>("en");
const ChangeLanguage = createContext<(language: SupportedLocale) => void>(
  () => {},
);

function subscribe(notify: () => void) {
  window.addEventListener(languageChange, notify);
  return () => window.removeEventListener(languageChange, notify);
}

export function useLanguage() {
  return useContext(LanguageContext);
}

export function useDocumentTranslation() {
  // Shared overlays and the theme provider live outside the active profile scope.
  const locale = useSyncExternalStore(subscribe, currentLocale);
  return translators[locale];
}

export function translator(locale: SupportedLocale) {
  return translators[locale];
}

export function useTranslation() {
  return translators[useLanguage()];
}

export function LanguageProvider({
  children,
  bindDocument = false,
}: {
  children: ReactNode;
  bindDocument?: boolean;
}) {
  const [language, setLanguage] = useState(deviceLocale);
  const change = (next: SupportedLocale) => {
    setLanguage(next);
    try {
      localStorage.setItem(storageKey, next);
    } catch {
      // The selection still applies to this session.
    }
  };
  return (
    <ChangeLanguage.Provider value={change}>
      {bindDocument ? (
        <LanguageScope locale={language}>{children}</LanguageScope>
      ) : (
        <LanguageContext.Provider value={language}>
          {children}
        </LanguageContext.Provider>
      )}
    </ChangeLanguage.Provider>
  );
}

/** Bind the document and requests to the visible screen, including profile previews. */
export function LanguageScope({
  locale,
  children,
}: {
  locale: SupportedLocale;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    const previous = document.documentElement.lang;
    function apply(language: string) {
      document.documentElement.lang = language;
      window.dispatchEvent(new Event(languageChange));
    }
    apply(locale);
    return () => apply(previous);
  }, [locale]);
  return (
    <LanguageContext.Provider value={locale}>
      {children}
    </LanguageContext.Provider>
  );
}

export function LanguagePicker({
  value,
  onChange,
}: {
  value?: SupportedLocale;
  onChange?: (language: SupportedLocale) => void;
}) {
  const locale = useLanguage();
  const change = useContext(ChangeLanguage);
  const t = useTranslation();
  return (
    <select
      className="language-picker"
      aria-label={t("Interface language")}
      title={t("Interface language")}
      value={value ?? locale}
      onChange={(event) =>
        (onChange ?? change)(matchLocale([event.target.value]))
      }
    >
      <option lang="cs" value="cs">
        Čeština
      </option>
      <option lang="en" value="en">
        English
      </option>
      <option lang="de" value="de">
        Deutsch
      </option>
    </select>
  );
}
