import { afterEach, expect, it } from "vitest";
import { language, setLanguage, t } from "../src/i18n";
import cs from "../src/locales/cs.json";
import de from "../src/locales/de.json";

afterEach(() => setLanguage([]));

it("uses the first supported desktop language without translating server names", () => {
  setLanguage(["sk", "cs-CZ", "de"]);
  expect(t("Cancel")).toBe("Zrušit");
  setLanguage(["de_AT"]);
  expect(t("Cancel")).toBe("Abbrechen");
  expect(t("Sign in to {0}", "Cancel $& {0}")).toContain("Cancel $& {0}");
  setLanguage(["es-ES"]);
  expect(language()).toBe("en");
  expect(t("Cancel")).toBe("Cancel");
});

it("ships the same desktop messages and substitutions in both catalogs", () => {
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
