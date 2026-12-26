import { expect, it } from "vitest";
import { matchLocale, translator } from "./i18n";
import { agentStatus } from "./components/agent-status";
import cs from "./locales/cs.json";
import de from "./locales/de.json";

it("matches regional language tags in preference order and falls back to English", () => {
  expect(matchLocale(["pl", "DE-at", "cs"])).toBe("de");
  expect(matchLocale(["cs_CZ", "en-US"])).toBe("cs");
  expect(matchLocale(["fr"])).toBe("en");
  expect(matchLocale([])).toBe("en");
});

it("keeps dynamic arguments intact and selects Czech plural forms", () => {
  const t = translator("cs");
  expect(t("Profile menu for {0}", "Alex {1} $&")).toBe(
    "Nabídka profilu Alex {1} $&",
  );
  expect(t("toString")).toBe("toString");
  expect([0, 1, 2, 4, 5, 21].map((n) => t.unit(n, "file"))).toEqual([
    "souborů",
    "soubor",
    "soubory",
    "soubory",
    "souborů",
    "souborů",
  ]);
  expect(translator("de").unit(2, "file")).toBe("Dateien");
  expect(translator("en").unit(1, "file")).toBe("file");
});

it("ships matching Czech and German catalogs with all substitutions", () => {
  expect(Object.keys(cs).sort()).toEqual(Object.keys(de).sort());
  for (const catalog of [cs, de]) {
    for (const [source, text] of Object.entries(catalog)) {
      expect(text.trim(), source).not.toBe("");
      expect(text.match(/\{\d+\}/g)?.sort(), source).toEqual(
        source.match(/\{\d+\}/g)?.sort(),
      );
    }
  }
});

it("localizes agent status without changing model names or external diagnostics", () => {
  expect(agentStatus(translator("cs"), "Preparing Home on GPU…")).toBe(
    "Připravuji Home na GPU…",
  );
  expect(agentStatus(translator("de"), "Codex executable was not found.")).toBe(
    "Die ausführbare Datei für Codex wurde nicht gefunden.",
  );
  expect(agentStatus(translator("cs"), "External provider (123)")).toBe(
    "External provider (123)",
  );
});

it("includes every literal translated by the web client in both dictionaries", () => {
  const files = import.meta.glob<string>(
    ["./**/*.ts", "./**/*.tsx", "!./**/*.test.*", "!./test/**"],
    { query: "?raw", import: "default", eager: true },
  );
  const missing = new Set<string>();
  for (const [file, source] of Object.entries(files)) {
    for (const match of source.matchAll(
      /\b(?:t|translate)\(\s*("(?:[^"\\]|\\.)*")/g,
    )) {
      const key = JSON.parse(match[1]!) as string;
      if (!Object.hasOwn(cs, key) || !Object.hasOwn(de, key))
        missing.add(file + " " + key);
    }
  }
  expect([...missing]).toEqual([]);
});
