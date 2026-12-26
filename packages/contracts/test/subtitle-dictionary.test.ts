import { describe, it, expect } from "vitest";
import {
  SUBTITLE_DICTIONARY_TEMPLATE,
  parseSubtitleDictionary as parse,
  subtitleDictionaryCsv,
  SubtitleDictionarySchema,
  SubtitleTranslationAdminSchema,
  DEFAULT_SUBTITLE_TRANSLATION,
} from "../src/index.js";

describe("custom subtitle dictionaries", () => {
  it("round trips UTF-8 templates and accepts Excel separators and simple quoted fields", () => {
    const rows = parse("\uFEFF" + SUBTITLE_DICTIONARY_TEMPLATE);
    expect(rows).toEqual([
      {
        from: "en",
        to: "cs",
        source: "White Tree",
        target: "Bílý strom",
        tmdbId: "120",
      },
      { from: "en", to: "cs", source: "Starport", target: "Kosmický přístav" },
    ]);
    expect(parse(subtitleDictionaryCsv(rows))).toEqual(rows);
    expect(parse('from;to;source;target\n"EN";"cs";"R2-D2";"Artoo"')).toEqual([
      { from: "en", to: "cs", source: "R2-D2", target: "Artoo" },
    ]);
    expect(
      SubtitleTranslationAdminSchema.parse({
        ...DEFAULT_SUBTITLE_TRANSLATION,
        dictionary: rows,
      }).dictionary,
    ).toEqual(rows);
  });
  it("allows the same source with different scopes and languages, and reports original CSV line numbers", () => {
    const csv =
      "from,to,source,target,tmdb_id\n\nen,cs,Sky,Nebe,\nen,cs,Sky,Obloha,42\nen,de,Sky,Himmel,\n";
    expect(parse(csv)).toHaveLength(3);
    expect(() => parse(csv + "en,cs,sky,Modro,42")).toThrow(
      "Line 6. Duplicate",
    );
  });
  it.each([
    "",
    "x,y\nSky,Nebe",
    "from,to,source,target\n",
    "from,to,source,target\nzz,cs,Sky,Nebe",
    "from,to,source,target\nen,en,Sky,Nebe",
    "from,to,source,target\nen,cs,Sky,Nebe,1",
    "from,to,source,target,tmdb_id\nen,cs,Sky,Nebe,1.2",
    "from,to,source,target\nen,cs,.*,(.*)",
    "from,to,source,target\nen,cs,Sky,=HACK",
    "from,to,source,target\nen,cs,Sky,<b>Nebe</b>",
    "from,to,source,target\nen,cs,Sky," + "x".repeat(57),
    "from,to,source,target\n" + "en,cs,Sky,Nebe\n".repeat(501),
  ])("rejects malformed, oversized or unsafe files %#", (csv) => {
    expect(() => parse(csv)).toThrow();
  });
  it("keeps exported CSV within the upload limit even for multibyte names", () => {
    const rows = Array.from({ length: 500 }, (_, index) => ({
      from: "ja",
      to: "cs",
      source: "空".repeat(50) + index,
      target: "Nebe",
    }));
    expect(SubtitleDictionarySchema.safeParse(rows).success).toBe(false);
  });
  it("also validates the JSON request without the CSV reader", () => {
    const row = { from: "en", to: "cs", source: "Map", target: "Mapa" };
    for (const invalid of [
      [row, row],
      [{ ...row, scope: "foo" }],
      [{ ...row, source: "<bad>" }],
      [{ ...row, target: "A\nB" }],
      [{ ...row, tmdbId: 120 }],
    ]) {
      expect(SubtitleDictionarySchema.safeParse(invalid).success).toBe(false);
    }
  });
});
